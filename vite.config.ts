import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { torchAttestationManifest } from "./scripts/torch-attestation-manifest";
import { assertPreviewDatabase } from "./scripts/preview-guard";

// https://vitejs.dev/config/
export default defineConfig(({ command, mode }) => {
  if (command === "build") assertPreviewDatabase({ ...loadEnv(mode, process.cwd()), ...process.env });
  return {
    server: {
      host: "::",
      port: 8080,
      hmr: {
        overlay: false,
      },
    },
    plugins: [react(), mode === "development" && componentTagger(), torchAttestationManifest()].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
      dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@tanstack/query-core"],
    },
  };
});
