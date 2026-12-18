/* PDA-Contact: группы и каналы, вложения (фото, видео, аудио, файлы, координаты, метки), радио-эфир.
   Подключается до основного скрипта; к его переменным ($, db, user, prof, att, ctx, pos ...)
   обращается только во время работы, когда они уже существуют. */
(function () {
  var XT = window.XT = {};
  var groups = [], gUn = null, fcache = {}, msgBound = false;
  var rxOn = true, cfg = { f: 1, r: 3000 }, rxLog = [], rseen = {}, radioUn = null, sheetRadio = false;
  var ptt = { held: false, mr: null, t: null, t0: 0 };
  var MAXB = 4 * 1024 * 1024, INLINE = 650000, CHUNK = 700000;

  function rid() {
    var s = "", c = "abcdefghijklmnopqrstuvwxyz0123456789";
    for (var i = 0; i < 14; i++) s += c.charAt(Math.floor(Math.random() * c.length));
    return s;
  }
  function sz(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + " МБ" : Math.max(1, Math.round(n / 1024)) + " КБ"; }
  function r3(x) { return Math.round(x * 1000) / 1000; }

  XT.enter = function () {
    bindMsgs();
    gUn = db.collection("users").doc(user.uid).collection("groups").onSnapshot(function (s) {
      groups = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      groups.sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      renderGroups();
    }, function () {});
    $("gnew").onclick = newGroupSheet;
    $("gjoin").onclick = joinSheet;
    cfg = Object.assign({ f: 1, r: 3000 }, ls("zt_radio") || {});
    rxOn = ls("zt_radio_rx") !== 0;
    if (window.Mesh) Mesh.onRadio = function (m) { radioIn(m, "mesh"); };
    radioSub();
    renderRadioBox();
  };
  XT.leave = function () {
    if (gUn) { gUn(); gUn = null; }
    if (radioUn) { radioUn(); radioUn = null; }
    groups = [];
    pttUp();
  };

  /* ================= ГРУППЫ И КАНАЛЫ ================= */
  function renderGroups() {
    var el = $("glist"); if (!el) return;
    if (!groups.length) { el.className = "dim"; el.textContent = "Пока нет. Создайте группу или вступите по коду."; return; }
    el.className = "";
    el.innerHTML = groups.map(function (g) {
      return contactRow('data-g="' + esc(g.id) + '"', g.name || "Группа", COL.blue, [["роль", g.owner ? "владелец" : "участник"]]);
    }).join("");
    Array.prototype.forEach.call(el.querySelectorAll(".ct"), function (b) {
      b.onclick = function () { openGroup(b.getAttribute("data-g")); };
    });
  }

  function newGroupSheet() {
    sheet('<h2>Новая группа</h2><label style="display:flex;flex-direction:column;gap:4px;margin:8px 0">Название<input id="gnm" maxlength="40"></label>' +
      '<div class="dim" style="font-size:13px">Внутри сразу появится канал «общий». Позже можно добавить другие каналы и позвать друзей по коду.</div>' +
      '<div class="gap"><button class="btn pri" id="gok" type="button">Создать</button></div>', function () {
      $("gok").onclick = function () {
        var name = $("gnm").value.trim();
        if (!name) { toast("Введите название"); return; }
        var ref = db.collection("groups").doc(), now = Date.now(), b = db.batch();
        b.set(ref, { name: name, ownerUid: user.uid, ownerName: prof.callsign, ts: now, banned: [] });
        b.set(ref.collection("members").doc(user.uid), { name: prof.callsign, ts: now });
        b.set(ref.collection("channels").doc("general"), { name: "общий", ts: now });
        b.set(db.collection("users").doc(user.uid).collection("groups").doc(ref.id), { name: name, ts: now, owner: true });
        b.commit().then(function () { openGroup(ref.id); }).catch(function () { toast("Не удалось создать группу"); });
      };
    });
  }

  function joinSheet() {
    sheet('<h2>Вступить в группу</h2><label style="display:flex;flex-direction:column;gap:4px;margin:8px 0">Код приглашения<input id="gcd" autocapitalize="off" autocomplete="off"></label>' +
      '<div class="gap"><button class="btn pri" id="gjo" type="button">Вступить</button></div>', function () {
      $("gjo").onclick = function () {
        var code = $("gcd").value.trim().replace(/\s+/g, "");
        if (!code || code.indexOf("/") >= 0) { toast("Введите код"); return; }
        var ref = db.collection("groups").doc(code);
        ref.get().then(function (g) {
          if (!g.exists) { toast("Группа не найдена"); return; }
          var d = g.data(), now = Date.now(), b = db.batch();
          if ((d.banned || []).indexOf(user.uid) >= 0) { toast("Вам закрыт вход в эту группу"); return; }
          b.set(ref.collection("members").doc(user.uid), { name: prof.callsign, ts: now });
          b.set(db.collection("users").doc(user.uid).collection("groups").doc(code), { name: d.name, ts: now, owner: false });
          return b.commit().then(function () { openGroup(code); });
        }).catch(function () { toast("Не удалось вступить"); });
      };
    });
  }

  function openGroup(gid) {
    var ref = db.collection("groups").doc(gid);
    Promise.all([ref.get(), ref.collection("channels").orderBy("ts").get(), ref.collection("members").get()]).then(function (r) {
      var g = r[0];
      if (!g.exists) {
        closeSheet();
        db.collection("users").doc(user.uid).collection("groups").doc(gid).delete().catch(function () {});
        toast("Группа удалена владельцем");
        return;
      }
      var d = g.data(), owner = d.ownerUid === user.uid;
      var chans = r[1].docs.map(function (x) { return { id: x.id, name: x.data().name }; });
      var mem = r[2].docs.map(function (x) { return { id: x.id, name: x.data().name }; });
      var h = '<h2>' + esc(d.name) + '</h2>' +
        '<div class="dim" style="font-size:13px">Код приглашения: отправьте его друзьям, они вставят его в «Вступить по коду».</div>' +
        '<div class="gap" style="flex-wrap:nowrap"><input id="gcode" readonly value="' + esc(gid) + '"><button class="btn" id="gcopy" type="button">Копировать</button></div>' +
        '<div class="sec">Каналы</div>' +
        chans.map(function (c) {
          return '<button type="button" class="row" data-c="' + esc(c.id) + '"><span><strong># ' + esc(c.name) + '</strong></span></button>';
        }).join("") +
        (owner ? '<div class="gap" style="flex-wrap:nowrap"><input id="cnm" maxlength="30" placeholder="Новый канал"><button class="btn" id="cadd" type="button">Добавить</button></div>' : '') +
        '<div class="sec">Участники (' + mem.length + ')</div>' +
        mem.map(function (m) {
          return '<div class="row"><span><strong>' + esc(m.name || "?") + (m.id === d.ownerUid ? ' (владелец)' : '') + '</strong></span>' +
            (owner && m.id !== user.uid ? '<button type="button" class="btn" data-k="' + esc(m.id) + '">Исключить</button>' : '') + '</div>';
        }).join("") +
        '<div class="gap"><button class="btn" id="gleave" type="button">' + (owner ? 'Удалить группу' : 'Выйти из группы') + '</button></div>';
      sheet(h, function (sh) {
        $("gcopy").onclick = function () {
          var t = $("gcode");
          try { if (navigator.clipboard) navigator.clipboard.writeText(gid); else { t.select(); document.execCommand("copy"); } toast("Код скопирован"); }
          catch (e) { t.select(); toast("Выделите и скопируйте код"); }
        };
        Array.prototype.forEach.call(sh.querySelectorAll("[data-c]"), function (b) {
          b.onclick = function () {
            var cid = b.getAttribute("data-c"), c = chans.filter(function (x) { return x.id === cid; })[0];
            closeSheet();
            openChat({ kind: "gch", gid: gid, cid: cid, id: cid, title: d.name + " · #" + (c ? c.name : "") });
          };
        });
        if (owner) {
          $("cadd").onclick = function () {
            var n = $("cnm").value.trim(); if (!n) return;
            ref.collection("channels").add({ name: n, ts: Date.now() }).then(function () { openGroup(gid); }).catch(function () { toast("Не удалось добавить канал"); });
          };
          Array.prototype.forEach.call(sh.querySelectorAll("[data-k]"), function (b) {
            b.onclick = function () {
              var uid = b.getAttribute("data-k"), bb = db.batch();
              bb.delete(ref.collection("members").doc(uid));
              bb.update(ref, { banned: firebase.firestore.FieldValue.arrayUnion(uid) });
              bb.commit().then(function () { openGroup(gid); }).catch(function () { toast("Не удалось исключить"); });
            };
          });
        }
        $("gleave").onclick = function () { owner ? deleteGroup(gid, chans, mem) : leaveGroup(gid); };
      });
    }).catch(function () { toast("Не удалось открыть группу"); });
  }
  function leaveGroup(gid) {
    var b = db.batch();
    b.delete(db.collection("groups").doc(gid).collection("members").doc(user.uid));
    b.delete(db.collection("users").doc(user.uid).collection("groups").doc(gid));
    b.commit().then(closeSheet).catch(function () { toast("Не удалось выйти"); });
  }
  function deleteGroup(gid, chans, mem) {
    sheet('<h2>Удалить группу?</h2><div class="dim">Каналы и переписка станут недоступны всем участникам. Это нельзя отменить.</div>' +
      '<div class="gap"><button class="btn" id="gdy" type="button">Да, удалить</button><button class="btn" id="gdn" type="button">Отмена</button></div>', function () {
      $("gdn").onclick = function () { openGroup(gid); };
      $("gdy").onclick = function () {
        var ref = db.collection("groups").doc(gid), b = db.batch();
        chans.forEach(function (c) { b.delete(ref.collection("channels").doc(c.id)); });
        mem.forEach(function (m) { if (m.id !== user.uid) b.delete(ref.collection("members").doc(m.id)); });
        b.delete(ref.collection("members").doc(user.uid));
        b.delete(ref);
        b.delete(db.collection("users").doc(user.uid).collection("groups").doc(gid));
        b.commit().then(closeSheet).catch(function () { toast("Не удалось удалить"); });
      };
    });
  }
  // переход из уведомления
  XT.openChannel = function (gid, cid, title) {
    openChat({ kind: "gch", gid: gid, cid: cid, id: cid, title: title || "Группа" });
  };

  /* ================= ВЛОЖЕНИЯ ================= */
  var picker = null;
  function pickFile(accept, cb) {
    if (!picker) {
      picker = document.createElement("input");
      picker.type = "file"; picker.hidden = true;
      document.body.appendChild(picker);
    }
    picker.accept = accept; picker.value = "";
    picker.onchange = function () { var f = picker.files[0]; if (f) cb(f); };
    picker.click();
  }
  function readB64(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
  }
  function takeFile(file, kind) {
    if (file.size > MAXB) { toast("Файл больше 4 МБ. Пришлите меньше."); return; }
    toast("Подготовка файла…");
    readB64(file).then(function (url) {
      var b64 = url.slice(url.indexOf(",") + 1);
      var meta = { k: kind, name: String(file.name || "файл").slice(0, 80), mime: String(file.type || "application/octet-stream").slice(0, 80), size: file.size };
      var f = { meta: meta };
      if (b64.length <= INLINE) meta.d = url;
      else {
        f.chunks = [];
        for (var i = 0; i < b64.length; i += CHUNK) f.chunks.push(b64.slice(i, i + CHUNK));
        meta.n = f.chunks.length;
      }
      att.file = f; att.img = ""; att.audio = "";
      showAtt();
    }).catch(function () { toast("Не удалось прочитать файл"); });
  }
  var PINN = { check: "Галочка", flag: "Флаг", aim: "Прицел", zone: "Зона" };
  function pinList() {
    var out = [];
    Object.keys(pinData || {}).forEach(function (k) { var p = pinData[k]; out.push({ lat: p.lat, lon: p.lon, label: p.label || PINN[p.type] || "Метка" }); });
    if (typeof pubData !== "undefined") Object.keys(pubData || {}).forEach(function (k) { var p = pubData[k]; out.push({ lat: p.lat, lon: p.lon, label: p.label || PINN[p.type] || "Общая метка" }); });
    return out;
  }
  XT.attach = function () {
    if (!ctx) return;
    if (ctx.kind === "mesh") { toast("По рации без интернета можно только текст"); return; }
    var rows = [
      ["ph", "Фото"], ["vd", "Видео"], ["vc", "Записать голос"], ["au", "Аудиофайл"], ["fl", "Файл или документ"], ["lc", "Моё местоположение"], ["pn", "Метка с карты"]
    ];
    sheet('<h2>Прикрепить</h2>' + rows.map(function (r) {
      return '<button type="button" class="row" data-a="' + r[0] + '"><span><strong>' + r[1] + '</strong></span></button>';
    }).join("") + '<div class="dim" style="font-size:12px">Файлы до 4 МБ. Фото сжимается автоматически.</div>', function (sh) {
      Array.prototype.forEach.call(sh.querySelectorAll("[data-a]"), function (b) {
        b.onclick = function () {
          var a = b.getAttribute("data-a");
          if (a === "ph") { closeSheet(); pickImage(function (f) { shrink(f, 800, .7).then(function (d) { att.img = d; att.file = null; showAtt(); }).catch(function () { toast("Не удалось обработать фото"); }); }); }
          else if (a === "vd") { closeSheet(); pickFile("video/*", function (f) { takeFile(f, "video"); }); }
          else if (a === "vc") { closeSheet(); recToggle($("cplus"), function (d) { att.audio = d; att.file = null; showAtt(); }); }
          else if (a === "au") { closeSheet(); pickFile("audio/*", function (f) { takeFile(f, "audio"); }); }
          else if (a === "fl") { closeSheet(); pickFile("*/*", function (f) { takeFile(f, "file"); }); }
          else if (a === "lc") {
            closeSheet();
            if (!pos) { toast("Нет координат. Включите геолокацию на карте."); return; }
            att.loc = { lat: Math.round(pos.lat * 1e5) / 1e5, lon: Math.round(pos.lon * 1e5) / 1e5, label: "Моё местоположение" };
            showAtt();
          } else if (a === "pn") { pinSheet(); }
        };
      });
    });
  };
  function pinSheet() {
    var list = pinList();
    sheet('<h2>Метка с карты</h2>' + (list.length ? list.slice(0, 40).map(function (p, i) {
      return '<button type="button" class="row" data-p="' + i + '"><span><strong>' + esc(p.label) + '</strong><small>' + p.lat.toFixed(4) + ", " + p.lon.toFixed(4) + '</small></span></button>';
    }).join("") : '<div class="dim">На карте пока нет ваших меток. Поставьте метку инструментами на карте.</div>'), function (sh) {
      Array.prototype.forEach.call(sh.querySelectorAll("[data-p]"), function (b) {
        b.onclick = function () {
          var p = list[+b.getAttribute("data-p")];
          att.loc = { lat: Math.round(p.lat * 1e5) / 1e5, lon: Math.round(p.lon * 1e5) / 1e5, label: String(p.label).slice(0, 60) };
          closeSheet(); showAtt();
        };
      });
    });
  }

  function okData(u, pre) { return typeof u === "string" && u.indexOf("data:" + pre) === 0; }
  XT.extra = function (m, i) {
    var h = "", f = m.file;
    if (f && typeof f === "object") {
      var c = fcache[m.id], src = f.d && okData(f.d, "") ? f.d : (c ? c.url : ""), nm = esc(f.name || "файл"), size = sz(+f.size || 0);
      if (src && f.k === "video") h += '<video controls preload="metadata" src="' + esc(src) + '"></video>';
      else if (src && f.k === "audio") h += '<audio controls src="' + esc(src) + '"></audio>';
      else if (src) h += '<button class="btn" type="button" data-fx="' + i + '">Сохранить: ' + nm + ' (' + size + ')</button>';
      else h += '<button class="btn" type="button" data-fx="' + i + '">' + (f.k === "video" ? "Загрузить видео" : f.k === "audio" ? "Загрузить аудио" : "Скачать") + ': ' + nm + ' (' + size + ')</button>';
    }
    var l = m.loc;
    if (l && typeof l.lat === "number" && typeof l.lon === "number") {
      h += '<button class="btn" type="button" data-loc="' + i + '">На карте: ' + esc(l.label || "координаты") + ' (' + (window.PG ? PG.fmt(l) : l.lat.toFixed(4) + ", " + l.lon.toFixed(4)) + ')</button>' +
        '<button class="btn" type="button" data-locsave="' + i + '">Сохранить себе как метку</button>';
    }
    return h;
  };
  function blobUrl(b64, mime) {
    var bin = atob(b64), n = bin.length, u = new Uint8Array(n);
    for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([u], { type: mime || "application/octet-stream" }));
  }
  function getFile(m, cb) {
    var f = m.file;
    if (f.d) { cb({ b64: f.d.slice(f.d.indexOf(",") + 1) }); return; }
    if (fcache[m.id]) { cb(fcache[m.id]); return; }
    toast("Загрузка файла…");
    msgCol(ctx).doc(m.id).collection("chunks").get().then(function (s) {
      var parts = [], n = 0;
      s.forEach(function (d) { parts[+d.id] = d.data().d; n++; });
      if (n !== f.n) { toast("Файл ещё загружается, попробуйте позже"); return; }
      var b64 = parts.join("");
      fcache[m.id] = { b64: b64, url: blobUrl(b64, f.mime) };
      cb(fcache[m.id]);
    }).catch(function () { toast("Не удалось загрузить файл"); });
  }
  function saveFile(name, mime, b64) {
    var FS = NATIVE && window.Capacitor.Plugins ? window.Capacitor.Plugins.Filesystem : null;
    var SH = NATIVE && window.Capacitor.Plugins ? window.Capacitor.Plugins.Share : null;
    var safe = String(name || "file").replace(/[\\/:*?"<>|]/g, "_");
    if (FS && SH) {
      FS.writeFile({ path: safe, data: b64, directory: "CACHE" }).then(function (r) {
        return SH.share({ title: safe, url: r.uri, dialogTitle: "Сохранить или открыть" });
      }).catch(function () { toast("Не удалось сохранить файл"); });
      return;
    }
    var a = document.createElement("a");
    a.href = blobUrl(b64, mime); a.download = safe;
    document.body.appendChild(a); a.click(); a.remove();
  }
  function showLoc(l) {
    tab("s-map");
    setTimeout(function () {
      if (!map) return;
      map.setView([l.lat, l.lon], 16);
      var mk = L.marker([l.lat, l.lon]).addTo(map).bindPopup(esc(l.label || "Из чата")).openPopup();
      setTimeout(function () { try { map.removeLayer(mk); } catch (e) {} }, 120000);
    }, 120);
  }
  function bindMsgs() {
    if (msgBound) return; msgBound = true;
    $("msgs").addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("[data-fx],[data-loc],[data-locsave]") : null;
      if (!b) return;
      var i = +(b.getAttribute("data-fx") || b.getAttribute("data-loc") || b.getAttribute("data-locsave")), m = msgs[i];
      if (!m) return;
      if (b.hasAttribute("data-loc")) showLoc(m.loc);
      else if (b.hasAttribute("data-locsave")) {
        pcol().doc().set({ type: "flag", color: COL.yellow, lat: m.loc.lat, lon: m.loc.lon, label: String(m.loc.label || "Из чата").slice(0, 60), ts: Date.now() })
          .then(function () { toast("Метка сохранена на вашей карте"); }).catch(function () { toast("Не удалось сохранить метку"); });
      } else if (m.file) {
        getFile(m, function (c) {
          if (m.file.k === "file") saveFile(m.file.name, m.file.mime, c.b64);
          else drawMsgs();
        });
      }
    });
  }

  /* ================= РАДИО-ЭФИР ================= */
  var AC2 = null;
  function actx() {
    if (!AC2) { var C = window.AudioContext || window.webkitAudioContext; if (!C) return null; AC2 = new C(); }
    if (AC2.state === "suspended") AC2.resume().catch(function () {});
    return AC2;
  }
  function noiseBuf(c, sec) {
    var n = Math.max(1, Math.floor(c.sampleRate * sec)), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  function burst(c, t0, dur, vol, lo, hi) {
    var s = c.createBufferSource(); s.buffer = noiseBuf(c, dur);
    var hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = lo;
    var lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = hi;
    var g = c.createGain(); g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
    s.connect(hp); hp.connect(lp); lp.connect(g); g.connect(c.destination); s.start(t0);
  }
  function beep(c, t0, f, dur, v) {
    var o = c.createOscillator(), g = c.createGain();
    o.type = "square"; o.frequency.value = f;
    g.gain.setValueAtTime(v, t0); g.gain.exponentialRampToValueAtTime(.0001, t0 + dur);
    o.connect(g); g.connect(c.destination); o.start(t0); o.stop(t0 + dur + .02);
  }
  function curve(k) {
    var n = 2048, cv = new Float32Array(n);
    for (var i = 0; i < n; i++) { var x = i * 2 / n - 1; cv[i] = (1 + k) * x / (1 + k * Math.abs(x)); }
    return cv;
  }
  // Голос «через рацию»: срез частот, перегруз, фоновый треск, щелчки в начале и конце
  function radioPlay(m) {
    var c = actx(); if (!c) return;
    var t0 = c.currentTime + .05;
    burst(c, t0, .22, .35, 1200, 5000);
    if (!m.a) { beep(c, t0 + .26, 900, .08, .14); beep(c, t0 + .42, 1200, .08, .14); return; }
    fetch(m.a).then(function (r) { return r.arrayBuffer(); }).then(function (ab) {
      return new Promise(function (res, rej) { c.decodeAudioData(ab, res, rej); });
    }).then(function (buf) {
      var s = t0 + .3, dur = buf.duration;
      var src = c.createBufferSource(); src.buffer = buf;
      var hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 420;
      var lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3000;
      var pk = c.createBiquadFilter(); pk.type = "peaking"; pk.frequency.value = 1700; pk.gain.value = 7; pk.Q.value = 1;
      var ws = c.createWaveShaper(); ws.curve = curve(6);
      var g = c.createGain(); g.gain.value = 1.5;
      src.connect(hp); hp.connect(lp); lp.connect(pk); pk.connect(ws); ws.connect(g); g.connect(c.destination);
      src.start(s);
      var nz = c.createBufferSource(); nz.buffer = noiseBuf(c, dur + .4);
      var bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 2200; bp.Q.value = .5;
      var ng = c.createGain(), steps = Math.max(2, Math.ceil(dur * 40)), cur = new Float32Array(steps);
      for (var i = 0; i < steps; i++) cur[i] = Math.random() < .12 ? .12 + Math.random() * .15 : .025 + Math.random() * .03;
      ng.gain.setValueCurveAtTime(cur, s, dur + .3);
      nz.connect(bp); bp.connect(ng); ng.connect(c.destination); nz.start(s);
      burst(c, s + dur, .18, .3, 1500, 5000);
      beep(c, s + dur + .08, 1000, .07, .12);
    }).catch(function () { toast("Не удалось воспроизвести передачу"); });
  }
  XT.radioPlay = radioPlay;

  function logRx(m, mine) {
    m.mine = !!mine;
    rxLog.unshift(m); rxLog = rxLog.slice(0, 20);
    if (sheetRadio) drawRx();
  }
  function radioIn(m, via) {
    if (!m || !m.i || rseen[m.i]) return;
    rseen[m.i] = 1;
    var k = Object.keys(rseen); if (k.length > 600) rseen = {};
    if (!user || m.u === user.uid) return;
    if (Date.now() - m.ts > 60000) return;
    if (!rxOn || m.f !== cfg.f || !pos) return;
    var d = dist(pos, { lat: m.lat, lon: m.lon });
    if (d > m.r) return;
    m.d = d; m.via = via;
    logRx(m, false);
    radioPlay(m);
    if (navigator.vibrate && ns && ns.vib) { try { navigator.vibrate(80); } catch (e) {} }
    var txt = m.t || "голосовая передача";
    if (document.hidden) notify("msg", "Рация · " + m.n, txt, null, "radio");
    else toast("Рация · " + m.n + ": " + txt);
    renderRadioBox();
  }
  function radioSub() {
    if (radioUn) { radioUn(); radioUn = null; }
    radioUn = db.collection("radio").where("ts", ">", Date.now() - 70000).onSnapshot(function (s) {
      s.docChanges().forEach(function (ch) {
        if (ch.type !== "added") return;
        var d = ch.doc.data();
        radioIn({ i: d.i || ch.doc.id, u: d.u, n: d.n, lat: d.lat, lon: d.lon, r: d.r, f: d.f, ts: d.ts, t: d.t || "", a: d.a || "" }, "net");
      });
    }, function () {});
  }
  function radioTx(a, t) {
    if (!pos) { toast("Нет координат. Включите геолокацию на карте."); return; }
    var m = { i: rid(), u: user.uid, n: prof.callsign, lat: r3(pos.lat), lon: r3(pos.lon), r: cfg.r, f: cfg.f, ts: Date.now(), t: t || "", a: a || "" };
    var via = [];
    if (navigator.onLine) {
      var doc = Object.assign({}, m, { exp: new Date(Date.now() + 3600000) });
      db.collection("radio").doc(m.i).set(doc).catch(function () {});
      setTimeout(function () { db.collection("radio").doc(m.i).delete().catch(function () {}); }, 180000);
      via.push("интернет");
    }
    if (window.Mesh && Mesh.sendRadio(m)) via.push("рация без интернета");
    rseen[m.i] = 1;
    logRx(m, true);
    var c = actx(); if (c) { var t0 = c.currentTime + .02; burst(c, t0, .12, .25, 1500, 5000); beep(c, t0 + .14, 1000, .06, .1); }
    toast(via.length ? "Передано: " + via.join(" + ") : "Нет канала связи: включите интернет или рацию без интернета");
  }

  function pttDown() {
    ptt.held = true;
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast("Запись звука не поддерживается"); return; }
    var gum = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      .catch(function (e) { if (e && (e.name === "OverconstrainedError" || e.name === "NotReadableError")) return navigator.mediaDevices.getUserMedia({ audio: true }); throw e; });
    gum.then(function (st) {
      if (!ptt.held) { st.getTracks().forEach(function (t) { t.stop(); }); return; }
      var ch = [], mr = new MediaRecorder(st, { audioBitsPerSecond: 16000 }), btn = $("ptt");
      ptt.mr = mr; ptt.t0 = Date.now();
      mr.ondataavailable = function (e) { if (e.data && e.data.size) ch.push(e.data); };
      mr.onstop = function () {
        st.getTracks().forEach(function (t) { t.stop(); });
        clearTimeout(ptt.t); ptt.mr = null;
        if (btn) btn.classList.remove("rec");
        if (Date.now() - ptt.t0 < 400 || !ch.length) { toast("Слишком коротко. Удерживайте кнопку, пока говорите."); return; }
        readB64(new Blob(ch, { type: mr.mimeType || "audio/webm" })).then(function (u) {
          if (u.length > 45000) { toast("Слишком длинная передача"); return; }
          radioTx(u, "");
        });
      };
      mr.start();
      if (btn) btn.classList.add("rec");
      ptt.t = setTimeout(pttUp, 10000);
    }).catch(function (e) { ptt.held = false; toast("Нет доступа к микрофону" + (e && e.name ? " (" + e.name + ")" : "")); });
  }
  function pttUp() {
    ptt.held = false;
    if (ptt.mr && ptt.mr.state === "recording") { try { ptt.mr.stop(); } catch (e) {} }
  }

  function renderRadioBox() {
    var el = $("radiobox"); if (!el) return;
    el.innerHTML = contactRow('data-radio="1"', "Радио-эфир", rxOn ? COL.green : COL.red,
      [["приём", rxOn ? "включён" : "выключен"], ["частота", String(cfg.f)], ["радиус передачи", fmtD(cfg.r)]]) +
      '<div class="gap"><button class="btn" id="rxtg" type="button">' + (rxOn ? "Выключить приём" : "Включить приём") + '</button></div>';
    el.querySelector(".ct").onclick = openRadio;
    $("rxtg").onclick = function () { setRx(!rxOn); };
  }
  function setRx(v) { rxOn = v; ls("zt_radio_rx", v ? 1 : 0); renderRadioBox(); if (sheetRadio) { var b = $("rxb"); if (b) b.textContent = v ? "Приём: включён" : "Приём: выключен"; } }
  var RADII = [[300, "300 м"], [1000, "1 км"], [3000, "3 км"], [10000, "10 км"], [50000, "50 км"]];
  function drawRx() {
    var el = $("rxl"); if (!el) return;
    el.innerHTML = rxLog.length ? rxLog.map(function (m, i) {
      return '<div class="row"><span><strong>' + esc(m.n) + ' · ' + hhmm(new Date(m.ts)) + (m.mine ? ' (вы)' : '') + '</strong><small>' +
        esc(m.t || (m.a ? "голосовая передача" : "")) + (m.mine ? "" : " · " + fmtD(m.d || 0)) + '</small></span>' +
        (m.a ? '<button type="button" class="btn" data-rp="' + i + '">Повторить</button>' : '') + '</div>';
    }).join("") : '<div class="dim">Пока тихо.</div>';
    Array.prototype.forEach.call(el.querySelectorAll("[data-rp]"), function (b) { b.onclick = function () { radioPlay(rxLog[+b.getAttribute("data-rp")]); }; });
  }
  function openRadio() {
    sheetRadio = true;
    sheet('<h2>Радио-эфир</h2>' +
      '<div class="dim" style="font-size:13px">Вас слышат те, кто на той же частоте и в радиусе передачи. Работает через интернет и через рацию без интернета (если она включена).</div>' +
      '<label style="display:flex;flex-direction:column;gap:4px;margin:8px 0">Частота (1–999)<input id="rf" type="number" inputmode="numeric" min="1" max="999" value="' + cfg.f + '"></label>' +
      '<label style="display:flex;flex-direction:column;gap:4px;margin:8px 0">Радиус передачи<select id="rr">' +
      RADII.map(function (r) { return '<option value="' + r[0] + '"' + (r[0] === cfg.r ? ' selected' : '') + '>' + r[1] + '</option>'; }).join("") + '</select></label>' +
      '<div class="gap"><button class="btn" id="rxb" type="button">' + (rxOn ? "Приём: включён" : "Приём: выключен") + '</button></div>' +
      '<button class="btn pri" id="ptt" type="button">Удерживайте и говорите</button>' +
      '<div class="gap" style="flex-wrap:nowrap"><input id="rt" maxlength="150" placeholder="Текст (по желанию)"><button class="btn" id="rts" type="button">Передать</button></div>' +
      '<div class="sec">Эфир</div><div id="rxl"></div>', function () {
      function save() {
        var f = Math.max(1, Math.min(999, parseInt($("rf").value, 10) || 1));
        cfg = { f: f, r: +$("rr").value || 3000 }; ls("zt_radio", cfg); renderRadioBox();
      }
      $("rf").onchange = save; $("rr").onchange = save;
      $("rxb").onclick = function () { setRx(!rxOn); };
      var p = $("ptt");
      p.addEventListener("pointerdown", function (e) { e.preventDefault(); save(); pttDown(); });
      ["pointerup", "pointercancel", "pointerleave"].forEach(function (n) { p.addEventListener(n, pttUp); });
      p.addEventListener("contextmenu", function (e) { e.preventDefault(); });
      $("rts").onclick = function () { var t = $("rt").value.trim(); if (!t) return; save(); radioTx("", t); $("rt").value = ""; };
      drawRx();
      var obs = setInterval(function () { if ($("sheet").hidden || !$("rxl")) { sheetRadio = false; clearInterval(obs); pttUp(); } }, 700);
    });
  }

  XT._t = { radioPlay: radioPlay, radioIn: radioIn, extra: XT.extra };
})();
