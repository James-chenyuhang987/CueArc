/** 用设置项定位，切换窗口宽度后仍能找到同一项。 */
const titles = {
  device: "创作模式", updates: "版本更新", theme: "主题", trail: "挥拍尾焰",
  volume: "声音",
  conduct: "指挥方式", latency: "音画延迟校准", plugins: "插件", storage: "创作与存储",
  language: "语言模型", weights: "模型权重", composer: "作曲器", sound: "音源", system: "系统",
};
export type SettingsTopic = keyof typeof titles;
export interface SettingsPageSpec { title: string; topics: SettingsTopic[] }

const common: SettingsPageSpec[] = [
  { title: "外观", topics: ["theme", "trail"] },
  { title: "声音", topics: ["volume"] },
  { title: "指挥", topics: ["conduct", "latency"] },
  { title: "插件", topics: ["plugins"] },
];
const desktop: SettingsPageSpec[] = [
  { title: "设备与更新", topics: ["device", "updates"] },
  ...common,
  { title: "模型与权重", topics: ["language", "weights"] },
  { title: "作曲与音源", topics: ["composer", "sound"] },
  { title: "系统", topics: ["system"] },
];
const web: SettingsPageSpec[] = [...common, { title: "创作与存储", topics: ["storage"] }];

export function settingsPages(staticSite: boolean, compact: boolean): SettingsPageSpec[] {
  const pages = staticSite ? web : desktop;
  return compact ? pages.flatMap(page => page.topics.map(topic => ({
    title: titles[topic], topics: [topic],
  }))) : pages;
}
