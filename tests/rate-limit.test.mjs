import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  checkInMemorySlidingWindow,
  enforceEdgeRateLimit,
  extractTrustedClientIp,
  resetFallbackRateLimits,
} from '../supabase/functions/_shared/rate-limit.ts';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

test('open-viewer-photos, deal-mailer, proforma-feed, and open-request-access enforce per-IP and per-deal HTTP 429 with Retry-After', async () => {
  const rpcCalls = [];
  const denyFetch = async (url, init) => {
    rpcCalls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(
      JSON.stringify([{ allowed: false, remaining: 0, retry_after_seconds: 38 }]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  // Verify RPC-backed 429 response for open-viewer-photos (per-IP and per-deal)
  const ipBlocked = await enforceEdgeRateLimit(
    new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
      method: 'POST',
      headers: { 'x-real-ip': '203.0.113.90' },
    }),
    { scope: 'commercial:open-viewer-photos:ip', tier: 'moderate', windowSeconds: 60, maxRequests: 30 },
    { 'Access-Control-Allow-Origin': '*' },
    {
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role-key',
      fetchImpl: denyFetch,
    },
  );
  assert.equal(ipBlocked?.status, 429);
  assert.equal(ipBlocked?.headers.get('retry-after'), '38');
  assert.equal(ipBlocked?.headers.get('cache-control'), 'no-store');

  const dealBlocked = await enforceEdgeRateLimit(
    new Request('https://example.supabase.co/functions/v1/open-viewer-photos', {
      method: 'POST',
      headers: { 'x-real-ip': '203.0.113.91' },
    }),
    { scope: 'commercial:open-viewer-photos:deal', tier: 'moderate', windowSeconds: 60, maxRequests: 90 },
    { 'Access-Control-Allow-Origin': '*' },
    {
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role-key',
      subject: 'slug:sample-deal',
      fetchImpl: denyFetch,
    },
  );
  assert.equal(dealBlocked?.status, 429);
  assert.equal(dealBlocked?.headers.get('retry-after'), '38');
  assert.equal(rpcCalls.length, 2);

  // Verify all 4 Edge Functions wire sliding-window rate limiting
  for (const fn of ['deal-mailer', 'proforma-feed', 'open-request-access']) {
    const src = readFileSync(`${repoRoot}supabase/functions/${fn}/index.ts`, 'utf8');
    assert.match(src, /enforceEdgeRateLimit/, `${fn} must call enforceEdgeRateLimit`);
  }
  const ovpSrc = readFileSync(`${repoRoot}supabase/functions/open-viewer-photos/index.ts`, 'utf8');
  assert.match(ovpSrc, /enforceRateLimit/, 'open-viewer-photos must call enforceRateLimit');
  assert.match(ovpSrc, /oilgate_check_rate_limit/, 'open-viewer-photos must call oilgate_check_rate_limit');
});

test('extractTrustedClientIp ignores spoofed cf-connecting-ip rotation', () => {
  const a = new Request('https://example.com', {
    headers: { 'x-real-ip': '198.51.100.30', 'cf-connecting-ip': '10.0.0.1' },
  });
  const b = new Request('https://example.com', {
    headers: { 'x-real-ip': '198.51.100.30', 'cf-connecting-ip': '10.0.0.2' },
  });
  assert.equal(extractTrustedClientIp(a), '198.51.100.30');
  assert.equal(extractTrustedClientIp(b), '198.51.100.30');
});

test('sliding window prevents burst traffic straddling a minute boundary', () => {
  resetFallbackRateLimits();
  const boundary = 1_700_000_040_000;
  for (let i = 0; i < 5; i += 1) {
    assert.equal(checkInMemorySlidingWindow('commercial:boundary', 60, 5, boundary - 2_000).allowed, true);
  }
  const blocked = checkInMemorySlidingWindow('commercial:boundary', 60, 5, boundary + 2_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 56);
  resetFallbackRateLimits();
});

test('forward and undo SQL migrations exist with per-deal throttle and service_role-only RPC grants', () => {
  const fwd = `${repoRoot}supabase/migrations/0068_sliding_window_rate_limits.sql`;
  const undo = `${repoRoot}supabase/rollback/0068_sliding_window_rate_limits.sql`;
  assert.equal(existsSync(fwd), true);
  assert.equal(existsSync(undo), true);
  const sql = readFileSync(fwd, 'utf8').toLowerCase();
  assert.match(sql, /security definer/);
  assert.match(sql, /grant execute on function public\.oilgate_check_rate_limit/);
  assert.match(sql, /revoke all on function public\.oilgate_check_rate_limit.*from public, anon, authenticated/);
  assert.match(sql, /commercial:open-request-access:deal/);
});
