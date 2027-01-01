import { useEffect, useState, useSyncExternalStore } from "react";
import { baton, deviceHint, ready, type DeviceState } from "../../lib/baton/device";
import { useAppStore } from "../../state/store";
import { Button } from "../Button/Button";
import styles from "./BatonSettings.module.css";

declare global {
  interface Window { cuearcBluetooth?: { openSettings(): Promise<void> } }
}

export function useBaton() {
  return useSyncExternalStore(baton.subscribe, baton.snapshot);
}

export const connectionText = (s: DeviceState) =>
  s.status === "connected" ? "已连接" : s.status === "idle" ? "未连接" : s.status === "lost" ? "已断开" : "连接中…";

export function BatonLink() {
  const state = useBaton();
  const go = useAppStore(s => s.openSettings);
  return <button type="button" className={styles.link} data-ready={ready(state)} title="打开指挥方式设置"
    onClick={() => go("conduct", { keepPractice: true })}>
    <i />右手指挥棒 · {ready(state) ? "已就绪" : state.status === "connected" ? "检查体感" : connectionText(state)} ↗
  </button>;
}

function Monitor() {
  const [info, setInfo] = useState({ speed: 0, hits: 0 });
  useEffect(() => {
    const id = setInterval(() => setInfo({ speed: Math.round(baton.speed), hits: baton.hits }), 90);
    return () => clearInterval(id);
  }, []);
  return <div className={styles.live}>
    <div><span>陀螺仪</span><b>{info.speed} °/s</b></div>
    <div className={styles.strip} aria-hidden="true"><i style={{ width: Math.min(100, info.speed / 3) + "%" }} /></div>
    <div><span>落棒</span><b>{info.hits} 次</b></div>
  </div>;
}

function CopyButton({ label, text }: { label: string; text: string }) {
  const [message,setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""),2100);
    return () => clearTimeout(timer);
  },[message]);
  if (!navigator.clipboard?.writeText) return null;
  return <button type="button" className={styles.link} onClick={() => {
    void navigator.clipboard.writeText(text).then(() => setMessage("已复制"),() => setMessage("请手动复制"));
  }}>{message || label}</button>;
}

function SignalDetails() {
  const [values,setValues] = useState(() => baton.diagnostics());
  useEffect(() => {
    const timer = setInterval(() => setValues(baton.diagnostics()),500);
    return () => clearInterval(timer);
  },[]);
  if (!values) return null;
  const s = baton.snapshot();
  const summary = [
    "CueArc · 右手指挥棒",
    "设备编号 " + values.id + "　协议 " + values.protocol,
    "输入报告 " + values.reports,
    "近一秒 " + values.rate + " 帧　峰值 " + values.peak + " °/s　加速度 " + values.gravity + " g",
    "校准 " + s.step + "　体感 " + s.imu + "　震动指令 " + s.rumble,
  ].join("\n");
  return <div className={styles.diagnostic}>
    <span>设备编号 <b>{values.id}</b>　协议 <b>{values.protocol}</b></span>
    <span>输入报告 <b>{values.reports}</b></span>
    <span>近一秒 <b>{values.rate} 帧</b>　峰值 <b>{values.peak} °/s</b>　加速度 <b>{values.gravity} g</b></span>
    <CopyButton label="复制诊断信息" text={summary} />
    <p>{!values.rate ? "若只收到按键，请检查手柄是否支持在电脑上传输 Switch 六轴数据。" :
      values.peak < 15 ? "试着转动手腕。如果峰值保持为零，当前协议可能只提供加速度。" :
      "静止时加速度通常接近 1 g。若始终无法校准，请检查手柄模式和连接。"}</p>
  </div>;
}

function SystemBluetooth() {
  const [openError,setOpenError] = useState(false);
  if (window.cuearcBluetooth) return <button className={styles.link} type="button"
    onClick={() => void window.cuearcBluetooth?.openSettings().catch(() => setOpenError(true))}>
    {openError ? "请从系统设置打开蓝牙" : "打开系统蓝牙设置 ↗"}
  </button>;
  const link = /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2
    ? "x-apple.systempreferences:com.apple.BluetoothSettings"
    : /Win/.test(navigator.platform) ? "ms-settings:bluetooth" : null;
  return link ? <a className={styles.link} href={link}>打开系统蓝牙设置 ↗</a> : null;
}

