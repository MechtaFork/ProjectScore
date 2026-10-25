'use strict';
// Законы блока «Модели» (добавка 25.10 22:55): модель с метрикой выше/ниже порога своего типа
// даёт свою плитку, без метрики - «не замерено», паспорт игрового ИИ, тяжёлые файлы без LFS.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const fc = require('fast-check');
const models = require('../../src/core/analyzers/models');
const { tmpDir, rm, writeFiles, git } = require('./helpers');

// .safetensors: длина заголовка, заголовок с формами, данные (нули).
function safetensors(shapes) {
  const head = {};
  let off = 0;
  for (const [name, shape] of Object.entries(shapes)) {
    const n = shape.reduce((a, b) => a * b, 1);
    head[name] = { dtype: 'F32', shape, data_offsets: [off, off + n * 4] };
    off += n * 4;
  }
  const hb = Buffer.from(JSON.stringify(head));
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(hb.length));
  return Buffer.concat([len, hb, Buffer.alloc(off)]);
}

function project(files, bins) {
  const d = tmpDir('ps-models-');
  writeFiles(d, files);
  for (const [f, buf] of Object.entries(bins)) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.writeFileSync(path.join(d, f), buf); }
  return d;
}

const HELD = 'def test_holdout_accuracy():\n    acc = evaluate(test_set)\n    assert acc >= 0.9\n';

test('a model above the threshold of its type is good, below is weak, between is acceptable', () => {
  for (const [acc, want] of [[97, 'good'], [92, 'ok'], [80, 'weak']]) {
    const d = project({ 'README.md': `# Spam\n\n## Spam filter\n\nspam model accuracy ${acc} %\n`, 'tests/test_model.py': HELD }, { 'models/spam.safetensors': safetensors({ w: [10, 20], b: [20] }) });
    try {
      const r = models.analyze(d, {});
      const tile = r.tiles[0];
      assert.deepStrictEqual([tile.type, tile.metric, tile.value, tile.verdict, tile.params, tile.heldOut], ['binary', 'accuracy', acc, want, 220, true], String(acc));
      assert.strictEqual(r.findings.some((f) => f.rule === 'models.weak'), want === 'weak');
    } finally { rm(d); }
  }
});

test('law: verdict follows the thresholds for every type and metric', () => {
  const pairs = models.RULES.flatMap((r) => Object.entries(r.metrics).map(([m, th]) => [r.type, m, th]));
  fc.assert(fc.property(fc.constantFrom(...pairs), fc.double({ min: 0, max: 100, noNaN: true }), ([type, metric, [good, ok]], v) => {
    const value = good <= 1 ? v / 100 : v;
    const r = models.verdict(type, metric, value);
    assert.strictEqual(r.verdict, value >= good ? 'good' : value >= ok ? 'ok' : 'weak');
  }), { numRuns: 200, seed: 51 });
  assert.strictEqual(models.verdict('binary', 'bleu', 50), null);
});

test('no metric - "not measured"; metric without a held-out test - flagged too; "training only" listed apart', () => {
  const d = project({ 'README.md': '# Toy\n\nThe toy generator is a training only model.\n' }, { 'models/toy.safetensors': safetensors({ w: [4] }), 'models/other.safetensors': safetensors({ w: [3] }) });
  try {
    const r = models.analyze(d, {});
    assert.deepStrictEqual(r.tiles.map((x) => [x.model, x.verdict, x.training]).sort(), [['other', 'unmeasured', false], ['toy', 'unmeasured', true]]);
    const f = r.findings.find((x) => x.rule === 'models.unmeasured');
    assert.strictEqual(f.params.count, 1, 'the training model is not counted');
    assert.strictEqual(r.checks.find((c) => c.id === 'mQuality').status, 'skip');
  } finally { rm(d); }
  const e = project({ 'README.md': '## MNIST digits\n\naccuracy 99.2 %\n' }, { 'model.safetensors': safetensors({ w: [2] }) });
  try {
    const r = models.analyze(e, {});
    assert.strictEqual(r.tiles[0].verdict, 'good');
    assert.strictEqual(r.tiles[0].heldOut, false);
    assert.ok(r.findings.some((x) => x.rule === 'models.unmeasured'));
  } finally { rm(e); }
});

