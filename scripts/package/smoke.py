"""Verify a packaged CueArc server, the assets it serves and the bundled binaries."""

import json
import os
import re
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener


ROOT = Path(__file__).resolve().parents[2]
WINDOWS = sys.platform == "win32"


def check_lesson_video(base_url: str) -> None:
    path = "assets/lesson-media/one-beat-generated.mp4"
    original = (ROOT / "frontend/public" / path).read_bytes()
    http = build_opener(ProxyHandler({}))
    # Exercise the desktop route and the byte requests used for seeking.
    url = f"{base_url}/{path}"
    with http.open(url, timeout=5) as response:
        if response.headers.get_content_type() != "video/mp4" or response.read() != original:
            raise ValueError("Missing or invalid one-beat lesson video")
    request = Request(url, headers={"Range": "bytes=0-31"})
    with http.open(request, timeout=5) as response:
        if (response.status != 206 or response.headers.get("Content-Range") != f"bytes 0-31/{len(original)}"
                or response.read() != original[:32]):
            raise ValueError("Lesson video does not support byte-range playback")


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def test_server(executable: Path, data: Path, *, automatic: bool = False) -> None:
    port = None if automatic else free_port()
    debug_port = free_port()
    data.mkdir(parents=True, exist_ok=True)
    (data / "updates.json").write_text('{"automatic":false}', encoding="utf-8")
    env = dict(os.environ, PORT="" if automatic else str(port), CUEARC_DATA_DIR=str(data),
               ACESTEP_API_URL="http://127.0.0.1:1")
    http = build_opener(ProxyHandler({}))

    def fetch(path: str, mime: str | None = None) -> bytes:
        with http.open(f"http://127.0.0.1:{port}/{path}", timeout=5) as response:
            if mime and response.headers.get_content_type() != mime:
                raise ValueError(f"Unexpected content type for {path}")
            return response.read()

    command = [str(executable), f"--remote-debugging-port={debug_port}"]
    process = subprocess.Popen(command, cwd=data.parent, env=env)
    try:
        deadline = time.monotonic() + 90
        while True:
            if process.poll() is not None:
                raise RuntimeError(f"Server exited with code {process.returncode}")
            if port is None:
                log = data / "backend.log"
                match = log.is_file() and re.search(
                    r"Uvicorn running on http://127\.0\.0\.1:(\d+)", log.read_text(encoding="utf-8", errors="replace"))
                if not match:
                    if time.monotonic() > deadline:
                        raise TimeoutError("No automatic port reported by the packaged backend")
                    time.sleep(0.2)
                    continue
                port = int(match[1])
                if port in (3000, 3001, 3002):
                    raise ValueError(f"Desktop selected a busy or reserved port: {port}")
            try:
                page = fetch("", "text/html")
                break
            except URLError:
                if time.monotonic() > deadline:
                    raise
                time.sleep(0.5)

        if page != (ROOT / "frontend/dist/index.html").read_bytes():
            raise ValueError("The application did not serve the built homepage")
        if json.loads(fetch("api/projects"))["projects"]:
            raise ValueError("Unexpected projects in a fresh package")
        model = json.loads(fetch("api/acestep/install"))
        if model["running"] or model["enabled"]:
            raise ValueError("Unexpected model setup on a custom service address")
        if json.loads(fetch("api/health"))["score"]["renderer"] != "sf2":
            raise ValueError("Missing default SoundFont")
        for path, mime in [
            ("icon.svg", "image/svg+xml"), ("apple-touch-icon.png", "image/png"),
            ("mediapipe/models/hand_landmarker.task", None),
            ("mediapipe/wasm/vision_wasm_internal.wasm", None),
        ]:
            if fetch(path, mime) != (ROOT / "frontend/dist" / path).read_bytes():
                raise ValueError(f"Missing or damaged asset: {path}")
        check_lesson_video(f"http://127.0.0.1:{port}")
        for path in (ROOT / "assets/repertoire").iterdir():
            if path.suffix in {".mid", ".mp3", ".pdf"}:
                if fetch(f"repertoire/{path.name}") != path.read_bytes():
                    raise ValueError(f"Damaged repertoire file: {path.name}")
        subprocess.run(["node", str(ROOT / "scripts/package/check-window.cjs"), str(debug_port),
                        f"http://127.0.0.1:{port}/"], check=True, timeout=60)
        subprocess.run([str(executable)], cwd=data.parent, env=env, check=True, timeout=15)
        if process.poll() is not None:
            raise ValueError("A second launch stopped the original desktop app")
        subprocess.run(["node", str(ROOT / "scripts/package/check-window.cjs"), str(debug_port),
                        f"http://127.0.0.1:{port}/", "--close"], check=True, timeout=60)
        process.wait(timeout=30)
        if process.returncode != 0:
            raise ValueError(f"Desktop app returned {process.returncode}")
        if not (data / "output/projects").is_dir() or not (data / "config.env").is_file():
            raise ValueError("User data was not created outside the installation directory")
        if not is_closed(port):
            raise ValueError("Local service continued running after the application closed")
        print("Verified the desktop window, local service, assets, project storage, second launch and shutdown.")
    except Exception:
        if (data / "backend.log").is_file():
            print((data / "backend.log").read_text(encoding="utf-8", errors="replace")[-6000:])
        raise
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def is_closed(port: int) -> bool:
    with socket.socket() as sock:
        sock.settimeout(2)
        return sock.connect_ex(("127.0.0.1", port)) != 0


