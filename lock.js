/* Пароль на КПК: экран блокировки при запуске и при сворачивании. Пароль хранится только на этом устройстве
   (соль + PBKDF2-SHA256), в облако не отправляется. Это защита от чужих глаз, а не от взлома телефона. */
(function () {
  "use strict";
  var W = window, D = document, KEY = "zt_lock", FK = "zt_lockf", IT = 150000;
  var G = function (i) { return D.getElementById(i); };
  var E = function (s) { return W.esc ? W.esc(s) : String(s); };
  var S = { locked: false, hiddenAt: 0, el: null };
  function rd(k) { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch (e) { return null; } }
  function wr(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  function b64(buf) { var a = new Uint8Array(buf), s = ""; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]); return btoa(s); }
  function unb64(s) { var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; }
  function ok() { return !!(W.crypto && crypto.subtle && W.TextEncoder); }
  function hash(pw, salt, it) {
    return crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]).then(function (k) {
      return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt, iterations: it }, k, 256);
    }).then(b64);
  }
  function cfg() { return rd(KEY); }
  function same(a, b) { if (a.length !== b.length) return false; var r = 0; for (var i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }
  function check(pw) {
    var c = cfg(); if (!c) return Promise.resolve(true);
    return hash(pw, unb64(c.s), c.it).then(function (h) { return same(h, c.h); });
  }
  function make(pw, auto) {
    var salt = crypto.getRandomValues(new Uint8Array(16));
    return hash(pw, salt, IT).then(function (h) { wr(KEY, { s: b64(salt), h: h, it: IT, a: auto == null ? 30 : auto }); });
  }
  function wait() { var f = rd(FK) || { n: 0, t: 0 }; if (f.n < 5) return 0; var left = Math.ceil((f.t + Math.min(300, 15 * (f.n - 4)) * 1000 - Date.now()) / 1000); return left > 0 ? left : 0; }
  function fail() { var f = rd(FK) || { n: 0, t: 0 }; wr(FK, { n: f.n + 1, t: Date.now() }); }

  /* ---------- экран блокировки ---------- */
  function css() {
    if (G("lockcss")) return;
    var s = D.createElement("style"); s.id = "lockcss";
    s.textContent = "#lockscr{position:fixed;inset:0;z-index:10001;background:#0b0c0e;color:#d4d7da;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:20px;font-family:var(--sans,system-ui,Arial,sans-serif)}" +
      "#lockscr h1{margin:0;font:700 22px var(--mono,monospace);color:#c4a032;letter-spacing:1px}#lockscr .lk-s{font:12px var(--mono,monospace);color:#8a9096}" +
      "#lockscr input{width:min(300px,86vw);text-align:center;font-size:20px;letter-spacing:3px;padding:12px;background:#15171a;color:#d4d7da;border:1px solid #2f3439}" +
      "#lockscr button{width:min(300px,86vw);padding:12px;font-size:15px;background:#c4a032;color:#15171a;border:0;font-weight:600}#lockscr button.lk-g{background:none;color:#8a9096;border:1px solid #2f3439;font-weight:400;font-size:13px;padding:8px}" +
      "#lockscr .lk-e{color:#e0786b;min-height:18px;font-size:13px;text-align:center}";
    D.head.appendChild(s);
  }
  function lock() {
    if (!cfg() || S.locked) return;
    css(); S.locked = true;
    var el = D.createElement("div"); el.id = "lockscr"; S.el = el;
    el.innerHTML = '<h1>S.T.A.L.K.o.i.n</h1><div class="lk-s">КПК заблокирован</div><input id="lkp" type="password" autocomplete="off" placeholder="Пароль" maxlength="64"><div class="lk-e" id="lke"></div><button id="lkb" type="button">Открыть</button><button class="lk-g" id="lkf" type="button">Забыл пароль</button>';
    D.body.appendChild(el);
    var inp = G("lkp"); setTimeout(function () { inp.focus(); }, 100);
    function go() {
      var w = wait(); if (w) { G("lke").textContent = "Слишком много попыток. Подождите " + w + " с."; return; }
      var pw = inp.value; if (!pw) return;
      G("lkb").disabled = true;
      check(pw).then(function (r) {
        G("lkb").disabled = false;
        if (r) { wr(FK, null); unlock(); }
        else { fail(); inp.value = ""; var w2 = wait(); G("lke").textContent = w2 ? "Неверно. Подождите " + w2 + " с." : "Неверный пароль."; }
      }).catch(function () { G("lkb").disabled = false; G("lke").textContent = "Ошибка проверки."; });
    }
    G("lkb").onclick = go;
    inp.onkeydown = function (e) { if (e.key === "Enter") go(); };
    var armed = false;
    G("lkf").onclick = function () {
      if (!armed) { armed = true; G("lkf").textContent = "Нажмите ещё раз: выйти из аккаунта и снять пароль"; setTimeout(function () { armed = false; if (G("lkf")) G("lkf").textContent = "Забыл пароль"; }, 6000); return; }
      wr(KEY, null); wr(FK, null);
      try { if (W.auth) W.auth.signOut(); } catch (e) { }
      unlock();
    };
  }
  function unlock() { S.locked = false; if (S.el) { S.el.remove(); S.el = null; } }

  /* ---------- настройки в профиле ---------- */
  var AUTO = [[0, "Сразу при сворачивании"], [30, "Через 30 секунд"], [300, "Через 5 минут"], [-1, "Только при запуске приложения"]];
  function html() {
    var c = cfg(), h = '<div class="sec">Пароль КПК</div><div class="card" id="lkbox">';
    if (!c) {
      h += '<div class="dim" style="font-size:12px;margin-bottom:6px">Пароль спрашивают при запуске и при возврате в приложение. Хранится только на этом телефоне.</div>' +
        '<label>Новый пароль<input id="lkn1" type="password" autocomplete="new-password" maxlength="64" placeholder="Любой, от 4 символов"></label>' +
        '<label>Повторите пароль<input id="lkn2" type="password" autocomplete="new-password" maxlength="64"></label><div class="err" id="lkerr"></div>' +
        '<button class="btn pri" id="lkset" type="button">Поставить пароль</button>';
    } else {
      h += '<div class="gap"><span class="tag ok">пароль включён</span></div>' +
        '<label>Автоблокировка<select id="lkauto">' + AUTO.map(function (a) { return '<option value="' + a[0] + '"' + (c.a === a[0] ? " selected" : "") + '>' + a[1] + '</option>'; }).join("") + '</select></label>' +
        '<label>Текущий пароль (для смены или снятия)<input id="lkc" type="password" autocomplete="off" maxlength="64"></label>' +
        '<label>Новый пароль (для смены)<input id="lkn1" type="password" autocomplete="new-password" maxlength="64"></label><div class="err" id="lkerr"></div>' +
        '<div class="gap"><button class="btn" id="lkchg" type="button">Сменить пароль</button><button class="btn" id="lkoff" type="button">Снять пароль</button><button class="btn pri" id="lknow" type="button">Заблокировать сейчас</button></div>';
    }
    return h + '</div>';
  }
  function bind() {
    var err = function (t) { var e = G("lkerr"); if (e) e.textContent = t || ""; };
    var set = G("lkset"); if (!cfg() && !ok()) { err("Это устройство не поддерживает шифрование пароля."); }
    if (set) set.onclick = function () {
      var a = G("lkn1").value, b = G("lkn2").value;
      if (!ok()) return err("Шифрование недоступно на этом устройстве.");
      if (a.length < 4) return err("Пароль — не короче 4 символов.");
      if (a !== b) return err("Пароли не совпадают.");
      make(a).then(function () { W.toast("Пароль установлен"); if (W.renderProfile) W.renderProfile(); }).catch(function () { err("Не удалось сохранить пароль."); });
    };
    if (G("lkauto")) G("lkauto").onchange = function () { var c = cfg(); c.a = +G("lkauto").value; wr(KEY, c); W.toast("Сохранено"); };
    if (G("lknow")) G("lknow").onclick = lock;
    if (G("lkchg")) G("lkchg").onclick = function () {
      var n = G("lkn1").value; if (n.length < 4) return err("Новый пароль — не короче 4 символов.");
      check(G("lkc").value).then(function (r) {
        if (!r) return err("Текущий пароль неверный.");
        var a = cfg().a; return make(n, a).then(function () { W.toast("Пароль изменён"); W.renderProfile && W.renderProfile(); });
      }).catch(function () { err("Ошибка."); });
    };
    if (G("lkoff")) G("lkoff").onclick = function () {
      check(G("lkc").value).then(function (r) {
        if (!r) return err("Текущий пароль неверный.");
        wr(KEY, null); wr(FK, null); W.toast("Пароль снят"); W.renderProfile && W.renderProfile();
      }).catch(function () { err("Ошибка."); });
    };
  }

  /* ---------- автоблокировка ---------- */
  D.addEventListener("visibilitychange", function () {
    var c = cfg(); if (!c) return;
    if (D.hidden) S.hiddenAt = Date.now();
    else if (S.hiddenAt && c.a >= 0 && (Date.now() - S.hiddenAt) / 1000 >= c.a) lock();
  });
  function start() { if (cfg()) lock(); }
  if (D.readyState === "loading") D.addEventListener("DOMContentLoaded", start); else start();

  W.LOCK = { html: html, bind: bind, lock: lock };
})();
