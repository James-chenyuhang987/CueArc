const test = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { createUpdates, newer, selectRelease, request } = require('./updates.cjs');
const hash = b => createHash('sha256').update(b).digest('hex');
const binary = Buffer.from('isolated fixture');
const filename = 'CueArc-macOS-arm64.zip';
const sums = Buffer.from(hash(binary) + '  ' + filename + '\n');
function release() {
  const asset = (name, bytes) => ({ name, size: bytes.length, digest: 'sha256:' + hash(bytes), state: 'uploaded',
    browser_download_url: 'https://github.com/James-chenyuhang987/CueArc/releases/download/v1.10.0/' + name });
  return {tag_name:'v1.10.0', draft:false, prerelease:false, assets:[
    asset(filename,binary), asset('SHA256SUMS.txt',sums), asset('CueArc-Windows-x64-Setup.exe', binary),
    asset('CueArc-macOS-x64.zip', binary),
  ]};
}
function fixture(t, modify, changed = {}) {
  const data = fs.mkdtempSync(path.join(tmpdir(), 'cuearc-version-'));
  t.after(() => fs.rmSync(data, {recursive:true,force:true}));
  const requests = [], installs = [];
  const config = { data, version:'1.9.0', platform:'darwin', arch:'arm64',
    read: async (url, signal) => {
      requests.push(url);
      const bytes = url.endsWith('latest') ? Buffer.from(JSON.stringify(release())) :
        url.endsWith('.txt') ? sums : binary;
      return [modify ? modify(bytes,url,signal) : bytes];
    }, apply: async (job, restart) => installs.push([job.release.version,restart]), ...changed };
  return { app:createUpdates(config), installs, requests, config };
}

test('numeric stable ordering, architecture, release origin and exact asset names', async () => {
  assert.ok(newer('1.10.0','1.9.3'));
  for (const v of ['1.9.3','1.9.2','2.0.0-beta','1.9.4+1','latest']) assert.ok(!newer(v,'1.9.3'));
  assert.equal(selectRelease(release(),'1.10.0','darwin','arm64'),null);
  assert.equal(selectRelease(release(),'1.0.0','darwin','x64').binary.name,'CueArc-macOS-x64.zip');
  assert.equal(selectRelease(release(),'1.0.0','win32','x64').binary.name,'CueArc-Windows-x64-Setup.exe');
  for (const tamper of [r => r.draft=true, r => r.prerelease=true, r => r.assets[0].browser_download_url='https://example.org',
    r => r.assets.push(r.assets[0]), r => delete r.assets[0].digest]) {
    const r=release(); tamper(r);
    assert.throws(()=>selectRelease(r,'1.0.0','darwin','arm64'));
  }
  await assert.rejects(request('http://github.com'));
  await assert.rejects(request('https://github.com.invalid/'));
});

test('single background check, no installation until normal quit', async t => {
  const {app, installs, requests} = fixture(t);
  await Promise.all([app.check(), app.check()]);
  assert.equal(requests.length,3);
  assert.equal(app.state().phase,'ready');
  assert.equal(installs.length,0);
  await app.onQuit(false);
  await app.onQuit(true);
  assert.deepEqual(installs,[['1.10.0',false]]);
});

test('automatic updates can be disabled, manual updates require explicit restart', async t => {
  const {app, config, installs, requests} = fixture(t);
  app.toggle(false);
  const next = createUpdates(config);
  await next.check();
  assert.equal(requests.length,0);
  await next.check(true);
  assert.equal(next.state().phase,'ready');
  assert.equal(await next.onQuit(false),false);
  assert.equal(installs.length,0);
  const manual = createUpdates(config);
  await manual.check(true);
  assert.equal(requests.length,5, 'uses a verified cached installer');
  await manual.onQuit(true);
  assert.deepEqual(installs,[['1.10.0',true]]);
});

test('offline, modified checksum, truncated, oversized and corrupt packages never install', async t => {
  for (const modify of [
    () => { throw new Error('offline'); },
    (b,url)=>url.endsWith('txt')?Buffer.alloc(b.length):b,
    (b,url)=>url.endsWith('zip')?b.subarray(2):b,
    (b,url)=>url.endsWith('zip')?Buffer.concat([b,b]):b,
    (b,url)=>url.endsWith('zip')?Buffer.alloc(b.length):b,
  ]) {
    const {app,installs} = fixture(t,modify);
    await app.check();
    assert.equal(app.state().phase,'error');
    await app.onQuit(true);
    assert.equal(installs.length,0);
  }
});
test('turning off updates cancels a pending install even when already downloaded', async t => {
  const {app,installs} = fixture(t);
  await app.check();
  app.toggle(false);
  await app.onQuit(false);
  assert.equal(installs.length,0);
});
test('a modified local cache fails final verification', async t => {
  const {app, config} = fixture(t, null, {apply:undefined});
  await app.check();
  fs.writeFileSync(path.join(config.data,'updates','1.10.0-'+filename), Buffer.alloc(binary.length));
  await assert.rejects(app.onQuit(false),/checksum/);
});

test('closing during a toggle never starts another download', async t => {
  const {app,requests,installs}=fixture(t);
  const first=app.check();
  app.toggle(false);
  app.toggle(true);
  await app.onQuit(false);
  await first;
  await app.check();
  assert.equal(requests.length,1);
  assert.equal(installs.length,0);
});
