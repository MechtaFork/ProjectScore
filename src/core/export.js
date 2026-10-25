'use strict';
// Отчёт файлом (этап 9): Markdown и HTML (один файл, стили внутри, без скриптов) в папку
// <данные>/reports - вне репозиториев: отчёты о проектах Алексея в git не попадают.

const fs = require('fs');
const path = require('path');
const { dataDir } = require('./settings');
const { NAMES } = require('./summary');

const LEVEL = { ru: { A: 'А', B: 'Б', V: 'В' }, en: { A: 'A', B: 'B', V: 'C' } };
const T = {
  ru: { title: 'Отчёт ProjectScore', overall: 'Общий балл', checked: 'проверено {w} из {t} весов', notChecked: 'не проверено', sections: 'Разделы', strengths: 'Сильные стороны', weaknesses: 'Слабые стороны', findings: 'Находки', none: 'Замечаний нет', lost: 'За что снято', date: 'Дата', weight: 'вес', extras: 'Без баллов' },
  en: { title: 'ProjectScore report', overall: 'Overall', checked: '{w} of {t} weight checked', notChecked: 'not checked', sections: 'Sections', strengths: 'Strengths', weaknesses: 'Weaknesses', findings: 'Findings', none: 'No findings', lost: 'Points lost', date: 'Date', weight: 'weight', extras: 'No score' },
};
const EXTRA = { health: { ru: 'Здоровье репозитория', en: 'Repository health' }, memory: { ru: 'Память проекта', en: 'Project memory' }, cycle: { ru: 'Требования скилла project-cycle', en: 'project-cycle skill requirements' }, models: { ru: 'Модели', en: 'Models' } };

