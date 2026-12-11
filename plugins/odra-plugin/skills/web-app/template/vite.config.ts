import { defineConfig } from "vite";

export default defineConfig({
  // Relative asset paths, so the built site works from any folder of a static host.
  base: "./",
  // The contract client and the storage reader are wasm-pack packages: pre-bundling them would
  // break the URL they load their .wasm file from.
  optimizeDeps: { exclude: ["contract-client", "contract-reader"] },
  build: { target: "es2022" },
  // Both packages live next to web/, outside the directory Vite serves by default.
  server: { port: 5173, strictPort: true, fs: { allow: [".."] } },
});
