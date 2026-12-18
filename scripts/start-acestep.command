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
model="${CUEARC_ACESTEP_MODEL:-auto}"
if [[ "$model" == "auto" || -z "$model" ]]; then
  if [[ -s "$install_dir/checkpoints/acestep-v15-turbo/model.safetensors" ]]; then
    model=acestep-v15-turbo
  else
    model=acestep-v15-base
  fi
fi
export CUEARC_ACESTEP_MODEL="$model"
export ACESTEP_CONFIG_PATH="$model"
export ACESTEP_DEVICE=mps
# 有足够统一内存时启用本地 5Hz LM。它会先整理每件乐器的提示词和语义，
# 对弦乐分轨的音色一致性更好。低内存 Mac 仍保持基础模式，避免启动时 OOM。
init_llm="${CUEARC_ACESTEP_INIT_LLM:-auto}"
if [[ "$init_llm" == "auto" ]]; then
  init_llm=false
  memory_bytes="$(/usr/sbin/sysctl -n hw.memsize 2>/dev/null || echo 0)"
  for lm_model in acestep-5Hz-lm-1.7B acestep-5Hz-lm-0.6B; do
    if [[ -f "$install_dir/checkpoints/$lm_model/model.safetensors" ]] &&
       (( memory_bytes >= 21474836480 )); then
      init_llm=true
      export ACESTEP_LM_MODEL_PATH="$lm_model"
      break
    fi
  done
fi
export ACESTEP_INIT_LLM="$init_llm"
export ACESTEP_NO_INIT=false
export ACESTEP_USE_FLASH_ATTENTION=false
exec .venv/bin/acestep-api --host 127.0.0.1 --port 8001
