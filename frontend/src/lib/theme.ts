/**
 * 深色 / 浅色主题的读写与落地。
 *
 * 主题是一个 `data-theme` 属性，挂在 `<html>` 上，由 styles/global.css 里的
 * `:root[data-theme="light"]` 接住并覆盖整套 token。深色是默认值，**不带属性**
 * ——这样即使这里整个失效，界面也退回到原来的深色，而不是半套主题。
 *
 * 必须在 React 渲染前调用一次 `applyTheme(readTheme())`（见 main.tsx）：
 * 等 effect 里再挂就晚了一帧，浅色用户会先闪一下深色底。
 */

import { readPreference, savePreference } from "./preferences";

export type Theme = "dark" | "light";

/** 设置页那两个选项。和 CONDUCT_MODES 一样，文案跟着选项走，不散在页面里。 */
export const THEMES: { id: Theme; label: string; hint: string }[] = [
  { id: "dark", label: "深色", hint: "默认主题" },
  { id: "light", label: "浅色", hint: "适合明亮环境或投影" },
];

export const DEFAULT_THEME: Theme = "dark";

export function readTheme(): Theme {
  const v = readPreference("theme");
  return v === "light" || v === "dark" ? v : DEFAULT_THEME;
}

export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "light") root.setAttribute("data-theme", "light");
  else root.removeAttribute("data-theme");

  /*
    index.html 里那个 <meta name="color-scheme" content="dark"> 是写死的，
    它管的是浏览器给原生控件（滚动条、下拉、日期选择器）配什么底色。
    不同步改的话，浅色界面上会挂着一条深色滚动条。
  */
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme);
}

export function saveTheme(theme: Theme): void {
  savePreference("theme", theme);
}
