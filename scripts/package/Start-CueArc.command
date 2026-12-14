#!/bin/bash
#
# CueArc 一键启动（macOS）——双击本文件即可，无需任何命令行。
#
# 首次运行若系统提示「无法验证开发者」：右键点本文件 → 打开 → 再点「打开」一次即可。
# 如需停止：回到终端窗口按 Ctrl+C，或直接关掉终端窗口。

cd "$(cd "$(dirname "$0")" && pwd)" || exit 1

# 可选配置（TME 云端生成密钥、端口等）：用文本编辑器打开同目录 config.env 填写
if [ -f config.env ]; then
  set -a
  # shellcheck disable=SC1091
  source config.env
  set +a
fi

# 运行时数据（生成的项目/音频）写入解压目录，便于持久化
export OUTPUT_DIR="$(pwd)/output/sessions"
export PROJECTS_DIR="$(pwd)/output/projects"
mkdir -p "$OUTPUT_DIR" "$PROJECTS_DIR"

# 写谱演奏模式的音源与外部合成器。打包后 backend/config.py 的 __file__ 落在
# _internal/ 里，靠它推不出这两个路径，所以由启动器显式指定。
export SOUNDFONT_DIR="$(pwd)/soundfonts"
export SCORE_PREFS_PATH="$(pwd)/output/score_prefs.json"
if [ -x "$(pwd)/fluidsynth/fluidsynth" ]; then
  export PATH="$(pwd)/fluidsynth:$PATH"
  export DYLD_LIBRARY_PATH="$(pwd)/fluidsynth:${DYLD_LIBRARY_PATH:-}"
fi

echo "▶ 正在启动 CueArc 后端…"
./CueArc/CueArc &
BACKEND_PID=$!

# 首次解压后，系统可能需要较长时间检查应用。确认首页已就绪再打开浏览器。
url="http://127.0.0.1:${PORT:-3000}/"
stop_backend() {
  kill -TERM "$BACKEND_PID" 2>/dev/null || true
  wait "$BACKEND_PID" 2>/dev/null || true
}
trap stop_backend EXIT
trap 'exit 0' INT TERM HUP
for ((attempt=0; attempt<180; attempt++)); do
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo "CueArc 未能启动，请查看上方日志。" >&2
    exit 1
  fi
  if curl --noproxy '*' -fsS --max-time 1 "$url" 2>/dev/null | grep -Fq '<title>拍弧 CueArc</title>'; then
    echo "▶ CueArc 已就绪，请保留此窗口。$url"
    open "$url" || echo "请在浏览器中打开 $url"
    wait "$BACKEND_PID"
    exit $?
  fi
  sleep 0.5
done
echo "等待 CueArc 启动超时，请查看上方日志。" >&2
exit 1
