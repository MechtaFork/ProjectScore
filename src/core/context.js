'use strict';
// Общее для анализаторов одного проекта: список файлов и тексты читаются один раз.

const path = require('path');
const { listFiles, readText, isGitRepo, FIXTURE_RE, VENDOR_RE } = require('./files');

function makeContext(root, opts = {}) {
  const files = opts.files || listFiles(root);
  const cache = new Map();
  return {
    root,
    files,
    git: isGitRepo(root),
    read(f) {
      if (!cache.has(f)) cache.set(f, readText(path.join(root, f)));
      return cache.get(f);
    },
    // Свои файлы проекта: без образцов для тестов и чужого кода.
    own() {
      return files.filter((f) => !FIXTURE_RE.test(f) && !VENDOR_RE.test(f));
    },
  };
}

// Контекст из opts (общий для всех разделов оценки) или новый.
function ctxOf(root, opts = {}) {
  if (opts.ctx && opts.ctx.root === root) return opts.ctx;
  return makeContext(root, opts);
}

module.exports = { makeContext, ctxOf };
