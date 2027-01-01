const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell, systemPreferences } = require('electron');
const { chooseController } = require('./controller.cjs');
const { spawn } = require('node:child_process');
const { startService, stopService } = require('./service.cjs');
const fs = require('node:fs');
const path = require('node:path');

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
let origin;
const shutdown = new AbortController();
let startup;
let stopped = false;
let restartForUpdate = false;
const updates = require('./updates.cjs').createUpdates({
  data, version: app.getVersion(),
  notify(state) {
    if (mainWindow && !mainWindow.isDestroyed() && isLocal(mainWindow.webContents.getURL())) {
      mainWindow.webContents.send('updates:changed', state);
    }
  },
});

function registerUpdates() {
  const handle = (name, callback) => ipcMain.handle('updates:' + name, async (event, value) => {
    if (shutdown.signal.aborted || !mainWindow || mainWindow.isDestroyed() ||
        event.sender !== mainWindow.webContents || event.senderFrame !== event.sender.mainFrame ||
        !isLocal(event.senderFrame.url)) throw new Error('请从 CueArc 主窗口操作。');
    await callback?.(value);
    return updates.state();
  });
  handle('state');
  handle('toggle', enabled => updates.toggle(enabled));
  handle('check', () => { void updates.check(true); });
  handle('restart', async () => {
    if (updates.state().phase !== 'ready') return;
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question', message: '现在更新并重启 CueArc？',
      detail: '请先保存作品。当前演奏和正在生成的音轨将停止。',
      buttons: ['稍后', '更新并重启'], defaultId: 0, cancelId: 0,
    });
    if (response === 1 && updates.state().phase === 'ready') {
      restartForUpdate = true;
      app.quit();
    }
  });
}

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

async function startBackend() {
  const config = { ...process.env, ...loadSettings() };
  const fluid = path.join(resources, 'fluidsynth');
  const output = path.join(data, 'output');
  const env = {
    ...config,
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
  // Separate descriptors in append mode keep launch diagnostics and Python output in order.
  fs.writeFileSync(logPath, '', { mode: 0o600 });
  const log = message => fs.appendFileSync(logPath, '[CueArc] ' + message + '\n');
  try {
    return await startService({
      requested: config.PORT,
      signal: shutdown.signal,
      log,
      launch(port, build) {
        const fd = fs.openSync(logPath, 'a');
        try {
          return spawn(executable, [], {
            cwd: data, windowsHide: true, stdio: ['pipe', fd, fd],
            env: { ...env, PORT: String(port), CUEARC_BACKEND_BUILD: build },
          });
        } finally {
          fs.closeSync(fd);
        }
      },
    });
  } catch (error) {
    if (!shutdown.signal.aborted) log(error.message);
    throw error;
  }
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
  const trusted = frame => !!frame && !!mainWindow && !mainWindow.isDestroyed()
    && !frame.isDestroyed() && frame === mainWindow.webContents.mainFrame && isLocal(frame.url);
  current.on('select-hid-device', (event, details, callback) => {
    event.preventDefault();
    void chooseController({
      devices: details.deviceList, trusted: () => trusted(details.frame),
      prompt: options => dialog.showMessageBox(mainWindow, options),
    }).then(id => callback(id), () => callback());
  });
  ipcMain.handle('baton:bluetooth-settings', async event => {
    if (!trusted(event.senderFrame)) throw new Error('请从 CueArc 主窗口操作。');
    if (mac || windows) await shell.openExternal(mac
      ? 'x-apple.systempreferences:com.apple.BluetoothSettings' : 'ms-settings:bluetooth');
  });
  current.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (!contents || !isLocal(requestingOrigin) || !isLocal(contents.getURL())) return false;
    if (permission === 'hid') return contents === mainWindow?.webContents && details.isMainFrame !== false;
    if (permission === 'media') return details.mediaType === 'video';
    return permission === 'fullscreen' || permission === 'clipboard-sanitized-write';
  });
  current.setPermissionRequestHandler(async (contents, permission, callback, details) => {
    const allowed = !!contents && isLocal(contents.getURL()) && isLocal(details.requestingUrl);
    if (!allowed) return callback(false);
    if (permission === 'hid') return callback(contents === mainWindow?.webContents && details.isMainFrame !== false);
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
  registerUpdates();
  createMenu();
  mainWindow = new BrowserWindow({
    width: 1360, height: 900, minWidth: 800, minHeight: 600,
    title: 'CueArc', backgroundColor: '#0a1428',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true },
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
  if (shutdown.signal.aborted) return;
  startup = startBackend();
  const service = await startup;
  origin = service.origin;
  service.child.once('exit', (code, signal) => {
    if (shutdown.signal.aborted) return;
    dialog.showErrorBox('CueArc 本地服务已停止', `服务已退出（${signal ?? code}）。请重新打开应用。\n日志：${logPath}`);
    app.quit();
  });
  if (!shutdown.signal.aborted && !mainWindow.isDestroyed()) await mainWindow.loadURL(origin + '/');
  if (app.isPackaged && !shutdown.signal.aborted) updates.start();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', focusWindow);
  app.on('activate', focusWindow);
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (stopped || !startup) return;
    event.preventDefault();
    if (shutdown.signal.aborted) return;
    shutdown.abort();
    // Also wait for a cancelled startup to release its in-flight child.
    startup.then(service => stopService(service.child), () => {}).then(async () => {
      const installed = await updates.onQuit(restartForUpdate);
      if (installed && restartForUpdate && mac) app.relaunch();
    }).catch(() => {
      dialog.showErrorBox('CueArc 更新未完成', '请确保应用位于可写目录。下次打开可在「设置」中重试或手动下载。');
    }).finally(() => {
      stopped = true;
      app.quit();
    });
  });
  app.whenReady().then(start).catch(error => {
    if (shutdown.signal.aborted) return;
    dialog.showErrorBox('CueArc 启动失败', `${error.message}\n日志：${logPath}`);
    app.quit();
  });
}
