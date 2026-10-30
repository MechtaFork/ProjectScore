'use strict';
// Прогон тестов ВСЕХ проектов (Алексей 26.10: «скрипт, который я могу запустить, прогонит тесты всех проектов через
// projectscore и запишет все в какой-то файл»). Те же прогонщики, что у кнопки «полный прогон» (deep.runners: Python,
// JS/браузер, C#, моды) - во временной копии, окна невидимы, приоритет пониженный. Отчёт пишется ПОСЛЕ КАЖДОГО
// проекта (оборвался прогон - сделанное уже в файле): отчёты\тесты-ГГГГ-ММ-ДД_ЧЧ-ММ.md и .json рядом.
// Запуск: Прогон-тестов-всех-проектов.bat или `node tools/run-all-tests.js [--only Имя,Имя]`.

const fs = require('fs');
const path = require('path');
const { load } = require('../src/core/settings');
const { listProjects } = require('../src/core/projects');
const { runners } = require('../src/core/deep');
const { makeContext } = require('../src/core/context');

const { describe, verdict, markdown, stamp } = require('../src/core/runall');
const { workBranch } = require('../src/core/repo');
const { noteText } = require('../src/core/tests/notes');

async function main(argv) {
  const only = (() => { const i = argv.indexOf('--only'); return i >= 0 ? argv[i + 1].split(',').map((s) => s.trim().toLowerCase()) : null; })();
  const { settings } = load({ env: process.env });
  let projects = listProjects(settings);
  if (only) projects = projects.filter((p) => only.includes(String(p.name).toLowerCase()) || only.includes(String(p.title).toLowerCase()));
  const outDir = path.join(__dirname, '..', 'отчёты');
  fs.mkdirSync(outDir, { recursive: true });
  const base = path.join(outDir, `тесты-${stamp()}`);
  const res = { started: new Date().toISOString(), total: projects.length, finished: false, projects: [] };
  const save = () => {
    fs.writeFileSync(`${base}.md`, markdown(res));
    fs.writeFileSync(`${base}.json`, JSON.stringify(res, null, 1));
  };
  save();
  console.log(`проектов: ${projects.length}; отчёт: ${base}.md`);
  for (let i = 0; i < projects.length; i++) {
    const p = projects[i];
    const t0 = Date.now();
    const entry = { title: p.title || p.name, rel: p.rel, runs: [], verdict: '', seconds: 0 };
    process.stdout.write(`${i + 1}/${projects.length} ${entry.title} ... `);
    try {
      const ctx = makeContext(p.path);
      const read = (f) => ctx.read(f);
      for (const [lang, mod] of Object.entries(runners())) {
        const r = await mod.analyze(p.path, Object.assign({}, settings, { files: ctx.files, read, deep: {} }));
        const d = describe(Object.assign({ lang }, r));
        if (d) entry.runs.push(d);
      }
    } catch (e) {
      entry.error = String((e && e.message) || e);
    }
    // Пусто в текущей ветке, работа в другой (TennisAi: dev / worktree wip) - сказать прямо (Б6).
    if (!entry.runs.length) {
      const wb = workBranch(p.path);
      if (wb) entry.note = noteText(`work-in-branch:${wb}`);
    }
    entry.verdict = entry.error && !entry.runs.length ? 'НЕ ЗАПУСТИЛИСЬ' : verdict(entry.runs);
    entry.seconds = Math.round((Date.now() - t0) / 1000);
    res.projects.push(entry);
    save();
    console.log(`${entry.verdict} (${entry.seconds} с)`);
  }
  res.finished = true;
  res.ended = new Date().toISOString();
  save();
  console.log(`готово; отчёт: ${base}.md`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => { console.error(e); process.exit(1); });
}

module.exports = { describe, verdict, markdown };
