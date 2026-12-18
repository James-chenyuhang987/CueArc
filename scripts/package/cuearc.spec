# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller 打包配置：CueArc 后端（onedir 模式）。

用法（在项目根目录执行）：
    pyinstaller scripts/package/cuearc.spec --noconfirm

产物：dist/CueArc/（目录内含可执行文件 + _internal/），
由 scripts/package/assemble.sh 组装成最终发布包。
"""

import os

from PyInstaller.utils.hooks import collect_all

# PyInstaller 6 起，spec 里的相对路径按 **spec 文件所在目录** 解析，不再按运行时
# 的当前目录。写 "scripts/package/entry.py" 会被拼成
# scripts/package/scripts/package/entry.py 而找不到文件，所以下面一律用
# SPECPATH（PyInstaller 注入的 spec 所在目录）拼绝对路径。
SPEC_DIR = os.path.abspath(SPECPATH)  # noqa: F821 —— 由 PyInstaller 注入
ROOT = os.path.abspath(os.path.join(SPEC_DIR, os.pardir, os.pardir))

# uvicorn[standard] 的依赖多为动态导入，逐个 collect_all 保证运行时能找到
# 后端在 __file__ 的上级目录读取曲目和助手指南。冻结后在 _internal 中保留相同布局。
datas = [
    (os.path.join(ROOT, "assets", "repertoire"), "assets/repertoire"),
    (os.path.join(ROOT, "docs", "USER_GUIDE.md"), "docs"),
    (os.path.join(ROOT, "LICENSE"), "."),
    (os.path.join(ROOT, "THIRD_PARTY_NOTICES.md"), "."),
    (os.path.join(ROOT, "licenses", "Apache-2.0.txt"), "licenses"),
]
if os.name == "posix":
    datas.append((os.path.join(ROOT, "scripts", "start-acestep.command"), "scripts"))
binaries, hiddenimports = [], []
for _pkg in ("uvicorn", "websockets", "httpx", "aiofiles", "httptools", "watchfiles"):
    _d, _b, _h = collect_all(_pkg)
    datas += _d
    binaries += _b
    hiddenimports += _h

a = Analysis(
    [os.path.join(SPEC_DIR, "entry.py")],
    pathex=[ROOT],  # 项目根：让 `from backend import app` 及包内相对导入可解析
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    excludes=["tkinter"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="CueArc",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    console=True,  # 保留控制台窗口：双击启动器后能看到日志，便于排查
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=True,
    name="CueArc",
)
