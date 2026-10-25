'use strict';
// c8 пишет в coverage/coverage-summary.json полные пути файлов - с личной папкой на
// диске. Отчёт лежит в репо, поэтому пути делаем относительными от корня проекта.
//   node tools/coverage-relative.js [файл]
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

function relativize(summary, root) {
  const out = {};
  for (const [k, v] of Object.entries(summary)) {
    const rel = k === 'total' ? k : path.relative(root, k).replace(/\\/g, '/');
    out[rel] = v;
  }
  return out;
}

/* c8 ignore start - запускается из npm run test:cov */
if (require.main === module) {
  const file = process.argv[2] || path.join(ROOT, 'coverage', 'coverage-summary.json');
  if (fs.existsSync(file)) {
    const data = relativize(JSON.parse(fs.readFileSync(file, 'utf8')), ROOT);
    fs.writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`);
  }
}
/* c8 ignore stop */

module.exports = { relativize };
