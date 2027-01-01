import { readPreference, savePreference } from "../preferences";
import {
  battery, filters, isLeft, motionReport, switchProtocol, SwitchOutput, type Protocol,
  type Controller, type ControllerHid, type Pulse, type ReportEvent,
} from "./joyCon";
import { BatonMotion, type BatonFrame, type Calibration } from "./motion";

export interface DeviceState {
  status: "idle" | "selecting" | "opening" | "connected" | "lost";
  name: string;
  battery: number | null;
  imu: "waiting" | "streaming" | "missing" | "stale";
  step: Calibration;
  message: string;
  rumble: "starting" | "idle" | "sent" | "unsupported";
  vibration: boolean;
  sensitivity: number;
}
export const ready = (s: DeviceState) => s.status === "connected" && s.imu === "streaming" && s.step === "ready";
const initial = {
  status: "idle", name: "", battery: null, imu: "waiting", step: "still", message: "", rumble: "idle",
} as const;

export const instructions: Record<Calibration, string> = {
  still: "握好指挥棒，棒尖朝前，静止 1 秒。",
  down: "用手腕向下点一次，带动棒尖转动。",
  return: "回到起始姿势，稍停一下。",
  right: "保持握法，棒尖向右扫一次。",
  ready: "校准完成，试着轻落、回弹。",
};

export function deviceHint(s: DeviceState): string {
  if (s.message) return s.message;
  if (s.status === "selecting") return "在设备列表中选择右手柄。";
  if (s.status === "opening") return "正在打开手柄…";
  if (s.status !== "connected") return "先在电脑蓝牙设置里配对右手柄，再点「连接蓝牙手柄」。";
  if (s.imu === "missing") return "已连接，未收到六轴数据。请切到 Switch 体感模式后重连。仅支持按键的手柄无法判拍。";
  if (s.imu === "stale") return "体感信号中断。请唤醒手柄或重新连接。";
  if (s.imu === "waiting") return "正在检查陀螺仪和加速度计…";
  return instructions[s.step];
}

const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const MOTION_TIMEOUT_MS = 550;
function browserHid(): ControllerHid | undefined {
  return typeof navigator !== "undefined" ? (navigator as Navigator & { hid?: ControllerHid }).hid : undefined;
}

interface Connection {
  device: Controller;
  hid: ControllerHid;
  protocol: Protocol;
  output: SwitchOutput | null;
  systemMotor?: GamepadHapticActuator;
  hidMotor: boolean;
  pulseId: number;
  onReport: (e: ReportEvent) => void;
  onDisconnect: (e: { device: Controller }) => void;
  lastPacket: number;
  lastMotion: number;
  // 诊断只统计包类型、长度与频率。不留轨迹、地址和序列号。
  reports: Map<number, number>;
  samples: number[];
  peak: number;
  gravity: number | null;
  openedAt: number;
  motion: BatonMotion;
  rumbleUntil: number;
  timer?: ReturnType<typeof setInterval>;
  motor?: ReturnType<typeof setTimeout>;
}

// Gamepad API 不提供和 HID 设备相同的对象标识。仅接受明确且唯一的厂商、产品编号对。
function systemActuator(d: Controller) {
  if (!d.vendorId || !d.productId || typeof navigator === "undefined" || !navigator.getGamepads) return;
  const matches = [...navigator.getGamepads()].filter(p => {
    if (!p?.connected) return false;
    const ids = /vendor:\s*([0-9a-f]{4})\s+product:\s*([0-9a-f]{4})\b/i.exec(p.id)
      ?? /^([0-9a-f]{4})-([0-9a-f]{4})-/i.exec(p.id);
    return ids && parseInt(ids[1],16) === d.vendorId && parseInt(ids[2],16) === d.productId;
  });
  if (matches.length === 1) return matches[0]?.vibrationActuator;
}

