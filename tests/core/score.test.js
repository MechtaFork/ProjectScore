'use strict';
// Законы подсчёта баллов (fast-check, зерно в ответе при падении).

const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');
const { SECTIONS, section } = require('../../src/core/sections');
const { overall, contribution } = require('../../src/core/score');
const { finding, check, deductions, sectionScore, sectionResult, notChecked, POINTS, RULE_CAP, LEVELS } = require('../../src/core/format');
const { MESSAGES } = require('../../src/core/messages');

const RUNS = { numRuns: 300 };
const RULES = Object.keys(MESSAGES);

const arbFinding = fc.record({
  level: fc.constantFrom(...LEVELS),
  rule: fc.constantFrom(...RULES),
  line: fc.option(fc.integer({ min: 1, max: 5000 }), { nil: null }),
}).map((f) => finding(f.level, f.rule, { file: 'a.md', line: f.line }));

const arbStatus = fc.constantFrom('ok', 'fail', 'skip', 'na');
const arbChecks = fc.array(arbStatus, { maxLength: 8 }).map((list) => list.map((s, i) => check(`c${i}`, s)));

const arbSection = fc.record({
  sec: fc.constantFrom(...SECTIONS),
  score: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
}).map(({ sec, score }) => ({ id: sec.id, weight: sec.weight, score }));

test('weights add up to 100 and every section has a stage', () => {
  assert.strictEqual(SECTIONS.reduce((a, s) => a + s.weight, 0), 100);
  for (const s of SECTIONS) assert.ok(Number.isInteger(s.stage) && s.stage >= 1 && s.stage <= 9);
  assert.throws(() => section('nope'));
});

test('law: overall score is 0..100 or null, never NaN', () => {
  fc.assert(fc.property(fc.array(arbSection, { maxLength: 10 }), (secs) => {
    const o = overall(secs);
    assert.ok(o.score === null || (Number.isInteger(o.score) && o.score >= 0 && o.score <= 100));
    assert.strictEqual(o.totalWeight, 100);
  }), RUNS);
});

test('law: no data - "not checked" (null), not zero', () => {
  fc.assert(fc.property(fc.subarray(SECTIONS.slice()), (secs) => {
    const o = overall(secs.map((s) => notChecked(s.id, s.weight, s.stage)));
    assert.strictEqual(o.score, null);
    assert.strictEqual(o.checkedWeight, 0);
  }), RUNS);
  assert.strictEqual(sectionScore([], []), null);
  assert.strictEqual(sectionScore([check('a', 'skip'), check('b', 'na')], []), null);
});

test('law: a section never gives more than its weight', () => {
  fc.assert(fc.property(arbSection, (s) => {
    const c = contribution(s);
    if (s.score === null) assert.strictEqual(c, null);
    else assert.ok(c >= 0 && c <= s.weight + 1e-9);
  }), RUNS);
});

test('law: unchecked sections do not change the overall score', () => {
  fc.assert(fc.property(fc.array(arbSection, { minLength: 1, maxLength: 7 }), (secs) => {
    const checked = secs.filter((s) => s.score !== null);
    const withNull = overall(secs);
    const only = overall(checked);
    assert.strictEqual(withNull.score, only.score);
    assert.strictEqual(withNull.checkedWeight, checked.reduce((a, s) => a + s.weight, 0));
  }), RUNS);
});

test('law: overall lies between the lowest and highest checked section', () => {
  fc.assert(fc.property(fc.array(arbSection, { minLength: 1, maxLength: 7 }), (secs) => {
    const scores = secs.filter((s) => s.score !== null).map((s) => s.score);
    const o = overall(secs);
    if (scores.length === 0) return;
    assert.ok(o.score >= Math.min(...scores) && o.score <= Math.max(...scores));
  }), RUNS);
});

