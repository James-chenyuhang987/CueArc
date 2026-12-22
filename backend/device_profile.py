"""Conservative local defaults. Hardware and measurements never leave the device."""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import subprocess
import sys

GIB = 1024 ** 3
LM4 = "acestep-5Hz-lm-4B"
LM17 = "acestep-5Hz-lm-1.7B"
LM06 = "acestep-5Hz-lm-0.6B"


def _query(*args):
    try:
        return subprocess.check_output(
            args, timeout=3, stderr=subprocess.DEVNULL, text=True, errors="replace",
            creationflags=subprocess.CREATE_NO_WINDOW if sys.platform == "win32" else 0,
        ).strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _ram():
    try:
        if sys.platform == "win32":
            import ctypes
            kb = ctypes.c_ulonglong()
            if ctypes.windll.kernel32.GetPhysicallyInstalledSystemMemory(ctypes.byref(kb)):
                return kb.value * 1024
            return 0
        return os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE")
    except (AttributeError, OSError, ValueError):
        return 0


def classify(platform, ram, gpu="", vram=0):
    # Leave room for the OS, camera and audio engine. Use accelerator 0 (ACE-Step default).
    profile = "standard"
    if platform == "mac" and ram >= 16 * GIB:
        profile = "4B" if ram >= 32 * GIB else "1.7B" if ram >= 20 * GIB else "turbo"
    elif platform in ("linux", "windows") and ram >= 15 * GIB and vram >= 8 * GIB:
        profile = "4B" if vram >= 20 * GIB and ram >= 30 * GIB else "1.7B" if vram > 12 * GIB else "turbo"
    if profile in ("1.7B", "4B") and not lm_enabled():
        profile = "turbo"
    return {"ram": ram, "gpu": gpu, "vram": vram, "profile": profile}


def inspect_device(platform):
    ram = _ram()
    if platform == "mac":
        return classify(platform, ram, _query("/usr/sbin/sysctl", "-n", "machdep.cpu.brand_string") or "Apple 芯片")
    if platform in ("windows", "linux"):
        smi = shutil.which("nvidia-smi")
        if smi:
            line = _query(smi, "--id=0", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits")
            name, _, size = line.rpartition(",")
            if name and size.strip().isdigit():
                return classify(platform, ram, name.strip()[:80], int(size) * 1024**2)
    return classify(platform, ram)


def lm_enabled():
    disabled = ("0", "off", "false", "no")
    return all(os.getenv(option, "").strip().lower() not in disabled
               for option in ("CUEARC_ACESTEP_INIT_LLM", "ACESTEP_USE_LM"))


def preferred_lm(profile: str, checkpoints: Path, has_4b: bool):
    # Explicit service settings win. Never ask ACE-Step to fetch a missing LM on launch.
    policy = os.getenv("CUEARC_ACESTEP_INIT_LLM", "auto").strip().lower()
    if not lm_enabled():
        return None
    if profile == "4B" and has_4b:
        return LM4
    if profile in ("4B", "1.7B") or policy in ("1", "true", "yes", "on"):
        candidates = (LM17, LM06)
    elif profile == "turbo":
        candidates = (LM06,)
    else:
        return None
    for lm in candidates:
        files = [checkpoints / lm / f for f in ("config.json", "model.safetensors", "tokenizer.json")]
        try:
            if all(f.is_file() and f.stat().st_size > 0 for f in files):
                return lm
        except OSError:
            continue
    return None
