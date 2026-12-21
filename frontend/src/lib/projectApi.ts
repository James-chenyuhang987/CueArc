import { api } from "./api";
import { staticSite } from "./site";
import { webProjects } from "./webProjects";

// 两个版本共用同一套项目界面。只有持久化位置和音轨的制作方式不同。
export const projectApi = staticSite ? webProjects : api;
