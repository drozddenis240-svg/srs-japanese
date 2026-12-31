'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
const ORIGIN = 'https://app.test', SCOPE = ORIGIN + '/srs/';

function env(netImpl, opts) {
  opts = opts || {};
  const SRCX = opts.src || SRC;
  const stores = {}, handlers = {};
  const keyOf = r => (typeof r === 'string' ? new URL(r, SCOPE).href : r.url);
  const mkCache = name => {
    const m = stores[name] = stores[name] || new Map();
    return {
      async match(r, o) { const k = keyOf(r); if (m.has(k)) return m.get(k).clone(); if (o && o.ignoreSearch) { const u = new URL(k); u.search = ''; for (const [kk, v] of m) { const x = new URL(kk); x.search = ''; if (x.href === u.href) return v.clone(); } } },
      async put(r, res) { if (opts.quotaFull) throw new Error('QuotaExceededError'); m.set(keyOf(r), res); },
      async keys() { return [...m.keys()].map(url => ({url})); },
      async delete(r) { return m.delete(typeof r === 'string' ? r : r.url); },
      async add() {}
    };
  };
  const caches = {
    async open(n) { return mkCache(n); },
    async match(r, o) { for (const n of Object.keys(stores)) { const v = await mkCache(n).match(r, o); if (v) return v; } },
    async keys() { return Object.keys(stores); },
    async delete(n) { return delete stores[n]; }
  };
  const calls = [];
  const self = {location: {origin: ORIGIN}, registration: {scope: SCOPE}, addEventListener: (t, f) => { handlers[t] = f; }, skipWaiting() {}, clients: {claim() {}}};
  const ctx = {self, caches, URL, Request, Response, Headers, Promise, setTimeout, clearTimeout, console,
    fetch: async (r) => { calls.push(r); return netImpl(r); }};
  vm.createContext(ctx); vm.runInContext(SRCX, ctx);
  const fire = (url, o) => {
    o = o || {};
    const request = {url: new URL(url, SCOPE).href, method: o.method || 'GET', mode: o.mode || 'cors', headers: new Headers(o.headers || {})};
    let p = null; handlers.fetch({request, respondWith(x) { p = Promise.resolve(x); }});
    return p;                                  // null — запрос не перехвачен
  };
  return {fire, stores, calls, ctx, caches};
}
const basic = (res) => { Object.defineProperty(res, 'type', {value: 'basic'}); return res; };
const ok = body => basic(new Response(body || 'x', {status: 200}));

test('ошибочные ответы (404/500) не попадают в кэш, а старая рабочая копия отдаётся', async () => {
  let code = 200; const e = env(async () => code === 200 ? ok('good') : basic(new Response('err', {status: code})));
  assert.equal(await (await e.fire('app.js?v=1')).text(), 'good'); await new Promise(r => setTimeout(r, 20));
  code = 500; assert.equal(await (await e.fire('app.js?v=1')).text(), 'good');     // cacheFirst: из кэша
  code = 404; const r2 = await e.fire('data.json'); assert.equal(r2.status, 404);   // networkFirst без копии: честная ошибка, но не в кэше
  await new Promise(r => setTimeout(r, 20));
  const all = [].concat(...Object.values(e.stores).map(m => [...m.keys()]));
  assert.ok(!all.some(u => /data\.json/.test(u)), 'ошибка 404 не должна кэшироваться');
});
test('офлайн: отдаём последнюю копию, для навигации — index.html', async () => {
  let online = true; const e = env(async () => { if (!online) throw new Error('offline'); return ok('page'); });
  await e.fire('index.html', {mode: 'navigate'}); await new Promise(r => setTimeout(r, 20));
  online = false;
  assert.equal(await (await e.fire('index.html', {mode: 'navigate'})).text(), 'page');
  assert.equal(await (await e.fire('какая-то-страница', {mode: 'navigate'})).text(), 'page');   // нет в кэше → index.html
});
test('индексы озвучки запрашиваются в обход HTTP-кэша', async () => {
  const e = env(async r => ok('{}'));
  await e.fire('audio/manifest.json'); assert.equal(e.calls[0].cache, 'no-cache');
  await e.fire('audio/sentences.json'); assert.equal(e.calls[1].cache, 'no-cache');
});
test('аудиофайлы и Range-запросы не перехватываются', () => {
  const e = env(async () => ok());
  assert.equal(e.fire('audio/story-1.mp3'), null);
  assert.equal(e.fire('audio/s/abc.mp3'), null);
  assert.equal(e.fire('audio/manifest.json', {headers: {range: 'bytes=0-1'}}), null);
  assert.equal(e.fire('x', {method: 'POST'}), null);
});
test('чужие хосты не кэшируются; шрифты и CDN — можно', async () => {
  const e = env(async () => ok('z'));
  assert.equal(e.fire('https://translate.google.com/x'), null); assert.equal(e.fire('https://xyz.supabase.co/rest/v1/a'), null);
  assert.notEqual(e.fire('https://fonts.gstatic.com/a.woff2'), null); assert.notEqual(e.fire('https://cdn.jsdelivr.net/npm/a.js'), null);
});
test('нет места в кэше — ответ всё равно доходит до страницы', async () => {
  const e = env(async () => ok('fresh'), {quotaFull: true});
  assert.equal(await (await e.fire('app.js?v=2')).text(), 'fresh');
});
test('зависшая сеть: через 5 с отдаётся копия из кэша (проверка на сокращённом таймере)', async () => {
  const patched = SRC.replace('}, 5000); });', '}, 30); });');
  assert.notEqual(patched, SRC, 'таймер в networkFirst найден');
  const e = env(() => new Promise(() => {}), {src: patched});            // сеть «висит» вечно
  const c = await e.caches.open('srs-v38'); await c.put({url: new URL('page.html', SCOPE).href}, ok('cached'));
  const res = await e.fire('page.html');
  assert.equal(await res.text(), 'cached');
});
test('версия кэша меняется вместе с VER: старые кэши удаляются при активации', async () => {
  const e = env(async () => ok()); await e.caches.open('srs-v1'); await e.caches.open('srs-v38');
  let act; const h = {}; e.ctx.self.addEventListener = (t, f) => { h[t] = f; };
  vm.runInContext(SRC, e.ctx);                                          // повторная регистрация в тестовом self
  await new Promise(res => h.activate({waitUntil: p => p.then(res)}));
  assert.deepEqual(Object.keys(e.stores).sort(), ['srs-v38']);
});
