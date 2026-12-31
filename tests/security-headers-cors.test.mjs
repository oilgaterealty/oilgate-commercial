import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { applySecurityHeaders, EDGE_SECURITY_HEADERS } from '../cloudflare/security-headers/worker.mjs';
import {
  API_SECURITY_HEADERS,
  buildCorsHeaders,
  preflightResponse,
  resolveAllowedOrigin,
  secureJsonResponse,
} from '../supabase/functions/_shared/security-headers.ts';

const REQUIRED = [
  'Content-Security-Policy',
  'Strict-Transport-Security',
  'X-Content-Type-Options',
  'X-Frame-Options',
  'Referrer-Policy',
  'Permissions-Policy',
];

test('Cloudflare edge worker injects all 6 security headers with frame-ancestors none', () => {
  const res = applySecurityHeaders(new Response('<html>ok</html>', { status: 200 }));
  for (const h of REQUIRED) {
    assert.ok(res.headers.get(h), `Missing header ${h} on edge worker response`);
  }
  assert.match(res.headers.get('Content-Security-Policy'), /frame-ancestors 'none'/);
  assert.equal(EDGE_SECURITY_HEADERS['X-Frame-Options'], 'DENY');
  assert.equal(EDGE_SECURITY_HEADERS['X-Content-Type-Options'], 'nosniff');
});

test('Shared Edge Function helper emits all 6 headers and strict CORS', () => {
  for (const h of REQUIRED) {
    assert.ok(API_SECURITY_HEADERS[h], `Missing API header ${h}`);
  }

  // Production origin allowed
  assert.equal(
    resolveAllowedOrigin('https://2327charlotte.oilgateai.com', { allowLocalCors: false }),
    'https://2327charlotte.oilgateai.com',
  );
  // Wildcard, disallowed, Netlify, and ungated localhost rejected
  assert.equal(resolveAllowedOrigin('*', { allowLocalCors: false }), null);
  assert.equal(resolveAllowedOrigin('https://evil.example', { allowLocalCors: false }), null);
  assert.equal(resolveAllowedOrigin('https://oilgate-ops-recovery.netlify.app', { allowLocalCors: false }), null);
  assert.equal(resolveAllowedOrigin('http://localhost:5173', { allowLocalCors: false }), null);
  // Localhost allowed only when ALLOW_LOCAL_CORS is explicitly true
  assert.equal(resolveAllowedOrigin('http://localhost:5173', { allowLocalCors: true }), 'http://localhost:5173');

  // Preflight for disallowed origin omits Access-Control-Allow-Origin but keeps Vary + 6/6 headers
  const badReq = new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example' },
  });
  const preflight = preflightResponse(badReq, { methods: 'POST, OPTIONS', allowLocalCors: false });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(preflight.headers.get('Vary'), 'Origin');
  for (const h of REQUIRED) {
    assert.ok(preflight.headers.get(h), `Preflight missing ${h}`);
  }

  // Allowed origin gets echoed + 6/6 headers
  const okReq = new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
    method: 'POST',
    headers: { Origin: 'https://ops.oilgaterealty.com' },
  });
  const okRes = secureJsonResponse({ ok: true }, 200, buildCorsHeaders(okReq, { methods: 'POST, OPTIONS', allowLocalCors: false }));
  assert.equal(okRes.headers.get('Access-Control-Allow-Origin'), 'https://ops.oilgaterealty.com');
  assert.equal(okRes.headers.get('Vary'), 'Origin');
  for (const h of REQUIRED) {
    assert.ok(okRes.headers.get(h), `JSON response missing ${h}`);
  }
});

test('CI security headers & CORS gate script passes', () => {
  const out = execFileSync(process.execPath, ['scripts/checks/security-headers-cors.mjs'], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  assert.match(out, /passed/i);
});
