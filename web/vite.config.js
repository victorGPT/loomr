import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// One self-contained dist/index.html (JS, CSS and fonts inlined) that cli/serve.js imports as text into bin/loomr.
export default defineConfig({
  plugins: [solid(), tailwindcss(), viteSingleFile()],
  build: { assetsInlineLimit: Infinity, chunkSizeWarningLimit: 4096, reportCompressedSize: false },
  server: { fs: { allow: [".."] }, proxy: { "/api": { target: "http://127.0.0.1:4200", changeOrigin: false } } },
});
