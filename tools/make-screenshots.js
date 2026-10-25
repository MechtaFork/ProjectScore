'use strict';
// Снимки для README программой: законы страницы сами снимают кадры в test-results/shots
// (headless Chromium, окно на экране не появляется); отсюда нужные кадры копируются в
// docs/screenshots.   node tools/make-screenshots.js
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(ROOT, 'test-results', 'shots');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const PICK = { 'overview-glass-1280.png': 'project.png', 'rating-night-1280.png': 'rating.png', 'tiles-warm-1280.png': 'code-tiles.png', 'overview-light-360.png': 'phone.png' };

/* c8 ignore start - запускается руками */
if (require.main === module) {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '--config=playwright.config.js', '--workers=1', '-g', 'summary:|rating of all|code tiles'], { cwd: ROOT, stdio: 'inherit', windowsHide: true });
  if (r.status !== 0) process.exit(r.status || 1);
  fs.mkdirSync(OUT, { recursive: true });
  for (const [from, to] of Object.entries(PICK)) fs.copyFileSync(path.join(SHOTS, from), path.join(OUT, to));
  console.log(`copied ${Object.keys(PICK).length} screenshots to docs/screenshots`);
}
/* c8 ignore stop */