/** 页面之间保留用户主动打开的同一个连接。只持久化偏好，刷新后重新验证设备和手势。 */
export class BatonDevice {
  private state: DeviceState = {
    ...initial, vibration: readPreference("batonVibration") !== "0",
    sensitivity: [0.7, 1.4].includes(Number(readPreference("batonSensitivity"))) ? Number(readPreference("batonSensitivity")) : 1,
  };
  private epoch = 0;
  private link?: Connection;
  private listeners = new Set<() => void>();
  private frames = new Set<(frame: BatonFrame) => void>();
  lastFrame: BatonFrame | null = null;
  speed = 0;
  hits = 0;

  constructor(private hid = browserHid) {}

  get supported() { return typeof this.hid()?.requestDevice === "function"; }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  onFrame = (listener: (f: BatonFrame) => void) => {
    this.frames.add(listener);
    return () => { this.frames.delete(listener); };
  };

  private update(data: Partial<DeviceState>) {
    if (Object.entries(data).every(([key, val]) => this.state[key as keyof DeviceState] === val)) return;
    this.state = { ...this.state, ...data };
    this.listeners.forEach(cb => cb());
  }

  diagnostics() {
    const link = this.link;
    if (!link) return null;
    const hex = (value: number, digits = 4) => value.toString(16).toUpperCase().padStart(digits,"0");
    const { device, reports, samples } = link;
    const now = performance.now();
    return {
      id: hex(device.vendorId) + ":" + hex(device.productId),
      protocol: { switch: "Switch", "read-only": "Switch · 只读", unknown: "未识别" }[link.protocol],
      reports: Array.from(reports, ([id,len]) => "0x" + hex(id,2) + " · " + len + " B").join("，") || "尚未收到",
      rate: samples.filter(t => t > now - 1000).length, peak: Math.round(link.peak),
      gravity: link.gravity?.toFixed(2) ?? "—",
    };
  }

  private owns(device: Controller) { return this.link?.device === device; }

  async connect() {
    if (this.link || this.state.status === "selecting" || this.state.status === "opening") return;
    const hid = this.hid();
    if (!hid) {
      this.update({ message: "这里无法访问游戏手柄。请用桌面版、电脑 Chrome 或 Edge，在本机地址或 HTTPS 下打开。" });
      return;
    }
    const id = ++this.epoch;
    this.update({ ...initial, status: "selecting" });
    try {
      // requestDevice 必须直接来自点击，不能先等网络请求或扫描。
      const devices = await hid.requestDevice({ filters });
      if (id !== this.epoch) return;
      if (!devices.length) {
        this.update({ status: "idle", message: "未选择设备。请确认右手柄已在电脑蓝牙设置中配对并唤醒。" });
        return;
      }
      const device = devices.find(d => switchProtocol(d) === "switch")
        ?? devices.find(d => switchProtocol(d) === "read-only") ?? devices.find(d => !isLeft(d));
      if (!device) {
        this.update({ status: "idle", message: "选到的是左手柄。请选择装在指挥棒上的右手柄（R）。" });
        return;
      }
      this.update({ status: "opening" });
      if (!device.opened) await device.open();
      if (id !== this.epoch) {
        if (!this.owns(device)) void device.close().catch(() => {});
        return;
      }
      const protocol = switchProtocol(device);
      const link: Connection = {
        device, hid, protocol, output: protocol === "switch" ? new SwitchOutput(device) : null,
        hidMotor: protocol === "switch", pulseId: 0,
        onReport: event => this.report(link, event),
        onDisconnect: e => { if (e.device === device && this.link === link) this.disconnect(true); },
        reports: new Map(), samples: [], peak: 0, gravity: null,
        openedAt: performance.now(), lastMotion: -Infinity, lastPacket: -Infinity,
        motion: new BatonMotion(), rumbleUntil: -Infinity,
      };
      this.link = link;
      hid.addEventListener("disconnect", link.onDisconnect);
      device.addEventListener("inputreport", link.onReport);
      link.timer = setInterval(() => this.check(link), 100);
      this.update({ status: "connected", name: device.productName || "无线手柄",
        rumble: link.output ? "starting" : "idle" });
      if (protocol === "unknown") this.update({ imu: "missing" });
      if (!link.output) return;
      // 间隔发送，防止兼容版处理第一条命令时丢失下一条。以实际收到的采样为准。
      for (const [cmd, arg] of [[0x03, 0x30], [0x40, 1], [0x48, 1]]) {
        if (this.link !== link) return;
        try { await link.output.command(cmd, arg); }
        catch {
          if (cmd === 0x48 && this.link === link) {
            link.hidMotor = false;
            this.update({ rumble: "unsupported" });
          }
        }
        await pause(60);
      }
      if (this.link === link && this.state.rumble === "starting") this.update({ rumble: "idle" });
    } catch (err) {
      if (id !== this.epoch) return;
      const name = (err as Error)?.name;
      this.disconnect();
      this.update({ message: name === "NotAllowedError" || name === "SecurityError"
        ? "未获得手柄权限。请允许 CueArc 访问已配对的右手柄。"
        : "未能连接。请确认手柄已在电脑上配对，关闭占用它的游戏后重试。" });
    }
  }

