// Rail Dash GTA-style renderer (fork of the 3D renderer: same scene, grittier golden-hour look): reads the game state each frame and draws a real 3D scene (three.js).
// Gameplay, audio and HUD live in index.html; nothing here changes the rules of the game.
import * as THREE from "three";
import { EffectComposer } from "../3d/lib/postprocessing/EffectComposer.js";
import { RenderPass } from "../3d/lib/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "../3d/lib/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "../3d/lib/postprocessing/ShaderPass.js";
import { OutputPass } from "../3d/lib/postprocessing/OutputPass.js";

const LANE_W = 2.2, ROOF = 2.6, RAMP_LEN = 5;
const SP = 16, NSLOT = 11, ARM_N = 11, ARM_LEN = 190, JR = 8;            // street is built from 16 m segments that are recycled as they pass
const BEND = 0.00042;                 // base curved-world strength (the road bows down toward the horizon)
const BEND_U = { value: new THREE.Vector2(0, -BEND) };   // x: sideways bend, y: hills (negative = falls away, positive = climbs)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const HUES = [8, 200, 140, 280, 40];

/* ---------- texture helpers (everything is painted once at start-up, no image files) ---------- */
function canvasTex(w, h, draw, opt = {}) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  if (opt.repeat !== false) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = opt.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = 8; t.needsUpdate = true;
  return t;
}
function speckle(g, w, h, n, lo, hi, alpha, sz, rnd) {
  for (let i = 0; i < n; i++) {
    const v = lo + ((rnd() * (hi - lo)) | 0);
    g.fillStyle = "rgba(" + v + "," + v + "," + (v - 2) + "," + alpha + ")";
    g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 0.6 + rnd() * sz, 0.6 + rnd() * sz, rnd() * 3, 0, 7); g.fill();
  }
}
function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}

function texBallast() {          // 6.8 m wide x 3.4 m long: gravel with a sleeper under every lane
  return canvasTex(512, 256, (g, w, h) => {
    const r = mulberry(7);
    g.fillStyle = "#47433f"; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 5200, 40, 150, 0.7, 2.4, r);
    for (const lx of [-LANE_W, 0, LANE_W]) {
      const cx = (lx + 3.4) / 6.8 * w, sw = 1.9 / 6.8 * w;
      for (let i = 0; i < 5; i++) {
        const y = (i + 0.5) * h / 5, th = 0.26 / 3.4 * h;
        g.fillStyle = "#3a2e26"; g.fillRect(cx - sw / 2, y - th / 2, sw, th);
        g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(cx - sw / 2, y - th / 2, sw, 2);
        g.strokeStyle = "rgba(90,70,55,.5)"; g.lineWidth = 1;
        for (let k = 0; k < 4; k++) { g.beginPath(); g.moveTo(cx - sw / 2, y - th / 2 + 3 + k * 3); g.lineTo(cx + sw / 2, y - th / 2 + 4 + k * 3); g.stroke(); }
      }
    }
    speckle(g, w, h, 1800, 70, 160, 0.8, 2.0, r);     // ballast stones over the sleeper ends
    for (let i = 0; i < 26; i++) {                     // oil stains
      g.fillStyle = "rgba(10,8,6,.16)"; g.beginPath(); g.ellipse(r() * w, r() * h, 8 + r() * 16, 3 + r() * 6, r() * 3, 0, 7); g.fill();
    }
  });
}
function texConcrete(joints) {
  return canvasTex(512, 512, (g, w, h) => {
    const r = mulberry(11);
    g.fillStyle = "#8a877f"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) {
      const gr = g.createRadialGradient(r() * w, r() * h, 0, r() * w, r() * h, 60 + r() * 90);
      gr.addColorStop(0, "rgba(40,38,34,.14)"); gr.addColorStop(1, "rgba(40,38,34,0)");
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
    speckle(g, w, h, 7000, 60, 190, 0.35, 1.6, r);
    if (joints) {
      g.strokeStyle = "rgba(25,22,20,.7)"; g.lineWidth = 3;
      g.beginPath(); g.moveTo(0, 1); g.lineTo(w, 1); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.moveTo(1, 0); g.lineTo(1, h); g.stroke();
    }
  });
}
// building facades: n x n windows per tile; lit windows are mirrored into an emissive map so they glow
function texFacade(kind, emissive) {
  const N = 8;
  return canvasTex(512, 512, (g, w, h) => {
    const r = mulberry(kind * 31 + 5), cell = w / N;
    if (emissive) { g.fillStyle = "#000"; g.fillRect(0, 0, w, h); }
    else if (kind === 0) {                 // brick
      g.fillStyle = "#6e3b2d"; g.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 8) for (let x = ((y / 8) % 2) * 12; x < w; x += 24) {
        const v = 90 + r() * 40; g.fillStyle = "rgb(" + (v + 35) + "," + (v - 20) + "," + (v - 38) + ")"; g.fillRect(x + 1, y + 1, 22, 6);
      }
    } else if (kind === 1) {               // precast concrete
      g.fillStyle = "#7c7a78"; g.fillRect(0, 0, w, h); speckle(g, w, h, 6000, 80, 160, 0.3, 1.5, r);
      g.strokeStyle = "rgba(20,20,20,.35)"; g.lineWidth = 2;
      for (let i = 0; i <= N; i++) { g.beginPath(); g.moveTo(0, i * cell); g.lineTo(w, i * cell); g.stroke(); }
    } else {                               // glass office
      g.fillStyle = "#18233a"; g.fillRect(0, 0, w, h);
    }
    for (let row = 0; row < N; row++) for (let col = 0; col < N; col++) {
      const x = col * cell, y = (N - 1 - row) * cell;                 // row 0 is the bottom of the tile = street level
      const ground = row === 0;
      const lit = ground ? r() < 0.8 : r() < (kind === 2 ? 0.55 : 0.38);
      const tone = r();
      const wx = x + (kind === 2 ? 3 : 12), wy = y + (kind === 2 ? 3 : 10), ww = cell - (kind === 2 ? 6 : 24), wh = cell - (kind === 2 ? 6 : 18) - (ground ? 0 : 0);
      if (emissive) {
        if (!lit) continue;
        const col2 = tone < 0.68 ? "#ffb85c" : tone < 0.9 ? "#e6f1ff" : "#7da4ff";
        g.fillStyle = col2; g.globalAlpha = ground ? 1 : 0.7 + r() * 0.3; g.fillRect(wx, wy, ww, wh); g.globalAlpha = 1;
        if (!ground && r() < 0.3) { g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(wx, wy, ww, wh * (0.25 + r() * 0.4)); }
        g.fillStyle = "rgba(0,0,0,.65)"; g.fillRect(wx + ww / 2 - 1, wy, 2, wh); g.fillRect(wx, wy + wh * 0.45, ww, 2);
      } else {
        if (kind !== 2) { g.fillStyle = "rgba(210,200,185,.55)"; g.fillRect(wx - 6, wy - 6, ww + 12, 4); g.fillStyle = "rgba(0,0,0,.4)"; g.fillRect(wx - 6, wy - 2, ww + 12, 2); }
        g.fillStyle = "#0b0f18"; g.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);                        // frame
        const gr = g.createLinearGradient(0, wy, 0, wy + wh);
        if (lit) { gr.addColorStop(0, "#4a3a2a"); gr.addColorStop(1, "#2a2018"); }
        else { gr.addColorStop(0, "#2a3a58"); gr.addColorStop(1, "#0b1220"); }
        g.fillStyle = gr; g.fillRect(wx, wy, ww, wh);
        g.fillStyle = "rgba(0,0,0,.6)"; g.fillRect(wx + ww / 2 - 1, wy, 2, wh);                      // mullion
        g.fillStyle = "rgba(160,190,230,.14)"; g.beginPath(); g.moveTo(wx, wy + wh); g.lineTo(wx + ww * 0.6, wy); g.lineTo(wx + ww, wy); g.lineTo(wx + ww * 0.4, wy + wh); g.fill();
        if (kind !== 2) { g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(wx - 4, wy + wh + 2, ww + 8, 3); }  // sill shadow
      }
    }
  });
}
// subway car side: brushed steel, window band, doors, livery stripe and a spray-can tag (8 m x 2.6 m)
const TAGS = ["SOUL", "FUNK", "RAIL", "DASH", "CREW", "KING"];
function texTrainSide(hue, emissive) {
  return canvasTex(1024, 332, (g, w, h) => {
    const r = mulberry(hue * 13 + 3), mx = w / 8, my = h / 2.6;
    if (emissive) { g.fillStyle = "#000"; g.fillRect(0, 0, w, h); }
    else {
      const bg = g.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, "#d3d7db"); bg.addColorStop(0.5, "#b4babf"); bg.addColorStop(1, "#6e747a");
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.strokeStyle = "rgba(255,255,255,.18)"; g.lineWidth = 1;
      for (let y = 0; y < h; y += 4) { g.beginPath(); g.moveTo(0, y + r() * 2); g.lineTo(w, y + r() * 2); g.stroke(); }
      g.fillStyle = "hsl(" + hue + ",70%,45%)"; g.fillRect(0, h - 1.05 * my, w, 0.28 * my);                // livery stripe
      g.fillStyle = "hsl(" + hue + ",70%,32%)"; g.fillRect(0, h - 0.77 * my, w, 0.05 * my);
      g.fillStyle = "#2b2f33"; g.fillRect(0, h - 0.32 * my, w, 0.32 * my);                               // skirt
    }
    // 2 doors + 3 windows per 8 m car
    const wins = [[0.35, 1.5], [2.1, 1.5], [4.4, 1.5], [6.15, 1.5]];
    const doors = [[1.85, 0.0], [5.9, 0.0]];
    for (const [x0, ww] of wins) {
      const x = x0 * mx, y = 0.55 * my, wd = ww * mx - (x0 === 2.1 ? 0.15 * mx : 0), ht = 1.05 * my;
      if (emissive) { g.fillStyle = "#ffcf8a"; roundRect(g, x, y, wd, ht, 10); g.fill(); g.fillStyle = "rgba(0,0,0,.55)"; for (let i = 0; i < 6; i++) g.fillRect(x + 8 + i * (wd / 6.5), y + 20 + r() * 30, 7 + r() * 6, ht - 30); }
      else {
        g.fillStyle = "#141a22"; roundRect(g, x - 4, y - 4, wd + 8, ht + 8, 12); g.fill();
        const gr = g.createLinearGradient(0, y, 0, y + ht); gr.addColorStop(0, "#3a4a60"); gr.addColorStop(1, "#1a232f");
        g.fillStyle = gr; roundRect(g, x, y, wd, ht, 10); g.fill();
      }
    }
    if (!emissive) {
      for (const [x0] of doors) {
        const x = x0 * mx, wd = 0.9 * mx;
        g.fillStyle = "#8e959b"; g.fillRect(x, 0.2 * my, wd, 1.95 * my);
        g.fillStyle = "#12171c"; g.fillRect(x + wd / 2 - 1.5, 0.2 * my, 3, 1.95 * my);
        g.fillStyle = "#1c242d"; g.fillRect(x + 8, 0.5 * my, wd / 2 - 14, 1.0 * my); g.fillRect(x + wd / 2 + 6, 0.5 * my, wd / 2 - 14, 1.0 * my);
      }
      for (let i = 0; i < 8; i++) { g.fillStyle = "rgba(0,0,0,.25)"; g.fillRect(i * mx, 0, 2, h); }
      // grime and a tag
      for (let i = 0; i < 24; i++) { const gr = g.createLinearGradient(0, 0, 0, h); g.fillStyle = "rgba(30,24,20," + (0.03 + r() * 0.05) + ")"; g.fillRect(r() * w, 0, 6 + r() * 20, h); }
      if (hue % 2 === 0 || hue === 140) {
        const word = TAGS[(hue + 2) % TAGS.length], cols = ["#ff3d7f", "#33e0ff", "#ffe14a", "#9bff3a"];
        g.save(); g.translate((0.4 + r() * 2) * mx, 1.7 * my); g.rotate(-0.04);
        g.font = "900 " + (0.95 * my) + "px 'Arial Black', Impact, sans-serif"; g.lineJoin = "round";
        g.lineWidth = 0.17 * my; g.strokeStyle = "#101010"; g.strokeText(word, 0, 0);
        g.lineWidth = 0.1 * my; g.strokeStyle = cols[(hue / 8 | 0) % 4]; g.strokeText(word, 0, 0);
        g.fillStyle = cols[((hue / 8 | 0) + 1) % 4]; g.fillText(word, 0, 0);
        g.restore();
      }
    }
  });
}
function texTrainFront(hue, emissive) {
  return canvasTex(256, 332, (g, w, h) => {
    if (emissive) {
      g.fillStyle = "#000"; g.fillRect(0, 0, w, h);
      g.fillStyle = "#fff"; for (const x of [46, w - 46]) { g.beginPath(); g.arc(x, h - 62, 15, 0, 7); g.fill(); }
      g.fillStyle = "#ffeeb0"; g.fillRect(w / 2 - 46, 18, 92, 12);                                      // destination board
      g.fillStyle = "rgba(255,200,120,.12)"; roundRect(g, 40, 50, w - 80, 150, 16); g.fill();
      return;
    }
    const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#cfd3d7"); bg.addColorStop(1, "#7a8086");
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = "hsl(" + hue + ",70%,42%)"; g.fillRect(0, h - 98, w, 22);
    g.fillStyle = "#22262a"; g.fillRect(0, h - 42, w, 42);
    g.fillStyle = "#101418"; roundRect(g, 36, 44, w - 72, 160, 18); g.fill();                           // windscreen
    const gr = g.createLinearGradient(0, 44, w, 204); gr.addColorStop(0, "#4a5f7a"); gr.addColorStop(0.5, "#1a2330"); gr.addColorStop(1, "#33445a");
    g.fillStyle = gr; roundRect(g, 42, 50, w - 84, 148, 14); g.fill();
    g.fillStyle = "#15191d"; g.fillRect(w / 2 - 50, 14, 100, 20);
    g.fillStyle = "#e8ecef"; for (const x of [46, w - 46]) { g.beginPath(); g.arc(x, h - 62, 17, 0, 7); g.fill(); }
    g.fillStyle = "#0e1114"; g.fillRect(w / 2 - 26, h - 64, 52, 24);
    g.fillStyle = "#e5e5e5"; g.font = "700 18px sans-serif"; g.textAlign = "center"; g.fillText("" + (100 + hue * 3), w / 2, h - 46);
  }, { repeat: false });
}
function texStripes(c1, c2, w = 256, h = 128) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = c1; g.fillRect(0, 0, w, h); g.fillStyle = c2;
    for (let x = -h; x < w + h; x += 64) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + 32, h); g.lineTo(x + 32 + h, 0); g.lineTo(x + h, 0); g.closePath(); g.fill(); }
    g.fillStyle = "rgba(0,0,0,.18)"; for (let i = 0; i < 400; i++) g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  });
}
function texChevron() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = "#f5b800"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "#20180a"; g.lineWidth = 34; g.lineJoin = "miter";
    for (let y = 40; y < h + 120; y += 128) { g.beginPath(); g.moveTo(10, y + 56); g.lineTo(w / 2, y - 22); g.lineTo(w - 10, y + 56); g.stroke(); }
    g.fillStyle = "rgba(0,0,0,.15)"; for (let i = 0; i < 300; i++) g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  });
}
function texGlow(r, g2, b) {
  return canvasTex(128, 128, (g, w, h) => {
    const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, "rgba(" + r + "," + g2 + "," + b + ",1)"); gr.addColorStop(0.3, "rgba(" + r + "," + g2 + "," + b + ",.4)"); gr.addColorStop(1, "rgba(" + r + "," + g2 + "," + b + ",0)");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }, { repeat: false });
}
function texBeam() {            // headlight / lamp pool on the ground: bright near the source, fading away
  return canvasTex(64, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, "rgba(255,244,215,.9)"); gr.addColorStop(1, "rgba(255,244,215,0)");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    const m = g.createLinearGradient(0, 0, w, 0); m.addColorStop(0, "rgba(0,0,0,1)"); m.addColorStop(0.5, "rgba(0,0,0,0)"); m.addColorStop(1, "rgba(0,0,0,1)");
    g.globalCompositeOperation = "destination-out"; g.fillStyle = m; g.fillRect(0, 0, w, h);
  }, { repeat: false });
}

