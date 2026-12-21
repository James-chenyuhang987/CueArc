import { version } from "../../package.json";

export const appVersion = "v" + version;
export const buildRevision = import.meta.env?.VITE_CUEARC_REVISION?.slice(0, 8) as string | undefined;

/** 网页版使用浏览器存储与静态音源，桌面版使用本机服务。 */
export const staticSite = import.meta.env?.MODE === "pages";
export const assetUrl = (path: string) => (import.meta.env?.BASE_URL ?? "/") + path;
export const repositoryUrl = "https://github.com/James-chenyuhang987/CueArc";
export const downloadsUrl = repositoryUrl + "-Releases/releases/latest";
