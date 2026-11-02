# Rail Dash

An endless-runner browser game: dodge trains, jump barriers, slide under bars, grab coins.
Single file (`index.html`), no build step, no dependencies. Funk/disco soundtrack is synthesised live with WebAudio.

- Controls: swipe or arrows/WASD (change lane, jump, slide); tap = jump; M = mute.
- Live: https://rail-dash-eight.vercel.app
- Deploy: static site, just serve `index.html`.

## Development
- Edit `index.html` (game logic, shared by every version), `3d/r3d.js` (3D renderer), `3d/net.js` (co-op) and `tools/*`.
- `3d/index.html` and `gta/*` are generated: run `sh tools/build.sh` after any change.
- Run the regression tests before pushing: `node tests/run.js` (needs Playwright + Chromium). They cover roofs, launch ramps, obstacles, forks, pickups, rush hour, the chase and co-op.
