/* PDA-Contact: собственная координатная сетка (оси X/Y в метрах от нулевой точки).
   Проекция: азимутальная равнопромежуточная с центром в нулевой точке:
   расстояния и направления от неё точны, рядом с ней искажения ничтожны.
   Нулевую точку задаёт администратор (хранится в Firestore: settings/grid). */
(function () {
  var R = 6371008.8, D = Math.PI / 180;
  var PG = window.PG = { o: { lat: 55.7558, lon: 37.6173, name: "Нулевая точка" }, show: true, layer: null, mk: null };
  var s0, c0;
  function prep() { s0 = Math.sin(PG.o.lat * D); c0 = Math.cos(PG.o.lat * D); }
  prep();

  PG.setOrigin = function (o) {
    if (!o || typeof o.lat !== "number" || typeof o.lon !== "number") return;
    PG.o = { lat: o.lat, lon: o.lon, name: o.name || "Нулевая точка" };
    prep();
    if (PG.layer && PG.layer.redraw) PG.layer.redraw();
    PG.markOrigin(); PG.hud();
  };

  // широта/долгота -> метры сетки
  PG.toXY = function (lat, lon) {
    var p = lat * D, dl = (lon - PG.o.lon) * D, sp = Math.sin(p), cp = Math.cos(p), cd = Math.cos(dl);
    var cc = s0 * sp + c0 * cp * cd; cc = Math.max(-1, Math.min(1, cc));
    var c = Math.acos(cc);
    var k = c < 1e-9 ? 1 : c / Math.sin(c);
    return { x: R * k * cp * Math.sin(dl), y: R * k * (c0 * sp - s0 * cp * cd) };
  };
  // метры сетки -> широта/долгота
  PG.toLL = function (x, y) {
    var rho = Math.hypot(x, y);
    if (rho < 1e-6) return { lat: PG.o.lat, lon: PG.o.lon };
    var c = rho / R, sc = Math.sin(c), cc = Math.cos(c);
    var lat = Math.asin(Math.max(-1, Math.min(1, cc * s0 + y * sc * c0 / rho)));
    var lon = PG.o.lon * D + Math.atan2(x * sc, rho * c0 * cc - y * s0 * sc);
    return { lat: lat / D, lon: ((lon / D + 540) % 360) - 180 };
  };
  function hav(a, b) {
    var dl = (b.lat - a.lat) * D, dn = (b.lon - a.lon) * D;
    var x = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.sin(dn / 2) * Math.sin(dn / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  PG.hav = hav;
  // расстояние в метрах: в пределах 150 км от нулевой точки считается прямо по сетке, дальше по сфере
  PG.dist = function (a, b) {
    var pa = PG.toXY(a.lat, a.lon), pb = PG.toXY(b.lat, b.lon);
    if (Math.hypot(pa.x, pa.y) < 150000 && Math.hypot(pb.x, pb.y) < 150000) return Math.hypot(pb.x - pa.x, pb.y - pa.y);
    return hav(a, b);
  };
  // азимут от a к b, градусы по часовой от севера
  PG.bearing = function (a, b) {
    var f1 = a.lat * D, f2 = b.lat * D, dl = (b.lon - a.lon) * D;
    var y = Math.sin(dl) * Math.cos(f2), x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
    return (Math.atan2(y, x) / D + 360) % 360;
  };
  var DIRS = ["С", "СВ", "В", "ЮВ", "Ю", "ЮЗ", "З", "СЗ"];
  PG.dir = function (deg) { return DIRS[Math.round(deg / 45) % 8]; };
  PG.fmt = function (p) {
    var q = PG.toXY(p.lat, p.lon);
    return "X " + Math.round(q.x) + " · Y " + Math.round(q.y);
  };
  // разбор «X 1200 Y -300», «1200 -300», «1200;-300», «x=1200, y=-300»
  PG.parse = function (str) {
    var n = String(str || "").replace(/,/g, ".").match(/-?\d+(?:\.\d+)?/g);
    if (!n || n.length < 2) return null;
    return { x: parseFloat(n[0]), y: parseFloat(n[1]) };
  };
  PG.cell = function (p, size) {
    var q = PG.toXY(p.lat, p.lon);
    return [Math.floor(q.x / size), Math.floor(q.y / size)];
  };

  /* ---------- сетка на карте ---------- */
  var STEPS = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000];
  function stepFor(map, lat) {
    var mpp = 40075016.686 * Math.cos(Math.min(85, Math.abs(lat)) * D) / (256 * Math.pow(2, map.getZoom()));
    var want = mpp * 120;
    for (var i = 0; i < STEPS.length; i++) if (STEPS[i] >= want) return STEPS[i];
    return STEPS[STEPS.length - 1];
  }
  function lab(v) { return Math.abs(v) >= 1000 ? (v / 1000) + " км" : v + " м"; }

  PG.makeLayer = function () {
    var G = L.GridLayer.extend({
      createTile: function (coords) {
        var map = this._map, size = this.getTileSize(), cv = document.createElement("canvas");
        cv.width = size.x; cv.height = size.y;
        if (!map || !PG.show) return cv;
        var g = cv.getContext("2d"), nw = coords.scaleBy(size), z = coords.z;
        var step = stepFor(map, map.getCenter().lat);
        var cn = [[0, 0], [size.x, 0], [0, size.y], [size.x, size.y], [size.x / 2, size.y / 2]].map(function (o) {
          var ll = map.unproject(nw.add(L.point(o[0], o[1])), z), q = PG.toXY(ll.lat, ll.lng);
          return q;
        });
        var xs = cn.map(function (q) { return q.x; }), ys = cn.map(function (q) { return q.y; });
        var pad = step * .5, x0 = Math.min.apply(0, xs) - pad, x1 = Math.max.apply(0, xs) + pad, y0 = Math.min.apply(0, ys) - pad, y1 = Math.max.apply(0, ys) + pad;
        function pt(x, y) { var ll = PG.toLL(x, y); return map.project(L.latLng(ll.lat, ll.lon), z).subtract(nw); }
        function line(a, b, n) { g.beginPath(); for (var i = 0; i <= n; i++) { var p = pt(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n); i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); } g.stroke(); }
        g.font = "11px sans-serif"; g.textBaseline = "top";
        var kx0 = Math.ceil(x0 / step), kx1 = Math.floor(x1 / step), ky0 = Math.ceil(y0 / step), ky1 = Math.floor(y1 / step);
        if (kx1 - kx0 > 60 || ky1 - ky0 > 60) return cv;
        for (var i = kx0; i <= kx1; i++) {
          var x = i * step, major = i % 5 === 0, axis = i === 0;
          g.lineWidth = axis ? 2 : major ? 1.2 : .7;
          g.strokeStyle = axis ? "rgba(214,69,61,.9)" : major ? "rgba(230,194,41,.55)" : "rgba(230,194,41,.28)";
          line([x, y0], [x, y1], 8);
          if (major || axis || step >= 1000) { var p = pt(x, (y0 + y1) / 2); g.fillStyle = axis ? "rgba(255,150,140,.95)" : "rgba(240,215,120,.9)"; g.fillText((axis ? "X 0" : "X " + lab(x)), p.x + 3, 3); }
        }
        for (var j = ky0; j <= ky1; j++) {
          var y = j * step, majorY = j % 5 === 0, axisY = j === 0;
          g.lineWidth = axisY ? 2 : majorY ? 1.2 : .7;
          g.strokeStyle = axisY ? "rgba(63,174,90,.95)" : majorY ? "rgba(230,194,41,.55)" : "rgba(230,194,41,.28)";
          line([x0, y], [x1, y], 8);
          if (majorY || axisY || step >= 1000) { var q = pt((x0 + x1) / 2, y); g.fillStyle = axisY ? "rgba(140,230,160,.95)" : "rgba(240,215,120,.9)"; g.fillText((axisY ? "Y 0" : "Y " + lab(y)), 3, q.y + 2); }
        }
        return cv;
      }
    });
    return new G({ tileSize: 256, zIndex: 450, updateWhenIdle: false, keepBuffer: 2, pane: "overlayPane" });
  };

  PG.markOrigin = function () {
    if (!window.map || !window.L) return;
    var ll = [PG.o.lat, PG.o.lon];
    if (!PG.mk) {
      PG.mk = L.circleMarker(ll, { radius: 6, color: "#d6453d", weight: 2, fillColor: "#15171a", fillOpacity: 1, interactive: false });
    } else PG.mk.setLatLng(ll);
    if (PG.show) { if (!map.hasLayer(PG.mk)) PG.mk.addTo(map); } else if (map.hasLayer(PG.mk)) map.removeLayer(PG.mk);
  };

  PG.apply = function () {
    if (!window.map || !window.L) return;
    if (!PG.layer) PG.layer = PG.makeLayer();
    if (PG.show) { if (!map.hasLayer(PG.layer)) PG.layer.addTo(map); } else if (map.hasLayer(PG.layer)) map.removeLayer(PG.layer);
    PG.markOrigin();
    var b = document.getElementById("bGrid"); if (b) b.textContent = PG.show ? "Сетка: вкл" : "Сетка: выкл";
    PG.hud();
  };

  var raf = 0;
  PG.hud = function () {
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      var el = document.getElementById("pgbox"); if (!el || !window.map) return;
      var c = map.getCenter(), h = "Центр: " + PG.fmt({ lat: c.lat, lon: c.lng });
      if (window.pos) h = "Я: " + PG.fmt(window.pos) + "<br>" + h;
      if (window.OMap && OMap.ready) h += "<br>" + OMap.status();
      el.innerHTML = h;
    });
  };

  PG.go = function (x, y) {
    var ll = PG.toLL(x, y);
    map.setView([ll.lat, ll.lon], Math.max(map.getZoom(), 15), { animate: true });
    var m = L.marker([ll.lat, ll.lon]).addTo(map).bindPopup("X " + Math.round(x) + " · Y " + Math.round(y)).openPopup();
    setTimeout(function () { try { map.removeLayer(m); } catch (e) {} }, 120000);
  };

  PG.sheet = function () {
    var c = map.getCenter();
    var adm = window.isAdmin;
    sheet('<h2>Координатная сетка</h2>' +
      '<div class="dim" style="font-size:13px">Оси X (запад-восток) и Y (юг-север) в метрах от нулевой точки «' + esc(PG.o.name) + '». Все расстояния в приложении считаются в этой сетке.</div>' +
      '<div class="sec">Перейти к координатам</div>' +
      '<div class="gap" style="flex-wrap:nowrap"><input id="pgx" inputmode="decimal" placeholder="X, м"><input id="pgy" inputmode="decimal" placeholder="Y, м"><button class="btn" id="pgok" type="button">Перейти</button></div>' +
      '<div class="sec">Где я</div><div class="dim">' + (window.pos ? PG.fmt(window.pos) : "место определяется…") + '</div>' +
      (adm ? '<div class="sec">Администратор</div><div class="gap"><button class="btn" id="pgset" type="button">Нулевая точка здесь (центр карты)</button></div>' : ''), function () {
      $("pgok").onclick = function () {
        var p = PG.parse($("pgx").value + " " + $("pgy").value);
        if (!p) { toast("Введите X и Y числами"); return; }
        closeSheet(); PG.go(p.x, p.y);
      };
      if (adm && $("pgset")) $("pgset").onclick = function () {
        var cc = map.getCenter(), o = { lat: Math.round(cc.lat * 1e6) / 1e6, lon: Math.round(cc.lng * 1e6) / 1e6, name: "Нулевая точка", ts: Date.now() };
        db.collection("settings").doc("grid").set(o).then(function () { toast("Нулевая точка обновлена у всех"); closeSheet(); }).catch(function () { toast("Не удалось сохранить"); });
      };
    });
  };

  var un = null;
  PG.enter = function () {
    var cached = ls("zt_pg"); if (cached) PG.setOrigin(cached);
    PG.show = ls("zt_grid") !== 0;
    PG.apply();
    var gb = document.getElementById("bGrid");
    if (gb) gb.onclick = function () { PG.show = !PG.show; ls("zt_grid", PG.show ? 1 : 0); PG.apply(); };
    var hb = document.getElementById("pgbox"); if (hb) hb.onclick = PG.sheet;
    map.on("move zoomend", PG.hud);
    if (un) un();
    un = db.collection("settings").doc("grid").onSnapshot(function (d) {
      if (d.exists) { var o = d.data(); ls("zt_pg", o); PG.setOrigin(o); }
    }, function () {});
  };
  PG.leave = function () { if (un) { un(); un = null; } };
})();
