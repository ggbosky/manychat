import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "@shared": fileURLToPath(new URL("../shared", import.meta.url)),
    },
  },
  build: { outDir: "../dist/web", emptyOutDir: true },
  server: {
    // `npm run dev:web` proxies API calls to `wrangler dev` (port 8787)
    proxy: { "/api": "http://localhost:8787", "/oauth": "http://localhost:8787" },
  },
});
