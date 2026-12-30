from fastapi import FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from contextlib import asynccontextmanager
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, StreamingResponse, JSONResponse
from pydantic import BaseModel, Field
from pathlib import Path
from typing import Literal, Optional
import asyncio
import io
import json
import logging
import os
import re
import time
import urllib.parse
import zipfile

# support running as package (backend.app) or as module (app)
try:
    from .stems import StemGenerator, list_sessions
    from .config import (
        list_lokr_weights, ACESTEP_API_URL, ALLOW_SYNTH_FALLBACK, LOKR_WEIGHTS_DIR,
        OUTPUT_DIR, PROJECTS_DIR, GENERATION_BACKEND, INSTRUMENT_LIBRARY, DEFAULT_INSTRUMENTS,
    )
    from . import config as cfg
    from .generator import ACEStepGenerator, UnsupportedAdapterError, validate_adapter_choice
    from . import meter
    from . import project as projectlib
    from . import project_gen
    from .generation_backend import get_backend, backend_capabilities
    from .local_acestep import LocalACEStep, ace_install
    from . import composer as composerlib
    from . import render as renderlib
    from . import score_gen
    from . import practice
    from . import repertoire as repertoirelib
    from .conduct import MAX_MESSAGE_SIZE, RECEIVE_TIMEOUT, hub as conduct_hub
    from .sharing import LAN_PORT, TUNNEL_PORT, ShareListener, browser_origin_matches, local_desktop, mobile_app
    from .netinfo import network_info, cert_directory
    from .tunnel import manager as tunnel_manager
    from . import llm as llmlib
    from . import subscriptions
    from . import configuration as configlib
    from . import agent as agentlib
except Exception:
    from stems import StemGenerator, list_sessions
    from config import (
        list_lokr_weights, ACESTEP_API_URL, ALLOW_SYNTH_FALLBACK, LOKR_WEIGHTS_DIR,
        OUTPUT_DIR, PROJECTS_DIR, GENERATION_BACKEND, INSTRUMENT_LIBRARY, DEFAULT_INSTRUMENTS,
    )
    import config as cfg
    from generator import ACEStepGenerator, UnsupportedAdapterError, validate_adapter_choice
    import meter
    import project as projectlib
    import project_gen
    from generation_backend import get_backend, backend_capabilities
    from local_acestep import LocalACEStep, ace_install
    import composer as composerlib
    import render as renderlib
    import score_gen
    import practice
    import repertoire as repertoirelib
    from conduct import MAX_MESSAGE_SIZE, RECEIVE_TIMEOUT, hub as conduct_hub
    from sharing import LAN_PORT, TUNNEL_PORT, ShareListener, browser_origin_matches, local_desktop, mobile_app
    from netinfo import network_info, cert_directory
    from tunnel import manager as tunnel_manager
    import llm as llmlib
    import subscriptions
    import configuration as configlib
    import agent as agentlib

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"
FRONTEND_DIST_DIR = FRONTEND_DIR / "dist"
AUDIO_DIR = Path(OUTPUT_DIR)
AUDIO_DIR.mkdir(parents=True, exist_ok=True)
REPERTOIRE_DIR = BASE_DIR / "assets" / "repertoire"

# 允许出现在路径里的一段标识符。字母数字加 `-` `_` `.`，且不能是 `.` 或 `..`。
_SAFE_SEGMENT_RE = re.compile(r"^[A-Za-z0-9._-]{1,128}$")


def _valid_path_segment(value: str, field: str) -> str:
    """凡是**用户可控、又要拼进文件路径**的值，落盘前都得过这里。

    JSON body 里的字段尤其危险：它不像路径参数那样天然「不含 /」，
    绝对路径还会让 `Path(a) / b` 把左边整段丢掉（`Path("/x") / "/etc"` == `/etc`）。
    """
    v = (value or "").strip()
    if v in (".", "..") or not _SAFE_SEGMENT_RE.match(v):
        raise HTTPException(status_code=400, detail=f"{field} 格式无效。")
    return v
Path(LOKR_WEIGHTS_DIR).mkdir(parents=True, exist_ok=True)
Path(PROJECTS_DIR).mkdir(parents=True, exist_ok=True)

lan_share = ShareListener("0.0.0.0", LAN_PORT)
tunnel_share = ShareListener("127.0.0.1", TUNNEL_PORT)
tunnel_lock = asyncio.Lock()
local_acestep = LocalACEStep(ACESTEP_API_URL, GENERATION_BACKEND)


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        yield
    finally:
        await tunnel_manager.stop()
        await asyncio.gather(lan_share.stop(), tunnel_share.stop(), local_acestep.stop())


app = FastAPI(title="CueArc Orchestral Conductor", lifespan=lifespan)


@app.middleware("http")
async def desktop_only(request: Request, call_next):
    if not local_desktop(request):
        return JSONResponse({"detail": "请在运行 CueArc 的电脑上打开管理页面。"}, status_code=403)
    return await call_next(request)

# 静态文件服务
app.mount("/audio", StaticFiles(directory=str(AUDIO_DIR)), name="audio")
# 新的 project 模型的音频（takes/ 混音临时文件）单独挂一个前缀
app.mount("/project-audio", StaticFiles(directory=str(PROJECTS_DIR)), name="project-audio")
# 离线曲目素材，供关卡模式直接播放。
if REPERTOIRE_DIR.is_dir():
    app.mount("/repertoire", StaticFiles(directory=str(REPERTOIRE_DIR)), name="repertoire")
# 生产模式下 `npm run build` 产出的 React 前端（见 frontend/vite.config.ts）；
# 开发模式下前端走 Vite dev server（:5173，proxy /api 到本服务），不经过这里。
def mount_frontend_assets(dist: Path) -> None:
    for folder in ("assets", "mediapipe"):
        directory = dist / folder
        if directory.is_dir():
            app.mount(f"/{folder}", StaticFiles(directory=directory), name=f"frontend-{folder}")


mount_frontend_assets(FRONTEND_DIST_DIR)

stem_gen = StemGenerator()


# 限制生成和渲染所需的内存，旧会话和项目接口共用。
MAX_DURATION_SEC = 600
MIN_BPM, MAX_BPM = 20, 300


class GenerateRequest(BaseModel):
    description: str
    duration: int = Field(default=60, gt=0, le=MAX_DURATION_SEC)
    bpm: int = Field(default=80, ge=MIN_BPM, le=MAX_BPM)
    key: str = "D major"
    # 兼容旧客户端发送的原始模型选项，例如 "none" 或 "default"。
    lora_path: Optional[str] = None


class GenerateResponse(BaseModel):
    session_id: str
    full_mix_url: str
    stems: dict
    metadata: dict


class RepaintRequest(BaseModel):
    session_id: str
    target: str = "full_mix"  # full_mix / violin / cello / trumpet / woodwind / percussion
    prompt: str
    start_time: float
    end_time: float
    lora_path: Optional[str] = None


class RepaintResponse(BaseModel):
    session_id: str
    target: str
    original_url: str
    repaint_url: str
    repaint_file: str


