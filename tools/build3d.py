import re, os
ROOT=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))+'/'
HERE=os.path.dirname(os.path.abspath(__file__))+'/'
src=open(ROOT+'index.html').read()
def cut(s,a,b,repl=""):
    i=s.index(a); j=s.index(b,i); return s[:i]+repl+s[j:]
s=src
# html head tweaks
s=s.replace("<meta charset=\"utf-8\">","<meta charset=\"utf-8\">\n<base href=\"/3d/\">",1)
s=s.replace("<title>Rail Dash</title>","<title>Rail Dash 3D</title>\n<script>if(!(window.HTMLScriptElement&&HTMLScriptElement.supports&&HTMLScriptElement.supports(\"importmap\")))location.replace(\"../\");</script>\n<script type=\"importmap\">{\"imports\":{\"three\":\"./lib/three.module.min.js\"}}</script>")
s=s.replace("canvas{display:block;width:100vw;height:100vh;height:100dvh}","canvas{display:block;position:fixed;left:0;top:0;width:100vw;height:100vh;height:100dvh}\n  #gl{z-index:0}#c{z-index:1;pointer-events:none;background:transparent}")
s=s.replace('<h1>RAIL DASH</h1>','<h1>RAIL DASH</h1>\n  <p><small>3D beta · <a href="../" style="color:#ffd23f">classic 2D version</a></small></p>',1)
s=s.replace('<canvas id="c"></canvas>','<canvas id="gl"></canvas>\n<canvas id="c"></canvas>')
s=s.replace("<script>\n(() => {",'<script type="module">\nimport { Renderer3D } from "./r3d.js";\n(() => {',1)
s=s.replace('const ctx = canvas.getContext("2d");','const ctx = canvas.getContext("2d");\nlet r3d;\ntry { r3d = new Renderer3D(document.getElementById("gl")); } catch (e) { console.warn("3D unavailable", e); location.replace("../"); return; }',1)
s=s.replace("  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);\n}","  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);\n  r3d.resize(W, H, window.devicePixelRatio || 1);\n}",1)
# drop 2D scene drawing (keep roundRect, pill, hints, hud)
s=cut(s,"/* ================= Rendering ================= */","/* --- the runner, seen from behind")
s=cut(s,"function drawPlayer() {","function pill(")
s=s.replace("const p = project(o.lane * LANE_W, o.t === \"train\" ? 3.8 : 3.6, o.z);","const p = r3d.toScreen(o.lane * LANE_W, o.t === \"train\" ? 3.8 : 3.6, o.z);")
new_render='''function skyState() {
  const phase = (dist / 1200) % 3, pi = Math.floor(phase), pf = phase - pi;
  const pt = pf < 0.6 ? 0 : (pf - 0.6) / 0.4;
  const A = SKY[pi], B = SKY[(pi + 1) % 3];
  nightAmt = NIGHT[pi] + (NIGHT[(pi + 1) % 3] - NIGHT[pi]) * pt;
  fogRGB = mixRGB(A[2], B[2], pt);
  return { top: mixRGB(A[0], B[0], pt), mid: mixRGB(A[1], B[1], pt), hor: fogRGB, night: nightAmt };
}

const NODRAW = /[?&]nodraw/.test(location.search);   // tests: run the game logic without the (slow, software) 3D rendering
function render() {
  const sky = skyState();
  if (!NODRAW) r3d.draw({ objs, player, particles, time, dist, speed, camX, camY, shake, flash, state, demo, magnet, paused, sky, turns, routes, whip, jlist: [juncObj && juncObj.ent, whip && whip.ent, jPast].filter(Boolean), partner: mpView(), down: !!(mp && mp.down), inv: Math.max(inv, mp ? mp.inv : 0), boost, shield, slow, dbl, jet, board, chase });
  ctx.clearRect(0, 0, W, H);                    // the 2D canvas now only carries the HUD and the coaching hints
  if (state === "play") drawForkHint();
  if (state === "play" && runs < 3) drawHints();
  if (state !== "menu") drawHUD();
}

'''
s=cut(s,"function render() {","/* ---------- Loop ---------- */",new_render)
s=s.replace("reset();\nrequestAnimationFrame(frame);","reset();\nif (location.search.indexOf('debug') >= 0) window.__dbg = { set dist(v) { dist = v; }, get dist() { return dist; }, get objs() { return objs; }, get player() { return player; }, set speed(v) { speed = v; }, get mp() { return mp; }, get coins() { return coins; }, set coins(v) { coins = v; }, get lives() { return lives; }, set shield(v) { shield = v; }, get shield() { return shield; }, set dbl(v) { dbl = v; }, set slow(v) { slow = v; }, get boost() { return boost; }, musicTest: () => { getAC(); const t0 = actx.currentTime + 0.1; for (const f of TRACKS) for (let b = 0; b < 8; b++) for (let st = 0; st < 16; st++) f(st, b, t0, 0.15); for (let st = 0; st < 16; st++) mFill(st, t0); return TRACKS.length; }, get SAVE() { return SAVE; }, set nextStage(v) { nextStage = v; }, get magnet() { return magnet; }, get slow() { return slow; }, get dbl() { return dbl; }, get board() { return board; }, get bonus() { return bonus; }, get chase() { return chase; }, get MS() { return MS; }, set lives(v) { lives = v; }, takeItem, set chase(v) { chase = v; }, set nextSpawnZ(v) { nextSpawnZ = v; }, set nextChase(v) { nextChase = v; }, set jet(v) { jet = v; }, get jet() { return jet; }, set board(v) { board = v; }, set boost(v) { boost = v; }, get inv() { return inv; }, get state() { return state; }, get turns() { return turns; }, get routes() { return routes; }, get whip() { return whip; }, set whip(v) { whip = v; }, jEntry, juncPos, get juncObj() { return juncObj; }, set juncN(v) { juncN = v; }, get juncN() { return juncN; }, r3d };\nrequestAnimationFrame(frame);")
s=s.replace('const JUNC = false;','const JUNC = true;',1)
# COOP-UI
rd=lambda f: open(HERE+f).read()
s=s.replace('const MP = false;','const MP = true;',1)
s=s.replace('<script type="importmap">','<script src="lib/qrcode.js"></script>\n<script src="net.js"></script>\n<script type="importmap">',1)
s=s.replace("</style>",rd('coop.css')+"</style>",1)
s=s.replace('<button id="playBtn">PLAY</button>','<button id="playBtn">PLAY</button>\n  <button id="coopBtn" style="font-size:17px;padding:10px 26px;margin-top:2px">\U0001F465 CO-OP \u00b7 2 PHONES</button>',1)
s=s.replace('<button id="againBtn">RUN AGAIN</button>','<button id="againBtn">RUN AGAIN</button>\n  <button id="leaveBtn" style="display:none;font-size:16px;padding:8px 22px;margin-top:2px">Leave co-op</button>',1)
s=s.replace('\n<script type="module">','\n'+rd('coop.html')+'\n<script type="module">',1)
assert "reset();\nif (location.search.indexOf('debug')" in s
s=s.replace("reset();\nif (location.search.indexOf('debug')",rd('glue.js')+"reset();\nif (location.search.indexOf('debug')",1)
open(ROOT+'3d/index.html','w').write(s)
print(len(src),len(s))
