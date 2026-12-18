"""Verify a packaged CueArc server, the assets it serves and the bundled binaries."""

import json
import os
from pathlib import Path
import shutil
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


def test_server(package: Path) -> None:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = str(sock.getsockname()[1])

    env = dict(os.environ, PORT=port,
               OUTPUT_DIR=str(package / "output/sessions"),
               PROJECTS_DIR=str(package / "output/projects"),
               SOUNDFONT_DIR=str(package / "soundfonts"),
               ACESTEP_API_URL="http://127.0.0.1:1")
    server = package / "CueArc" / ("CueArc.exe" if WINDOWS else "CueArc")
    http = build_opener(ProxyHandler({}))

    def fetch(path: str, mime: str | None = None) -> bytes:
        with http.open(f"http://127.0.0.1:{port}/{path}", timeout=5) as response:
            if mime and response.headers.get_content_type() != mime:
                raise ValueError(f"Unexpected content type for {path}")
            return response.read()

    if not WINDOWS:
        # Use the actual double-click script, with browser opening suppressed for CI.
        server = package / "Start-CueArc.command"
        env["CUEARC_NO_BROWSER"] = "1"
    process = subprocess.Popen([str(server)], cwd=package, env=env)
    try:
        if WINDOWS:
            # Exercise the exact startup readiness check without opening a browser in CI.
            subprocess.run(["cmd.exe", "/d", "/c", "Start-CueArc.bat", "--wait-only"],
                           env=env, cwd=package, check=True, timeout=100)
        deadline = time.monotonic() + 90
        while True:
            if process.poll() is not None:
                raise RuntimeError(f"Server exited with code {process.returncode}")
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
        if not WINDOWS:
            again = subprocess.run([str(server)], cwd=package, env=env, check=True,
                                   capture_output=True, timeout=10)
            if f"http://127.0.0.1:{port}/".encode() not in again.stdout:
                raise ValueError("Repeated launch did not reuse the running CueArc instance")
        print("Verified launcher, homepage, project API, SoundFont, hand model, lesson video and repertoire.")
    finally:
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()


def main(artifact: str, launcher: str) -> None:
    archive = ROOT / "dist-pkg" / f"{artifact}.zip"
    with tempfile.TemporaryDirectory(prefix="cuearc-") as tmp:
        # macOS unzip preserves executable permissions and the framework layout.
        if WINDOWS:
            shutil.unpack_archive(archive, tmp)
        else:
            subprocess.run(["unzip", "-q", str(archive), "-d", tmp], check=True)
        package = Path(tmp) / artifact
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
        start = package / launcher
        if not start.is_file() or (not WINDOWS and not os.access(start, os.X_OK)):
            raise ValueError(f"Unusable launcher: {launcher}")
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
        test_server(package)


if __name__ == "__main__":
    main(*sys.argv[1:])