def _validate_adapter_choice(lora_path: Optional[str]) -> Optional[str]:
    try:
        validate_adapter_choice(lora_path)
    except UnsupportedAdapterError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return lora_path


@app.get("/api/health")
async def health():
    return await _health()


@app.get("/api/acestep/install")
async def installation_status(refresh: bool = False):
    await local_acestep.detect(refresh)
    return local_acestep.install_info()


class InstallRequest(BaseModel, extra="forbid"):
    confirmed: bool = Field(default=False, strict=True)
    boost: bool = Field(default=False, strict=True)
    include_boost: bool = Field(default=False, strict=True)


@app.post("/api/acestep/install")
async def install_acestep(req: InstallRequest):
    if not req.confirmed:
        raise HTTPException(400, "请先确认下载和所需空间。")
    info = local_acestep.install_info()
    if not info["enabled"]:
        raise HTTPException(409, "当前系统或服务配置不支持自动安装。")
    try:
        if req.include_boost:
            device = await local_acestep.detect()
            if device["profile"] != "4B" or info["installed"] or req.boost:
                raise HTTPException(409, "配置已变化，请重新检测后选择安装内容。")
            local_acestep.installer.start(include_boost=True)
        elif req.boost:
            device = await local_acestep.detect()
            if device["profile"] != "4B" or not info["installed"]:
                raise HTTPException(409, "请先检查设备并安装 ACE-Step 主模型。")
            if not info["boost"]["installed"]:
                local_acestep.installer.start(boost_root=local_acestep._active_root())
        elif not info["installed"]:
            local_acestep.installer.start()
    except ace_install.InstallError as exc:
        raise HTTPException(409, str(exc)) from exc
    return local_acestep.install_info()


@app.post("/api/acestep/install/pause")
async def pause_acestep_install():
    await local_acestep.installer.pause()
    return local_acestep.install_info()


@app.post("/api/acestep/start")
async def prepare_acestep():
    """只按服务端的本机配置启动。页面不传程序、安装目录或服务地址。"""
    if GENERATION_BACKEND.strip().lower() != "local":
        raise HTTPException(409, "当前未使用本机 ACE-Step。")
    return await _health(start=True)


async def _health(*, start: bool = False):
    gen = ACEStepGenerator()
    try:
        ace_status = await gen.service_status()
    finally:
        await gen.close()
    ace_state = await local_acestep.state(ace_status, start=start)
    if GENERATION_BACKEND.strip().lower() == "local":
        active_ok = ace_state == "ready"
    else:
        active = get_backend()
        try:
            active_ok = await active.health()
        except Exception:
            active_ok = False
        finally:
            await active.close()

    return {
        "backend": "ok",
        "acestep_api_url": ACESTEP_API_URL,
        "acestep_reachable": bool(ace_status),
        "synth_fallback_enabled": ALLOW_SYNTH_FALLBACK,
        "acestep_state": ace_state,
        "acestep_model": ace_status.get("loaded_model"),
        "acestep_lm": ace_status.get("loaded_lm_model") if ace_status.get("llm_initialized") else None,
        "auto_quality": cfg.load_score_prefs().get("auto_quality", True),
        "generation_backend": GENERATION_BACKEND.strip().lower(),
        "generation_backend_ready": active_ok,
        "capabilities": backend_capabilities(model=ace_status.get("loaded_model")),
        # 符号乐谱模式（generation_mode="score"）用哪个作曲器、哪个渲染器。
        # 和上面那套是两个维度：上面按环境变量选服务，这个按项目选流水线。
        "score": {**renderlib.renderer_status(), **composerlib.composer_status()},
    }


@app.get("/api/network-info")
async def get_network_info():
    return await asyncio.to_thread(network_info, FRONTEND_DIST_DIR.parent)


@app.post("/api/conduct/rooms", status_code=201)
async def create_conduct_room():
    try:
        credentials = await conduct_hub.create_room()
    except RuntimeError as exc:
        raise HTTPException(429, str(exc)) from None
    return JSONResponse(credentials, status_code=201, headers={"Cache-Control": "no-store"})


@app.delete("/api/conduct/rooms/{room_id}", status_code=204)
async def revoke_conduct_room(room_id: str, stage_token: str = Header(alias="X-CueArc-Stage-Token")):
    if not await conduct_hub.revoke(room_id, stage_token):
        raise HTTPException(404, "房间已关闭或凭证无效。")


async def relay_conduct(websocket: WebSocket, room_id: str, role: str) -> None:
    protocols = websocket.scope.get("subprotocols", [])
    if len(protocols) != 2 or protocols[0] != "cuearc":
        await websocket.close(code=1008)
        return
    try:
        peer_id = await conduct_hub.join(room_id, role, websocket, protocols[1])
    except RuntimeError:
        return

    try:
        while True:
            raw = await asyncio.wait_for(websocket.receive_text(), timeout=RECEIVE_TIMEOUT)
            if len(raw.encode("utf-8")) > MAX_MESSAGE_SIZE:
                await websocket.close(code=1009)
                return
            try:
                payload = json.loads(raw)
            except (ValueError, RecursionError):
                continue
            if not isinstance(payload, dict):
                continue
            if payload.get("t") == "ping":
                await asyncio.wait_for(websocket.send_text('{"t":"pong"}'), timeout=2)
            elif role == "remote":
                await conduct_hub.relay_from_remote(room_id, peer_id, payload, websocket)
    except TimeoutError:
        await websocket.close(code=1001)
    except (WebSocketDisconnect, OSError, KeyError, RuntimeError):
        pass
    finally:
        await conduct_hub.leave(room_id, role, peer_id, websocket)


@app.websocket("/ws/conduct/{room_id}")
async def stage_socket(websocket: WebSocket, room_id: str, role: str = "stage"):
    if role != "stage" or not local_desktop(websocket, websocket=True):
        await websocket.close(code=1008)
        return
    await relay_conduct(websocket, room_id, "stage")


async def mobile_socket(websocket: WebSocket, room_id: str, role: str = "remote"):
    if role != "remote" or not browser_origin_matches(websocket):
        await websocket.close(code=1008)
        return
    await relay_conduct(websocket, room_id, "remote")


def mobile_share_app() -> FastAPI:
    if not (FRONTEND_DIST_DIR / "index.html").is_file() or not (FRONTEND_DIST_DIR / "assets").is_dir():
        raise HTTPException(503, "手机分享需要构建好的 CueArc 前端，请运行 npm run build。")
    return mobile_app(FRONTEND_DIST_DIR, mobile_socket)


@app.get("/api/share/lan")
async def lan_status():
    return {"running": lan_share.running, "port": LAN_PORT}


@app.post("/api/share/lan/start")
async def start_lan():
    try:
        await lan_share.start(mobile_share_app(), cert_directory(FRONTEND_DIST_DIR.parent))
    except (OSError, RuntimeError) as exc:
        logger.warning("局域网手机分享启动失败：%s", exc)
        raise HTTPException(503, "无法启动局域网分享。请检查 HTTPS 证书和端口 3002。") from None
    return await lan_status()


@app.post("/api/share/lan/stop")
async def stop_lan():
    await lan_share.stop()
    return await lan_status()


