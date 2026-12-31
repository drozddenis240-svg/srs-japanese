'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.join(__dirname, '..');
function boot(withVocab) {
  const ctx = {window: {}}; ctx.window = ctx; vm.createContext(ctx);
  if (withVocab) vm.runInContext(fs.readFileSync(path.join(ROOT, 'data-vocab.js'), 'utf8') + ';this.V=VOCAB;', ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'course.js'), 'utf8'), ctx); return ctx;
}
const rng = s => { let x = s; return () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; }; };
const mk = (id, jp, reading, meaning, tag) => ({id, jp, reading, meaning, tag: tag || 'Lesson 1'});
const FIX = [mk('1', '十分', 'じっぷん', '10 минут'), mk('2', '十分', 'じゅっぷん', '10 минут'), mk('3', '何', 'なに/なん', 'что'), mk('4', '何', 'なん/なに', 'что'),
  mk('5', '私', 'わたし', 'я'), mk('6', '私', 'わたくし', 'я (формально)'), mk('7', '城', 'しろ', 'замок'), mk('8', 'お城', 'おしろ', 'замок'),
  mk('9', '友だち', 'ともだち', 'друг'), mk('10', '友人', 'ゆうじん', 'друг'), mk('11', '学生', 'がくせい', 'студент'), mk('12', '先生', 'せんせい', 'учитель'),
  mk('13', '日本', 'にほん', 'Япония'), mk('14', '本', 'ほん', 'книга'), mk('15', '水', 'みず', 'вода'), mk('16', '山', 'やま', 'гора'), mk('17', '川', 'かわ', 'река')];

test('перевод→японский: слово с тем же переводом не попадает в ложные варианты', () => {
  const C = boot().Course;
  FIX.forEach((c, i) => { for (let s = 1; s <= 12; s++) C.distractors(c, FIX, 'jp', 3, {rng: rng(s + i), level: s % 3}).forEach(x => { assert.notEqual(x.meaning, c.meaning, c.jp + ' ← ' + x.jp); assert.notEqual(x.jp, c.jp); }); });
});
test('вопрос на чтение: ложные чтения не совпадают с верными чтениями того же написания', () => {
  const C = boot().Course;
  FIX.filter(c => C.canAskReading(c)).forEach((c, i) => {
    const same = FIX.filter(o => o.jp === c.jp).flatMap(o => o.reading.split('/'));
    for (let s = 1; s <= 12; s++) {
      const q = C.readingQuestion(c, FIX, {rng: rng(s * 3 + i), level: s % 3});
      assert.equal(q.opts.filter(o => o.ok).length, 1);
      assert.equal(new Set(q.opts.map(o => o.reading)).size, q.opts.length, 'варианты не повторяются');
      q.opts.filter(o => !o.ok).forEach(o => assert.ok(!o.reading.split('/').some(t => same.indexOf(t) >= 0), c.jp + ' [' + c.reading + '] ← «' + o.reading + '»'));
    }
  });
});
test('маленькая выборка и пустой пул не приводят к исключениям', () => {
  const C = boot().Course;
  assert.doesNotThrow(() => C.distractors(FIX[0], [], 'jp', 3, {rng: rng(1), level: 0}));
  assert.doesNotThrow(() => C.distractors(FIX[0], [FIX[0]], 'meaning', 3, {rng: rng(1), level: 2}));
  assert.doesNotThrow(() => C.readingQuestion(FIX[0], [FIX[0]], {rng: rng(1), level: 1}));
});
const hasVocab = fs.existsSync(path.join(ROOT, 'data-vocab.js'));
test('на всём словаре (data-vocab.js) нет вопросов с двумя верными ответами', { skip: !hasVocab && 'нет data-vocab.js рядом' }, () => {
  const ctx = boot(true), C = ctx.Course, E = ctx.V.entries;
  const cards = E.map((e, i) => mk('c' + i, e[1], e[2], e[3], e[0] === 0 ? 'Intro' : 'Lesson ' + e[0]));
  const byJp = {}; cards.forEach(c => (byJp[c.jp] = byJp[c.jp] || []).push(c));
  let bad = [];
  cards.forEach((c, i) => {
    C.distractors(c, cards, 'jp', 3, {rng: rng(i + 1), level: i % 3}).forEach(x => { if (x.meaning === c.meaning) bad.push(c.jp + ' ← ' + x.jp); });
    if (C.canAskReading(c)) {
      const same = (byJp[c.jp] || []).flatMap(o => o.reading.split('/'));
      C.readingQuestion(c, cards, {rng: rng(i + 7), level: i % 3}).opts.filter(o => !o.ok).forEach(o => { if (o.reading.split('/').some(t => same.indexOf(t) >= 0)) bad.push(c.jp + ' ← «' + o.reading + '»'); });
    }
  });
  assert.equal(bad.length, 0, bad.slice(0, 5).join('; '));
});
