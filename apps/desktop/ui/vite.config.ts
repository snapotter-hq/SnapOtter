import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));

// The bundled setup page. Tauri serves ui/dist from its own origin, so assets
// resolve relative to the page.
export default defineConfig({
  root,
  base: "./",
  plugins: [react()],
  server: { port: 5174, strictPort: true, fs: { allow: ["../../.."] } },
  build: { outDir: "dist", emptyOutDir: true, target: "es2022" },
});
