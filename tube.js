/* S.T.A.L.K.tube — видеохостинг внутри приложения: каналы, видео, истории, прямые эфиры, подписки.
   Видео лежат в Cloudflare R2 (через воркер pda-push, путь /media/...), всё остальное — в Firestore.
   Эфир идёт напрямую с телефона на телефон (WebRTC), сигналы обмениваются через Firestore. */
(function () {
  "use strict";
  var W = window, D = document;
  var V = { el: null, view: "home", stack: [], seen: {}, cache: [], page: null, cleanup: [], busy: false };
  var KEY_RE = /^[A-Za-z0-9]+\/[A-Za-z0-9_-]+\.(mp4|webm|mov|m4v)$/;
  var MAXV = 8, MAX_UP = 90 * 1024 * 1024;
  var G = function (i) { return D.getElementById(i); };
  var E = function (s) { return W.esc(s); };

  function base() { return (W.PUSH_URL || "").replace(/\/$/, ""); }
  function mUrl(k) { return KEY_RE.test(k || "") ? base() + "/media/" + k : ""; }
  function imgOk(s) { return typeof s === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(s) ? s : ""; }
  function fmtDur(s) { s = Math.max(0, Math.round(s || 0)); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), c = s % 60; return (h ? h + ":" + (m < 10 ? "0" : "") : "") + m + ":" + (c < 10 ? "0" : "") + c; }
  function fmtN(n) { n = n || 0; return n >= 1e6 ? (n / 1e6).toFixed(1) + " млн" : n >= 1e3 ? (n / 1e3).toFixed(1) + " тыс." : String(n); }
  function me() { return W.user ? W.user.uid : ""; }
  function db() { return W.db; }
  function ice() { return { iceServers: W.TUBE_ICE || [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }] }; }
  function fv() { return W.FV; }
  function av(name, photo, cls) {
    var p = imgOk(photo);
    return p ? '<img class="tv-av ' + (cls || "") + '" src="' + p + '" alt="">' : '<div class="tv-av ' + (cls || "") + '">' + E(String(name || "?").charAt(0).toUpperCase()) + '</div>';
  }

  /* ---------- оформление ---------- */
  function css() {
    if (G("tubecss")) return;
    var s = D.createElement("style"); s.id = "tubecss";
    s.textContent =
      "#tube{position:absolute;inset:0;z-index:2850;background:#0f1012;color:var(--text);display:flex;flex-direction:column}#tube[hidden]{display:none}" +
      ".tv-top{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #2a2d33;background:#14151a}" +
      ".tv-top button{padding:5px 9px}.tv-logo{font:700 15px var(--mono);white-space:nowrap;letter-spacing:.3px}.tv-logo span{display:inline-block;background:#d6453d;color:#fff;border-radius:4px;padding:0 5px;margin-right:5px;font-size:11px;line-height:17px;vertical-align:1px}.tv-logo em{font-style:normal;color:#d6453d}" +
      ".tv-top input{flex:1;min-width:0}" +
      "#tvb{flex:1;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;padding:10px}" +
      ".tv-nav{display:flex;border-top:1px solid #2a2d33;background:#14151a}.tv-nav button{flex:1;padding:10px 2px;font-size:12px;background:none;border:0;color:var(--dim)}.tv-nav button.on{color:#fff;box-shadow:inset 0 3px 0 #d6453d}" +
      "#tube.pg .tv-nav,#tube.pg .tv-top,#tube.pg .tv-plus{display:none}" +
      ".tv-plus{position:absolute;right:12px;bottom:62px;width:50px;height:50px;border-radius:50%;background:#d6453d;color:#fff;border:0;font:700 28px/48px var(--mono);box-shadow:0 2px 8px rgba(0,0,0,.6);padding:0}" +
      ".tv-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}" +
      ".tv-c{cursor:pointer}.tv-th{position:relative;aspect-ratio:16/9;background:#1b1d22 center/cover no-repeat;border-radius:8px;overflow:hidden}.tv-th img{width:100%;height:100%;object-fit:cover;display:block}" +
      ".tv-d{position:absolute;right:5px;bottom:5px;background:rgba(0,0,0,.8);font:11px var(--mono);padding:1px 5px;border-radius:3px}.tv-lv{position:absolute;left:5px;top:5px;background:#d6453d;font:700 11px var(--mono);padding:1px 6px;border-radius:3px;color:#fff}" +
      ".tv-i{display:flex;gap:8px;margin-top:7px}.tv-t{font-weight:600;font-size:14px;line-height:1.25;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}.tv-s{font-size:12px;color:var(--dim);margin-top:2px}" +
      ".tv-av{flex:none;width:36px;height:36px;border-radius:50%;object-fit:cover;background:#3a2326;color:#fff;display:flex;align-items:center;justify-content:center;font:700 15px var(--mono)}.tv-av.big{width:72px;height:72px;font-size:28px}.tv-av.sm{width:28px;height:28px;font-size:12px}" +
      ".tv-h{display:flex;align-items:center;gap:8px;margin-bottom:8px}.tv-h h2{margin:0;font-size:17px;flex:1}" +
      ".tv-vid{width:100%;max-height:56vh;background:#000;border-radius:8px;display:block}" +
      ".tv-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 0}.tv-row .btn{padding:6px 12px}.tv-sp{flex:1}" +
      ".tv-card{border:1px solid #2a2d33;background:#16181c;border-radius:8px;padding:10px;margin-bottom:10px}" +
      ".tv-ban{height:90px;border-radius:8px;background:#26191b center/cover no-repeat;margin-bottom:10px}" +
      ".tv-tabs{display:flex;gap:4px;margin:10px 0}.tv-tabs button{flex:1;padding:7px 4px;font-size:13px}.tv-tabs button.on{background:#d6453d;border-color:#d6453d;color:#fff}" +
      ".tv-cm{display:flex;gap:8px;margin:10px 0}.tv-cm b{font-size:13px}.tv-cm div div{font-size:14px;word-break:break-word;white-space:pre-wrap}" +
      ".tv-bar{height:8px;background:#2a2d33;border-radius:4px;overflow:hidden;margin:8px 0}.tv-bar i{display:block;height:100%;width:0;background:#d6453d}" +
      ".tv-post{white-space:pre-wrap;word-break:break-word;font-size:14px;line-height:1.5}.tv-post img{max-width:100%;border-radius:8px;margin-top:8px}" +
      ".tv-chat{height:34vh;overflow-y:auto;border:1px solid #2a2d33;border-radius:8px;padding:6px;font-size:13px;background:#101114}.tv-chat p{margin:2px 0;word-break:break-word}.tv-chat b{color:#d9b13b}" +
      ".tv-m{position:absolute;inset:0;background:rgba(0,0,0,.6);display:flex;align-items:flex-end;z-index:5}.tv-m>div{width:100%;background:var(--panel);border-top:2px solid #d6453d;padding:12px;display:flex;flex-direction:column;gap:8px}" +
      ".tv-m .btn{padding:11px;text-align:left}" +
      ".tv-empty{color:var(--dim);text-align:center;padding:30px 10px;font-size:14px}.tv-chips{display:flex;gap:10px;overflow-x:auto;padding-bottom:8px;margin-bottom:6px}.tv-chip{flex:none;width:64px;text-align:center;font-size:11px;cursor:pointer}.tv-chip .tv-av{margin:0 auto 3px}" +
      ".tv-vf{position:relative}.tv-vf video{width:100%;max-height:50vh;background:#000;border-radius:8px;display:block}.tv-vf .tv-lv{left:8px;top:8px}.tv-vn{position:absolute;right:8px;top:8px;background:rgba(0,0,0,.7);font:12px var(--mono);padding:1px 7px;border-radius:3px}";
    D.head.appendChild(s);
  }

  /* ---------- каркас ---------- */
  function build() {
    if (V.el) return;
    css();
    var el = D.createElement("div"); el.id = "tube"; el.hidden = true;
    el.innerHTML = '<div class="tv-top"><button class="btn" id="tvx" type="button">✕</button><span class="tv-logo"><span>▶</span>S.T.A.L.K.<em>tube</em></span><input id="tvq" type="search" placeholder="Поиск" maxlength="60"></div>' +
      '<div id="tvb"></div><button class="tv-plus" id="tvp" type="button" aria-label="Создать">+</button>' +
      '<div class="tv-nav"><button type="button" data-t="home" class="on">Главная</button><button type="button" data-t="posts">Истории</button><button type="button" data-t="live">Эфиры</button><button type="button" data-t="subs">Подписки</button><button type="button" data-t="mine">Мой канал</button></div>';
    (G("app") || D.body).appendChild(el); V.el = el;
    G("tvx").onclick = close;
    G("tvp").onclick = plusMenu;
    G("tvq").oninput = function () { if (V.view === "home") drawHome(); };
    Array.prototype.forEach.call(el.querySelectorAll(".tv-nav button"), function (b) { b.onclick = function () { V.stack = []; show(b.getAttribute("data-t")); }; });
  }
  function leavePage() { V.cleanup.splice(0).forEach(function (f) { try { f(); } catch (e) { } }); }
  function show(view, arg, push) {
    if (push) V.stack.push({ view: V.view, arg: V.arg });
    leavePage();
    V.view = view; V.arg = arg;
    var full = ["watch", "channel", "wlive", "golive", "upload", "chform", "postform", "post"].indexOf(view) >= 0;
    V.el.classList.toggle("pg", full);
    Array.prototype.forEach.call(V.el.querySelectorAll(".tv-nav button"), function (b) { b.classList.toggle("on", b.getAttribute("data-t") === view || (view === "channel" && b.getAttribute("data-t") === "mine" && arg === me())); });
    var b = G("tvb"); b.scrollTop = 0; b.innerHTML = '<div class="tv-empty">Загрузка…</div>';
    ({ home: home, posts: posts, live: liveList, subs: subs, mine: mine, watch: watch, channel: channel, wlive: watchLive, golive: goLive, upload: upload, chform: chForm, postform: postForm })[view](arg);
  }
  function back() { var s = V.stack.pop(); if (s) show(s.view, s.arg); else show("home"); }
  function open(kind, id) {
    build(); V.el.hidden = false; V.stack = [];
    if (kind === "live" && id) show("wlive", id); else if (kind === "video" && id) show("watch", id); else show(V.view === "watch" || V.view === "wlive" ? "home" : V.view || "home");
  }
  function close() { leavePage(); if (V.el) V.el.hidden = true; var v = V.el && V.el.querySelector("video"); if (v) v.pause(); G("tvb").innerHTML = ""; }
  function hdr(title, extra) { return '<div class="tv-h"><button class="btn" id="tvback" type="button">←</button><h2>' + E(title) + '</h2>' + (extra || "") + '</div>'; }
  function bindBack() { var b = G("tvback"); if (b) b.onclick = back; }
  function modal(html, bind) {
    var m = D.createElement("div"); m.className = "tv-m"; m.innerHTML = '<div>' + html + '</div>'; V.el.appendChild(m);
    m.onclick = function (e) { if (e.target === m) m.remove(); };
    if (bind) bind(m); return m;
  }

  /* ---------- данные ---------- */
  var chCache = {};
  function getCh(cid, force) {
    if (!force && chCache[cid] !== undefined) return Promise.resolve(chCache[cid]);
    return db().collection("tchannels").doc(cid).get().then(function (s) { return (chCache[cid] = s.exists ? s.data() : null); }).catch(function () { return null; });
  }
  function myCh() { return getCh(me(), true); }
  function needChannel(then) {
    myCh().then(function (c) {
      if (c) return then(c);
      W.toast("Сначала создайте свой канал"); show("chform", null, true);
    });
  }
  function vcard(v) {
    var th = imgOk(v.th);
    return '<div class="tv-c" data-v="' + E(v.id) + '"><div class="tv-th">' + (th ? '<img src="' + th + '" alt="">' : '') + '<span class="tv-d">' + fmtDur(v.dur) + '</span></div>' +
      '<div class="tv-i">' + av(v.cn) + '<div><div class="tv-t">' + E(v.title) + '</div><div class="tv-s">' + E(v.cn) + ' · ' + fmtN(v.views) + ' просм. · ' + W.ago(v.ts) + '</div></div></div></div>';
  }
  function bindCards(root) {
    Array.prototype.forEach.call(root.querySelectorAll("[data-v]"), function (c) { c.onclick = function () { show("watch", c.getAttribute("data-v"), true); }; });
  }
  function qd(s) { return s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); }); }
  function fail(msg) { var b = G("tvb"); if (b) b.innerHTML = '<div class="tv-empty">' + E(msg || "Не удалось загрузить (нет связи?)") + '</div>'; }

  /* ---------- главная ---------- */
  function home() {
    db().collection("tvideos").orderBy("ts", "desc").limit(40).get().then(function (s) {
      V.cache = qd(s); drawHome();
    }).catch(function () { fail(); });
  }
  function drawHome() {
    var b = G("tvb"); if (!b || V.view !== "home") return;
    var q = (G("tvq").value || "").trim().toLowerCase();
    var l = V.cache.filter(function (v) { return !q || (v.title + " " + v.cn).toLowerCase().indexOf(q) >= 0; });
    b.innerHTML = l.length ? '<div class="tv-grid">' + l.map(vcard).join("") + '</div>' : '<div class="tv-empty">' + (q ? "Ничего не найдено" : "Видео пока нет. Нажмите «+», чтобы загрузить первое.") + '</div>';
    bindCards(b);
  }

  /* ---------- просмотр видео ---------- */
  function watch(id) {
    db().collection("tvideos").doc(id).get().then(function (s) {
      if (!s.exists) return fail("Видео удалено");
      var v = Object.assign({ id: id }, s.data()), url = mUrl(v.key), mine = v.cid === me();
      var b = G("tvb"); if (!b || V.view !== "watch") return;
      b.innerHTML = hdr("S.T.A.L.K.tube") +
        '<video class="tv-vid" id="tvv" controls playsinline preload="metadata"' + (imgOk(v.th) ? ' poster="' + imgOk(v.th) + '"' : '') + ' src="' + url + '"></video>' +
        '<h3 style="margin:10px 0 2px;font-size:17px">' + E(v.title) + '</h3><div class="tv-s"><span id="tvvw">' + fmtN(v.views) + '</span> просм. · ' + W.ago(v.ts) + '</div>' +
        '<div class="tv-row"><span id="tvch" style="display:flex;align-items:center;gap:8px;cursor:pointer">' + av(v.cn, "", "sm") + '<b>' + E(v.cn) + '</b></span><span class="tv-sp"></span><button class="btn" id="tvsub" type="button" hidden></button>' +
        '<button class="btn" id="tvlk" type="button">♥ ' + fmtN(v.likes) + '</button></div>' +
        (v.desc ? '<div class="tv-card tv-post">' + E(v.desc) + '</div>' : '') +
        (mine || W.isAdmin ? '<div class="tv-row">' + (mine ? '<button class="btn" id="tved" type="button">Изменить</button>' : '') + '<button class="btn dng" id="tvdel" type="button">Удалить</button></div>' : '') +
        '<div class="sec">Комментарии</div><div class="gap" style="flex-wrap:nowrap"><input id="tvci" maxlength="500" placeholder="Ваш комментарий"><button class="btn pri" id="tvcs" type="button">Отправить</button></div><div id="tvcl"></div>' +
        '<div class="sec">Ещё видео</div><div id="tvrel" class="tv-grid"></div>';
      bindBack();
      V.cleanup.push(function () { var x = G("tvv"); if (x) { x.pause(); x.removeAttribute("src"); x.load(); } });
      G("tvch").onclick = function () { show("channel", v.cid, true); };
      /* просмотр: +1 раз за открытие приложения */
      if (!V.seen[id]) { V.seen[id] = 1; db().collection("tvideos").doc(id).update({ views: fv().increment(1) }).then(function () { var e = G("tvvw"); if (e) e.textContent = fmtN((v.views || 0) + 1); }).catch(function () { }); }
      /* подписка */
      if (!mine) subButton(G("tvsub"), v.cid, v.cn);
      /* лайк */
      var lref = db().collection("tvideos").doc(id).collection("likes").doc(me()), liked = false, lc = v.likes || 0;
      lref.get().then(function (d) { liked = d.exists; paint(); }).catch(function () { });
      function paint() { var e = G("tvlk"); if (e) { e.textContent = "♥ " + fmtN(lc); e.classList.toggle("pri", liked); } }
      G("tvlk").onclick = function () {
        var bt = db().batch(), vr = db().collection("tvideos").doc(id);
        if (liked) { bt.delete(lref); bt.update(vr, { likes: fv().increment(-1) }); } else { bt.set(lref, { ts: Date.now() }); bt.update(vr, { likes: fv().increment(1) }); }
        bt.commit().then(function () { liked = !liked; lc += liked ? 1 : -1; paint(); }).catch(function () { W.toast("Не удалось поставить отметку"); });
      };
      /* изменить / удалить */
      if (G("tved")) G("tved").onclick = function () {
        modal('<h3 style="margin:0">Изменить видео</h3><input id="etm" maxlength="100" value="' + E(v.title) + '"><textarea id="edm" maxlength="2000" rows="4">' + E(v.desc || "") + '</textarea><button class="btn pri" id="esm" type="button">Сохранить</button>', function (m) {
          G("esm").onclick = function () {
            var t = G("etm").value.trim(); if (!t) return;
            db().collection("tvideos").doc(id).update({ title: t, desc: G("edm").value.trim() }).then(function () { m.remove(); show("watch", id); }).catch(function () { W.toast("Не удалось сохранить"); });
          };
        });
      };
      if (G("tvdel")) G("tvdel").onclick = function () {
        modal('<h3 style="margin:0">Удалить видео?</h3><div class="dim">Это нельзя отменить.</div><button class="btn dng" id="edy" type="button">Удалить</button>', function (m) {
          G("edy").onclick = function () {
            W.user.getIdToken().then(function (t) { return fetch(mUrl(v.key), { method: "DELETE", headers: { Authorization: "Bearer " + t } }).catch(function () { }); })
              .then(function () { return db().collection("tvideos").doc(id).delete(); })
              .then(function () { m.remove(); W.toast("Удалено"); V.stack = []; show("home"); }).catch(function () { W.toast("Не удалось удалить"); });
          };
        });
      };
      /* комментарии */
      function loadC() {
        db().collection("tvideos").doc(id).collection("comments").orderBy("ts", "desc").limit(50).get().then(function (s2) {
          var el = G("tvcl"); if (!el) return;
          el.innerHTML = s2.docs.map(function (d) {
            var c = d.data(), own = c.uid === me() || mine || W.isAdmin;
            return '<div class="tv-cm">' + av(c.name, "", "sm") + '<div><b>' + E(c.name) + '</b> <span class="tv-s">' + W.ago(c.ts) + '</span>' + (own ? ' <a data-cd="' + d.id + '" style="color:var(--dim);cursor:pointer;font-size:12px">удалить</a>' : '') + '<div>' + E(c.text) + '</div></div></div>';
          }).join("") || '<div class="tv-s">Комментариев пока нет</div>';
          Array.prototype.forEach.call(el.querySelectorAll("[data-cd]"), function (a) { a.onclick = function () { db().collection("tvideos").doc(id).collection("comments").doc(a.getAttribute("data-cd")).delete().then(loadC).catch(function () { }); }; });
        }).catch(function () { });
      }
      loadC();
      G("tvcs").onclick = function () {
        var t = G("tvci").value.trim(); if (!t) return;
        G("tvci").value = "";
        db().collection("tvideos").doc(id).collection("comments").add({ uid: me(), name: String(W.prof.callsign || "Сталкер").slice(0, 24), text: t.slice(0, 500), ts: Date.now() }).then(loadC).catch(function () { W.toast("Не удалось отправить"); });
      };
      /* ещё видео */
      db().collection("tvideos").orderBy("ts", "desc").limit(9).get().then(function (s3) {
        var el = G("tvrel"); if (!el) return;
        el.innerHTML = qd(s3).filter(function (x) { return x.id !== id; }).slice(0, 8).map(vcard).join(""); bindCards(el);
      }).catch(function () { });
    }).catch(function () { fail(); });
  }

  function subButton(btn, cid, cname) {
    if (!btn || cid === me()) return;
    var on = false, ref = db().collection("tchannels").doc(cid).collection("subs").doc(me()), mref = db().collection("users").doc(me()).collection("tsubs").doc(cid);
    function paint() { btn.hidden = false; btn.textContent = on ? "Вы подписаны ✓" : "Подписаться"; btn.className = "btn" + (on ? "" : " pri"); }
    ref.get().then(function (d) { on = d.exists; paint(); }).catch(function () { });
    btn.onclick = function () {
      var b = db().batch();
      if (on) { b.delete(ref); b.delete(mref); } else { b.set(ref, { ts: Date.now() }); b.set(mref, { n: String(cname || "").slice(0, 40), ts: Date.now() }); }
      b.commit().then(function () { on = !on; paint(); }).catch(function () { W.toast("Не удалось (нужна связь)"); });
    };
  }

  /* ---------- истории ---------- */
  function posts() {
    db().collection("tposts").orderBy("ts", "desc").limit(30).get().then(function (s) {
      var b = G("tvb"); if (!b || V.view !== "posts") return;
      var l = qd(s);
      b.innerHTML = l.map(postCard).join("") || '<div class="tv-empty">Историй пока нет. Нажмите «+» → «Написать историю».</div>';
      bindPosts(b);
    }).catch(function () { fail(); });
  }
  function postCard(p, full) {
    var long = !full && p.text.length > 420;
    return '<div class="tv-card" data-p="' + E(p.id) + '"><div class="tv-row" style="margin-top:0"><span data-pc="' + E(p.cid) + '" style="display:flex;align-items:center;gap:8px;cursor:pointer">' + av(p.cn, "", "sm") + '<b>' + E(p.cn) + '</b></span><span class="tv-s">' + W.ago(p.ts) + '</span><span class="tv-sp"></span>' + (p.cid === me() || W.isAdmin ? '<a data-pd="' + E(p.id) + '" style="color:var(--dim);cursor:pointer;font-size:12px">удалить</a>' : '') + '</div>' +
      (p.title ? '<h3 style="margin:4px 0;font-size:16px">' + E(p.title) + '</h3>' : '') + '<div class="tv-post">' + E(long ? p.text.slice(0, 420) + "…" : p.text) + (imgOk(p.img) ? '<img src="' + imgOk(p.img) + '" alt="">' : '') + '</div>' + (long ? '<a data-pm="' + E(p.id) + '" style="color:#d6453d;cursor:pointer;font-size:13px">Читать далее</a>' : '') + '</div>';
  }
  function bindPosts(root) {
    Array.prototype.forEach.call(root.querySelectorAll("[data-pc]"), function (a) { a.onclick = function () { show("channel", a.getAttribute("data-pc"), true); }; });
    Array.prototype.forEach.call(root.querySelectorAll("[data-pm]"), function (a) { a.onclick = function () { var id = a.getAttribute("data-pm"); db().collection("tposts").doc(id).get().then(function (d) { var c = a.closest(".tv-card"); c.outerHTML = postCard(Object.assign({ id: id }, d.data()), true); bindPosts(root); }); }; });
    Array.prototype.forEach.call(root.querySelectorAll("[data-pd]"), function (a) { a.onclick = function () { db().collection("tposts").doc(a.getAttribute("data-pd")).delete().then(function () { show(V.view, V.arg); }).catch(function () { W.toast("Не удалось удалить"); }); }; });
  }
  function postForm() {
    needChannel(function (c) {
      var img = "";
      G("tvb").innerHTML = hdr("Новая история") + '<label>Заголовок<input id="pft" maxlength="100"></label><label>Текст<textarea id="pfx" maxlength="6000" rows="10" placeholder="Расскажите свою историю…"></textarea></label>' +
        '<div class="tv-row"><button class="btn" id="pfi" type="button">Добавить картинку</button><span class="tv-s" id="pfs"></span></div><button class="btn pri" id="pfp" type="button" style="width:100%">Опубликовать</button>';
      bindBack();
      G("pfi").onclick = function () { W.pickImage(function (f) { W.shrink(f, 900, .72).then(function (d) { if (d.length > 240000) { W.toast("Картинка слишком большая"); return; } img = d; G("pfs").textContent = "Картинка добавлена"; }).catch(function () { W.toast("Не удалось обработать"); }); }); };
      G("pfp").onclick = function () {
        var t = G("pfx").value.trim(); if (!t) { W.toast("Напишите текст"); return; }
        G("pfp").disabled = true;
        db().collection("tposts").add({ cid: me(), cn: c.name, title: G("pft").value.trim(), text: t, img: img, ts: Date.now() }).then(function () { W.toast("Опубликовано"); V.stack = []; show("posts"); }).catch(function () { G("pfp").disabled = false; W.toast("Не удалось опубликовать"); });
      };
    });
  }

  /* ---------- подписки ---------- */
  function subs() {
    db().collection("users").doc(me()).collection("tsubs").get().then(function (s) {
      var ids = s.docs.map(function (d) { return d.id; }).slice(0, 30);
      var b = G("tvb"); if (!b || V.view !== "subs") return;
      if (!ids.length) { b.innerHTML = '<div class="tv-empty">Вы ни на кого не подписаны. Откройте любое видео и нажмите «Подписаться».</div>'; return; }
      return Promise.all(ids.map(function (id) {
        return Promise.all([getCh(id), db().collection("tvideos").where("cid", "==", id).limit(20).get().then(qd).catch(function () { return []; })]);
      })).then(function (r) {
        if (V.view !== "subs" || !G("tvb")) return;
        var vids = []; r.forEach(function (x) { vids = vids.concat(x[1]); });
        vids.sort(function (a, c) { return c.ts - a.ts; });
        G("tvb").innerHTML = '<div class="tv-chips">' + r.map(function (x, i) { return x[0] ? '<div class="tv-chip" data-c="' + E(ids[i]) + '">' + av(x[0].name, x[0].avatar) + E(x[0].name) + '</div>' : ''; }).join("") + '</div>' +
          (vids.length ? '<div class="tv-grid">' + vids.slice(0, 40).map(vcard).join("") + '</div>' : '<div class="tv-empty">У ваших каналов пока нет видео</div>');
        bindCards(G("tvb"));
        Array.prototype.forEach.call(G("tvb").querySelectorAll("[data-c]"), function (c) { c.onclick = function () { show("channel", c.getAttribute("data-c"), true); }; });
      });
    }).catch(function () { fail(); });
  }

  /* ---------- канал ---------- */
  function mine() {
    myCh().then(function (c) { if (c) show("channel", me()); else chForm(); });
  }
  function chForm() {
    myCh().then(function (c) {
      c = c || { name: W.prof.callsign || "", desc: "", avatar: "", banner: "" };
      var av2 = c.avatar, bn = c.banner, isNew = !chCache[me()];
      G("tvb").innerHTML = (V.stack.length ? hdr(isNew ? "Новый канал" : "Мой канал") : '<h2 style="margin:0 0 10px">' + (isNew ? "Создайте свой канал" : "Мой канал") + '</h2>') +
        '<label>Название канала<input id="chn" maxlength="40" value="' + E(c.name) + '"></label><label>Описание<textarea id="chd" maxlength="500" rows="4">' + E(c.desc) + '</textarea></label>' +
        '<div class="tv-row"><button class="btn" id="cha" type="button">Аватар</button><button class="btn" id="chb" type="button">Шапка канала</button><span class="tv-s" id="chs"></span></div><div class="err" id="cher"></div>' +
        '<button class="btn pri" id="chs2" type="button" style="width:100%">' + (isNew ? "Создать канал" : "Сохранить") + '</button>';
      bindBack();
      G("cha").onclick = function () { W.pickImage(function (f) { W.shrink(f, 200, .8).then(function (d) { av2 = d; G("chs").textContent = "Аватар выбран"; }).catch(function () { }); }); };
      G("chb").onclick = function () { W.pickImage(function (f) { W.shrink(f, 800, .7).then(function (d) { if (d.length > 140000) { W.toast("Шапка слишком тяжёлая"); return; } bn = d; G("chs").textContent = "Шапка выбрана"; }).catch(function () { }); }); };
      G("chs2").onclick = function () {
        var n = G("chn").value.trim(); if (n.length < 2) { G("cher").textContent = "Название — не короче 2 символов."; return; }
        if ((av2 || "").length > 58000) { G("cher").textContent = "Аватар слишком тяжёлый."; return; }
        var d = { name: n, desc: G("chd").value.trim(), avatar: av2 || "", banner: bn || "", ts: c.ts || Date.now() };
        db().collection("tchannels").doc(me()).set(d).then(function () { chCache[me()] = d; W.toast("Канал сохранён"); V.stack = []; show("channel", me()); }).catch(function () { G("cher").textContent = "Не удалось сохранить (нужна связь)."; });
      };
    });
  }
  function channel(cid) {
    Promise.all([
      getCh(cid, true),
      db().collection("tvideos").where("cid", "==", cid).limit(60).get().then(qd).catch(function () { return []; }),
      db().collection("tposts").where("cid", "==", cid).limit(30).get().then(qd).catch(function () { return []; }),
      db().collection("tchannels").doc(cid).collection("subs").limit(1000).get().then(function (s) { return s.size; }).catch(function () { return 0; }),
      db().collection("tlive").doc(cid).get().then(function (d) { return d.exists ? d.data() : null; }).catch(function () { return null; })
    ]).then(function (r) {
      var c = r[0], vids = r[1].sort(function (a, b) { return b.ts - a.ts; }), ps = r[2].sort(function (a, b) { return b.ts - a.ts; }), n = r[3], lv = r[4], own = cid === me();
      var b = G("tvb"); if (!b || V.view !== "channel") return;
      if (!c) { b.innerHTML = hdr("Канал") + '<div class="tv-empty">' + (own ? "У вас ещё нет канала." : "Канал не найден.") + '</div>'; bindBack(); return; }
      var isLive = lv && lv.on === true && Date.now() - (lv.hb || 0) < 70000;
      b.innerHTML = hdr("Канал") + '<div class="tv-ban"' + (imgOk(c.banner) ? ' style="background-image:url(' + imgOk(c.banner) + ')"' : '') + '></div>' +
        '<div class="tv-row" style="margin-top:0">' + av(c.name, c.avatar, "big") + '<div class="tv-sp"><h3 style="margin:0;font-size:18px">' + E(c.name) + '</h3><div class="tv-s">' + fmtN(n) + ' подписчиков · ' + vids.length + ' видео</div></div></div>' +
        '<div class="tv-row">' + (own ? '<button class="btn" id="cEd" type="button">Править канал</button>' : '<button class="btn" id="cSub" type="button" hidden></button>') + (isLive ? '<button class="btn pri" id="cLv" type="button">● В ЭФИРЕ — смотреть</button>' : '') + '</div>' +
        (own ? '<div class="tv-row"><button class="btn" id="cUp" type="button">Загрузить видео</button><button class="btn" id="cPo" type="button">Написать историю</button><button class="btn" id="cGo" type="button">Начать эфир</button></div>' : '') +
        '<div class="tv-tabs"><button type="button" data-k="v" class="on">Видео</button><button type="button" data-k="p">Истории</button><button type="button" data-k="a">О канале</button></div><div id="cBody"></div>';
      bindBack();
      if (own) {
        G("cEd").onclick = function () { show("chform", null, true); };
        G("cUp").onclick = function () { show("upload", null, true); };
        G("cPo").onclick = function () { show("postform", null, true); };
        G("cGo").onclick = function () { show("golive", null, true); };
      } else subButton(G("cSub"), cid, c.name);
      if (G("cLv")) G("cLv").onclick = function () { show("wlive", cid, true); };
      function tabv(k) {
        var el = G("cBody"); if (!el) return;
        Array.prototype.forEach.call(b.querySelectorAll(".tv-tabs button"), function (x) { x.classList.toggle("on", x.getAttribute("data-k") === k); });
        if (k === "v") { el.innerHTML = vids.length ? '<div class="tv-grid">' + vids.map(vcard).join("") + '</div>' : '<div class="tv-empty">Видео пока нет</div>'; bindCards(el); }
        else if (k === "p") { el.innerHTML = ps.map(function (p) { return postCard(p); }).join("") || '<div class="tv-empty">Историй пока нет</div>'; bindPosts(el); }
        else el.innerHTML = '<div class="tv-card tv-post">' + (E(c.desc) || "Описания нет") + '</div><div class="tv-s">Канал создан ' + new Date(c.ts).toLocaleDateString("ru-RU") + '</div>' + (own || W.isAdmin ? '<div class="tv-row"><button class="btn dng" id="cDel" type="button">Удалить канал</button></div>' : '');
        if (G("cDel")) G("cDel").onclick = function () {
          modal('<h3 style="margin:0">Удалить канал?</h3><div class="dim">Видео и истории останутся, пока вы не удалите их отдельно.</div><button class="btn dng" id="cdy" type="button">Удалить</button>', function (m) {
            G("cdy").onclick = function () { db().collection("tchannels").doc(cid).delete().then(function () { delete chCache[cid]; m.remove(); V.stack = []; show("home"); }).catch(function () { W.toast("Не удалось"); }); };
          });
        };
      }
      Array.prototype.forEach.call(b.querySelectorAll(".tv-tabs button"), function (x) { x.onclick = function () { tabv(x.getAttribute("data-k")); }; });
      tabv("v");
    }).catch(function () { fail(); });
  }

  /* ---------- загрузка видео ---------- */
  function extOf(f) {
    var t = (f.type || "").toLowerCase(), n = (f.name || "").toLowerCase();
    if (/webm/.test(t) || /\.webm$/.test(n)) return "webm";
    if (/quicktime/.test(t) || /\.mov$/.test(n)) return "mov";
    if (/\.m4v$/.test(n)) return "m4v";
    if (/mp4/.test(t) || /\.mp4$/.test(n)) return "mp4";
    return "";
  }
  function probe(file) {
    return new Promise(function (res) {
      var v = D.createElement("video"), u = URL.createObjectURL(file), done = false;
      v.muted = true; v.preload = "metadata"; v.playsInline = true;
      function fin(o) { if (done) return; done = true; URL.revokeObjectURL(u); res(o); }
      v.onloadedmetadata = function () {
        var dur = v.duration || 0;
        v.currentTime = Math.min(1, dur / 3);
        v.onseeked = function () {
          try {
            var c = D.createElement("canvas"), w = 320, h = Math.round(320 * (v.videoHeight || 9) / (v.videoWidth || 16));
            c.width = w; c.height = h; c.getContext("2d").drawImage(v, 0, 0, w, h);
            fin({ dur: dur, th: c.toDataURL("image/jpeg", .6) });
          } catch (e) { fin({ dur: dur, th: "" }); }
        };
      };
      v.onerror = function () { fin({ dur: 0, th: "", bad: true }); };
      setTimeout(function () { fin({ dur: v.duration || 0, th: "" }); }, 8000);
      v.src = u;
    });
  }
  /* сжатие слишком тяжёлого ролика: перекодируется в реальном времени (длительность ролика) */
  function compress(file, onp) {
    return new Promise(function (res, rej) {
      var v = D.createElement("video"), u = URL.createObjectURL(file);
      v.src = u; v.playsInline = true; v.volume = 0.02; v.preload = "auto";
      v.onerror = function () { rej(new Error("decode")); };
      v.onloadedmetadata = function () {
        var st; try { st = v.captureStream ? v.captureStream() : v.mozCaptureStream(); } catch (e) { return rej(e); }
        var mt = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].filter(function (t) { return W.MediaRecorder && MediaRecorder.isTypeSupported(t); })[0];
        if (!mt) return rej(new Error("norec"));
        var rec = new MediaRecorder(st, { mimeType: mt, videoBitsPerSecond: 1500000, audioBitsPerSecond: 96000 }), ch = [];
        rec.ondataavailable = function (e) { if (e.data && e.data.size) ch.push(e.data); };
        rec.onstop = function () { URL.revokeObjectURL(u); res(new Blob(ch, { type: "video/webm" })); };
        v.ontimeupdate = function () { onp(v.currentTime / (v.duration || 1)); };
        v.onended = function () { rec.stop(); };
        rec.start(1000);
        v.play().catch(rej);
      };
    });
  }
  function put(blob, key, ext, onp) {
    return W.user.getIdToken().then(function (t) {
      return new Promise(function (res, rej) {
        var x = new XMLHttpRequest();
        x.open("PUT", mUrl(key));
        x.setRequestHeader("Authorization", "Bearer " + t);
        x.setRequestHeader("Content-Type", ext === "webm" ? "video/webm" : "video/mp4");
        x.upload.onprogress = function (e) { if (e.lengthComputable) onp(e.loaded / e.total); };
        x.onload = function () { x.status >= 200 && x.status < 300 ? res() : rej(new Error("http" + x.status)); };
        x.onerror = function () { rej(new Error("net")); };
        x.send(blob);
      });
    });
  }
  function upload() {
    needChannel(function (c) {
      if (!base()) { G("tvb").innerHTML = hdr("Загрузка") + '<div class="tv-empty">Не настроен адрес воркера (PUSH_URL).</div>'; bindBack(); return; }
      var file = null, meta = null;
      G("tvb").innerHTML = hdr("Загрузить видео") + '<button class="btn" id="upf" type="button" style="width:100%">Выбрать видео из галереи</button><div id="upi" class="tv-s" style="margin:6px 0"></div><img id="upth" alt="" style="width:100%;max-width:320px;border-radius:8px;display:none">' +
        '<label>Название<input id="upt" maxlength="100"></label><label>Описание<textarea id="upd" maxlength="2000" rows="4"></textarea></label><div class="tv-bar" id="upbar" hidden><i id="upb"></i></div><div class="tv-s" id="ups"></div>' +
        '<button class="btn pri" id="upg" type="button" style="width:100%" disabled>Опубликовать</button>';
      bindBack();
      var inp = D.createElement("input"); inp.type = "file"; inp.accept = "video/*"; inp.style.display = "none"; G("tvb").appendChild(inp);
      G("upf").onclick = function () { inp.click(); };
      inp.onchange = function () {
        var f = inp.files && inp.files[0]; if (!f) return;
        if (!extOf(f) && !/^video\//.test(f.type)) { W.toast("Нужен видеофайл (mp4, webm, mov)"); return; }
        file = f; G("upi").textContent = "Читаем файл…";
        probe(f).then(function (m) {
          meta = m; if (!G("upi")) return;
          var big = f.size > MAX_UP;
          G("upi").textContent = f.name + " · " + (f.size / 1048576).toFixed(1) + " МБ · " + fmtDur(m.dur) + (big ? " — слишком большой, будет сжат перед загрузкой (это займёт время, равное длине ролика; не сворачивайте приложение)" : "");
          if (m.th) { G("upth").src = m.th; G("upth").style.display = "block"; }
          if (!G("upt").value) G("upt").value = f.name.replace(/\.[^.]+$/, "").slice(0, 100);
          G("upg").disabled = false;
        });
      };
      G("upg").onclick = function () {
        var title = G("upt").value.trim(); if (!file) return; if (!title) { W.toast("Введите название"); return; }
        G("upg").disabled = true; G("upbar").hidden = false;
        function prog(p, t) { G("upb").style.width = Math.round(p * 100) + "%"; G("ups").textContent = t + " " + Math.round(p * 100) + "%"; }
        var step = file.size > MAX_UP ? compress(file, function (p) { prog(p, "Сжатие…"); }) : Promise.resolve(file);
        step.then(function (blob) {
          if (blob.size > MAX_UP) throw new Error("big");
          var ext = blob === file ? (extOf(file) || "mp4") : "webm", id = db().collection("tvideos").doc().id, key = me() + "/" + id + "." + ext;
          return put(blob, key, ext, function (p) { prog(p, "Загрузка…"); }).then(function () {
            var d = { cid: me(), cn: c.name, title: title, desc: G("upd").value.trim(), key: key, th: (meta && meta.th) || "", dur: (meta && meta.dur) || 0, ts: Date.now(), views: 0, likes: 0 };
            return db().collection("tvideos").doc(id).set(d).then(function () { W.callPush && W.callPush({ type: "tube", kind: "video", id: id }); return id; });
          });
        }).then(function (id) { W.toast("Видео опубликовано"); V.stack = []; show("watch", id); })
          .catch(function (e) {
            if (!G("upg")) return; G("upg").disabled = false; G("upbar").hidden = true;
            var m = String(e && e.message || e);
            G("ups").textContent = m === "big" ? "Даже после сжатия файл больше 90 МБ. Выберите ролик покороче." : /http501|no_bucket/.test(m) ? "На воркере не подключено хранилище R2 (см. инструкцию)." : /http413/.test(m) ? "Файл слишком большой (лимит 95 МБ)." : /http40[13]/.test(m) ? "Нет прав на загрузку. Перезайдите в аккаунт." : "Не удалось загрузить: " + m;
          });
      };
    });
  }

  /* ---------- прямые эфиры ---------- */
  function liveList() {
    db().collection("tlive").where("on", "==", true).limit(30).get().then(function (s) {
      var b = G("tvb"); if (!b || V.view !== "live") return;
      var l = qd(s).filter(function (x) { return Date.now() - (x.hb || 0) < 70000; });
      b.innerHTML = l.length ? '<div class="tv-grid">' + l.map(function (x) {
        return '<div class="tv-c" data-l="' + E(x.id) + '"><div class="tv-th" style="display:flex;align-items:center;justify-content:center;font-size:40px">▶<span class="tv-lv">● LIVE</span></div><div class="tv-i">' + av(x.cn) + '<div><div class="tv-t">' + E(x.title || "Прямой эфир") + '</div><div class="tv-s">' + E(x.cn) + ' · зрителей: ' + (x.n || 0) + '</div></div></div></div>';
      }).join("") + '</div>' : '<div class="tv-empty">Сейчас никто не в эфире.<br>Нажмите «+» → «Начать эфир».</div>';
      Array.prototype.forEach.call(b.querySelectorAll("[data-l]"), function (c) { c.onclick = function () { show("wlive", c.getAttribute("data-l"), true); }; });
    }).catch(function () { fail(); });
  }
  function chatBox(cid, unsubs) {
    var ref = db().collection("tlive").doc(cid).collection("chat");
    unsubs.push(ref.orderBy("ts", "desc").limit(50).onSnapshot(function (s) {
      var el = G("lvc"); if (!el) return;
      el.innerHTML = s.docs.reverse().map(function (d) { var c = d.data(); return '<p><b>' + E(c.name) + '</b> ' + E(c.text) + '</p>'; }).join("");
      el.scrollTop = el.scrollHeight;
    }, function () { }));
    G("lvs").onclick = function () {
      var t = G("lvi").value.trim(); if (!t) return; G("lvi").value = "";
      ref.add({ uid: me(), name: String(W.prof.callsign || "Сталкер").slice(0, 24), text: t.slice(0, 300), ts: Date.now() }).catch(function () { W.toast("Не удалось отправить"); });
    };
  }
  var CHAT = '<div class="tv-chat" id="lvc"></div><div class="gap" style="flex-wrap:nowrap;margin-top:6px"><input id="lvi" maxlength="300" placeholder="Сообщение в чат эфира"><button class="btn pri" id="lvs" type="button">→</button></div>';

  /* зритель */
  function watchLive(cid) {
    var unsubs = [], pc = null, vref = db().collection("tlive").doc(cid).collection("viewers").doc(me()), closed = false;
    function stop() {
      if (closed) return; closed = true;
      unsubs.forEach(function (f) { try { f(); } catch (e) { } }); if (pc) { try { pc.close(); } catch (e) { } }
      vref.collection("vc").get().then(function (s) { s.forEach(function (d) { d.ref.delete().catch(function () { }); }); }).catch(function () { });
      vref.delete().catch(function () { });
    }
    V.cleanup.push(stop);
    Promise.all([getCh(cid), db().collection("tlive").doc(cid).get()]).then(function (r) {
      var c = r[0], l = r[1].exists ? r[1].data() : null, b = G("tvb"); if (!b || V.view !== "wlive") return;
      if (!l || l.on !== true) { b.innerHTML = hdr("Эфир") + '<div class="tv-empty">Эфир уже закончился.</div>'; bindBack(); return; }
      b.innerHTML = hdr("Прямой эфир") + '<div class="tv-vf"><video id="lvv" autoplay playsinline controls></video><span class="tv-lv">● LIVE</span><span class="tv-vn" id="lvn">подключение…</span></div>' +
        '<h3 style="margin:8px 0 2px;font-size:17px">' + E(l.title || "Прямой эфир") + '</h3><div class="tv-row"><span id="lvch" style="display:flex;align-items:center;gap:8px;cursor:pointer">' + av(l.cn, c && c.avatar, "sm") + '<b>' + E(l.cn) + '</b></span><span class="tv-sp"></span><button class="btn" id="lvsub" type="button" hidden></button></div>' + CHAT;
      bindBack(); chatBox(cid, unsubs);
      G("lvch").onclick = function () { show("channel", cid, true); };
      if (cid !== me()) subButton(G("lvsub"), cid, l.cn);
      if (cid === me()) { G("lvn").textContent = "это ваш эфир"; return; }
      unsubs.push(db().collection("tlive").doc(cid).onSnapshot(function (d) {
        var x = d.exists ? d.data() : null;
        if (!x || x.on !== true) { if (G("lvn")) G("lvn").textContent = "эфир завершён"; }
        else if (G("lvn") && pc && pc.connectionState === "connected") G("lvn").textContent = "зрителей: " + (x.n || 0);
      }, function () { }));
      pc = new RTCPeerConnection(ice());
      pc.addTransceiver("video", { direction: "recvonly" }); pc.addTransceiver("audio", { direction: "recvonly" });
      pc.ontrack = function (e) { var v = G("lvv"); if (v && e.streams[0]) { v.srcObject = e.streams[0]; v.play().catch(function () { }); } };
      pc.onicecandidate = function (e) { if (e.candidate) vref.collection("vc").add(e.candidate.toJSON()).catch(function () { }); };
      pc.onconnectionstatechange = function () {
        var s = pc.connectionState, n = G("lvn"); if (!n) return;
        if (s === "connected") n.textContent = "в эфире";
        else if (s === "failed") n.textContent = "связь потеряна (ваша сеть не пропускает прямое соединение)";
        else if (s === "disconnected") n.textContent = "связь прервалась…";
      };
      vref.delete().catch(function () { }).then(function () { return pc.createOffer(); }).then(function (o) { return pc.setLocalDescription(o); }).then(function () {
        return vref.set({ offer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp }, ts: Date.now(), name: String(W.prof.callsign || "Сталкер").slice(0, 24) });
      }).then(function () {
        var got = false;
        unsubs.push(vref.onSnapshot(function (d) {
          var x = d.data(); if (!x || got) return;
          if (x.err === "full") { got = true; if (G("lvn")) G("lvn").textContent = "в эфире максимум " + MAXV + " зрителей — попробуйте позже"; return; }
          if (x.answer) {
            got = true;
            pc.setRemoteDescription(x.answer).then(function () {
              unsubs.push(vref.collection("bc").onSnapshot(function (s) { s.docChanges().forEach(function (ch) { if (ch.type === "added") pc.addIceCandidate(ch.doc.data()).catch(function () { }); }); }, function () { }));
            }).catch(function () { });
          }
        }, function () { }));
        setTimeout(function () { if (!closed && pc && pc.connectionState !== "connected" && G("lvn") && !/максимум|завершён/.test(G("lvn").textContent)) G("lvn").textContent = "не удаётся подключиться… (стример не отвечает или сеть блокирует соединение)"; }, 20000);
      }).catch(function () { if (G("lvn")) G("lvn").textContent = "не удалось подключиться"; });
    }).catch(function () { fail(); });
  }

  /* стример */
  function goLive() {
    needChannel(function (c) {
      var stream = null, pcs = {}, unsubs = [], hb = null, running = false, facing = "user", lref = db().collection("tlive").doc(me());
      G("tvb").innerHTML = hdr("Начать эфир") + '<label>Название эфира<input id="glt" maxlength="100" value="' + E(c.name) + ' в эфире"></label>' +
        '<div class="tv-row"><button class="btn" id="glc" type="button">Камера: фронтальная</button></div>' +
        '<div class="tv-vf"><video id="glv" autoplay playsinline muted></video><span class="tv-lv" id="gll" hidden>● LIVE</span><span class="tv-vn" id="gln" hidden></span></div>' +
        '<button class="btn pri" id="glg" type="button" style="width:100%;margin-top:10px">Выйти в эфир</button><div class="tv-s" id="glm" style="margin-top:6px">Зрители подключаются напрямую к вашему телефону (до ' + MAXV + ' человек). Держите приложение открытым и хороший сигнал.</div>' +
        '<div id="glchat" hidden><div class="sec">Чат эфира</div>' + CHAT + '</div>';
      bindBack();
      function cam() {
        if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
        return navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24 } }, audio: true }).then(function (s) {
          stream = s; var v = G("glv"); if (v) v.srcObject = s;
          Object.keys(pcs).forEach(function (k) { pcs[k].getSenders().forEach(function (sn) { var t = s.getTracks().filter(function (x) { return sn.track && x.kind === sn.track.kind; })[0]; if (t) sn.replaceTrack(t); }); });
        });
      }
      cam().catch(function (e) { var m = G("glm"); if (m) m.textContent = "Нет доступа к камере/микрофону (" + (e && e.name || "ошибка") + "). Разрешите доступ в настройках приложения."; });
      G("glc").onclick = function () { facing = facing === "user" ? "environment" : "user"; G("glc").textContent = "Камера: " + (facing === "user" ? "фронтальная" : "основная"); cam().catch(function () { W.toast("Не удалось переключить камеру"); }); };
      function count() {
        var n = Object.keys(pcs).filter(function (k) { return pcs[k].connectionState === "connected"; }).length;
        var e = G("gln"); if (e) e.textContent = "зрителей: " + n;
        if (running) lref.update({ n: n, hb: Date.now() }).catch(function () { });
      }
      function drop(vid) {
        var p = pcs[vid]; if (!p) return; delete pcs[vid]; try { p.close(); } catch (e) { }
        var vr = lref.collection("viewers").doc(vid);
        ["vc", "bc"].forEach(function (n) { vr.collection(n).get().then(function (s) { s.forEach(function (d) { d.ref.delete().catch(function () { }); }); }).catch(function () { }); });
        vr.delete().catch(function () { }); count();
      }
      function onViewer(vid, d) {
        if (pcs[vid] || !d.offer) return;
        var vr = lref.collection("viewers").doc(vid);
        if (Object.keys(pcs).length >= MAXV) { vr.update({ err: "full" }).catch(function () { }); return; }
        var pc = new RTCPeerConnection(ice()); pcs[vid] = pc;
        stream.getTracks().forEach(function (t) { pc.addTrack(t, stream); });
        pc.getSenders().forEach(function (sn) { if (sn.track && sn.track.kind === "video" && sn.getParameters) { try { var p = sn.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}]; p.encodings[0].maxBitrate = 1200000; sn.setParameters(p).catch(function () { }); } catch (e) { } } });
        pc.onicecandidate = function (e) { if (e.candidate) vr.collection("bc").add(e.candidate.toJSON()).catch(function () { }); };
        pc.onconnectionstatechange = function () { if (pc.connectionState === "failed" || pc.connectionState === "closed") drop(vid); else count(); };
        pc.setRemoteDescription(d.offer).then(function () {
          unsubs.push(vr.collection("vc").onSnapshot(function (s) { s.docChanges().forEach(function (ch) { if (ch.type === "added") pc.addIceCandidate(ch.doc.data()).catch(function () { }); }); }, function () { }));
          return pc.createAnswer();
        }).then(function (a) { return pc.setLocalDescription(a); }).then(function () {
          return vr.update({ answer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
        }).catch(function () { drop(vid); });
      }
      function end() {
        if (!running) { if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); return; }
        running = false; clearInterval(hb);
        unsubs.splice(0).forEach(function (f) { try { f(); } catch (e) { } });
        Object.keys(pcs).forEach(drop);
        if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
        lref.set({ cn: c.name, title: "", on: false, ts: Date.now(), hb: 0, n: 0 }).catch(function () { });
      }
      V.cleanup.push(end);
      G("glg").onclick = function () {
        if (running) { end(); W.toast("Эфир завершён"); V.stack = []; show("channel", me()); return; }
        if (!stream) { W.toast("Камера недоступна"); return; }
        var title = G("glt").value.trim().slice(0, 100) || "Прямой эфир", now = Date.now();
        lref.set({ cn: c.name, title: title, on: true, ts: now, hb: now, n: 0 }).then(function () {
          running = true; G("glg").textContent = "Завершить эфир"; G("glg").classList.add("dng");
          G("gll").hidden = false; G("gln").hidden = false; G("glt").disabled = true; G("glc").disabled = false; G("glchat").hidden = false; count();
          hb = setInterval(function () { lref.update({ hb: Date.now() }).catch(function () { }); }, 20000);
          unsubs.push(lref.collection("viewers").onSnapshot(function (s) {
            s.docChanges().forEach(function (ch) { if (ch.type === "removed") drop(ch.doc.id); else if (ch.type === "added") onViewer(ch.doc.id, ch.doc.data()); });
          }, function () { }));
          chatBox(me(), unsubs);
          W.callPush && W.callPush({ type: "tube", kind: "live", id: me() });
        }).catch(function () { W.toast("Не удалось начать эфир (нужна связь)"); });
      };
    });
  }

  /* ---------- меню «+» ---------- */
  function plusMenu() {
    modal('<h3 style="margin:0">Создать</h3><button class="btn" data-a="upload" type="button">▶ Загрузить видео</button><button class="btn" data-a="postform" type="button">✎ Написать историю</button><button class="btn" data-a="golive" type="button">● Начать эфир</button><button class="btn" data-a="chform" type="button">Мой канал: настройки</button>', function (m) {
      Array.prototype.forEach.call(m.querySelectorAll("[data-a]"), function (b) { b.onclick = function () { m.remove(); show(b.getAttribute("data-a"), null, true); }; });
    });
  }

  W.Tube = { open: open, close: close, _v: V };
})();
