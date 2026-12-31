#!/usr/bin/env node
/**
 * Scans Next.js client build output (.next/static) to ensure no server-only
 * environment variable names, encryption helpers, Figma API tokens, or
 * Supabase secret/service role keys ever leak into browser bundles.
 */
import fs from "node:fs";
import path from "node:path";

const staticDir = path.join(process.cwd(), ".next", "static");

if (!fs.existsSync(staticDir)) {
  console.log("[bundle-leak-check] .next/static not found — run `npm run build` first.");
  process.exit(0);
}

const forbiddenPatterns = [
  { name: "TOKEN_ENCRYPTION_KEY", regex: /TOKEN_ENCRYPTION_KEY/ },
  { name: "SUPABASE_SERVICE_ROLE_KEY", regex: /SUPABASE_SERVICE_ROLE_KEY/ },
  { name: "CRON_SECRET", regex: /CRON_SECRET/ },
  { name: "FIGMA_TEST_TOKEN", regex: /FIGMA_TEST_TOKEN/ },
  { name: "ADMIN_EMAILS", regex: /ADMIN_EMAILS/ },
  { name: "X-Figma-Token header", regex: /X-Figma-Token/ },
  { name: "encrypted_token field", regex: /encrypted_token/ },
  { name: "Figma PAT prefix (figd_)", regex: /figd_[A-Za-z0-9_-]{10,}/ },
  { name: "Supabase secret key prefix (sb_secret_)", regex: /sb_secret_[A-Za-z0-9_-]{10,}/ },
  { name: "Direct api.figma.com call", regex: /https:\/\/api\.figma\.com\/v[12]\// },
];

function walk(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walk(full));
    else if (/\.(js|mjs|css|json|html)$/.test(entry.name)) results.push(full);
  }
  return results;
}

const files = walk(staticDir);
const hits = [];

for (const file of files) {
  const content = fs.readFileSync(file, "utf8");
  for (const pattern of forbiddenPatterns) {
    if (pattern.regex.test(content)) {
      hits.push({
        file: path.relative(process.cwd(), file),
        pattern: pattern.name,
      });
    }
  }
}

if (hits.length > 0) {
  console.error("\n[bundle-leak-check] FAILED — Sensitive markers found in client bundle:");
  for (const hit of hits) {
    console.error(`  - ${hit.pattern} in ${hit.file}`);
  }
  process.exit(1);
}

console.log(`[bundle-leak-check] PASSED — Scanned ${files.length} client bundle file(s), 0 leaks detected.`);
