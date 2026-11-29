import { reactRouter } from "@react-router/dev/vite";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";
import tsconfigPaths from "vite-tsconfig-paths";

// Load `.env` (and `.env.<mode>`) into process.env so server code sees
// KNOCK_*, POSTMARK_SERVER_TOKEN and the rest in dev and build. Variables
// already set in the shell win. Tests use vitest.config.ts, which doesn't load
// `.env`, so they stay keyless and use the recording notifier.
export default defineConfig(({ mode }) => {
  const ALL_PREFIXES = "";
  const env = loadEnv(mode, process.cwd(), ALL_PREFIXES);
  for (const [name, value] of Object.entries(env)) {
    process.env[name] ??= value;
  }

  return {
    plugins: [tailwindcss(), reactRouter(), tsconfigPaths()],
  };
});
