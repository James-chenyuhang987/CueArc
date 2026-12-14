#!/bin/bash
set -eu

cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
port="${CUEARC_PORT:-3000}"
url="http://127.0.0.1:$port/"
python=".venv/bin/python"
backend_pid=""

fail() {
  printf '\n%s\n' "$1" >&2
  exit 1
}

cuearc_ready() {
  local page
  page="$(/usr/bin/curl -fsS --noproxy '*' --max-time 1 "$url" 2>/dev/null)" || return 1
  [[ "$page" == *'<title>拍弧 CueArc</title>'* && "$page" == *'/assets/'* ]]
}

open_cuearc() {
  if /usr/bin/open "$url"; then
    printf 'CueArc 已在浏览器打开。%s\n' "$url"
  else
    printf 'CueArc 已启动，请在浏览器访问 %s\n' "$url"
  fi
}

stop_backend() {
  if [[ -n "$backend_pid" ]]; then
    kill -TERM "$backend_pid" 2>/dev/null || true
    wait "$backend_pid" 2>/dev/null || true
  fi
}

if ! [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] || (( port > 65535 )); then
  fail "CUEARC_PORT 必须是 1 到 65535 之间的端口号。"
fi

if cuearc_ready; then
  open_cuearc
  exit 0
fi

[[ -x "$python" ]] || fail "找不到项目的 Python 环境。请按 README 的快速开始安装依赖。"
if /usr/sbin/lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
  fail "端口 $port 正被其他服务使用。请先释放该端口，再重新打开 CueArc。"
fi

index="frontend/dist/index.html"
if [[ ! -s "$index" || ! -d frontend/dist/assets ]] ||
   [[ -n "$(find frontend/src frontend/public frontend/scripts frontend/index.html frontend/package-lock.json frontend/vite.config.ts -newer "$index" -print -quit)" ]]; then
  command -v npm >/dev/null || fail "找不到 npm。请安装 Node.js，再重新打开 CueArc。"
  if [[ ! -x frontend/node_modules/.bin/vite ]]; then
    printf '正在安装前端依赖…\n'
    npm --prefix frontend ci || fail "安装前端依赖失败，请查看上方日志。"
  fi
  printf '正在构建 CueArc 前端…\n'
  npm --prefix frontend run build || fail "构建失败，请查看上方日志。"
fi

trap stop_backend EXIT
trap 'exit 0' INT TERM HUP

printf '正在启动 CueArc…\n'
"$python" -m uvicorn backend.app:app --host 127.0.0.1 --port "$port" --no-proxy-headers &
backend_pid=$!

for ((attempt = 0; attempt < 80; attempt++)); do
  if cuearc_ready; then
    open_cuearc
    printf '按 Control+C 可以停止 CueArc。\n'
    wait "$backend_pid"
    exit 0
  fi
  kill -0 "$backend_pid" 2>/dev/null || fail "CueArc 启动失败，请查看上方日志。"
  sleep 0.5
done

fail "等待 CueArc 启动超时，请查看上方日志。"
