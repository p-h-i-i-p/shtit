import { createApp } from "./app.js";
import { runtimeConfig, publicConfig } from "./config.js";

try {
  process.loadEnvFile?.(".env");
} catch {
  /* no .env (e.g. in the container, env comes from compose) — fine */
}

// Responses contain the user's real data (map, restored answer), so by default only this machine can connect.
// Set HOST=0.0.0.0 to expose it (the Dockerfile does, for RepoRun behind its team-only access).
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST || "127.0.0.1";
createApp().listen(port, host, () => {
  const c = publicConfig(runtimeConfig());
  console.log(`Штит running on http://${host === "127.0.0.1" ? "localhost" : host}:${port}`);
  console.log(`  mode:      ${c.mode}`);
  console.log(`  detectors: ${c.detectors.map((d) => d.model).join(" + ") || "OFF (regex + heuristic only)"}`);
  console.log(`  targets:   ${c.targets.map((t) => `${t.model} (${t.kind})`).join(" -> ") || "NOT SET"}`);
});
