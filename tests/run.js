// Rail Dash regression tests: node tests/run.js
// Runs the real game pages headless (game logic only: ?nodraw skips the 3D rendering so the simulation runs at full speed)
// and checks roofs, ramps, obstacles, forks, pickups, special sections, the chase, and co-op (local link + relay fallback).
const path = require("path"), http = require("http"), fs = require("fs");
let chromium;
try { chromium = require("playwright").chromium; } catch (e) { chromium = require(require("child_process").execSync("npm root -g").toString().trim() + "/playwright").chromium; }

const ROOT = path.join(__dirname, "..");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const server = http.createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(q.url.split("?")[0]));
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
});

const results = [];
const ok = (name, pass, info) => { results.push({ name, pass, info }); console.log((pass ? "  PASS " : "  FAIL ") + name + (info ? "  (" + info + ")" : "")); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  await new Promise(r => server.listen(0, r));
  const base = "http://localhost:" + server.address().port;
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--use-gl=angle", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

  // a fresh game page in play state, with the world cleared so each test sets up exactly what it needs
  async function game(page = "3d", extra = "") {
    const p = await browser.newPage({ viewport: { width: 360, height: 640 } });
    p.errs = []; p.on("pageerror", e => p.errs.push(e.message));
    await p.goto(base + "/" + page + "/index.html?debug&nodraw" + extra);
    await p.waitForFunction(() => window.__dbg, null, { timeout: 20000 });
    await p.keyboard.press("Enter"); await sleep(300);
    await p.evaluate(() => { const D = window.__dbg; D.objs.splice(0); D.nextSpawnZ = 400; D.nextChase = 1e9; D.nextStage = 1e9; });
    return p;
  }
  const D = (p, f, a) => p.evaluate(f, a);
  const until = (p, fn, ms = 20000) => p.waitForFunction(fn, null, { timeout: ms, polling: 50 }).then(() => true, () => false);
  const track = async (p, ms, fn) => { const out = []; const t0 = Date.now(); while (Date.now() - t0 < ms) { out.push(await D(p, fn)); await sleep(50); } return out; };

  console.log("Pages load");
  for (const pg of ["", "3d", "gta"]) {
    const p = await browser.newPage(); const errs = []; p.on("pageerror", e => errs.push(e.message));
    await p.goto(base + "/" + pg + (pg ? "/" : "") + "index.html"); await sleep(1500);
    ok("loads /" + pg, errs.length === 0, errs.join("; ")); await p.close();
  }

  console.log("Roofs");
  {
    const p = await game();
    await D(p, () => { const d = window.__dbg; d.dist = 150; d.objs.push({ t: "train", lane: 0, z: 3, len: 70, hue: 200, ramp: true }, { t: "train", lane: 1, z: 6, len: 70, hue: 8, ramp: false }); });
    await until(p, () => window.__dbg.player.y > 2.5 && window.__dbg.player.grounded, 15000);
    let s = await D(p, () => ({ y: window.__dbg.player.y, lives: window.__dbg.lives }));
    ok("runs up a ramp onto the roof", s.y > 2.5 && s.lives === 3, JSON.stringify(s));
    await p.keyboard.press("ArrowRight"); await until(p, () => Math.abs(window.__dbg.player.x - 2.2) < 0.1 || window.__dbg.player.lane !== 1, 10000); await sleep(200);
    s = await D(p, () => ({ lane: window.__dbg.player.lane, y: window.__dbg.player.y, lives: window.__dbg.lives }));
    ok("switches lanes roof to roof", s.lane === 1 && s.y > 2.5 && s.lives === 3, JSON.stringify(s));
    await p.keyboard.press("ArrowUp"); await until(p, () => !window.__dbg.player.grounded, 5000); await until(p, () => window.__dbg.player.grounded, 15000);
    s = await D(p, () => ({ y: window.__dbg.player.y, lives: window.__dbg.lives, g: window.__dbg.player.grounded }));
    ok("jumps and lands back on the roof", s.y > 2.5 && s.lives === 3 && s.g, JSON.stringify(s));
    ok("no page errors", p.errs.length === 0, p.errs.join("; ")); await p.close();
  }

  console.log("Launch ramp");
  {
    const p = await game();
    await D(p, () => { const d = window.__dbg; d.dist = 150; d.objs.push({ t: "train", lane: 0, z: 10, len: 14, hue: 200, ramp: true, launch: true }, { t: "train", lane: 0, z: 40, len: 12, hue: 8, ramp: false }, { t: "low", lane: 0, z: 34, len: 1 }); });
    const ys = []; const t0 = Date.now(); while (Date.now() - t0 < 20000) { const s = await D(p, () => ({ y: window.__dbg.player.y, z: (window.__dbg.objs.find(o => o.lane === 0 && o.t === 'low') || { z: -99 }).z })); ys.push(s.y); if (s.z < -6) break; await sleep(40); }
    const lives = await D(p, () => window.__dbg.lives);
    ok("launches high", Math.max(...ys) > 8, "max y " + Math.max(...ys).toFixed(1));
    ok("no damage from the landing", lives === 3, "lives " + lives);
    await p.close();
  }

  console.log("Obstacles");
  {
    const p = await game();
    await D(p, () => window.__dbg.objs.push({ t: "low", lane: 0, z: 12, len: 1 }));
    ok("hitting a barrier costs a heart", await until(p, () => window.__dbg.lives === 2));
    await until(p, () => window.__dbg.inv <= 0, 8000);
    await D(p, () => window.__dbg.objs.push({ t: "high", lane: 0, z: 6, len: 1 }));
    await until(p, () => window.__dbg.objs.some(o => o.t === "high" && o.z < 3)); await p.keyboard.press("ArrowDown");
    await until(p, () => !window.__dbg.objs.some(o => o.t === "high" && o.z > -2));
    ok("sliding under a bar is safe", (await D(p, () => window.__dbg.lives)) === 2);
    await D(p, () => window.__dbg.objs.push({ t: "low", lane: 0, z: 6, len: 1 }));
    await until(p, () => window.__dbg.objs.some(o => o.t === "low" && o.z < 3.5)); await p.keyboard.press("ArrowUp");
    await until(p, () => !window.__dbg.objs.some(o => o.t === "low" && o.z > -2));
    ok("jumping a barrier is safe", (await D(p, () => window.__dbg.lives)) === 2);
    await p.close();
  }

  console.log("Forks");
  for (const [lane, name] of [[-1, "left"], [1, "right"], [0, "straight"]]) {
    const p = await game();
    await D(p, l => { const d = window.__dbg; d.dist = d.juncPos(0) - 120; d.player.lane = l; }, lane);
    const seen = []; const t0 = Date.now();
    while (Date.now() - t0 < 60000) { const s = await D(p, () => ({ w: !!window.__dbg.whip, r: window.__dbg.routes.length, d: window.__dbg.dist, g: window.__dbg.juncPos(0), j: window.__dbg.juncN })); seen.push(s); if (s.d > s.g + 30) break; await sleep(40); }
    const last = seen[seen.length - 1], whipped = seen.some(s => s.w);
    if (lane) ok("turn " + name + " completes", whipped && !last.w && last.r === 1 && last.j === 1, JSON.stringify(last));
    else ok("straight keeps the district", !whipped && last.r === 0 && last.j === 1, JSON.stringify(last));
    ok("no damage at the fork (" + name + ")", (await D(p, () => window.__dbg.lives)) === 3);
    ok("no page errors (" + name + ")", p.errs.length === 0, p.errs.join("; ")); await p.close();
  }

  console.log("Pickups");
  {
    const checks = {
      magnet: d => d.magnet > 0, boost: d => d.boost > 0, shield: d => d.shield, double: d => d.dbl > 0, slow: d => d.slow > 0,
      jackpot: d => d.bonus >= 250, jetpack: d => d.jet > 0, board: d => d.board > 0, heart: d => d.lives === 3
    };
    for (const k of Object.keys(checks)) {
      const p = await game();
      if (k === "heart") await D(p, () => { window.__dbg.lives = 2; });
      await D(p, k => window.__dbg.objs.push({ t: k, lane: 0, z: 8, y: 1.0, taken: false }), k);
      await until(p, () => !window.__dbg.objs.some(o => o.z > -1 && !o.taken && o.t !== "coin"), 15000);
      const st = await D(p, () => { const d = window.__dbg; return { magnet: d.magnet, boost: d.boost, shield: d.shield, dbl: d.dbl, slow: d.slow, bonus: d.bonus, jet: d.jet, board: d.board, lives: d.lives }; });
      ok("pickup " + k, checks[k](st), JSON.stringify(st));
      await p.close();
    }
  }

  console.log("Specials");
  {
    const p = await game();
    await D(p, () => { const d = window.__dbg; d.dist = 1105; d.nextSpawnZ = 28; });
    await sleep(400);
    const rows = await D(p, () => { const d = window.__dbg, by = {}; for (const o of d.objs) if (o.t === "train") (by[Math.round(o.z + d.dist)] = by[Math.round(o.z + d.dist)] || []).push(o.lane); return Object.values(by); });
    ok("rush hour leaves exactly one open lane per row", rows.length >= 4 && rows.every(r => r.length === 2), rows.length + " rows");
    await D(p, () => { const d = window.__dbg; d.objs.splice(0); d.nextSpawnZ = 400; d.nextChase = 0; d.dist = d.juncPos(2) + 200; });
    await until(p, () => window.__dbg.chase, 8000);
    const c1 = await D(p, () => window.__dbg.chase && window.__dbg.chase.gap);
    ok("security chase starts", c1 > 0, "gap " + c1);
    await D(p, () => window.__dbg.objs.push({ t: "low", lane: 0, z: 10, len: 1 })); await until(p, () => window.__dbg.lives < 3);
    const c2 = await D(p, () => window.__dbg.chase && window.__dbg.chase.gap);
    ok("a hit lets the chaser close in", c2 < c1, (c1 || 0).toFixed(1) + " -> " + (c2 || 0).toFixed(1));
    ok("no page errors", p.errs.length === 0, p.errs.join("; ")); await p.close();
  }

  console.log("Stages");
  {
    const p = await game();
    await D(p, () => { const d = window.__dbg; d.dist = 995; d.nextStage = 1000; d.nextSpawnZ = 400; d.objs.splice(0); });
    ok("rest stop after stage 1", await until(p, () => window.__dbg.state === "rest", 15000));
    ok("progress saved", await p.evaluate(() => { try { return JSON.parse(localStorage.getItem("raildash_cp3")).stage === 2; } catch (e) { return false; } }));
    await p.click("#restGo");
    ok("next stage resumes after the countdown", await until(p, () => window.__dbg.state === "play" && window.__dbg.dist > 1010, 15000));
    await p.reload(); await p.waitForFunction(() => window.__dbg);
    const shown = await p.evaluate(() => getComputedStyle(document.getElementById("contBtn")).display !== "none");
    ok("menu offers CONTINUE", shown);
    await p.click("#contBtn");
    ok("continue starts at the saved stage", await until(p, () => window.__dbg.state === "play" && window.__dbg.dist >= 1000, 8000));
    ok("no page errors", p.errs.length === 0, p.errs.join("; ")); await p.close();
  }

  console.log("Shop");
  {
    const p = await game();
    const w0 = await D(p, () => window.__dbg.SAVE.wallet);
    await D(p, () => { const d = window.__dbg; d.coins = 40; d.lives = 1; d.objs.push({ t: "low", lane: 0, z: 6, len: 1 }); });
    await until(p, () => window.__dbg.state === "over", 10000);
    const w1 = await D(p, () => window.__dbg.SAVE.wallet);
    ok("run coins go into the wallet", w1 - w0 === 40, w0 + " -> " + w1);
    await D(p, () => { window.__dbg.SAVE.wallet = 5000; });
    await p.waitForSelector("#shopBtn2", { state: "visible" }); await p.click("#shopBtn2");
    await p.click('#shopList button[data-up="magnet"]');
    await p.click('#shopList button[data-id="o2"]'); await p.click('#shopList button[data-id="b1"]');
    const sv = await D(p, () => window.__dbg.SAVE);
    ok("buying a magnet upgrade", sv.up.magnet === 1 && sv.wallet === 5000 - 150 - 450 - 200, JSON.stringify({ up: sv.up, w: sv.wallet }));
    ok("buying and wearing an outfit + board", sv.outfit === "o2" && sv.bskin === "b1");
    await p.click("#shopBack"); await p.click("#againBtn"); await sleep(300);
    await D(p, () => { const d = window.__dbg; d.objs.splice(0); d.nextSpawnZ = 400; d.objs.push({ t: "magnet", lane: 0, z: 6, y: 1, taken: false }); });
    await until(p, () => window.__dbg.magnet > 0, 10000);
    ok("upgrade makes the magnet last longer", (await D(p, () => window.__dbg.magnet)) > 7.5);
    ok("no page errors", p.errs.length === 0, p.errs.join("; ")); await p.close();
  }

  console.log("Boardwalk district");
  for (const pg of ["3d", "gta"]) {                 // the beach theme needs the real renderer (no ?nodraw)
    const p = await browser.newPage({ viewport: { width: 360, height: 640 } }); p.errs = []; p.on("pageerror", e => p.errs.push(e.message));
    await p.goto(base + "/" + pg + "/index.html?debug"); await p.waitForFunction(() => window.__dbg, null, { timeout: 20000 });
    await p.keyboard.press("Enter"); await sleep(500);
    await D(p, () => { const d = window.__dbg; d.routes.push({ d0: 0, th: 3 }); d.shield = true; d.lives = 9; d.dist = 220; });
    const shown = await until(p, () => window.__dbg.r3d.slots.some(s => s.bch && s.bch.visible && s.bSea && s.bSea.visible), 15000);
    ok("/" + pg + " boardwalk scenery shows (sand + sea + low shops)", shown);
    const low = await D(p, () => { const r = window.__dbg.r3d; const sl = r.slots.filter(s => s.bch && s.bch.visible); return sl.length > 0 && sl.every(s => s.blds[2].visible === false && s.blds[3].visible === false); });
    ok("/" + pg + " right side is open to the sea", low);
    await sleep(800); ok("/" + pg + " no page errors (beach)", p.errs.length === 0, p.errs.join("; ")); await p.close();
  }

  console.log("Music");
  {
    const p = await game();
    const n = await D(p, () => window.__dbg.musicTest()).catch(e => "error: " + e.message);
    ok("all music tracks play without errors", n === 5, String(n));
    ok("no page errors", p.errs.length === 0, p.errs.join("; ")); await p.close();
  }

  console.log("Co-op");
  for (const relay of [false, true]) {
    const ctx = await browser.newContext({ viewport: { width: 300, height: 520 } });
    if (relay) {   // direct link blocked; a stand-in for the public relays
      await ctx.route("**/peerjs*", r => r.abort());
      await ctx.route("**/mqtt*", r => r.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
      await ctx.addInitScript(() => { window.mqtt = { connect: url => { const bc = new BroadcastChannel("mock" + url), h = {}, subs = new Set(); const cl = { connected: false, on: (e, f) => { h[e] = f; return cl; }, subscribe: (t, o, cb) => { subs.add(t); cb && setTimeout(cb, 0); }, publish: (t, m) => bc.postMessage({ t, m }), end: () => {} }; bc.onmessage = e => { if (subs.has(e.data.t) && h.message) h.message(e.data.t, { toString: () => e.data.m }); }; setTimeout(() => { cl.connected = true; h.connect && h.connect(); }, 50); return cl; } }; });
    }
    const q = "/3d/index.html?debug&nodraw" + (relay ? "" : "&netlocal");
    const A = await ctx.newPage(), B = await ctx.newPage(), errs = [];
    for (const p of [A, B]) p.on("pageerror", e => errs.push(e.message));
    await A.goto(base + q); await A.waitForFunction(() => window.__dbg);
    await A.evaluate(() => { document.getElementById("coopBtn").click(); document.getElementById("coHostBtn").click(); });
    await A.waitForFunction(() => !/·/.test(document.getElementById("coCode").textContent), null, { timeout: 20000 });
    const code = await A.textContent("#coCode");
    await B.goto(base + q + "&join=" + code);
    const paired = await B.waitForFunction(() => window.__dbg && window.__dbg.mp && window.__dbg.state === "play", null, { timeout: 45000 }).then(() => true, () => false);
    const name = relay ? "relay" : "local link";
    ok("co-op pairs (" + name + ")", paired);
    if (paired) {
      for (const p of [A, B]) await p.evaluate(() => { window.__dbg.mp.cd = 0; });
      await B.evaluate(() => { window.__dbg.mp.inv = 1e9; });   // keep the friend alive while we test the revive
      await sleep(4000);
      const w = p => p.evaluate(() => { const d = window.__dbg; return d.objs.filter(o => o.t !== "junc" && o.t !== "coin").slice(0, 30).map(o => o.t + o.lane + ":" + Math.round(o.z + d.dist)); });
      const wa = await w(A), wb = await w(B), same = wa.filter(x => wb.includes(x)).length;
      ok("both phones get the same track (" + name + ")", same >= Math.min(wa.length, wb.length) - 2, same + "/" + Math.min(wa.length, wb.length));
      for (let i = 0; i < 20 && !(await A.evaluate(() => window.__dbg.mp.down)); i++) { await A.evaluate(() => { const d = window.__dbg; d.objs.push({ t: "low", lane: d.player.lane, z: 1.5, len: 1 }); }); await sleep(400); }
      const down = await B.waitForFunction(() => window.__dbg.mp.partner && window.__dbg.mp.partner.dn, null, { timeout: 8000 }).then(() => true, () => false);
      ok("friend sees you go down (" + name + ")", down);
      await A.evaluate(() => { const d = window.__dbg; for (let i = d.objs.length - 1; i >= 0; i--) if (d.objs[i].t === "low") d.objs.splice(i, 1); });
      await sleep(500); await B.evaluate(() => { window.__dbg.coins += 12; });
      const up = await A.waitForFunction(() => !window.__dbg.mp.down, null, { timeout: 8000 }).then(() => true, () => false);
      ok("friend's coins revive you (" + name + ")", up);
    }
    ok("no page errors (" + name + ")", errs.length === 0, errs.join("; "));
    await ctx.close();
  }

  await browser.close(); server.close();
  const failed = results.filter(r => !r.pass);
  console.log("\n" + (results.length - failed.length) + "/" + results.length + " passed" + (failed.length ? "  FAILED: " + failed.map(f => f.name).join(", ") : ""));
  process.exit(failed.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
