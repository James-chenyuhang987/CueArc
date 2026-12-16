#!/bin/bash
# Exercise the shared port selection without binding sockets or opening a browser.
set -eu
cd "$(dirname "$0")/../.."
source scripts/launcher-macos.sh

cuearc_ready() {
  [[ "$1" == "${ready:-}" ]] || return 1
  cuearc_ready_url="$1?cuearc-build=123"
}
cuearc_in_use() { [[ " $busy " == *" $1 "* ]]; }
cuearc_open() { printf 'reuse %s\n' "$1"; }

busy=""
cuearc_select_port ""
[[ "$port" == 3000 && "$url" == "http://127.0.0.1:3000/" ]]

busy="3000 3010"
cuearc_select_port "" >/dev/null
[[ "$port" == 3011 && "$url" == "http://127.0.0.1:3011/" ]]

ready="$url"
[[ "$(cuearc_select_port "")" == "reuse ${ready}?cuearc-build=123" ]]
ready=""
cuearc_select_port 3131
[[ "$url" == "http://127.0.0.1:3131/" ]]

busy="3000 3010 3011 3012 3013 3014 3015 3016 3017 3018 3019"
for invalid in "" 0 -1 bad 0001 65536 3000 3015; do
  if cuearc_select_port "$invalid" 2>/dev/null; then
    printf 'Unexpected port selection for "%s"\n' "$invalid" >&2
    exit 1
  fi
done
echo "Verified default, fallback, reuse, overrides, conflicts and invalid ports."
