#!/usr/bin/env node
'use strict';
const { main } = require('../src/cli');

main(process.argv.slice(2)).then((r) => {
  if (!r.server) process.exitCode = r.code;
}, (e) => {
  process.stderr.write(`${e && e.stack ? e.stack : e}\n`);
  process.exitCode = 1;
});
