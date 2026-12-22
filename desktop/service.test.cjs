const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const { once } = require('node:events');
const test = require('node:test');
const { startService, stopService } = require('./service.cjs');

async function listener(t, onData = () => {}) {
  const server = net.createServer(socket => {
    socket.on('error', () => {});
    socket.on('data', onData);
    socket.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  return server;
}

function fixture(t, options = {}) {
  const controller = new AbortController();
  const children = [];
  const log = [];
  const start = () => startService({
    signal: controller.signal,
    requested: options.requested,
    ports: options.ports ?? [],
    log: line => log.push(line),
    launch(port, build) {
      const mode = options.modes?.[children.length] || 'ready';
      const child = spawn(process.execPath, ['-e', [
        'const [port,build,mode] = process.argv.slice(1);',
        'process.stdin.resume().on("end", () => process.exit(0));',
        'if (mode === "crash") process.exit(7);',
        'if (mode !== "quiet") require("node:http").createServer((req, res) => {',
        '  res.setHeader("x-cuearc-backend", mode === "foreign" ? "other" : build);',
        '  res.setHeader("content-type", mode === "invalid" ? "application/json" : "text/html");',
        '  res.end("ok");',
        '}).listen(+port,"127.0.0.1");',
      ].join('\n'), String(port), build, mode], { stdio: ['pipe', 'ignore', 'inherit'] });
      children.push(child);
      if (options.abort) setTimeout(() => controller.abort(), 50);
      return child;
    },
  });
  t.after(async () => { for (const child of children) await stopService(child); });
  return { start, children, log };
}

test('skip a busy listener without sending HTTP and fall back to an OS port', async t => {
  let bytes = 0;
  const busy = await listener(t, data => { bytes += data.length; });
  let connections = 0;
  busy.on('connection', () => connections++);
  const port = busy.address().port;
  const { start, children, log } = fixture(t, { ports: [port] });
  const service = await start();
  assert.notEqual(new URL(service.origin).port, String(port));
  assert.match(log[0], /跳过/);
  assert.equal(connections, 1);
  assert.equal(bytes, 0);
  assert.equal(children.length, 1);
});

test('a fixed conflict fails before spawning, with a way to re-enable automatic selection', async t => {
  const port = (await listener(t)).address().port;
  const { start, children } = fixture(t, { requested: String(port) });
  await assert.rejects(start, new RegExp(port + '.*config.env'));
  assert.equal(children.length, 0);
});

test('invalid overrides never launch a service', async t => {
  for (const requested of ['-1', '0', '3000x', '65536']) {
    const { start, children } = fixture(t, { requested });
    await assert.rejects(start, /PORT/);
    assert.equal(children.length, 0);
  }
});

test('a wrong startup identity releases the child before trying another port', async t => {
  const { start, children } = fixture(t, { modes: ['foreign', 'ready'] });
  const service = await start();
  assert.equal(children.length, 2);
  assert.equal(children[0].exitCode, 0);
  assert.equal(service.child, children[1]);
});

test('a missing frontend is reported instead of retrying the same broken install', async t => {
  const { start, children } = fixture(t, { modes: ['invalid'] });
  await assert.rejects(start, /首页/);
  assert.equal(children.length, 1);
  assert.equal(children[0].exitCode, 0);
});

test('a backend crash is distinct from a busy port', async t => {
  const { start, children } = fixture(t, { modes: ['crash'] });
  await assert.rejects(start, /退出（7）/);
  assert.equal(children.length, 1);
});

test('closing the window during startup releases the in-flight backend', async t => {
  const { start, children } = fixture(t, { modes: ['quiet'], abort: true });
  await assert.rejects(start, { name: 'AbortError' });
  assert.equal(children[0].exitCode, 0);
});
