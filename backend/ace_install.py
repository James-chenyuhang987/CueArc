"""Explicit, resumable ACE-Step setup. Never execute a URL or path from the UI."""
from __future__ import annotations

import asyncio
from contextlib import contextmanager
import hashlib
import logging
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import zipfile

import httpx

if __package__:
    from .ace_assets import REVISION, SOURCE, UV, WEIGHTS, LM4_REVISION, LM4_WEIGHTS
else:
    from ace_assets import REVISION, SOURCE, UV, WEIGHTS, LM4_REVISION, LM4_WEIGHTS

logger = logging.getLogger(__name__)
HUB = f"https://huggingface.co/ACE-Music/Ace-Step1.5/resolve/{REVISION}/"
TOTAL = sum(size for size, _ in WEIGHTS.values())
LM4_HUB = f"https://huggingface.co/ACE-Music/acestep-5Hz-lm-4B/resolve/{LM4_REVISION}/"
LM4_TOTAL = sum(size for size, _ in LM4_WEIGHTS.values())
MARKER = ".cuearc-installed"


def target_platform():
    cpu = platform.machine().lower()
    if sys.platform == "darwin" and cpu == "arm64":
        return "mac"
    if cpu in ("amd64", "x86_64") and sys.platform in ("linux", "win32"):
        return "windows" if sys.platform == "win32" else "linux"
    return None


def interpreter(root):
    return root / (".venv/Scripts/python.exe" if sys.platform == "win32" else ".venv/bin/python")


def _size(p):
    try:
        return p.stat().st_size if p.is_file() and not p.is_symlink() else 0
    except OSError:
        return 0


def complete(root):
    try:
        return ((root / MARKER).read_text() == REVISION and interpreter(root).is_file()
                and (root / "acestep/api_server.py").is_file()
                and (sys.platform != "darwin" or os.access(root / ".venv/bin/acestep-api", os.X_OK))
                and all(_size(root / "checkpoints" / f) == size for f, (size, _) in WEIGHTS.items()))
    except (OSError, UnicodeError):
        return False


@contextmanager
def _exclusive(path):
    # The standalone app and the source launcher can share the same model directory.
    with path.open("a+b") as lock:
        lock.seek(0)
        try:
            if sys.platform == "win32":
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as e:
            raise InstallError("另一个 CueArc 窗口正在安装，请稍后重新检测。") from e
        yield


class InstallError(Exception):
    pass


async def _valid(file, size, digest):
    if _size(file) != size:
        return False
    h = hashlib.sha256()
    with file.open("rb") as stream:
        while chunk := stream.read(4 * 1024 * 1024):
            h.update(chunk)
            await asyncio.sleep(0)
    return h.hexdigest() == digest


