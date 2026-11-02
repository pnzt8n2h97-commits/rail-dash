# Builds the GTA-style fork (/gta) from the finished 3D version (/3d): same game, different look. Re-run after /3d changes.
import re
import os; R=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))+'/'
def must(s,a,b,cnt=1):
    assert s.count(a)==cnt,(s.count(a),a[:70]); return s.replace(a,b)

# ---------------- renderer ----------------
r=open(R+'3d/r3d.js').read()
r=r.replace('from "./lib/','from "../3d/lib/')
r=must(r,'// Rail Dash 3D renderer','// Rail Dash GTA-style renderer (fork of the 3D renderer: same scene, grittier golden-hour look)')
# toned-down glow: less bloom, smaller sun disc and halo
r=must(r,'new THREE.Vector2(256, 256), 0.5, 0.65, 0.92','new THREE.Vector2(256, 256), 0.3, 0.55, 1.0')
r=must(r,'pow(sa, 220.0) * 3.2 + pow(sa, 14.0) * 0.55 * (1.0 - uNight * 0.55) + pow(sa, 3.0) * 0.12','pow(sa, 220.0) * 2.0 + pow(sa, 14.0) * 0.28 * (1.0 - uNight * 0.55) + pow(sa, 3.0) * 0.06')
# colour grade + sun glare + haze in the post pass
r=must(r,'  col += (h21(vUv * 900.0 + uTime) - 0.5) * 0.018;',
'''  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col * vec3(0.82, 0.98, 1.14), col * vec3(1.16, 1.0, 0.84), smoothstep(0.04, 0.9, lum));   // teal shadows, orange highlights
  col = mix(vec3(lum), col, 1.14);                                                                   // a touch more saturation
  col = col * 0.96 + vec3(0.03, 0.022, 0.028);                                                       // lifted, smoggy blacks
  vec2 sg = vUv - vec2(0.5, 0.6); col += vec3(1.0, 0.62, 0.3) * (0.10 / (1.0 + dot(sg, sg) * 48.0) * (1.0 - uNight * 0.7));   // sun haze / glare
  col += (h21(vUv * 900.0 + uTime) - 0.5) * 0.034;''')
r=must(r,'uniform float uVig, uCA, uFlash, uTime; varying vec2 vUv;','uniform float uVig, uCA, uFlash, uTime, uNight; varying vec2 vUv;')
r=must(r,'uFlash: { value: 0 }, uTime: { value: 0 } }','uFlash: { value: 0 }, uTime: { value: 0 }, uNight: { value: 0 } }')
r=must(r,'u.uTime.value = time % 10;','u.uTime.value = time % 10; u.uNight.value = night;')
r=must(r,'R.toneMappingExposure = 1.05;','R.toneMappingExposure = 1.12;')
# street life: LA words and palms
r=must(r,'const NEON_WORDS = ["RAMEN", "HOTEL", "BAR", "24H", "DISCO", "FUNK", "NOODLE", "JAZZ", "ARCADE", "PIZZA", "OPEN", "CLUB"];','const NEON_WORDS = ["LIQUOR", "MOTEL", "TACOS", "PAWN", "DINER", "24H", "TATTOO", "CARWASH", "CASH", "BAR", "OPEN", "CHICKEN"];')
# outfit: white tee, faded jeans, red tee for the friend
# palm trees (one merged frond mesh + trunk per palm)
palm='''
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
'''
r=must(r,'export class Renderer3D {',palm+'\nexport class Renderer3D {')
r=must(r,'    const rafter = new THREE.Mesh(box, M.steel);','''      s.palms = [];
      if (!this.palmG) { this.palmG = palmGeos(); this.palmM = { f: patch(new THREE.MeshStandardMaterial({ map: frondTex(), alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.8 })), t: patch(new THREE.MeshStandardMaterial({ color: 0x6b5238, roughness: 0.95 })) }; }
      for (let q = 0; q < 2; q++) {
        const pg2 = new THREE.Group(), tr = new THREE.Mesh(this.palmG.trunk, this.palmM.t), fm = new THREE.Mesh(this.palmG.fronds, this.palmM.f);
        tr.castShadow = true; pg2.add(tr, fm); g.add(pg2); s.palms.push(pg2);
      }
    const rafter = new THREE.Mesh(box, M.steel);''')
