/* PDA-Contact: рация без интернета.
   Нативная часть (MeshPlugin.java) соединяет телефоны напрямую.
   Здесь: пересылка по цепочке (флуд с TTL), защита от повторов, хранение и досылка
   сообщений новым соседям (так сообщение «едет» вместе с людьми, даже если
   между отправителем и получателем нет сплошной цепочки). */
(function () {
  var NAT = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  var P = NAT && window.Capacitor.Plugins ? window.Capacitor.Plugins.Mesh : null;

  var RTTL = 25, TTL = 40, MAX_LEN = 200, KEEP = 300, AGE = 3 * 86400000, SEEN_MAX = 2000, SYNC_N = 60;
  var M = { supported: !!P, on: false, peers: 0, log: [], MAX_LEN: MAX_LEN, ui: null, onIncoming: null, err: "" };
  var seen = {}, seenList = [], rate = {}, hooked = false;

  function ls(k, v) {
    try {
      if (v === undefined) { var x = localStorage.getItem(k); return x ? JSON.parse(x) : null; }
      if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  function rid() {
    var s = "", c = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (var i = 0; i < 12; i++) s += c.charAt(Math.floor(Math.random() * c.length));
    return s;
  }
  function ui() { try { if (M.ui) M.ui(); } catch (e) {} }
  function mark(id) {
    if (seen[id]) return;
    seen[id] = 1; seenList.push(id);
    if (seenList.length > SEEN_MAX) { var d = seenList.splice(0, seenList.length - SEEN_MAX); d.forEach(function (x) { delete seen[x]; }); }
  }
  function save() { ls("zt_mesh_log", M.log); ls("zt_mesh_seen", seenList); }
  function pack(m, h) { return JSON.stringify({ i: m.i, u: m.u, n: m.n, t: m.t, ts: m.ts, h: h }); }

  function put(m) {
    M.log.push(m);
    M.log.sort(function (a, b) { return a.ts - b.ts; });
    var lim = Date.now() - AGE;
    M.log = M.log.filter(function (x) { return x.ts > lim; }).slice(-KEEP);
    save();
  }

  function sendRaw(data, target, except) {
    if (!P || !M.on) return;
    var o = { data: data };
    if (target) o.target = target;
    if (except) o.except = except;
    try { P.send(o); } catch (e) {}
  }

  function okRate(u) {
    var now = Date.now(), r = rate[u];
    if (!r || now - r.t > 60000) { rate[u] = { t: now, n: 1 }; return true; }
    r.n++;
    return r.n <= 30;
  }

  // Радио-передача: не хранится, пересылается дальше, а приём решает index.html (частота и радиус)
  function radioIn(m, ev) {
    if (typeof m.i !== "string" || m.i.length > 24 || typeof m.u !== "string" || m.u.length > 64 ||
        typeof m.ts !== "number" || typeof m.lat !== "number" || typeof m.lon !== "number" ||
        typeof m.r !== "number" || typeof m.f !== "number") return;
    if (m.a !== undefined && (typeof m.a !== "string" || m.a.length > 31000)) return;
    if (m.t !== undefined && typeof m.t !== "string") return;
    if (seen[m.i]) return;
    var now = Date.now();
    if (m.ts > now + 600000 || m.ts < now - 120000) return;
    if (!okRate(m.u)) return;
    mark(m.i);
    var c = { k: "r", i: m.i, u: m.u, n: String(m.n || "?").slice(0, 24), lat: m.lat, lon: m.lon, r: m.r, f: m.f, ts: m.ts, t: String(m.t || "").slice(0, 200), a: m.a || "" };
    var h = Math.max(0, Math.min(RTTL, m.h | 0));
    if (h > 1) { c.h = h - 1; sendRaw(JSON.stringify(c), null, ev.from); }
    if (M.onRadio) { try { M.onRadio(c); } catch (e) {} }
  }

  function incoming(ev) {
    var m;
    try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m && m.k === "r") return radioIn(m, ev);
    if (!m || typeof m.i !== "string" || m.i.length > 24 || typeof m.u !== "string" || m.u.length > 64 ||
        typeof m.t !== "string" || typeof m.ts !== "number") return;
    if (seen[m.i]) return;
    var now = Date.now();
    if (m.ts > now + 600000 || m.ts < now - AGE) return;
    if (!okRate(m.u)) return;
    mark(m.i);
    var msg = {
      i: m.i, u: m.u, n: String(m.n || "?").slice(0, 24),
      t: m.t.slice(0, MAX_LEN), ts: m.ts,
      h: Math.max(0, Math.min(TTL, m.h | 0))
    };
    if (!msg.t) return;
    put(msg);
    if (msg.h > 1) sendRaw(pack(msg, msg.h - 1), null, ev.from);
    if (M.onIncoming && msg.u !== M.uid) { try { M.onIncoming(msg); } catch (e) {} }
    ui();
  }

  // новый сосед: досылаем ему недавние сообщения (он сам отбросит те, что уже есть)
  function syncTo(id) {
    var list = M.log.filter(function (x) { return x.h > 1; }).slice(-SYNC_N);
    list.forEach(function (x, k) {
      setTimeout(function () { sendRaw(pack(x, x.h - 1), id, null); }, 120 * k);
    });
  }

  function hook() {
    if (hooked || !P) return;
    hooked = true;
    P.addListener("message", incoming);
    P.addListener("peer", function (e) {
      M.peers = e.count | 0;
      if (e.up) syncTo(e.id);
      ui();
    });
    P.addListener("error", function (e) { M.err = (e && e.message) || ""; ui(); });
  }

  M.init = function () {
    if (M.inited) return;
    M.inited = true;
    M.log = ls("zt_mesh_log") || [];
    seenList = ls("zt_mesh_seen") || [];
    seenList.forEach(function (x) { seen[x] = 1; });
    M.log.forEach(function (x) { mark(x.i); });
    hook();
  };

  M.start = function () {
    if (!P) return Promise.reject(new Error("unsupported"));
    M.init();
    return P.start().then(function (s) {
      M.on = true; M.peers = (s && s.peers) | 0; M.err = "";
      ls("zt_mesh_on", 1); ui();
    }).catch(function (e) {
      M.on = false; M.err = (e && e.message) || "Не удалось включить рацию"; ui();
      throw e;
    });
  };

  // keepPref=true: не менять настройку «рация включена» (например, при выходе из аккаунта)
  M.stop = function (keepPref) {
    if (!keepPref) ls("zt_mesh_on", null);
    if (!P) return;
    M.on = false; M.peers = 0;
    try { P.stop(); } catch (e) {}
    ui();
  };

  M.wanted = function () { return !!ls("zt_mesh_on"); };

  M.send = function (text, uid, name) {
    text = String(text || "").trim().slice(0, MAX_LEN);
    if (!text) return null;
    M.init();
    M.uid = uid;
    var m = { i: rid(), u: uid, n: String(name || "?").slice(0, 24), t: text, ts: Date.now(), h: TTL };
    mark(m.i);
    put(m);
    sendRaw(pack(m, TTL - 1), null, null);
    ui();
    return m;
  };

  // Передать радио-сообщение соседям. false, если рация выключена или запись слишком велика для канала.
  M.sendRadio = function (m) {
    if (!M.on) return false;
    var o = { k: "r", i: m.i, u: m.u, n: m.n, lat: m.lat, lon: m.lon, r: m.r, f: m.f, ts: m.ts, t: m.t || "", a: m.a || "", h: RTTL - 1 };
    var j = JSON.stringify(o);
    if (j.length > 31500) return false;
    mark(m.i);
    sendRaw(j, null, null);
    return true;
  };

  window.Mesh = M;
})();
