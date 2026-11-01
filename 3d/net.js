/* Rail Dash co-op transport: a 4-letter room code, one peer-to-peer link (WebRTC through PeerJS' free pairing broker).
   `?netlocal` swaps in a BroadcastChannel link between two tabs of the same browser (used for testing without a network). */
(function () {
  const PEERJS = "https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js";
  const LOCAL = /[?&]netlocal/.test(location.search);
  const ABC = "ABCDEFGHJKMNPQRSTUVWXYZ";
  const newCode = () => Array.from({ length: 4 }, () => ABC[(Math.random() * ABC.length) | 0]).join("");
  // several STUN servers plus a public relay (TURN) so two phones on different networks / mobile data can still reach each other
  const ICE = { iceServers: [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302", "stun:global.stun.twilio.com:3478", "stun:stun.cloudflare.com:3478"] },
    { urls: ["turn:openrelay.metered.ca:80", "turn:openrelay.metered.ca:443", "turns:openrelay.metered.ca:443?transport=tcp"], username: "openrelayproject", credential: "openrelayproject" }
  ] };
  const MQTTJS = "https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js";
  const BROKERS = ["wss://mqtt.eclipseprojects.io/mqtt", "wss://broker.emqx.io:8084/mqtt", "wss://broker.hivemq.com:8884/mqtt"];
  const loadMqtt = () => new Promise((res, rej) => {
    if (window.mqtt) return res();
    const sc = document.createElement("script"); sc.src = MQTTJS; sc.onload = res; sc.onerror = () => rej(new Error("Couldn't load the relay service")); document.head.appendChild(sc);
  });
  // ---- relay transport: when the phones can't reach each other directly (strict NAT / mobile data), messages go through a public MQTT broker ----
  function mqttLink(code, role, cb, onFail) {
    // connects to every relay at once (a phone's network may block some of them); the first one that completes the hello/welcome handshake carries the game
    let open = false, dead = false, act = -1, fails = 0;
    const cls = [], up = [];
    const tIn = "rd1/" + code + "/" + (role === "host" ? "g" : "h"), tOut = "rd1/" + code + "/" + (role === "host" ? "h" : "g");
    const pubOn = (i, o) => { try { const c = cls[i]; if (c && c.connected) c.publish(tOut, JSON.stringify(o)); } catch (e) {} };
    const pubAll = o => { for (let i = 0; i < cls.length; i++) pubOn(i, o); };
    const link = { send: m => { if (open && act >= 0) pubOn(act, { m }); }, close: () => { if (act >= 0) pubOn(act, { bye: 1 }); else pubAll({ bye: 1 }); dead = true; for (const c of cls) try { c && c.end(true); } catch (e) {} } };
    const connect = i => {
      const cl = cls[i] = window.mqtt.connect(BROKERS[i], { clientId: "rd" + Math.random().toString(36).slice(2, 10), connectTimeout: 8000, reconnectPeriod: 0, clean: true });
      cl.on("connect", () => {
        up[i] = true;
        cl.subscribe(tIn, { qos: 0 }, () => {
          if (role !== "guest") return;
          const hello = () => { if (open || dead) return; pubOn(i, { hello: 1 }); setTimeout(hello, 1000); };
          hello();
        });
      });
      cl.on("message", (t, buf) => {
        let d; try { d = JSON.parse(buf.toString()); } catch (e) { return; }
        if (d.hello && role === "host") {
          if (!open && !(cb.busy && cb.busy())) { cb.dropWeb && cb.dropWeb(); act = i; pubOn(i, { welcome: 1 }); open = true; cb.onOpen && cb.onOpen(link); }
          else if (open && i === act) pubOn(i, { welcome: 1 });
        }
        else if (d.welcome && role === "guest") { if (!open) { act = i; open = true; cb.onOpen && cb.onOpen(link); } }
        else if (i !== act) return;
        else if (d.bye) { if (open) { open = false; act = -1; cb.onClose && cb.onClose(); } }
        else if (d.m && open) cb.onMsg && cb.onMsg(d.m);
      });
      cl.on("error", () => {});
      cl.on("close", () => {
        if (dead) return;
        if (!up[i]) { if (++fails >= BROKERS.length && !open) onFail && onFail(new Error("Relay unavailable on this network")); }
        else if (open && i === act) { open = false; act = -1; cb.onClose && cb.onClose(); }
      });
    };
    loadMqtt().then(() => { for (let i = 0; i < BROKERS.length; i++) connect(i); }).catch(e => onFail && onFail(e));
    return link;
  }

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
    conn.on("data", d => { state.onData && state.onData(); if (d && d.k === "~") return; cb.onMsg && cb.onMsg(d); });
    conn.on("close", () => { if (!state.current || state.current()) cb.onClose && cb.onClose(); });
    conn.on("error", e => cb.onError && cb.onError(e));
    return link;
  }

  window.RDNet = {
    newCode,
    host(cb) {
      let peer, code, dead = false, tries = 0, conn = null, mq = null, webOpen = false, mqOpen = false, webData = false;
      const stop = () => { dead = true; clearTimeout(annT); try { peer && peer.destroy(); } catch (e) {} try { mq && mq.close(); } catch (e) {} };
      if (LOCAL) { code = newCode(); const l = localLink(code, "host", cb); return { stop: () => { l.close(); }, link: l }; }
      const webCb = { onOpen: l => { if (mqOpen) { try { l.close(); } catch (e) {} return; } webOpen = true; webData = false; cb.onOpen && cb.onOpen(l); }, onMsg: cb.onMsg, onClose: () => { webOpen = false; cb.onClose && cb.onClose(); }, onError: cb.onError };
      const mqCb = { busy: () => webOpen && webData, dropWeb: () => { if (webOpen) { webOpen = false; const c = conn; conn = null; try { c && c.close(); } catch (e) {} } }, onOpen: l => { mqOpen = true; cb.onOpen && cb.onOpen(l); }, onMsg: cb.onMsg, onClose: () => { mqOpen = false; cb.onClose && cb.onClose(); } };
      let announced = false, annT;
      const announce = () => { if (announced || dead) return; announced = true; clearTimeout(annT); cb.onCode && cb.onCode(code); if (!mq) mq = mqttLink(code, "host", mqCb, () => {}); };
      const go = () => {
        code = newCode(); announced = false; clearTimeout(annT);
        annT = setTimeout(announce, 4500);                      // pairing broker slow or blocked: the room still works through the relay
        loadPeer().then(() => {
          if (dead) return;
          peer = new window.Peer("raildash-" + code, { config: ICE });
          peer.on("disconnected", () => { if (!dead) try { peer.reconnect(); } catch (e) {} });
          peer.on("open", announce);
          peer.on("connection", c => { if (conn && conn.open) { c.close(); return; } conn = c; wire(c, webCb, { current: () => conn === c, onData: () => { if (conn === c) webData = true; } }); });
          peer.on("error", e => { if (e && e.type === "unavailable-id" && ++tries < 5 && !announced) { try { peer.destroy(); } catch (x) {} go(); } });
        }).catch(() => {});
      };
      go();
      return { stop };
    },
    join(code, cb) {
      code = String(code || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
      if (LOCAL) { const l = localLink(code, "guest", cb); return { stop: () => l.close() }; }
      let peer, dead = false, timer, relayTimer, opened = false, mq = null;
      const startMq = () => {
        if (mq || dead || opened) return;
        mq = mqttLink(code, "guest", { onOpen: l => { if (opened) return; opened = true; clearTimeout(timer); clearTimeout(relayTimer); try { peer && peer.destroy(); } catch (e) {} cb.onOpen && cb.onOpen(l); }, onMsg: cb.onMsg, onClose: cb.onClose }, e => { if (!opened) cb.onError && cb.onError(e); });
        relayTimer = setTimeout(() => { if (!opened && !dead) cb.onError && cb.onError(new Error("No room with that code, or the connection is blocked")); }, 12000);
      };
      timer = setTimeout(startMq, 6000);                       // direct link not up after a few seconds: also try the relay
      loadPeer().then(() => {
        if (dead) return;
        peer = new window.Peer(undefined, { config: ICE });
        peer.on("disconnected", () => { if (!dead) try { peer.reconnect(); } catch (e) {} });
        let attempt = 0;
        const dial = () => {
          attempt++;
          const c = peer.connect("raildash-" + code, { reliable: true, serialization: "json" });
          wire(c, { onOpen: l => { if (opened) { try { c.close(); } catch (e) {} return; } opened = true; l.send({ k: "~" }); clearTimeout(timer); clearTimeout(relayTimer); try { mq && mq.close(); } catch (e) {} cb.onOpen && cb.onOpen(l); }, onMsg: cb.onMsg, onClose: cb.onClose, onError: e => { if (opened) return; if (attempt < 2) setTimeout(() => { if (!dead && !opened) dial(); }, 500); else startMq(); } }, {});
        };
        peer.on("open", dial);
        peer.on("error", () => { if (!opened) startMq(); });
      }).catch(() => startMq());
      return { stop: () => { dead = true; clearTimeout(timer); clearTimeout(relayTimer); try { peer && peer.destroy(); } catch (e) {} try { mq && mq.close(); } catch (e) {} } };
    }
  };
})();