r=must(r,'      const sg = s.signs[sd > 0 ? 1 : 0], sid = (k + th * 7919) * 2 + (sd > 0 ? 1 : 0);','''      const pm = s.palms[sd > 0 ? 1 : 0], pid = k * 2 + (sd > 0 ? 1 : 0);
      pm.visible = hash(pid * 19 + 4) < 0.78; pm.position.set(sd * (6.2 + hash(pid * 29) * 0.9), 0.62, (hash(pid * 37 + 1) - 0.5) * 9); pm.rotation.y = hash(pid * 43) * 6.28; pm.scale.setScalar(0.85 + hash(pid * 47 + 2) * 0.5);
      const sg = s.signs[sd > 0 ? 1 : 0], sid = (k + th * 7919) * 2 + (sd > 0 ? 1 : 0);''')

# GTA-style protagonist: realistic proportions, tank top with back print, tattoo sleeves, bandana, shades, baggy jeans, chunky sneakers
i=r.index('  buildPlayer(alt) {'); j=r.index('  buildPools() {')
player = """  buildPlayer(alt) {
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
      x.fillStyle = alt ? "#f1d34a" : "#1b1b1f"; x.font = "900 60px Impact, sans-serif"; x.textAlign = "center"; x.fillText("\\u2605", w / 2, 78);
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

"""
r=r[:i]+player+r[j:]
r=r.replace('R.P.userData.dm.position.y = 2.45 +','R.P.userData.dm.position.y = 2.5 +')
open(R+'gta/r3d.js','w').write(r)