@app.get("/api/tunnel")
async def get_tunnel_status():
    async with tunnel_lock:
        status = tunnel_manager.status()
        if not status["running"] and tunnel_share.running:
            await tunnel_share.stop()
        return status


@app.post("/api/tunnel/start")
async def start_tunnel():
    async with tunnel_lock:
        if not tunnel_manager.binary_available():
            raise HTTPException(503, "未安装 cloudflared。可运行 brew install cloudflared。")
        try:
            await tunnel_share.start(mobile_share_app())
        except (OSError, RuntimeError) as exc:
            logger.warning("隧道手机入口启动失败：%s", exc)
            raise HTTPException(503, "无法启动隧道分享服务。请检查端口 3001。") from None
        status = await tunnel_manager.start()
        if not status["running"]:
            await tunnel_share.stop()
        return status


@app.post("/api/tunnel/stop")
async def stop_tunnel():
    async with tunnel_lock:
        status = await tunnel_manager.stop()
        await tunnel_share.stop()
        return status


@app.get("/api/lokr")
async def get_lokr_list():
    """列出 lokr_weights/ 目录下所有可用权重。
    前端用此构造下拉框；总是包含一个 'none'（不使用任何权重）选项。
    """
    items = list_lokr_weights()
    options = [{"id": "none", "name": "无（不加载 LoKr / 原始模型）", "path": ""}]
    options += items
    return {"options": options, "weights_dir": str(LOKR_WEIGHTS_DIR)}


@app.get("/api/sessions")
async def get_sessions():
    """列出全部历史生成会话，供前端"音乐库"展示。"""
    return {"sessions": list_sessions()}


@app.get("/api/sessions/{session_id}")
async def get_session(session_id: str):
    """获取单个会话的分轨 url 信息。"""
    for s in list_sessions():
        if s["session_id"] == session_id:
            return s
    raise HTTPException(status_code=404, detail="找不到这次生成记录，请重新选择。")


@app.post("/api/generate", response_model=GenerateResponse)
async def generate_stems(req: GenerateRequest):
    lora_path = _validate_adapter_choice(req.lora_path)

    try:
        result = await stem_gen.generate_full_session(
            user_description=req.description,
            duration=req.duration,
            bpm=req.bpm,
            key=req.key,
            lora_path=lora_path,
        )
    except Exception as e:
        logger.exception("generation failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))

    sid = result["session_id"]
    stems_urls = {k: f"/audio/{sid}/{k}.wav" for k in result["stems"]}

    return GenerateResponse(
        session_id=sid,
        full_mix_url=f"/audio/{sid}/full_mix.wav",
        stems=stems_urls,
        metadata=result.get("metadata", {}),
    )


@app.post("/api/generate/stream")
async def generate_stems_stream(req: GenerateRequest):
    """以 SSE 流式推送生成进度。前端用 fetch + ReadableStream 读取。
    事件类型：start / stage_start / stage_done / stage_error / done / error
    每条以 "data: <json>\n\n" 发送。
    """
    lora_path = _validate_adapter_choice(req.lora_path)
    queue: asyncio.Queue = asyncio.Queue()
    SENTINEL = object()

    async def cb(event: dict):
        await queue.put(event)

    async def runner():
        try:
            result = await stem_gen.generate_full_session(
                user_description=req.description,
                duration=req.duration,
                bpm=req.bpm,
                key=req.key,
                lora_path=lora_path,
                progress_cb=cb,
            )
            sid = result["session_id"]
            stems_urls = {k: f"/audio/{sid}/{k}.wav" for k in result["stems"]}
            await queue.put({
                "type": "done",
                "session_id": sid,
                "full_mix_url": f"/audio/{sid}/full_mix.wav",
                "stems": stems_urls,
                "metadata": result.get("metadata", {}),
            })
        except Exception as e:
            logger.exception("streaming generation failed: %s", e)
            await queue.put({"type": "error", "error": str(e)})
        finally:
            await queue.put(SENTINEL)

    task = asyncio.create_task(runner())

    async def event_stream():
        try:
            while True:
                item = await queue.get()
                if item is SENTINEL:
                    break
                yield f"data: {json.dumps(item, ensure_ascii=False)}\n\n"
        finally:
            if not task.done():
                task.cancel()

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/repaint", response_model=RepaintResponse)
async def repaint_segment(req: RepaintRequest):
    """对某个会话的指定轨道进行局部重绘，输出新文件。"""
    if req.start_time < 0 or req.end_time <= req.start_time:
        raise HTTPException(status_code=400, detail="请从 0 秒或之后开始，结束时间须晚于开始时间。")

    # session_id / target 是 **POST body 字段**，不像路径参数那样受「不含 /」的限制，
    # 可以是绝对路径也可以带 `..`。而 `Path("/a/b") / "/etc"` 会把左边整段丢掉、
    # 直接得到 `/etc` —— 下面既要判存在（任意路径的存在性探测器），又要往里写文件。
    # 这是 `_valid_piece_id` 同一类的防护，那边注释写得很清楚：
    # 「落到文件名之前必须校验，否则 `../` 就能读任意文件」。
    session_id = _valid_path_segment(req.session_id, "session_id")
    session_dir = AUDIO_DIR / session_id
    if not session_dir.exists():
        raise HTTPException(status_code=404, detail="找不到这次生成记录，请重新选择。")

    target = _valid_path_segment((req.target or "full_mix").strip().lower(), "target")
    target_file = session_dir / f"{target}.wav"
    if not target_file.exists():
        raise HTTPException(status_code=404, detail=f"target wav not found: {target}.wav")

    lora_path = _validate_adapter_choice(req.lora_path)
    try:
        audio_bytes = await stem_gen.gen.repaint(
            audio_path=str(target_file),
            prompt=req.prompt,
            start_time=req.start_time,
            end_time=req.end_time,
            lora_path=lora_path,
        )
    except Exception as e:
        logger.exception("repaint failed: %s", e)
        raise HTTPException(status_code=500, detail=f"repaint failed: {e}")

    repaint_name = f"{target}_repaint_{int(time.time())}.wav"
    repaint_file = session_dir / repaint_name
    repaint_file.write_bytes(audio_bytes)

    return RepaintResponse(
        session_id=req.session_id,
        target=target,
        original_url=f"/audio/{req.session_id}/{target}.wav",
        repaint_url=f"/audio/{req.session_id}/{repaint_name}",
        repaint_file=repaint_name,
    )


# ============================================================
# 新的 project 模型 API：分乐器按需生成 + lego 和声机制（见 project_gen.py）
# ============================================================

class CreateProjectRequest(BaseModel):
    style_description: str
    key: str = "D major"
    bpm: int = Field(default=80, ge=MIN_BPM, le=MAX_BPM)
    time_signature: str = "4/4"
    meter_changes: Optional[list[dict]] = None
    # total_duration 是 M4d 起的正式字段；segment_duration 保留为兼容入参，
    # 两者都收，projectlib.set_duration 会一起写。
    total_duration: Optional[float] = Field(default=None, gt=0, le=MAX_DURATION_SEC)
    segment_duration: Optional[float] = Field(default=None, gt=0, le=MAX_DURATION_SEC)
    name: str = ""
    generation_mode: str = "multitrack"
    duration_mode: Optional[str] = Field(default=None, pattern="^(short|medium|long)$")
    tempo_locked: bool = False


class UpdateProjectRequest(BaseModel):
    style_description: Optional[str] = None
    key: Optional[str] = None
    bpm: Optional[int] = Field(default=None, ge=MIN_BPM, le=MAX_BPM)
    time_signature: Optional[str] = None
    meter_changes: Optional[list[dict]] = None
    total_duration: Optional[float] = Field(default=None, gt=0, le=MAX_DURATION_SEC)
    segment_duration: Optional[float] = Field(default=None, gt=0, le=MAX_DURATION_SEC)
    name: Optional[str] = None
    generation_mode: Optional[str] = None
    formation: Optional[dict] = None
    generation_order: Optional[list] = None
    duration_mode: Optional[str] = Field(default=None, pattern="^(short|medium|long)$")
    tempo_locked: Optional[bool] = None


class AddInstrumentRequest(BaseModel):
    library_key: str
    display_name: Optional[str] = None
    role: Optional[str] = None
    family: Optional[str] = None


class GenerateInstrumentRequest(BaseModel):
    lora_path: Optional[str] = None
    demo: bool = False
    fill_missing_score: bool = False


class EnsembleRequest(BaseModel):
    enabled: bool
    take_ids: list[str]


class NoiseReductionRequest(BaseModel):
    take_id: str
    enabled: bool


class RepaintInstrumentRequest(BaseModel):
    prompt: str
    start_time: float
    end_time: float
    lora_path: Optional[str] = None


def _take_url(project_id: str, instrument_id: str, audio_file: str) -> str:
    return f"/project-audio/{project_id}/takes/{instrument_id}/{audio_file}"


def _content_disposition(filename: str) -> str:
    """下载文件名。**中文名必须走 RFC 5987 的 filename\\*。**

    HTTP 头只能是 latin-1，直接把中文塞进 `filename="..."` 会让 starlette 在
    编码响应头时抛 UnicodeEncodeError，整个请求 500 —— 而项目名默认就允许中文。
    做法是给两份：ASCII 的 `filename` 兜底老客户端，UTF-8 百分号编码的
    `filename*` 给现代浏览器（后者优先级更高）。
    """
    quoted = urllib.parse.quote(filename, safe="")
    stem, _, ext = filename.rpartition(".")
    ascii_stem = (stem or filename).encode("ascii", "ignore").decode("ascii")
    ascii_stem = ascii_stem.replace('"', "").strip()
    # 纯中文名 ASCII 化之后会只剩个扩展名（".mid"），给个能认的默认词干
    ascii_name = f"{ascii_stem or 'cuearc'}.{ext}" if ext else (ascii_stem or "download")
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quoted}"


