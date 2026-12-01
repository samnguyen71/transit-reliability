import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the page calls /api/... on the Vite server, which passes it on to
// API_URL. Default: the API from `uvicorn transit_api.main:app` in api/, which has no
// /api prefix. To use the VM's data instead (live departures need its raw/ folder):
//   API_URL=https://drt-reliability.northcentralus.cloudapp.azure.com/api npm run dev
const target = process.env.API_URL ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react()],
  // MapLibre alone is about 1 MB (300 kB gzipped); the rest of the page is small.
  build: { chunkSizeWarningLimit: 1500 },
  server: {
    proxy: {
      "/api": {
        target,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
