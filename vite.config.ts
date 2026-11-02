import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";
import tsconfigPaths from "vite-tsconfig-paths";

const srcPath = fileURLToPath(new URL("./src", import.meta.url));

export default defineConfig(({ command }) => ({
  plugins: [
    // Keep TanStack Start first; its plugin configures routing and SSR.
    // It automatically detects src/server.ts, so no custom entry override is needed.
    tanstackStart(),
    // React's Vite plugin must run after the TanStack Start plugin.
    react(),
    tailwindcss(),
    tsconfigPaths(),
    // Nitro is used for production builds, not required for the Vite dev server.
    ...(command === "build"
      ? [
          nitro({
            preset: process.env.NITRO_PRESET || "cloudflare_module",
          }),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": srcPath,
    },
    dedupe: ["react", "react-dom", "@tanstack/react-router", "@tanstack/router-core"],
  },
  server: {
    host: "0.0.0.0",
    port: 8080,
    strictPort: true,
  },
}));
