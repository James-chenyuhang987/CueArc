import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backend = "http://127.0.0.1:3000";
const headers = { "Permissions-Policy": "microphone=()" };

export default defineConfig({
  plugins: [react()],
  preview: { headers },
  server: {
    headers,
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": backend,
      "/audio": backend,
      "/project-audio": backend,
      "/repertoire": backend,
      "/ws": { target: "ws://127.0.0.1:3000", ws: true },
    },
  },
  build: {
    outDir: "dist",
  },
});
