const { randomUUID } = require('node:crypto');
const http = require('node:http');
const net = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');

const host = '127.0.0.1';
// Keep a stable origin for browser preferences. 3001/3002 are for phone sharing.
const preferred = [3000, 3010, 3011, 3012, 3013, 3014, 3015, 3016, 3017, 3018, 3019];

function unused(port) {
  // macOS may allow an IPv4 bind even when a dual-stack wildcard listener
  // (e.g. Docker Desktop) actually receives loopback traffic. Check routing first.
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    const finish = free => { socket.destroy(); resolve(free); };
    socket.once('connect', () => finish(false));
    socket.once('error', error => finish(error.code === 'ECONNREFUSED'));
    socket.setTimeout(400, () => finish(false));
  });
}

function bindPort(port) {
  return new Promise(resolve => {
    const server = net.createServer(socket => socket.destroy());
    server.once('error', () => resolve(null));
    server.listen({ host, port, exclusive: true }, () => {
      const selected = server.address().port;
      server.close(() => resolve(selected));
    });
  });
}

function probe(port, build) {
  return new Promise(resolve => {
    // Never reuse a keep-alive socket from a previous launch on this port.
    const request = http.get({ host, port, path: '/', agent: false }, response => {
      response.destroy();
      if (response.headers['x-cuearc-backend'] !== build) return resolve('conflict');
      resolve(response.statusCode === 200 && response.headers['content-type']?.startsWith('text/html')
        ? 'ready' : 'invalid');
    });
    // A service can accept TCP and then never send HTTP headers.
    const timer = setTimeout(() => { resolve('stalled'); request.destroy(); }, 1000);
    request.once('close', () => clearTimeout(timer));
    request.once('error', error => resolve(error.code === 'ECONNREFUSED' ? 'waiting' : 'stalled'));
  });
}

function exited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

function stopService(child) {
  if (!child?.pid || exited(child)) return Promise.resolve();
  return new Promise(resolve => {
    const timeout = setTimeout(() => child.kill('SIGKILL'), 10_000);
    child.once('close', () => { clearTimeout(timeout); resolve(); });
    // The packaged backend watches stdin for EOF and shuts down gracefully.
    child.stdin.end();
  });
}

async function waitForService(child, port, build, signal, deadline) {
  let failure;
  child.once('error', error => { failure = error; });
  child.stdin.on('error', () => {});
  let stalled = 0;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    if (failure) throw failure;
    if (exited(child)) {
      // A listener can win the race between releasing the test socket and binding.
      if (!(await unused(port))) return false;
      throw new Error('本地服务在启动期间退出（' + (child.signalCode ?? child.exitCode) + '）。');
    }
    const status = await probe(port, build);
    if (status === 'ready') return true;
    if (status === 'invalid') throw new Error('本地服务未能返回 CueArc 首页，请重新安装完整的应用。');
    if (status === 'conflict' || (status === 'stalled' && ++stalled >= 3)) return false;
    await delay(200, undefined, { signal });
  }
  throw new Error('等待本地服务启动超时，端口 ' + port + ' 未响应。');
}

async function startService({ requested, launch, log, signal, ports = preferred }) {
  if (requested && (!/^\d{1,5}$/.test(requested) || Number(requested) < 1 || Number(requested) > 65535)) {
    throw new Error('config.env 中的 PORT 必须是 1 到 65535 之间的整数。');
  }
  const deadline = Date.now() + 90_000;
  // If every preferred port is busy, let the OS pick a free one.
  const choices = requested ? [Number(requested)] : [...ports, 0, 0, 0];
  for (const choice of choices) {
    signal.throwIfAborted();
    const port = choice || await bindPort(0);
    if (!port || (!choice && (port === 3001 || port === 3002))) continue;
    if (!(await unused(port)) || (choice && !(await bindPort(port)))) {
      log('端口 ' + port + ' 已占用或不可用，已跳过。');
      continue;
    }
    signal.throwIfAborted();
    const build = randomUUID();
    log('正在启动本地服务，端口 ' + port + '。');
    const child = launch(port, build);
    let ready = false;
    try {
      const verified = await waitForService(child, port, build, signal, deadline);
      signal.throwIfAborted();
      if (verified && !exited(child)) {
        log('已确认本次启动的 CueArc 服务，端口 ' + port + '。');
        ready = true;
        return { child, origin: 'http://' + host + ':' + port };
      }
      log('端口 ' + port + ' 未返回本次启动的服务，已停止本次尝试。');
    } finally {
      if (!ready) await stopService(child);
    }
  }
  if (requested) {
    throw new Error('指定的端口 ' + requested + ' 已被占用或不可用。请删除 config.env 中的 PORT 一行后重试，或指定空闲端口。');
  }
  throw new Error('无法连接本机端口，请检查本机网络设置并重试。');
}

module.exports = { startService, stopService };
