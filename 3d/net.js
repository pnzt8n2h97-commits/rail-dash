/* Rail Dash co-op transport: a 4-letter room code, one peer-to-peer link (WebRTC through PeerJS' free pairing broker).
   `?netlocal` swaps in a BroadcastChannel link between two tabs of the same browser (used for testing without a network). */
(function () {
  const PEERJS = "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js";
  const LOCAL = /[?&]netlocal/.test(location.search);
  const ABC = "ABCDEFGHJKMNPQRSTUVWXYZ";
  const newCode = () => Array.from({ length: 4 }, () => ABC[(Math.random() * ABC.length) | 0]).join("");
  const loadPeer = () => new Promise((res, rej) => {
    if (window.Peer) return res();
    const s = document.createElement("script"); s.src = PEERJS; s.onload = res; s.onerror = () => rej(new Error("Couldn't load the pairing service")); document.head.appendChild(s);
  });

  // ---- local (same-browser) transport, for tests ----
  function localLink(code, role, cb) {
    const ch = new BroadcastChannel("raildash-" + code); let open = false, link;
    const other = role === "host" ? "guest" : "host";
    link = { send: m => { if (open) ch.postMessage({ to: other, m }); }, close: () => { try { ch.postMessage({ to: other, bye: 1 }); ch.close(); } catch (e) {} } };
    ch.onmessage = e => {
      const d = e.data; if (d.to !== role) return;
      if (d.hello) { open = true; ch.postMessage({ to: "guest", welcome: 1 }); cb.onOpen && cb.onOpen(link); }
      else if (d.welcome) { open = true; cb.onOpen && cb.onOpen(link); }
      else if (d.bye) { open = false; cb.onClose && cb.onClose(); }
      else if (d.m) cb.onMsg && cb.onMsg(d.m);
    };
    if (role === "host") setTimeout(() => cb.onCode && cb.onCode(code), 0);
    else { ch.postMessage({ to: "host", hello: 1 }); setTimeout(() => { if (!open) cb.onError && cb.onError(new Error("No room with that code")); }, 2500); }
    return link;
  }

  function wire(conn, cb, state) {
    const link = { send: m => { try { if (conn.open) conn.send(m); } catch (e) {} }, close: () => { try { conn.close(); } catch (e) {} } };
    conn.on("open", () => { state.open = true; cb.onOpen && cb.onOpen(link); });
    conn.on("data", d => cb.onMsg && cb.onMsg(d));
    conn.on("close", () => { if (!state.current || state.current()) cb.onClose && cb.onClose(); });
    conn.on("error", e => cb.onError && cb.onError(e));
    return link;
  }

  window.RDNet = {
    newCode,
    host(cb) {
      let peer, code, dead = false, tries = 0, conn = null;
      const stop = () => { dead = true; try { peer && peer.destroy(); } catch (e) {} };
      if (LOCAL) { code = newCode(); const l = localLink(code, "host", cb); return { stop: () => { l.close(); }, link: l }; }
      const go = () => {
        code = newCode();
        loadPeer().then(() => {
          if (dead) return;
          peer = new window.Peer("raildash-" + code);
          peer.on("open", () => cb.onCode && cb.onCode(code));
          peer.on("connection", c => { if (conn && conn.open) { c.close(); return; } conn = c; wire(c, cb, { current: () => conn === c }); });
          peer.on("error", e => { if (e && e.type === "unavailable-id" && ++tries < 5) { try { peer.destroy(); } catch (x) {} go(); } else cb.onError && cb.onError(e); });
        }).catch(e => cb.onError && cb.onError(e));
      };
      go();
      return { stop };
    },
    join(code, cb) {
      code = String(code || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
      if (LOCAL) { const l = localLink(code, "guest", cb); return { stop: () => l.close() }; }
      let peer, dead = false, timer;
      loadPeer().then(() => {
        if (dead) return;
        peer = new window.Peer();
        peer.on("open", () => {
          const c = peer.connect("raildash-" + code, { reliable: true, serialization: "json" });
          wire(c, cb, {});
          timer = setTimeout(() => { if (!c.open) { cb.onError && cb.onError(new Error("No room with that code")); } }, 12000);
        });
        peer.on("error", e => cb.onError && cb.onError(e));
      }).catch(e => cb.onError && cb.onError(e));
      return { stop: () => { dead = true; clearTimeout(timer); try { peer && peer.destroy(); } catch (e) {} } };
    }
  };
})();
