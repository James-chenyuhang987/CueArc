/** Bundle the notices shipped by the installed, non-development npm dependencies. */
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../../frontend/", import.meta.url));
const destination = process.argv[2];
const { packages } = JSON.parse(readFileSync(join(frontend, "package-lock.json"), "utf8"));

for (const [dir, metadata] of Object.entries(packages)) {
  if (!dir || metadata.dev || !dir.startsWith("node_modules/")) continue;
  const source = join(frontend, dir);
  // Keep nested, version-specific copies apart. The output must not be an npm install.
  const name = dir.slice("node_modules/".length).replaceAll("/node_modules/", "/dependencies/");
  const target = join(destination, name);
  const notices = readdirSync(source, { withFileTypes: true }).filter(
    file => file.isFile() && /^(license|licence|copying|notice)([.-]|$)/i.test(file.name),
  );
  // MediaPipe's JS distribution declares Apache-2.0 but ships no separate text file.
  if (!notices.length && name === "@mediapipe/tasks-vision" && metadata.license === "Apache-2.0") continue;
  if (!notices.length) throw new Error(`Missing frontend license for ${name}`);
  mkdirSync(target, { recursive: true });
  for (const file of notices) copyFileSync(join(source, file.name), join(target, file.name));
}
