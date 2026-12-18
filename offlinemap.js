/* PDA-Contact: карта без интернета.
   Векторная карта лежит в приложении (файлы *.pmtiles). Рисует её protomaps-leaflet прямо на телефоне,
   поэтому нет ожидания плиток из сети, нет мерцания и зависаний. Если в приложении карты нет
   (сайт, старая сборка) или она не открылась, остаются обычные онлайн-плитки. */
(function () {
  var O = window.OMap = { ready: false, layers: [], cities: [], dataMax: 0, detail: true, mode: "", map: null, osm: null, sat: null };
  function plugin() { return window.Capacitor && window.Capacitor.Plugins ? window.Capacitor.Plugins.OfflineMap : null; }
  function b64(s) {
    var bin = atob(s), n = bin.length, u = new Uint8Array(n);
    for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i);
    return u.buffer;
  }
  function source(name, read) {
    return {
      getKey: function () { return "asset:" + name; },
      getBytes: function (off, len) {
        return read({ file: name, offset: off, length: len }).then(function (r) { return { data: b64((r && r.data) || "") }; });
      }
    };
  }
  O.source = source;

  // можно ли ожидать офлайн-карту: тогда онлайн-плитки сразу не включаем
  O.possible = function () {
    return !!(plugin() && typeof protomapsL !== "undefined" && typeof pmtiles !== "undefined");
  };

  function mkLayer(x, city) {
    var o = {
      url: x.pm, flavor: "dark", lang: "ru", maxDataZoom: x.h.maxZoom, maxZoom: 20,
      attribution: "© OpenStreetMap, Protomaps", tileDelay: 0
    };
    if (city) { o.bounds = [[x.h.minLat, x.h.minLon], [x.h.maxLat, x.h.maxLon]]; o.zIndex = 3; } else o.zIndex = 2;
    return protomapsL.leafletLayer(o);
  }

  // files: [{name, pm}] ; read: функция чтения куска файла (по умолчанию через плагин)
  O.setupFrom = function (map, osm, sat, files) {
    O.map = map; O.osm = osm; O.sat = sat;
    return Promise.all(files.map(function (f) { return f.pm.getHeader().then(function (h) { f.h = h; return f; }); })).then(function (arr) {
      var base = arr.filter(function (x) { return /^base\./.test(x.name); })[0] || null;
      if (!base) { arr.sort(function (a, b) { return (a.h.maxZoom - b.h.maxZoom); }); base = arr[0]; }
      if (!base) return false;
      O.baseLayer = mkLayer(base, false);
      O.dataMax = base.h.maxZoom;
      O.cities = arr.filter(function (x) { return x !== base; }).map(function (x) {
        return { layer: mkLayer(x, true), b: L.latLngBounds([x.h.minLat, x.h.minLon], [x.h.maxLat, x.h.maxLon]), max: x.h.maxZoom };
      });
      O.ready = true;
      map.on("zoomend moveend", O.refresh);
      window.addEventListener("online", O.refresh); window.addEventListener("offline", O.refresh);
      O.refresh();
      return true;
    });
  };

  O.setup = function (map, osm, sat) {
    var p = plugin();
    if (!p || typeof protomapsL === "undefined" || typeof pmtiles === "undefined") return Promise.resolve(false);
    return p.list().then(function (r) {
      var list = (r && r.files) || [];
      if (!list.length) return false;
      var files = list.map(function (f) { return { name: f.name, pm: new pmtiles.PMTiles(source(f.name, function (a) { return p.read(a); })) }; });
      return O.setupFrom(map, osm, sat, files);
    }).catch(function () { return false; });
  };

  function inCity(c, z) {
    for (var i = 0; i < O.cities.length; i++) if (O.cities[i].b.contains(c) && z <= O.cities[i].max + 4) return O.cities[i];
    return null;
  }
  function put(l, on) { if (!l) return; var has = O.map.hasLayer(l); if (on && !has) l.addTo(O.map); else if (!on && has) O.map.removeLayer(l); }

  // решает, что показывать: спутник, векторную карту из приложения или онлайн-схему (детали вблизи)
  O.refresh = function () {
    if (!O.ready || !O.map) return;
    var map = O.map, z = map.getZoom(), c = map.getCenter();
    var wantSat = !!window.satOn;
    var city = inCity(c, z);
    var raster = !wantSat && O.detail && navigator.onLine && z > O.dataMax + 1 && !city;
    put(O.sat, wantSat);
    put(O.osm, raster);
    put(O.baseLayer, !wantSat && !raster);
    O.cities.forEach(function (x) { put(x.layer, !wantSat && !raster); });
    O.mode = wantSat ? "спутник (сеть)" : raster ? "схема из сети" : "карта из приложения";
    if (window.PG) PG.hud();
  };
  O.status = function () { return "Карта: " + O.mode; };
})();
