'use strict';
// Законы скрипта прогона тестов всех проектов (tools/run-all-tests.js, 26.10): итог проекта честный,
// отчёт показывает красные и не запустившиеся, незаконченный прогон помечен.
const test = require('node:test');
const assert = require('node:assert');
const { describe: row, verdict, markdown } = require('../../src/core/runall');
require('../../tools/run-all-tests');

const run = (summary, extra = {}) => Object.assign({ lang: 'python', found: true, summary, tests: [], notes: [] }, extra);

test('нет прогона - не строка отчёта; нет строк - «тестов нет»', () => {
  assert.strictEqual(row({ found: false }), null);
  assert.strictEqual(verdict([]), 'тестов нет');
});

test('один упавший тест делает проект красным, незапуск важнее красного', () => {
  const green = row(run({ total: 3, passed: 3, failed: 0, skipped: 0, time: 1 }));
  const red = row(run({ total: 3, passed: 2, failed: 1, skipped: 0, time: 1 }, { tests: [{ name: 'test_a', status: 'failed' }] }));
  const none = row(run(null, { notes: ['no-python'] }));
  assert.strictEqual(verdict([green]), 'зелёные');
  assert.strictEqual(verdict([green, red]), 'КРАСНЫЕ');
  // Ревью 30.10, А2: общий итог проекта - худший, но строка языка - свой итог.
  assert.strictEqual(verdict([red, none]), 'КРАСНЫЕ');
  assert.strictEqual(verdict([green, none]), 'НЕ ЗАПУСТИЛИСЬ');
  assert.strictEqual(green.verdict, 'green');
  assert.strictEqual(none.verdict, 'not-run');
  assert.deepStrictEqual(red.red, ['test_a']);
});

test('отчёт: красные с именами, незаконченный прогон помечен', () => {
  const red = row(run({ total: 2, passed: 1, failed: 1, skipped: 0, time: 3 }, { tests: [{ name: 'test_b', status: 'failed' }] }));
  const res = { started: new Date(2026, 9, 26, 22, 16).toISOString(), total: 2, finished: false,
    projects: [{ title: 'Игра', rel: 'AiGames/x', runs: [red], verdict: verdict([red]) }] };
  const md = markdown(res);
  assert.match(md, /26\.10\.2026 22:16/);
  assert.match(md, /Проектов: 1 из 2 \(прогон ещё идёт или оборвался\)\./);
  assert.match(md, /красных: 1;/);
  assert.match(md, /\| Игра \| КРАСНЫЕ \| Python \|/);
  assert.match(md, /упали: test_b/);
  assert.doesNotMatch(markdown(Object.assign({}, res, { finished: true })), /ещё идёт/);
});
