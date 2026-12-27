import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    // Output the production build directly to the ASP.NET Core wwwroot folder
    outDir: "../BankStatementAnalytics/wwwroot",
    emptyOutDir: true,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/react/") || id.includes("/node_modules/react-dom/") || id.includes("/node_modules/scheduler/")) {
            return "vendor-react";
          }
          if (id.includes("/node_modules/react-router")) {
            return "vendor-router";
          }
          if (id.includes("/node_modules/axios/")) {
            return "vendor-axios";
          }
        },
      },
    },
  },
  server: {
    host: true, // Listen on all local IP addresses (0.0.0.0) so other devices on same LAN/Wi-Fi can connect
    port: 5007,
    proxy: {
      "/api": {
        // Proxies API requests to the local ASP.NET Core backend on port 5080.
        target: "http://localhost:5080",
        // Keep the browser's Host header so backend same-origin CSRF checks match Origin
        // when proxying to the Production server on 5080.
        changeOrigin: false,
        secure: false, // Accept self-signed dev certificates from .NET
        xfwd: true, // Forward X-Forwarded-For, X-Forwarded-Host, X-Forwarded-Port to backend
      },
    },
  },
});
