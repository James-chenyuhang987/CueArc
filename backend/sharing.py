"""独立的手机入口，只提供遥控页面、静态资源与配对通道。"""

import asyncio
from contextlib import nullcontext
from pathlib import Path
import socket
from typing import Callable
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
import uvicorn

TUNNEL_PORT = 3001
LAN_PORT = 3002
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


def request_authority(connection) -> str:
    return connection.headers.get("host", "").lower()


def local_desktop(connection, *, websocket: bool = False) -> bool:
    host = request_authority(connection)
    try:
        authority = urlsplit(f"//{host}")
        if (authority.hostname not in LOOPBACK_HOSTS or authority.username is not None
                or authority.path or authority.query or authority.fragment):
            return False
        authority.port  # 校验端口格式
    except ValueError:
        return False
    if not connection.client or connection.client.host not in LOOPBACK_HOSTS:
        return False

    origin = connection.headers.get("origin")
    if origin is not None:
        expected = f"http://{host}"
        if origin.lower() != expected:
            return False
    elif websocket:
        return False
    return connection.headers.get("sec-fetch-site") not in {"cross-site", "same-site"}


def browser_origin_matches(websocket) -> bool:
    # 两种手机接入方式在浏览器端都是 HTTPS。隧道与源站之间使用回环 HTTP。
    return websocket.headers.get("origin", "").lower() == f"https://{request_authority(websocket)}"


class ShareServer(uvicorn.Server):
    def capture_signals(self):
        # 同一进程内运行，生命周期由 CueArc 主站管理。
        return nullcontext()


class ShareListener:
    def __init__(self, host: str, port: int):
        self.host = host
        self.port = port
        self.server: ShareServer | None = None
        self.task: asyncio.Task | None = None
        self.lock = asyncio.Lock()

    @property
    def running(self) -> bool:
        return bool(self.server and self.server.started and self.task and not self.task.done())

    async def start(self, app: FastAPI, cert_dir: Path | None = None) -> None:
        async with self.lock:
            if self.running:
                return
            config = uvicorn.Config(
                app, host=self.host, port=self.port, proxy_headers=False, access_log=False,
                lifespan="off", timeout_graceful_shutdown=3, ws="websockets", ws_max_size=4096,
                log_level="warning", log_config=None,
                ssl_certfile=str(cert_dir / "dev-cert.pem") if cert_dir else None,
                ssl_keyfile=str(cert_dir / "dev-key.pem") if cert_dir else None,
            )
            config.load()
            server = ShareServer(config)
            listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            try:
                listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                listener.bind((self.host, self.port))
                listener.setblocking(False)
                task = asyncio.create_task(server.serve(sockets=[listener]))
                self.server, self.task = server, task
                while not server.started and not task.done():
                    await asyncio.sleep(0.01)
                if task.done():
                    await task
                    raise OSError("手机分享服务启动失败")
            except BaseException:
                if self.server is server and self.task:
                    self.task.cancel()
                    await asyncio.gather(self.task, return_exceptions=True)
                    self.server, self.task = None, None
                listener.close()
                raise

    async def stop(self) -> None:
        async with self.lock:
            if self.server is not None and self.task is not None:
                self.server.should_exit = True
                await self.task
            self.server, self.task = None, None


def mobile_app(dist: Path, conduct_socket: Callable) -> FastAPI:
    share = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @share.middleware("http")
    async def private_link(request, call_next):
        response = await call_next(request)
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Permissions-Policy"] = "microphone=()"
        return response

    @share.get("/")
    async def mobile_home():
        return RedirectResponse("/remote")

    @share.get("/remote")
    async def remote_page():
        index = dist / "index.html"
        if not index.is_file():
            raise HTTPException(503, "请先构建 CueArc 前端")
        return FileResponse(index, headers={"Cache-Control": "no-store"})

    @share.get("/icon.svg")
    async def icon():
        path = dist / "icon.svg"
        if not path.is_file():
            raise HTTPException(404)
        return FileResponse(path)

    share.mount("/assets", StaticFiles(directory=dist / "assets"), name="mobile-assets")
    share.add_api_websocket_route("/ws/conduct/{room_id}", conduct_socket)
    return share
