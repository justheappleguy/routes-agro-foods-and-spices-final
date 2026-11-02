import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { nitro } from "nitro/vite";
import tsconfigPaths from "vite-tsconfig-paths";

const srcPath = fileURLToPath(new URL("./src", import.meta.url));

export default defineConfig(({ command }) => ({
  plugins: [
    tailwindcss(),
    tanstackStart({
      // Preserve the existing custom SSR/error-handling entry at src/server.ts.
      server: { entry: "server" },
    }),
    // TanStack Start's Vite plugin must come before the React plugin.
    react(),
    tsconfigPaths(),
    // Nitro is needed for production output, but not for the local Vite dev server.
    ...(command === "build"
      ? [
          nitro({
            // Keep Cloudflare as the default target; override with NITRO_PRESET
            // when building for another deployment platform.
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