  private check(link: Connection) {
    if (this.link !== link) return;
    const now = performance.now();
    if (!link.device.opened) { this.disconnect(true); return; }
    if (now - link.lastPacket > 6000 && Number.isFinite(link.lastMotion)) {
      this.disconnect(true);
    } else if (Number.isFinite(link.lastMotion)) {
      this.checkMotion(link, now);
    } else if (this.state.imu === "waiting" && now - link.openedAt >= 2800) {
      this.update({ imu: "missing" });
    }
  }

  private checkMotion(link: Connection, at: number) {
    if (this.state.imu !== "streaming" || at - link.lastMotion <= MOTION_TIMEOUT_MS) return;
    this.stopVibration();
    this.clearMovement();
    link.motion.resetSwing();
    this.update({ imu: "stale" });
  }

  private report(link: Connection, event: ReportEvent) {
    if (this.link !== link) return;
    const now = performance.now();
    const arrival = event.timeStamp > 0 && event.timeStamp <= now ? event.timeStamp : now;
    if (now - arrival > 220) return;
    link.lastPacket = Math.max(link.lastPacket,arrival);
    link.reports.set(event.reportId, event.data.byteLength);
    if (link.protocol === "unknown" || (link.protocol === "read-only" && event.reportId !== 0x30)) return;
    if (event.reportId === 0x21 && event.data.byteLength >= 14 && event.data.getUint8(13) === 0x48 &&
      !(event.data.getUint8(12) & 0x80)) {
      link.hidMotor = false;
      this.update({ rumble: "unsupported" });
    }
    const previous = link.lastMotion;
    if (arrival <= previous) return;
    const samples = motionReport(event, arrival);
    if (!samples.length) return;
    // 定时检查可能恰好错过断流。先通知本轮停止，再让新数据恢复设备就绪状态。
    this.checkMotion(link, arrival);
    if (this.link !== link) return;
    link.lastMotion = arrival;
    const level = battery(event.data);
    if (this.state.imu !== "streaming" || this.state.battery !== level) {
      this.update({ imu: "streaming", battery: level });
    }
    if (typeof document !== "undefined" && document.hidden) return;
    while (link.samples.length && link.samples[0] < now - 1000) link.samples.shift();
    for (const sample of samples) {
      if (this.link !== link) return;
      if (sample.t <= previous) continue;
      link.samples.push(sample.t);
      link.gravity = Math.hypot(...sample.accel);
      this.speed = Math.hypot(...sample.gyro);
      if (sample.t >= link.rumbleUntil) link.peak = Math.max(link.peak,this.speed);
      const frame = link.motion.push(sample, this.state.sensitivity, sample.t < link.rumbleUntil);
      if (link.motion.step !== this.state.step) this.update({ step: link.motion.step });
      if (!frame) continue;
      this.lastFrame = frame;
      if (frame.stroke) this.hits++;
      this.frames.forEach(cb => cb(frame));
    }
  }

