"""按需启动本机已安装的 ACE-Step。只管理由当前 CueArc 启动的子进程。"""
from __future__ import annotations

import asyncio
import logging
import os
from pathlib import Path
import platform
import socket
import sys
import time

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
        f"{model}/silence_latent.pt", *REQUIRED_FILES[2:],
    )


def _port_busy() -> bool:
    # 不向占用端口的未知程序发送任何音乐参数或参考音轨。
    with socket.socket() as sock:
        sock.settimeout(0.1)
        return sock.connect_ex(("127.0.0.1", 8001)) == 0


class LocalACEStep:
    def __init__(self, api_url: str, backend: str):
        self.enabled = (
            backend.strip().lower() == "local"
            and api_url.rstrip("/").lower() in ("http://127.0.0.1:8001", "http://localhost:8001")
            and sys.platform == "darwin" and platform.machine() == "arm64"
            and os.getenv("CUEARC_ACESTEP_AUTOSTART", "1").lower() not in ("0", "false", "off")
        )
        root = os.getenv("CUEARC_ACESTEP_DIR") or "~/.local/share/cuearc/ACE-Step-1.5"
        self.root = Path(os.path.expanduser(root)).absolute()
        self.log = Path.home() / "Library/Logs/CueArc/acestep-managed.log"
        self._process: asyncio.subprocess.Process | None = None
        self._lock = asyncio.Lock()
        self._started_at: float | None = None
        self._failed = False

    def _installation(self) -> str:
        if not self.enabled or not self.root.is_dir():
            return "manual"
        binary = self.root / ".venv/bin/acestep-api"
        if not (SCRIPT.is_file() and binary.is_file() and os.access(binary, os.X_OK)):
            return "incomplete"
        try:
            for name in _required_files_for(self.root):
                file = self.root / "checkpoints" / name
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
        import fcntl  # 仅在 Apple 芯片 Mac 上调用

        self.log.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(self.log, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "wb") as log:
            # 初始化期间 8001 尚未监听。子进程通过标准输出持有锁，防止多窗口重复加载模型。
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return
            os.fchmod(fd, 0o600)
            log.truncate(0)
            env = {key: os.environ[key] for key in ("HOME", "USER", "LANG", "TMPDIR", "PATH")
                   if key in os.environ}
            env.update(CUEARC_ACESTEP_DIR=str(self.root), HF_HUB_OFFLINE="1")
            self._process = await asyncio.create_subprocess_exec(
                "/bin/bash", str(SCRIPT), env=env, stdin=asyncio.subprocess.DEVNULL,
                stdout=log, stderr=asyncio.subprocess.STDOUT, start_new_session=True,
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
        async with self._lock:
            await self._stop_child()
            self._started_at = None
            self._failed = False
