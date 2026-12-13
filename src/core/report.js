'use strict';
// Оценка проекта целиком: все разделы, общий балл. Разделы, которые ещё не умеем
// проверять, приходят «не проверено» с номером этапа.

const fs = require('fs');
const path = require('path');
const { SECTIONS } = require('./sections');
const { notChecked, sectionResult } = require('./format');
const { overall } = require('./score');
const { makeContext } = require('./context');
const docs = require('./analyzers/docs');
const security = require('./analyzers/security');
const build = require('./analyzers/build');
const health = require('./analyzers/health');
const tests = require('./analyzers/tests');
const code = require('./analyzers/code');
const look = require('./analyzers/look');
const speed = require('./analyzers/speed');
const cycle = require('./analyzers/cycle');
const models = require('./analyzers/models');
const MODELS_WEIGHT = 10;          // «Модели»: вес только у проектов с моделями (Алексей 26.10)
const { summarize } = require('./summary');
const { projectVersion } = require('./history');
const pkg = require('../../package.json');

const ANALYZERS = { tests: tests.analyze, code: code.analyze, look: look.analyze, speed: speed.analyze, docs: docs.analyze, security: security.analyze, build: build.analyze };

function scoreProject(dir, opts = {}) {
  const root = path.resolve(dir);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    const err = new Error(`not a folder: ${root}`);
    err.code = 'ENOTDIR';
    throw err;
  }
  // Быстрая оценка (рейтинг «все мои») - без сети и без npm audit.
  const o = Object.assign({}, opts, { ctx: makeContext(root) });
  if (opts.quick) { o.network = false; o.audit = false; }
  const sections = SECTIONS.map((s) => (ANALYZERS[s.id] ? ANALYZERS[s.id](root, o) : notChecked(s.id, s.weight, s.stage)));
  const extras = health.analyze(root, o);
  const findings = sections.flatMap((s) => s.findings.map((f) => Object.assign({ section: s.id }, f)));
  const report = {
    tool: 'ProjectScore',
    version: pkg.version,
    project: { path: root, name: path.basename(root) },
    projectVersion: projectVersion(root),
    date: (opts.now || new Date()).toISOString(),
    deep: !!opts.deep,
    overall: overall(sections),
    counts: {
      A: findings.filter((f) => f.level === 'A').length,
      B: findings.filter((f) => f.level === 'B').length,
      V: findings.filter((f) => f.level === 'V').length,
    },
    sections,
    extras,
  };
  // Требования скилла project-cycle галочками и итог словами (этап 9).
  const mdl = models.analyze(root, o);
  if (mdl) {
    // «Модели» - с весом MODELS_WEIGHT, но только у проектов, где модели есть (ответ Алексея 26.10)
    if (mdl.tiles && mdl.tiles.length) {
      const ms = sectionResult('models', MODELS_WEIGHT, mdl.checks, mdl.findings);
      mdl.weight = MODELS_WEIGHT;
      mdl.score = ms.score;
      mdl.lost = ms.lost;
      report.overall = overall(sections, [ms]);
    }
    report.extras.models = mdl;
  }
  report.extras.cycle = cycle.analyze(root, report, o);
  report.summary = summarize(report);
  return report;
}

module.exports = { scoreProject, ANALYZERS };
