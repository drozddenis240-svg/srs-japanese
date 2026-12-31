'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const V = require('../tools/validate-manifest.js');
const sample = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'manifest.sample.json'), 'utf8'));

test('реальный образец манифеста проходит без ошибок', () => {
  const r = V.validateManifest(sample(), {});
  assert.equal(r.errors.length, 0, r.errors.join('\n'));
  assert.equal(r.stats.tracks, 28);
});
test('оборванный JSON распознаётся и объясняется', () => {
  const text = fs.readFileSync(path.join(__dirname, 'fixtures', 'manifest.sample.json'), 'utf8');
  const r = V.parseJson(text.slice(0, Math.floor(text.length * 0.6)), 'manifest.json');
  assert.equal(r.ok, false); assert.match(r.error, /оборван/);
  assert.equal(V.parseJson(text, 'manifest.json').ok, true);
});
test('отрицательные и перекрывающиеся тайминги ловятся', () => {
  const m = sample(); m.tracks[0].segs[1].t0 = m.tracks[0].segs[0].t1 - 0.5; m.tracks[1].segs[0].t0 = -1; m.tracks[2].segs[0].t1 = m.tracks[2].segs[0].t0;
  const e = V.validateManifest(m, {}).errors.join('\n');
  assert.match(e, /заходит на предыдущую/); assert.match(e, /отрицательный t0/); assert.match(e, /не больше t0/);
});
test('история без who, плохой sig, повтор id, нечисловой t', () => {
  const m = sample(); delete m.tracks[0].segs[0].who; m.tracks[1].sig = 'xyz'; m.tracks[2].id = m.tracks[3].id; m.tracks[4].segs[0].t1 = '5';
  const e = V.validateManifest(m, {}).errors.join('\n');
  assert.match(e, /нет who/); assert.match(e, /sig должен быть/); assert.match(e, /повтор id/); assert.match(e, /t0\/t1 должны быть числами/);
});
test('опасные пути src отклоняются (path traversal, абсолютные, схемы)', () => {
  for (const bad of ['../secret.mp3', 'audio/../../x.mp3', '/etc/a.mp3', 'https://evil.example/a.mp3', 'C:\\a.mp3', 'img/a.mp3', 'audio/a.exe']) {
    const m = sample(); m.tracks[0].src = bad;
    assert.ok(V.validateManifest(m, {}).errors.length > 0, 'должно быть отклонено: ' + bad);
  }
  const ok = sample(); ok.tracks[0].src = 'audio/story-1.mp3'; assert.equal(V.validateManifest(ok, {}).errors.length, 0);
});
test('своя подборка: обязательны title/theme/kind и jp/ru в репликах', () => {
  const m = sample(); const c = m.tracks.find(t => t.title); delete c.theme; delete c.segs[0].ru; c.kind = 'weird';
  const e = V.validateManifest(m, {}).errors.join('\n');
  assert.match(e, /поле theme/); assert.match(e, /нет ru/); assert.match(e, /kind «weird»/);
});
test('несуществующий файл и слишком короткий файл', () => {
  const r = V.validateManifest(sample(), {fileExists: () => false}); assert.ok(r.errors.some(x => /нет файла/.test(x)));
  const r2 = V.validateManifest(sample(), {durationOf: () => 1}); assert.ok(r2.errors.some(x => /короче таймкодов/.test(x)));
});
test('индексы клипов и moras.json', () => {
  const good = {v: 1, fmt: 'mp3', credit: 'x', h: {'12.yuki': 'abcdef0123456a.mp3'}};
  assert.equal(V.validateIndex(good, 'sentences.json').errors.length, 0);
  assert.ok(V.validateIndex({v: 1, fmt: 'mp3', h: {'a': '../x.mp3'}}, 'sentences.json').errors.length > 0);
  assert.ok(V.validateIndex({fmt: 'exe', h: {}}, 'words.json').errors.length >= 2);
  assert.equal(V.validateMoras({v: 1, m: {'abcdef0123456a.mp3': '10|12,9,8'}}, good).errors.length, 0);
  assert.ok(V.validateMoras({v: 1, m: {'abcdef0123456a.mp3': '10|12,,8'}}, good).errors.length > 0);
  assert.ok(V.validateMoras({v: 1, m: {'ffffffffffffff.mp3': '10|1'}}, good).errors.some(x => /нет такого клипа/.test(x)));
});