/* neon signs: same idea as the 2D game, baked once per (word, colour) into a small texture */
const NEON_WORDS = ["LIQUOR", "MOTEL", "TACOS", "PAWN", "DINER", "24H", "TATTOO", "CARWASH", "CASH", "BAR", "OPEN", "CHICKEN"];
const NEON_PAL = ["#ff2d95", "#00e5ff", "#b6ff00", "#ffb000", "#ff4d4d", "#a56bff"];
const signCache = {};
function signTex(word, col, vertical) {
  const key = word + col + (vertical ? "v" : "h");
  if (signCache[key]) return signCache[key];
  const w = vertical ? 64 : 256, h = vertical ? word.length * 40 + 20 : 90;
  return signCache[key] = canvasTex(w, h, (g) => {
    g.fillStyle = "rgba(8,4,20,.82)"; g.fillRect(6, 6, w - 12, h - 12);
    g.lineWidth = 4; g.strokeStyle = col; g.shadowColor = col; g.shadowBlur = 12; g.strokeRect(9, 9, w - 18, h - 18);
    g.font = "800 " + (vertical ? 32 : 50) + "px system-ui,sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = col; g.shadowBlur = 16;
    for (let p = 0; p < 2; p++) {
      if (vertical) for (let i = 0; i < word.length; i++) g.fillText(word[i], w / 2, 10 + 20 + i * 40 + 4); else g.fillText(word, w / 2, h / 2 + 3);
    }
    g.shadowBlur = 0; g.fillStyle = "rgba(255,255,255,.9)";
    if (vertical) for (let i = 0; i < word.length; i++) g.fillText(word[i], w / 2, 10 + 20 + i * 40 + 4); else g.fillText(word, w / 2, h / 2 + 3);
  }, { repeat: false });
}

/* ---------- shader patch: curved world + tiled UVs from object-space metres ---------- */
function patch(mat, uvCode) {
  mat.userData.bent = true;
  mat.onBeforeCompile = sh => {
    sh.uniforms.uBend = BEND_U;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform vec2 uBend;").replace("#include <project_vertex>",
      "#include <project_vertex>\n float bd = max(0.0, -mvPosition.z - 8.0); mvPosition.x += bd * bd * uBend.x; mvPosition.y += bd * bd * uBend.y; gl_Position = projectionMatrix * mvPosition;");
    if (uvCode) {
      sh.vertexShader = sh.vertexShader.replace("#include <uv_vertex>",
        "#include <uv_vertex>\n vec3 sc = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));\n" +
        " vec3 pp = position * sc; vec3 an = abs(normal); vec2 fuv;\n" + uvCode + "\n" +
        " #ifdef USE_MAP\n vMapUv = fuv;\n #endif\n #ifdef USE_EMISSIVEMAP\n vEmissiveMapUv = fuv;\n #endif\n #ifdef USE_BUMPMAP\n vBumpMapUv = fuv;\n #endif");
    }
  };
  mat.customProgramCacheKey = () => "p" + (uvCode || "").length + (uvCode || "").charCodeAt(30);
  return mat;
}
// Course layout: the road only turns where the player chose to (at a fork gate): a quick swing into the corner, a hold, then it
// straightens out onto the new street. Hills (crests and dips) still roll in on their own every 560 m.
const TURN_LEN = 170, TURN_K = 0.0046, TURN_YAW = 0.22;
const smooth = x => x * x * (3 - 2 * x);
const turnShape = f => f < 0.3 ? smooth(f / 0.3) : f < 0.55 ? 1 : smooth((1 - f) / 0.45);
const THEMES = [{ tint: 0xffffff, hMul: 1, signP: 0.62 }, { tint: 0xb8a0ff, hMul: 1.1, signP: 1.0 }, { tint: 0xffe2bd, hMul: 0.45, signP: 0.4 }, { tint: 0xfff0dc, hMul: 0.17, signP: 0.55 }];   // downtown, neon strip, harbor, boardwalk (low beach shops on one side, sand + sea on the other)
function themeAt(d, routes) { let th = 0; if (routes) for (const r of routes) if (r.d0 <= d) th = r.th; return th; }
function curveAt(d) {
  const hg = Math.floor(d / 560), hf = (d - hg * 560) / 560, hb = Math.sin(Math.PI * clamp((hf - 0.1) / 0.75, 0, 1)) ** 2;
  const hill = hash(hg * 11 + 3) < 0.6 ? (hash(hg * 13 + 5) < 0.45 ? 0.00055 : -0.00055) * (0.6 + hash(hg * 17 + 7) * 0.7) : 0;
  return { kx: 0, yaw: 0, ky: -0.00035 + hill * hb };
}
function bendTree(o) {
  o.traverse(n => {
    n.frustumCulled = false;                       // bent geometry can leave its unbent bounding volume
    if (n.userData.skipBend || !n.material) return;
    for (const m of (Array.isArray(n.material) ? n.material : [n.material])) if (!m.userData.bent) patch(m);
  });
}
const UV_FACADE = " fuv = an.x > 0.5 ? vec2(pp.z, pp.y + sc.y * 0.5) : (an.z > 0.5 ? vec2(pp.x, pp.y + sc.y * 0.5) : vec2(pp.x, pp.z));\n fuv = fuv / vec2(17.6, 22.4) + vec2(fract(modelMatrix[3].x * 0.173 + sc.z * 0.31 + sc.y * 0.07), 0.0);";
const UV_TRAIN = " fuv = an.x > 0.5 ? vec2(pp.z / 8.0, pp.y / 2.6 + 0.5) : vec2(pp.x / 3.0, pp.z / 3.0);";
const UV_PLANAR = " fuv = an.y > 0.5 ? vec2(pp.x, pp.z) / 1.6 : (an.x > 0.5 ? vec2(pp.z, pp.y) / 1.6 : vec2(pp.x, pp.y) / 1.6);";

const SKY_VS = "varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w; }";
const SKY_FS = `
varying vec3 vDir; uniform vec3 uTop, uMid, uHor; uniform float uNight, uTime;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
void main(){
  vec3 d = normalize(vDir); float y = clamp(d.y, -0.2, 1.0);
  vec3 col = mix(uHor, uMid, smoothstep(0.0, 0.22, y)); col = mix(col, uTop, smoothstep(0.18, 0.75, y));
  vec3 sd = normalize(vec3(0.02, 0.07, -1.0)); float sa = max(dot(d, sd), 0.0);
  vec3 sunC = mix(vec3(1.0, 0.82, 0.55), vec3(0.75, 0.82, 1.0), uNight);
  col += sunC * (pow(sa, 220.0) * 2.0 + pow(sa, 14.0) * 0.28 * (1.0 - uNight * 0.55) + pow(sa, 3.0) * 0.06);
  if (d.y > 0.0) {
    vec2 cp = d.xz / (d.y + 0.25) * 1.3 + vec2(uTime * 0.01, 0.0);
    float c = vn(cp * 1.7) * 0.55 + vn(cp * 3.4) * 0.3 + vn(cp * 7.0) * 0.15;
    c = smoothstep(0.52, 0.85, c) * smoothstep(0.0, 0.12, d.y);
    vec3 cc = mix(uHor * 1.25 + 0.05, uMid * 0.9, 0.25 + 0.5 * smoothstep(0.0, 0.4, y)); col = mix(col, cc, c * 0.7);
    float st = step(0.9965, h21(floor(d.xz / (d.y + 0.2) * 90.0))) * uNight * smoothstep(0.1, 0.45, d.y);
    col += vec3(st);
  }
  gl_FragColor = vec4(col, 1.0);
}`;
const POST_FS = `
uniform sampler2D tDiffuse; uniform float uVig, uCA, uFlash, uTime, uNight; varying vec2 vUv;
float h21(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
void main(){
  vec2 c = vUv - 0.5; float d = dot(c, c);
  vec2 o = c * d * uCA;
  vec3 col = vec3(texture2D(tDiffuse, vUv + o).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - o).b);
  col *= 1.0 - uVig * smoothstep(0.08, 0.62, d);
  col = mix(col, vec3(1.0, 0.25, 0.4) * 1.2, uFlash * 0.35);
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col * vec3(0.82, 0.98, 1.14), col * vec3(1.16, 1.0, 0.84), smoothstep(0.04, 0.9, lum));   // teal shadows, orange highlights
  col = mix(vec3(lum), col, 1.14);                                                                   // a touch more saturation
  col = col * 0.96 + vec3(0.03, 0.022, 0.028);                                                       // lifted, smoggy blacks
  vec2 sg = vUv - vec2(0.5, 0.6); col += vec3(1.0, 0.62, 0.3) * (0.10 / (1.0 + dot(sg, sg) * 48.0) * (1.0 - uNight * 0.7));   // sun haze / glare
  col += (h21(vUv * 900.0 + uTime) - 0.5) * 0.034;
  gl_FragColor = vec4(col, 1.0);
}`;


// ---- boardwalk / beach scenery: a few vertex-coloured merged meshes per street piece (cheap on phones) ----
function mergeV(parts) {                  // [{g: geometry, col: hex, m: Matrix4}] -> one geometry with vertex colours
  const P = [], N = [], C = [], c = new THREE.Color();
  for (const { g, col, m } of parts) {
    const gg = g.index ? g.toNonIndexed() : g.clone(); if (m) gg.applyMatrix4(m);
    const pa = gg.attributes.position.array, na = gg.attributes.normal.array; c.setHex(col);
    for (let i = 0; i < pa.length; i++) { P.push(pa[i]); N.push(na[i]); }
    for (let i = 0; i < pa.length / 3; i++) C.push(c.r, c.g, c.b);
  }
  const o = new THREE.BufferGeometry();
  o.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); o.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3)); o.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
  return o;
}
function texWood() {
  const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d"); let sd0 = 41; const r = () => { sd0 = (sd0 * 16807) % 2147483647; return sd0 / 2147483647; };
  for (let i = 0; i < 8; i++) { const l = 118 + r() * 40; g.fillStyle = "rgb(" + (l * 0.78 | 0) + "," + (l * 0.55 | 0) + "," + (l * 0.33 | 0) + ")"; g.fillRect(i * 16, 0, 16, 128);
    g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(i * 16, 0, 1.5, 128); g.fillStyle = "rgba(60,30,10,.18)"; for (let k = 0; k < 5; k++) g.fillRect(i * 16 + 2 + r() * 10, r() * 128, 1, 10 + r() * 30);
    for (let k = 0; k < 2; k++) { g.fillStyle = "rgba(0,0,0,.4)"; g.fillRect(i * 16, ((i * 37 + k * 64 + r() * 20) % 128) | 0, 16, 1.5); } }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}
