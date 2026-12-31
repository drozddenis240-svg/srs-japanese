'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
const block = src.slice(src.indexOf('// ---- слоги (моры)'), src.indexOf('var gMoraCur = null'));         // чистые функции разбивки по морам
const timing = src.slice(src.indexOf('// моменты начала мор'), src.indexOf('// цикл подсветки'));
const plain = x => JSON.parse(JSON.stringify(x));              // массивы из vm имеют другой прототип — сравниваем «плоскими» копиями
function load(extra) {
  const ctx = Object.assign({gpS: () => ({furi: true}), gnf: false, ghira: x => x, gtk: s => s.split(' ').map(t => t.split(':'))}, extra || {});
  vm.createContext(ctx); vm.runInContext(block + '\n' + timing, ctx); return ctx;
}

test('разбивка на моры: ёон, сокон, долгий гласный', () => {
  const c = load();
  assert.deepEqual(plain(c.gMoraSplit('きょうはっぴょう')), ['きょ', 'う', 'は', 'っ', 'ぴょ', 'う']);
  assert.deepEqual(plain(c.gMoraSplit('ラーメン')), ['ラ', 'ー', 'メ', 'ン']);
  assert.equal(c.gMoraList('とうきょう。').length, 4);                            // знаки препинания не считаются морами
});
test('gsentM: нумерация мор сквозная, кандзи и пропуск получают data-m/data-n', () => {
  const c = load(), s = 'こんにちは。 私:わたし は 北海道大学:ほっかいどうだいがく です。';
  const h = c.gsentM(s), nums = [...h.matchAll(/class="mo" data-m="(\d+)"/g)].map(m => +m[1]);
  assert.deepEqual(nums, nums.map((_, i) => i), 'номера идут подряд с нуля');
  assert.equal(nums.length, 5 + 3 + 1 + 10 + 2);
  const blank = c.gsentM(s, {blank: 3});                                            // пропущено «北海道大学» (10 мор), номера следующих сохраняются
  assert.match(blank, /class="gblank gt" data-m="9" data-n="10"/);
  assert.match(blank, /data-m="19"[^>]*>で/);
  const noFuri = load({gpS: () => ({furi: false})}).gsentM(s);
  assert.match(noFuri, /class="gt mb" data-m="5" data-n="3">私/);
});
test('gMoraStarts: точные тайминги, растяжение при несовпадении и запасное равномерное деление', () => {
  const c = load(), mt = {n: 4};
  const exact = c.gMoraStarts(mt, {t0: 0.1, d: [0.1, 0.2, 0.1, 0.1]}, 5);
  assert.deepEqual(plain(exact).map(x => +x.toFixed(2)), [0.1, 0.2, 0.4, 0.5, 0.6]);
  const stretched = c.gMoraStarts(mt, {t0: 0.1, d: [0.3, 0.3]}, 5);                // у VOICEVOX 2 моры, на экране 4
  assert.equal(stretched.length, 5); assert.ok(Math.abs(stretched[4] - 0.7) < 1e-9);
  const equal = c.gMoraStarts(mt, null, 2.0);
  assert.ok(Math.abs(equal[0] - 0.1) < 1e-9 && equal[4] > equal[0] && equal[4] < 2.0);
  assert.equal(equal.length, 5);
});
test('gMoraAt: до речи и после конца подсвечивается «ничего»', () => {
  const c = load(), st = [0.1, 0.2, 0.4, 0.5, 0.6];
  assert.equal(c.gMoraAt(st, 4, 0.05), -1);
  assert.equal(c.gMoraAt(st, 4, 0.1), 0); assert.equal(c.gMoraAt(st, 4, 0.39), 1);
  assert.equal(c.gMoraAt(st, 4, 0.4), 2); assert.equal(c.gMoraAt(st, 4, 0.59), 3);
  assert.equal(c.gMoraAt(st, 4, 0.6), -1); assert.equal(c.gMoraAt(st, 4, 99), -1);
});
