import assert from "node:assert/strict";
import test from "node:test";
import { BatonDevice, deviceHint, ready } from "../src/lib/baton/device";
import { BatonMotion, type Stroke } from "../src/lib/baton/motion";
import { battery, isLeft, motionReport, NEUTRAL, rumbleBytes, switchProtocol, SwitchOutput,
  type Controller, type ControllerHid, type ReportEvent } from "../src/lib/baton/joyCon";
import { normalizeConductMode, CONDUCT_MODES } from "../src/lib/conductMode";

function report(value = 0, id = 0x30, count = 3, length = 48): ReportEvent {
  const data = new DataView(new ArrayBuffer(length + 3), 3, length);
  data.setUint8(1, 0x81);
  for (let j = 0; j < count; j++) {
    data.setInt16(12+j*12+4, 4096, true);
    data.setInt16(12+j*12+6, value, true);
  }
  return { reportId: id, timeStamp: 0, data };
}

class Fake implements Controller, ControllerHid {
  productName = "Joy-Con (R)";
  vendorId = 0x057e;
  productId = 0x2007;
  collections: Controller["collections"] = [];
  opened = false;
  events = new Map<string, (event: any) => void>();
  packets: [number, number[]][] = [];
  async requestDevice() { return [this]; }
  async open() { this.opened = true; }
  async close() { this.opened = false; }
  async sendReport(id: number, value: Uint8Array) { this.packets.push([id, [...value]]); }
  addEventListener(type: string, listener: (event: any) => void) { this.events.set(type, listener); }
  removeEventListener(type: string) { this.events.delete(type); }
}

test("only camera and right baton are selectable, including migration from phone", () => {
  assert.deepEqual(CONDUCT_MODES.map(m => m.id), ["camera", "baton"]);
  for (const v of [null, "", "stage", "remote", "local", "camera"]) assert.equal(normalizeConductMode(v), "camera");
  assert.equal(normalizeConductMode("baton"), "baton");
});

test("Switch IMU payload excludes report id, signed little endian, real battery steps and padded samples", () => {
  const packet = report(-1000);
  const samples = motionReport(packet, 100);
  assert.deepEqual(samples.map(s => s.t), [90,95,100]);
  assert.deepEqual(samples[0].gyro, [-70,0,0]);
  assert.deepEqual(samples[0].accel, [0,0,1]);
  assert.equal(battery(packet.data), 100);
  for (let i = 0; i <= 4; i++) {
    packet.data.setUint8(1, i * 32 + 16);
    assert.equal(battery(packet.data), i*25);
  }
  packet.data.setUint8(1, 255);
  assert.equal(battery(packet.data), null);
  assert.equal(motionReport(report(1000, 0x30, 1), 200).length, 1);
  for (const p of [report(0, 0x21), report(0, 0x30, 0, 18), report(0, 0x30, 0)]) {
    assert.deepEqual(motionReport(p, 50), []);
  }
  new Uint8Array(packet.data.buffer).fill(255);
  assert.deepEqual(motionReport(packet, 50), []);
});

test("reject left, recognize compatible names and descriptors, never assume a generic gamepad supports IMU", () => {
  const d = new Fake();
  assert.equal(switchProtocol(d), "switch");
  d.productId = 0x2006;
  assert.equal(isLeft(d), true);
  d.vendorId = 333;
  d.productName = "Joy-Con (L)";
  assert.equal(isLeft(d), true);
  d.productName = "Wireless Controller";
  assert.equal(switchProtocol(d), "unknown");
  d.collections = [{usage: 5, usagePage: 1, inputReports:[{ reportId: 0x30 }], outputReports:[{ reportId: 1 }]}];
  assert.equal(switchProtocol(d), "switch");
});

