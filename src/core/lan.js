'use strict';
// Доступ с телефона (ответ Алексея 24.10: «ну можно и открыть»). По умолчанию сервер слышит
// только 127.0.0.1. По кнопке «Открыть доступ с телефона» он слушает ещё адрес ПК в домашней
// сети, а правило брандмауэра Windows на порт ставится с правами администратора - Windows
// сама спросит разрешение (окно UAC). Кнопка «Закрыть порт» убирает правило и слушатель.
// В сети страница открывается только по ссылке с ключом: ключ знает тот, кто видел экран ПК.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { runSync } = require('./run');

const RULE = 'ProjectScore';

// Адрес ПК в домашней сети (первый частный IPv4 не внутренний).
function lanAddress(ifaces = os.networkInterfaces()) {
  for (const list of Object.values(ifaces)) {
    for (const a of list || []) {
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a.address)) return a.address;
    }
  }
  return null;
}

function newKey() {
  return crypto.randomBytes(12).toString('base64url');
}

// Команда netsh для правила; запуск с повышением прав - через PowerShell Start-Process -Verb RunAs.
function firewallCommand(action, port) {
  const p = Number(port);
  if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error('bad port');
  const netsh = action === 'open'
    ? `advfirewall firewall add rule name=${RULE} dir=in action=allow protocol=TCP localport=${p} profile=private`
    : `advfirewall firewall delete rule name=${RULE}`;
  return ['powershell', ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath netsh -ArgumentList '${netsh}' -Verb RunAs -WindowStyle Hidden -Wait`]];
}

// opts.run - запуск команды (в тестах - подделка: правило в тестах НИКОГДА не ставится).
function firewall(action, port, opts = {}) {
  const [cmd, args] = firewallCommand(action, port);
  const r = (opts.run || runSync)(cmd, args, { timeout: 120000 });
  return { ok: r.code === 0 && !r.error, code: r.code, error: r.error || null };
}

// Сохранить поля настроек (только переданные), остальное в файле не трогается.
function saveSettings(fields, opts = {}) {
  const { dataDir } = require('./settings');
  const dir = opts.dir || dataDir(opts.env);
  const file = path.join(dir, 'settings.json');
  let json = {};
  try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { json = {}; }
  if (!json || typeof json !== 'object' || Array.isArray(json)) json = {};
  Object.assign(json, fields);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  return file;
}

module.exports = { lanAddress, newKey, firewallCommand, firewall, saveSettings, RULE };
