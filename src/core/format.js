'use strict';
// Общий формат результата анализаторов: находки, проверки, раздел.
// Все анализаторы (по языкам и разделам) отдают одно и то же, поэтому страница, консоль
// и подсчёт баллов о них ничего не знают.
//
// Находка: { level: 'A'|'B'|'V', rule, file, line, points, params, text: {ru, en} }
//   A - ломает, B - заметно, V - мелочь (на странице А/Б/В).
// Проверка: { id, status: 'ok'|'fail'|'skip'|'na', note }
//   skip - не проверено (нечем или нет данных), na - не нужна этому проекту.
// Раздел: { id, weight, score: 0..100 | null, checks, findings, note }
//   score === null - раздел «не проверено»: это не ноль и в общий балл не идёт.

const { render, note: noteText, CHECKS } = require('./messages');

const LEVELS = Object.freeze(['A', 'B', 'V']);
// Сколько баллов снимает одна находка.
const POINTS = Object.freeze({ A: 30, B: 15, V: 5 });
// Одно правило снимает не больше двух своих находок: десять файлов с тире - это одна
// привычка, а не десять разных бед.
const RULE_CAP = 2;
const CHECK_STATUS = Object.freeze(['ok', 'fail', 'skip', 'na']);

function finding(level, rule, opts = {}) {
  if (!LEVELS.includes(level)) throw new Error(`bad level: ${level}`);
  if (typeof rule !== 'string' || !rule) throw new Error('rule is required');
  const line = opts.line === undefined || opts.line === null ? null : opts.line;
  if (line !== null && !(Number.isInteger(line) && line >= 1)) throw new Error(`bad line: ${line}`);
  const params = Object.assign({}, opts.params || {});
  if (opts.file && params.file === undefined) params.file = opts.file;
  return {
    level,
    rule,
    file: opts.file ? String(opts.file).replace(/\\/g, '/') : null,
    line,
    points: POINTS[level],
    params,
    text: render(rule, params),
  };
}

function check(id, status, noteId, params) {
  if (!CHECK_STATUS.includes(status)) throw new Error(`bad check status: ${status}`);
  return { id, status, name: CHECKS[id] || { ru: id, en: id }, note: noteId ? noteText(noteId, params) : null };
}

// Сколько баллов снимают находки с учётом потолка на правило.
function deductions(findings) {
  const perRule = new Map();
  for (const f of findings) {
    const list = perRule.get(f.rule) || [];
    list.push(f.points);
    perRule.set(f.rule, list);
  }
  let total = 0;
  const byRule = {};
  for (const [rule, pts] of perRule) {
    const sorted = pts.slice().sort((a, b) => b - a).slice(0, RULE_CAP);
    const sum = sorted.reduce((a, b) => a + b, 0);
    byRule[rule] = sum;
    total += sum;
  }
  return { total, byRule };
}

// Балл раздела по его проверкам и находкам. Ни одной сделанной проверки - null.
function sectionScore(checks, findings) {
  const done = checks.filter((c) => c.status === 'ok' || c.status === 'fail');
  if (done.length === 0) return null;
  return Math.max(0, 100 - deductions(findings).total);
}

// Сколько проверок раздела сделано из нужных этому проекту (ревью 30.10, Б19; ответ Алексея «1»):
// na - не нужна и не считается, skip - не сделана. Балл раздела, где сделано не больше половины, -
// не «сильная сторона» и не идёт в рейтинг (по одной проверке из пяти 100 - не качество).
function checkedOf(checks) {
  const need = checks.filter((c) => c.status !== 'na');
  return { done: need.filter((c) => c.status === 'ok' || c.status === 'fail').length, total: need.length };
}
function wellChecked(section) {
  const c = section && section.checked;
  if (!c || typeof c.done !== 'number' || typeof c.total !== 'number') return section && section.score !== null && section.score !== undefined;
  return c.total > 0 && c.done * 2 > c.total;
}

function sectionResult(id, weight, checks, findings, extra = {}) {
  const order = { A: 0, B: 1, V: 2 };
  const sorted = findings.slice().sort((a, b) => order[a.level] - order[b.level]
    || String(a.file).localeCompare(String(b.file)) || (a.line || 0) - (b.line || 0));
  const score = sectionScore(checks, findings);
  return Object.assign({ id, weight, score, checks, findings: sorted, lost: deductions(findings).byRule, note: null, checked: checkedOf(checks) }, extra);
}

function notChecked(id, weight, stage) {
  return { id, weight, score: null, checks: [], findings: [], lost: {}, note: noteText('stage', { stage }), checked: { done: 0, total: 0 } };
}

module.exports = { LEVELS, POINTS, RULE_CAP, finding, check, deductions, sectionScore, sectionResult, notChecked, checkedOf, wellChecked };