def _serialize_project(project: dict) -> dict:
    """给每个 take 补一个可直接播放的 url 字段，前端不用自己拼路径。"""
    out = json.loads(json.dumps({k: v for k, v in project.items() if k != "previous_blueprints"}))
    guide = repertoirelib.project_guide(project)
    if guide:
        out["score_guide"] = guide
    for inst in out.get("instruments", []):
        for take in inst.get("takes", []):
            if (guide and guide["count_in_beats"] and take["task_type_used"] == "repertoire"
                    and take["params"].get("repertoire_id") == guide["id"]):
                # 老版循环渲染可能把尾音叠入预备段。只修正试听与指挥，不改写已有文件。
                take["silence_before"] = guide["count_in_beats"] * 60 / guide["bpm"]
            take["url"] = _take_url(out["project_id"], inst["id"], projectlib.playback_file(take))
    return out


@app.get("/api/instrument-library")
async def get_instrument_library():
    """给「生成」页的乐器 tab 选择器用：默认三个 tab + 完整可选乐器目录。"""
    return {"default_instruments": DEFAULT_INSTRUMENTS, "library": INSTRUMENT_LIBRARY}


# ---------------- 语言模型 ----------------

class LLMConfigRequest(BaseModel):
    provider: Literal["api", "builtin", "chatgpt", "gemini"] = "api"
    subscription_model: str = Field(default="", max_length=88)
    base_url: Optional[str] = None
    model: Optional[str] = None
    # 同一服务内，空字符串沿用已保存的密钥。显式传 null 清除。
    api_key: Optional[str] = None


class FormationSkeletonRequest(BaseModel):
    style_description: Optional[str] = None
    mood_tags: Optional[list] = None
    ensemble_size: Optional[str] = None
    climax_hint: Optional[str] = None
    template_id: Optional[str] = None


class FormationRefineRequest(BaseModel):
    instruction: str
    scope: Optional[str] = None


_llm_tests: set[str] = set()
_connecting: set[str] = set()


@app.get("/api/llm/subscriptions/{provider}")
async def subscription_status(provider: subscriptions.Provider):
    try:
        return await subscriptions.status(provider)
    except subscriptions.SubscriptionError as exc:
        raise HTTPException(400, str(exc)) from None


@app.post("/api/llm/subscriptions/{provider}/login")
async def login_subscription(provider: subscriptions.Provider):
    try:
        return await subscriptions.login(provider)
    except subscriptions.SubscriptionError as exc:
        raise HTTPException(400, str(exc)) from None


@app.get("/api/llm/config")
async def get_llm_config():
    provider = llmlib.load_config()["provider"]
    if provider in subscriptions.CLIENTS:
        try:
            await subscriptions.status(provider)
        except subscriptions.SubscriptionError:
            pass  # 保留配置，仍允许切回 API 或内置问答。
    status = llmlib.public_status()
    return {**status, "testing": status["revision"] in _llm_tests}


@app.post("/api/llm/config")
async def set_llm_config(req: LLMConfigRequest, revision: Optional[str] = Header(default=None, alias="X-CueArc-Config")):
    current = llmlib.config_revision()
    if revision is not None and revision != current:
        raise HTTPException(409, "配置已更改，请重新打开设置后保存。")
    if req.provider in subscriptions.CLIENTS:
        if current in _connecting:
            raise HTTPException(409, "正在测试订阅，请稍后再试。")
        _connecting.add(current)
        try:
            return await llmlib.connect_subscription(req.provider, req.subscription_model.strip())
        except (llmlib.LLMError, subscriptions.SubscriptionError) as exc:
            raise HTTPException(400, str(exc)) from None
        finally:
            _connecting.discard(current)
    llmlib.save_config(**req.model_dump(exclude_unset=True))
    return llmlib.public_status()


@app.post("/api/llm/test")
async def test_llm_connection(revision: Optional[str] = Header(default=None, alias="X-CueArc-Config")):
    current = llmlib.config_revision()
    if revision is not None and revision != current:
        raise HTTPException(409, "配置已更改，请重新打开设置后测试。")
    if current in _llm_tests:
        raise HTTPException(409, "正在测试这份配置，请稍后查看结果。")
    _llm_tests.add(current)
    try:
        result = await llmlib.test_connection()
        if current != llmlib.config_revision():
            raise HTTPException(409, "配置已更改，请重新打开设置后测试。")
        return result
    except llmlib.LLMError as exc:
        raise HTTPException(400, str(exc)) from None
    finally:
        _llm_tests.discard(current)


