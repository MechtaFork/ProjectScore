'use strict';
// Итог оценки словами (этап 9): сильные и слабые стороны (3-5 пунктов каждого) и «за что
// снято» по разделам. Всё строится из готового отчёта - без новых проверок.

const { SECTIONS } = require('./sections');
const { wellChecked } = require('./format');
const NAMES = {
  tests: { ru: 'Тесты', en: 'Tests' },
  code: { ru: 'Код', en: 'Code' },
  security: { ru: 'Безопасность и личное', en: 'Security and privacy' },
  look: { ru: 'Вид', en: 'Look' },
  build: { ru: 'Сборка и выпуск', en: 'Build and release' },
  docs: { ru: 'Оформление', en: 'Docs' },
  speed: { ru: 'Скорость и память', en: 'Speed and memory' },
};
const LEVEL_ORDER = { A: 0, B: 1, V: 2 };

// Сильная сторона: раздел с высоким баллом - словами, что именно в порядке.
function strengths(report, max = 5) {
  const out = [];
  // Только разделы, где сделано больше половины проверок (Б19): 100 по одной проверке из пяти - не сильная сторона.
  const secs = report.sections.filter((s) => s.score !== null && s.score >= 85 && wellChecked(s))
    .sort((a, b) => b.score * b.weight - a.score * a.weight);
  for (const s of secs) {
    const ok = s.checks.filter((c) => c.status === 'ok').slice(0, 3);
    if (ok.length === 0) continue;
    const what = (lang) => ok.map((c) => c.name[lang].replace(/^[^:]+:\s*/, '')).join(', ');
    out.push({ section: s.id, score: s.score, text: { ru: `${NAMES[s.id].ru} ${s.score}/100: ${what('ru')}`, en: `${NAMES[s.id].en} ${s.score}/100: ${what('en')}` } });
    if (out.length >= max) break;
  }
  return out;
}

// Слабая сторона: самые тяжёлые находки (А, потом Б), по одной на правило, с весом раздела.
function weaknesses(report, max = 5) {
  const weight = new Map(SECTIONS.map((s) => [s.id, s.weight]));
  const all = report.sections.flatMap((s) => s.findings.map((f) => Object.assign({ section: s.id }, f)));
  all.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || weight.get(b.section) - weight.get(a.section));
  const seen = new Set();
  const out = [];
  for (const f of all) {
    if (f.level === 'V' || seen.has(f.rule)) continue;
    seen.add(f.rule);
    out.push({ section: f.section, level: f.level, rule: f.rule, text: { ru: `${NAMES[f.section].ru}: ${f.text.ru.title}`, en: `${NAMES[f.section].en}: ${f.text.en.title}` } });
    if (out.length >= max) break;
  }
  // Если серьёзного нет - мелочи тоже слабые стороны, но только если их много.
  if (out.length < 3) {
    for (const f of all.filter((x) => x.level === 'V')) {
      if (seen.has(f.rule)) continue;
      seen.add(f.rule);
      out.push({ section: f.section, level: f.level, rule: f.rule, text: { ru: `${NAMES[f.section].ru}: ${f.text.ru.title}`, en: `${NAMES[f.section].en}: ${f.text.en.title}` } });
      if (out.length >= 3) break;
    }
  }
  return out;
}

// «За что снято»: по разделам - сколько баллов сняло каждое правило (с потолком на правило).
function lost(report) {
  const out = [];
  // «Модели» с весом - тоже раздел общего балла (ревью 30.10, Б18).
  const mdl = report.extras && report.extras.models;
  const weighted = mdl && mdl.weight ? [Object.assign({ id: 'models' }, mdl)] : [];
  for (const s of [...report.sections, ...weighted]) {
    if (s.score === null || s.score === undefined) continue;
    const rules = Object.entries(s.lost || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    if (!rules.length) continue;
    out.push({
      section: s.id,
      total: Math.min(100, rules.reduce((a, [, n]) => a + n, 0)),
      rules: rules.map(([rule, points]) => {
        const f = s.findings.find((x) => x.rule === rule);
        return { rule, points, title: f ? { ru: f.text.ru.title, en: f.text.en.title } : { ru: rule, en: rule } };
      }),
    });
  }
  return out;
}

function summarize(report) {
  return { strengths: strengths(report), weaknesses: weaknesses(report), lost: lost(report) };
}

module.exports = { summarize, strengths, weaknesses, lost, NAMES };
