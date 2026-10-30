'use strict';
// Отчёт прогона тестов всех проектов (tools/run-all-tests.js). Ревью 30.10:
//  А2 - итог считается на СТРОКУ языка (зелёный C# не становится «не запустились» из-за JS без node_modules),
//       общий итог проекта - отдельно; в шапке считаются языки, а не проекты;
//  А3 - 0 тестов никогда не «зелёные»;
//  Б5 - причина, хвост вывода и что запускалось - сохраняются; тесты страниц (Playwright) в этом прогоне не идут -
//       так и написано.

const { settle, explain, runVerdict } = require('./tests/notes');

const LANG = { python: 'Python', js: 'JS', csharp: 'C#', mods: 'моды' };
const VERDICT = {
  green: 'зелёные',
  red: 'КРАСНЫЕ',
  'not-run': 'НЕ ЗАПУСТИЛИСЬ',
  none: 'тестов нет',
  'game-missing': 'игра не установлена',
};
// Порядок «хуже - выше» для общего итога проекта.
const RANK = ['red', 'not-run', 'none', 'game-missing', 'green'];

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
  settle(r);
  const s = r.summary;
  const cov = r.coverage || {};
  const v = runVerdict(r);
  const notes = [...(r.notes || [])];
  const missing = (r.missing || []).filter((m) => !/^node_modules\b/.test(m) || !notes.some((n) => String(n).startsWith('no-node-modules')));
  return {
    lang: LANG[r.lang] || r.lang,
    verdict: v,
    ran: v === 'green' || v === 'red',
    total: s ? s.total : null,
    passed: s ? s.passed : null,
    failed: s ? s.failed : null,
    skipped: s ? s.skipped : null,
    seconds: s && s.time !== undefined ? Math.round(s.time) : null,
    coreBranches: cov.core ? cov.core.branches : null,
    allBranches: cov.all ? cov.all.branches : null,
    red: (r.tests || []).filter((t) => t.status === 'failed').map((t) => t.name).slice(0, 10),
    notes,
    why: [explain(notes), missing.length ? `нет модулей: ${missing.join(', ')}` : ''].filter(Boolean).join('; '),
    output: v === 'green' ? null : (r.output ? String(r.output).slice(-1500) : null),
    packages: (r.packages || []).map((p) => `${p.dir}: ${[p.unit, p.web, p.app].filter(Boolean).join(', ')}${p.ran && p.ran.length ? ` (запущено: ${p.ran.join(', ')})` : ''}`),
  };
}

// Общий итог проекта по строкам языков (худший), и строка «тестов нет», если строк нет.
function verdict(rows) {
  if (!rows.length) return VERDICT.none;
  const worst = rows.map((x) => x.verdict || (x.ran ? (x.failed > 0 ? 'red' : 'green') : 'not-run'))
    .sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b))[0];
  return VERDICT[worst];
}

function markdown(res) {
  const lines = [`# Прогон тестов всех проектов - ${stamp(new Date(res.started)).replace(/^(\d+)-(\d+)-(\d+)_(\d+)-(\d+)$/, '$3.$2.$1 $4:$5')}`, ''];
  const done = res.projects.length;
  const rows = res.projects.flatMap((p) => p.runs);
  const count = (v) => rows.filter((r) => r.verdict === v).length;
  lines.push(`Проектов: ${done} из ${res.total}${res.finished ? '' : ' (прогон ещё идёт или оборвался)'}.`);
  lines.push(`Языков (строк): ${rows.length}; зелёных: ${count('green')}; красных: ${count('red')}; не запустились: ${count('not-run')}; тестов нет: ${count('none')}; игра не установлена: ${count('game-missing')}.`);
  lines.push('Итог - у каждой строки языка свой. Покрытие - по ветвям (ядро / весь код без окон). Красные тесты - до 10 имён.');
  lines.push('В этом прогоне идут только unit-тесты: тесты страниц (Playwright) и окон Electron не запускаются - они по кнопке «полный прогон» на странице.', '');
  lines.push('| Проект | Итог | Язык | Тестов | Прошло | Упало | Пропущено | Время | Ядро | Без окон |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|');
  const n = (v) => (v === null || v === undefined ? '-' : v);
  for (const p of res.projects) {
    if (!p.runs.length) { lines.push(`| ${p.title} | ${p.error ? VERDICT['not-run'] : VERDICT.none} | - | - | - | - | - | - | - | - |`); continue; }
    for (const r of p.runs) {
      lines.push(`| ${p.title} | ${VERDICT[r.verdict] || '?'} | ${r.lang} | ${n(r.total)} | ${n(r.passed)} | ${n(r.failed)} | ${n(r.skipped)} | ${r.seconds === null ? '-' : `${r.seconds} с`} | ${pct(r.coreBranches)} | ${pct(r.allBranches)} |`);
    }
  }
  const bad = res.projects.filter((p) => p.error || p.note || p.runs.some((r) => r.verdict !== 'green' || r.why));
  if (bad.length) {
    lines.push('', '## Что не так', '');
    for (const p of bad) {
      lines.push(`### ${p.title}`, `Папка: ${p.rel}`);
      if (p.error) lines.push(`- ошибка прогона: ${p.error}`);
      if (p.note) lines.push(`- ${p.note}`);
      for (const r of p.runs) {
        const head = `- ${r.lang} - ${VERDICT[r.verdict] || '?'}`;
        if (r.red.length) lines.push(`${head}, упали: ${r.red.join('; ')}`);
        else if (r.why) lines.push(`${head}: ${r.why}`);
        else if (r.verdict !== 'green') lines.push(`${head}: причина не известна, смотреть вывод`);
        if (r.red.length && r.why) lines.push(`  - заметки: ${r.why}`);
        if (r.output && r.verdict !== 'green') lines.push('', '```text', r.output.trim().split(/\r?\n/).slice(-15).join('\n'), '```', '');
      }
      lines.push('');
    }
  }
  return `${lines.join('\n')}\n`;
}

module.exports = { describe, verdict, markdown, stamp, VERDICT };