class AgentChatRequest(BaseModel):
    """messages 只接受 user/assistant，system 由服务端拼（见 agent.sanitize_history）。"""
    messages: list[dict]
    context: Optional[dict] = None


@app.post("/api/agent/chat")
async def agent_chat(req: AgentChatRequest, revision: Optional[str] = Header(default=None, alias="X-CueArc-Config")):
    """对话式 Agent 和构型页共用语言模型配置和限流。"""
    if revision is not None and revision != llmlib.config_revision():
        raise HTTPException(409, "语言模型配置已更改，请确认后重新发送。")
    try:
        reply = await agentlib.answer(req.messages, req.context)
    except llmlib.LLMError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"reply": reply}


class ScorePrefsRequest(BaseModel):
    """「设置」页选的音源与作曲器。auto 表示按可用性自动挑。"""
    auto_quality: Optional[bool] = None
    renderer: Optional[str] = None
    composer: Optional[str] = None
    """外部符号音乐模型服务地址。空字符串表示清除。"""
    symbolic_url: Optional[str] = None


@app.post("/api/score/prefs")
async def set_score_prefs(req: ScorePrefsRequest):
    valid_r = {"auto", "sf2", "fluidsynth", "builtin"}
    valid_c = {"auto", "llm", "remote", "algorithmic"}
    if req.renderer is not None and req.renderer not in valid_r:
        raise HTTPException(status_code=400, detail=f"renderer 只能是 {sorted(valid_r)}")
    if req.composer is not None and req.composer not in valid_c:
        raise HTTPException(status_code=400, detail=f"composer 只能是 {sorted(valid_c)}")
    # 用顶上那个 `cfg` 而不是在函数里 `from config import …`：以包的方式启动
    # （`uvicorn backend.app:app`，发布包的入口就是这么跑的）时顶层 `config`
    # 根本不在 sys.path 上，函数里那句 import 会当场 ModuleNotFoundError ——
    # 这个端点在发布包里一直是 500，只是没人从那条路径点过它。
    url = req.symbolic_url.strip() if req.symbolic_url is not None else None
    if url:
        # 只放行本机/局域网。理由见 config.is_private_endpoint —— 和 llm.py 的
        # 「白名单只能手工加」是同一条线：接口不能把后端的外发范围拉大。
        if not cfg.is_private_endpoint(url):
            raise HTTPException(
                status_code=400,
                detail="只能填本机或局域网地址（localhost / 127.x / 10.x / 192.168.x / *.local）。"
                       "确实要连公网服务的话，请用 SYMBOLIC_COMPOSER_URL 环境变量启动。")
    cfg.save_score_prefs(renderer=req.renderer, composer=req.composer, symbolic_url=url, auto_quality=req.auto_quality)
    return {**renderlib.renderer_status(), **composerlib.composer_status()}


# ---------------- 指挥练习曲 / 考试曲目 ----------------

class PracticeRequest(BaseModel):
    """一首练习曲的完整定义。字段含义与边界见 `practice.PieceSpec`。

    **spec 由前端给**，后端只是把它渲染出来。这样课程数据（`curriculum.ts`）
    与考试曲目（`exam.ts`）保持单一真源 —— 后端再抄一份必然漂移，而考试曲目
    一漂移就意味着两个人考的不是同一首。「固定」由 spec 是常量 + 渲染可复现
    共同保证，不需要往仓库里塞音频文件。
    """
    style: str = "march"
    meter: int = 4
    bpm: int = 88
    bars: int = 16
    count_in_bars: int = 1
    key: str = "C major"
    dynamics: Optional[list[float]] = None
    pickup: bool = False
    seed: int = 0


# piece_id → "rendering" | "ready" | 错误消息。只在内存里，进程重启后靠磁盘
# 上的文件重新判断（`practice.is_ready`），不需要持久化。
_practice_jobs: dict[str, str] = {}

# 任务键 → {"done", "total", "label"}。真实曲目要渲十几个声部，几十秒起步，
# 光转一个圈用户不知道是在动还是卡死了。任务键：渲染用 piece_id，
# 造项目用 "project:<曲目 id>"（那条路没有 piece_id）。
#
# 从工作线程写、从事件循环读。dict 的单键赋值在 GIL 下是原子的，读到的要么是
# 上一次的要么是这一次的，不会读到半个 —— 进度条读旧一格无所谓，不值得上锁。
_job_progress: dict[str, dict] = {}


def _progress_sink(key: str):
    def report(done: int, total: int, label: str) -> None:
        _job_progress[key] = {"done": done, "total": total, "label": label}
    return report


def _practice_status(pid: str) -> dict:
    if practice.is_ready(pid):
        meta = practice.load_meta(pid)
        if meta:
            return {"state": "ready", **meta}
    state = _practice_jobs.get(pid)
    if state in (None, "ready"):
        # "ready" 但文件不在了（用户删了 output/practice）：当成没生成过
        return {"piece_id": pid, "state": "missing"}
    if state == "rendering":
        out = {"piece_id": pid, "state": "rendering"}
        progress = _job_progress.get(pid)
        if progress:
            out["progress"] = progress
        return out
    return {"piece_id": pid, "state": "error", "error": state}


async def _render_practice(spec, pid: str) -> None:
    try:
        # 渲染是纯 CPU 的（几秒到十几秒），直接在事件循环里跑会把整个后端卡住 ——
        # 摄像头指挥的 WebSocket 也在这个循环上。
        await asyncio.to_thread(practice.render_piece, spec, _progress_sink(pid))
        _practice_jobs[pid] = "ready"
    except Exception as e:
        logger.exception("练习曲渲染失败 %s", pid)
        _practice_jobs[pid] = f"{type(e).__name__}: {e}"
    finally:
        _job_progress.pop(pid, None)


@app.post("/api/practice/generate")
async def practice_generate(req: PracticeRequest):
    """开始渲染一首练习曲，立刻返回 piece_id。已经渲染过的直接就绪。"""
    try:
        spec = practice.parse_spec(req.model_dump())
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    pid = practice.piece_id(spec)
    if practice.is_ready(pid):
        return _practice_status(pid)
    if _practice_jobs.get(pid) != "rendering":
        _practice_jobs[pid] = "rendering"
        asyncio.create_task(_render_practice(spec, pid))
    return {"piece_id": pid, "state": "rendering"}


def _valid_piece_id(pid: str) -> str:
    """piece_id 从 URL 上来，落到文件名之前必须校验 —— 否则 `../` 就能读任意文件。"""
    if not practice.PIECE_ID_RE.match(pid):
        raise HTTPException(status_code=400, detail="piece_id 格式不对")
    return pid


# 带后缀的两条必须写在 `/{piece_id}` **前面**：路径参数不匹配 `/` 但匹配 `.`，
# 所以 `/api/practice/abc.wav` 会先被裸的那条吃掉，piece_id 变成 "abc.wav"。
@app.get("/api/practice/{piece_id}.wav")
async def practice_audio(piece_id: str):
    pid = _valid_piece_id(piece_id)
    path = practice.piece_dir() / f"{pid}.wav"
    if not path.exists():
        raise HTTPException(status_code=404, detail="练习曲尚未准备好，请稍后重试。")
    return FileResponse(path, media_type="audio/wav")


