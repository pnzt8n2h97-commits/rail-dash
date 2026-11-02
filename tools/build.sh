#!/bin/sh
# Regenerates 3d/index.html and gta/ from the root index.html + 3d/r3d.js. Edit those (and tools/*), never the generated files.
set -e
cd "$(dirname "$0")"
python3 build3d.py
python3 buildgta.py
