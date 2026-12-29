import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

// `cf build` and `cf deploy` build the Worker with the Cloudflare Vite plugin.
// The plugin reads cloudflare.config.ts (not wrangler.jsonc), which selects the
// environment's bindings from the mode passed with --mode.
//
// Local development (`npm run dev`), the Vitest suite and `npm run typecheck` still
// use wrangler.jsonc. Widget bundling (scripts/build-widgets.mjs) runs its own Vite
// build with configFile: false, so it does not use this file.
export default defineConfig({
  plugins: [cloudflare()],
});
