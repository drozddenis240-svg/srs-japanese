/* Service worker: приложение открывается без интернета.
   Стратегия «сеть, затем кэш»: онлайн всегда берётся свежая версия файлов (не будет смеси старого и нового),
   офлайн — последняя сохранённая. Запросы к Supabase никогда не кэшируются. */
var VER = 'srs-v13';
var CORE = ['./', 'index.html', 'style.css?v=13', 'app.js?v=13', 'storage.js?v=13', 'config.js', 'manifest.json',
  'data-vocab.js?v=12', 'data-grammar.js?v=12', 'data-images.js?v=12', 'data-map.js?v=12',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
  'img/bg-app.jpg', 'img/bg-app-p.jpg'];
var CDN = 'cdn.jsdelivr.net';

self.addEventListener('install', function(e){
  e.waitUntil(caches.open(VER).then(function(c){
    return Promise.all(CORE.map(function(u){ return c.add(u).catch(function(){}); }));
  }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener('activate', function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k !== VER; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});
function put(req, res){
  if (res && (res.ok || res.type === 'opaque')){ var cp = res.clone(); caches.open(VER).then(function(c){ c.put(req, cp); }); }
  return res;
}
self.addEventListener('fetch', function(e){
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin === self.location.origin){
    e.respondWith(fetch(req).then(function(res){ return put(req, res); }).catch(function(){
      return caches.match(req).then(function(r){
        return r || caches.match(req, {ignoreSearch: true});
      }).then(function(r){
        return r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error());
      });
    }));
    return;
  }
  if (url.hostname === CDN){                      // библиотека Supabase: кэш-сначала, чтобы вход работал и офлайн-кэш был
    e.respondWith(caches.match(req).then(function(r){
      return r || fetch(req).then(function(res){ return put(req, res); });
    }));
  }
  // всё остальное (api supabase.co и т.д.) — напрямую в сеть
});
