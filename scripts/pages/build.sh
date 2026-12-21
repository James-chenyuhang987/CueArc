#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
site=build/pages/CueArc
export VITE_CUEARC_REVISION="${GITHUB_SHA:-$(git rev-parse HEAD 2>/dev/null || true)}"
npm --prefix frontend run build -- --mode pages --base /CueArc/ --outDir "../$site" --emptyOutDir
frontend/node_modules/.bin/esbuild scripts/pages/pieces.ts --bundle --platform=node --format=esm --outfile=build/pieces.mjs
node build/pieces.mjs | "${PYTHON:-python3}" scripts/pages/render.py "$site"

"${PYTHON:-python3}" scripts/pages/templates.py "$site"
"${PYTHON:-python3}" scripts/pages/samples.py "$site"

mkdir -p "$site/repertoire" "$site/licenses"
cp assets/repertoire/sousa-washington-post.mp3 "$site/repertoire/"
cp LICENSE THIRD_PARTY_NOTICES.md "$site/"
cp licenses/Apache-2.0.txt backend/soundfonts/FluidR3_GM-LICENSE.txt "$site/licenses/"
node scripts/package/copy-frontend-licenses.mjs "$site/licenses/frontend"
for file in index.html templates.json mediapipe/models/hand_landmarker.task mediapipe/wasm/vision_wasm_internal.{js,wasm} assets/lesson-media/one-beat-generated.mp4; do
  test -s "$site/$file" || { echo "Missing $file" >&2; exit 1; }
done
grep -q 'src="/CueArc/assets/' "$site/index.html"
