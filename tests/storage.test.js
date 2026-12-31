'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'storage.js'), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));
function boot(LS) {
  LS = LS || {};
  const ctx = {localStorage: {getItem: k => (k in LS ? LS[k] : null), setItem: (k, v) => { LS[k] = String(v); }, removeItem: k => { delete LS[k]; }},
    document: {addEventListener() {}, getElementById() { return null; }, createElement() { return {style: {}}; }, body: {}}, navigator: {onLine: true},
    console, Math, Date, Object, Array, String, Number, JSON, setTimeout, clearTimeout, setInterval() {}, clearInterval() {}, addEventListener() {}, location: {href: 'http://x/'}};
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(SRC, ctx); return {S: ctx.Store, LS, ctx};
}
const card = (id, o) => Object.assign({id, jp: id, reading: id, meaning: id, tag: 't', created: 1000, last: 0, due: 0, reps: 0}, o || {});

test('mergeVal: числа — максимум, массивы — длиннее, объекты — вглубь', () => {
  const {S} = boot();
  assert.equal(S.mergeVal(3, 5), 5);
  assert.deepEqual(plain(S.mergeVal([1, 2], [1, 2, 3])), [1, 2, 3]);
  assert.deepEqual(plain(S.mergeVal({a: 1, b: {c: 2}}, {a: 4, b: {d: 3}})), {a: 4, b: {c: 2, d: 3}});
});
test('карточки объединяются по id; побеждает более свежее повторение', () => {
  const {S} = boot();
  const m = S.merge({cards: [card('a', {last: 10, reps: 1}), card('b')], settings: {}, stats: {}, del: {}}, {cards: [card('a', {last: 20, reps: 2}), card('c')], settings: {}, stats: {}, del: {}});
  assert.deepEqual(plain(m.cards.map(c => c.id).sort()), ['a', 'b', 'c']);
  assert.equal(m.cards.find(c => c.id === 'a').reps, 2);
});
test('удалённая на одном устройстве карточка не воскресает при слиянии', () => {
  const {S} = boot();
  const local = {cards: [], del: {a: 5000}, settings: {}, stats: {}};                       // удалили на этом устройстве
  const remote = {cards: [card('a', {created: 1000, last: 2000}), card('b')], del: {}, settings: {}, stats: {}};
  const m = S.merge(local, remote);
  assert.deepEqual(plain(m.cards.map(c => c.id)), ['b']);
  assert.equal(m.del.a, 5000);
});
test('карточка, которую повторили ПОСЛЕ удаления, или создали заново, остаётся', () => {
  const {S} = boot();
  const local = {cards: [], del: {a: 5000, n: 5000}, settings: {}, stats: {}};
  const remote = {cards: [card('a', {created: 1000, last: 9000}), card('n', {created: 7000, last: 0})], del: {}, settings: {}, stats: {}};
  assert.deepEqual(plain(S.merge(local, remote).cards.map(c => c.id).sort()), ['a', 'n']);
});
test('надгробия объединяются: берётся самое позднее время', () => {
  const {S} = boot();
  const m = S.merge({cards: [], del: {a: 10, b: 30}, settings: {}, stats: {}}, {cards: [], del: {a: 20, c: 5}, settings: {}, stats: {}});
  assert.deepEqual(plain(m.del), {a: 20, b: 30, c: 5});
});
test('слияние без поля del (данные старой версии) не падает', () => {
  const {S} = boot();
  const m = S.merge({cards: [card('a')], settings: {}, stats: {}}, {cards: [card('b')], settings: {}, stats: {}});
  assert.equal(m.cards.length, 2);
});
test('туман кандзи: у открытой локации маска убирается, у закрытой — побеждает бо́льший процент', () => {
  const {S} = boot();
  const l = {cards: [], settings: {}, stats: {}, kj: {opened: {}, scr: {x: {m: 'AAAA', p: 20}, y: {m: 'BBBB', p: 80}}}};
  const r = {cards: [], settings: {}, stats: {}, kj: {opened: {x: 1}, scr: {x: {m: 'CCCC', p: 90}, y: {m: 'DDDD', p: 10}}}};
  const m = S.merge(l, r);
  assert.ok(!m.kj.scr.x, 'у открытой локации туман не хранится');
  assert.equal(m.kj.scr.y.p, 80); assert.equal(m.kj.scr.y.m, 'BBBB');                 // маска и процент берутся от одной стороны, не вперемешку
  assert.equal(m.kj.opened.x, 1);
});
test('незаконченный уровень кандзи (run): берётся более свежий по ts', () => {
  const {S} = boot();
  const m = S.merge({cards: [], settings: {}, stats: {}, kj: {run: {ts: 5, id: 'a'}}}, {cards: [], settings: {}, stats: {}, kj: {run: {ts: 9, id: 'b'}}});
  assert.equal(m.kj.run.id, 'b');
});
test('повреждённые локальные данные: копия сохраняется, приложению сообщается', () => {
  const LS = {'jpsrs.v1': '{"cards": [ {"id": "a"'};                                      // обрыв JSON
  const {S} = boot(LS);
  assert.equal(S.readLocal(), null); assert.equal(S.wasCorrupt(), true);
  assert.equal(LS['jpsrs.v1_corrupt'], '{"cards": [ {"id": "a"');
});
test('app.js сохраняет и нормализует надгробия (регрессия по тексту кода)', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(app, /return \{cards: state\.cards, del: state\.del,/);
  assert.match(app, /state\.del\[id\] = Date\.now\(\)/);
  assert.match(app, /o\.del = \{\}/); assert.match(app, /Store\.wasCorrupt/);
});
