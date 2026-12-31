'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), path = require('path');
const D = require('../tools/check-vocab-dups.js');
const entries = D.load(path.join(__dirname, 'fixtures', 'data-vocab.sample.js'));
const r = D.analyze(entries);

test('точные повторы находятся', () => { assert.equal(r.exact.length, 1); assert.equal(r.exact[0].key, '二十分|にじゅっぷん'); });
test('одно написание — разные чтения (十分)', () => { assert.deepEqual(r.sameWriting.map(g => g.key), ['十分']); });
test('омофоны (橋/箸) и синонимы (グレー/灰色, グリーン/緑)', () => {
  assert.deepEqual(r.sameReading.map(g => g.key), ['はし']);
  assert.deepEqual(r.sameMeaning.map(g => g.key).sort(), ['зелёный', 'серый']);
});
test('отчёт читаем и перечисляет все четыре группы', () => {
  const txt = D.report(r); assert.match(txt, /## 1\. Точные повторы — 1/); assert.match(txt, /## 4\. Разные слова с одинаковым переводом — 2/);
});
