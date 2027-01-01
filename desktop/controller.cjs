// Pairing classic Bluetooth is a system operation. The chooser authorizes
// only the explicitly selected game controller, only in CueArc's own frame.
function controllerCandidate(d) {
  if (d.vendorId === 0x057e && d.productId === 0x2006) return false;
  if (/(?:joy[ -]?con|ns|switch)[\s(_-]*l(?:eft)?\b|\bleft\b|左手柄/i.test(d.name)) return false;
  return (d.vendorId === 0x057e && d.productId === 0x2007)
    || d.collections?.some(c => c.usagePage === 1 && (c.usage === 4 || c.usage === 5));
}

async function chooseController({ devices, trusted, prompt }) {
  if (!trusted()) return;
  const candidates = devices.filter(controllerCandidate);
  if (!candidates.length) return;
  const buttons = candidates.map((d, i) => {
    const name = (d.name || '游戏手柄').replace(/[\x00-\x1f&]/g, '').slice(0, 52);
    return `${i + 1}. ${name} · ${d.vendorId.toString(16)}:${d.productId.toString(16)}`;
  });
  const { response } = await prompt({
    title: '连接蓝牙手柄', type: 'question', message: '选择装在指挥棒上的右手柄',
    detail: '允许 CueArc 读取这只手柄的体感数据并发送震动反馈。',
    buttons: [...buttons, '取消'], defaultId: buttons.length, cancelId: buttons.length,
    noLink: true,
  });
  return trusted() ? candidates[response]?.deviceId : undefined;
}

module.exports = { chooseController, controllerCandidate };
