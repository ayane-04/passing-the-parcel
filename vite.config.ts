import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

export default defineConfig({
  plugins: [preact()],
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
  },
  server: {
    open: false,
    // netlify dev hands every unclaimed path to Netlify Server, so the page is served here and only /api goes through it.
    proxy: {
      "/api": { target: "http://localhost:8888", ws: true },
    },
  },
});