@app.get("/api/practice/{piece_id}.mid")
async def practice_midi(piece_id: str):
    """练习曲的 MIDI。曲子本来就是写出来的，导出等于零成本 ——
    想弄清「标准答案长什么样」的人可以直接拖进 MuseScore 看谱。"""
    pid = _valid_piece_id(piece_id)
    path = practice.piece_dir() / f"{pid}.mid"
    if not path.exists():
        raise HTTPException(status_code=404, detail="练习曲尚未准备好，请稍后重试。")
    return FileResponse(path, media_type="audio/midi",
                        filename=f"practice-{pid}.mid")


@app.get("/api/practice/{piece_id}")
async def practice_status(piece_id: str):
    return _practice_status(_valid_piece_id(piece_id))


# ---------------- 随仓库分发的真实曲目 ----------------
#
# 渲染产物与练习曲**同形、同目录**，所以上面 `/api/practice/{id}.wav|.mid|状态`
# 那三条端点原样就能服务这里的曲目，不需要再写一遍。这里只加「列清单」「开始渲染」
# 「造成可指挥的项目」「下原始文件」四条。

def _repertoire_or_404(item_id: str):
    item = repertoirelib.ITEMS.get(item_id)
    if item is None:
        raise HTTPException(status_code=404, detail="没有这首曲目")
    return item


async def _render_repertoire(item, pid: str) -> None:
    try:
        await asyncio.to_thread(repertoirelib.render_piece, item, _progress_sink(pid))
        _practice_jobs[pid] = "ready"
    except Exception as e:
        logger.exception("曲目渲染失败 %s", pid)
        _practice_jobs[pid] = f"{type(e).__name__}: {e}"
    finally:
        # 留着会让下一次「缓存被删了、重新渲染」先闪一下上一次的 100%
        _job_progress.pop(pid, None)


@app.get("/api/repertoire")
async def repertoire_list():
    """曲目清单。不触发渲染，只报「准备好了没」。"""
    return {"items": repertoirelib.listing()}


@app.post("/api/repertoire/{item_id}/prepare")
async def repertoire_prepare(item_id: str):
    """开始渲染，立刻返回 piece_id。返回结构与 `/api/practice/generate` 一致，
    前端那个轮询 hook 不用分辨这首是写出来的还是读进来的。"""
    item = _repertoire_or_404(item_id)
    pid = repertoirelib.piece_id(item)
    if repertoirelib.is_ready(pid):
        return _practice_status(pid)
    if _practice_jobs.get(pid) != "rendering":
        _practice_jobs[pid] = "rendering"
        asyncio.create_task(_render_repertoire(item, pid))
    return {"piece_id": pid, "state": "rendering"}


@app.post("/api/repertoire/{item_id}/project")
async def repertoire_project(item_id: str):
    """把曲目造成一个可指挥的项目：每条 MIDI 轨一个乐器、一条 take。

    造完之后走的是和自己生成的项目完全一样的链路，指挥那边一行都不用改。

    **这一条是阻塞的**（几十秒），进度另走 `/progress` 那条 —— 前端一边等这个
    响应一边轮询进度。做成任务队列要多一套状态机，而这里只有一个消费者。
    """
    item = _repertoire_or_404(item_id)
    key = f"project:{item_id}"
    try:
        project = await asyncio.to_thread(
            repertoirelib.build_project, item, _progress_sink(key))
    except Exception as e:
        logger.exception("曲目建项目失败 %s", item_id)
        raise HTTPException(status_code=500, detail=f"{type(e).__name__}: {e}")
    finally:
        _job_progress.pop(key, None)
    # **必须过 `_serialize_project`**：take 的 `url` 是在这里补的，不在磁盘上。
    # 直接把 `load_project` 的结果端出去，前端拿到的每个 take 都没有 url，
    # 于是去取 `/undefined` —— dev server 拿首页顶上，音频「解码失败」。
    return {"project": _serialize_project(project)}


@app.get("/api/repertoire/{item_id}/progress")
async def repertoire_progress(item_id: str):
    """正在造项目的进度。没有在造就返回 null —— 前端据此收掉进度条。"""
    _repertoire_or_404(item_id)
    return {"progress": _job_progress.get(f"project:{item_id}")}


@app.get("/api/repertoire/{item_id}/source.mid")
async def repertoire_source(item_id: str):
    """原始 MIDI，**未截取**。截取只发生在渲染那一路，想拿全曲的人应该拿到全曲。"""
    item = _repertoire_or_404(item_id)
    path = repertoirelib.asset_path(item)
    if not path.exists():
        raise HTTPException(status_code=404, detail="找不到这首曲目的源文件。")
    return FileResponse(path, media_type="audio/midi", filename=item.filename)


@app.get("/api/formation/templates")
async def get_formation_templates():
    """模版列表。纯本地，没配 key 也能用 —— 这是构型页的保底路径。"""
    return {"templates": configlib.list_templates()}


def _load_or_404(project_id: str) -> dict:
    try:
        return projectlib.load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="找不到这个项目，请在「文件」中重新选择。")


@app.post("/api/projects/{project_id}/formation/template")
async def apply_formation_template(project_id: str, template_id: str):
    project = _load_or_404(project_id)
    try:
        formation = configlib.apply_template(template_id, project)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    projectlib.update_settings(project, formation=formation)
    return formation


def _save_ai_formation(original: dict, formation: dict) -> dict:
    # 模型响应期间可能已经切换时长、调整分界或生成了新的音轨。
    latest = _load_or_404(original["project_id"])
    if (projectlib.total_duration(latest) != projectlib.total_duration(original)
            or not meter.matches(latest, original)
            or latest.get("formation") != original.get("formation")):
        raise HTTPException(409, "乐曲时长、节拍或段落已调整，已保留最新编辑。请重新生成构型。")
    projectlib.update_settings(latest, formation=formation)
    return formation


@app.post("/api/projects/{project_id}/formation/generate")
async def generate_formation_endpoint(project_id: str, req: FormationSkeletonRequest):
    project = _load_or_404(project_id)
    formation = await configlib.generate_formation(project, req.model_dump(exclude_none=True))
    return _save_ai_formation(project, formation)


@app.post("/api/projects/{project_id}/formation/refine")
async def refine_formation_endpoint(project_id: str, req: FormationRefineRequest):
    project = _load_or_404(project_id)
    formation = project.get("formation")
    if not formation:
        raise HTTPException(status_code=400, detail="请先在「构型」选择模板或生成构型。")
    try:
        updated = await configlib.refine_formation(project, formation, req.instruction, req.scope)
    except llmlib.LLMError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return _save_ai_formation(project, updated)


