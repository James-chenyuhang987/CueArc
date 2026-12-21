const { app, BrowserWindow, Menu, dialog, session, shell, systemPreferences } = require('electron');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const windows = process.platform === 'win32';
const mac = process.platform === 'darwin';
const resources = app.isPackaged
  ? path.join(process.resourcesPath, 'cuearc')
  : path.resolve(__dirname, '../dist-pkg/payload');

app.setName('CueArc');
if (process.env.CUEARC_DATA_DIR) {
  const folder = path.resolve(process.env.CUEARC_DATA_DIR);
  fs.mkdirSync(folder, { recursive: true });
  app.setPath('userData', folder);
}
const data = app.getPath('userData');
const logPath = path.join(data, 'backend.log');
let mainWindow;
let backend;
let origin;
let quitting = false;

function focusWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function loadSettings() {
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(data, 'scripts'), { recursive: true });
  fs.copyFileSync(path.join(resources, 'scripts/dev-certs.sh'), path.join(data, 'scripts/dev-certs.sh'));
  const configPath = path.join(data, 'config.env');
  if (!fs.existsSync(configPath)) {
    fs.copyFileSync(path.join(resources, 'config.env'), configPath, fs.constants.COPYFILE_EXCL);
    if (!windows) fs.chmodSync(configPath, 0o600);
  }
  const settings = {};
  for (const line of fs.readFileSync(configPath, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    let value = match[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    settings[match[1]] = value;
  }
  return settings;
}

function isPortAvailable(port) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

async function selectPort(requested) {
  if (requested && (!/^\d{1,5}$/.test(requested) || Number(requested) < 1 || Number(requested) > 65535)) {
    throw new Error('config.env 中的 PORT 必须是 1 到 65535 之间的整数。');
  }
  const candidates = requested ? [Number(requested)] : [3000, 3010, 3011, 3012, 3013, 3014, 3015, 3016, 3017, 3018, 3019];
  for (const port of candidates) {
    if (await isPortAvailable(port)) return port;
  }
  throw new Error('本机端口已被占用。请关闭占用端口的应用，或在 config.env 中指定其他 PORT。');
}

function serverReady(port, build) {
  return new Promise(resolve => {
    const request = http.get({ host: '127.0.0.1', port, timeout: 1000, path: '/' }, response => {
      response.resume();
      resolve(response.statusCode === 200 && response.headers['x-cuearc-backend'] === build
        && response.headers['content-type']?.startsWith('text/html'));
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
}

async function startBackend() {
  const config = { ...process.env, ...loadSettings() };
  const port = await selectPort(config.PORT);
  if (quitting) throw new Error('CueArc 正在退出。');
  const build = randomUUID();
  const fluid = path.join(resources, 'fluidsynth');
  const output = path.join(data, 'output');
  const env = {
    ...config,
    PORT: String(port),
    CUEARC_BACKEND_BUILD: build,
    CUEARC_DESKTOP_PARENT: '1',
    PYTHONUTF8: '1',
    OUTPUT_DIR: path.join(output, 'sessions'),
    PROJECTS_DIR: path.join(output, 'projects'),
    PRACTICE_DIR: path.join(output, 'practice'),
    SCORE_PREFS_PATH: path.join(output, 'score_prefs.json'),
    LLM_CONFIG_PATH: path.join(data, '.secrets', 'llm.json'),
    LOKR_WEIGHTS_DIR: path.join(data, 'lokr_weights'),
    SOUNDFONT_DIR: config.SOUNDFONT_DIR || path.join(resources, 'soundfonts'),
    CUEARC_CERT_DIR: path.join(data, 'frontend', 'certs'),
    PATH: [fluid, ...(mac ? ['/opt/homebrew/bin', '/usr/local/bin'] : []), config.PATH || ''].join(path.delimiter),
  };
  if (mac) env.DYLD_LIBRARY_PATH = [fluid, config.DYLD_LIBRARY_PATH || ''].join(path.delimiter);
  const executable = path.join(resources, 'CueArc', windows ? 'CueArc.exe' : 'CueArc');
  const log = fs.openSync(logPath, 'w', 0o600);
  try {
    backend = spawn(executable, [], { cwd: data, env, windowsHide: true, stdio: ['pipe', log, log] });
  } finally {
    fs.closeSync(log);
  }
  let failure;
  backend.once('error', error => { failure = error; });
  backend.stdin.on('error', () => {});
  backend.once('exit', code => {
    if (origin && !quitting) {
      dialog.showErrorBox('CueArc 本地服务已停止', `服务已退出（${code}）。请重新打开应用。\n日志：${logPath}`);
      app.quit();
    }
  });

  const deadline = Date.now() + 90_000;
  while (!quitting && Date.now() < deadline) {
    if (failure) throw failure;
    if (backend.exitCode !== null || backend.signalCode !== null) {
      throw new Error('本地服务启动失败。');
    }
    if (await serverReady(port, build)) return `http://127.0.0.1:${port}`;
    await delay(300);
  }
  throw new Error('等待本地服务启动超时。');
}

function isLocal(url) {
  try { return !!origin && new URL(url).origin === origin; }
  catch { return false; }
}

function openExternal(url) {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
}

function configureSecurity() {
  const current = session.defaultSession;
  current.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (!contents || !isLocal(requestingOrigin) || !isLocal(contents.getURL())) return false;
    if (permission === 'media') return details.mediaType === 'video';
    return permission === 'fullscreen' || permission === 'clipboard-sanitized-write';
  });
  current.setPermissionRequestHandler(async (contents, permission, callback, details) => {
    const allowed = !!contents && isLocal(contents.getURL()) && isLocal(details.requestingUrl);
    if (!allowed) return callback(false);
    if (permission === 'media' && details.mediaTypes?.length === 1 && details.mediaTypes[0] === 'video') {
      if (mac) {
        try { return callback(await systemPreferences.askForMediaAccess('camera')); }
        catch { return callback(false); }
      }
      return callback(true);
    }
    callback(permission === 'fullscreen' || permission === 'clipboard-sanitized-write');
  });
}

function createMenu() {
  const template = [
    ...(mac ? [{ label: 'CueArc', submenu: [{ role: 'about' }, { type: 'separator' }, { role: 'quit', label: '退出 CueArc' }] }] : []),
    { label: '文件', submenu: [
      { label: '打开作品与配置目录', click: () => { void shell.openPath(data); } },
      { label: '下载新版本', click: () => openExternal('https://github.com/James-chenyuhang987/CueArc-Releases/releases/latest') },
      { type: 'separator' }, { role: mac ? 'close' : 'quit', label: mac ? '关闭窗口' : '退出 CueArc' },
    ] },
    { role: 'editMenu', label: '编辑' },
    { label: '显示', submenu: [{ role: 'reload', label: '重新载入' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu', label: '窗口' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function start() {
  configureSecurity();
  createMenu();
  mainWindow = new BrowserWindow({
    width: 1360, height: 900, minWidth: 800, minHeight: 600,
    title: 'CueArc', backgroundColor: '#0a1428',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isLocal(url)) {
      event.preventDefault();
      openExternal(url);
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isLocal(url)) mainWindow.webContents.downloadURL(url);
    else openExternal(url);
    return { action: 'deny' };
  });
  await mainWindow.loadFile(path.join(__dirname, 'startup.html'));
  origin = await startBackend();
  if (!quitting && !mainWindow.isDestroyed()) await mainWindow.loadURL(origin + '/');
}

function stopBackend() {
  if (!backend || !backend.pid || backend.exitCode !== null || backend.signalCode !== null) return false;
  backend.stdin.end();
  const timeout = setTimeout(() => backend.kill(), 10_000);
  backend.once('close', () => {
    clearTimeout(timeout);
    app.quit();
  });
  return true;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', focusWindow);
  app.on('activate', focusWindow);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (quitting) return;
    quitting = true;
    if (stopBackend()) event.preventDefault();
  });
  app.whenReady().then(start).catch(error => {
    if (quitting) return;
    dialog.showErrorBox('CueArc 启动失败', `${error.message}\n日志：${logPath}`);
    app.quit();
  });
}
