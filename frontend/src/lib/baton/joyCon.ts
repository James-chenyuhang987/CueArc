/**
 * WebHID 单独提供 reportId，下面的偏移量从报告的有效载荷开始。
 * 参考 Nintendo_Switch_Reverse_Engineering 的 imu_sensor_notes、rumble_data_table
 * 和 bluetooth-hidnotes。仅操作输入模式、IMU 和震动，不写设备存储。
 */
export type Vec = [number, number, number];
export interface ImuReading {
  t: number; // performance.now() 时间轴，毫秒
  gyro: Vec; // °/s
  accel: Vec; // g
}

export interface ReportEvent {
  reportId: number;
  data: DataView;
  timeStamp: number;
}
interface Collection {
  usagePage: number;
  usage: number;
  inputReports?: { reportId: number }[];
  outputReports?: { reportId: number; items?: { reportSize: number; reportCount: number }[] }[];
  children?: Collection[];
}

export interface Controller {
  vendorId: number;
  productId: number;
  productName: string;
  collections: Collection[];
  opened: boolean;
  open(): Promise<void>;
  close(): Promise<void>;
  sendReport(reportId: number, data: Uint8Array): Promise<void>;
  addEventListener(type: "inputreport", cb: (e: ReportEvent) => void): void;
  removeEventListener(type: "inputreport", cb: (e: ReportEvent) => void): void;
}
export interface ControllerHid {
  requestDevice(options: { filters: typeof filters }): Promise<Controller[]>;
  addEventListener(type: "disconnect", cb: (e: { device: Controller }) => void): void;
  removeEventListener(type: "disconnect", cb: (e: { device: Controller }) => void): void;
}

const nintendo = 0x057e;
const right = 0x2007;
// 有些兼容手柄只报告通用游戏手柄 / 摇杆类别。
export const filters = [
  { vendorId: nintendo, productId: right },
  { usagePage: 1, usage: 5 },
  { usagePage: 1, usage: 4 },
];

export function isLeft(device: Controller) {
  return (device.vendorId === nintendo && device.productId === 0x2006)
    || /(?:joy[ -]?con|ns|switch)[\s(_-]*l(?:eft)?\b|\bleft\b|左手柄/i.test(device.productName);
}

export type Protocol = "switch" | "read-only" | "unknown";
export function switchProtocol(device: Controller): Protocol {
  if (isLeft(device)) return "unknown";
  if (device.vendorId === nintendo && [right, 0x2009].includes(device.productId)) return "switch";
  const ids = { input: new Set<number>(), output: new Set<number>() };
  function walk(c: Collection) {
    c.inputReports?.forEach(r => ids.input.add(r.reportId));
    c.outputReports?.forEach(r => ids.output.add(r.reportId));
    c.children?.forEach(walk);
  }
  device.collections.forEach(walk);
  // 不向任意 HID 控制器发送 Switch 指令。兼容版的 VID/PID 和名字并不固定。
  if (ids.output.has(0x01) && (ids.input.has(0x30) ||
      (ids.input.has(0x21) && ids.output.has(0x10)))) return "switch";
  // 某些手柄已被系统切入标准输入模式，描述符只公开只读输入。
  if (ids.input.has(0x30) && /joy[ -]?con|\bswitch\b|右手柄/i.test(device.productName)) return "read-only";
  return "unknown";
}

export function battery(data: DataView) {
  if (data.byteLength < 2) return null;
  const level = data.getUint8(1) >>> 5;
  return level <= 4 ? level * 25 : null;
}

export function motionReport({ reportId, data }: ReportEvent, now: number): ImuReading[] {
  if (![0x30, 0x31, 0x32, 0x33].includes(reportId) || data.byteLength < 24) return [];
  const vector = (offset: number, scale: number): Vec => [
    data.getInt16(offset, true) * scale, data.getInt16(offset + 2, true) * scale, data.getInt16(offset + 4, true) * scale,
  ];
  // 标准包有三帧，少数兼容手柄只给第一帧，其余全零。全零填充不能用于校准。
  const samples: ImuReading[] = [];
  for (let i = 12; i <= 36 && i + 12 <= data.byteLength; i += 12) {
    const accel = vector(i, 1 / 4096);
    const gyro = vector(i + 6, .070);
    if (!accel.some(Boolean) && !gyro.some(Boolean)) continue;
    if (data.getInt32(i, true) === -1 && data.getInt32(i+4, true) === -1 && data.getInt32(i+8, true) === -1) continue;
    samples.push({ t: now, accel, gyro });
  }
  samples.forEach((s, i) => s.t -= (samples.length - 1 - i) * 5);
  return samples;
}

export const NEUTRAL = [0x00, 0x01, 0x40, 0x40];
export type Pulse = "light" | "accent" | "finish";
const pulseAmplitude: Record<Pulse, number> = { light: 18, accent: 30, finish: 36 };

/** 320 / 160 Hz 两个频带。仅对右侧马达发短脉冲，幅度索引始终在安全的低区间。 */
export function rumbleBytes(pulse?: Pulse): number[] {
  const a = pulse ? pulseAmplitude[pulse] : 0;
  return [...NEUTRAL, 0, 1 + 2 * a, 0x40, 0x40 + (a >> 1)];
}

export class SwitchOutput {
  private seq = 0;
  private lengths = new Map<number, number>();

  constructor(private readonly device: Controller) {
    // 部分蓝牙栈只接受描述符声明的完整长度。WebHID 另传 reportId，填充只含载荷。
    const read = (c: Collection) => {
      for (const r of c.outputReports ?? []) {
        const bits = r.items?.reduce((sum, item) => sum + item.reportSize * item.reportCount, 0) ?? 0;
        if (bits > 0 && bits <= 512) this.lengths.set(r.reportId, Math.ceil(bits / 8));
      }
      c.children?.forEach(read);
    };
    device.collections.forEach(read);
  }

  private packet(id: number, bytes: number[]) {
    const value = new Uint8Array(Math.max(bytes.length + 1, this.lengths.get(id) ?? 0));
    value[0] = (this.seq++ & 15);
    value.set(bytes, 1);
    return this.device.sendReport(id, value);
  }
  command(id: number, arg: number) { return this.packet(1, [...rumbleBytes(), id, arg]); }
  rumble(pulse?: Pulse) { return this.packet(0x10, rumbleBytes(pulse)); }
}
