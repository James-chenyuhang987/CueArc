#!/bin/bash
set -eu
umask 077

install_dir="${CUEARC_ACESTEP_DIR:-$HOME/.local/share/cuearc/ACE-Step-1.5}"
if [[ ! -x "$install_dir/.venv/bin/acestep-api" ]]; then
  echo "找不到 $install_dir/.venv/bin/acestep-api。若已安装到其他目录，请设置 CUEARC_ACESTEP_DIR。" >&2
  exit 1
fi

if lsof -nP -iTCP:8001 -sTCP:LISTEN >/dev/null 2>&1; then
  echo "端口 8001 已在使用。请在 CueArc 的「生成」页查看服务状态。" >&2
  exit 1
fi

cd "$install_dir"
export PATH="$install_dir/.venv/bin:/opt/homebrew/bin:$PATH"
export ACESTEP_CONFIG_PATH=acestep-v15-base
export ACESTEP_DEVICE=mps
export ACESTEP_INIT_LLM=false
export ACESTEP_NO_INIT=false
export ACESTEP_USE_FLASH_ATTENTION=false
exec .venv/bin/acestep-api --host 127.0.0.1 --port 8001
