#!/usr/bin/env node
// OG-ID install button copy check. src/components/og-id-install.tsx is an exact copy of the
// canonical component in oilgate-ai/src/components/og-id/og-id-install.tsx. Never edit the copy:
// change the canonical file and run `node scripts/og-id-kit-sync.mjs` in oilgate-ai.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const normalize = (t) => t.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const hash = (t) => createHash("sha256").update(normalize(t)).digest("hex");
const copyPath = join(root, "src/components/og-id-install.tsx");
const hashPath = join(root, "src/components/og-id-install.sha256");
const problems = [];
if (!existsSync(copyPath) || !existsSync(hashPath)) {
  problems.push("src/components/og-id-install.tsx or its .sha256 is missing. Copy canonical files from oilgate-ai.");
} else {
  const copy = readFileSync(copyPath, "utf8");
  if (hash(copy) !== readFileSync(hashPath, "utf8").trim()) {
    problems.push("src/components/og-id-install.tsx was edited by hand. Change oilgate-ai/src/components/og-id/og-id-install.tsx and sync instead.");
  }
  const canonical = join(root, "..", "oilgate-ai", "src/components/og-id/og-id-install.tsx");
  if (existsSync(canonical) && hash(readFileSync(canonical, "utf8")) !== hash(copy)) {
    problems.push("src/components/og-id-install.tsx differs from oilgate-ai/src/components/og-id/og-id-install.tsx. Run the sync in oilgate-ai.");
  }
}
if (problems.length) {
  for (const p of problems) console.error(`og-id-install: ${p}`);
  process.exit(1);
}
console.log("og-id-install: OK");