function beachGeos() {
  const M4 = THREE.Matrix4, mk = (x, y, z, ry = 0, rx = 0, sc = 1) => new M4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0)), new THREE.Vector3(sc, sc, sc));
  const palm = []; { const tk = new THREE.CylinderGeometry(0.15, 0.27, 6.2, 6, 4); tk.translate(0, 3.1, 0);
    const tp = tk.attributes.position; for (let v = 0; v < tp.count; v++) { const t = tp.getY(v) / 6.2; tp.setX(v, tp.getX(v) + t * t * 0.8); }
    tk.computeVertexNormals(); palm.push({ g: tk, col: 0x86683f });
    for (let i = 0; i < 7; i++) { const f = new THREE.PlaneGeometry(1.0, 3.6, 1, 4); f.translate(0, 1.8, 0); const q = f.attributes.position;
      for (let v = 0; v < q.count; v++) { const t = Math.max(0, q.getY(v) / 3.6); q.setZ(v, -t * t * 1.6); q.setX(v, q.getX(v) * (1 - t * 0.55)); }
      f.computeVertexNormals(); f.rotateX(-0.5 - (i % 3) * 0.2); f.rotateY(i * 2.399); f.translate(0.8, 6.15, 0); palm.push({ g: f, col: i % 2 ? 0x2f8f3c : 0x45a84a }); } }
  const umb = [0xff4f5e, 0x2fa7ff, 0xffd23f, 0x37d6a0].map(c => { const pole = new THREE.CylinderGeometry(0.04, 0.04, 2.4, 5); pole.translate(0, 1.2, 0);
    const top = new THREE.ConeGeometry(1.45, 0.6, 10); top.translate(0, 2.6, 0); const cap = new THREE.ConeGeometry(0.5, 0.25, 8); cap.translate(0, 2.78, 0);
    const towel = new THREE.PlaneGeometry(0.9, 1.9); towel.rotateX(-Math.PI / 2); towel.translate(1.3, 0.04, 0.3);
    return mergeV([{ g: pole, col: 0xe8e8e8 }, { g: top, col: c }, { g: cap, col: 0xffffff }, { g: towel, col: c }]); });
  const tower = []; { const bx = (w, h, d, x, y, z, col) => { const b = new THREE.BoxGeometry(w, h, d); b.translate(x, y, z); tower.push({ g: b, col }); };
    for (const x of [-0.75, 0.75]) for (const z of [-0.75, 0.75]) bx(0.12, 1.9, 0.12, x, 0.95, z, 0xe9e4da);
    bx(2.0, 0.12, 2.0, 0, 1.9, 0, 0xe9e4da); bx(1.5, 1.2, 1.5, 0, 2.56, 0, 0xffffff); bx(1.54, 0.3, 1.54, 0, 2.3, 0, 0xe03b34); bx(2.2, 0.14, 2.2, 0, 3.25, 0, 0xe03b34); bx(0.14, 1.3, 1.9, 0.9, 0.7, 0, 0xd8d2c4); }
  // ground strip across the street piece: sand -> wet sand -> foam -> shallows -> deep water (x runs away from the street)
  const stops = [[6, 0xe9d6a4, 0.05], [16, 0xe4cd96, 0.05], [30, 0xd2b983, 0.03], [34, 0xb7a276, 0.0], [35.5, 0xf6fdff, 0.02], [38, 0x86e6e2, -0.06], [52, 0x35b9cf, -0.08], [95, 0x1b86b2, -0.1], [210, 0x0f5f8c, -0.1]];
  const gp = [], gn = [], gc = [], gi = [], c = new THREE.Color();
  stops.forEach(([x, col, y], i) => { c.setHex(col); for (const z of [-SP / 2, SP / 2]) { gp.push(x, y, z); gn.push(0, 1, 0); gc.push(c.r, c.g, c.b); } if (i) { const a = (i - 1) * 2; gi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
  const ground = new THREE.BufferGeometry(); ground.setAttribute("position", new THREE.Float32BufferAttribute(gp, 3)); ground.setAttribute("normal", new THREE.Float32BufferAttribute(gn, 3)); ground.setAttribute("color", new THREE.Float32BufferAttribute(gc, 3)); ground.setIndex(gi);
  return { palm: mergeV(palm), umb, tower: mergeV(tower), ground };
}


function frondTex() {
  const cv = document.createElement("canvas"); cv.width = 128; cv.height = 256; const x = cv.getContext("2d");
  x.strokeStyle = "#2f5a1e"; x.lineWidth = 5; x.beginPath(); x.moveTo(64, 256); x.lineTo(64, 6); x.stroke();
  for (let i = 0; i < 26; i++) {
    const y = 250 - i * 9.4, L = 58 * Math.sin(Math.PI * (0.15 + 0.85 * (1 - i / 26)) * 0.95) + 6;
    x.fillStyle = i % 2 ? "#3f7a26" : "#4f8f30";
    for (const sd of [-1, 1]) { x.beginPath(); x.moveTo(64, y); x.quadraticCurveTo(64 + sd * L * 0.6, y - 22, 64 + sd * L, y + 16); x.quadraticCurveTo(64 + sd * L * 0.55, y - 10, 64, y + 6); x.fill(); }
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function mergeGeo(list) {
  const pos = [], nor = [], uv = [], idx = []; let off = 0;
  for (const g of list) {
    const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i), n.getZ(i)); uv.push(u.getX(i), u.getY(i)); }
    for (const i of g.index.array) idx.push(i + off); off += p.count;
  }
  const m = new THREE.BufferGeometry(); m.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); m.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); m.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); m.setIndex(idx); return m;
}
function palmGeos() {
  const fr = [];
  for (let i = 0; i < 9; i++) {
    const g = new THREE.PlaneGeometry(1.5, 3.4, 1, 6); g.translate(0, 1.7, 0);
    const p = g.attributes.position;
    for (let v = 0; v < p.count; v++) { const t = Math.max(0, p.getY(v) / 3.4); p.setZ(v, -Math.pow(t, 1.8) * 1.5); }   // fronds droop at the tips
    g.computeVertexNormals();
    g.rotateX(-0.55 - (i % 3) * 0.18); g.rotateY(i * 2.399);
    g.translate(0, 7.1, 0); fr.push(g);
  }
  const trunk = new THREE.CylinderGeometry(0.13, 0.24, 7.2, 8, 5); trunk.translate(0, 3.6, 0);
  const tp = trunk.attributes.position; for (let v = 0; v < tp.count; v++) { const t = tp.getY(v) / 7.2; tp.setX(v, tp.getX(v) + t * t * 0.7); }
  trunk.computeVertexNormals();
  return { fronds: mergeGeo(fr), trunk };
}

