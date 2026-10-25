'use strict';
// Долгая оценка «по кнопке»: прогон тестов проекта (и дальше - вид, скорость).
// Сначала тяжёлые прогоны (асинхронно, с отменой и прогрессом), потом обычная оценка
// с их результатами - один отчёт того же формата.

const path = require('path');
const { scoreProject } = require('./report');
const { makeContext } = require('./context');

// Языки тестов: модуль прогона и признак «у проекта есть такие тесты».
function runners() {
  return {
    python: require('./tests/python'),
    js: require('./tests/js-run'),
    csharp: require('./tests/csharp-run'),
    mods: require('./tests/mods-run'),
  };
}

// parts: { tests: true, flaky, probe, mutants, full } ; opts.onProgress(step), opts.signal.
async function deepScore(dir, opts = {}) {
  const root = path.resolve(dir);
  const parts = opts.parts || { tests: true };
  const ctx = makeContext(root);
  const testRuns = {};
  if (parts.tests) {
    const read = (f) => ctx.read(f);
    for (const [lang, mod] of Object.entries(runners())) {
      if (typeof mod.analyze !== 'function') continue;
      if (opts.signal && opts.signal.aborted) break;
      if (opts.onProgress) opts.onProgress(`tests.${lang}`);
      testRuns[lang] = await mod.analyze(root, Object.assign({}, opts, {
        files: ctx.files, read, deep: { flaky: !!parts.flaky, probe: !!parts.probe, mutants: !!parts.mutants, full: !!parts.full },
      }));
    }
  }
  return scoreProject(root, Object.assign({}, opts, { testRuns, deep: parts }));
}

module.exports = { deepScore, runners };