def mac_install(artifact: str, folder: Path) -> Path:
    archive = ROOT / "dist-pkg" / f"{artifact}.zip"
    zip_dir = folder / "ZIP alternative"
    subprocess.run(["ditto", "-x", "-k", str(archive), str(zip_dir)], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(zip_dir / "CueArc.app")], check=True)
    mount = folder / "CueArc DMG"
    subprocess.run(["hdiutil", "attach", "-nobrowse", "-readonly", "-mountpoint", str(mount),
                    str(ROOT / "dist-pkg" / f"{artifact}.dmg")], check=True)
    app = folder / "CueArc.app"
    try:
        if os.readlink(mount / "Applications") != "/Applications":
            raise ValueError("DMG is missing the Applications drag-to-install link")
        subprocess.run(["ditto", str(mount / "CueArc.app"), str(app)], check=True)
    finally:
        subprocess.run(["hdiutil", "detach", str(mount)], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    # Update only the isolated DMG copy, then run the startup tests against the result.
    subprocess.run(["node", str(ROOT / "scripts/package/check-mac-update.cjs"),
                    str(archive), str(app)], check=True, timeout=240)
    return app / "Contents" / "MacOS" / "CueArc"


def windows_install(artifact: str, folder: Path) -> Path:
    installer = ROOT / "dist-pkg" / f"{artifact}-Setup.exe"
    install = folder.resolve() / "Installed CueArc"
    subprocess.run(f'"{installer}" /S /D={install}', check=True, timeout=120)
    executable = install / "CueArc.exe"
    # Resolve shortcut targets the same way Windows Explorer does.
    targets = subprocess.check_output(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
        "$ErrorActionPreference = 'Stop'; $w = New-Object -ComObject WScript.Shell; "
        "$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'CueArc.lnk'; "
        "$menu = Get-ChildItem ([Environment]::GetFolderPath('Programs')) -Filter 'CueArc.lnk' -Recurse; "
        "if (!(Test-Path $desktop) -or !$menu) { throw 'Missing desktop or Start menu shortcut' }; "
        "$targets = @(foreach ($file in (@($desktop) + @($menu.FullName))) { $w.CreateShortcut($file).TargetPath }); "
        "ConvertTo-Json -InputObject $targets -Compress"],
        text=True, timeout=30)
    # Explorer resolves short/long Windows path names to the same installed file.
    for target in json.loads(targets):
        if not executable.is_file() or not Path(target).is_file() or not os.path.samefile(target, executable):
            raise ValueError(f"Incorrect shortcut target: {target}; expected {executable}")
    return executable