export function BatonSettings() {
  const s = useBaton();
  const connected = s.status === "connected";
  const supported = baton.supported;
  const busy = s.status === "selecting" || s.status === "opening";
  const [showDetails, setShowDetails] = useState(false);
  const [test, setTest] = useState(false);
  const steps = ["still", "down", "return", "right", "ready"];
  const index = steps.indexOf(s.step);
  useEffect(() => () => baton.stopVibration(), []);
  useEffect(() => {
    if (!test) return;
    if (!connected || !s.vibration) { setTest(false); return; }
    const timer = setTimeout(() => setTest(false), 2100);
    return () => clearTimeout(timer);
  }, [test,connected,s.vibration]);
  return <section className={styles.panel} aria-label="右手柄连接与校准">
    <div className={styles.row}>
      <div className={styles.status} role="status" data-connected={connected}>
        <b><i />{connectionText(s)}</b>
        {ready(s) && <span>体感已就绪</span>}
        {s.name && <span>{s.name}{s.battery != null && ` · 约 ${s.battery}%`}</span>}
      </div>
      {connected || busy
        ? <Button onClick={() => baton.disconnect()}>{busy ? "取消连接" : "断开连接"}</Button>
        : <Button variant="primary" disabled={!supported} onClick={() => void baton.connect()}>{s.status === "lost" ? "重新连接" : "连接蓝牙手柄"}</Button>}
    </div>
    {!connected && !busy && <>
      <p className={styles.help}>首次使用时，长按右手柄侧面的 SYNC 键至指示灯滚动。若有多种协议，请选 Switch 模式。</p>
      <SystemBluetooth />
    </>}
    <div className={styles.guide} data-ready={ready(s)}>
      {connected && s.imu === "streaming" && <div className={styles.steps}>
        {["静握", "下点", "回中", "右扫", "试挥"].map((step, i) => <span key={step}
          aria-current={index === i ? "step" : undefined} data-done={i < index}>{step}</span>)}
      </div>}
      {supported ? <p role="status">{deviceHint(s)}</p> : <>
        <p role="status">当前浏览器无法读取手柄体感。请用电脑 Chrome、Edge 或 CueArc 桌面应用打开。仍可观看课程示范。</p>
        <CopyButton label="复制页面地址" text={location.origin + location.pathname} />
      </>}
      {connected && s.imu === "streaming" && <Monitor />}
    </div>
    <div className={styles.row}>
      <label className={styles.check}>
        <input type="checkbox" role="switch" checked={s.vibration} onChange={e => baton.setVibration(e.target.checked)} />
        震动反馈
      </label>
      <Button disabled={!connected || !s.vibration || s.rumble === "starting" || test}
        onClick={() => setTest(baton.vibrate("finish",true))}>
        {s.rumble === "starting" ? "准备震动…" : test && s.rumble === "sent" ? "已发送" : "测试震动"}
      </Button>
    </div>
    {connected && s.rumble === "unsupported" && s.vibration && <p className={styles.help}>暂时无法发送震动。体感可用时仍能正常判拍。</p>}
    <div className={styles.row}>
      <label className={styles.range}>灵敏度
        <select value={s.sensitivity} onChange={e => baton.setSensitivity(Number(e.target.value))}>
          <option value={.7}>低 · 大幅挥棒</option>
          <option value={1}>标准</option>
          <option value={1.4}>高 · 小幅挥棒</option>
        </select>
      </label>
      {connected && s.imu === "streaming" && <Button onClick={() => baton.calibrate()}>重新校准</Button>}
    </div>
    {connected && <details className={styles.help} onToggle={e => setShowDetails(e.currentTarget.open)}>
      <summary>手柄信号诊断</summary>
      {showDetails && <SignalDetails />}
    </details>}
    <details className={styles.help}>
      <summary>连接和试挥说明</summary>
      <p>使用电脑 Chrome、Edge 或 CueArc 桌面应用。选择右手柄（R），等待六轴数据。配对只需按系统提示操作，指挥棒握把本身无需单独配对。</p>
      <p>先扣紧滑轨，戴好腕带并留出挥棒空间。按提示校准后连续下点四次，检查落棒是否计了四次。回弹多计就调低灵敏度，小幅动作漏计就调高。换握法后重新校准。</p>
      <p>支持 Switch 标准体感报告的兼容手柄也可试用。已连接但一直没有转速时，可先切换手柄协议再重连。震动指令是否生效请以手感为准。</p>
    </details>
  </section>;
}
