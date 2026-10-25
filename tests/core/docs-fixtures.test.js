'use strict';
// Образцы tests/fixtures с известными ответами: каждый образец даёт ровно свои находки
// (правило, файл, строка, параметры) и свой балл раздела «Оформление».

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { analyze } = require('../../src/core/analyzers/docs');
const build = require('../../src/core/analyzers/build');
const { QUIET, FIXTURES, treeHash } = require('./helpers');

const names = fs.readdirSync(FIXTURES).filter((n) => n.endsWith('.expected.json')).map((n) => n.replace(/\.expected\.json$/, ''));

test('there are enough fixtures', () => {
  assert.ok(names.length >= 20, `fixtures: ${names.length}`);
});

for (const name of names) {
  test(`fixture ${name}: findings and score`, () => {
    const exp = JSON.parse(fs.readFileSync(path.join(FIXTURES, `${name}.expected.json`), 'utf8'));
    const dir = path.join(FIXTURES, name);
    const before = treeHash(dir);
    const d = analyze(dir, {});
    const b = build.analyze(dir, { ...QUIET });
    assert.strictEqual(treeHash(dir), before, 'the project was changed');
    // Находки и проверки «наших правил» - из двух разделов, балл - раздела «Оформление».
    const r = { score: d.score, findings: [...d.findings, ...b.findings.filter((f) => f.rule.startsWith('rules.'))], checks: [...d.checks, ...b.checks.filter((c) => c.id === 'version' || c.id === 'installall')] };
    const got = r.findings.map((f) => `${f.rule}|${f.file}|${f.line}`).sort();
    const want = exp.findings.map((f) => `${f.rule}|${f.file}|${f.line}`).sort();
    assert.deepStrictEqual(got, want);
    for (const w of exp.findings.filter((f) => f.params)) {
      const f = r.findings.find((x) => x.rule === w.rule && x.file === w.file);
      for (const [k, v] of Object.entries(w.params)) assert.strictEqual(f.params[k], v, `${w.rule}.${k}`);
    }
    assert.strictEqual(r.score, exp.score);
    for (const [id, st] of Object.entries(exp.checks || {})) {
      assert.strictEqual(r.checks.find((c) => c.id === id).status, st, `check ${id}`);
    }
    // Находка без проверки «fail» и проверка «fail» без находки - ошибка учёта.
    for (const c of r.checks) assert.ok(c.status !== 'fail' || r.findings.length > 0);
    for (const f of r.findings) {
      assert.ok(f.text.ru.title && f.text.en.title && f.text.ru.fix && f.text.en.fix, `texts for ${f.rule}`);
      assert.ok(!/\{\w+\}/.test(f.text.ru.title + f.text.en.title + f.text.ru.fix + f.text.en.fix), `unfilled param in ${f.rule}`);
    }
  });
}
