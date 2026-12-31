'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');
const plain = x => JSON.parse(JSON.stringify(x));
function boot(LS) {
  let src = fs.readFileSync(path.join(__dirname, '..', 'kanji-world.js'), 'utf8'); const k = src.lastIndexOf('})();');
  src = src.slice(0, k) + '\nwindow.__kw={world:world,nodesOf:nodesOf,inPoly:inPoly,distEdge:distEdge};\n' + src.slice(k);
  const ctx = {localStorage: {getItem: k2 => (k2 in LS ? LS[k2] : null), setItem: (k2, v) => { LS[k2] = String(v); }},
    document: {addEventListener() {}, createElement() { return {style: {}}; }, getElementById() { return null; }, body: {classList: {add() {}, remove() {}}}},
    console, Math, Date, Object, Array, String, Number, JSON, performance, requestAnimationFrame() {}, cancelAnimationFrame() {},
    matchMedia: () => ({matches: false}), addEventListener() {}, removeEventListener() {}, innerWidth: 1200, innerHeight: 800, devicePixelRatio: 1, setTimeout, clearTimeout};
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(src, ctx); return ctx.__kw;
}
function crosses(P) {
  const cw = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); let n = 0;
  for (let i = 1; i < P.length; i++) for (let j = i + 2; j < P.length; j++) if (cw(P[i - 1], P[i], P[j - 1]) * cw(P[i - 1], P[i], P[j]) < 0 && cw(P[j - 1], P[j], P[i - 1]) * cw(P[j - 1], P[j], P[i]) < 0) n++;
  return n;
}
test('уровни лежат на суше, не слипаются и тропа не пересекает сама себя', () => {
  const K = boot({}), W = K.world(12);
  for (const cnt of [6, 10, 15]) for (let i = 0; i < 12; i += 2) {
    const cell = W.cells[i], P = K.nodesOf(cell, cnt);
    assert.equal(P.length, cnt, 'локация ' + i + ': число уровней');
    let minD = 1e9; P.forEach((p, a) => { assert.ok(K.inPoly(cell.poly, p[0], p[1]), 'уровень вне острова'); assert.ok(K.distEdge(cell.poly, p[0], p[1]) >= 60, 'слишком близко к берегу');
      P.forEach((q, b) => { if (b > a) minD = Math.min(minD, Math.hypot(p[0] - q[0], p[1] - q[1])); }); });
    assert.ok(minD >= 130, 'локация ' + i + ' (' + cnt + ' ур.): минимум между уровнями ' + Math.round(minD));
    assert.equal(crosses(P), 0, 'локация ' + i + ': самопересечение тропы');
    assert.ok(cell.lab && cell.lab.length === 2, 'у локации есть точка заголовка');
  }
});
test('раскладка детерминирована и берётся из localStorage при повторном запуске', () => {
  const LS = {}, K1 = boot(LS), a = K1.nodesOf(K1.world(12).cells[3], 12).map(p => p.slice());
  assert.ok(Object.keys(LS).some(k => /^kwn6\./.test(k)), 'раскладка записана в кэш');
  const K2 = boot(LS), t = Date.now(), b = K2.nodesOf(K2.world(12).cells[3], 12);
  assert.deepEqual(plain(b), plain(a)); assert.ok(Date.now() - t < 50, 'из кэша мгновенно');
  const K3 = boot({}), c = K3.nodesOf(K3.world(12).cells[3], 12); assert.deepEqual(plain(c), plain(a), 'без кэша получается то же самое');
});
test('пустая и маленькая локация не ломают раскладку', () => {
  const K = boot({}), cell = K.world(12).cells[1];
  assert.equal(K.nodesOf(cell, 1).length, 1); assert.equal(K.nodesOf(cell, 2).length, 2); assert.equal(K.nodesOf(cell, 25).length, 25);
});
