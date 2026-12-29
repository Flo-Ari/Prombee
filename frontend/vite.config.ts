import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

function speechWorker(): Plugin {
  const require = createRequire(import.meta.url);
  const fileName = "assets/prombee-speech-worker.js";
  const vendor = readFileSync(require.resolve("vosk-browser"), "utf8");
  // vosk-browser 0.0.8 embeds its Emscripten worker in the npm entry point.
  // Serve that worker separately so the editor keeps its current script policy.
  const encoded = /createBase64WorkerFactory\('([A-Za-z0-9+/=]+)'/.exec(vendor)?.[1];
  if (!encoded) throw Error("Could not locate the Vosk recognition worker");
  const worker = Buffer.from(encoded, "base64").toString("utf8");
  const cache = "this.Vosk.FS.mount(this.Vosk.IDBFS, {}, storagePath);";
  if (!worker.includes(cache)) throw Error("Could not locate the Vosk browser cache");
  // The local server already caches the model. A second IndexedDB copy may
  // exceed WebView storage quotas and cannot be reused across loopback ports.
  const source = worker.replace(cache, "");
  return {
    name: "prombee-speech-worker",
    configureServer(server) {
      server.middlewares.use("/" + fileName, (_request, response) => {
        response.setHeader("Content-Type", "text/javascript");
        response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-eval'");
        response.end(source);
      });
    },
    generateBundle() { this.emitFile({ type: "asset", fileName, source }); },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), speechWorker()],
  server: {
    host: "127.0.0.1",
    port: Number(process.env.PROMBEE_UI_PORT || 5173),
    strictPort: true,
    // The editing controller reloads only after pending saves finish. Avoid React
    // Fast Refresh reconciling contenteditable selections or native DOM adapters.
    hmr: false,
    proxy: { "/api": { target: `http://127.0.0.1:${process.env.PROMBEE_API_PORT || 8765}`, changeOrigin: false } },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      input: {
        editor: resolve(import.meta.dirname, "index.html"),
        mascot: resolve(import.meta.dirname, "mascot.html"),
      },
    },
  },
});
