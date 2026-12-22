"""按需启动本机已安装的 ACE-Step。只管理由当前 CueArc 启动的子进程。"""
from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
import socket
import sys
import time

if __package__:
    from . import ace_install, device_profile
else:
    import ace_install, device_profile

logger = logging.getLogger(__name__)
START_TIMEOUT = 180
SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "start-acestep.command"
REQUIRED_FILES = (
    "acestep-v15-base/config.json", "acestep-v15-base/model.safetensors",
    "acestep-v15-base/silence_latent.pt", "vae/config.json",
    "vae/diffusion_pytorch_model.safetensors", "Qwen3-Embedding-0.6B/config.json",
    "Qwen3-Embedding-0.6B/model.safetensors", "Qwen3-Embedding-0.6B/tokenizer.json",
)


def _selected_model_name(root: Path) -> str:
    """选择本机已安装的主模型，默认优先 Turbo 以改善独奏音色。

    没有 Turbo 时回退到已有的 Base 安装，保证旧的本地安装仍能启动。
    """
    requested = (os.getenv("CUEARC_ACESTEP_MODEL") or "auto").strip()
    if requested and requested.lower() != "auto":
        return requested
    turbo = root / "checkpoints" / "acestep-v15-turbo" / "model.safetensors"
    return "acestep-v15-turbo" if turbo.is_file() else "acestep-v15-base"


def _required_files_for(root: Path) -> tuple[str, ...]:
    model = _selected_model_name(root)
    return (
        f"{model}/config.json", f"{model}/model.safetensors",
        f"{model}/silence_latent.pt", *REQUIRED_FILES[3:],
    )


def _port_busy() -> bool:
    # 不向占用端口的未知程序发送任何音乐参数或参考音轨。
    with socket.socket() as sock:
        sock.settimeout(0.1)
        return sock.connect_ex(("127.0.0.1", 8001)) == 0


