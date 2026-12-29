// open-request-access: per-IP and per-deal sliding-window HTTP 429 gate in front of
// public.commercial_open_request_access_public.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { enforceEdgeRateLimit } from '../_shared/rate-limit.ts';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

export interface OpenRequestAccessDeps {
  fetchImpl?: typeof fetch;
  supabaseUrl?: string;
  serviceKey?: string;
  nowMs?: number;
}

export async function handleOpenRequestAccess(
  req: Request,
  deps: OpenRequestAccessDeps = {},
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const supabaseUrl = deps.supabaseUrl ?? (typeof Deno !== 'undefined' ? Deno.env.get('SUPABASE_URL') || '' : '');
  const serviceKey = deps.serviceKey ?? (typeof Deno !== 'undefined' ? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '' : '');

  let body: Record<string, unknown> | null = null;
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    return json({ error: 'invalid_request' }, 400);
  }

  const slug = typeof body?.slug === 'string' && body.slug.trim() ? body.slug.trim().toLowerCase() : 'default';
  if (!/^[a-z0-9-]{1,64}$/.test(slug)) {
    return json({ error: 'invalid_slug' }, 400);
  }

  // 1. Per-IP sliding-window limit (stops rotating-email flooding from a single client).
  const ipLimited = await enforceEdgeRateLimit(
    req,
    { scope: 'commercial:open-request-access:ip', tier: 'strict', windowSeconds: 600, maxRequests: 5 },
    CORS_HEADERS,
    { supabaseUrl, serviceRoleKey: serviceKey, fetchImpl: deps.fetchImpl, nowMs: deps.nowMs },
  );
  if (ipLimited) return ipLimited;

  // 2. Per-deal sliding-window limit (stops distributed flooding against one deal's outbox).
  const dealLimited = await enforceEdgeRateLimit(
    req,
    { scope: 'commercial:open-request-access:deal', tier: 'strict', windowSeconds: 3600, maxRequests: 15 },
    CORS_HEADERS,
    { supabaseUrl, serviceRoleKey: serviceKey, subject: slug, fetchImpl: deps.fetchImpl, nowMs: deps.nowMs },
  );
  if (dealLimited) return dealLimited;

  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'unavailable' }, 500);
  }

  const client = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.rpc('commercial_open_request_access_public', {
    p_slug: slug,
    p_name: String(body?.name || ''),
    p_company: String(body?.company || ''),
    p_email: String(body?.email || ''),
    p_role: String(body?.role || ''),
    p_note: String(body?.note || ''),
  });
  if (error) return json({ error: 'unavailable' }, 500);
  if (data === 'rate_limited') {
    return new Response(JSON.stringify({ status: 'rate_limited', error: 'rate_limited' }), {
      status: 429,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'Retry-After': '3600',
      },
    });
  }
  return json({ status: data }, 200);
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((req: Request) => handleOpenRequestAccess(req));
}
