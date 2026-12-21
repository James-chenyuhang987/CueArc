#!/bin/bash
set -eu

cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
source scripts/launcher-macos.sh
python=".venv/bin/python"
backend_pid=""

# 让 CueArc 后端和按需启动的 ACE-Step 使用同一主模型。Turbo 对独奏音色的
# 音区约束更稳定，缺少 Turbo 时自动沿用 Base。也同步选择匹配的推理步数。
acestep_root="${CUEARC_ACESTEP_DIR:-$HOME/.local/share/cuearc/ACE-Step-1.5}"
if [[ "${CUEARC_ACESTEP_MODEL:-auto}" == "auto" ]]; then
  if [[ -s "$acestep_root/checkpoints/acestep-v15-turbo/model.safetensors" ]]; then
    export CUEARC_ACESTEP_MODEL=acestep-v15-turbo
  else
    export CUEARC_ACESTEP_MODEL=acestep-v15-base
  fi
fi
if [[ -z "${ACESTEP_INFERENCE_STEPS:-}" ]]; then
  if [[ "$CUEARC_ACESTEP_MODEL" == "acestep-v15-turbo" ]]; then
    export ACESTEP_INFERENCE_STEPS=8
  else
    export ACESTEP_INFERENCE_STEPS=64
  fi
fi

fail() {
  printf '\n%s\n' "$1" >&2
  exit 1
}

stop_backend() {
  if [[ -n "$backend_pid" ]]; then
    kill -TERM "$backend_pid" 2>/dev/null || true
    wait "$backend_pid" 2>/dev/null || true
  fi
}

[[ -x "$python" ]] || fail "找不到项目的 Python 环境。请按 README 的快速开始安装依赖。"

# Vite copies lesson movies verbatim. A missing or truncated copy can be
# older than index.html and escape the usual modification-time check.
lesson_media_current() {
  local source
  for source in frontend/public/assets/lesson-media/*.mp4; do
    [[ -f "$source" ]] || continue
    cmp -s "$source" "frontend/dist/${source#frontend/public/}" || return 1
  done
  return 0
}

index="frontend/dist/index.html"
if [[ ! -s "$index" || ! -d frontend/dist/assets ]] || ! lesson_media_current ||
   [[ -n "$(find frontend/src frontend/public frontend/scripts frontend/index.html frontend/package.json frontend/package-lock.json frontend/vite.config.ts -newer "$index" -print -quit)" ]]; then
  command -v npm >/dev/null || fail "找不到 npm。请安装 Node.js，再重新打开 CueArc。"
  if [[ ! -x frontend/node_modules/.bin/vite ]]; then
    printf '正在安装前端依赖…\n'
    npm --prefix frontend ci || fail "安装前端依赖失败，请查看上方日志。"
  fi
  printf '正在构建 CueArc 前端…\n'
  npm --prefix frontend run build || fail "构建失败，请查看上方日志。"
fi

# 旧后端也会读最新的 dist。同一张首页不能证明进程已加载新的模型管理接口。
backend_checksum="$(
  # Finder 和终端可能使用不同的排序规则。只在计算版本时固定文件顺序。
  export LC_ALL=en_US.UTF-8
  for file in backend/*.py scripts/start-acestep.command; do
    [[ "$file" == backend/test_* ]] || /usr/bin/cksum "$file"
  done | /usr/bin/cksum
)"
export CUEARC_BACKEND_BUILD="${backend_checksum%% *}"
cuearc_expected_home="$(< "$index")"
cuearc_select_port "${CUEARC_PORT:-}"
trap stop_backend EXIT
trap 'exit 0' INT TERM HUP

printf '正在启动 CueArc…\n'
"$python" -m uvicorn backend.app:app --host 127.0.0.1 --port "$port" --no-proxy-headers &
backend_pid=$!

for ((attempt = 0; attempt < 80; attempt++)); do
  if cuearc_ready "$url"; then
    cuearc_open "$cuearc_ready_url"
    printf '按 Control+C 可以停止 CueArc。\n'
    wait "$backend_pid"
    exit 0
  fi
  kill -0 "$backend_pid" 2>/dev/null || fail "CueArc 启动失败，请查看上方日志。"
  sleep 0.5
done

fail "等待 CueArc 启动超时，请查看上方日志。"