class LocalACEStep:
    def __init__(self, api_url: str, backend: str):
        self.platform = ace_install.target_platform()
        self.enabled = (
            backend.strip().lower() == "local"
            and api_url.rstrip("/").lower() in ("http://127.0.0.1:8001", "http://localhost:8001")
            and self.platform is not None
            and os.getenv("CUEARC_ACESTEP_AUTOSTART", "1").lower() not in ("0", "false", "off")
        )
        root = os.getenv("CUEARC_ACESTEP_DIR") or "~/.local/share/cuearc/ACE-Step-1.5"
        self.root = Path(os.path.expanduser(root)).absolute()
        self.device = None
        self._probe = asyncio.Lock()
        self.installer = ace_install.ModelInstaller(self.root)
        self.log = (Path.home() / "Library/Logs/CueArc/acestep-managed.log" if self.platform == "mac"
                    else self.root.parent / "acestep-managed.log")
        self._process: asyncio.subprocess.Process | None = None
        self._lock = asyncio.Lock()
        self._started_at: float | None = None
        self._failed = False

    def _active_root(self):
        return self.installer.root if ace_install.complete(self.installer.root) else self.root

    async def detect(self, refresh=False):
        async with self._probe:
            if refresh or self.device is None:
                self.device = await asyncio.to_thread(device_profile.inspect_device, self.platform)
        return self.device

    def _selected_lm(self, root):
        profile = (self.device or {}).get("profile", "standard")
        return device_profile.preferred_lm(profile, root / "checkpoints", ace_install.has_boost(root))

    def install_info(self):
        root = self._active_root()
        installed = self._installation() == "idle"
        info = self.installer.status()
        return {**info, "installed": installed, "enabled": self.enabled,
                "device": self.device, "boost_bytes": ace_install.LM4_TOTAL,
                "boost": self.installer.boost_status(root) if installed else None,
                "next_lm": self._selected_lm(root) if installed else None,
                "model": self._model(root) if installed else None}

    def _model(self, root):
        return "acestep-v15-turbo" if root == self.installer.root else _selected_model_name(root)

    def _installation(self) -> str:
        root = self._active_root()
        if not self.enabled or not root.is_dir():
            return "manual"
        if root == self.installer.root:
            return "idle"
        binary = root / ".venv/bin/acestep-api" if self.platform == "mac" else ace_install.interpreter(root)
        if not (binary.is_file() and os.access(binary, os.X_OK)):
            return "incomplete"
        if self.platform == "mac" and not SCRIPT.is_file():
            return "incomplete"
        try:
            for name in _required_files_for(root):
                file = root / "checkpoints" / name
                if not file.is_file() or file.stat().st_size == 0:
                    return "incomplete"
        except OSError:
            return "incomplete"
        return "idle"

    async def state(self, service: dict, *, start: bool = False) -> str:
        """健康检查只读。只有本机页面发起准备请求时才允许启动。"""
        async with self._lock:
            if service.get("models_initialized") is True:
                self._started_at = None
                self._failed = False
                return "ready"
            if service:
                return "uninitialized"
            installation = self._installation()
            if installation != "idle":
                return installation

            if self._process is not None and self._process.returncode is not None:
                self._failed = True
                self._process = None
                self._started_at = None
            if self._started_at is not None:
                if time.monotonic() - self._started_at < START_TIMEOUT:
                    return "starting"
                if not start:
                    return "timeout"
                # 仅在用户主动重试且本机 API 仍未监听时，结束卡在加载阶段的子进程。
                if not _port_busy():
                    await self._stop_child()
                self._started_at = None
            if self._process is not None:
                # 已加载的模型可能正忙于生成，不要因一次健康检查超时就杀掉它。
                return "unreachable"
            if _port_busy():
                return "busy"
            if not start:
                return "failed" if self._failed else "idle"
            try:
                await self._spawn()
            except (OSError, ValueError):
                logger.exception("Failed to start local ACE-Step")
                self._failed = True
                return "failed"
            self._started_at = time.monotonic()
            self._failed = False
            return "starting"

    async def _spawn(self) -> None:
        root = self._active_root()
        model = self._model(root)
        self.log.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(self.log, os.O_WRONLY | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
        with os.fdopen(fd, "wb") as log:
            env = ace_install._clean_env()
            env.update(CUEARC_ACESTEP_DIR=str(root), CUEARC_ACESTEP_MODEL=model,
                       HF_HUB_OFFLINE="1", ACESTEP_CONFIG_PATH=model)
            await self.detect()
            lm = self._selected_lm(root)
            env["CUEARC_ACESTEP_INIT_LLM"] = "true" if lm else "false"
            if lm:
                env["ACESTEP_LM_MODEL_PATH"] = lm
            if self.platform != "windows":
                import fcntl
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    return
                os.fchmod(fd, 0o600)
            log.truncate(0)
            if self.platform == "mac":
                args = ["/bin/bash", str(SCRIPT)]
            else:
                env.update(ACESTEP_DEVICE="auto", ACESTEP_INIT_LLM=env.get("CUEARC_ACESTEP_INIT_LLM", "false"),
                           ACESTEP_NO_INIT="false", ACESTEP_USE_FLASH_ATTENTION="false", PYTHONUTF8="1")
                args = [str(ace_install.interpreter(root)), "-m", "acestep.api_server",
                        "--host", "127.0.0.1", "--port", "8001"]
            self._process = await asyncio.create_subprocess_exec(
                *args, cwd=root, env=env, stdin=asyncio.subprocess.DEVNULL,
                stdout=log, stderr=asyncio.subprocess.STDOUT, start_new_session=self.platform != "windows",
                creationflags=0x08000000 if self.platform == "windows" else 0,
            )

    async def _stop_child(self) -> None:
        process = self._process
        if process is not None and process.returncode is None:
            try:
                process.terminate()
                try:
                    await asyncio.wait_for(process.wait(), 8)
                except asyncio.TimeoutError:
                    process.kill()
                    await process.wait()
            except ProcessLookupError:
                pass
        self._process = None

    async def stop(self) -> None:
        await self.installer.pause()
        async with self._lock:
            await self._stop_child()
            self._started_at = None
            self._failed = False
