#!/usr/bin/env node
// OG-ID login card copy check. src/components/og-id-login-card.tsx is an exact copy of the
// canonical card in oilgate-ai/src/components/og-id/og-id-login-card.tsx. Never edit the copy:
// change the canonical file and run `node scripts/og-id-kit-sync.mjs` in oilgate-ai. This fails
// when the copy was edited by hand (hash file mismatch) or, when oilgate-ai sits next to this
// repo, when it differs from it.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const normalize = (t) => t.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
const hash = (t) => createHash("sha256").update(normalize(t)).digest("hex");
const copyPath = join(root, "src/components/og-id-login-card.tsx");
const hashPath = join(root, "src/components/og-id-login-card.sha256");
const problems = [];
if (!existsSync(copyPath) || !existsSync(hashPath)) {
  problems.push("src/components/og-id-login-card.tsx or its .sha256 is missing. Run node scripts/og-id-kit-sync.mjs in oilgate-ai.");
} else {
  const copy = readFileSync(copyPath, "utf8");
  if (hash(copy) !== readFileSync(hashPath, "utf8").trim()) {
    problems.push("src/components/og-id-login-card.tsx was edited by hand. Change oilgate-ai/src/components/og-id/og-id-login-card.tsx and sync instead.");
  }
  const canonical = join(root, "..", "oilgate-ai", "src/components/og-id/og-id-login-card.tsx");
  if (existsSync(canonical) && hash(readFileSync(canonical, "utf8")) !== hash(copy)) {
    problems.push("src/components/og-id-login-card.tsx differs from oilgate-ai/src/components/og-id/og-id-login-card.tsx. Run the sync in oilgate-ai.");
  }
}
if (problems.length) {
  for (const p of problems) console.error(`og-id-login-card: ${p}`);
  process.exit(1);
}
console.log("og-id-login-card: OK");