def main(artifact: str) -> None:
    # NSIS runs the uninstaller from a temporary child process on Windows. Its
    # directory handle can survive the parent process for a short time.
    with tempfile.TemporaryDirectory(prefix="cuearc-", ignore_cleanup_errors=WINDOWS) as tmp:
        folder = Path(tmp)
        executable = windows_install(artifact, folder) if WINDOWS else mac_install(artifact, folder)
        package = (executable.parent / "resources/cuearc" if WINDOWS
                   else executable.parent.parent / "Resources/cuearc")
        for path in ("LICENSE", "THIRD_PARTY_NOTICES.md", "licenses/Apache-2.0.txt",
                     "CHANGELOG.md", "docs/CHANGELOG.md", "docs/USER_GUIDE.md"):
            if (package / path).read_bytes() != (ROOT / path).read_bytes():
                raise ValueError(f"Missing or stale project document: {path}")
        for dependency in ("react", "react-dom", "@fontsource/noto-serif-sc", "@fontsource/source-serif-4"):
            source = ROOT / "frontend/node_modules" / dependency / "LICENSE"
            if (package / "licenses/frontend" / dependency / "LICENSE").read_bytes() != source.read_bytes():
                raise ValueError(f"Missing or stale dependency license: {dependency}")
        settings = (package / "config.env").read_text(encoding="utf-8")
        if any(line.strip() and not line.lstrip().startswith("#") for line in settings.splitlines()):
            raise ValueError("The distributed config.env must be a comment-only template")
        if not executable.is_file() or (not WINDOWS and not os.access(executable, os.X_OK)):
            raise ValueError(f"Unusable desktop executable: {executable}")
        if WINDOWS and (package / "fluidsynth").is_dir():
            # Exercise the real executable, with no Chocolatey shims on PATH.
            exe = package / "fluidsynth/fluidsynth.exe"
            env = dict(os.environ, PATH=str(Path(os.environ["SystemRoot"]) / "System32"))
            # One violin A4. Some Windows builds have no long CLI options.
            track = bytes.fromhex("00 c0 28 00 90 45 60 81 70 80 45 00 00 ff 2f 00")
            midi = package / "note.mid"
            midi.write_bytes(bytes.fromhex("4d546864 00000006 0000 0001 01e0")
                             + b"MTrk" + len(track).to_bytes(4, "big") + track)
            wav = package / "note.wav"
            subprocess.run([str(exe), "-n", "-i", "-q", "-T", "wav", "-F", str(wav),
                            str(package / "soundfonts/orchestral.sf2"), str(midi)],
                           env=env, cwd=package, check=True, timeout=30)
            audio = wav.read_bytes()
            if audio[:4] != b"RIFF" or audio[8:12] != b"WAVE" or not any(audio[1024:]):
                raise ValueError("FluidSynth did not render the sample note")
        try:
            test_server(executable, folder / "User Data")
            # A fixed free port alone cannot catch failures in the default startup path.
            with socket.socket() as busy:
                if is_closed(3000):
                    busy.bind(("127.0.0.1", 3000))
                    busy.listen()
                test_server(executable, folder / "Automatic Port", automatic=True)
        finally:
            if WINDOWS:
                uninstaller = executable.parent / "Uninstall CueArc.exe"
                if uninstaller.is_file():
                    subprocess.run([str(uninstaller), "/S"], cwd=folder, check=True, timeout=120)
                    deadline = time.monotonic() + 30
                    while executable.exists() and time.monotonic() < deadline:
                        time.sleep(0.25)
                    if executable.exists():
                        raise ValueError("Windows uninstaller did not remove the desktop application")


if __name__ == "__main__":
    main(*sys.argv[1:])
