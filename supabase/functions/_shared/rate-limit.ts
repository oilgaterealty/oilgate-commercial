// Shared sliding-window HTTP 429 rate limiter for Oilgate Commercial Edge Functions.
// Supports both per-IP and per-deal sliding-window limits via atomic PostgreSQL RPC
// `public.oilgate_check_rate_limit` (privileged server role) with bounded in-process fallback.

export type RateLimitTier = 'strict' | 'moderate';

export interface RateLimitPolicy {
  scope: string;
  tier: RateLimitTier;
  windowSeconds: number;
  maxRequests: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  source: 'postgres' | 'memory_fallback';
}

export interface RateLimitCheckOptions {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  subject?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  salt?: string;
}

const MAX_FALLBACK_KEYS = 2000;
const fallbackBuckets = new Map<string, number[]>();

export function resetFallbackRateLimits(): void {
  fallbackBuckets.clear();
}

/**
 * Extracts client IP using only gateway-overwritten peer IP headers.
 * Trusts `x-real-ip` first; falls back to the rightmost non-empty hop of
 * `x-forwarded-for`. Never trusts spoofable `cf-connecting-ip` precedence.
 */
export function extractTrustedClientIp(req: Request): string {
  const realIp = (req.headers.get('x-real-ip') || '').trim();
  if (realIp) return realIp;
  const xff = (req.headers.get('x-forwarded-for') || '')
    .split(',')
    .map((hop) => hop.trim())
    .filter(Boolean);
  if (xff.length > 0) return xff[xff.length - 1];
  return 'unknown';
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function checkInMemorySlidingWindow(
  bucketKey: string,
  windowSeconds: number,
  maxRequests: number,
  nowMs: number,
): RateLimitResult {
  const windowMs = Math.max(1, windowSeconds) * 1000;
  const max = Math.max(1, maxRequests);
  const cutoff = nowMs - windowMs;
  const prev = fallbackBuckets.get(bucketKey) || [];
  const active = prev.filter((ts) => ts > cutoff);

  if (active.length >= max) {
    fallbackBuckets.set(bucketKey, active);
    const oldest = active[0];
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    return { allowed: false, remaining: 0, retryAfterSeconds, source: 'memory_fallback' };
  }

  active.push(nowMs);
  fallbackBuckets.set(bucketKey, active);

  if (fallbackBuckets.size > MAX_FALLBACK_KEYS) {
    for (const [k, timestamps] of fallbackBuckets.entries()) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) fallbackBuckets.delete(k);
      else fallbackBuckets.set(k, kept);
    }
  }

  return {
    allowed: true,
    remaining: Math.max(0, max - active.length),
    retryAfterSeconds: 0,
    source: 'memory_fallback',
  };
}

export async function checkSlidingWindowRateLimit(
  req: Request,
  policy: RateLimitPolicy,
  options: RateLimitCheckOptions = {},
): Promise<RateLimitResult> {
  const keyBase = options.subject ? `subject:${options.subject}` : `ip:${extractTrustedClientIp(req)}`;
  const salt = options.salt || options.serviceRoleKey || 'oilgate-commercial-rate-limit';
  const keyHash = await sha256Hex(`${salt}|${policy.scope}|${keyBase}`);
  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl = options.fetchImpl || fetch;

  if (options.supabaseUrl && options.serviceRoleKey) {
    try {
      const rpcUrl = `${options.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/oilgate_check_rate_limit`;
      const res = await fetchImpl(rpcUrl, {
        method: 'POST',
        headers: {
          apikey: options.serviceRoleKey,
          Authorization: `Bearer ${options.serviceRoleKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          p_scope: policy.scope,
          p_key_hash: keyHash,
          p_window_seconds: policy.windowSeconds,
          p_max_requests: policy.maxRequests,
        }),
      });
      if (res && res.ok) {
        const raw = await res.json();
        const row = Array.isArray(raw) ? raw[0] : raw;
        if (row && typeof row.allowed === 'boolean') {
          return {
            allowed: row.allowed,
            remaining: Number(row.remaining ?? 0),
            retryAfterSeconds: row.allowed ? 0 : Math.max(1, Number(row.retry_after_seconds ?? 1)),
            source: 'postgres',
          };
        }
      }
    } catch {
      // Fall through to bounded in-process sliding window if RPC is unreachable.
    }
  }

  return checkInMemorySlidingWindow(
    `${policy.scope}:${keyHash}`,
    policy.windowSeconds,
    policy.maxRequests,
    nowMs,
  );
}

export function rateLimitResponse(
  result: RateLimitResult,
  extraHeaders: Record<string, string> = {},
): Response {
  const retryAfter = String(Math.max(1, Math.ceil(result.retryAfterSeconds || 1)));
  return new Response(
    JSON.stringify({
      error: 'rate_limited',
      message: 'Too many requests. Please try again later.',
      retry_after_seconds: Number(retryAfter),
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Retry-After': retryAfter,
        'X-RateLimit-Remaining': '0',
        ...extraHeaders,
      },
    },
  );
}

export async function enforceEdgeRateLimit(
  req: Request,
  policy: RateLimitPolicy,
  corsHeaders: Record<string, string> = {},
  options: RateLimitCheckOptions = {},
): Promise<Response | null> {
  const result = await checkSlidingWindowRateLimit(req, policy, options);
  if (!result.allowed) {
    return rateLimitResponse(result, corsHeaders);
  }
  return null;
}
