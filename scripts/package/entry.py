"""
PyInstaller 打包入口：以零代码修改方式启动 CueArc 后端。

为什么需要这个文件：
  backend/app.py 用 `Path(__file__).resolve().parent.parent` 推导项目根，
  打包后模块位于 `_internal/` 下，推导路径会错（找不到 frontend/dist）。
  这里在 import 后把 frontend/dist 的位置显式指回去，并挂载网页资源和摄像头模型，
  与 app.py 生产模式的挂载行为保持一致，不改动任何业务代码。

运行时数据目录（output/）由启动器通过环境变量 OUTPUT_DIR / PROJECTS_DIR
交给 backend/config.py（它本来就支持环境变量覆盖），同样无需改代码。
"""
import os
import sys
from pathlib import Path

# PyInstaller onedir 模式下 sys._MEIPASS 指向解压根/_internal，其 parent 即解压根
APP_ROOT = (
    Path(sys._MEIPASS).parent
    if getattr(sys, "_MEIPASS", None)
    else Path(__file__).resolve().parent
)

# The desktop main process checks release digests, version, bundle ID and code signature first.
# Swap on one volume, so a power loss cannot leave a gap at the application path.
if sys.platform == "darwin" and getattr(sys, "frozen", False) and sys.argv[1:2] == ["--cuearc-swap"]:
    import ctypes
    active = APP_ROOT.parents[3]
    candidate = Path(sys.argv[2]).resolve()
    if (active.suffix != ".app" or candidate.name != "CueArc.app"
            or not candidate.parent.name.startswith(".cuearc-update-")
            or candidate.parent.parent != active.parent or not candidate.is_dir()):
        raise SystemExit(2)
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renamex_np(os.fsencode(candidate), os.fsencode(active), 2) != 0:
        raise SystemExit(1)
    raise SystemExit(0)

# 先让 backend 包完成常规 import（含 /api /audio /project-audio 挂载等）
from backend import app as backend_app  # noqa: E402

# 前端 dist 的位置要按两种布局分别找。
#   ① APP_ROOT/frontend/dist        —— PyInstaller 刚构建完的 dist/CueArc/，CI 冒烟测试用
#   ② APP_ROOT.parent/frontend/dist —— 真正发出去的包，assemble.sh 把可执行文件收进
#                                      解压根/CueArc/，前端是它的**兄弟**而不是子目录
# 早先只找 ①，于是发布包解压后双击启动，首页返回的是 app.py 那段「前端还没有构建
# 产物」的 JSON 兜底（那也是 200，所以冒烟测试照样绿）。
_dist = next(
    (p for p in (APP_ROOT / "frontend" / "dist", APP_ROOT.parent / "frontend" / "dist")
     if (p / "index.html").is_file()),
    APP_ROOT / "frontend" / "dist",
)
if _dist.exists() and _dist != backend_app.FRONTEND_DIST_DIR:
    backend_app.FRONTEND_DIST_DIR = _dist
    backend_app.mount_frontend_assets(_dist)


def main() -> None:
    import uvicorn

    port = int(os.environ.get("PORT", "3000"))
    # 直接传 app 对象而非字符串，避免打包环境下二次 import 出问题
    config = uvicorn.Config(backend_app.app, host="127.0.0.1", port=port,
                            log_level="info", proxy_headers=False, timeout_graceful_shutdown=3)
    server = uvicorn.Server(config)
    if os.environ.get("CUEARC_DESKTOP_PARENT") == "1":
        # The desktop process owns this pipe. EOF also stops the backend if its parent crashes.
        from threading import Thread

        def watch_parent():
            sys.stdin.buffer.read()
            server.should_exit = True

        Thread(target=watch_parent, daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
