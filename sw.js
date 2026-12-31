/* Service worker. Работает в подпапке GitHub Pages (/srs-japanese/): все пути относительные к sw.js.
   Версионирование: поменяли VER (и ?v= у файлов в index.html) — старые кэши удалятся при активации.
   Стратегии:
   • index.html, config.js, manifest.json и прочее без ?v= — «сеть, затем кэш»: онлайн всегда свежее, офлайн — последняя копия;
   • файлы с ?v=… (app, style, storage, kanji*, data-*; data-strokes.js необязателен: если файла нет, он просто не кэшируется) — «кэш, затем сеть»: быстро, а новая версия приходит с новым номером в URL;
   • картинки и иконки — «кэш, затем сеть»;
   • запросы к Supabase (api) никогда не кэшируются, библиотека с cdn.jsdelivr.net и шрифты Google Fonts — кэш-сначала. */
var VER = 'srs-v39';
var CORE = ['./', 'index.html', 'manifest.json', 'config.js',
  'style.css?v=28', 'app.js?v=30', 'storage.js?v=17', 'course.js?v=16', 'player.js?v=17',
  'kanji.js?v=7', 'kanji-world.js?v=5', 'kanji-lesson.js?v=2', 'kanji-write.js?v=1', 'kanji-quiz.js?v=4', 'data-strokes.js?v=1', 'data-kanji.js?v=5',
  'data-vocab.js?v=12', 'data-vocab-meta.js?v=2', 'data-grammar.js?v=13', 'data-images.js?v=12', 'data-map.js?v=12',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png',
  'img/bg-app.jpg', 'img/bg-app-p.jpg'];
var CDN = 'cdn.jsdelivr.net';
var FONTS = {'fonts.googleapis.com': 1, 'fonts.gstatic.com': 1};   // японские шрифты: кэш сначала, чтобы после первого показа работали без сети

self.addEventListener('install', function(e){
  e.waitUntil(caches.open(VER).then(function(c){
    return Promise.all(CORE.map(function(u){ return c.add(new Request(u, {cache: 'reload'})).catch(function(){}); }));
  }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener('activate', function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){ return k !== VER; }).map(function(k){ return caches.delete(k); }));
  }).then(function(){ return self.clients.claim(); }));
});
var RUNTIME_MAX = 200;                 // потолок «лишних» записей кэша (всё, что не входит в CORE)
function absCore(){ return CORE.map(function(u){ return new URL(u, self.registration.scope).href; }); }
function cacheable(req, res){
  if (!res) return false;
  if (res.type === 'opaque'){ var h = new URL(req.url).hostname; return h === CDN || FONTS[h] === 1; }   // у непрозрачных ответов статус не проверить — доверяем только шрифтам и CDN
  return res.status === 200 && (res.type === 'basic' || res.type === 'cors');                           // ошибки (404/500) в кэш не кладём
}
function trim(c){
  var core = absCore();
  return c.keys().then(function(ks){
    var extra = ks.filter(function(r){ return core.indexOf(r.url) < 0; });
    if (extra.length <= RUNTIME_MAX) return;
    return Promise.all(extra.slice(0, extra.length - RUNTIME_MAX).map(function(r){ return c.delete(r); }));
  });
}
function put(req, res){
  if (cacheable(req, res)){
    var cp = res.clone();
    caches.open(VER).then(function(c){ return c.put(req, cp).then(function(){ return trim(c); }); }).catch(function(){});   // нет места или кэш недоступен — живём без записи
  }
  return res;
}
function cacheFirst(req){
  return caches.match(req).then(function(r){
    return r || fetch(req).then(function(res){ return put(req, res); });
  });
}
// индексы озвучки не должны залипать: запрашиваем в обход HTTP-кэша браузера
function freshReq(req){
  return /\/audio\/[^\/]+\.json$/.test(new URL(req.url).pathname) ? new Request(req.url, {cache: 'no-cache', credentials: 'same-origin'}) : req;
}
function fallbackFor(req){
  return caches.match(req).then(function(r){
    return r || caches.match(req, {ignoreSearch: true});
  }).then(function(r){
    return r || (req.mode === 'navigate' ? caches.match('index.html') : Response.error());
  });
}
function networkFirst(req){
  var net = fetch(freshReq(req)).then(function(res){ return put(req, res); });
  net.catch(function(){});
  var slow = new Promise(function(ok){ setTimeout(function(){ caches.match(req).then(function(r){ if (r) ok(r); }); }, 5000); });   // сеть «висит» — отдаём последнюю копию, обновление идёт в фоне
  return Promise.race([net, slow]).then(function(res){
    if (res && !res.ok && res.type !== 'opaque') return caches.match(req).then(function(r){ return r || res; });                   // ошибка сервера: лучше старая рабочая копия
    return res;
  }).catch(function(){ return fallbackFor(req); });
}
self.addEventListener('message', function(e){ if (e.data === 'SKIP_WAITING') self.skipWaiting(); });
self.addEventListener('fetch', function(e){
  var req = e.request;
  if (req.method !== 'GET') return;
  if (req.headers && req.headers.has('range')) return;                      // потоковое аудио (Range) — напрямую в браузер
  var url = new URL(req.url);
  if (url.origin === self.location.origin && /\/audio\//.test(url.pathname) && /\.(mp3|wav|ogg|m4a|webm)$/i.test(url.pathname)) return;   // сами аудиофайлы отдаём браузеру напрямую; индексы (*.json) — как обычно
  if (url.origin === self.location.origin){
    if (req.mode === 'navigate'){ e.respondWith(networkFirst(req)); return; }
    if (/(^|&)v=/.test(url.search.slice(1)) || /\/(img|icons)\//.test(url.pathname)){ e.respondWith(cacheFirst(req)); return; }
    e.respondWith(networkFirst(req));
    return;
  }
  if (url.hostname === CDN || FONTS[url.hostname]){ e.respondWith(cacheFirst(req)); }
  // всё остальное (api supabase.co, translate.google.com и т. п.) — напрямую в сеть, без кэша
});