# ---------------- page ----------------
h=open(R+'3d/index.html').read()
h=must(h,'<base href="/3d/">','<base href="/gta/">')
h=must(h,'"three": "./lib/three.module.min.js"','"three": "../3d/lib/three.module.min.js"') if '"three": "./lib/three.module.min.js"' in h else must(h,'\\"three\\":\\"./lib/three.module.min.js\\"','x') if False else h.replace('./lib/three.module.min.js','../3d/lib/three.module.min.js')
h=h.replace('src="lib/qrcode.js"','src="../3d/lib/qrcode.js"').replace('src="net.js"','src="../3d/net.js"')
h=must(h,'<title>Rail Dash 3D</title>','<title>Rail Dash · Street Edition</title>\n<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Anton&display=swap" rel="stylesheet">')
h=must(h,'3D beta · <a href="../" style="color:#ffd23f">classic 2D version</a>','GTA-style look (fork) · <a href="../3d/" style="color:#ffd23f">regular 3D</a> · <a href="../" style="color:#ffd23f">2D</a>')
# GTA type + wasted screen
h=must(h,'</style>','''  h1{font-family:Anton,Impact,sans-serif;font-weight:400;letter-spacing:5px;background:none;-webkit-text-fill-color:#fff;color:#fff;filter:none;
    text-shadow:3px 3px 0 #000,0 0 22px rgba(255,170,60,.55);-webkit-text-stroke:1.5px #000}
  #over h1{color:#c8102e;-webkit-text-fill-color:#c8102e;letter-spacing:8px;text-shadow:3px 3px 0 #000}
  #over{background:rgba(0,0,0,.45)}
  #gl{transition:filter .7s}body.wasted #gl{filter:grayscale(.92) contrast(1.15) brightness(.8)}
  button{font-family:Anton,Impact,sans-serif;font-weight:400;letter-spacing:2px}
</style>''')
h=must(h,'>WIPEOUT</h1>','>WASTED</h1>')
h=must(h,'  state = "over";\n  stopMusic();','  state = "over"; document.body.classList.add("wasted");\n  stopMusic();')
h=must(h,'  demo = false;\n  reset();\n  state = "play";','  demo = false; document.body.classList.remove("wasted");\n  reset();\n  state = "play";')
h=h.replace('toast = "★ " + nextMile;','toast = "+$" + nextMile + " RESPECT";')
# sky: permanent golden hour in the daytime phases
h=must(h,'const SKY = [["#2a1260", "#ff6f91", "#ffc371"], ["#101a4d", "#6a4bb8", "#ff9a8b"],','const SKY = [["#2f6fb0", "#f0a35c", "#ffd9a2"], ["#1b2d63", "#c85f5a", "#ffae78"],')
h=must(h,'cx = W / 2, ey = 12;','cx = W / 2, ey = 100;')
h=must(h,'const y0 = 12 + Math.round(Math.min(W, 500) * 0.075) + 14 + 40;','const y0 = 12 + Math.round(Math.min(W, 500) * 0.075) + 14 + 40 + 70;')
# HUD: cash, wanted stars, radar
i=h.index('  const fs = Math.round(Math.min(W, 500) * 0.075);'); j=h.index('  if (magnet > 0) {',i)
hud='''  const fs = Math.round(Math.min(W, 500) * 0.075);
  const ph = fs + 14, GF = "Anton, Impact, sans-serif";
  ctx.save(); ctx.lineJoin = "round";
  // cash, top right (clear of the pause button)
  ctx.textAlign = "right"; ctx.textBaseline = "top"; ctx.font = "400 " + Math.round(fs * 1.25) + "px " + GF;
  const cash = "$" + String(score).padStart(8, "0"), cx0 = W - 66;
  ctx.lineWidth = 6; ctx.strokeStyle = "#000"; ctx.strokeText(cash, cx0, 10); ctx.fillStyle = "#74c561"; ctx.fillText(cash, cx0, 10);
  // wanted stars: more of them light up as the pace picks up
  const stars = Math.min(5, Math.max(0, Math.floor((speed - 15) / 5)));
  ctx.font = "400 " + Math.round(fs * 0.9) + "px system-ui,sans-serif";
  for (let q = 0; q < 5; q++) { const on = q < stars; ctx.lineWidth = 4; ctx.strokeStyle = "#000"; ctx.strokeText("\\u2605", cx0 - q * fs * 0.95, 10 + fs * 1.4); ctx.fillStyle = on ? "#ffd23f" : "rgba(255,255,255,.28)"; ctx.fillText("\\u2605", cx0 - q * fs * 0.95, 10 + fs * 1.4); }
  ctx.textAlign = "left"; ctx.font = "400 " + Math.round(fs * 0.62) + "px " + GF; ctx.fillStyle = "#fff"; ctx.lineWidth = 4; ctx.strokeStyle = "#000";
  ctx.strokeText("COINS " + coins, 16, 14); ctx.fillText("COINS " + coins, 16, 14);
  ctx.globalAlpha = 0.8; ctx.strokeText("BEST $" + best, 16, 14 + fs * 0.85); ctx.fillText("BEST $" + best, 16, 14 + fs * 0.85); ctx.globalAlpha = 1;
  // radar, bottom left: you in the middle, the road ahead drawn upward
  const rr = Math.max(46, Math.min(W, H) * 0.12), rx = 16 + rr, ry = H - 16 - rr;
  ctx.save(); ctx.beginPath(); ctx.arc(rx, ry, rr, 0, 7); ctx.clip();
  ctx.fillStyle = "rgba(20,28,38,.82)"; ctx.fillRect(rx - rr, ry - rr, rr * 2, rr * 2);
  const sc = rr * 0.88 / 55, lx = l => rx + l * rr * 0.30;
  ctx.fillStyle = "rgba(120,140,160,.35)"; ctx.fillRect(lx(-1.5), ry - rr, lx(1.5) - lx(-1.5), rr * 2);
  for (const o of objs) {
    const zz = o.z, len = o.len || 1; if (zz > 55 || zz + len < -12) continue;
    const y0 = ry - Math.min(zz + len, 55) * sc, y1 = ry - Math.max(zz, -12) * sc;
    if (o.t === "train") { ctx.fillStyle = "#e24b4b"; ctx.fillRect(lx(o.lane) - rr * 0.12, y0, rr * 0.24, Math.max(3, y1 - y0)); }
    else if (o.t === "low" || o.t === "high") { ctx.fillStyle = "#ff9a3d"; ctx.fillRect(lx(o.lane) - rr * 0.12, y1 - 3, rr * 0.24, 3); }
    else if (o.t === "coin" && !o.taken) { ctx.fillStyle = "#ffd23f"; ctx.fillRect(lx(o.lane) - 1.5, y1 - 1.5, 3, 3); }
    else if (o.t === "junc") { ctx.fillStyle = "#3ddcff"; ctx.fillRect(rx - rr, y1 - 2, rr * 2, 3); }
  }
  ctx.restore();
  ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.moveTo(lx(player.lane), ry - 7); ctx.lineTo(lx(player.lane) - 5, ry + 5); ctx.lineTo(lx(player.lane) + 5, ry + 5); ctx.closePath(); ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = "#000"; ctx.beginPath(); ctx.arc(rx, ry, rr, 0, 7); ctx.stroke(); ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(255,255,255,.5)"; ctx.beginPath(); ctx.arc(rx, ry, rr - 2, 0, 7); ctx.stroke();
  ctx.restore();
'''
h=h[:i]+hud+h[j:]
# fix the magnet bar position (it used ph) and drop the old coin icon bits already removed
open(R+'gta/index.html','w').write(h)
print('gta built',len(r),len(h))
