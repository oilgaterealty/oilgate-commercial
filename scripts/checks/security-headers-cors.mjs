#!/usr/bin/env node
// CI security gate: verifies 6/6 HTTP security headers and strict CORS across oilgate-commercial.
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const errors = [];

const REQUIRED_HEADERS = [
  'Content-Security-Policy',
  'Strict-Transport-Security',
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
];

function checkFileHasAllHeaders(relPath) {
  const full = path.join(root, relPath);
  if (!fs.existsSync(full)) {
    errors.push(`Missing required security header config: ${relPath}`);
    return;
  }
  const text = fs.readFileSync(full, 'utf8');
  for (const h of REQUIRED_HEADERS) {
    if (!new RegExp(h, 'i').test(text)) {
      errors.push(`${relPath} is missing required header: ${h}`);
    }
  }
  if (!/frame-ancestors\s+'none'/i.test(text)) {
    errors.push(`${relPath} CSP must include frame-ancestors 'none'`);
  }
}

checkFileHasAllHeaders('public/_headers');
checkFileHasAllHeaders('cloudflare/security-headers/worker.mjs');
checkFileHasAllHeaders('supabase/functions/_shared/security-headers.ts');

// Scan all Edge Functions for wildcard CORS, deprecated Netlify origins, or missing shared helper.
const fnDir = path.join(root, 'supabase/functions');
for (const entry of fs.readdirSync(fnDir, { withFileTypes: true })) {
  if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
  const idx = path.join(fnDir, entry.name, 'index.ts');
  if (!fs.existsSync(idx)) continue;
  const text = fs.readFileSync(idx, 'utf8');
  const rel = path.relative(root, idx);
  if (/['"]Access-Control-Allow-Origin['"]\s*:\s*['"]\*['"]/i.test(text)) {
    errors.push(`${rel} must not emit wildcard Access-Control-Allow-Origin: *`);
  }
  if (/oilgate-ops-recovery\.netlify\.app/i.test(text)) {
    errors.push(`${rel} must not include deprecated Netlify origin`);
  }
  if (!text.includes('../_shared/security-headers.ts')) {
    errors.push(`${rel} must use ../_shared/security-headers.ts for 6/6 headers`);
  }
}

if (errors.length) {
  console.error('Security headers & CORS gate FAILED:\n - ' + errors.join('\n - '));
  process.exit(1);
}
console.log('oilgate-commercial security headers & strict CORS gate passed (6/6 headers, strict CORS).');
