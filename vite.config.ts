import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Builds the screens only. Wrangler bundles the Worker.
export default defineConfig({
  root: "src/web",
  plugins: [react()],
  build: { outDir: "../../dist/web", emptyOutDir: true, sourcemap: false },
});
