#!/usr/bin/env bash
# Stage the frozen server, frontend and resources for the desktop installers.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PKG_DIR="$ROOT/dist-pkg/payload"
rm -rf "$PKG_DIR"
mkdir -p "$PKG_DIR"

# 1) PyInstaller onedir 产物（含可执行文件与 _internal/）
[ -d "$ROOT/dist/CueArc" ] || { echo "!! 找不到 dist/CueArc，先运行 pyinstaller" >&2; exit 1; }
cp -R "$ROOT/dist/CueArc" "$PKG_DIR/CueArc"

# 2) 前端构建产物（backend/app.py 的 / 路由从这里 serve index.html）
[ -f "$ROOT/frontend/dist/index.html" ] || { echo "!! 找不到 frontend/dist/index.html，先 npm run build" >&2; exit 1; }
mkdir -p "$PKG_DIR/frontend"
cp -R "$ROOT/frontend/dist" "$PKG_DIR/frontend/dist"
# netinfo.py 读 frontend/package.json 拿版本号，一并带上（读取失败也有兜底）
cp "$ROOT/frontend/package.json" "$PKG_DIR/frontend/package.json"

# 3) 音源（写谱演奏模式的采样音色）。放在包内固定位置，启动器用
#    SOUNDFONT_DIR 指过去 —— 打包后 backend/config.py 的 __file__ 落在
#    _internal/ 里，靠它推路径会找不到。
if [ -d "$ROOT/backend/soundfonts" ]; then
  mkdir -p "$PKG_DIR/soundfonts"
  cp -R "$ROOT/backend/soundfonts/." "$PKG_DIR/soundfonts/"
  echo "==> 已带上音源：$(du -sh "$PKG_DIR/soundfonts" | cut -f1)"
else
  echo "⚠️  backend/soundfonts 不存在，发布包将只有内置合成音色"
fi

# 4) fluidsynth 及其依赖库（可选，由 CI 的 bundle-fluidsynth 步骤准备）
if [ -d "$ROOT/dist-deps/fluidsynth" ]; then
  mkdir -p "$PKG_DIR/fluidsynth"
  cp -R "$ROOT/dist-deps/fluidsynth/." "$PKG_DIR/fluidsynth/"
  chmod +x "$PKG_DIR/fluidsynth/fluidsynth" 2>/dev/null || true
  echo "==> 已带上 fluidsynth：$(du -sh "$PKG_DIR/fluidsynth" | cut -f1)"
fi

cp "$ROOT/scripts/package/config.env" "$PKG_DIR/config.env"
cp "$ROOT/scripts/package/PACKAGE_README.txt" "$PKG_DIR/README.txt"
cp "$ROOT/LICENSE" "$ROOT/THIRD_PARTY_NOTICES.md" "$ROOT/CHANGELOG.md" "$PKG_DIR/"
mkdir -p "$PKG_DIR/docs" "$PKG_DIR/licenses"
cp "$ROOT/docs/CHANGELOG.md" "$ROOT/docs/USER_GUIDE.md" "$PKG_DIR/docs/"
cp "$ROOT/licenses/Apache-2.0.txt" "$PKG_DIR/licenses/"
node "$ROOT/scripts/package/copy-frontend-licenses.mjs" "$PKG_DIR/licenses/frontend"
mkdir -p "$PKG_DIR/scripts"
cp "$ROOT/scripts/dev-certs.sh" "$PKG_DIR/scripts/dev-certs.sh"

echo "==> CueArc desktop resources: $PKG_DIR"
