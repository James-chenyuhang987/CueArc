# macOS 源码版和启动包共用。只在未指定端口时自动切换。
cuearc_ready() {
  local response page checksum
  response="$(/usr/bin/curl -q -ifsS --noproxy '*' --max-time 1 --max-filesize 65536 "$1" 2>/dev/null)" || return 1
  page="${response#*$'\r\n\r\n'}"
  if [[ -n "${CUEARC_BACKEND_BUILD:-}" ]]; then
    [[ "$response" == *$'\r\nx-cuearc-backend: '"$CUEARC_BACKEND_BUILD"$'\r\n'* ]] || return 1
  fi
  [[ "$page" == *'<title>拍弧 CueArc</title>'* && "$page" == *'/assets/'* ]] || return 1
  [[ -z "${cuearc_expected_home:-}" || "$page" == "$cuearc_expected_home" ]] || return 1
  # The URL changes with the built homepage so a browser can open the new assets immediately.
  checksum="$(printf '%s' "$page" | /usr/bin/cksum)" || return 1
  cuearc_ready_url="$1?cuearc-build=${checksum%% *}"
}

cuearc_in_use() {
  /usr/sbin/lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
}

cuearc_open() {
  if [[ "${CUEARC_NO_BROWSER:-}" == 1 ]] || ! /usr/bin/open "$1"; then
    printf '请在浏览器中打开 %s\n' "$1"
  else
    printf 'CueArc 已在浏览器打开。%s\n' "$1"
  fi
}

# 成功后给调用方提供 port 和 url。已经启动时直接复用，保留 3001、3002 给手机分享。
cuearc_select_port() {
  local requested="${1:-}"
  local candidates=(3000 3010 3011 3012 3013 3014 3015 3016 3017 3018 3019)
  if [[ -n "$requested" ]]; then
    if ! [[ "$requested" =~ ^[1-9][0-9]{0,4}$ ]] || (( requested > 65535 )); then
      echo "端口号必须是 1 到 65535 之间的整数。" >&2
      return 1
    fi
    candidates=("$requested")
  fi

  for port in "${candidates[@]}"; do
    url="http://127.0.0.1:$port/"
    if cuearc_ready "$url"; then
      cuearc_open "$cuearc_ready_url"
      exit 0
    fi
    if ! cuearc_in_use "$port"; then
      if [[ -z "$requested" && "$port" != 3000 ]]; then
        printf '端口 3000 已占用，CueArc 将使用 %s\n' "$url"
      fi
      return 0
    fi
  done
  if [[ -n "$requested" ]]; then
    printf '端口 %s 已占用，请指定其他端口或使用自动选择。\n' "$requested" >&2
  else
    echo "没有可用的默认端口，请指定其他端口后重试。" >&2
  fi
  return 1
}