@app.put("/api/projects/{project_id}/formation")
async def save_formation(project_id: str, formation: dict):
    """保存用户在构型页手工编辑后的结果。不调模型，但仍走一遍校验修复。"""
    project = _load_or_404(project_id)
    repaired = configlib.validate_and_repair(
        formation, project, created_by="manual",
        template_id=formation.get("source_template_id"),
    )
    repaired["dirty"] = True
    repaired["revision"] = int(formation.get("revision") or 0)
    previous = (project.get("formation") or {}).get("global") or project
    g = repaired["global"]
    if any(g.get(k) != previous.get(k) for k in ("time_signature", "meter_changes")):
        g["meter_edited"] = True
    projectlib.update_settings(project, formation=repaired)
    return repaired


@app.post("/api/projects/{project_id}/formation/apply")
async def apply_formation_to_project(project_id: str):
    """「应用到生成页」：写回项目设置 + 按构型创建乐器 tab。

    显式动作而不是自动同步 —— 用户在构型页改了东西不该立刻把生成页已生成的 tab 洗掉。
    """
    project = _load_or_404(project_id)
    formation = project.get("formation")
    if not formation:
        raise HTTPException(status_code=400, detail="请先在「构型」选择模板或生成构型。")

    g = formation["global"]
    if project.get("tempo_locked"):
        g["bpm"] = project["bpm"]
    projectlib.update_settings(
        project, key=g["key"], bpm=g["bpm"], time_signature=g["time_signature"],
        meter_changes=g.get("meter_changes") or [],
        meter_edited=g.get("meter_edited", False),
        # 全局提示词写进 style_description：project_gen._build_prompt 里
        # spec["prompt"].format(style=...) 会自动让它全程生效，后端一行不用改。
        style_description=g["global_prompt"],
    )

    # 已有乐器按 library_key 匹配保留（连同已生成的 take），只更新 role
    existing = {i["library_key"]: i for i in project["instruments"]}
    order: list[str] = []
    created = 0
    for fi in formation["instruments"]:
        hit = existing.get(fi["library_key"])
        if hit:
            hit["role"] = fi["role"]
            hit["participation"] = list(fi["participation"])
            hit["tier"] = fi["tier"]
            order.append(hit["id"])
            fi["id"] = hit["id"]
        else:
            inst = projectlib.add_instrument(
                project, fi["library_key"], fi["display_name"],
                role=fi["role"], family=fi.get("family"),
                participation=list(fi["participation"]), tier=fi["tier"],
            )
            order.append(inst["id"])
            fi["id"] = inst["id"]
            created += 1

    formation["revision"] = int(formation.get("revision") or 0) + 1
    formation["dirty"] = False
    projectlib.update_settings(project, formation=formation, generation_order=order)
    extra = [i for i in project["instruments"] if i["id"] not in order]
    return {
        "project": _serialize_project(project),
        "created": created,
        # 构型里没有的多余乐器不自动删，交给用户决定
        "unmatched": [{"id": i["id"], "display_name": i["display_name"]} for i in extra],
    }


@app.post("/api/projects")
async def create_project_endpoint(req: CreateProjectRequest):
    project = projectlib.create_project(
        style_description=req.style_description, key=req.key, bpm=req.bpm,
        time_signature=req.time_signature,
        meter_changes=req.meter_changes,
        segment_duration=req.total_duration if req.total_duration is not None else req.segment_duration,
        name=req.name, generation_mode=req.generation_mode,
        duration_mode=req.duration_mode, tempo_locked=req.tempo_locked,
    )
    return _serialize_project(project)


@app.get("/api/projects")
async def list_projects_endpoint():
    return {"projects": [_serialize_project(p) for p in projectlib.list_projects()]}


@app.get("/api/projects/{project_id}")
async def get_project_endpoint(project_id: str):
    try:
        project = projectlib.load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="找不到这个项目，请在「文件」中重新选择。")
    return _serialize_project(project)


@app.patch("/api/projects/{project_id}")
async def update_project_endpoint(project_id: str, req: UpdateProjectRequest):
    """更新项目全曲时长和生成参数。"""
    try:
        project = projectlib.load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="找不到这个项目，请在「文件」中重新选择。")
    project = projectlib.update_settings(project, **req.model_dump(exclude_unset=True, exclude_none=True))
    return _serialize_project(project)


@app.get("/api/projects/{project_id}/export")
async def export_project_endpoint(project_id: str):
    """把 project.json + 所有 take 音频打包成 zip 下载。"""
    try:
        project = projectlib.load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="找不到这个项目，请在「文件」中重新选择。")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("project.json", json.dumps(project, ensure_ascii=False, indent=2))
        for inst in project["instruments"]:
            for take in inst["takes"]:
                files = [take["audio_file"]]
                if take.get("ensemble_file"):
                    files.append(take["ensemble_file"])
                if take.get("noise_reduced"):
                    files.append(projectlib.playback_file(take))
                for name in files:
                    wav_path = projectlib.takes_dir(project_id, inst["id"]) / name
                    if wav_path.is_file():
                        zf.write(wav_path, f"takes/{inst['display_name']}_{inst['id']}/{name}")
                score = projectlib.take_score_path(project_id, take)
                if score is not None and score.is_file():
                    zf.write(score, f"scores/{score.name}")
        try:
            zf.writestr("score.mid", score_gen.project_midi(project))
        except ValueError:
            pass  # 还没生成过任何声部，没有可导的谱子
    buf.seek(0)
    filename = f"{project.get('name') or project_id}.zip"
    return StreamingResponse(
        buf, media_type="application/zip",
        headers={"Content-Disposition": _content_disposition(filename)},
    )


@app.get("/api/projects/{project_id}/score")
async def get_project_score(project_id: str):
    """蓝图 + 各声部音符，喂「生成」页的钢琴卷帘。"""
    project = _load_or_404(project_id)
    return score_gen.project_score(project)


@app.get("/api/projects/{project_id}/score.mid")
async def get_project_midi(project_id: str):
    """全部声部导出成一个 MIDI，拿去 MuseScore / DAW 里用。"""
    project = _load_or_404(project_id)
    try:
        data = score_gen.project_midi(project)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    name = f"{project.get('name') or project_id}.mid"
    return StreamingResponse(
        io.BytesIO(data), media_type="audio/midi",
        headers={"Content-Disposition": _content_disposition(name)},
    )


@app.post("/api/projects/{project_id}/instruments")
async def add_instrument_endpoint(project_id: str, req: AddInstrumentRequest):
    try:
        project = projectlib.load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="找不到这个项目，请在「文件」中重新选择。")
    if req.library_key not in INSTRUMENT_LIBRARY:
        # 允许完全自定义乐器名（get_instrument_spec 会退化成通用模板）
        logger.info("adding custom instrument not in library: %s", req.library_key)
    instrument = projectlib.add_instrument(
        project, req.library_key, req.display_name, role=req.role, family=req.family,
    )
    return instrument


@app.delete("/api/projects/{project_id}/instruments/{instrument_id}")
async def remove_instrument_endpoint(project_id: str, instrument_id: str):
    try:
        project = projectlib.load_project(project_id)
        projectlib.remove_instrument(project, instrument_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="找不到这个项目，请在「文件」中重新选择。")
    except KeyError:
        raise HTTPException(status_code=404, detail="项目中找不到这件乐器，请重新选择乐器。")
    return {"ok": True}


