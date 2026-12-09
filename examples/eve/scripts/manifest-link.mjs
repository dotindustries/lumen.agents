import { readFileSync } from "node:fs";

const PLACEHOLDER = "https://your-agent.example.com";
const publicUrl = (process.argv[2] ?? process.env.PUBLIC_URL ?? "").replace(/\/+$/, "");
const appUrl = (process.env.LUMEN_APP_URL ?? "https://app.lumen.run").replace(/\/+$/, "");

if (!publicUrl.startsWith("https://")) {
  console.error("Pass your agent's public https URL: npm run manifest -- https://my-agent.example.com");
  process.exit(1);
}

const manifest = readFileSync(new URL("../lumen.manifest.json", import.meta.url), "utf8").replaceAll(
  PLACEHOLDER,
  publicUrl,
);
const compact = JSON.stringify(JSON.parse(manifest));

console.log(`${appUrl}/apps/new?manifest=${encodeURIComponent(compact)}`);
