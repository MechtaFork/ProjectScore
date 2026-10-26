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

const LANG = { python: 'Python', js: 'JS', csharp: 'C#', mods: 'моды' };

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}`;
}

function pct(x) {
  return x === null || x === undefined ? '-' : `${String(x).replace('.', ',')} %`;
}

// Один прогон -> строка отчёта.
function describe(r) {
  if (!r || !r.found) return null;
  const s = r.summary;
  const cov = r.coverage || {};
  return {
    lang: LANG[r.lang] || r.lang,
    ran: !!s,
    total: s ? s.total : null,
    passed: s ? s.passed : null,
    failed: s ? s.failed : null,
    skipped: s ? s.skipped : null,
    seconds: s && s.time !== undefined ? Math.round(s.time) : null,
    coreBranches: cov.core ? cov.core.branches : null,
    allBranches: cov.all ? cov.all.branches : null,
    red: (r.tests || []).filter((t) => t.status === 'failed').map((t) => t.name).slice(0, 10),
    notes: [...(r.notes || []), ...(r.missing && r.missing.length ? [`нет модулей: ${r.missing.join(', ')}`] : [])],
  };
}

function verdict(rows) {
  if (!rows.length) return 'тестов нет';
  if (rows.some((x) => !x.ran)) return 'НЕ ЗАПУСТИЛИСЬ';
  if (rows.some((x) => x.failed > 0)) return 'КРАСНЫЕ';
  return 'зелёные';
}

function markdown(res) {
  const lines = [`# Прогон тестов всех проектов - ${stamp(new Date(res.started)).replace(/^(\d+)-(\d+)-(\d+)_(\d+)-(\d+)$/, '$3.$2.$1 $4:$5')}`, ''];
  const done = res.projects.length;
  const red = res.projects.filter((p) => p.verdict === 'КРАСНЫЕ').length;
  const broken = res.projects.filter((p) => p.verdict === 'НЕ ЗАПУСТИЛИСЬ').length;
  lines.push(`Проектов: ${done} из ${res.total}${res.finished ? '' : ' (прогон ещё идёт или оборвался)'}; красных: ${red}; не запустились: ${broken}.`);
  lines.push('Покрытие - по ветвям (ядро / весь код без окон). Красные тесты - до 10 имён.', '');
  lines.push('| Проект | Итог | Язык | Тестов | Прошло | Упало | Пропущено | Время | Ядро | Без окон |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const p of res.projects) {
    if (!p.runs.length) { lines.push(`| ${p.title} | ${p.verdict} | - | - | - | - | - | - | - | - |`); continue; }
    for (const r of p.runs) {
      const n = (v) => (v === null || v === undefined ? '-' : v);
      lines.push(`| ${p.title} | ${p.verdict} | ${r.lang} | ${n(r.total)} | ${n(r.passed)} | ${n(r.failed)} | ${n(r.skipped)} | ${r.seconds === null ? '-' : `${r.seconds} с`} | ${pct(r.coreBranches)} | ${pct(r.allBranches)} |`);
    }
  }
  const bad = res.projects.filter((p) => p.verdict === 'КРАСНЫЕ' || p.verdict === 'НЕ ЗАПУСТИЛИСЬ' || p.error);
  if (bad.length) {
    lines.push('', '## Что не так', '');
    for (const p of bad) {
      lines.push(`### ${p.title}`, `Папка: ${p.rel}`);
      if (p.error) lines.push(`- ошибка прогона: ${p.error}`);
      for (const r of p.runs) {
        if (r.red.length) lines.push(`- ${r.lang}, упали: ${r.red.join('; ')}`);
        if (r.notes.length) lines.push(`- ${r.lang}, заметки: ${r.notes.join('; ')}`);
      }
      lines.push('');
    }
  }
  return `${lines.join('\n')}\n`;
}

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
