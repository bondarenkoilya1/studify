import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { publicSeoArtifacts } from "../src/shared/lib/public-seo-artifacts.ts";

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
// Generated artifacts only. Never leave a stale public variant after disabling SEO.
await rm(join(dist, "_seo"), { recursive: true, force: true });
const shell = await readFile(join(dist, "index.html"), "utf8");
const files = publicSeoArtifacts(shell, {
  STUDIFY_PUBLIC_INDEX: process.env.STUDIFY_PUBLIC_INDEX,
  STUDIFY_PUBLIC_ORIGIN: process.env.STUDIFY_PUBLIC_ORIGIN,
  VITE_API_URL: process.env.VITE_API_URL,
  VITE_SUPPORT_EMAIL: process.env.VITE_SUPPORT_EMAIL,
});
for (const [file, body] of Object.entries(files)) {
  const output = join(dist, file);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, body, "utf8");
}
console.log(Object.keys(files).length ? "Prepared public SEO variant (edge opt-in still required)." : "Private/default build: indexing disabled.");
