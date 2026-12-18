/* S.T.A.L.K.music — общая музыкальная библиотека: загрузка песен, плеер, избранное, плейлисты, скачивание.
   Файлы лежат в Cloudflare R2 (воркер pda-push, путь /media/...), описания и плейлисты — в Firestore. */
(function () {
  "use strict";
  var W = window, D = document;
  var KEY_RE = /^[A-Za-z0-9]+\/[A-Za-z0-9_-]+\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/;
  var MAX_UP = 90 * 1024 * 1024;
  var M = { el: null, view: "lib", arg: null, stack: [], T: {}, list: [], fav: null, sort: "new", q: [], qi: -1, shuffle: false, rep: 0, played: {}, audio: null, lastList: [] };
  var G = function (i) { return D.getElementById(i); };
  var E = function (s) { return W.esc(s); };
  function db() { return W.db; }
  function me() { return W.user ? W.user.uid : ""; }
  function base() { return (W.PUSH_URL || "").replace(/\/$/, ""); }
  function mUrl(k) { return KEY_RE.test(k || "") ? base() + "/media/" + k : ""; }
  function imgOk(s) { return typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(s) ? s : ""; }
  function fd(s) { s = Math.max(0, Math.round(s || 0)); var m = Math.floor(s / 60), c = s % 60; return m + ":" + (c < 10 ? "0" : "") + c; }
  function fn(n) { n = n || 0; return n >= 1e6 ? (n / 1e6).toFixed(1) + " млн" : n >= 1e3 ? (n / 1e3).toFixed(1) + " тыс." : String(n); }

  function css() {
    if (G("musiccss")) return;
    var s = D.createElement("style"); s.id = "musiccss";
    s.textContent =
      "#music{position:absolute;inset:0;z-index:2860;background:#0e1013;color:var(--text);display:flex;flex-direction:column}#music[hidden]{display:none}" +
      ".mu-top{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #2a2d33;background:#14151a}.mu-top button{padding:5px 9px}.mu-top input{flex:1;min-width:0}" +
      ".mu-logo{font:700 15px var(--mono);white-space:nowrap}.mu-logo span{display:inline-block;background:#3fae5a;color:#08140b;border-radius:4px;padding:0 5px;margin-right:5px;font-size:12px;line-height:17px}.mu-logo em{font-style:normal;color:#3fae5a}" +
      "#mub{flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:10px}" +
      ".mu-nav{display:flex;border-top:1px solid #2a2d33;background:#14151a}.mu-nav button{flex:1;padding:10px 2px;font-size:12px;background:none;border:0;color:var(--dim)}.mu-nav button.on{color:#fff;box-shadow:inset 0 3px 0 #3fae5a}" +
      "#music.pg .mu-nav,#music.pg .mu-top{display:none}" +
      ".mu-mini{display:none;align-items:center;gap:10px;padding:6px 10px;background:#1a1d22;border-top:1px solid #2f3439;cursor:pointer}.mu-mini.on{display:flex}.mu-mini .mu-t{flex:1;min-width:0}.mu-mini button{padding:6px 11px}" +
      ".mu-pb{height:3px;background:#2a2d33}.mu-pb i{display:block;height:100%;width:0;background:#3fae5a}" +
      ".mu-r{display:flex;align-items:center;gap:10px;padding:7px 4px;border-bottom:1px solid #1f2227;cursor:pointer}.mu-r.cur{background:#14231a}.mu-t{min-width:0}.mu-n{font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mu-s{font-size:12px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
      ".mu-cv{flex:none;width:46px;height:46px;border-radius:6px;background:#1f2a22 center/cover no-repeat;color:#3fae5a;display:flex;align-items:center;justify-content:center;font:700 20px var(--mono)}.mu-cv.big{width:min(70vw,300px);height:min(70vw,300px);font-size:80px;margin:10px auto;border-radius:12px}" +
      ".mu-mn{flex:none;background:none;border:0;color:var(--dim);font-size:20px;padding:4px 8px}" +
      ".mu-h{display:flex;align-items:center;gap:8px;margin-bottom:8px}.mu-h h2{margin:0;font-size:17px;flex:1}" +
      ".mu-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}.mu-row .btn{padding:6px 12px}.mu-row .on{background:#3fae5a;color:#08140b;border-color:#3fae5a}.mu-sp{flex:1}" +
      ".mu-card{border:1px solid #2a2d33;background:#16181c;border-radius:8px;padding:10px;margin-bottom:10px}.mu-empty{color:var(--dim);text-align:center;padding:30px 10px;font-size:14px}" +
      ".mu-m{position:absolute;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;z-index:5}.mu-m>div{width:100%;max-height:80%;overflow-y:auto;background:var(--panel);border-top:2px solid #3fae5a;padding:12px;display:flex;flex-direction:column;gap:8px}.mu-m .btn{padding:11px;text-align:left}" +
      ".mu-full{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px}.mu-seek{width:100%}.mu-ctl{display:flex;align-items:center;justify-content:center;gap:14px;margin:8px 0}.mu-ctl button{background:none;border:1px solid #2f3439;color:var(--text);font-size:20px;width:46px;height:46px;border-radius:50%;padding:0}.mu-ctl button.big{width:62px;height:62px;font-size:26px;background:#3fae5a;color:#08140b;border-color:#3fae5a}.mu-ctl button.on{border-color:#3fae5a;color:#3fae5a}" +
      ".mu-bar{height:8px;background:#2a2d33;border-radius:4px;overflow:hidden;margin:8px 0}.mu-bar i{display:block;height:100%;width:0;background:#3fae5a}";
    D.head.appendChild(s);
  }

  /* ---------- плеер ---------- */
  function au() {
    if (M.audio) return M.audio;
    var a = new Audio(); a.preload = "auto"; M.audio = a;
    a.onended = function () { next(true); };
    a.onerror = function () { if (a.src) W.toast("Не удалось воспроизвести трек"); paintMini(); };
    a.onplay = a.onpause = function () { paintMini(); paintFull(); bgSync(); };
    a.ontimeupdate = function () { seekPaint(); };
    if (navigator.mediaSession) {
      var ms = navigator.mediaSession;
      try {
        ms.setActionHandler("play", function () { a.play(); }); ms.setActionHandler("pause", function () { a.pause(); });
        ms.setActionHandler("nexttrack", function () { next(); }); ms.setActionHandler("previoustrack", function () { prev(); });
        ms.setActionHandler("seekto", function (d) { if (d.seekTime != null) a.currentTime = d.seekTime; });
      } catch (e) { }
    }
    return a;
  }
  /* фоновая служба Android: уведомление-плеер, держит звук живым при выключенном экране */
  var bgOn = false;
  function bgp() { var P = W.Capacitor && W.Capacitor.Plugins; return P && P.MusicBg; }
  function bgSync() {
    var b = bgp(), t = cur(); if (!b || !t || !M.audio || !M.audio.src) return;
    if (!bgOn) {
      bgOn = true;
      try {
        b.addListener("cmd", function (e) {
          var a = au(), c = e && e.cmd;
          if (c === "play") a.play().catch(function () { });
          else if (c === "pause") a.pause();
          else if (c === "next") next();
          else if (c === "prev") prev();
          else if (c === "stop") { a.pause(); M.q = []; M.qi = -1; paintMini(); b.stop().catch(function () { }); }
        });
      } catch (e) { }
    }
    b.update({ title: t.title, artist: t.artist || t.un, playing: !M.audio.paused }).catch(function () { });
  }
  function cur() { return M.qi >= 0 ? M.T[M.q[M.qi]] : null; }
  function playList(ids, i) { M.q = ids.slice(); M.qi = i; load(); }
  function load() {
    var t = cur(); if (!t) return;
    var a = au(); a.src = mUrl(t.key); a.play().catch(function () { });
    if (!M.played[t.id]) { M.played[t.id] = 1; db().collection("mtracks").doc(t.id).update({ plays: W.FV.increment(1) }).then(function () { t.plays = (t.plays || 0) + 1; }).catch(function () { }); }
    if (navigator.mediaSession && W.MediaMetadata) { try { navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist || t.un, artwork: imgOk(t.cv) ? [{ src: t.cv }] : [] }); } catch (e) { } }
    var b = G("bMusic"); if (b) b.textContent = "♪ " + t.title.slice(0, 18);
    paintMini(); paintFull(); markCur(); bgSync();
  }
  function next(auto) {
    if (!M.q.length) return;
    if (auto && M.rep === 2) { au().currentTime = 0; au().play(); return; }
    if (M.shuffle && M.q.length > 1) { var j; do { j = Math.floor(Math.random() * M.q.length); } while (j === M.qi); M.qi = j; }
    else if (M.qi + 1 < M.q.length) M.qi++;
    else if (M.rep === 1 || !auto) M.qi = 0;
    else { au().pause(); au().currentTime = 0; paintMini(); return; }
    load();
  }
  function prev() {
    if (!M.q.length) return;
    if (au().currentTime > 3) { au().currentTime = 0; return; }
    M.qi = M.qi > 0 ? M.qi - 1 : M.q.length - 1; load();
  }
  function toggle() { var a = au(); if (!a.src) return; a.paused ? a.play().catch(function () { }) : a.pause(); }
  function paintMini() {
    var m = G("mumini"); if (!m) return; var t = cur();
    m.classList.toggle("on", !!t); if (!t) return;
    m.querySelector(".mu-n").textContent = t.title; m.querySelector(".mu-s").textContent = t.artist || t.un;
    G("mupp").textContent = au().paused ? "▶" : "❚❚";
    var cv = m.querySelector(".mu-cv"); cv.style.backgroundImage = imgOk(t.cv) ? "url(" + imgOk(t.cv) + ")" : ""; cv.textContent = imgOk(t.cv) ? "" : "♪";
  }
  function seekPaint() {
    var a = M.audio, d = a && a.duration > 0 ? a.currentTime / a.duration : 0, p = G("mupg"); if (p) p.style.width = (d * 100) + "%";
    var s = G("musk"); if (s && !s._drag) { s.value = String(Math.round(d * 1000)); G("mutc").textContent = fd(a.currentTime); G("mutd").textContent = fd(a.duration || 0); }
  }
  function markCur() {
    var t = cur(); Array.prototype.forEach.call(D.querySelectorAll("#mub .mu-r"), function (r) { r.classList.toggle("cur", !!t && r.getAttribute("data-t") === t.id); });
  }
  function fullPlayer() {
    if (!cur()) return;
    var m = modal('<div class="mu-full" id="mufull"></div>', function () { });
    m.id = "mufm"; paintFull();
  }
  function paintFull() {
    var el = G("mufull"), t = cur(); if (!el) return; if (!t) { var x = G("mufm"); if (x) x.remove(); return; }
    var fav = M.fav && M.fav[t.id];
    el.innerHTML = '<div class="mu-cv big" style="' + (imgOk(t.cv) ? 'background-image:url(' + imgOk(t.cv) + ')' : '') + '">' + (imgOk(t.cv) ? "" : "♪") + '</div><div class="mu-n" style="font-size:18px;max-width:100%">' + E(t.title) + '</div><div class="mu-s">' + E(t.artist || t.un) + ' · загрузил ' + E(t.un) + '</div>' +
      '<input class="mu-seek" id="musk" type="range" min="0" max="1000" value="0"><div class="mu-s" style="display:flex;justify-content:space-between;width:100%"><span id="mutc">0:00</span><span id="mutd">' + fd(t.dur) + '</span></div>' +
      '<div class="mu-ctl"><button id="mush" class="' + (M.shuffle ? "on" : "") + '" type="button">⇄</button><button id="mupv" type="button">⏮</button><button id="mupl" class="big" type="button">' + (au().paused ? "▶" : "❚❚") + '</button><button id="munx" type="button">⏭</button><button id="mure" class="' + (M.rep ? "on" : "") + '" type="button">' + (M.rep === 2 ? "🔂" : "🔁") + '</button></div>' +
      '<div class="mu-row"><button class="btn' + (fav ? " on" : "") + '" id="mufv" type="button">' + (fav ? "♥ В избранном" : "♡ В избранное") + '</button><button class="btn" id="mudl" type="button">⬇ Скачать</button><button class="btn" id="mupa" type="button">＋ В плейлист</button></div>';
    var sk = G("musk"), a = au();
    sk.oninput = function () { sk._drag = true; G("mutc").textContent = fd(a.duration * sk.value / 1000); };
    sk.onchange = function () { if (a.duration > 0) a.currentTime = a.duration * sk.value / 1000; sk._drag = false; };
    G("mupl").onclick = toggle; G("mupv").onclick = prev; G("munx").onclick = function () { next(); };
    G("mush").onclick = function () { M.shuffle = !M.shuffle; paintFull(); };
    G("mure").onclick = function () { M.rep = (M.rep + 1) % 3; paintFull(); };
    G("mufv").onclick = function () { toggleFav(t.id, paintFull); };
    G("mudl").onclick = function () { download(t); };
    G("mupa").onclick = function () { addToPl(t.id); };
    seekPaint();
  }

  /* ---------- каркас ---------- */
  function build() {
    if (M.el) return; css();
    var el = D.createElement("div"); el.id = "music"; el.hidden = true;
    el.innerHTML = '<div class="mu-top"><button class="btn" id="mux" type="button">✕</button><span class="mu-logo"><span>♪</span>S.T.A.L.K.<em>music</em></span><input id="muq" type="search" placeholder="Поиск песни" maxlength="60"></div><div id="mub"></div>' +
      '<div class="mu-mini" id="mumini"><div class="mu-cv"></div><div class="mu-t"><div class="mu-n"></div><div class="mu-s"></div></div><button class="btn" id="mupv2" type="button">⏮</button><button class="btn pri" id="mupp" type="button">▶</button><button class="btn" id="munx2" type="button">⏭</button></div><div class="mu-pb"><i id="mupg"></i></div>' +
      '<div class="mu-nav"><button type="button" data-t="lib" class="on">Библиотека</button><button type="button" data-t="pls">Плейлисты</button><button type="button" data-t="fav">Избранное</button><button type="button" data-t="up">+ Загрузить</button></div>';
    (G("app") || D.body).appendChild(el); M.el = el;
    G("mux").onclick = function () { el.hidden = true; };
    G("muq").oninput = function () { if (M.view === "lib") drawLib(); };
    G("mumini").onclick = function (e) { if (e.target.closest("button")) return; fullPlayer(); };
    G("mupp").onclick = toggle; G("mupv2").onclick = prev; G("munx2").onclick = function () { next(); };
    Array.prototype.forEach.call(el.querySelectorAll(".mu-nav button"), function (b) { b.onclick = function () { M.stack = []; show(b.getAttribute("data-t")); }; });
  }
  function show(v, arg, push) {
    if (push) M.stack.push({ v: M.view, a: M.arg });
    M.view = v; M.arg = arg;
    var full = v === "pl" || v === "upf";
    M.el.classList.toggle("pg", full);
    Array.prototype.forEach.call(M.el.querySelectorAll(".mu-nav button"), function (b) { b.classList.toggle("on", b.getAttribute("data-t") === v); });
    var b = G("mub"); b.scrollTop = 0; b.innerHTML = '<div class="mu-empty">Загрузка…</div>';
    ({ lib: lib, pls: pls, fav: favs, up: upForm, upf: upForm, pl: plPage })[v](arg);
  }
  function back() { var s = M.stack.pop(); if (s) show(s.v, s.a); else show("lib"); }
  function open() {
    build(); M.el.hidden = false;
    loadFav().then(function () { show(M.view === "pl" || M.view === "upf" ? "lib" : M.view, M.arg); });
  }
  function modal(html, bind) {
    var m = D.createElement("div"); m.className = "mu-m"; m.innerHTML = "<div>" + html + "</div>"; M.el.appendChild(m);
    m.onclick = function (e) { if (e.target === m) m.remove(); };
    if (bind) bind(m); return m;
  }
  function fail(t) { var b = G("mub"); if (b) b.innerHTML = '<div class="mu-empty">' + E(t || "Не удалось загрузить (нет связи?)") + '</div>'; }
  function hdr(t, extra) { return '<div class="mu-h"><button class="btn" id="muback" type="button">←</button><h2>' + E(t) + '</h2>' + (extra || "") + '</div>'; }

  /* ---------- данные ---------- */
  function loadFav() {
    return db().collection("users").doc(me()).collection("mfav").get().then(function (s) { M.fav = {}; s.forEach(function (d) { M.fav[d.id] = 1; }); }).catch(function () { M.fav = M.fav || {}; });
  }
  function toggleFav(id, cb) {
    var ref = db().collection("users").doc(me()).collection("mfav").doc(id), on = !!M.fav[id];
    if (on) delete M.fav[id]; else M.fav[id] = 1;
    (on ? ref.delete() : ref.set({ ts: Date.now() })).catch(function () { if (on) M.fav[id] = 1; else delete M.fav[id]; W.toast("Не удалось (нужна связь)"); }).then(function () { if (cb) cb(); });
  }
  function reg(rows) { rows.forEach(function (t) { M.T[t.id] = t; }); return rows; }
  function qd(s) { return reg(s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); })); }
  function fetchTracks(ids) {
    var miss = ids.filter(function (i) { return !M.T[i]; }), chunks = [];
    for (var k = 0; k < miss.length; k += 10) chunks.push(miss.slice(k, k + 10));
    return Promise.all(chunks.map(function (c) {
      return db().collection("mtracks").where(W.firebase.firestore.FieldPath.documentId(), "in", c).get().then(qd).catch(function () { return []; });
    })).then(function () { return ids.map(function (i) { return M.T[i]; }).filter(Boolean); });
  }
  function row(t, extra) {
    var cv = imgOk(t.cv);
    return '<div class="mu-r' + (cur() && cur().id === t.id ? " cur" : "") + '" data-t="' + E(t.id) + '"><div class="mu-cv" style="' + (cv ? "background-image:url(" + cv + ")" : "") + '">' + (cv ? "" : "♪") + '</div><div class="mu-t" style="flex:1"><div class="mu-n">' + E(t.title) + '</div><div class="mu-s">' + E(t.artist || t.un) + ' · ' + fd(t.dur) + ' · ▶ ' + fn(t.plays) + (M.fav && M.fav[t.id] ? ' · ♥' : '') + '</div></div><button class="mu-mn" data-mn="' + E(t.id) + '" type="button">⋮</button></div>';
  }
  function bindRows(root, list, ctx) {
    var ids = list.map(function (t) { return t.id; });
    Array.prototype.forEach.call(root.querySelectorAll(".mu-r"), function (r) {
      r.onclick = function (e) { if (e.target.closest("[data-mn]")) return; var i = ids.indexOf(r.getAttribute("data-t")); if (i >= 0) { playList(ids, i); } };
    });
    Array.prototype.forEach.call(root.querySelectorAll("[data-mn]"), function (b) { b.onclick = function () { trackMenu(M.T[b.getAttribute("data-mn")], ctx); }; });
  }
  function trackMenu(t, ctx) {
    if (!t) return;
    var own = t.uid === me() || W.isAdmin;
    modal('<div class="mu-n" style="font-size:16px">' + E(t.title) + '</div><div class="mu-s">' + E(t.artist || t.un) + '</div>' +
      '<button class="btn" data-a="next" type="button">Играть следующей</button><button class="btn" data-a="fav" type="button">' + (M.fav && M.fav[t.id] ? "♥ Убрать из избранного" : "♡ В избранное") + '</button><button class="btn" data-a="pl" type="button">＋ В плейлист</button><button class="btn" data-a="dl" type="button">⬇ Скачать на устройство</button>' +
      (ctx && ctx.pl && ctx.pl.owner === me() ? '<button class="btn" data-a="rm" type="button">Убрать из этого плейлиста</button>' : '') +
      (t.uid === me() ? '<button class="btn" data-a="ed" type="button">Изменить название</button>' : '') + (own ? '<button class="btn dng" data-a="del" type="button">Удалить трек</button>' : ''), function (m) {
        Array.prototype.forEach.call(m.querySelectorAll("[data-a]"), function (b) {
          b.onclick = function () {
            var a = b.getAttribute("data-a"); m.remove();
            if (a === "next") { if (M.qi < 0) playList([t.id], 0); else { M.q.splice(M.qi + 1, 0, t.id); W.toast("Добавлено в очередь"); } }
            else if (a === "fav") toggleFav(t.id, function () { show(M.view, M.arg); });
            else if (a === "pl") addToPl(t.id);
            else if (a === "dl") download(t);
            else if (a === "rm") { ctx.pl.ids = ctx.pl.ids.filter(function (x) { return x !== t.id; }); db().collection("mplaylists").doc(ctx.pl.id).update({ ids: ctx.pl.ids }).then(function () { show("pl", ctx.pl.id); }).catch(function () { W.toast("Не удалось"); }); }
            else if (a === "ed") editTrack(t);
            else if (a === "del") delTrack(t);
          };
        });
      });
  }
  function editTrack(t) {
    modal('<h3 style="margin:0">Изменить трек</h3><input id="etn" maxlength="100" value="' + E(t.title) + '"><input id="eta" maxlength="60" value="' + E(t.artist || "") + '" placeholder="Исполнитель"><button class="btn pri" id="ets" type="button">Сохранить</button>', function (m) {
      G("ets").onclick = function () {
        var n = G("etn").value.trim(); if (!n) return;
        db().collection("mtracks").doc(t.id).update({ title: n, artist: G("eta").value.trim() }).then(function () { t.title = n; t.artist = G("eta").value.trim(); m.remove(); show(M.view, M.arg); }).catch(function () { W.toast("Не удалось сохранить"); });
      };
    });
  }
  function delTrack(t) {
    modal('<h3 style="margin:0">Удалить «' + E(t.title) + '»?</h3><div class="dim">Трек пропадёт из библиотеки у всех.</div><button class="btn dng" id="edy" type="button">Удалить</button>', function (m) {
      G("edy").onclick = function () {
        W.user.getIdToken().then(function (k) { return fetch(mUrl(t.key), { method: "DELETE", headers: { Authorization: "Bearer " + k } }).catch(function () { }); })
          .then(function () { return db().collection("mtracks").doc(t.id).delete(); })
          .then(function () { delete M.T[t.id]; if (cur() && cur().id === t.id) { au().pause(); M.q = []; M.qi = -1; paintMini(); } m.remove(); W.toast("Удалено"); show(M.view, M.arg); })
          .catch(function () { W.toast("Не удалось удалить"); });
      };
    });
  }

  /* ---------- скачивание ---------- */
  function download(t) {
    W.toast("Скачиваем…");
    fetch(mUrl(t.key)).then(function (r) { if (!r.ok) throw new Error("http"); return r.blob(); }).then(function (blob) {
      var ext = (t.key.match(/\.([a-z0-9]+)$/) || [0, "mp3"])[1], name = ((t.artist ? t.artist + " - " : "") + t.title).replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) + "." + ext;
      var P = W.Capacitor && W.Capacitor.Plugins, FS = P && P.Filesystem, SH = P && P.Share;
      db().collection("mtracks").doc(t.id).update({ dl: W.FV.increment(1) }).catch(function () { });
      if (FS && SH && W.Capacitor.isNativePlatform && W.Capacitor.isNativePlatform()) {
        return new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(String(fr.result).split(",")[1]); }; fr.onerror = rej; fr.readAsDataURL(blob); })
          .then(function (b64) { return FS.writeFile({ path: name, data: b64, directory: "CACHE" }); })
          .then(function (r) { return SH.share({ title: name, url: r.uri, dialogTitle: "Сохранить песню" }); });
      }
      var a = D.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; D.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    }).catch(function () { W.toast("Не удалось скачать песню"); });
  }

  /* ---------- библиотека ---------- */
  function lib() {
    db().collection("mtracks").orderBy("ts", "desc").limit(150).get().then(function (s) { M.list = qd(s); drawLib(); }).catch(function () { fail(); });
  }
  function drawLib() {
    var b = G("mub"); if (!b || M.view !== "lib") return;
    var q = (G("muq").value || "").trim().toLowerCase();
    var l = M.list.filter(function (t) { return !q || (t.title + " " + (t.artist || "") + " " + t.un).toLowerCase().indexOf(q) >= 0; });
    if (M.sort === "top") l = l.slice().sort(function (a, c) { return (c.plays || 0) - (a.plays || 0); });
    b.innerHTML = '<div class="mu-row" style="margin-top:0"><button class="btn' + (M.sort === "new" ? " on" : "") + '" data-s="new" type="button">Новые</button><button class="btn' + (M.sort === "top" ? " on" : "") + '" data-s="top" type="button">Популярные</button><span class="mu-sp"></span>' + (l.length ? '<button class="btn pri" id="muall" type="button">▶ Всё</button><button class="btn" id="mush2" type="button">⇄</button>' : '') + '</div>' +
      (l.length ? l.map(function (t) { return row(t); }).join("") : '<div class="mu-empty">' + (q ? "Ничего не найдено" : "Библиотека пуста. Загрузите первую песню во вкладке «+ Загрузить».") + '</div>');
    Array.prototype.forEach.call(b.querySelectorAll("[data-s]"), function (x) { x.onclick = function () { M.sort = x.getAttribute("data-s"); drawLib(); }; });
    if (G("muall")) G("muall").onclick = function () { M.shuffle = false; playList(l.map(function (t) { return t.id; }), 0); };
    if (G("mush2")) G("mush2").onclick = function () { M.shuffle = true; playList(l.map(function (t) { return t.id; }), Math.floor(Math.random() * l.length)); };
    bindRows(b, l);
  }
  function favs() {
    var ids = Object.keys(M.fav || {});
    fetchTracks(ids).then(function (l) {
      var b = G("mub"); if (!b || M.view !== "fav") return;
      b.innerHTML = l.length ? '<div class="mu-row" style="margin-top:0"><button class="btn pri" id="muall" type="button">▶ Играть всё</button></div>' + l.map(function (t) { return row(t); }).join("") : '<div class="mu-empty">Тут будут песни, отмеченные ♡</div>';
      if (G("muall")) G("muall").onclick = function () { playList(l.map(function (t) { return t.id; }), 0); };
      bindRows(b, l);
    });
  }

  /* ---------- плейлисты ---------- */
  function pls() {
    Promise.all([
      db().collection("mplaylists").where("owner", "==", me()).limit(60).get().then(function (s) { return s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }); }).catch(function () { return []; }),
      db().collection("mplaylists").where("pub", "==", true).limit(40).get().then(function (s) { return s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }); }).catch(function () { return []; })
    ]).then(function (r) {
      var b = G("mub"); if (!b || M.view !== "pls") return;
      var mine = r[0].sort(function (a, c) { return c.ts - a.ts; }), pub = r[1].filter(function (p) { return p.owner !== me(); }).sort(function (a, c) { return c.ts - a.ts; });
      function card(p) { return '<div class="mu-r" data-p="' + E(p.id) + '"><div class="mu-cv">☰</div><div class="mu-t" style="flex:1"><div class="mu-n">' + E(p.name) + '</div><div class="mu-s">' + p.ids.length + ' треков · ' + (p.owner === me() ? (p.pub ? "публичный" : "личный") : "от " + E(p.on)) + '</div></div></div>'; }
      b.innerHTML = '<div class="mu-row" style="margin-top:0"><button class="btn pri" id="mupn" type="button">＋ Новый плейлист</button></div><div class="sec">Мои плейлисты</div>' + (mine.map(card).join("") || '<div class="mu-s">Пока нет</div>') + '<div class="sec">Плейлисты других</div>' + (pub.map(card).join("") || '<div class="mu-s">Публичных пока нет</div>');
      G("mupn").onclick = function () { newPl(function (id) { show("pl", id, true); }); };
      Array.prototype.forEach.call(b.querySelectorAll("[data-p]"), function (x) { x.onclick = function () { show("pl", x.getAttribute("data-p"), true); }; });
    }).catch(function () { fail(); });
  }
  function newPl(cb, firstId) {
    modal('<h3 style="margin:0">Новый плейлист</h3><input id="npn" maxlength="60" placeholder="Название"><button class="btn pri" id="nps" type="button">Создать</button>', function (m) {
      G("nps").onclick = function () {
        var n = G("npn").value.trim(); if (!n) return;
        var ref = db().collection("mplaylists").doc();
        ref.set({ owner: me(), on: String(W.prof.callsign || "Сталкер").slice(0, 24), name: n, ids: firstId ? [firstId] : [], pub: false, ts: Date.now() }).then(function () { m.remove(); if (cb) cb(ref.id); }).catch(function () { W.toast("Не удалось создать"); });
      };
    });
  }
  function addToPl(tid) {
    db().collection("mplaylists").where("owner", "==", me()).limit(60).get().then(function (s) {
      var l = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      modal('<h3 style="margin:0">В плейлист</h3>' + l.map(function (p) { return '<button class="btn" data-pp="' + E(p.id) + '" type="button">' + E(p.name) + ' (' + p.ids.length + ')</button>'; }).join("") + '<button class="btn pri" id="apn" type="button">＋ Новый плейлист</button>', function (m) {
        Array.prototype.forEach.call(m.querySelectorAll("[data-pp]"), function (b) {
          b.onclick = function () {
            var p = l.filter(function (x) { return x.id === b.getAttribute("data-pp"); })[0];
            if (p.ids.indexOf(tid) >= 0) { W.toast("Уже в плейлисте"); m.remove(); return; }
            if (p.ids.length >= 300) { W.toast("В плейлисте максимум 300 треков"); return; }
            db().collection("mplaylists").doc(p.id).update({ ids: W.FV.arrayUnion(tid) }).then(function () { m.remove(); W.toast("Добавлено: " + p.name); }).catch(function () { W.toast("Не удалось добавить"); });
          };
        });
        G("apn").onclick = function () { m.remove(); newPl(function () { W.toast("Трек добавлен в новый плейлист"); }, tid); };
      });
    }).catch(function () { W.toast("Не удалось загрузить плейлисты"); });
  }
  function plPage(id) {
    db().collection("mplaylists").doc(id).get().then(function (d) {
      if (!d.exists) return fail("Плейлист не найден");
      var p = Object.assign({ id: id }, d.data()), own = p.owner === me();
      return fetchTracks(p.ids).then(function (l) {
        var b = G("mub"); if (!b || M.view !== "pl") return;
        b.innerHTML = hdr(p.name) + '<div class="mu-s">' + (own ? (p.pub ? "публичный плейлист" : "личный плейлист") : "от " + E(p.on)) + ' · ' + l.length + ' треков</div>' +
          '<div class="mu-row"><button class="btn pri" id="ppl" type="button">▶ Играть</button><button class="btn" id="psh" type="button">⇄ Вперемешку</button>' + (own ? '<button class="btn" id="ppb" type="button">' + (p.pub ? "Сделать личным" : "Опубликовать") + '</button><button class="btn" id="pre" type="button">Переименовать</button><button class="btn dng" id="pdl" type="button">Удалить</button>' : '<button class="btn" id="psv" type="button">Сохранить себе</button>') + '</div>' +
          (l.length ? l.map(function (t) { return row(t); }).join("") : '<div class="mu-empty">Пусто. Добавляйте песни через ⋮ → «В плейлист».</div>');
        var back2 = G("muback"); back2.onclick = back;
        G("ppl").onclick = function () { if (l.length) { M.shuffle = false; playList(l.map(function (t) { return t.id; }), 0); } };
        G("psh").onclick = function () { if (l.length) { M.shuffle = true; playList(l.map(function (t) { return t.id; }), Math.floor(Math.random() * l.length)); } };
        if (own) {
          G("ppb").onclick = function () { db().collection("mplaylists").doc(id).update({ pub: !p.pub }).then(function () { show("pl", id); }).catch(function () { W.toast("Не удалось"); }); };
          G("pre").onclick = function () { modal('<h3 style="margin:0">Название</h3><input id="rnn" maxlength="60" value="' + E(p.name) + '"><button class="btn pri" id="rns" type="button">Сохранить</button>', function (m) { G("rns").onclick = function () { var n = G("rnn").value.trim(); if (!n) return; db().collection("mplaylists").doc(id).update({ name: n }).then(function () { m.remove(); show("pl", id); }).catch(function () { W.toast("Не удалось"); }); }; }); };
          G("pdl").onclick = function () { modal('<h3 style="margin:0">Удалить плейлист?</h3><button class="btn dng" id="pdy" type="button">Удалить</button>', function (m) { G("pdy").onclick = function () { db().collection("mplaylists").doc(id).delete().then(function () { m.remove(); M.stack = []; show("pls"); }).catch(function () { W.toast("Не удалось"); }); }; }); };
        } else G("psv").onclick = function () {
          db().collection("mplaylists").add({ owner: me(), on: String(W.prof.callsign || "Сталкер").slice(0, 24), name: p.name, ids: p.ids.slice(0, 300), pub: false, ts: Date.now() }).then(function () { W.toast("Плейлист сохранён у вас"); }).catch(function () { W.toast("Не удалось"); });
        };
        bindRows(b, l, { pl: p });
      });
    }).catch(function () { fail(); });
  }

  /* ---------- загрузка песни ---------- */
  function extOf(f) {
    var t = (f.type || "").toLowerCase(), n = (f.name || "").toLowerCase(), m = n.match(/\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/);
    if (m) return m[1];
    if (/mpeg|mp3/.test(t)) return "mp3"; if (/mp4|m4a/.test(t)) return "m4a"; if (/aac/.test(t)) return "aac"; if (/ogg/.test(t)) return "ogg"; if (/wav/.test(t)) return "wav"; if (/flac/.test(t)) return "flac";
    return "";
  }
  function upForm() {
    if (!base()) { G("mub").innerHTML = '<div class="mu-empty">Не настроен адрес воркера (PUSH_URL).</div>'; return; }
    var file = null, dur = 0, cv = "";
    G("mub").innerHTML = '<h2 style="margin:0 0 10px;font-size:17px">Загрузить песню</h2><button class="btn" id="uf" type="button" style="width:100%">Выбрать файл (mp3, m4a, ogg, wav, flac)</button><div id="ui" class="mu-s" style="margin:6px 0"></div>' +
      '<label>Название<input id="ut" maxlength="100"></label><label>Исполнитель<input id="ua" maxlength="60" value="' + E(W.prof.callsign || "") + '"></label>' +
      '<div class="mu-row"><button class="btn" id="uc" type="button">Обложка (по желанию)</button><span class="mu-s" id="ucs"></span></div>' +
      '<label style="flex-direction:row;align-items:flex-start;gap:8px;color:var(--text)"><input type="checkbox" id="ur" style="width:auto;margin-top:3px"> Это моя музыка, или у меня есть право выкладывать её для всех. Другие пользователи смогут слушать и скачивать трек.</label>' +
      '<div class="mu-bar" id="ubar" hidden><i id="ub"></i></div><div class="mu-s" id="us"></div><button class="btn pri" id="ug" type="button" style="width:100%;margin-top:8px" disabled>Опубликовать</button>';
    var inp = D.createElement("input"); inp.type = "file"; inp.accept = "audio/*"; inp.style.display = "none"; G("mub").appendChild(inp);
    G("uf").onclick = function () { inp.click(); };
    inp.onchange = function () {
      var f = inp.files && inp.files[0]; if (!f) return;
      if (!extOf(f)) { W.toast("Нужен аудиофайл (mp3, m4a, ogg, wav, flac)"); return; }
      if (f.size > MAX_UP) { W.toast("Файл больше 90 МБ"); return; }
      file = f; G("ui").textContent = f.name + " · " + (f.size / 1048576).toFixed(1) + " МБ";
      var a = new Audio(), u = URL.createObjectURL(f);
      a.preload = "metadata"; a.onloadedmetadata = function () { dur = a.duration || 0; URL.revokeObjectURL(u); if (G("ui")) G("ui").textContent += " · " + fd(dur); G("ug").disabled = false; };
      a.onerror = function () { URL.revokeObjectURL(u); G("ui").textContent += " · формат не читается этим устройством, но загрузить можно"; G("ug").disabled = false; };
      a.src = u;
      if (!G("ut").value) G("ut").value = f.name.replace(/\.[^.]+$/, "").slice(0, 100);
    };
    G("uc").onclick = function () { W.pickImage(function (f) { W.shrink(f, 300, .8).then(function (d) { if (d.length > 58000) { return W.shrink(f, 200, .7).then(function (d2) { cv = d2; G("ucs").textContent = "Обложка выбрана"; }); } cv = d; G("ucs").textContent = "Обложка выбрана"; }).catch(function () { W.toast("Не удалось обработать"); }); }); };
    G("ug").onclick = function () {
      var title = G("ut").value.trim(); if (!file) return; if (!title) { W.toast("Введите название"); return; }
      if (!G("ur").checked) { W.toast("Подтвердите права на песню"); return; }
      G("ug").disabled = true; G("ubar").hidden = false;
      var ext = extOf(file), id = db().collection("mtracks").doc().id, key = me() + "/" + id + "." + ext;
      W.user.getIdToken().then(function (tk) {
        return new Promise(function (res, rej) {
          var x = new XMLHttpRequest(); x.open("PUT", mUrl(key));
          x.setRequestHeader("Authorization", "Bearer " + tk);
          x.upload.onprogress = function (e) { if (e.lengthComputable) { G("ub").style.width = Math.round(e.loaded / e.total * 100) + "%"; G("us").textContent = "Загрузка… " + Math.round(e.loaded / e.total * 100) + "%"; } };
          x.onload = function () { x.status >= 200 && x.status < 300 ? res() : rej(new Error("http" + x.status)); };
          x.onerror = function () { rej(new Error("net")); };
          x.send(file);
        });
      }).then(function () {
        var d = { uid: me(), un: String(W.prof.callsign || "Сталкер").slice(0, 24), title: title, artist: G("ua").value.trim().slice(0, 60), key: key, cv: cv, dur: dur, size: file.size, ts: Date.now(), plays: 0, dl: 0 };
        return db().collection("mtracks").doc(id).set(d);
      }).then(function () { W.toast("Песня опубликована"); show("lib"); })
        .catch(function (e) {
          if (!G("ug")) return; G("ug").disabled = false; G("ubar").hidden = true;
          var m = String(e && e.message || e);
          G("us").textContent = /http501|no_bucket/.test(m) ? "На воркере не подключено хранилище R2." : /http413/.test(m) ? "Файл слишком большой." : /http40[13]/.test(m) ? "Нет прав. Перезайдите в аккаунт." : "Не удалось загрузить: " + m;
        });
    };
  }

  W.Music = { open: open, close: function () { if (M.el) M.el.hidden = true; }, toggle: toggle };
})();