test("right rumble only, packet counter wraps, payload padded to descriptor, neutral after pulse", async () => {
  const d = new Fake();
  d.collections = [{usagePage:1,usage:5,outputReports:[{reportId:1,items:[{reportSize:8,reportCount:48}]}]}];
  const out = new SwitchOutput(d);
  await out.command(0x40,1);
  assert.equal(d.packets[0][1].length,48);
  assert.deepEqual(d.packets[0][1].slice(0,11),[0,...NEUTRAL,...NEUTRAL,64,1]);
  for (let i=0;i<16;i++) await out.rumble("light");
  assert.deepEqual(d.packets[16], [16,[0,...rumbleBytes("light")]]);
  assert.deepEqual(d.packets[1][1].slice(1,5), NEUTRAL);
  assert.notDeepEqual(d.packets[1][1].slice(5), NEUTRAL);
  await out.rumble();
  assert.deepEqual(d.packets.at(-1),[16,[1,...NEUTRAL,...NEUTRAL]]);
});

function runMotion(dt = 5, sign = 1) {
  const m = new BatonMotion();
  const strokes: Stroke[] = [];
  let t = 0;
  const move = (ms: number, pitch = 0, yaw = 0, rumble = false, sensitivity = 1) => {
    for (let j = 0; j < ms; j += dt) {
      const f = m.push({ t: t += dt, accel: [0,0,1], gyro: [1.5, -yaw - 2, sign*pitch + 1] }, sensitivity, rumble);
      if (f?.stroke) strokes.push(f.stroke);
    }
    return t;
  };
  move(1200,50); // unstable during initial calibration
  assert.equal(m.step,"still");
  move(910);
  assert.equal(m.step,"down");
  move(100,100);
  assert.equal(m.step,"return");
  move(100,-100); move(520);
  assert.equal(m.step,"right");
  move(110,85); // same axis must not calibrate as right
  assert.equal(m.step,"right");
  move(120,8,80);
  assert.equal(m.step,"ready");
  m.resetSwing();
  move(230);
  return { m, strokes, move, gap: (ms: number) => { t += ms; } };
}

test("calibration learns grip orientation, detects each downbeat once and tolerates a stopped cutoff", () => {
  for (const dt of [5,10,16,25]) for (const sign of [1,-1]) {
    const { strokes, move } = runMotion(dt,sign);
    for (let i=0;i<4;i++) {
      const at = move(115,145,i%2 ? 65 : -65);
      move(105,-135); move(240);
      assert.equal(strokes.length,i+1);
      assert.ok(Math.abs(strokes[i].at-at) < 38);
      assert.ok(strokes[i].arc > 8);
      assert.equal(Math.sign(strokes[i].lateral),i%2 ? 1 : -1);
    }
    move(125,110); move(750);
    assert.equal(strokes.length,5);
  }
});

test("sensor loss, motor shocks, pure yaw, quiescence, rapid jitter and replayed frames do not generate beats", () => {
  const { strokes, move, gap, m } = runMotion();
  move(2000); move(180,0,150); move(200,0,-155);
  move(90,125,0,true); move(100,-125); move(200);
  move(100,140); gap(600); move(100,-180);
  for(let i=0; i<25;i++) { move(15,55); move(15,-55); }
  move(600);
  assert.equal(m.push({ t:1, accel:[0,0,1], gyro:[0,0,110] }), null);
  assert.equal(strokes.length,0);
});

test("connection, IMU streaming and readiness are distinct, disconnect cancels active motor and listeners", async t => {
  const d = new Fake(), client = new BatonDevice(() => d);
  t.after(() => client.disconnect());
  await client.connect();
  assert.equal(client.snapshot().status, "connected");
  assert.equal(ready(client.snapshot()),false);
  assert.deepEqual(d.packets.map(([,p]) => p.slice(9)), [[3,48],[64,1],[72,1]]);
  d.events.get("inputreport")!(report());
  assert.equal(client.snapshot().imu,"streaming");
  assert.equal(ready(client.snapshot()),false);
  assert.equal(client.snapshot().battery,100);
  client.setVibration(false);
  client.vibrate("finish");
  assert.equal(d.packets.length,3);
  client.setVibration(true);
  client.vibrate("finish");
  d.events.get("disconnect")!({device:d});
  assert.equal(client.snapshot().status,"lost");
  assert.equal(client.snapshot().battery,null);
  assert.equal(d.opened,false);
  assert.equal(d.events.size,0);
  assert.deepEqual(d.packets.at(-1)?.[1].slice(1), [...NEUTRAL,...NEUTRAL]);
});

