/** 只有单独构建的 GitHub Pages 版使用静态曲库。桌面和开发服务器仍用本地服务。 */
export const staticSite = import.meta.env?.MODE === "pages";
export const assetUrl = (path: string) => (import.meta.env?.BASE_URL ?? "/") + path;
export const repositoryUrl = "https://github.com/James-chenyuhang987/CueArc";
export const downloadsUrl = repositoryUrl + "-Releases/releases/latest";