export class Renderer3D {
  constructor(canvas) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 not available");
    const R = this.renderer = new THREE.WebGLRenderer({ canvas, context: gl });
    R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
    R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.12;
    this.W = 1; this.H = 1; this.dpr = 1;
    const coarse = matchMedia && matchMedia("(pointer:coarse)").matches;
    this.q = { dprCap: Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 1.75), bloom: true, shadow: true, samples: coarse ? 2 : 4 };
    this.ema = 16; this.slow = 0; this.fast = 0; this.frames = 0;
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(70, 1, 0.1, 320);
    this.mats = {}; this.live = new Map(); this.tmpV = new THREE.Vector3(); this.tmpC = new THREE.Color();
    this.buildMaterials(); this.buildSky(); this.buildEnvironment(); this.buildLights();
    this.buildTrack(); this.buildStreet(); this.buildPlayer(); this.me = this.grabRunner(); this.buildPlayer(true); this.pal = this.grabRunner(); this.pal.P.visible = false; this.buildPools();
    bendTree(this.scene); bendTree(this.lowProto); bendTree(this.highProto); bendTree(this.magProto); for (const k in this.itemProto) bendTree(this.itemProto[k]);
    this.buildPost();
    this.resize(innerWidth, innerHeight, window.devicePixelRatio || 1);
  }

  buildMaterials() {
    const M = this.mats, S = THREE.MeshStandardMaterial;
    const ballast = texBallast(); ballast.repeat.set(1, 66);
    M.ballast = patch(new S({ map: ballast, bumpMap: ballast, bumpScale: 1.4, roughness: 0.95 }));
    const conc = texConcrete(true); conc.repeat.set(2.1, 36);
    M.platTop = patch(new S({ map: conc, bumpMap: conc, bumpScale: 0.6, roughness: 0.78 }));
    const concW = texConcrete(false); concW.repeat.set(36, 0.4);
    M.platWall = patch(new S({ map: concW, roughness: 0.85 }));
    M.rail = patch(new S({ color: 0xb9bcc2, metalness: 0.95, roughness: 0.32 }));
    M.steel = patch(new S({ color: 0x3b4048, metalness: 0.8, roughness: 0.5 }));
    M.pillar = patch(new S({ map: texConcrete(false), roughness: 0.8 }), UV_PLANAR);
    M.yellow = patch(new S({ color: 0xf2c200, roughness: 0.6 }));
    M.lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.8, 0.5).multiplyScalar(3), toneMapped: false });
    M.facade = [0, 1, 2].map(k => patch(new S({ map: texFacade(k, false), emissiveMap: texFacade(k, true), emissive: 0xffffff, emissiveIntensity: 0.3, roughness: k === 2 ? 0.25 : 0.85, metalness: k === 2 ? 0.4 : 0 }), UV_FACADE));
    M.facadeT = [1, 2, 3].map(th => M.facade.map((f, k) => patch(new S({ map: f.map, emissiveMap: f.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0.3, color: THEMES[th].tint, roughness: f.roughness, metalness: f.metalness }), UV_FACADE)));
    M.facadeAll = [...M.facade, ...M.facadeT.flat()];
    M.trainSide = HUES.map(h => patch(new S({ map: texTrainSide(h, false), emissiveMap: texTrainSide(h, true), emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.42, metalness: 0.55 }), UV_TRAIN));
    M.trainFront = HUES.map(h => patch(new S({ map: texTrainFront(h, false), emissiveMap: texTrainFront(h, true), emissive: 0xffffff, emissiveIntensity: 2.2, roughness: 0.4, metalness: 0.5 })));
    M.trainRoof = patch(new S({ map: texConcrete(false), color: 0xc4cad0, roughness: 0.7, metalness: 0.25 }), UV_TRAIN);
    M.dark = patch(new S({ color: 0x15171a, roughness: 0.9 }));
    const chev = texChevron(); chev.repeat.set(1, 1);
    M.ramp = patch(new S({ map: chev, roughness: 0.55, metalness: 0.2 }), " fuv = vec2(pp.x / 1.3, pp.z / 1.3);");
    M.rampSide = patch(new S({ color: 0xc99700, roughness: 0.6 }));
    M.rampL = patch(new S({ map: chev, color: 0xff6ad5, emissive: 0xff2fb0, emissiveIntensity: 0.55, roughness: 0.45, metalness: 0.2 }), " fuv = vec2(pp.x / 1.3, pp.z / 1.3);");
    M.lowBar = patch(new S({ map: texStripes("#ff3d7f", "#fff4f6"), roughness: 0.55, emissive: 0xff2d6a, emissiveIntensity: 0.12 }), " fuv = vec2(pp.x, pp.y) / 0.9;");
    M.highBar = patch(new S({ map: texStripes("#f5c400", "#16140c"), roughness: 0.5 }), " fuv = vec2(pp.x, pp.y) / 0.8;");
    M.coin = patch(new S({ color: 0xffffff, metalness: 0.5, roughness: 0.3, emissive: 0x3a3a3a, emissiveIntensity: 0.9 }));
    this.coinCols = [0xffd23f, 0xff4d6d, 0x3ddcff, 0x6dff5a, 0xb78cff, 0xff9a3d].map(h => new THREE.Color(h).multiplyScalar(1.35));
    M.magRed = patch(new S({ color: 0xff2d5a, metalness: 0.5, roughness: 0.3, emissive: 0xff1040, emissiveIntensity: 0.8 }));
    M.magTip = patch(new S({ color: 0xe9edf2, metalness: 1, roughness: 0.2 }));
    M.beam = new THREE.MeshBasicMaterial({ map: texBeam(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, toneMapped: false, fog: false });
    M.pool = new THREE.MeshBasicMaterial({ map: texGlow(255, 170, 80), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0, toneMapped: false });
    this.glowTex = { warm: texGlow(255, 214, 150), white: texGlow(255, 255, 255), gold: texGlow(255, 200, 60) };
  }

  buildSky() {
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uNight: { value: 0 }, uTime: { value: 0 } }
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 16), this.skyMat); this.sky.renderOrder = -10; this.sky.frustumCulled = false; this.sky.userData.skipBend = true;
    this.scene.add(this.sky);
    // two skyline layers far away; silhouettes are tinted toward the horizon colour, lit windows are added on top at night
    const mk = (seed, hMax, scale) => {
      const sil = canvasTex(1024, 256, (g, w, h) => {
        const r = mulberry(seed); g.clearRect(0, 0, w, h); g.fillStyle = "#fff";
        let x = 0; while (x < w) { const bw = 18 + r() * 54, bh = 30 + r() * hMax; g.fillRect(x, h - bh, bw, bh); if (r() < 0.25) g.fillRect(x + bw * 0.4, h - bh - 14 - r() * 28, 3, 40); x += bw + (r() < 0.2 ? 6 + r() * 14 : 0); }
      });
      const lights = canvasTex(1024, 256, (g, w, h) => {
        const r = mulberry(seed); g.clearRect(0, 0, w, h);
        let x = 0; while (x < w) { const bw = 18 + r() * 54, bh = 30 + r() * hMax; if (r() < 0.25) r();
          for (let yy = h - bh + 6; yy < h - 4; yy += 7) for (let xx = x + 3; xx < x + bw - 3; xx += 6) if (r() < 0.3) { g.fillStyle = r() < 0.7 ? "#ffc070" : "#bfe0ff"; g.fillRect(xx, yy, 2, 3); }
          x += bw + (r() < 0.2 ? 6 + r() * 14 : 0); }
      });
      sil.wrapS = lights.wrapS = THREE.RepeatWrapping; sil.repeat.set(scale, 1); lights.repeat.set(scale, 1);
      const m1 = new THREE.MeshBasicMaterial({ map: sil, transparent: true, fog: false, depthWrite: false, toneMapped: false });
      const m2 = new THREE.MeshBasicMaterial({ map: lights, transparent: true, fog: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0 });
      return [m1, m2];
    };
    this.skyline = [];
    for (const [seed, hMax, dist, hgt, scale] of [[3, 110, 270, 62, 2], [9, 160, 230, 84, 1.6]]) {
      const [m1, m2] = mk(seed, hMax, scale), geo = new THREE.PlaneGeometry(dist * 3.2, hgt);
      const a = new THREE.Mesh(geo, m1), b = new THREE.Mesh(geo, m2);
      for (const m of [a, b]) { m.frustumCulled = false; m.userData.skipBend = true; m.renderOrder = -5; this.scene.add(m); }
      b.renderOrder = -4;
      this.skyline.push({ a, b, m1, m2, dist, hgt });
    }
  }

  buildEnvironment() {
    // a tiny sunset "studio" baked once into a reflection map: gives the metals, glass and gold something to mirror
    const env = new THREE.Scene();
    const sky = new THREE.Mesh(new THREE.SphereGeometry(50, 24, 12), new THREE.ShaderMaterial({
      side: THREE.BackSide, uniforms: {}, vertexShader: "varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: "varying vec3 d; void main(){ float y=d.y; vec3 c = mix(vec3(1.6,0.8,0.45), vec3(0.45,0.28,0.55), smoothstep(-0.05,0.35,y)); c = mix(c, vec3(0.05,0.07,0.16), smoothstep(0.3,0.9,y)); if(y<0.0) c = mix(vec3(0.5,0.3,0.25), vec3(0.04,0.03,0.04), clamp(-y*3.0,0.0,1.0)); gl_FragColor = vec4(c,1.0); }"
    }));
    env.add(sky);
    for (const [x, y, z, c] of [[-20, 8, -30, 0xff3d9a], [22, 6, -26, 0x20e0ff], [0, 10, 36, 0xffc070]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(12, 3, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(6) })); b.position.set(x, y, z); b.lookAt(0, 0, 0); env.add(b);
    }
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(env, 0.02).texture; pm.dispose();
    this.scene.environmentIntensity = 0.7;
    this.scene.fog = new THREE.Fog(0x8a5a70, 24, 175);
  }

  buildLights() {
    this.hemi = new THREE.HemisphereLight(0xffd9b0, 0x2a2040, 0.55); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffc690, 2.6);
    this.sun.position.set(-9, 13, 6); this.sun.castShadow = true;
    const s = this.sun.shadow; s.mapSize.set(1536, 1536); s.camera.left = -15; s.camera.right = 15; s.camera.top = 15; s.camera.bottom = -15; s.camera.near = 1; s.camera.far = 50; s.bias = -0.0006; s.normalBias = 0.04;
    this.sunTarget = new THREE.Object3D(); this.scene.add(this.sunTarget); this.sun.target = this.sunTarget; this.scene.add(this.sun);
  }

  buildTrack() {
    const M = this.mats, sc = this.scene, L = 230, zc = -(L / 2 - 16);
    this.scrolls = [];
    const SEG = 115;
    const plane = (w, mat, x, y) => { const g = new THREE.PlaneGeometry(w, L, 1, SEG); g.rotateX(-Math.PI / 2); const m = new THREE.Mesh(g, mat); m.position.set(x, y, zc); m.receiveShadow = true; sc.add(m); return m; };
    plane(6.8, M.ballast, 0, 0);
    for (const lx of [-LANE_W, 0, LANE_W]) for (const off of [-0.72, 0.72]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.17, L, 1, 1, SEG), M.rail); r.position.set(lx + off, 0.1, zc); r.castShadow = false; r.receiveShadow = true; sc.add(r);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.04, L, 1, 1, SEG), M.steel); foot.position.set(lx + off, 0.03, zc); sc.add(foot);
    }
    M.ballast.map.repeat.set(1, L / 3.4);
    this.scrollTex = [[M.ballast.map, 3.4, M.ballast.bumpMap]];
    M.ballast.bumpMap.repeat.copy(M.ballast.map.repeat);
  }

  makeSlot(parent) {
    const M = this.mats, { box, plane1, pg } = this.slotGeo;
    const g = new THREE.Group(); g.userData.k = -999999; parent.add(g);
    const s = { g, k: -999999, blds: [], signs: [], pillars: [], lamps: [], pools: [] };
    for (let r = 0; r < 4; r++) { const b = new THREE.Mesh(box, M.facade[0]); b.receiveShadow = false; g.add(b); s.blds.push(b); }
    for (const sd of [-1, 1]) {
      const p = new THREE.Mesh(box, M.pillar); p.scale.set(0.3, 4.8, 0.3); p.position.set(sd * 4.5, 2.4 + 0.62, 0); p.castShadow = false; p.receiveShadow = true; g.add(p); s.pillars.push(p);
      const lamp = new THREE.Mesh(box, M.lamp); lamp.scale.set(0.1, 0.1, 1.2); lamp.position.set(sd * 4.3, 5.1, 0); g.add(lamp); s.lamps.push(lamp);
      const pool = new THREE.Mesh(pg, M.pool); pool.scale.set(4.2, 1, 6); pool.position.set(sd * 5.4, 0.65, 0); g.add(pool); s.pools.push(pool);
      const sm = new THREE.MeshBasicMaterial({ map: signTex("BAR", "#ff2d95", false), transparent: true, toneMapped: false, side: THREE.DoubleSide, fog: true });
      const sign = new THREE.Mesh(plane1, sm); sign.visible = false; g.add(sign); s.signs.push(sign);
    }
    s.sides = [];
    for (const sd of [-1, 1]) {
      const a = new THREE.Mesh(this.slotGeo.plat, M.platTop2); a.position.set(sd * 5.7, 0.62, 0); a.receiveShadow = true;
      const b = new THREE.Mesh(this.slotGeo.wall, M.platWall2); b.position.set(sd * 3.9, 0.31, 0); b.rotation.y = sd < 0 ? Math.PI / 2 : -Math.PI / 2; b.receiveShadow = true;
      const c = new THREE.Mesh(box, M.yellow); c.scale.set(0.34, 0.03, SP); c.position.set(sd * 4.1, 0.635, 0);
      const d = new THREE.Mesh(box, M.dark); d.scale.set(0.4, 1.2, SP); d.position.set(sd * 7.7, 0.6, 0);
      for (const m of [a, b, c, d]) { g.add(m); s.sides.push(m); }
    }
      s.palms = [];
      if (!this.palmG) { this.palmG = palmGeos(); this.palmM = { f: patch(new THREE.MeshStandardMaterial({ map: frondTex(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.8 })), t: patch(new THREE.MeshStandardMaterial({ color: 0x6b5238, roughness: 0.95 })) }; }
      for (let q = 0; q < 2; q++) {
        const pg2 = new THREE.Group(), tr = new THREE.Mesh(this.palmG.trunk, this.palmM.t), fm = new THREE.Mesh(this.palmG.fronds, this.palmM.f);
        tr.castShadow = true; pg2.add(tr, fm); g.add(pg2); s.palms.push(pg2);
      }
    const rafter = new THREE.Mesh(box, M.steel); rafter.scale.set(9.4, 0.28, 0.36); rafter.position.set(0, 5.5, 0); rafter.castShadow = false; g.add(rafter); s.rafter = rafter;
    const hang = new THREE.Mesh(box, M.lamp); hang.scale.set(1.8, 0.07, 0.07); hang.position.set(0, 5.28, 0); g.add(hang); s.hang = hang;
    // boardwalk theme extras (hidden unless this piece is in the beach district)
    const bg = this.bg, bch = new THREE.Group(); bch.visible = false; g.add(bch); s.bch = bch;
    s.bSea = new THREE.Mesh(bg.ground, M.bGround); s.bSea.position.x = 0; bch.add(s.bSea);
    s.bPalm = [0, 1].map(() => { const m = new THREE.Mesh(bg.palm, M.bProp); m.castShadow = false; bch.add(m); return m; });
    s.bUmb = [0, 1, 2].map(() => { const m = new THREE.Mesh(bg.umb[0], M.bProp); bch.add(m); return m; });
    s.bTower = new THREE.Mesh(bg.tower, M.bProp); bch.add(s.bTower);
    return s;
  }

  // a cross street: ground + rails along local -z (static, no scrolling) and a few street slots, rotated to run left or right
  makeArm(sd) {
    const M = this.mats, g = new THREE.Group(); this.scene.add(g); g.rotation.y = -sd * Math.PI / 2; g.visible = false;
    const L = ARM_LEN + 16, zc = -ARM_LEN / 2 + 8, SEG = L / 2;
    const pg2 = new THREE.PlaneGeometry(6.8, L, 1, SEG); pg2.rotateX(-Math.PI / 2); const gr = new THREE.Mesh(pg2, this.armMats.ground); gr.position.set(0, 0.004, zc); gr.receiveShadow = true; g.add(gr);
    for (const lx of [-LANE_W, 0, LANE_W]) for (const off of [-0.72, 0.72]) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.17, L, 1, 1, SEG), M.rail); r.position.set(lx + off, 0.1, zc); g.add(r);
    }
    const rg = new THREE.PlaneGeometry(15, L, 1, SEG); rg.rotateX(-Math.PI / 2); const road = new THREE.Mesh(rg, this.plazaMat); road.position.set(0, 0.002, zc); road.receiveShadow = true; g.add(road);
    const slots = []; for (let i = 0; i < ARM_N; i++) slots.push(this.makeSlot(g));
    return { g, sd, slots };
  }

  buildStreet() {
    const sc = this.scene;
    this.slots = [];
    const box = new THREE.BoxGeometry(1, 1, 1), plane1 = new THREE.PlaneGeometry(1, 1);
    const pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2);
    this.glowPlane = pg;
    const plat = new THREE.PlaneGeometry(3.6, SP); plat.rotateX(-Math.PI / 2);
    { const uv = plat.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.45, uv.getY(i) * 2); }
    const wall = new THREE.PlaneGeometry(SP, 0.62);
    { const uv = wall.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 0.08); }
    this.slotGeo = { box, plane1, pg, plat, wall };
    this.bg = beachGeos();
    const S = THREE.MeshStandardMaterial, M = this.mats;
    const cl = (src) => { const m = patch(new S({ map: src.map.clone(), bumpMap: src.bumpMap ? src.bumpMap.clone() : null, bumpScale: src.bumpScale, roughness: src.roughness })); m.map.repeat.set(1, 1); m.map.needsUpdate = true; if (m.bumpMap) { m.bumpMap.repeat.set(1, 1); m.bumpMap.needsUpdate = true; } return m; };
    M.platTop2 = cl(M.platTop); M.platWall2 = cl(M.platWall);
    M.wood = patch(new S({ map: texWood(), roughness: 0.82 })); M.wood.map.repeat.set(1, 1);
    M.bGround = patch(new S({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide })); M.bProp = patch(new S({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }));
    const bal = cl(M.ballast); bal.map.repeat.set(1, ARM_LEN / 3.4); bal.bumpMap.repeat.copy(bal.map.repeat);
    this.armMats = { ground: bal };
    for (let i = 0; i < NSLOT; i++) this.slots.push(this.makeSlot(sc));
    this.plazaMat = patch(new S({ color: 0x3b3a40, roughness: 0.95 }));
    this.arms = [-1, 1].map(sd => this.makeArm(sd));
    const fg = new THREE.PlaneGeometry(34, SP); fg.rotateX(-Math.PI / 2);
    this.plazaFloor = new THREE.Mesh(fg, this.plazaMat); this.plazaFloor.position.y = 0.012; this.plazaFloor.receiveShadow = true; this.plazaFloor.visible = false; sc.add(this.plazaFloor);
    this.jcs = []; this.armSig = "";
  }

  isPlaza(k) {                                              // the plaza slot itself, plus the main-street slots a slanted side street cuts through
    const c = k * SP + SP / 2;
    for (const j of this.jcs) {
      const d = c - j.c; if (Math.abs(d) < 1) return true;
      if (d > 1) { const ct = 1 / Math.tan(j.ang), a = 8 * ct - 10, b = 42 * ct + 10; if (d + 8 > a && d - 8 < b) return true; }
    }
    return false;
  }

  configSlot(s, k, thOv) {
    s.k = k; const M = this.mats, rows = [[7.9, 0], [19, 1]], th = thOv !== undefined ? thOv : themeAt(k * SP + SP / 2, this.routes), T = THEMES[th];
    if (thOv === undefined && this.isPlaza(k)) {            // the intersection itself: open ground, cross streets run off both sides
      s.blds.forEach(b => b.visible = false); s.signs.forEach(x => x.visible = false); s.pillars.forEach(x => x.visible = false);
      if (s.palms) s.palms.forEach(x => x.visible = false); s.rafter.visible = s.hang.visible = false; s.sides.forEach(x => x.visible = false); if (s.bch) s.bch.visible = false; return;
    }
    s.blds.forEach(b => b.visible = true); s.pillars.forEach(x => x.visible = true); s.sides.forEach(x => x.visible = true);
    s.rafter.visible = s.hang.visible = (k % 2 === 0);
    let bi = 0;
    const beach = th === 3;
    s.sides[0].material = s.sides[4].material = beach ? M.wood : M.platTop2;       // boardwalk planks
    s.sides[3].material = s.sides[7].material = M.dark; s.sides[7].visible = !beach;                // open to the sea on the right
    for (const sd of [-1, 1]) {
      for (const [inner, row] of rows) {
        const b = s.blds[bi++], id = (k + th * 7919) * 4 + (sd > 0 ? 1 : 0) + row * 2;
        const w = 9 + hash(id * 3 + 1) * 6, h = ((row ? 28 : 15) + hash(id * 5 + 2) * (row ? 40 : 30)) * T.hMul, d = SP - 1.2 - hash(id * 7 + 3) * 1.6;
        b.scale.set(w, h, d); b.position.set(sd * (inner + w / 2 + hash(id * 11) * 1.2), h / 2, 0);
        b.material = (th ? M.facadeT[th - 1] : M.facade)[(hash(id * 13 + 7) * 3) | 0];
        b.userData.id = id; if (beach && sd > 0) b.visible = false;
      }
      const pm = s.palms[sd > 0 ? 1 : 0], pid = k * 2 + (sd > 0 ? 1 : 0);
      pm.visible = hash(pid * 19 + 4) < 0.78; pm.position.set(sd * (6.2 + hash(pid * 29) * 0.9), 0.62, (hash(pid * 37 + 1) - 0.5) * 9); pm.rotation.y = hash(pid * 43) * 6.28; pm.scale.setScalar(0.85 + hash(pid * 47 + 2) * 0.5);
      const sg = s.signs[sd > 0 ? 1 : 0], sid = (k + th * 7919) * 2 + (sd > 0 ? 1 : 0);
      if (hash(sid * 11 + 5) < T.signP) {
        const word = NEON_WORDS[(hash(sid * 17 + 2) * NEON_WORDS.length) | 0], col = NEON_PAL[(hash(sid * 23 + 7) * NEON_PAL.length) | 0], vert = hash(sid * 31 + 1) > 0.62;
        sg.material.map = signTex(word, col, vert); sg.material.needsUpdate = true;
        const sw = vert ? 1.5 : 6.4, sh = vert ? 6.2 : 2.3, face = s.blds[sd < 0 ? 0 : 2];
        sg.scale.set(sw, sh, 1); sg.rotation.y = sd * -Math.PI / 2;
        const half = face.scale.z / 2 - sw / 2 - 0.6;
        sg.position.set(sd * (7.9 - 0.04), Math.min(3.6 + hash(sid * 47 + 9) * 7, Math.max(3, face.scale.y - 1.5)), (hash(sid * 41 + 3) - 0.5) * 2 * Math.max(0.2, half));
        sg.userData.flicker = hash(sid * 53 + 1) > 0.8; sg.userData.sid = sid; sg.visible = true;
        // the sign sits on the inner wall of the first building row
        face.position.x = sd * (7.9 + face.scale.x / 2);
      } else sg.visible = false;
      if (beach && sd > 0) sg.visible = false;
    }
    s.bch.visible = beach; if (beach) this.configBeach(s, k);
  }

  configBeach(s, k) {          // sand, sea and beach props on the right; palms along the boardwalk on the left
    const h = n => hash(k * 131 + n);
    s.rafter.visible = s.hang.visible = false;
    s.bPalm[0].position.set(-6.7, 0.62, (h(1) - 0.5) * 10); s.bPalm[0].rotation.y = h(2) * 6.28; s.bPalm[0].scale.setScalar(0.8 + h(3) * 0.35); s.bPalm[0].visible = h(4) < 0.7;
    s.bPalm[1].position.set(10 + h(5) * 9, 0.05, (h(6) - 0.5) * 11); s.bPalm[1].rotation.y = h(7) * 6.28; s.bPalm[1].scale.setScalar(0.9 + h(8) * 0.4); s.bPalm[1].visible = h(9) < 0.6;
    s.bUmb.forEach((u, i) => { u.geometry = this.bg.umb[(h(20 + i) * 4) | 0]; u.position.set(11 + h(30 + i) * 17, 0.05, (h(40 + i) - 0.5) * 12); u.rotation.y = h(50 + i) * 6.28; u.rotation.z = (h(60 + i) - 0.5) * 0.18; u.scale.setScalar(0.9 + h(70 + i) * 0.35); u.visible = h(80 + i) < 0.55; });
    s.bTower.position.set(15 + h(90) * 9, 0.05, (h(91) - 0.5) * 8); s.bTower.rotation.y = -Math.PI / 2; s.bTower.visible = h(92) < 0.13;
  }

  makeHeli() {                 // security helicopter: hovers ahead of you, nose turned back, searchlight on the runner
    const S = THREE.MeshStandardMaterial, g = new THREE.Group();
    const body = patch(new S({ color: 0x1b2230, roughness: 0.45, metalness: 0.5 })), glass = patch(new S({ color: 0x2a6f9a, roughness: 0.1, metalness: 0.6, emissive: 0x0a3050, emissiveIntensity: 0.6 })), dark = patch(new S({ color: 0x0b0d12, roughness: 0.6 }));
    const cab = new THREE.Mesh(new THREE.SphereGeometry(1.1, 16, 12), body); cab.scale.set(1, 0.85, 1.5); g.add(cab);
    const win = new THREE.Mesh(new THREE.SphereGeometry(0.85, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), glass); win.rotation.x = Math.PI / 2; win.position.set(0, 0.1, -1.0); win.scale.set(1, 1, 0.8); g.add(win);
    const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.28, 3.2, 8), body); boom.rotation.x = Math.PI / 2; boom.position.set(0, 0.2, 2.6); g.add(boom);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.8, 0.5), body); fin.position.set(0, 0.55, 4.1); g.add(fin);
    const tail = new THREE.Group(); tail.position.set(0.12, 0.45, 4.15); for (let k = 0; k < 2; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.9, 0.08), dark); b.rotation.x = k * Math.PI / 2; tail.add(b); } g.add(tail);
    for (const x of [-0.7, 0.7]) { const sk = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 2.4), dark); sk.position.set(x, -1.05, 0); g.add(sk); }
    const rotor = new THREE.Group(); rotor.position.y = 1.05; for (let k = 0; k < 2; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(6.4, 0.04, 0.22), dark); b.rotation.y = k * Math.PI / 2; rotor.add(b); } g.add(rotor);
    const blur = new THREE.Mesh(new THREE.CircleGeometry(3.2, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.18, depthWrite: false })); blur.rotation.x = -Math.PI / 2; blur.position.y = 1.08; g.add(blur);
    const red = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.2), toneMapped: false })); red.position.set(-0.9, -0.2, 0); g.add(red);
    const blue = red.clone(); blue.material = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.5, 3), toneMapped: false }); blue.position.x = 0.9; g.add(blue);
    const beamG = new THREE.ConeGeometry(2.2, 12, 20, 1, true); beamG.translate(0, -6, 0); beamG.rotateX(-Math.PI / 2);
    const beam = new THREE.Mesh(beamG, new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.92, 0.75), transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    beam.position.set(0, -0.6, -1.2); beam.scale.setScalar(1.6); this.scene.add(g); g.add(beam);
    g.userData = { rotor, tail, beam }; g.scale.setScalar(1.45);
    return g;
  }

  makeJetpack(glow) {          // twin tanks + nozzles; with glow=true it's the floating pickup
    const S = THREE.MeshStandardMaterial, g = new THREE.Group();
    const body = patch(new S({ color: 0xd8dde4, roughness: 0.3, metalness: 0.8, emissive: glow ? 0xff5a1a : 0x000000, emissiveIntensity: glow ? 0.6 : 0 })), red = patch(new S({ color: 0xd8321e, roughness: 0.5 }));
    for (const x of [-0.13, 0.13]) {
      const t = new THREE.Mesh(new THREE.CapsuleGeometry(0.11, 0.38, 4, 10), body); t.position.set(x, 0, 0); g.add(t);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.1, 10), red); cap.position.set(x, -0.3, 0); g.add(cap);
    }
    return g;
  }

  // jetpack on the back (with flames) and a hoverboard under the feet, shown while those power-ups run
  gear(R, jet, board, time) {
    if (!R.jp) {
      R.jp = this.makeJetpack(false); R.jp.position.set(0, 1.36, 0.36); R.body.add(R.jp);
      R.fl = [];
      for (const x of [-0.13, 0.13]) {
        const f = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.6, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.55, 0.15).multiplyScalar(3), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
        f.rotation.x = Math.PI; f.position.set(x, -0.62, 0); R.jp.add(f); R.fl.push(f);
      }
      const bd = new THREE.Group(), S = THREE.MeshStandardMaterial;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.08, 1.45), patch(new S({ color: 0x2a1640, roughness: 0.4, metalness: 0.3 }))); bd.add(deck);
      const rim = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.04, 1.52), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.3, 0.85).multiplyScalar(2.2), toneMapped: false })); rim.position.y = -0.04; bd.add(rim);
      const glo = new THREE.Mesh(this.glowPlane, new THREE.MeshBasicMaterial({ map: this.glowTex.white, color: new THREE.Color(1.0, 0.3, 0.85), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); glo.scale.set(1.2, 1, 1.8); glo.position.y = -0.2; bd.add(glo);
      bd.position.y = 0.12; R.P.add(bd); R.bd = bd; R.bdRim = rim; R.bdGlo = glo;
    }
    R.jp.visible = !!jet; R.bd.visible = !!board && !jet;
    if (R === this.me && this.look && this.look.board != null && R.bdC !== this.look.board) { R.bdC = this.look.board; R.bdRim.material.color.setHex(R.bdC).multiplyScalar(2.2); R.bdGlo.material.color.setHex(R.bdC); }
    if (jet) for (const f of R.fl) { const k = 0.8 + Math.random() * 0.5; f.scale.set(1, k, 1); }
    if (R.bd.visible) R.bd.position.y = 0.12 + Math.sin(time * 6) * 0.04;
  }

  setLook(o) {                 // shop outfit + hoverboard colours for your own runner
    this.look = o || {};
    const m = this.me && this.me.P.userData.skin;
    if (m) { if (!m.userData.c0) m.userData.c0 = m.color.clone(); if (o.outfit == null) m.color.copy(m.userData.c0); else m.color.setHex(o.outfit); }
  }

  grabRunner() { return { P: this.player, body: this.pBody, lL: this.pLegL, lR: this.pLegR, aL: this.pArmL, aR: this.pArmR }; }

  buildPlayer(alt) {
    const S = THREE.MeshStandardMaterial, add = (p, m) => { m.castShadow = true; p.add(m); return m; };
    const cv = (w, h, f) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d"); f(x, w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
    const tankC = alt ? "#b8302e" : "#ecebe6", bandC = alt ? 0x2b5fb8 : 0xb3221f;
    const skinTone = alt ? 0xd9a77c : 0x9a6644;
    const tattoo = cv(64, 128, (x, w, h) => {
      x.fillStyle = "#" + skinTone.toString(16).padStart(6, "0"); x.fillRect(0, 0, w, h); x.fillStyle = "#1d2230";
      for (let k = 0; k < 9; k++) { x.beginPath(); x.moveTo(0, k * 15 + 4); x.bezierCurveTo(w * 0.3, k * 15 - 8, w * 0.7, k * 15 + 18, w, k * 15 + 2); x.lineTo(w, k * 15 + 8); x.bezierCurveTo(w * 0.7, k * 15 + 24, w * 0.3, k * 15 - 2, 0, k * 15 + 10); x.fill(); }
      for (let k = 0; k < 14; k++) { x.beginPath(); x.arc((k * 37) % w, (k * 53) % h, 3 + (k % 3), 0, 7); x.fill(); }
    });
    const tankTex = cv(128, 128, (x, w, h) => {
      x.fillStyle = tankC; x.fillRect(0, 0, w, h); x.strokeStyle = "rgba(0,0,0,.07)"; x.lineWidth = 2;
      for (let y = 0; y < h; y += 6) { x.beginPath(); x.moveTo(0, y); x.lineTo(w, y); x.stroke(); }
      x.fillStyle = alt ? "#f1d34a" : "#1b1b1f"; x.font = "900 60px Impact, sans-serif"; x.textAlign = "center"; x.fillText("\u2605", w / 2, 78);
      x.font = "900 17px Impact, sans-serif"; x.fillText("STREET", w / 2, 104);
    });
    const tank = patch(new S({ map: tankTex, roughness: 0.9 })), pants = patch(new S({ color: alt ? 0x3a3f46 : 0x35527f, roughness: 0.92 })),
      skin = patch(new S({ color: skinTone, roughness: 0.6 })), ink = patch(new S({ map: tattoo, roughness: 0.6 })),
      shoe = patch(new S({ color: 0xf4f4f2, roughness: 0.55 })), sole = patch(new S({ color: alt ? 0xe0b030 : 0xc23a2d, roughness: 0.7 })),
      band = patch(new S({ color: bandC, roughness: 0.85 })), shade = patch(new S({ color: 0x0b0b0d, roughness: 0.2, metalness: 0.4 })),
      belt = patch(new S({ color: 0x15161a, roughness: 0.6 })), gold = patch(new S({ color: 0xe6b422, roughness: 0.25, metalness: 0.9 }));
    const P = this.player = new THREE.Group(); if (!alt) P.userData.skin = tank;
    this.pBody = new THREE.Group(); P.add(this.pBody);                       // whole figure (tilted for slide / fall)
    const torso = add(this.pBody, new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.3, 6, 14), tank)); torso.position.y = 1.4; torso.scale.set(1.28, 1, 0.74); torso.rotation.y = Math.PI;
    const hips = add(this.pBody, new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.08, 4, 12), pants)); hips.position.y = 1.02; hips.scale.set(1.2, 1, 0.8);
    const bl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.3), belt); bl.position.y = 1.12; this.pBody.add(bl);
    const neck = add(this.pBody, new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.12, 8), skin)); neck.position.y = 1.78;
    const head = add(this.pBody, new THREE.Mesh(new THREE.SphereGeometry(0.125, 18, 14), skin)); head.position.y = 1.9; head.scale.set(0.95, 1.1, 1);
    const bandm = add(this.pBody, new THREE.Mesh(new THREE.SphereGeometry(0.133, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), band)); bandm.position.set(0, 1.93, 0.005); bandm.scale.set(0.97, 1.1, 1.02);
    for (const sx of [-0.05, 0.05]) { const tl = add(this.pBody, new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.16, 0.02), band)); tl.position.set(sx, 1.86, 0.14); tl.rotation.set(0.25, 0, sx * 5); }
    const gl = add(this.pBody, new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.045, 0.05), shade)); gl.position.set(0, 1.9, -0.12);
    for (const sx of [-0.125, 0.125]) { const tp = add(this.pBody, new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.02, 0.2), shade)); tp.position.set(sx, 1.9, -0.02); }
    const chain = add(this.pBody, new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.012, 6, 18), gold)); chain.position.set(0, 1.72, -0.02); chain.rotation.x = 1.25;
    const limb = (mat, r, len, x, y) => { const piv = new THREE.Group(); piv.position.set(x, y, 0); const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 10), mat); m.position.y = -(len / 2 + r * 0.6); m.castShadow = true; piv.add(m); this.pBody.add(piv); return piv; };
    this.pArmL = limb(ink, 0.075, 0.46, -0.36, 1.62); this.pArmR = limb(ink, 0.075, 0.46, 0.36, 1.62);
    this.pLegL = limb(pants, 0.135, 0.56, -0.15, 1.04); this.pLegR = limb(pants, 0.135, 0.56, 0.15, 1.04);
    for (const lg of [this.pLegL, this.pLegR]) {
      const f = add(lg, new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.13, 0.4), shoe)); f.position.set(0, -0.84, -0.07);
      const sl = add(lg, new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.04, 0.41), sole)); sl.position.set(0, -0.9, -0.07);
    }
    const blob = new THREE.Mesh(this.glowPlane, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.0 })); P.add(blob);
    if (alt) {   // a bobbing neon diamond over the friend's head, so you can spot them
      const dm = new THREE.Mesh(new THREE.OctahedronGeometry(0.13), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 0.9, 1).multiplyScalar(3), toneMapped: false }));
      dm.position.y = 2.5; dm.scale.y = 1.5; P.add(dm); P.userData.dm = dm;
    }
    this.scene.add(P);
  }

  buildPools() {
    const M = this.mats, sc = this.scene;
    // shared geometry
    const box = new THREE.BoxGeometry(1, 1, 1);
    this.geo = { box };
    const cg = new THREE.CylinderGeometry(0.42, 0.42, 0.1, 22); cg.rotateX(Math.PI / 2);
    const rim = new THREE.TorusGeometry(0.4, 0.045, 8, 22);
    this.coins = new THREE.InstancedMesh(cg, M.coin, 200); this.coins.frustumCulled = false; this.coins.castShadow = false; sc.add(this.coins);
    this.coinRims = new THREE.InstancedMesh(rim, M.coin, 200); this.coinRims.frustumCulled = false; sc.add(this.coinRims);
    for (let i = 0; i < 200; i++) { this.coins.setColorAt(i, this.coinCols[0]); this.coinRims.setColorAt(i, this.coinCols[0]); }
    // ramp wedge: triangular prism, high end at the train (-z)
    const sh = new THREE.Shape(); sh.moveTo(0, 0); sh.lineTo(RAMP_LEN, 0); sh.lineTo(0, ROOF); sh.lineTo(0, 0);
    const rg = new THREE.ExtrudeGeometry(sh, { depth: 1.9, bevelEnabled: false }); rg.translate(0, 0, -0.95);   // x: along length, y: up, z: width
    rg.rotateY(-Math.PI / 2);                                                                                     // length now along z, high end at z=0
    rg.computeVertexNormals(); this.geo.ramp = rg;
    this.trainGroups = new Map(); this.tmpM = new THREE.Matrix4(); this.tmpQ = new THREE.Quaternion(); this.tmpE = new THREE.Euler(); this.tmpS = new THREE.Vector3();
    // low barrier, overhead bar
    const lb = new THREE.Group();
    const lbm = new THREE.Mesh(box, M.lowBar); lbm.scale.set(1.9, 1.0, 0.55); lbm.position.y = 0.5; lbm.castShadow = true; lbm.receiveShadow = true; lb.add(lbm);
    const lbt = new THREE.Mesh(box, M.dark); lbt.scale.set(1.96, 0.1, 0.6); lbt.position.y = 1.02; lb.add(lbt);
    const lbl = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.2, 0.3).multiplyScalar(3), toneMapped: false })); lbl.scale.set(0.16, 0.12, 0.16); lbl.position.set(0.7, 1.12, 0); lb.add(lbl);
    this.lowProto = lb;
    const hb = new THREE.Group();
    for (const sx of [-1, 1]) { const p = new THREE.Mesh(box, M.steel); p.scale.set(0.16, 2.5, 0.16); p.position.set(sx * 1.0, 1.25, 0); p.castShadow = true; hb.add(p); }
    const beam = new THREE.Mesh(box, M.highBar); beam.scale.set(2.1, 0.5, 0.35); beam.position.y = 1.75; beam.castShadow = true; hb.add(beam);
    const beamL = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.7, 0.1).multiplyScalar(3), toneMapped: false })); beamL.scale.set(2.0, 0.06, 0.05); beamL.position.set(0, 1.47, -0.19); hb.add(beamL);
    this.highProto = hb;
    // magnet
    const mg = new THREE.Group(); const arc = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.14, 10, 20, Math.PI), M.magRed); arc.rotation.z = 0; mg.add(arc);
    for (const sx of [-1, 1]) { const t = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.2, 10), M.magTip); t.position.set(sx * 0.42, -0.02, 0); mg.add(t); }
    this.magProto = mg;
    const bg = new THREE.Group(), bm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.15, 1.0, 0.8).multiplyScalar(3), toneMapped: false });
    bg.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.38), bm)); const brg = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.04, 6, 24), bm); brg.rotation.x = Math.PI / 2; bg.add(brg);
    this.boostProto = bg;
    // special pickups: bright unlit shapes so they glow in the bloom
    const glowM = (r, g2, b2) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g2, b2).multiplyScalar(2.8), toneMapped: false, side: THREE.DoubleSide });
    const labelTex = (txt, col) => { const c = document.createElement("canvas"); c.width = c.height = 128; const x = c.getContext("2d"); x.fillStyle = "rgba(10,6,24,.75)"; x.beginPath(); x.arc(64, 64, 58, 0, 7); x.fill(); x.lineWidth = 8; x.strokeStyle = col; x.stroke(); x.fillStyle = col; x.font = "900 58px system-ui,sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(txt, 64, 68); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; };
    this.itemProto = { boost: bg };
    const hs = new THREE.Shape(); hs.moveTo(0, -0.38); hs.bezierCurveTo(-0.6, 0.05, -0.38, 0.5, 0, 0.22); hs.bezierCurveTo(0.38, 0.5, 0.6, 0.05, 0, -0.38);
    const heart = new THREE.Mesh(new THREE.ExtrudeGeometry(hs, { depth: 0.14, bevelEnabled: false }), glowM(1.0, 0.18, 0.4)); heart.position.z = -0.07; const hg = new THREE.Group(); hg.add(heart); hg.scale.setScalar(1.15); this.itemProto.heart = hg;
    const ss = new THREE.Shape(); ss.moveTo(-0.34, 0.36); ss.lineTo(0.34, 0.36); ss.lineTo(0.34, -0.02); ss.quadraticCurveTo(0.3, -0.3, 0, -0.46); ss.quadraticCurveTo(-0.3, -0.3, -0.34, -0.02); ss.lineTo(-0.34, 0.36);
    const shd = new THREE.Mesh(new THREE.ExtrudeGeometry(ss, { depth: 0.12, bevelEnabled: false }), glowM(0.25, 0.6, 1.0)); shd.position.z = -0.06; const sg2 = new THREE.Group(); sg2.add(shd); sg2.scale.setScalar(1.15); this.itemProto.shield = sg2;
    const dm2 = new THREE.Group(); dm2.add(new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.95), new THREE.MeshBasicMaterial({ map: labelTex("x2", "#ffd23f"), transparent: true, toneMapped: false, side: THREE.DoubleSide }))); this.itemProto.double = dm2;
    const sl = new THREE.Group(); sl.add(new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.95), new THREE.MeshBasicMaterial({ map: labelTex("\u23f1", "#b78cff"), transparent: true, toneMapped: false, side: THREE.DoubleSide }))); this.itemProto.slow = sl;
    const jk = new THREE.Group(); jk.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.42), glowM(0.15, 1.0, 0.4))); const jr = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.035, 6, 24), glowM(1.0, 0.85, 0.2)); jr.rotation.x = Math.PI / 2.4; jk.add(jr); this.itemProto.jackpot = jk;
    this.itemProto.jetpack = this.makeJetpack(true);
    { const bdG = new THREE.Group(), deck = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.95, 4, 12), glowM(1.0, 0.3, 0.85)); deck.rotation.z = Math.PI / 2; deck.scale.set(1, 1, 0.35); bdG.add(deck); bdG.rotation.x = -0.5; this.itemProto.board = bdG; }
    for (const k in this.itemProto) this.itemProto[k].scale.multiplyScalar(1.4);   // a bit bigger so they read at speed
    this.objMesh = new Map();
    // particles
    const N = 320; this.pN = N;
    const pgm = new THREE.BufferGeometry(); pgm.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3)); pgm.setAttribute("color", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    this.points = new THREE.Points(pgm, new THREE.PointsMaterial({ size: 0.28, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, map: this.glowTex.white, toneMapped: false, sizeAttenuation: true }));
    this.points.frustumCulled = false; sc.add(this.points);
    // streaks of speed (thin additive quads that rush past the camera)
    this.sparks = [];
  }

  buildPost() {
    const R = this.renderer;
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: this.q.samples });
    this.composer = new EffectComposer(R, rt);
    this.composer.addPass(new RenderPass(this.scene, this.cam));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.55, 1.0); this.composer.addPass(this.bloom);
    this.post = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uVig: { value: 0.55 }, uCA: { value: 0.0 }, uFlash: { value: 0 }, uTime: { value: 0 }, uNight: { value: 0 } }, vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }", fragmentShader: POST_FS });
    this.composer.addPass(this.post);
    this.composer.addPass(new OutputPass());
  }

  resize(W, H, dpr) {
    this.W = W; this.H = H; this.dprReq = dpr;
    this.applySize();
  }
  applySize() {
    const d = Math.min(this.dprReq, this.q.dprCap), W = this.W, H = this.H;
    this.dpr = d;
    this.renderer.setPixelRatio(d); this.renderer.setSize(W, H, false);
    this.renderer.domElement.style.width = W + "px"; this.renderer.domElement.style.height = H + "px";
    this.composer.setPixelRatio(d); this.composer.setSize(W, H);
    this.bloom.resolution.set(Math.max(64, W * d * 0.5), Math.max(64, H * d * 0.5));
    this.cam.aspect = W / H;
    // keep three lanes (plus a little margin) in view on tall phone screens, so widen the vertical FOV in portrait
    const a = W / H, halfW = 4.7, dcam = 8.4;
    this.cam.fov = clamp(THREE.MathUtils.radToDeg(2 * Math.atan(Math.atan2(halfW, dcam) < 1 ? (halfW / dcam) / a : 1)), 48, 84);
    this.baseFov = this.cam.fov; this.cam.updateProjectionMatrix();
  }

  toScreen(x, y, z) {
    this.tmpV.set(x, y, -z); const dep = this.tmpV.distanceTo(this.cam.position);
    this.tmpV.applyMatrix4(this.cam.matrixWorldInverse);
    const bd = Math.max(0, -this.tmpV.z - 8); this.tmpV.x += bd * bd * BEND_U.value.x; this.tmpV.y += bd * bd * BEND_U.value.y;
    this.tmpV.applyMatrix4(this.cam.projectionMatrix);
    return { sx: (this.tmpV.x * 0.5 + 0.5) * this.W, sy: (-this.tmpV.y * 0.5 + 0.5) * this.H, s: this.H * 1.25 / Math.max(1, dep) };
  }

  /* ---------- per-frame ---------- */
  draw(st) {
    const t0 = performance.now();
    const { objs, player, particles, time, speed, camX, camY, shake, flash, state, sky, turns, routes, partner, down, inv } = st;
    const wh = st.whip, jl = st.jlist || [];
    // while a turn is in progress the street stands still and the runner (and camera) swing round a quarter circle
    const wR = wh ? JR / Math.tan(wh.ang / 2) : 1, sw = wh ? clamp((st.dist - wh.g) / (wR * wh.ang), 0, 1) : 0, phi = sw * (wh ? wh.ang : 0), dist = wh ? wh.g : st.dist;
    this.zoff = st.dist - dist;
    const ra = wh ? -wh.sd * phi : 0, pathX = wh ? wh.sd * wR * (1 - Math.cos(phi)) : 0, pathZ = wh ? -wR * Math.sin(phi) : 0;
    const rot = (x, z) => [pathX + x * Math.cos(ra) + z * Math.sin(ra), pathZ - x * Math.sin(ra) + z * Math.cos(ra)];
    const night = sky.night, tmp = this.tmpC;
    // sky + fog + lights follow the day -> dusk -> night cycle
    const col = a => tmp.setRGB(a[0] / 255, a[1] / 255, a[2] / 255, THREE.SRGBColorSpace);
    const su = this.skyMat.uniforms; su.uTop.value.copy(col(sky.top)); su.uMid.value.copy(col(sky.mid)); su.uHor.value.copy(col(sky.hor)); su.uNight.value = night; su.uTime.value = time;
    this.scene.fog.color.copy(col(sky.hor)).multiplyScalar(0.9);
    this.sun.color.setRGB(1.0 - night * 0.45, 0.78 - night * 0.2, 0.56 + night * 0.35); this.sun.intensity = 2.8 - night * 1.9;
    this.hemi.color.copy(col(sky.mid)).lerp(tmp.setRGB(1, 0.85, 0.7), 0.35); this.hemi.groundColor.setRGB(0.12, 0.09, 0.16); this.hemi.intensity = 0.62 - night * 0.22;
    this.scene.environmentIntensity = 0.75 - night * 0.3;
    const lampGlow = 0.25 + night * 1.0;
    this.mats.facadeAll.forEach(m => m.emissiveIntensity = 0.12 + night * 1.5);
    this.mats.pool.opacity = 0.12 + night * 0.5;
    this.mats.lamp.color.setRGB(1, 0.8, 0.5).multiplyScalar(1.2 + night * 3);
    for (const m of this.mats.trainSide) m.emissiveIntensity = 0.25 + night * 1.2;
    for (const m of this.mats.trainFront) m.emissiveIntensity = 0.7 + night * 1.6;
    this.mats.beam.opacity = night * 0.32 + 0.03;
    for (const sl of this.skyline) { sl.m1.color.copy(col(sky.hor)).lerp(tmp.setRGB(0.05, 0.03, 0.1), 0.62 + 0.15 * night).multiplyScalar(sl === this.skyline[1] ? 0.85 : 1); sl.m2.opacity = night * 0.8; }

    // the road winds and rolls: left/right curves and hills change slowly with distance
    const { kx, ky } = curveAt(dist);
    BEND_U.value.set(kx, ky);
    // camera: chase cam behind and above the runner, leaning into lane changes
    const sx = shake > 0 ? (Math.random() - 0.5) * shake * 0.5 : 0, sy = shake > 0 ? (Math.random() - 0.5) * shake * 0.4 : 0;
    const camPosX = camX * 0.9 + sx, camPosY = 3.7 + (camY - 2.4) * 0.8 + sy;
    this.fovK = (this.fovK || 0) + ((st.boost > 0 ? 10 : 0) - (this.fovK || 0)) * 0.08;
    if (this.baseFov) { this.cam.fov = this.baseFov + this.fovK; this.cam.updateProjectionMatrix(); }
    const cp = rot(camPosX, 8.2), ct = rot(camX * 0.55, -13);
    this.cam.position.set(cp[0], camPosY, cp[1]);
    this.cam.lookAt(ct[0], 1.35 + (camY - 2.4) * 0.35, ct[1]);
    this.cam.rotateZ(clamp((player.lane * 2.2 - player.x) * 0.012, -0.03, 0.03));
    this.cam.updateMatrixWorld();
    this.sky.position.copy(this.cam.position);
    if (this.lastWh && !wh) this.skyAcc = (this.skyAcc || 0) + this.lastRa;     // the turn just finished: keep the sky where it was in the world
    if (wh) this.lastRa = -wh.sd * wh.ang; this.lastWh = !!wh; if (st.dist < 60) this.skyAcc = 0;
    this.sky.rotation.y = -(this.skyAcc || 0);
    for (const sl of this.skyline) { const f = rot(this.cam.position.x * 0.92 - pathX, -sl.dist), px = wh ? f[0] : this.cam.position.x * 0.92, pz = wh ? f[1] : this.cam.position.z - sl.dist; sl.a.position.set(px, sl.hgt / 2 - 6, pz); sl.a.rotation.y = ra; sl.b.position.copy(sl.a.position); sl.b.rotation.y = ra; }

    // scrolling ground
    for (const [tex, len, bump] of this.scrollTex) { tex.offset.y = (dist / len) % 1; if (bump) bump.offset.y = tex.offset.y; }

    this.routes = routes || [];
    const jsig = jl.map(j => j.g).join(",");
    if (this.routes.length !== this.nRoutes || jsig !== this.jsig) { this.nRoutes = this.routes.length; this.jsig = jsig; this.jcs = jl.map(j => ({ c: j.g + JR, ang: j.ang })); for (const sl of this.slots) sl.k = -999999; }   // a new district / junction: rebuild the street ahead
    const jn = jl.find(j => j.g + JR - dist > -30 && j.g + JR - dist < 210);
    for (const a of this.arms) a.g.visible = !!jn;
    this.plazaFloor.visible = !!jn;
    if (jn) {
      const cz = -(jn.g + JR - dist), aR = JR / Math.tan(jn.ang / 2), aL = aR * jn.ang;
      { const ct = 1 / Math.tan(jn.ang), dm = Math.ceil((42 * ct + 18 - 8) / SP) * SP + 8; this.plazaFloor.scale.z = (dm + 8) / SP; this.plazaFloor.position.z = cz - (dm - 8) / 2; }
      for (const a of this.arms) {
        a.g.position.set(a.sd * aR * (1 - Math.cos(jn.ang)), 0, cz + JR - aR * Math.sin(jn.ang)); a.g.rotation.y = -a.sd * jn.ang;
        const th = a.sd < 0 ? jn.tl : jn.tr;
        let dirty = false;
        a.slots.forEach((sl, i) => {
          const k = jn.g / SP + 1 + i;
          if (sl.k !== k || sl.th !== th) { this.configSlot(sl, k, th); sl.th = th; dirty = true; sl.fresh = true; }
          sl.g.position.z = -(8 + 16 * (i + 1) - aL);
        });
        if (dirty || a.key !== jn.g) {   // find the side-street pieces that would stick into the main street ahead (walls in your path if you go straight)
          a.key = jn.g; const gp = a.g.position.clone(); a.g.position.set(gp.x, 0, gp.z - cz); a.g.updateMatrixWorld(true);
          const bx = this.tmpBox || (this.tmpBox = new THREE.Box3());
          for (const sl of a.slots) { const fr = sl.fresh; sl.fresh = false; sl.g.traverse(m => {
            if (!m.isMesh) return; if (fr || m.userData.base === undefined) m.userData.base = m.visible;
            bx.setFromObject(m); m.userData.intr = bx.min.x < 9 && bx.max.x > -9 && bx.min.z < 9;
          }); }
          a.g.position.copy(gp); a.g.updateMatrixWorld(true);
        }
        const mine = wh && wh.sd === a.sd;        // turning into this street: show all of it
        for (const sl of a.slots) sl.g.traverse(m => { if (m.isMesh && m.userData.base !== undefined) m.visible = m.userData.base && (mine || !m.userData.intr); });
      }
    }
    // street segments
    const kb = Math.floor(dist / SP) - 1;
    for (let i = 0; i < NSLOT; i++) {
      const k = kb + i, s = this.slots[((k % NSLOT) + NSLOT) % NSLOT];
      if (s.k !== k) this.configSlot(s, k);
      s.g.position.z = -(k * SP - dist + SP / 2);
      for (const sg of s.signs) if (sg.visible) {
        let a = 0.55 + 0.45 * night; if (sg.userData.flicker) a *= hash(Math.floor(time * 9) + sg.userData.sid) > 0.3 ? 1 : 0.15;
        sg.material.opacity = a; sg.material.color.setScalar(1.0 + night * 0.9);
      }
    }

    this.drawObjects(objs, player, time, night);
    this.drawPlayer(player, down ? "over" : state, time, this.me);
    this.gear(this.me, st.jet > 0, st.board > 0, time);
    const place = R => { R.P.rotation.y = ra; if (!wh) return; const f = rot(R.P.position.x, R.P.position.z); R.P.position.x = f[0]; R.P.position.z = f[1]; };
    place(this.me);
    this.me.P.visible = !(inv > 0 && Math.floor(time * 12) % 2);                         // blink while briefly invulnerable after a revive
    if (!this.bubble) { this.bubble = new THREE.Mesh(new THREE.SphereGeometry(1.25, 20, 14), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 0.6, 1.0).multiplyScalar(1.6), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); this.scene.add(this.bubble); }
    this.bubble.visible = !!st.shield; if (st.shield) { this.bubble.position.set(this.me.P.position.x, this.me.P.position.y + 1.05, this.me.P.position.z); this.bubble.scale.setScalar(1 + Math.sin(time * 6) * 0.03); }
    this.pal.P.visible = !!partner;
    if (partner) { this.drawPlayer(partner, partner.down ? "over" : "play", time, this.pal); this.gear(this.pal, partner.jet, partner.board, time); place(this.pal); }
    this.drawParticles(particles);
    if (st.chase) {                                           // the security helicopter's searchlight sweeps over the runner
      if (!this.chaseSpot) { this.chaseSpot = new THREE.Mesh(this.glowPlane, new THREE.MeshBasicMaterial({ map: this.glowTex.white, color: new THREE.Color(1.0, 0.85, 0.7).multiplyScalar(1.6), transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false })); this.chaseSpot.renderOrder = 3; this.scene.add(this.chaseSpot); }
      const prox = 1 - clamp(st.chase.gap / 34, 0, 1), sp = this.chaseSpot;
      sp.visible = true; sp.position.set(this.me.P.position.x + Math.sin(time * 1.7) * (1.6 - prox), 0.05, this.me.P.position.z + 1.4 - prox * 1.6); sp.scale.set(7 + prox * 5, 1, 7 + prox * 5);
      sp.material.opacity = 0.28 + prox * 0.4 + (Math.floor(time * 6) % 2) * 0.06;
      if (!this.heli) this.heli = this.makeHeli();
      const H = this.heli, hz = -(9 + clamp(st.chase.gap, 0, 34) * 0.45), sway = Math.sin(time * 0.9) * 2.2;
      H.visible = true; H.position.set(this.me.P.position.x * 0.6 + sway, 6.6 + Math.sin(time * 1.6) * 0.35, this.me.P.position.z + hz);
      H.rotation.set(0.18, Math.PI, Math.sin(time * 0.9 + 1) * 0.12);   // nose toward the runner, banking as it sways
      H.userData.rotor.rotation.y = time * 38; H.userData.tail.rotation.x = time * 45;
      H.userData.beam.lookAt(this.me.P.position.x, 0, this.me.P.position.z);
    } else if (this.chaseSpot) { this.chaseSpot.visible = false; if (this.heli) this.heli.visible = false; }

    // light + shadow follow the player
    this.sunTarget.position.set(pathX, 0, pathZ - 6); this.sun.position.set(pathX - 9, 13, pathZ);
    this.sun.shadow.camera.updateProjectionMatrix();

    const u = this.post.uniforms; u.uFlash.value = flash; u.uCA.value = clamp((speed - 20) / 26, 0, 1) * 0.5 + flash * 0.6 + (st.boost > 0 ? 0.5 : 0); u.uTime.value = time % 10; u.uNight.value = night;
    this.composer.render();
    this.adapt(performance.now() - t0 + 0, st);
  }

  drawObjects(objs, player, time, night) {
    const M = this.mats, seen = new Set(), cm = this.coins, cr = this.coinRims;
    let ci = 0;
    for (const o of objs) {
      if (o.z > 190) continue;
      if (o.t === "coin") {
        if (o.taken || ci >= 200) continue;
        const x = o.lane * LANE_W + (o.ox || 0);
        this.tmpE.set(0, time * 3.2 + o.z * 0.35, 0); this.tmpQ.setFromEuler(this.tmpE); this.tmpS.set(1, 1, 1);
        this.tmpM.compose(this.tmpV.set(x, o.y + Math.sin(time * 4 + o.z) * 0.06, -(o.z + this.zoff)), this.tmpQ, this.tmpS);
        cm.setMatrixAt(ci, this.tmpM); cr.setMatrixAt(ci, this.tmpM);
        const cl = this.coinCols[o.c || 0]; cm.setColorAt(ci, cl); cr.setColorAt(ci, cl); ci++;
        continue;
      }
      if (o.gone) continue;                                   // smashed through while boosting
      let g = this.objMesh.get(o);
      if (!g) {
        if (o.t === "train") g = this.makeTrain(o);
        else if (o.t === "low") g = this.lowProto.clone();
        else if (o.t === "high") g = this.highProto.clone();
        else if (o.t === "magnet") g = this.magProto.clone();
        else if (this.itemProto[o.t]) g = this.itemProto[o.t].clone();
        else if (o.t === "junc") g = this.makeGate();
        else continue;
        bendTree(g); this.scene.add(g); this.objMesh.set(o, g);
      }
      seen.add(o);
      if (o.t === "junc") {
        g.position.set(0, 0, -(o.z + this.zoff));
        const pulse = 0.75 + 0.25 * Math.sin(time * 7);
        g.userData.panels.forEach((p, i) => { const on = player.lane === i - 1; p.material.opacity = on ? 1 : 0.4; p.material.color.setScalar((on ? 1.6 : 1.0) * (1 + night * 0.8) * (on ? pulse + 0.25 : 1)); });
        g.userData.pads.forEach((p, i) => { const on = player.lane === i - 1; p.material.opacity = (on ? 0.55 : 0.22) * (o.z < 0 ? 0 : 1); });
      } else if (o.t === "train") {
        g.position.set(o.lx !== undefined ? o.lx : o.lane * LANE_W, 0, -(o.z + this.zoff));
        const b = g.userData.beam; if (b) b.visible = night > 0.05 || true;
      } else if (o.t === "magnet" || this.itemProto[o.t]) {
        if (o.taken) { g.visible = false; continue; }
        g.visible = true; g.position.set(o.lane * LANE_W, o.y + Math.sin(time * 3) * 0.1, -(o.z + this.zoff)); g.rotation.set(0, time * 2, 0);
      } else g.position.set(o.lane * LANE_W, 0, -(o.z + this.zoff));
    }
    cm.count = ci; cr.count = ci; cm.instanceMatrix.needsUpdate = true; cr.instanceMatrix.needsUpdate = true; cm.instanceColor.needsUpdate = true; cr.instanceColor.needsUpdate = true;
    for (const [o, g] of this.objMesh) if (!seen.has(o)) { this.scene.remove(g); this.objMesh.delete(o); g.traverse(n => { if (n.userData.own) n.geometry.dispose(); }); }
  }

  makeGate() {
    const g = new THREE.Group(), cols = ["#ff4fa3", "#ffd23f", "#3ddcff"], panels = [], pads = [];
    if (!this.gateTex) {
      this.gateTex = cols.map((c, i) => {
        const cv = document.createElement("canvas"); cv.width = cv.height = 128; const x = cv.getContext("2d");
        x.fillStyle = "#0b0714"; x.beginPath(); x.roundRect(4, 4, 120, 120, 18); x.fill();
        x.strokeStyle = c; x.lineWidth = 6; x.beginPath(); x.roundRect(4, 4, 120, 120, 18); x.stroke();
        x.fillStyle = c; x.shadowColor = c; x.shadowBlur = 12; x.beginPath();
        if (i === 0) { x.moveTo(26, 64); x.lineTo(70, 24); x.lineTo(70, 48); x.lineTo(104, 48); x.lineTo(104, 80); x.lineTo(70, 80); x.lineTo(70, 104); }
        else if (i === 1) { x.moveTo(64, 22); x.lineTo(104, 66); x.lineTo(80, 66); x.lineTo(80, 106); x.lineTo(48, 106); x.lineTo(48, 66); x.lineTo(24, 66); }
        else { x.moveTo(102, 64); x.lineTo(58, 24); x.lineTo(58, 48); x.lineTo(24, 48); x.lineTo(24, 80); x.lineTo(58, 80); x.lineTo(58, 104); }
        x.closePath(); x.fill();
        const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
      });
    }
    const steel = this.mats.steel, box = this.geo.box1 || (this.geo.box1 = new THREE.BoxGeometry(1, 1, 1));
    for (const sx of [-3.55, 3.55]) { const p = new THREE.Mesh(box, steel); p.scale.set(0.28, 6.4, 0.28); p.position.set(sx, 3.2, 0); p.castShadow = true; g.add(p); }
    const beam = new THREE.Mesh(box, steel); beam.scale.set(7.4, 0.5, 0.4); beam.position.set(0, 6.3, 0); g.add(beam);
    const quad = this.geo.q1 || (this.geo.q1 = new THREE.PlaneGeometry(1, 1)), flat = this.geo.q2 || (this.geo.q2 = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    cols.forEach((c, i) => {
      const m = new THREE.Mesh(quad, new THREE.MeshBasicMaterial({ map: this.gateTex[i], transparent: true, toneMapped: false, depthWrite: false }));
      m.scale.set(1.9, 1.9, 1); m.position.set((i - 1) * LANE_W, 5.0, 0.3); g.add(m); panels.push(m);
      const pd = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false }));
      pd.scale.set(LANE_W * 0.92, 7, 1); pd.position.set((i - 1) * LANE_W, 0.04, 0); g.add(pd); pads.push(pd);
    });
    g.userData.panels = panels; g.userData.pads = pads;
    return g;
  }

  makeTrain(o) {
    const M = this.mats, hi = Math.max(0, HUES.indexOf(o.hue)), len = o.len, g = new THREE.Group(), box = this.geo.boxL || (this.geo.boxL = new THREE.BoxGeometry(1, 1, 1, 1, 1, 12));
    const mats = [M.trainSide[hi], M.trainSide[hi], M.trainRoof, M.dark, M.dark, M.trainFront[hi]];
    // BoxGeometry face order: +x, -x, +y, -y, +z (towards the player), -z
    const body = new THREE.Mesh(box, [M.trainSide[hi], M.trainSide[hi], M.trainRoof, M.dark, M.trainFront[hi], M.dark]);
    body.scale.set(2.0, ROOF, len); body.position.set(0, ROOF / 2, -len / 2);
    body.castShadow = true; body.receiveShadow = true; g.add(body);
    // roof gear
    for (let z = 3; z < len - 2; z += 7) {
      const ac = new THREE.Mesh(box, M.steel); ac.scale.set(1.1, 0.22, 1.6); ac.position.set(0, ROOF + 0.11, -z); ac.castShadow = true; g.add(ac);
    }
    // headlight glow (bloom catches it) + beam on the track in front of the nose
    const hl = new THREE.Group();
    for (const sx of [-0.62, 0.62]) {
      const sp = new THREE.Mesh(this.glowPlane2 || (this.glowPlane2 = new THREE.PlaneGeometry(1, 1)), new THREE.MeshBasicMaterial({ map: this.glowTex.white, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.55, fog: false }));
      sp.scale.set(1.3, 1.3, 1); sp.position.set(sx, 0.62, 0.12); hl.add(sp);
    }
    g.add(hl);
    const bg = new THREE.PlaneGeometry(2.0, 9); bg.rotateX(-Math.PI / 2);
    const beam = new THREE.Mesh(bg, M.beam); beam.position.set(0, 0.04, 4.6); beam.renderOrder = 2; g.add(beam); g.userData.beam = beam; beam.userData.own = true;
    if (o.ramp) {
      const r = new THREE.Mesh(this.geo.ramp, [M.rampSide, M.ramp]); // extrude groups: 0 = caps, 1 = sides
      r.position.set(0, 0, 0); r.castShadow = true; r.receiveShadow = true; r.material = o.launch ? M.rampL : M.ramp; g.add(r);
      const lip = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: (o.launch ? new THREE.Color(1, 0.25, 0.85) : new THREE.Color(1, 0.85, 0.2)).multiplyScalar(2.2), toneMapped: false }));
      lip.scale.set(1.9, 0.07, 0.12); lip.position.set(0, ROOF + 0.04, 0.12); g.add(lip);
      if (o.launch) {   // launch ramp: a glowing kicker on the roof edge
        const kick = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.3, 0.9).multiplyScalar(2.6), toneMapped: false }));
        kick.scale.set(1.9, 0.45, 0.9); kick.position.set(0, ROOF + 0.12, -0.2); kick.rotation.x = -0.45; g.add(kick);
      }
      beam.visible = false;
    }
    return g;
  }

  drawPlayer(p, state, time, R) {
    R = R || this.me;
    const ph = p.runPhase, air = !p.grounded, sl = p.sliding > 0;
    R.P.position.set(p.x, p.y, -(p.z || 0));
    if (R.P.userData.dm) R.P.userData.dm.position.y = 2.5 + Math.sin(time * 4) * 0.08;
    R.P.rotation.z = clamp((p.lane * 2.2 - p.x) * 0.22, -0.4, 0.4);
    const b = R.body;
    if (state === "over") { b.rotation.x += (-1.35 - b.rotation.x) * 0.15; b.position.y += (-0.12 - b.position.y) * 0.15; }
    else if (sl) { b.rotation.x += (1.15 - b.rotation.x) * 0.35; b.position.y += (0.0 - b.position.y) * 0.35; }
    else { b.rotation.x += (0.12 - b.rotation.x) * 0.3; b.position.y += (0 - b.position.y) * 0.3; }
    if (state === "over") { R.lL.rotation.x = 0.6; R.lR.rotation.x = -0.4; R.aL.rotation.x = -1.2; R.aR.rotation.x = -0.9; return; }
    if (air) {
      R.lL.rotation.x = -1.0; R.lR.rotation.x = 0.45; R.aL.rotation.x = -2.4; R.aR.rotation.x = -2.0;
    } else if (sl) {
      R.lL.rotation.x = -1.3; R.lR.rotation.x = -1.1; R.aL.rotation.x = -0.4; R.aR.rotation.x = -0.4;
    } else {
      const s = Math.sin(ph * 1.15) * 1.0;
      R.lL.rotation.x = s; R.lR.rotation.x = -s; R.aL.rotation.x = -s * 0.9; R.aR.rotation.x = s * 0.9;
      b.position.y = Math.abs(Math.sin(ph * 1.15)) * 0.07;
    }
  }

  drawParticles(ps) {
    const pos = this.points.geometry.attributes.position, col = this.points.geometry.attributes.color, N = this.pN; let n = 0;
    for (const p of ps) {
      if (n >= N) break;
      const k = clamp(p.life / p.max, 0, 1) * 1.6;
      this.tmpC.set(p.color); pos.setXYZ(n, p.x, p.y, -p.z); col.setXYZ(n, this.tmpC.r * k, this.tmpC.g * k, this.tmpC.b * k); n++;
    }
    for (let i = n; i < N; i++) { pos.setXYZ(i, 0, -50, 0); col.setXYZ(i, 0, 0, 0); }
    pos.needsUpdate = true; col.needsUpdate = true;
  }

  // auto quality: if frames take too long on this device, step the effects down one notch at a time
  adapt(ms, st) {
    if (st.paused) return;
    this.frames++; const now = performance.now(); if (this.lastT) { const dt = now - this.lastT; this.ema += (Math.min(dt, 80) - this.ema) * 0.05; } this.lastT = now;
    if (this.frames < 60) return;
    if (this.ema > 24) { this.slow++; this.fast = 0; } else if (this.ema < 17.5) { this.fast++; this.slow = 0; } else { this.slow = 0; this.fast = 0; }
    if (this.slow > 45) { this.slow = 0; this.stepDown(); }
  }
  stepDown() {
    const q = this.q;
    if (q.dprCap > 1.25) { q.dprCap = 1.25; }
    else if (q.shadow) { q.shadow = false; this.renderer.shadowMap.enabled = false; this.sun.castShadow = false; this.scene.traverse(o => { if (o.material) { const m = Array.isArray(o.material) ? o.material : [o.material]; m.forEach(x => x.needsUpdate = true); } }); }
    else if (q.dprCap > 1) { q.dprCap = 1; }
    else if (q.bloom) { q.bloom = false; this.bloom.enabled = false; }
    else return;
    this.applySize(); this.ema = 16; this.frames = 0;
  }
}