@app.post("/api/projects/{project_id}/instruments/{instrument_id}/generate")
async def generate_instrument_endpoint(project_id: str, instrument_id: str,
                                        req: GenerateInstrumentRequest):
    """生成或重做一条声部，返回当前播放版本。"""
    try:
        project = projectlib.load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="找不到这个项目，请在「文件」中重新选择。")

    # 模式三走完全不同的流水线（作曲 → 渲染），但**返回结构一模一样**，
    # 所以前端、浏览页、指挥链路都不用知道这件事。
    score_mode = (project.get("generation_mode") or "").lower() == "score"
    if req.fill_missing_score and not score_mode:
        raise HTTPException(409, "只支持批量补齐标准模式的音轨。")
    if score_mode:
        try:
            take = await score_gen.generate_instrument_score(
                project, instrument_id, composerlib.get_composer(), renderlib.get_renderer(),
                fill_missing=req.fill_missing_score)
        except score_gen.ScoreConflict as e:
            raise HTTPException(409, detail=str(e))
        except KeyError:
            raise HTTPException(status_code=404, detail="项目中找不到这件乐器，请重新选择乐器。")
        except composerlib.ComposerError as e:
            raise HTTPException(status_code=502, detail=str(e))
        except Exception as e:
            logger.exception("score generation failed: %s", e)
            raise HTTPException(status_code=500, detail=str(e))
        take = dict(take)
        take["url"] = _take_url(project_id, instrument_id, projectlib.playback_file(take))
        return take

    lora_path = _validate_adapter_choice(req.lora_path)
    if req.demo and (not ALLOW_SYNTH_FALLBACK or GENERATION_BACKEND.strip().lower() != "local"):
        raise HTTPException(409, "当前生成服务未启用演示音频。")
    backend = get_backend()
    try:
        take = await project_gen.generate_instrument(
            project, instrument_id, backend, lora_path, demo=req.demo,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="项目中找不到这件乐器，请重新选择乐器。")
    except Exception as e:
        logger.exception("instrument generation failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        await backend.close()

    take = dict(take)
    take["url"] = _take_url(project_id, instrument_id, projectlib.playback_file(take))
    return take


@app.post("/api/projects/{project_id}/ensemble")
async def ensemble_endpoint(project_id: str, req: EnsembleRequest):
    try:
        project = await project_gen.set_ensemble(project_id, req.enabled, req.take_ids)
    except (KeyError, FileNotFoundError):
        raise HTTPException(404, "找不到项目或原音轨，请重新打开项目。")
    except ValueError as e:
        raise HTTPException(409, str(e))
    except (OSError, RuntimeError):
        logger.exception("ensemble preparation failed")
        raise HTTPException(500, "合拍处理失败，已保留原音轨。请检查音频文件后重试。")
    return _serialize_project(project)


@app.post("/api/projects/{project_id}/instruments/{instrument_id}/noise-reduction")
async def reduce_noise_endpoint(project_id: str, instrument_id: str, req: NoiseReductionRequest):
    try:
        project = await project_gen.set_noise_reduction(
            project_id, instrument_id, req.take_id, req.enabled,
        )
    except (KeyError, FileNotFoundError):
        raise HTTPException(404, "找不到项目或原音轨，请重新打开项目。")
    except ValueError as e:
        raise HTTPException(409, str(e))
    except (OSError, RuntimeError):
        logger.exception("noise reduction failed")
        raise HTTPException(500, "降噪失败，已保留原音轨。请检查音频文件后重试。")
    return _serialize_project(project)


@app.post("/api/projects/{project_id}/instruments/{instrument_id}/repaint")
async def repaint_instrument_endpoint(project_id: str, instrument_id: str,
                                       req: RepaintInstrumentRequest):
    if req.start_time < 0 or req.end_time <= req.start_time:
        raise HTTPException(status_code=400, detail="请从 0 秒或之后开始，结束时间须晚于开始时间。")
    try:
        project = projectlib.load_project(project_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="找不到这个项目，请在「文件」中重新选择。")

    if req.end_time > projectlib.total_duration(project):
        raise HTTPException(status_code=400, detail="重绘结束时间不能超过乐曲总时长。")

    # 符号模式下重绘是真能做的：重写那几小节的音符再整轨重渲染，
    # 不需要模型支持音频层面的局部重绘（天琴那边直接 501）。
    if (project.get("generation_mode") or "").lower() == "score":
        try:
            take = await score_gen.repaint_instrument_score(
                project, instrument_id, composerlib.get_composer(), renderlib.get_renderer(),
                prompt=req.prompt, start_time=req.start_time, end_time=req.end_time)
        except KeyError:
            raise HTTPException(status_code=404, detail="项目中找不到这件乐器，请重新选择乐器。")
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        except composerlib.ComposerError as e:
            raise HTTPException(status_code=502, detail=str(e))
        except Exception as e:
            logger.exception("score repaint failed: %s", e)
            raise HTTPException(status_code=500, detail=str(e))
        take = dict(take)
        take["url"] = _take_url(project_id, instrument_id, projectlib.playback_file(take))
        return take

    lora_path = _validate_adapter_choice(req.lora_path)
    backend = get_backend()
    try:
        take = await project_gen.repaint_instrument(
            project, instrument_id, backend,
            prompt=req.prompt, start_time=req.start_time, end_time=req.end_time,
            lora_path=lora_path,
        )
    except KeyError:
        raise HTTPException(status_code=404, detail="项目中找不到这件乐器，请重新选择乐器。")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except NotImplementedError as e:
        # 当前生成后端不支持 repaint（比如天琴只有整曲文生乐），
        # 用 501 而不是 500，前端好区分"能力缺失"和"真出错了"。
        raise HTTPException(status_code=501, detail=str(e))
    except Exception as e:
        logger.exception("instrument repaint failed: %s", e)
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        await backend.close()

    take = dict(take)
    take["url"] = _take_url(project_id, instrument_id, projectlib.playback_file(take))
    return take


def _frontend_icon(filename: str) -> FileResponse:
    icon = FRONTEND_DIST_DIR / filename
    if not icon.is_file():
        raise HTTPException(status_code=404, detail="icon not found")
    return FileResponse(icon)


@app.get("/icon.svg", include_in_schema=False)
async def favicon():
    return _frontend_icon("icon.svg")


@app.get("/apple-touch-icon.png", include_in_schema=False)
async def apple_touch_icon():
    return _frontend_icon("apple-touch-icon.png")


@app.get("/")
async def index():
    dist_index = FRONTEND_DIST_DIR / "index.html"
    if dist_index.exists():
        return FileResponse(dist_index, headers={
            "Cache-Control": "no-cache",
            "Permissions-Policy": "microphone=()",
            "X-CueArc-Backend": os.getenv("CUEARC_BACKEND_BUILD", "dev"),
        })
    return JSONResponse({
        "backend": "ok",
        "hint": (
            "前端还没有构建产物（frontend/dist/）。开发时运行 `npm run dev`（在 "
            "frontend/ 目录下）并访问它给出的地址（默认 http://localhost:5173），"
            "它会把 /api、/audio、/project-audio 转发到这个后端；生产部署时先 "
            "`npm run build` 再重启本服务。"
        ),
    })
