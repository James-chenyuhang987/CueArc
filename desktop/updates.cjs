// Only the main process selects a source, platform, version or install destination.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const exec = require('node:util').promisify(execFile);
const { Transform, Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const repo = 'James-chenyuhang987/CueArc';
const latest = 'https://api.github.com/repos/' + repo + '/releases/latest';
const allowedHosts = new Set(['api.github.com', 'github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const stable = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/;
const sha = data => createHash('sha256').update(data).digest('hex');
const mb = 1024 ** 2;

function newer(version, current) {
  if (!stable.test(version) || !stable.test(current)) return false;
  const a = version.split('.').map(Number), b = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

function selectRelease(release, current, platform, arch) {
  const tag = release?.tag_name;
  if (typeof tag !== 'string' || !tag.startsWith('v') || release.draft || release.prerelease ||
      !stable.test(tag.slice(1))) throw new Error('invalid release');
  const version = tag.slice(1);
  if (!newer(version, current)) return null;
  const name = platform === 'darwin' && ['arm64', 'x64'].includes(arch) ? 'CueArc-macOS-' + arch + '.zip' :
    platform === 'win32' && arch === 'x64' ? 'CueArc-Windows-x64-Setup.exe' : null;
  function asset(filename, max) {
    const matches = release.assets.filter(a => a.name === filename);
    const a = matches[0], url = 'https://github.com/' + repo + '/releases/download/' + tag + '/' + filename;
    if (!filename || matches.length !== 1 || a.state !== 'uploaded' || a.browser_download_url !== url ||
        !Number.isSafeInteger(a.size) || a.size <= 0 || a.size > max ||
        !/^sha256:[a-f0-9]{64}$/.test(a.digest)) throw new Error('invalid asset');
    return { name: filename, size: a.size, hash: a.digest.slice(7), url };
  }
  return { version, binary: asset(name, 1024 * mb), sums: asset('SHA256SUMS.txt', 16 * 1024) };
}

async function request(url, signal) {
  for (let i = 0; i < 5; i++) {
    const target = new URL(url);
    if (target.protocol !== 'https:' || !allowedHosts.has(target.hostname) || target.port ||
        target.username || target.password) throw new Error('invalid redirect');
    const response = await fetch(target, {
      headers: { 'User-Agent': 'CueArc-Desktop', 'Accept-Encoding': 'identity' }, signal, redirect: 'manual',
    });
    if (response.status === 200) return response.body;
    await response.body?.cancel();
    if (![301, 302, 303, 307, 308].includes(response.status) || !response.headers.get('location')) break;
    url = new URL(response.headers.get('location'), target);
  }
  throw new Error('release unavailable');
}

async function readSmall(body, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > limit) throw new Error('oversized metadata');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function verify(file, asset) {
  const stat = await fsp.lstat(file);
  if (!stat.isFile() || stat.size !== asset.size) throw new Error('invalid size');
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== asset.hash) throw new Error('checksum mismatch');
}

async function download(release, directory, read, signal, progress) {
  const { binary, sums, version } = release;
  const checks = await readSmall(await read(sums.url, signal), sums.size);
  if (checks.length !== sums.size || sha(checks) !== sums.hash ||
      !checks.toString('utf8').split(/\r?\n/).includes(binary.hash + '  ' + binary.name)) {
    throw new Error('unverified release');
  }
  await fsp.mkdir(directory, { mode: 0o700, recursive: true });
  const file = path.join(directory, version + '-' + binary.name);
  try { await verify(file, binary); return file; } catch { /* Re-fetch a missing or damaged cache. */ }
  const { bavail, bsize } = await fsp.statfs(directory);
  if (bavail * bsize < binary.size * 4 + 200 * mb) throw new Error('disk');
  const temp = file + '.part';
  await fsp.rm(temp, { force: true });
  try {
    let received = 0;
    const body = await read(binary.url, signal);
    await pipeline(Readable.from(body), new Transform({
      transform(chunk, _, done) {
        received += chunk.length;
        if (received > binary.size) return done(new Error('oversized binary'));
        progress(Math.floor(received / binary.size * 99));
        done(null, chunk);
      },
    }), fs.createWriteStream(temp, { flags: 'wx', mode: 0o600 }), { signal });
    await verify(temp, binary);
    signal.throwIfAborted();
    await fsp.rename(temp, file);
    return file;
  } finally { await fsp.rm(temp, { force: true }); }
}

async function installMac(file, version, executable, helper) {
  const app = path.resolve(executable, '../../..');
  const parent = path.dirname(app);
  if (!app.endsWith('.app') || parent.startsWith('/Volumes/') || parent.includes('/AppTranslocation/')) {
    throw new Error('read-only app');
  }
  const stage = await fsp.mkdtemp(path.join(parent, '.cuearc-update-'));
  const candidate = path.join(stage, 'CueArc.app');
  try {
    await exec('/usr/bin/ditto', ['-x', '-k', file, stage], { timeout: 90000 });
    const meta = path.join(candidate, 'Contents/Info.plist');
    const { stdout } = await exec('/usr/bin/plutil', ['-convert', 'json', '-o', '-', meta]);
    const info = JSON.parse(stdout);
    if (!(await fsp.lstat(candidate)).isDirectory() || info.CFBundleIdentifier !== 'com.cuearc.desktop' ||
        info.CFBundleExecutable !== 'CueArc' || info.CFBundleShortVersionString !== version) {
      throw new Error('unexpected app');
    }
    await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', candidate], { timeout: 60000 });
    // The existing bundled helper uses a single atomic filesystem exchange. On failure the old app stays put.
    await exec(helper, ['--cuearc-swap', candidate], { timeout: 30000 });
  } finally {
    await fsp.rm(stage, { force: true, recursive: true }).catch(() => {});
  }
}

async function install({ file, release }, restart) {
  await verify(file, release.binary);
  if (process.platform === 'darwin') {
    const helper = path.join(process.resourcesPath, 'cuearc/CueArc/CueArc');
    await installMac(file, release.version, process.execPath, helper);
    await fsp.rm(file, { force: true }).catch(() => {});
  } else if (process.platform === 'win32') {
    const args = ['/S', '--updated'];
    if (restart) args.push('--force-run');
    await new Promise((resolve, reject) => {
      const child = spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
  } else throw new Error('unsupported');
}

function createUpdates({ data, version, platform = process.platform, arch = process.arch, read = request,
                         apply = install, notify = () => {} }) {
  const settings = path.join(data, 'updates.json'), directory = path.join(data, 'updates');
  let automatic = true;
  try { automatic = JSON.parse(fs.readFileSync(settings, 'utf8')).automatic !== false; }
  catch (e) { if (e.code !== 'ENOENT') automatic = false; }
  let state = { automatic, phase: 'idle', version: '', percent: 0, checked: 0 };
  let flight, controller, pending, timer, stopped = false;
  const set = patch => { state = { ...state, ...patch }; notify(state); };
  function check(manual = false) {
    if (stopped || flight || pending || (!manual && !state.automatic)) return flight;
    controller = new AbortController();
    const signal = controller.signal;
    set({ phase: 'checking', percent: 0, version: '' });
    flight = (async () => {
      try {
        const metadata = await readSmall(await read(latest, AbortSignal.any([signal, AbortSignal.timeout(15000)])), 512 * 1024);
        const release = selectRelease(JSON.parse(metadata), version, platform, arch);
        signal.throwIfAborted();
        if (!release) return set({ phase: 'current', checked: Date.now() });
        set({ phase: 'downloading', version: release.version, checked: Date.now() });
        const file = await download(release, directory, read, AbortSignal.any([signal, AbortSignal.timeout(20 * 60000)]),
          percent => { if (!signal.aborted && percent !== state.percent) set({ percent }); });
        signal.throwIfAborted();
        pending = { file, release };
        set({ phase: 'ready', percent: 100 });
      } catch (e) {
        if (!signal.aborted) set({ phase: e.message === 'disk' ? 'disk' : 'error' });
      } finally { flight = undefined; }
    })();
    return flight;
  }
  return {
    state: () => state, check,
    start() {
      if (stopped || timer) return;
      // NSIS cannot remove the installer while it is executing. Only remove our older packages.
      if (platform === 'win32') void fsp.readdir(directory).then(async files => {
        for (const name of files) {
          const match = /^([0-9.]+)-CueArc-Windows-x64-Setup\.exe(?:\.part)?$/.exec(name);
          if (match && (match[1] === version || newer(version, match[1]))) {
            await fsp.unlink(path.join(directory, name)).catch(() => {});
          }
        }
      }).catch(() => {});
      timer = setInterval(() => void check(), 6 * 3600_000);
      timer.unref();
      void check();
    },
    toggle(enabled) {
      if (typeof enabled !== 'boolean') throw new TypeError();
      fs.writeFileSync(settings, JSON.stringify({ automatic: enabled }), { mode: 0o600 });
      if (!enabled) {
        controller?.abort();
        pending = undefined;
        set({ automatic: false, phase: 'idle', version: '', percent: 0 });
      } else {
        set({ automatic: true });
        if (flight) void flight.then(() => check());
        else void check();
      }
    },
    async onQuit(restart) {
      stopped = true;
      clearInterval(timer);
      controller?.abort();
      const update = pending;
      pending = undefined;
      if (!update || (!restart && !state.automatic)) return false;
      await apply(update, restart);
      return true;
    },
  };
}

module.exports = { createUpdates, selectRelease, installMac, newer, verify, request };
