import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * `vite build` → production frontend served by the Worker (dist/web).
 * `vite build --mode demo` → static demo for GitHub Pages: the worker code runs in the browser
 * on SQLite/WebAssembly (see src/demo). Output: dist/demo, served under /manychat/demo/.
 */
export default defineConfig(({ mode }) => {
  const demo = mode === "demo";
  return {
    root: here("."),
    base: demo ? process.env.DEMO_BASE || "/manychat/demo/" : "/",
    plugins: [
      react(),
      tailwindcss(),
      // GitHub Pages has no SPA rewrites: serve the app for unknown paths via 404.html.
      demo && { name: "spa-404", closeBundle: () => copyFileSync(here("../dist/demo/index.html"), here("../dist/demo/404.html")) },
    ],
    define: { "import.meta.env.VITE_DEMO": JSON.stringify(demo ? "1" : "") },
    resolve: {
      alias: {
        "@demo/runtime": here(demo ? "./src/demo/runtime.ts" : "./src/demo/stub.ts"),
        "@worker": here("../worker"),
        "@": here("./src"),
        "@shared": here("../shared"),
      },
    },
    build: { outDir: demo ? "../dist/demo" : "../dist/web", emptyOutDir: true },
    server: {
      // `npm run dev:web` proxies API calls to `wrangler dev` (port 8787)
      proxy: { "/api": "http://localhost:8787", "/oauth": "http://localhost:8787" },
    },
  };
});
