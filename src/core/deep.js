'use strict';
// Долгая оценка «по кнопке»: прогон тестов проекта, снимки вида (и дальше - скорость).
// Сначала тяжёлые прогоны (асинхронно, с отменой и прогрессом), потом обычная оценка
// с их результатами - один отчёт того же формата.

const path = require('path');
const { scoreProject } = require('./report');
const { makeContext } = require('./context');
const { dataDir } = require('./settings');

// Языки тестов: модуль прогона и признак «у проекта есть такие тесты».
function runners() {
  return {
    python: require('./tests/python'),
    js: require('./tests/js-run'),
    csharp: require('./tests/csharp-run'),
    mods: require('./tests/mods-run'),
  };
}

function stamp(d = new Date()) {
  return d.toISOString().replace(/[:.]/g, '-').slice(0, 19);
}

// parts: { tests, flaky, probe, mutants, full, look } ; opts.onProgress(step), opts.signal.
async function deepScore(dir, opts = {}) {
  const root = path.resolve(dir);
  const parts = opts.parts || { tests: true };
  const ctx = makeContext(root);
  const testRuns = {};
  if (parts.tests) {
    const read = (f) => ctx.read(f);
    for (const [lang, mod] of Object.entries(runners())) {
      if (opts.signal && opts.signal.aborted) break;
      if (opts.onProgress) opts.onProgress(`tests.${lang}`);
      testRuns[lang] = await mod.analyze(root, Object.assign({}, opts, {
        files: ctx.files, read, deep: { flaky: !!parts.flaky, probe: !!parts.probe, mutants: !!parts.mutants, full: !!parts.full, deps: !!parts.deps },
      }));
    }
  }
  let lookRun = null;
  if (parts.look && !(opts.signal && opts.signal.aborted)) {
    if (opts.onProgress) opts.onProgress('look.web');
    const shotsDir = path.join(opts.shotsRoot || path.join(dataDir(opts.env), 'shots'), `${path.basename(root)}-${stamp()}`);
    lookRun = await require('./look/web-run').analyze(root, Object.assign({}, opts, { files: ctx.files, shotsDir }));
  }
  let speedRun = null;
  if (parts.speed && !(opts.signal && opts.signal.aborted)) {
    if (opts.onProgress) opts.onProgress('speed.start');
    const python = require('./tests/python').findPython(root).exe;
    speedRun = await require('./speed/speed-run').analyze(root, Object.assign({}, opts, { files: ctx.files, read: (f) => ctx.read(f), python }));
  }
  return scoreProject(root, Object.assign({}, opts, { testRuns, lookRun, speedRun, deep: parts }));
}

module.exports = { deepScore, runners };
