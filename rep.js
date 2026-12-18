/* Репутация S.T.A.L.K.o.i.n — три слоя по схеме «Чистого Неба», переработанные под реальную жизнь.
   Слой 1: репутация человека у группировок (оценки участников → полосы, статус Друг/Нейтрал/Враг).
   Слой 2: личное отношение (своя оценка + авто из репутации, отношений группировок и переводов).
   Слой 3: ранги у торговцев (−200…+200, 9 рангов, наценка). */
(function () {
  "use strict";
  var W = window, PER = 100; // 1 очко ранга у торговца за каждые 100 потраченных у него денег (не больше 100)
  var S = { vUn: null, lUn: null, votes: {}, legacy: {}, fac: null, facId: null };
  var G = function (i) { return document.getElementById(i); };
  var E = function (s) { return W.esc ? W.esc(s) : String(s == null ? "" : s); };
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function sg(v) { return (v > 0 ? "+" : "") + v; }

  function st(v) {
    return v >= 3 ? { k: "Друг", c: "#3fae5a", t: "ok" } : v <= -3 ? { k: "Враг", c: "#d6453d", t: "bad" } : { k: "Нейтрал", c: "#d9b13b", t: "mid" };
  }
  /* итог оценок: голос главы ×3, одиночная оценка ослаблена (доверие растёт с числом голосов) */
  function agg(list, owner) {
    var sw = 0, sv = 0;
    list.forEach(function (x) { var w = x.r === owner ? 3 : 1; sw += w; sv += x.v * w; });
    return sw ? Math.round(sv / (sw + 1)) : 0;
  }
  /* репутация человека (target, состоит в targetFid) в группировке F (id=fid) */
  function repIn(F, fid, targetFid, list) {
    var raw = agg(list, F && F.ownerUid), v;
    if (targetFid && targetFid === fid) v = clamp(raw + 2, -10, 10); // участник: полная шкала
    else {
      v = clamp(raw, -10, 6); // без вступления — максимум 6 полос
      if (targetFid) {
        var rl = F && F.relations && F.relations[targetFid], r = rl ? W.relV(rl) : 0;
        if (r <= -8) v = Math.min(v, -4); else if (r <= -4) v = Math.min(v, 0); else if (r >= 4) v = Math.min(6, v + 1);
      }
    }
    return { v: v, raw: raw, n: list.length };
  }

  /* ---- подписка на оценки моей группировки (заменяет старые people) ---- */
  function unwatch() {
    if (S.vUn) { S.vUn(); S.vUn = null; } if (S.lUn) { S.lUn(); S.lUn = null; }
    S.votes = {}; S.legacy = {}; S.facId = null;
  }
  function rebuild() {
    var o = {};
    Object.keys(S.legacy).forEach(function (k) { o[k] = S.legacy[k]; });
    var me = W.user ? W.user.uid : "";
    Object.keys(S.votes).forEach(function (t) {
      var l = S.votes[t], mine = null, nm = "";
      l.forEach(function (x) { if (x.r === me) mine = x.v; if (x.n) nm = x.n; });
      o[t] = { v: agg(l, S.fac ? S.fac.ownerUid : ""), mine: mine, n: l.length, name: nm || (S.legacy[t] && S.legacy[t].name) || "?" };
    });
    W.fpeople = o;
    if (W.renderOthers) W.renderOthers();
    if (W.renderNearby) W.renderNearby();
    if (W.renderPeople) W.renderPeople();
  }
  function watch(fid) {
    unwatch();
    if (!fid || !W.user) { W.fpeople = {}; return; }
    S.facId = fid;
    var ref = W.db.collection("factions").doc(fid);
    S.vUn = ref.collection("votes").onSnapshot(function (sn) {
      S.votes = {};
      sn.forEach(function (d) { var x = d.data(); (S.votes[x.t] = S.votes[x.t] || []).push({ r: x.r, v: x.v, n: x.n }); });
      rebuild();
    }, function () { });
    S.lUn = ref.collection("people").onSnapshot(function (sn) {
      S.legacy = {}; sn.forEach(function (d) { S.legacy[d.id] = d.data(); }); rebuild();
    }, function () { });
  }
  function setMyFac(id, f) { S.fac = f; if (S.facId === id) rebuild(); }
  function vote(uid, name, v) {
    if (!S.facId || !W.user) return;
    var me = W.user.uid;
    var l = (S.votes[uid] = S.votes[uid] || []).filter(function (x) { return x.r !== me; });
    l.push({ r: me, v: v, n: name }); S.votes[uid] = l; rebuild();
    W.db.collection("factions").doc(S.facId).collection("votes").doc(me + "_" + uid)
      .set({ r: me, t: uid, v: v, n: String(name || "?").slice(0, 24), ts: Date.now() })
      .catch(function () { W.toast("Не удалось сохранить (нужна связь)."); });
  }
  function unvote(uid) {
    if (!S.facId || !W.user) return;
    var me = W.user.uid, ref = W.db.collection("factions").doc(S.facId);
    S.votes[uid] = (S.votes[uid] || []).filter(function (x) { return x.r !== me; });
    if (!S.votes[uid].length) delete S.votes[uid];
    delete S.legacy[uid]; rebuild();
    ref.collection("votes").doc(me + "_" + uid).delete().catch(function () { });
    ref.collection("people").doc(uid).delete().catch(function () { });
  }

  /* ---- слой 2: авто-отношение по группировкам (для точек на карте) ---- */
  function auto(id) {
    var o = W.others && W.others[id];
    if (!o || !o.fid) return 0;
    if (W.prof && o.fid === W.prof.factionName) return 5;
    var rel = S.fac && S.fac.relations; if (!rel) return 0;
    var ks = Object.keys(rel);
    for (var i = 0; i < ks.length; i++) if (rel[ks[i]].n === o.fid) return Math.round(W.relV(rel[ks[i]]) * 0.6);
    return 0;
  }

  /* ---- слой 3: ранги торговцев ---- */
  function rank(v) {
    v = clamp(Math.round(v), -200, 200);
    if (v >= 150) return { n: "Деловой партнёр", m: 0, ok: 1, c: "#3fae5a", d: "товары по себестоимости, лучший ассортимент" };
    if (v >= 100) return { n: "VIP-клиент", m: 5, ok: 1, c: "#3fae5a", d: "высокий шанс редких товаров" };
    if (v >= 50) return { n: "Надёжный", m: 10, ok: 1, c: "#3fae5a", d: "шанс редких товаров около 50%" };
    if (v > 0) return { n: "Хороший клиент", m: Math.round(20 - 5 * v / 50), ok: 1, c: "#6fb86f", d: "наценка снижается с 20% до 15%" };
    if (v === 0) return { n: "Незнакомец", m: 20, ok: 1, c: "#d9b13b", d: "стартовое состояние" };
    if (v > -50) return { n: "Плохой клиент", m: Math.round(20 + 15 * (-v) / 50), ok: 1, c: "#d9b13b", d: "наценка растёт до 35%" };
    if (v > -100) return { n: "Ненадёжный", m: Math.round(35 + 5 * (-v - 50) / 50), ok: 1, c: "#d6453d", d: "только задания «на отношение»" };
    if (v > -150) return { n: "Чёрный список", m: null, ok: 0, c: "#d6453d", d: "торговля и задания недоступны" };
    return { n: "Мишень", m: null, ok: 0, c: "#d6453d", d: "торговец вправе объявить награду за голову" };
  }
  function spentTo(T, C) {
    return W.db.collection("transfers").where("from", "==", C).where("to", "==", T).limit(300).get().then(function (s) {
      var sum = 0; s.forEach(function (d) { var x = d.data(); if (x.type === "send" && typeof x.amount === "number") sum += x.amount; });
      return sum;
    }).catch(function () { return 0; });
  }
  function tRank(T, C) {
    var a = W.db.collection("traders").doc(T).collection("ranks").doc(C).get().then(function (s) { return s.exists ? (s.data().v | 0) : 0; }).catch(function () { return 0; });
    return Promise.all([a, spentTo(T, C)]).then(function (r) {
      var bonus = Math.min(100, Math.floor(r[1] / PER));
      return { adj: r[0], spent: r[1], bonus: bonus, v: clamp(r[0] + bonus, -200, 200) };
    });
  }
  function rankLine(r) {
    var k = rank(r.v);
    return '<span style="color:' + k.c + '"><b>' + E(k.n) + '</b></span> · ' + sg(r.v) + ' из ±200 · ' + (k.ok ? 'наценка ' + k.m + '%' : 'торговля закрыта') + '<br><span class="dim" style="font-size:12px">' + E(k.d) + (r.spent ? ' · потрачено у него ' + W.fmtM(r.spent) : '') + '</span>';
  }

  /* ---- интерфейс ---- */
  function css() {
    if (G("repcss")) return;
    var s = document.createElement("style"); s.id = "repcss";
    s.textContent = ".rpb{display:flex;gap:2px;margin:6px 0 2px}.rpb i{flex:1;height:10px;background:#2a2d38}.rpb i.g{background:#3fae5a}.rpb i.r{background:#d6453d}.rpb i.y{background:#d9b13b}" +
      ".rpr{display:flex;justify-content:space-between;align-items:center;gap:8px}.rpn{font-weight:600}.rpt{font:11px var(--mono);padding:1px 7px;border:1px solid}" +
      ".rpt.ok{color:#3fae5a}.rpt.bad{color:#d6453d}.rpt.mid{color:#d9b13b}.rps{font-size:12px;color:var(--dim);margin-top:2px}.rpbtn{padding:4px 8px;margin:4px 4px 0 0}";
    document.head.appendChild(s);
  }
  function bar(v) {
    var n = Math.min(10, Math.abs(v)), c = v < 0 ? "r" : v > 0 ? "g" : "y", h = "";
    for (var i = 0; i < 10; i++) h += '<i' + ((n > i || (v === 0 && i === 0)) ? ' class="' + c + '"' : '') + '></i>';
    return '<div class="rpb">' + h + '</div>';
  }
  function row(name, v, note, extra) {
    var s = st(v);
    return '<div class="card"' + (extra || '') + '><div class="rpr"><span class="rpn">' + E(name) + '</span><span class="rpt ' + s.t + '">' + s.k + ' ' + sg(v) + '</span></div>' + bar(v) + '<div class="rps">' + note + '</div></div>';
  }

  function render(el) {
    if (!el || !W.user) return;
    css();
    var me = W.user.uid;
    el.innerHTML = '<div class="sec">Общая репутация</div><div id="rpTop" class="card dim">Считаем…</div>' +
      '<div class="sec">Репутация у группировок</div><div id="rpFac" class="dim">Загрузка…</div>' +
      '<div class="sec">Личные отношения</div><div id="rpPers"></div>' +
      '<div class="sec">Торговцы и услуги</div><div id="rpTr" class="dim">Загрузка…</div>' +
      '<div class="sec">Я — торговец</div><div id="rpMe"></div>' +
      '<div class="sec">Как это работает</div><div class="card dim" style="font-size:12px;line-height:1.5">' +
      '<b>Группировки.</b> Участники группировки оценивают людей (карточка человека на карте или в чатах → «Оценка группировки»). Итог — среднее по голосам, голос главы весит втрое. Статусы: <span style="color:#3fae5a">Друг</span> (от +3), <span style="color:#d9b13b">Нейтрал</span>, <span style="color:#d6453d">Враг</span> (от −3). Без вступления можно набрать максимум 6 полос из 10, участнику группировки доступна вся шкала. Если ваша группировка в вражде с другой — у вражеской вы в лучшем случае нейтрал.<br>' +
      '<b>Личное отношение.</b> Ваша явная оценка человека главнее. Если её нет, отношение считается само: из репутации человека в вашей группировке, отношений группировок и ваших переводов ему.<br>' +
      '<b>Торговцы.</b> Ранг от −200 до +200: +1 за каждые ' + PER + ' потраченных у торговца, плюс очки, которые он сам даёт за задания (+2 обычное, +3…+5 особое) и штрафы. Чем выше ранг, тем ниже наценка; ниже −100 торговля закрыта.</div>';

    /* личные связи */
    var mk = W.marks || {}, ids = Object.keys(mk).filter(function (k) { return mk[k] !== 0; });
    var fr = ids.filter(function (k) { return mk[k] > 0; }).length, en = ids.filter(function (k) { return mk[k] < 0; }).length;
    var pers = '<div class="card"><div class="rpr"><span>Друзей: <b style="color:#3fae5a">' + fr + '</b></span><span>Врагов: <b style="color:#d6453d">' + en + '</b></span></div></div>';
    pers += ids.sort(function (a, b) { return mk[b] - mk[a]; }).slice(0, 12).map(function (k) {
      var o = (W.others && W.others[k]) || {}, nm = o.name || (W.fpeople && W.fpeople[k] && W.fpeople[k].name) || "Сталкер ···" + k.slice(-4);
      return row(nm, mk[k], E(W.lvLabel(mk[k])) + (o.fid ? ' · ' + E(o.fid) : ''), ' data-ru="' + E(k) + '"');
    }).join("");
    G("rpPers").innerHTML = pers + (ids.length ? '' : '<div class="dim" style="font-size:12px">Оцените людей в их карточках — они появятся здесь.</div>');
    Array.prototype.forEach.call(G("rpPers").querySelectorAll("[data-ru]"), function (c) { c.onclick = function () { W.userSheet(c.getAttribute("data-ru")); }; });

    /* слой 1 */
    var myF = W.prof.factionId || null;
    W.db.collection("factions").where("hidden", "==", false).limit(30).get().then(function (s) {
      var a = s.docs.map(function (d) { return Object.assign({ id: d.id }, d.data()); });
      if (myF && !a.some(function (x) { return x.id === myF; })) {
        return W.db.collection("factions").doc(myF).get().then(function (d) { if (d.exists) a.push(Object.assign({ id: d.id }, d.data())); return a; }).catch(function () { return a; });
      }
      return a;
    }).then(function (a) {
      return Promise.all(a.map(function (f) {
        return W.db.collection("factions").doc(f.id).collection("votes").where("t", "==", me).get().then(function (s) {
          var l = []; s.forEach(function (d) { var x = d.data(); l.push({ r: x.r, v: x.v }); }); return l;
        }).catch(function () { return []; }).then(function (l) { return { f: f, r: repIn(f, f.id, myF, l) }; });
      }));
    }).then(function (rs) {
      if (!G("rpFac")) return;
      rs.sort(function (x, y) { return (x.f.id === myF ? -1 : 0) - (y.f.id === myF ? -1 : 0) || y.r.v - x.r.v; });
      var sum = 0, cnt = 0;
      rs.forEach(function (x) { if (x.r.n || x.f.id === myF) { sum += x.r.v; cnt++; } });
      var tot = cnt ? Math.round(sum / cnt) : 0, ts = st(tot);
      G("rpTop").className = "card"; G("rpTop").innerHTML = '<div class="rpr"><span class="rpn" style="color:' + ts.c + '">' + ts.k + '</span><span>' + sg(tot) + ' из ±10</span></div>' + bar(tot) + '<div class="rps">' + (cnt ? 'по ' + cnt + ' группировкам, где вас оценили' : 'Пока вас никто не оценил. Участвуйте в жизни группировок, помогайте людям.') + '</div>';
      G("rpFac").className = "";
      G("rpFac").innerHTML = rs.map(function (x) {
        var mine = x.f.id === myF, note;
        if (mine) note = 'ваша группировка · оценок: ' + x.r.n;
        else { note = 'оценок: ' + x.r.n + (x.r.v >= 6 ? ' · без вступления это максимум (6 из 10)' : ''); if (myF && x.r.v <= 0 && x.r.raw > x.r.v) note += ' · ограничено враждой с вашей группировкой'; }
        return row('«' + x.f.name + '»' + (mine ? ' ★' : ''), x.r.v, note);
      }).join("") || '<div class="dim">Группировок пока нет.</div>';
    }).catch(function () { if (G("rpFac")) G("rpFac").textContent = "Недоступно (нет связи)."; });

    /* слой 3 */
    W.db.collection("profiles").where("trader", "==", true).limit(15).get().then(function (s) {
      var ts = s.docs.filter(function (d) { return d.id !== me; });
      return Promise.all(ts.map(function (d) { return tRank(d.id, me).then(function (r) { return { id: d.id, p: d.data(), r: r }; }); }));
    }).then(function (a) {
      if (!G("rpTr")) return;
      G("rpTr").className = "";
      G("rpTr").innerHTML = a.map(function (x) {
        var k = rank(x.r.v);
        return '<div class="card" data-tu="' + E(x.id) + '"><div class="rpr"><span class="rpn">' + E(x.p.callsign || "Торговец") + '</span><span class="rpt" style="color:' + k.c + ';border-color:' + k.c + '">' + E(k.n) + '</span></div><div class="rps">' + E(x.p.shop || "") + '</div><div class="rps">' + sg(x.r.v) + ' · ' + (k.ok ? 'наценка ' + k.m + '%' : 'торговля закрыта') + '</div></div>';
      }).join("") || '<div class="dim">Торговцев пока нет. Любой может стать им ниже.</div>';
      Array.prototype.forEach.call(G("rpTr").querySelectorAll("[data-tu]"), function (c) { c.onclick = function () { W.userSheet(c.getAttribute("data-tu")); }; });
    }).catch(function () { if (G("rpTr")) G("rpTr").textContent = "Недоступно (нет связи)."; });

    meTrader();
  }

  function meTrader() {
    var box = G("rpMe"); if (!box) return;
    var me = W.user.uid, on = !!W.prof.trader;
    box.innerHTML = '<div class="card"><label style="flex-direction:row;align-items:center;gap:8px;color:var(--text)"><input type="checkbox" id="rpOn" style="width:auto"' + (on ? ' checked' : '') + '> Я торговец / оказываю услуги</label>' +
      '<div id="rpMeBody"' + (on ? '' : ' hidden') + '><label style="margin-top:8px">Чем торгуете<input id="rpShop" maxlength="80" value="' + E(W.prof.shop || "") + '"></label><button class="btn" id="rpSv" type="button">Сохранить</button>' +
      '<div class="sec">Мои клиенты</div><div id="rpCl" class="dim">Загрузка…</div></div></div>';
    function save(extra) {
      var d = Object.assign({ trader: !!W.prof.trader, shop: W.prof.shop || "" }, extra || {});
      W.prof.trader = d.trader; W.prof.shop = d.shop; W.saveProf();
      W.db.collection("profiles").doc(me).set({ trader: d.trader, shop: d.shop }, { merge: true }).then(function () { W.toast("Сохранено"); }).catch(function () { W.toast("Не удалось сохранить"); });
    }
    G("rpOn").onchange = function () { W.prof.trader = G("rpOn").checked; G("rpMeBody").hidden = !W.prof.trader; save(); if (W.prof.trader) clients(); };
    G("rpSv").onclick = function () { W.prof.shop = G("rpShop").value.trim().slice(0, 80); save(); };
    if (on) clients();
    function clients() {
      W.db.collection("traders").doc(me).collection("ranks").limit(60).get().then(function (s) {
        var el = G("rpCl"); if (!el) return; el.className = "";
        el.innerHTML = s.docs.map(function (d) { var x = d.data(), k = rank(x.v | 0); return '<div class="card" data-cu="' + E(d.id) + '"><div class="rpr"><span class="rpn">' + E(x.n || "Клиент") + '</span><span class="rpt" style="color:' + k.c + ';border-color:' + k.c + '">' + E(k.n) + '</span></div><div class="rps">' + sg(x.v | 0) + ' (ваши очки; траты клиента добавляются сами)</div></div>'; }).join("") || '<div class="dim" style="font-size:12px">Оценивайте клиентов в их карточке: +2 за обычный заказ, +5 за особый, штрафы.</div>';
        Array.prototype.forEach.call(el.querySelectorAll("[data-cu]"), function (c) { c.onclick = function () { W.userSheet(c.getAttribute("data-cu")); }; });
      }).catch(function () { var el = G("rpCl"); if (el) el.textContent = "Недоступно"; });
    }
  }

  /* ---- блок в карточке человека ---- */
  function sheetExtra(uid, p, name, host) {
    if (!host || !W.user || uid === W.user.uid) return;
    css();
    var me = W.user.uid, myF = W.prof.factionId || null, out = [];
    host.innerHTML = '<div class="dim" style="font-size:12px">Считаем репутацию…</div>';
    var fp = myF ? Promise.all([
      W.db.collection("factions").doc(myF).get().then(function (d) { return d.exists ? d.data() : null; }).catch(function () { return null; }),
      W.db.collection("factions").doc(myF).collection("votes").where("t", "==", uid).get().then(function (s) { var l = []; s.forEach(function (d) { var x = d.data(); l.push({ r: x.r, v: x.v }); }); return l; }).catch(function () { return []; })
    ]) : Promise.resolve([null, []]);
    Promise.all([fp, spentTo(uid, me), p.trader ? tRank(uid, me) : Promise.resolve(null), W.prof.trader ? tRank(me, uid) : Promise.resolve(null)]).then(function (r) {
      if (!host.isConnected) return;
      var F = r[0][0], list = r[0][1], gift = r[1], tr = r[2], cust = r[3];
      var repV = 0, relv = 0;
      if (F) {
        var x = repIn(F, myF, p.factionId || null, list); repV = x.v;
        out.push('<div class="rsh">Репутация в «' + E(W.prof.factionName) + '»</div>' + row(name, repV, 'оценок: ' + x.n));
        if (p.factionId && p.factionId !== myF && F.relations && F.relations[p.factionId]) relv = W.relV(F.relations[p.factionId]);
        else if (p.factionId && p.factionId === myF) relv = 6;
      }
      var gb = Math.min(3, Math.floor(gift / 200));
      var au = clamp(Math.round(0.5 * repV + 0.3 * relv + gb), -10, 10);
      var ex = W.marks && W.marks[uid] != null;
      out.push('<div class="rsh">Авто-отношение</div><div class="card"><div class="rpr"><span>' + sg(au) + ' · ' + E(W.lvLabel(au)) + '</span><span class="rpt ' + st(au).t + '">' + st(au).k + '</span></div><div class="rps">репутация ×0.5 + отношение группировок ×0.3 + ваши переводы ему (' + sg(gb) + ')' + (ex ? ' · ваша явная оценка перекрывает авто' : '') + '</div></div>');
      if (tr) out.push('<div class="rsh">Ваш ранг у торговца «' + E(name) + '»</div><div class="card">' + rankLine(tr) + '</div>');
      if (cust) {
        out.push('<div class="rsh">Вы торговец: ранг клиента</div><div class="card"><div id="rpCust">' + rankLine(cust) + '</div>' +
          '<button class="btn rpbtn" data-d="2" type="button">+2 заказ</button><button class="btn rpbtn" data-d="5" type="button">+5 особый</button><button class="btn rpbtn" data-d="-10" type="button">−10 штраф</button><button class="btn dng rpbtn" data-d="bl" type="button">Чёрный список</button><button class="btn rpbtn" data-d="0" type="button">Сброс</button></div>');
      }
      host.innerHTML = out.join("");
      if (cust) {
        var cur = cust;
        Array.prototype.forEach.call(host.querySelectorAll("[data-d]"), function (b) {
          b.onclick = function () {
            var d = b.getAttribute("data-d"), adj;
            if (d === "bl") adj = -120 - cur.bonus; else if (d === "0") adj = 0; else adj = cur.adj + (+d);
            adj = clamp(adj, -200, 200);
            W.db.collection("traders").doc(me).collection("ranks").doc(uid).set({ v: adj, n: String(name || "Клиент").slice(0, 24), ts: Date.now() }).then(function () {
              cur = { adj: adj, spent: cur.spent, bonus: cur.bonus, v: clamp(adj + cur.bonus, -200, 200) };
              var e = G("rpCust"); if (e) e.innerHTML = rankLine(cur);
            }).catch(function () { W.toast("Не удалось сохранить"); });
          };
        });
      }
    }).catch(function () { if (host.isConnected) host.innerHTML = ""; });
  }

  W.REP = { render: render, watch: watch, unwatch: unwatch, setMyFac: setMyFac, vote: vote, unvote: unvote, auto: auto, sheetExtra: sheetExtra, agg: agg, repIn: repIn, rank: rank, st: st, tRank: tRank };
})();