function fill(s, p) { return s.replace(/\{(\w+)\}/g, (m, k) => (p[k] === undefined ? m : p[k])); }
function num(n, lang) { return lang === 'ru' ? String(n).replace('.', ',') : String(n); }
function where(f) { return f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : ''; }
function md(s) { return String(s).replace(/([\\`*_[\]<>|])/g, '\\$1'); }

function toMarkdown(report, lang = 'ru') {
  const t = T[lang];
  const o = report.overall;
  const out = [];
  out.push(`# ${t.title}: ${md(report.project.name)}`, '');
  out.push(`${t.date}: ${report.date.slice(0, 16).replace('T', ' ')} · ProjectScore ${report.version}`, '');
  out.push(`**${t.overall}: ${o.score === null ? t.notChecked : o.score}** (${fill(t.checked, { w: o.checkedWeight, t: o.totalWeight })})`, '');
  const sm = report.summary || { strengths: [], weaknesses: [], lost: [] };
  if (sm.strengths.length) { out.push(`## ${t.strengths}`, '', ...sm.strengths.map((x) => `- ${md(x.text[lang])}`), ''); }
  if (sm.weaknesses.length) { out.push(`## ${t.weaknesses}`, '', ...sm.weaknesses.map((x) => `- [${LEVEL[lang][x.level]}] ${md(x.text[lang])}`), ''); }
  out.push(`## ${t.sections}`, '', `| | ${t.weight} | |`, '|---|---|---|');
  for (const s of report.sections) out.push(`| ${NAMES[s.id][lang]} | ${s.weight} | ${s.score === null ? t.notChecked : `${s.score}/100`} |`);
  out.push('');
  if (sm.lost.length) {
    out.push(`## ${t.lost}`, '');
    for (const l of sm.lost) out.push(`- ${NAMES[l.section][lang]}: -${l.total} (${l.rules.map((r) => `${md(r.title[lang])} -${r.points}`).join('; ')})`);
    out.push('');
  }
  for (const s of report.sections.filter((x) => x.findings.length)) {
    out.push(`## ${NAMES[s.id][lang]}: ${t.findings}`, '');
    for (const f of s.findings) {
      out.push(`- **[${LEVEL[lang][f.level]}] ${md(f.text[lang].title)}**${f.file ? ` - \`${where(f)}\`` : ''}`);
      out.push(`  ${md(f.text[lang].why)} ${md(f.text[lang].fix)}`.trimEnd());
    }
    out.push('');
  }
  for (const x of Object.values(report.extras || {})) {
    out.push(`## ${EXTRA[x.id] ? EXTRA[x.id][lang] : x.id} (${t.extras})`, '');
    for (const c of x.checks) out.push(`- ${{ ok: '[x]', fail: '[ ]', skip: '[?]', na: '[-]' }[c.status]} ${md(c.name[lang])}${c.note ? ` (${md(c.note[lang])})` : ''}`);
    for (const f of x.findings) out.push(`- [${LEVEL[lang][f.level]}] ${md(f.text[lang].title)}`);
    out.push('');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function toHtml(report, lang = 'ru') {
  const t = T[lang];
  const o = report.overall;
  const sm = report.summary || { strengths: [], weaknesses: [], lost: [] };
  const color = (v) => (v === null ? '#6b7280' : v >= 85 ? '#087556' : v >= 60 ? '#8a5a00' : '#b42318');
  const rows = report.sections.map((s) => `<tr><td>${esc(NAMES[s.id][lang])}</td><td>${s.weight}</td><td style="color:${color(s.score)};font-weight:700">${s.score === null ? esc(t.notChecked) : `${s.score}/100`}</td></tr>`).join('');
  const finds = report.sections.filter((x) => x.findings.length).map((s) => `<h2>${esc(NAMES[s.id][lang])}: ${esc(t.findings)}</h2><ul>${s.findings.map((f) => `<li><span class="lvl lvl-${f.level}">${LEVEL[lang][f.level]}</span> <b>${esc(f.text[lang].title)}</b>${f.file ? ` <code>${esc(where(f))}</code>` : ''}<br>${esc(f.text[lang].why)} ${esc(f.text[lang].fix)}</li>`).join('')}</ul>`).join('');
  const list = (arr, lvl) => arr.map((x) => `<li>${lvl && x.level ? `<span class="lvl lvl-${x.level}">${LEVEL[lang][x.level]}</span> ` : ''}${esc(x.text[lang])}</li>`).join('');
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.title)}: ${esc(report.project.name)}</title>
<style>
body{font:16px/1.5 "Segoe UI",system-ui,sans-serif;color:#1b2030;background:#f6f7fb;margin:0;padding:16px}
main{max-width:920px;margin:0 auto;background:#fff;border-radius:14px;padding:20px 24px;box-shadow:0 4px 20px rgba(0,0,0,.08)}
h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:22px 0 8px}.muted{color:#4b5563;font-size:14px}
.big{font-size:44px;font-weight:800;color:${color(o.score)}}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #e5e7eb;padding:6px 8px}
code{font:13px Consolas,monospace;background:#f1f3f8;padding:1px 4px;border-radius:4px;overflow-wrap:anywhere}li{margin:6px 0}
.lvl{display:inline-block;min-width:20px;text-align:center;border-radius:6px;color:#fff;font-weight:700;font-size:13px}
.lvl-A{background:#b42318}.lvl-B{background:#8a5a00}.lvl-V{background:#475467}
</style></head><body><main>
<h1>${esc(t.title)}: ${esc(report.project.name)}</h1>
<p class="muted">${esc(report.project.path)} · ${esc(report.date.slice(0, 16).replace('T', ' '))} · ProjectScore ${esc(report.version)}</p>
<p><span class="big">${o.score === null ? esc(t.notChecked) : o.score}</span> <span class="muted">${esc(t.overall)}, ${esc(fill(t.checked, { w: o.checkedWeight, t: o.totalWeight }))}</span></p>
${sm.strengths.length ? `<h2>${esc(t.strengths)}</h2><ul>${list(sm.strengths)}</ul>` : ''}
${sm.weaknesses.length ? `<h2>${esc(t.weaknesses)}</h2><ul>${list(sm.weaknesses, true)}</ul>` : ''}
<h2>${esc(t.sections)}</h2><table>${rows}</table>
${finds || `<p>${esc(t.none)}</p>`}
</main></body></html>
`;
}

function stamp(d) { return String(d).slice(0, 19).replace(/[:T]/g, '-'); }

// Сохранить оба файла в <данные>/reports. Возвращает { md, html }.
function save(report, opts = {}) {
  const dir = path.join(opts.dataDir || dataDir(opts.env), 'reports');
  fs.mkdirSync(dir, { recursive: true });
  const base = `${report.project.name.replace(/[^\w.-]+/g, '_')}-${stamp(report.date)}-${opts.lang || 'ru'}`;
  const mdFile = path.join(dir, `${base}.md`);
  const htmlFile = path.join(dir, `${base}.html`);
  fs.writeFileSync(mdFile, toMarkdown(report, opts.lang || 'ru'));
  fs.writeFileSync(htmlFile, toHtml(report, opts.lang || 'ru'));
  return { md: mdFile, html: htmlFile, dir };
}

module.exports = { toMarkdown, toHtml, save, num };