async def _download(client, url, path, size, digest):
    """Resume only a matching byte range. Publish nothing until the SHA-256 matches."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if await _valid(path, size, digest):
        return
    # A corrupted full-size file must not occupy space twice during a retry.
    if path.is_file() or path.is_symlink():
        path.unlink()
    part = path.with_name(path.name + ".part")
    if part.is_symlink():
        raise InstallError("临时文件路径异常，请检查模型目录。")
    for attempt in range(3):
        offset = _size(part)
        if offset >= size:
            if await _valid(part, size, digest):
                part.replace(path)
                return
            part.unlink()
            offset = 0
        headers = {"Accept-Encoding": "identity"}
        if offset:
            headers["Range"] = f"bytes={offset}-"
        try:
            async with client.stream("GET", url, headers=headers) as res:
                res.raise_for_status()
                if res.url.scheme != "https":
                    raise InstallError("下载地址异常，已停止安装。")
                if res.status_code == 200:
                    offset = 0
                elif (res.status_code != 206 or
                      res.headers.get("content-range") != f"bytes {offset}-{size - 1}/{size}"):
                    raise InstallError("下载源不支持当前续传位置，请稍后重试。")
                with part.open("ab" if offset else "wb") as out:
                    async for chunk in res.aiter_bytes(512 * 1024):
                        if out.tell() + len(chunk) > size:
                            raise InstallError("文件大小不符，已停止安装。")
                        out.write(chunk)
            if _size(part) == size:
                if not await _valid(part, size, digest):
                    part.unlink()
                    raise InstallError("文件校验未通过，请重新下载。已完成的文件会保留。")
                part.replace(path)
                return
        except httpx.HTTPError as e:
            if attempt == 2:
                raise InstallError(f"连接 {httpx.URL(url).host} 失败。请检查网络后继续下载。") from e
        await asyncio.sleep(attempt + 1)
    raise InstallError("下载中断，已保留进度。请检查网络后继续。")


def _unpack(source, wheel, root):
    # Both archives have pinned, verified digests. Extract only the uv executable
    # and a new copy of the official source, never over an existing user checkout.
    exe = "uv.exe" if sys.platform == "win32" else "uv"
    tool = root.parent / exe
    with zipfile.ZipFile(wheel) as z:
        entry = next(i for i in z.namelist() if i.endswith("/scripts/" + exe))
        if tool.is_symlink() or root.is_symlink():
            raise InstallError("运行环境路径异常，已停止安装。")
        tool.write_bytes(z.read(entry))
        tool.chmod(0o700)
    if not root.exists():
        with tempfile.TemporaryDirectory(dir=root.parent) as staging, zipfile.ZipFile(source) as z:
            z.extractall(staging)
            folder, = Path(staging).iterdir()
            folder.rename(root)
    return tool


def _clean_env():
    keys = ("HOME", "PATH", "USER", "USERPROFILE", "SYSTEMROOT", "SYSTEMDRIVE", "LOCALAPPDATA",
            "APPDATA", "TEMP", "TMP", "TMPDIR", "LANG", "COMSPEC", "PATHEXT", "PROGRAMFILES",
            "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY")
    return {k: v for k, v in os.environ.items() if k.upper() in keys}


async def _run(args, cwd):
    opts = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {"start_new_session": True}
    with (cwd.parent / "setup.log").open("ab") as log:
        proc = await asyncio.create_subprocess_exec(
            *map(str, args), cwd=cwd, env=_clean_env(), stdin=subprocess.DEVNULL,
            stdout=log, stderr=subprocess.STDOUT, **opts)
        try:
            if await asyncio.wait_for(proc.wait(), 3600):
                raise InstallError("运行环境安装失败。请检查网络和磁盘空间后重试。")
        finally:
            if proc.returncode is None:
                try:
                    proc.kill()
                except ProcessLookupError:
                    pass
                await proc.wait()


def has_boost(root):
    folder = root / "checkpoints/acestep-5Hz-lm-4B"
    return all(_size(folder / name) == size for name, (size, _) in LM4_WEIGHTS.items())


def _received(folder, manifest):
    count = 0
    for name, (size, _) in manifest.items():
        file = folder / name
        count += size if _size(file) == size else min(_size(file.with_name(file.name + ".part")), size)
    return count


class ModelInstaller:
    def __init__(self, original):
        self.original = original
        self.platform = target_platform()
        self.folder = original.parent / "cuearc-ace-1.5-turbo"
        self.root = self.folder / "engine"
        self.task = None
        self.boost_root = None
        self.include_boost = False
        self.phase = "idle"
        self.error = ""
        self.current = ""

    @property
    def running(self):
        return self.task is not None and not self.task.done()

    def status(self):
        done = _received(self.root / "checkpoints", WEIGHTS)
        base = next((p for p in self.folder.parents if p.is_dir()), Path.home())
        try:
            available = shutil.disk_usage(base).free
        except OSError:
            available = None
        extra = 5_000_000_000 if self.platform == "mac" else 16_000_000_000
        runtime_ready = interpreter(self.root).is_file() and (self.folder / ".runtime-ready").is_file()
        required = TOTAL - done + (500_000_000 if runtime_ready else extra)
        if self.boost_root:
            boost = self.boost_status(self.boost_root)
            done, available, required = boost["downloaded"], boost["available"], boost["required"]
        return dict(phase=self.phase, running=self.running, error=self.error, current=self.current,
                    include_boost=self.include_boost, boost_job=bool(self.boost_root), total=LM4_TOTAL if self.boost_root else TOTAL, downloaded=done, platform=self.platform, available=available,
                    required=required, partial=bool(done or self.folder.is_dir()))

    def boost_status(self, root):
        folder = root / "checkpoints"
        stage = folder / ".cuearc-4b-partial"
        installed = has_boost(root)
        received = LM4_TOTAL if installed else _received(stage, LM4_WEIGHTS)
        try:
            available = shutil.disk_usage(folder).free
        except OSError:
            available = None
        return dict(installed=installed, partial=stage.is_dir(), total=LM4_TOTAL,
                    downloaded=received, required=LM4_TOTAL - received + 500_000_000, available=available,
                    conflict=not installed and (folder / "acestep-5Hz-lm-4B").exists())

    def start(self, *, boost_root=None, include_boost=False):
        if self.running:
            return
        if not self.platform:
            raise InstallError("这台电脑不支持自动安装，请使用标准模式。")
        self.boost_root = boost_root
        self.include_boost = include_boost
        info = self.status()
        if include_boost:
            info["required"] += LM4_TOTAL
        if info["available"] is not None and info["available"] < info["required"]:
            raise InstallError("磁盘空间不足，请释放空间后重新检测。")
        self.phase, self.current, self.error = "preparing", "", ""
        self.task = asyncio.create_task(self._run_install())

    async def pause(self):
        if self.running:
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
            if self.phase != "done":
                self.phase = "paused"

    async def _run_install(self):
        try:
            self.folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            with _exclusive(self.folder / "install.lock"):
                async with httpx.AsyncClient(follow_redirects=True, timeout=60) as client:
                    if self.boost_root:
                        await self._boost(client, self.boost_root)
                    elif not complete(self.root):
                        await self._install(client)
                    if self.include_boost:
                        self.boost_root = self.root
                        await self._boost(client, self.root)
                self.phase = "done"
        except asyncio.CancelledError:
            self.phase = "paused"
            raise
        except Exception as e:
            self.phase = "error"
            logger.warning("ACE-Step installation interrupted (%s)", type(e).__name__)
            self.error = str(e) if isinstance(e, InstallError) else "安装未完成，请检查网络、文件权限和磁盘空间后重试。"

    async def _boost(self, client, root):
        # Stage beside the destination. A cancelled enhancement must never break the base model.
        if has_boost(root):
            return
        folder = root / "checkpoints"
        stage, final = folder / ".cuearc-4b-partial", folder / "acestep-5Hz-lm-4B"
        if stage.is_symlink() or final.exists():
            raise InstallError("已有其他版本的 4B 文件，已保留原目录。")
        self.phase, self.current = "weights", "acestep-5Hz-lm-4B"
        for name, (size, digest) in LM4_WEIGHTS.items():
            await _download(client, LM4_HUB + name, stage / name, size, digest)
        self.phase = "checking"
        stage.rename(final)

    async def _install(self, client):
        self.phase = "runtime"
        source, wheel = self.folder / "source.zip", self.folder / "uv.whl"
        for file, (url, size, digest) in [(source, SOURCE), (wheel, UV[self.platform])]:
            await _download(client, url, file, size, digest)
        tool = _unpack(source, wheel, self.root)
        (self.root / MARKER).unlink(missing_ok=True)
        await _run([tool, "sync", "--frozen", "--no-dev", "--managed-python", "--python", "3.11"], self.root)
        await _run([interpreter(self.root), "-c", "import torch, acestep.api_server"], self.root)
        (self.folder / ".runtime-ready").touch()
        self.phase = "weights"
        for name, (size, digest) in WEIGHTS.items():
            self.current = name.split("/")[0]
            dest = self.root / "checkpoints" / name
            existing = self.original / "checkpoints" / name
            if _size(dest) != size and await _valid(existing, size, digest):
                dest.parent.mkdir(parents=True, exist_ok=True)
                tmp = dest.with_name(dest.name + ".part")
                if not tmp.is_symlink():
                    # Close the writer before releasing the lock on pause.
                    with existing.open("rb") as old, tmp.open("wb") as out:
                        while chunk := old.read(2 * 1024 * 1024):
                            out.write(chunk)
                            await asyncio.sleep(0)
            await _download(client, HUB + name, dest, size, digest)
        self.phase = "checking"
        for code in (self.root / "acestep/models/turbo").glob("*.py"):
            if code.name != "__init__.py":
                shutil.copyfile(code, self.root / "checkpoints/acestep-v15-turbo" / code.name)
        (self.root / MARKER).write_text(REVISION)
        if not complete(self.root):
            raise InstallError("组件未安装完整，请继续安装。")