  calibrate() {
    if (!this.link) return;
    this.stopVibration();
    this.clearMovement();
    this.link.peak = 0;
    this.link.motion = new BatonMotion();
    this.update({ step: "still" });
  }

  private clearMovement() {
    this.speed = this.hits = 0;
    this.lastFrame = null;
  }

  resetSwing() {
    this.link?.motion.resetSwing();
    this.lastFrame = null;
    this.speed = 0;
  }

  setSensitivity(value: number) {
    if (![.7, 1, 1.4].includes(value)) return;
    savePreference("batonSensitivity", String(value));
    this.update({ sensitivity: value });
  }

  setVibration(on: boolean) {
    if (!on) this.stopVibration();
    savePreference("batonVibration", on ? "1" : "0");
    this.update({ vibration: on });
  }

  vibrate(pulse: Pulse, test = false) {
    const link = this.link;
    if (!link || this.state.rumble === "starting" || !this.state.vibration || link.motor || performance.now() < link.rumbleUntil
      || (typeof document !== "undefined" && document.hidden)) return false;
    // 测试要等这一次指令返回，不能复用上次命中时的「已发送」。
    if (test) this.update({ rumble: "idle" });
    const duration = pulse === "finish" ? 92 : pulse === "accent" ? 48 : 28;
    const pulseId = ++link.pulseId;
    const current = () => link === this.link && pulseId === link.pulseId;
    const fallback = async () => {
      if (!current()) return;
      link.hidMotor = false;
      try {
        const motor = systemActuator(link.device);
        if (motor && link.motor) {
          link.systemMotor = motor;
          const result = await motor.playEffect("dual-rumble", {
            duration, weakMagnitude: .26, strongMagnitude: pulse === "light" ? .12 : .36,
          });
          if (!current()) return;
          link.systemMotor = undefined;
          if (result === "complete") {
            this.update({ rumble: "sent" });
            return;
          }
        }
      } catch { /* 系统没有可用的震动器 */ }
      if (current()) {
        link.rumbleUntil = -Infinity;
        link.systemMotor = undefined;
        this.update({ rumble: "unsupported" });
      }
    };
    link.rumbleUntil = performance.now() + duration + 28;
    link.motor = setTimeout(() => {
      if (!current()) return;
      link.motor = undefined;
      if (link.hidMotor && link.device.opened) void link.output?.rumble().catch(() => {});
    }, duration);
    if (link.output && link.hidMotor) {
      void link.output.rumble(pulse).then(() => {
        if (current() && link.hidMotor) this.update({ rumble: "sent" });
      }).catch(fallback);
    } else void fallback();
    return true;
  }

  stopVibration() {
    const link = this.link;
    if (!link) return;
    link.pulseId++;
    if (link.systemMotor) {
      void link.systemMotor.reset().catch(() => {});
      link.systemMotor = undefined;
    }
    if (!link.motor) return;
    clearTimeout(link.motor);
    link.motor = undefined;
    if (link.hidMotor && link.device.opened) void link.output?.rumble().catch(() => {});
  }

  disconnect(lost = false) {
    this.epoch++;
    this.stopVibration();
    const link = this.link;
    this.link = undefined;
    if (link) {
      clearInterval(link.timer);
      link.hid.removeEventListener("disconnect", link.onDisconnect);
      link.device.removeEventListener("inputreport", link.onReport);
      if (link.device.opened) void link.device.close().catch(() => {});
    }
    this.clearMovement();
    this.update(lost ? { ...initial, status: "lost", message: "手柄已断开。请唤醒右手柄后重新连接。" } : initial);
  }
}

export const baton = new BatonDevice();
if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.addEventListener("pagehide", () => baton.disconnect());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) baton.stopVibration();
    baton.resetSwing();
  });
}
