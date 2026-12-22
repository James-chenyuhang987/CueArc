// Exercise the actual release ZIP and its packaged swap helper on a throwaway copy.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { installMac } = require('../../desktop/updates.cjs');
const { version } = require('../../desktop/package.json');

async function check(archive, app) {
  const executable = path.join(app, 'Contents/MacOS/CueArc');
  const helper = path.join(app, 'Contents/Resources/cuearc/CueArc/CueArc');
  const before = fs.statSync(app).ino;
  const signature = () => execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  await assert.rejects(installMac(archive, version + '.invalid', executable, helper), /unexpected app/);
  assert.equal(fs.statSync(app).ino, before);
  signature();
  await installMac(archive, version, executable, helper);
  assert.notEqual(fs.statSync(app).ino, before);
  signature();
  console.log('Verified both rejected and successful macOS updates.');
}

check(...process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
