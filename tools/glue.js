/* ---------- Co-op UI + pairing ---------- */
{
  const $ = id => document.getElementById(id);
  const coopEl = $("coop"), panels = { menu: $("coMenu"), host: $("coHost"), join: $("coJoin") }, st = $("coStatus"), inp = $("coJoinIn");
  let netH = null;
  const show = k => { for (const n in panels) panels[n].style.display = n === k ? "flex" : "none"; };
  const stopNet = () => { try { netH && netH.stop(); } catch (e) {} netH = null; joining = ""; };
  const goMenu = () => { stopNet(); mp = null; st.textContent = ""; show("menu"); };
  const handlers = host => ({
    onOpen(link) {
      mp = mpNew(host, m => link.send(m)); $("leaveBtn").style.display = "inline-block";
      st.textContent = host ? "Friend connected! Starting…" : "Connected! Waiting for the host…";
      if (host) setTimeout(() => { if (mp && !mp.gone && state !== "play") mpHostStart(); }, 900);
    },
    onMsg(m) {
      if (m.k === "start") { if (!host && mp) startMP(m.seed); }
      else if (m.k === "again") { if (host && mp && state !== "play") mpHostStart(); }
      else mpOnMsg(m);
    },
    onClose() { if (!mp) return; mp.gone = true; if (state === "play") { if (mp.down) mpEnd(false); else { toast = "FRIEND LEFT"; toastT = 2; } } else st.textContent = "Your friend left."; },
    onError(e) { joining = ""; st.textContent = ((e && e.message) || "Connection failed — check the code and your signal.") + (e && e.type ? " [" + e.type + "]" : ""); }
  });
  const hostGame = () => {
    show("host"); st.textContent = "Setting up…"; $("coCode").textContent = "····"; $("coQr").innerHTML = "";
    stopNet();
    const h = handlers(true);
    h.onCode = code => {
      $("coCode").textContent = code; st.textContent = "Waiting for your friend…";
      joinUrl = location.origin + location.pathname + "?join=" + code + (/[?&]netlocal/.test(location.search) ? "&netlocal" : "");
      try { const q = qrcode(0, "M"); q.addData(joinUrl); q.make(); $("coQr").innerHTML = '<img alt="QR code" src="' + q.createDataURL(6, 2) + '">'; } catch (e) {}
    };
    netH = RDNet.host(h);
  };
  let joinUrl = "", joining = "";
  $("coShare").addEventListener("click", async () => {
    if (!joinUrl) return;
    const msg = "Join my Rail Dash co-op run (room " + $("coCode").textContent + "): " + joinUrl;
    try { if (navigator.share) { await navigator.share({ title: "Rail Dash co-op", text: "Join my Rail Dash co-op run!", url: joinUrl }); return; } } catch (e) { if (e && e.name === "AbortError") return; }
    try { await navigator.clipboard.writeText(msg); st.textContent = "Link copied \u2014 paste it to your friend."; }
    catch (e) { window.prompt("Copy this link for your friend:", joinUrl); }
  });
  const joinGame = code => {
    code = String(code || "").toUpperCase().replace(/[^A-Z]/g, "");
    if (code.length !== 4) { st.textContent = "The code has 4 letters."; return; }
    if (netH && joining === code) return;                 // already connecting with this code (typing the 4th letter auto-joins)
    joining = code; st.textContent = "Connecting…"; stopNet(); joining = code; netH = RDNet.join(code, handlers(false));
  };
  $("coopBtn").addEventListener("click", () => { goMenu(); coopEl.classList.remove("hidden"); });
  $("coHostBtn").addEventListener("click", hostGame);
  $("coJoinBtn").addEventListener("click", () => { show("join"); st.textContent = ""; setTimeout(() => inp.focus(), 50); });
  $("coGo").addEventListener("click", () => joinGame(inp.value));
  for (const id of ["coBack1", "coBack2", "coBack3"]) $(id).addEventListener("click", () => { if (id === "coBack1") { stopNet(); coopEl.classList.add("hidden"); } else goMenu(); });
  inp.addEventListener("input", () => { inp.value = inp.value.toUpperCase().replace(/[^A-Z]/g, ""); if (inp.value.length === 4) joinGame(inp.value); });
  for (const ev of ["keydown", "keyup", "keypress", "touchstart", "touchend", "pointerdown", "pointerup", "mousedown"]) inp.addEventListener(ev, e => e.stopPropagation());
  inp.addEventListener("keydown", e => { if (e.key === "Enter") joinGame(inp.value); });
  $("leaveBtn").addEventListener("click", () => {
    try { mp && mp.send({ k: "end", sc: score, c: coins }); } catch (e) {}
    stopNet(); mp = null; $("leaveBtn").style.display = "none"; $("againBtn").textContent = "RUN AGAIN";
    $("over").classList.add("hidden"); $("start").classList.remove("hidden"); state = "menu"; demo = true; reset();
  });
  const jc = (location.search.match(/[?&]join=([A-Za-z]{4})/) || [])[1];
  if (jc) { $("start").classList.add("hidden"); coopEl.classList.remove("hidden"); show("join"); inp.value = jc.toUpperCase(); joinGame(jc); }
}