test('law: section score is 0..100, and one more finding never raises it', () => {
  fc.assert(fc.property(arbChecks, fc.array(arbFinding, { maxLength: 20 }), arbFinding, (checks, fs, extra) => {
    const s = sectionScore(checks, fs);
    const s2 = sectionScore(checks, [...fs, extra]);
    if (s === null) { assert.strictEqual(s2, null); return; }
    assert.ok(s >= 0 && s <= 100);
    assert.ok(s2 <= s);
  }), RUNS);
});

test('law: a rule takes off at most RULE_CAP of its findings, deductions add up', () => {
  fc.assert(fc.property(fc.array(arbFinding, { maxLength: 30 }), (fs) => {
    const d = deductions(fs);
    const sum = Object.values(d.byRule).reduce((a, b) => a + b, 0);
    assert.strictEqual(d.total, sum);
    for (const [rule, pts] of Object.entries(d.byRule)) {
      const mine = fs.filter((f) => f.rule === rule).map((f) => f.points).sort((a, b) => b - a);
      assert.strictEqual(pts, mine.slice(0, RULE_CAP).reduce((a, b) => a + b, 0));
    }
  }), RUNS);
});

test('levels: A takes more than B, B more than V', () => {
  assert.ok(POINTS.A > POINTS.B && POINTS.B > POINTS.V && POINTS.V > 0);
});

test('finding: bad level, rule or line is refused; path uses forward slashes', () => {
  assert.throws(() => finding('X', 'rules.dash'));
  assert.throws(() => finding('A', ''));
  assert.throws(() => finding('A', 'no.such.rule'));
  assert.throws(() => finding('A', 'rules.dash', { line: 0 }));
  assert.throws(() => finding('A', 'rules.dash', { line: 1.5 }));
  assert.throws(() => check('x', 'maybe'));
  const f = finding('V', 'rules.dash', { file: 'docs\\a.md', line: 3, params: { count: 2, lines: '3' } });
  assert.strictEqual(f.file, 'docs/a.md');
  assert.match(f.text.ru.title, /2/);
});

test('sectionResult sorts findings A, B, V and keeps what was lost per rule', () => {
  const fs = [finding('V', 'rules.dash', { file: 'b.md', line: 2, params: { count: 1, lines: '2' } }), finding('A', 'docs.readme.missing'), finding('B', 'docs.license.missing')];
  const r = sectionResult('docs', 5, [check('a', 'fail')], fs);
  assert.deepStrictEqual(r.findings.map((f) => f.level), ['A', 'B', 'V']);
  assert.strictEqual(r.score, 50);
  assert.deepStrictEqual(r.lost, { 'rules.dash': 5, 'docs.readme.missing': 30, 'docs.license.missing': 15 });
});

test('overall refuses a broken section score', () => {
  assert.throws(() => overall([{ id: 'docs', weight: 5, score: 101 }]));
  assert.throws(() => overall([{ id: 'docs', weight: 5, score: NaN }]));
});

test('«Модели» с весом (Алексей 26.10): без моделей общий балл как был; с моделями их вес добавлен к проверенному и общему, доли семи разделов не меняются, балл между крайними', () => {
  fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 100 }), { minLength: SECTIONS.length, maxLength: SECTIONS.length }),
    fc.integer({ min: 0, max: 100 }), (scores, m) => {
      const sections = SECTIONS.map((s, i) => ({ id: s.id, weight: s.weight, score: scores[i] }));
      const plain = overall(sections);
      const same = overall(sections, []);
      assert.deepStrictEqual(same, plain);
      const withM = overall(sections, [{ id: 'models', weight: 10, score: m }]);
      assert.strictEqual(withM.totalWeight, plain.totalWeight + 10);
      assert.strictEqual(withM.checkedWeight, plain.checkedWeight + 10);
      const lo = Math.min(plain.score, m), hi = Math.max(plain.score, m);
      assert.ok(withM.score >= lo - 1 && withM.score <= hi + 1);
      const exact = (scores.reduce((a, v, i) => a + v * SECTIONS[i].weight, 0) + m * 10) / 110;
      assert.strictEqual(withM.score, Math.round(exact));
    }), RUNS);
});
