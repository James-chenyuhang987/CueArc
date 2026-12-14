/** 移植自 legacy/js/sensor.js，逻辑不变，仅加了类型。 */
export interface SensorSample {
  orientation: { alpha: number; beta: number; gamma: number };
  acceleration: { x: number; y: number; z: number };
  rotationRate: { alpha: number; beta: number; gamma: number };
  timestamp: number;
}

type Listener = (data: SensorSample) => void;

export class SensorInput {
  private alpha = 0;
  private beta = 0;
  private gamma = 0;
  private acceleration = { x: 0, y: 0, z: 0 };
  private rotationRate = { alpha: 0, beta: 0, gamma: 0 };
  private listeners: Listener[] = [];
  private started = false;
  private receivedData = false;

  static isAvailable(): boolean {
    return (
      typeof window !== "undefined" &&
      (typeof DeviceMotionEvent !== "undefined" || typeof DeviceOrientationEvent !== "undefined")
    );
  }

  hasReceivedData(): boolean {
    return this.receivedData;
  }

  async requestPermission(): Promise<void> {
    const DME = window.DeviceMotionEvent as { requestPermission?: () => Promise<string> } | undefined;
    if (typeof DME?.requestPermission === "function") {
      const p = await DME.requestPermission();
      if (p !== "granted") throw new Error("请在手机浏览器设置中允许访问运动传感器，再试一次。");
    }
    const DOE = window.DeviceOrientationEvent as { requestPermission?: () => Promise<string> } | undefined;
    if (typeof DOE?.requestPermission === "function") {
      try {
        const p = await DOE.requestPermission();
        if (p !== "granted") throw new Error("请在手机浏览器设置中允许访问方向传感器，再试一次。");
      } catch {
        // Android / 其他浏览器没有该 API，忽略
      }
    }
  }

  start(): void {
    if (this.started) return;
    this.started = true;

    window.addEventListener("deviceorientation", this.onOrientation);
    window.addEventListener("devicemotion", this.onMotion);
  }

  stop(): void {
    this.started = false;
    window.removeEventListener("deviceorientation", this.onOrientation);
    window.removeEventListener("devicemotion", this.onMotion);
    this.listeners = [];
  }

  private onOrientation = (event: DeviceOrientationEvent) => {
    this.alpha = event.alpha || 0;
    this.beta = event.beta || 0;
    this.gamma = event.gamma || 0;
    this.receivedData = true;
  };

  private onMotion = (event: DeviceMotionEvent) => {
    const acc = event.accelerationIncludingGravity || event.acceleration;
    this.acceleration = { x: acc?.x || 0, y: acc?.y || 0, z: acc?.z || 0 };
    const rate = event.rotationRate;
    this.rotationRate = { alpha: rate?.alpha || 0, beta: rate?.beta || 0, gamma: rate?.gamma || 0 };
    this.receivedData = true;
    this.notify();
  };

  onUpdate(callback: Listener): void {
    this.listeners.push(callback);
  }

  private notify(): void {
    const data: SensorSample = {
      orientation: { alpha: this.alpha, beta: this.beta, gamma: this.gamma },
      acceleration: this.acceleration,
      rotationRate: this.rotationRate,
      timestamp: performance.now(),
    };
    this.listeners.forEach((cb) => cb(data));
  }
}