test('game passport: strong beats random and levels grow - good; strong not stronger than medium - weak', () => {
  const pass = (strongBot) => JSON.stringify({ eval_rounds: 100, levels: { medium: { vs_bot: { win: 0.3, draw: 0.2 }, vs_random: { win: 0.97 } }, strong: { vs_bot: { win: strongBot, draw: 0.1 }, vs_random: { win: 0.99 } } } });
  for (const [bot, want] of [[0.5, 'good'], [0.1, 'weak']]) {
    const d = project({ 'game/models/player.json': pass(bot) }, { 'game/models/player_strong.safetensors': safetensors({ w: [5] }) });
    try {
      const t = models.analyze(d, {}).tiles[0];
      assert.deepStrictEqual([t.type, t.value, t.verdict, t.heldOut, t.levelsGrow], ['game', 99, want, true, want === 'good']);
    } finally { rm(d); }
  }
  assert.strictEqual(models.passportOf('{"levels":{}}'), null);
  assert.strictEqual(models.passportOf('broken'), null);
});

test('heavy model in git without LFS - B; with an LFS rule - fine; no models - no block', () => {
  const d = project({ 'README.md': '# Big\n' }, { 'models/big.safetensors': Buffer.concat([safetensors({ w: [1] }), Buffer.alloc(11 * 1024 * 1024)]) });
  try {
    git(d, 'init', '-q');
    git(d, 'add', '-A');
    let r = models.analyze(d, {});
    assert.ok(r.findings.some((f) => f.rule === 'models.heavy'));
    writeFiles(d, { '.gitattributes': '*.safetensors filter=lfs diff=lfs merge=lfs -text\n' });
    git(d, 'add', '.gitattributes');
    r = models.analyze(d, {});
    assert.ok(!r.findings.some((f) => f.rule === 'models.heavy'));
    const e = tmpDir();
    writeFiles(e, { 'a.py': '' });
    assert.strictEqual(models.analyze(e, {}), null);
    rm(e);
  } finally { rm(d); }
});

test('npz: parameter count from the array headers (needs numpy)', { skip: spawnSync('python', ['-c', 'import numpy'], { windowsHide: true }).status !== 0 && 'no numpy' }, () => {
  const d = tmpDir();
  try {
    for (const [name, fn] of [['plain.npz', 'savez'], ['packed.npz', 'savez_compressed']]) {
      const f = path.join(d, name).replace(/\\/g, '/');
      const r = spawnSync('python', ['-c', `import numpy as np; np.${fn}("${f}", a=np.zeros((3,4)), b=np.zeros(5))`], { windowsHide: true });
      assert.strictEqual(r.status, 0, String(r.stderr));
      assert.strictEqual(models.npzParams(path.join(d, name)), 17, name);
    }
    fs.writeFileSync(path.join(d, 'bad.npz'), 'nope');
    assert.strictEqual(models.npzParams(path.join(d, 'bad.npz')), null);
    assert.strictEqual(models.npyParams("{'descr': '<f8', 'shape': (2, 3), }"), 6);
    assert.strictEqual(models.npyParams('none'), null);
  } finally { rm(d); }
});

test('metrics found in text for every kind of model; unknown context has no type', () => {
  const text = [
    '## Тональность', 'macro-F1 0,82', '## NER', 'entity F1 0.88', '## Переводчик', 'BLEU 27 chrF 51',
    '## Угадай рисунок', 'top-1 81 % top-3 93 %', '## GAN цифры', 'классификатор узнаёт 91 %',
    '## Брак печати', 'recall 0.92', 'ROC-AUC 0.97', '## Кластеры', 'silhouette 0.31',
    '## Паспорт игры', 'побед против случайного 96 %', '## Что-то', 'accuracy 50 %',
  ].join('\n');
  const got = models.metricsFrom(text, 'README.md').map((m) => `${m.type}:${m.metric}:${m.value}`);
  for (const want of ['multiclass:f1:0.82', 'ner:f1:0.88', 'translation:bleu:27', 'translation:chrf:51', 'drawing:top1:81', 'drawing:top3:93', 'gan:recognized:91', 'anomaly:recall:0.92', 'anomaly:auc:0.97', 'cluster:silhouette:0.31', 'game:winrate:96', 'null:accuracy:50']) {
    assert.ok(got.includes(want), `${want} in ${got.join(' ')}`);
  }
  assert.strictEqual(models.safetensorsParams(__filename), null);
  const p = models.passportOf(JSON.stringify({ levels: { only: { vs_random: { win: 0.85 } } } }));
  assert.deepStrictEqual([p.verdict, p.heldOut, p.grows], ['ok', false, true]);
});
