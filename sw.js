// Меняйте номер версии при каждом обновлении сайта
var V="terminal-v4";
var SHELL=["./","index.html","manifest.json","firebase-config.js","icon-192.png","icon-512.png"];
self.addEventListener("install",function(e){e.waitUntil(caches.open(V).then(function(c){return c.addAll(SHELL)}).then(function(){return self.skipWaiting()}))});
self.addEventListener("activate",function(e){e.waitUntil(caches.keys().then(function(k){return Promise.all(k.filter(function(x){return x!==V}).map(function(x){return caches.delete(x)}))}).then(function(){return self.clients.claim()}))});
self.addEventListener("fetch",function(e){
  var r=e.request;if(r.method!=="GET")return;
  var u=new URL(r.url);
  if(u.pathname.slice(-4)===".apk")return;
  // Кэшируем сайт, библиотеки, шрифты и просмотренные плитки карты. Запросы к базе идут напрямую.
  var h=u.hostname;
  var ok=u.origin===location.origin||h==="www.gstatic.com"||h==="cdnjs.cloudflare.com"||h==="fonts.googleapis.com"||h==="fonts.gstatic.com"||h==="tile.openstreetmap.org"||h==="server.arcgisonline.com";
  if(!ok)return;
  e.respondWith(fetch(r).then(function(res){
    if(res&&(res.ok||res.type==="opaque")){var cp=res.clone();caches.open(V).then(function(c){c.put(r,cp)})}
    return res;
  }).catch(function(){return caches.match(r).then(function(m){return m||caches.match("index.html")})}));
});
