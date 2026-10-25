'use strict';
// Оценка проекта целиком: все разделы, общий балл. Разделы, которые ещё не умеем
// проверять, приходят «не проверено» с номером этапа.

const fs = require('fs');
const path = require('path');
const { SECTIONS } = require('./sections');
const { notChecked } = require('./format');
const { overall } = require('./score');
const docs = require('./analyzers/docs');
const pkg = require('../../package.json');

const ANALYZERS = { docs: docs.analyze };

function scoreProject(dir, opts = {}) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    const err = new Error(`not a folder: ${root}`);
    err.code = 'ENOTDIR';
    throw err;
  }
  const sections = SECTIONS.map((s) => (ANALYZERS[s.id] ? ANALYZERS[s.id](root, opts) : notChecked(s.id, s.weight, s.stage)));
  const findings = sections.flatMap((s) => s.findings.map((f) => Object.assign({ section: s.id }, f)));
  return {
    tool: 'ProjectScore',
    version: pkg.version,
    project: { path: root, name: path.basename(root) },
    date: (opts.now || new Date()).toISOString(),
    overall: overall(sections),
    counts: {
      A: findings.filter((f) => f.level === 'A').length,
      B: findings.filter((f) => f.level === 'B').length,
      V: findings.filter((f) => f.level === 'V').length,
    },
    sections,
  };
}

module.exports = { scoreProject, ANALYZERS };
