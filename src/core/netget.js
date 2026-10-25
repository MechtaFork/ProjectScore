'use strict';
// Отдельный процесс для одного GET-запроса: node netget.js <url> [файл-токена].
// Токен читается здесь из файла и уходит только в заголовок запроса: его нет ни в
// командной строке, ни в выводе. Вывод - JSON { status, body } или { error }.
// Нужен, чтобы синхронные анализаторы могли спросить Gitea/GitHub с тайм-аутом.

const fs = require('fs');

async function get(url, tokenFile, timeoutMs = 8000) {
  const headers = { Accept: 'application/json' };
  if (tokenFile) {
    let token = '';
    try { token = fs.readFileSync(tokenFile, 'utf8').trim(); } catch { token = ''; }
    if (token) headers.Authorization = `token ${token}`;
  }
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    const text = await r.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    return { status: r.status, body };
  } catch (e) {
    return { error: String(e && e.name ? e.name : e) };
  }
}

/* c8 ignore start - запускается отдельным процессом */
if (require.main === module) {
  get(process.argv[2], process.argv[3]).then((r) => process.stdout.write(JSON.stringify(r)));
}
/* c8 ignore stop */

module.exports = { get };
