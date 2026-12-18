import { defineConfig } from "vite";

const backendTarget = "http://127.0.0.1:5000";

const proxy = {
  "/api": backendTarget,
  "/auth/api": backendTarget,
  "/invoice/api": backendTarget,
  "/admin/api": backendTarget,
  "/uploads": backendTarget,
  "/backend": {
    target: backendTarget,
    rewrite: path => path.replace(/^\/backend/, "")
  }
};

export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    proxy
  },
  preview: {
    port: 4173,
    strictPort: true,
    proxy
  },
  build: {
    outDir: "dist",
    emptyOutDir: true
  },
  define: {
    __VUE_OPTIONS_API__: true,
    __VUE_PROD_DEVTOOLS__: false,
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false
  }
});
