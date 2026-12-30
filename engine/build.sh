#!/usr/bin/env bash
# Builds the map engine that the website loads.
set -euo pipefail
# blood finds the package from the working directory.
cd "$(dirname "${BASH_SOURCE[0]}")"
blood build . --target wasm32-unknown-unknown --emit cdylib -o ../web/static/map/engine.wasm
chmod 644 ../web/static/map/engine.wasm
