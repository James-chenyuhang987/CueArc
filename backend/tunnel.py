"""从「输出」页一键启停手机遥控专用的 cloudflared 隧道。"""

import asyncio
import logging
import re
import shutil
from collections import deque
from typing import Optional

if __package__:
    from .sharing import TUNNEL_PORT
else:
    from sharing import TUNNEL_PORT

logger = logging.getLogger(__name__)

# cloudflared 会把分配到的域名打印在一个 ASCII 方框里，形如
#   |  https://xxx-yyy-zzz.trycloudflare.com   |
TUNNEL_URL_RE = re.compile(r"https://[a-z0-9][a-z0-9-]*\.trycloudflare\.com")

# 输出里保留最近这么多行，失败时回传给前端好排查。
LOG_TAIL_LINES = 40


class TunnelManager:
    def __init__(self) -> None:
        self._proc: Optional[asyncio.subprocess.Process] = None
        self._url: Optional[str] = None
        self._error: Optional[str] = None
        self._port: Optional[int] = None
        self._log: deque[str] = deque(maxlen=LOG_TAIL_LINES)
        self._reader: Optional[asyncio.Task] = None
        self._lock = asyncio.Lock()

    # ---------- 查询 ----------

    @staticmethod
    def binary_available() -> bool:
        return shutil.which("cloudflared") is not None

    def status(self) -> dict:
        running = self._proc is not None and self._proc.returncode is None
        return {
            "available": self.binary_available(),
            "running": running,
            "url": self._url if running else None,
            "port": self._port,
            "error": self._error,
            "log_tail": list(self._log),
        }

    # ---------- 启停 ----------

    async def start(self) -> dict:
        async with self._lock:
            if self._proc is not None and self._proc.returncode is None:
                return self.status()

            if not self.binary_available():
                self._error = "没找到 cloudflared。安装：brew install cloudflared"
                return self.status()

            self._url = None
            self._error = None
            self._port = TUNNEL_PORT
            self._log.clear()

            try:
                self._proc = await asyncio.create_subprocess_exec(
                    "cloudflared", "tunnel", "--url", f"http://127.0.0.1:{TUNNEL_PORT}",
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.STDOUT,
                )
            except OSError as e:
                self._error = f"启动 cloudflared 失败：{e}"
                self._proc = None
                return self.status()

            self._reader = asyncio.create_task(self._read_output(self._proc))
            logger.info("tunnel: 已启动 cloudflared -> 127.0.0.1:%s", TUNNEL_PORT)
            # 域名要等几秒才会出现，前端轮询 status 拿结果。
            return self.status()

    async def _read_output(self, proc: asyncio.subprocess.Process) -> None:
        if proc.stdout is None:
            return
        try:
            async for raw in proc.stdout:
                line = raw.decode("utf-8", errors="replace").rstrip()
                if not line or self._proc is not proc:
                    continue
                self._log.append(line)
                if self._url is None:
                    match = TUNNEL_URL_RE.search(line)
                    if match:
                        self._url = match.group(0)
                        logger.info("tunnel: domain=%s", self._url)
        except Exception:
            logger.exception("tunnel: 读取输出异常")
        finally:
            code = await proc.wait()
            if self._proc is proc and code != 0:
                self._error = f"cloudflared 已退出（code={code}）。"
            logger.info("tunnel: cloudflared 已退出 code=%s", code)

    async def stop(self) -> dict:
        async with self._lock:
            proc = self._proc
            if proc is None or proc.returncode is not None:
                self._proc = None
                self._url = None
                return self.status()

            try:
                proc.terminate()
            except ProcessLookupError:
                pass
            try:
                await asyncio.wait_for(proc.wait(), timeout=5)
            except asyncio.TimeoutError:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
                await proc.wait()

            self._proc = None
            self._url = None
            self._error = None
            logger.info("tunnel: 已停止")
            return self.status()


manager = TunnelManager()