test("a button-only pad stays uncalibrated even if it sends a different vendor's 0x31 reports", async t => {
  const d = new Fake(), client = new BatonDevice(() => d);
  t.after(() => client.disconnect());
  d.productId=0xffff;
  d.vendorId=99;
  d.productName="Wireless gamepad";
  d.collections = [{usagePage:1,usage:5,inputReports:[{reportId:0x31}],outputReports:[{reportId:1}]}];
  await client.connect();
  d.events.get("inputreport")!(report(100,0x31));
  assert.deepEqual(d.packets,[]);
  assert.equal(client.snapshot().imu,"missing");
  assert.match(deviceHint(client.snapshot()),/未收到六轴/);
});

test("cancel during open, denied permissions, left controller and unavailable WebHID never report connected", async () => {
  const d = new Fake(), client = new BatonDevice(() => d);
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  d.open = async () => { started.resolve(); await gate.promise; d.opened = true; };
  const wait = client.connect();
  await started.promise;
  client.disconnect();
  gate.resolve();
  await wait;
  assert.equal(d.opened,false);
  assert.equal(client.snapshot().status,"idle");
  d.productId = 0x2006;
  await client.connect();
  assert.match(deviceHint(client.snapshot()),/左手柄/);
  d.requestDevice = async () => { throw new DOMException("Permission denied","NotAllowedError"); };
  await client.connect();
  assert.match(deviceHint(client.snapshot()),/权限/);
  const unavailable = new BatonDevice(() => undefined);
  await unavailable.connect();
  assert.match(deviceHint(unavailable.snapshot()),/Chrome/);
});

test("a named read-only Switch interface can stream IMU data without receiving output commands", async t => {
  const d = new Fake(), client = new BatonDevice(() => d);
  t.after(() => client.disconnect());
  d.vendorId = 0x1234;
  d.collections = [{usagePage:1,usage:5,inputReports:[{reportId:0x30}]}];
  assert.equal(switchProtocol(d),"read-only");
  await client.connect();
  d.events.get("inputreport")!(report(90,0x31));
  assert.equal(client.snapshot().imu,"waiting");
  d.events.get("inputreport")!(report(90));
  assert.equal(client.snapshot().imu,"streaming");
  assert.equal(client.diagnostics()?.protocol,"Switch · 只读");
  assert.equal(client.diagnostics()?.rate,3);
  client.vibrate("accent");
  assert.deepEqual(d.packets,[]);
  assert.equal(client.snapshot().rumble,"unsupported");
});

test("system haptics require an unambiguous device, report failure honestly and stop on disconnect", async t => {
  let count=0,stops=0;
  const pad = {
    connected:true, id:"Joy-Con (R) (Vendor: 057e Product: 2007)",
    vibrationActuator: {
      playEffect:async () => { count++; return "preempted"; },
      reset:async () => { stops++; return "complete"; },
    },
  };
  const saved = Object.getOwnPropertyDescriptor(globalThis,"navigator");
  let pads = [pad,pad];
  Object.defineProperty(globalThis,"navigator",{configurable:true,value:{getGamepads: () => pads}});
  t.after(() => {
    if (saved) Object.defineProperty(globalThis,"navigator",saved);
    else Reflect.deleteProperty(globalThis,"navigator");
  });
  const d = new Fake(), client = new BatonDevice(() => d);
  t.after(() => client.disconnect());
  d.sendReport = async () => { throw new Error("System-owned motor"); };
  await client.connect();
  client.vibrate("accent");
  client.stopVibration();
  assert.equal(count,0);
  pads = [{...pad,id:"Pro 057e 2007"}];
  client.vibrate("light");
  client.stopVibration();
  assert.equal(count,0);
  pads = [pad];
  client.vibrate("light");
  await Promise.resolve();
  client.stopVibration();
  assert.equal(count,1);
  assert.equal(client.snapshot().rumble,"unsupported");
  pad.vibrationActuator.playEffect = async () => "complete";
  client.vibrate("accent");
  await Promise.resolve();
  assert.equal(client.snapshot().rumble,"sent");
  client.disconnect();
  await client.connect();
  client.vibrate("finish");
  client.disconnect();
  assert.equal(stops,1);
  assert.equal(client.snapshot().rumble,"idle");
});
