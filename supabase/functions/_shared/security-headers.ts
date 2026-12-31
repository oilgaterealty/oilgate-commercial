// Shared HTTP security headers and strict CORS helper for oilgate-commercial Supabase Edge Functions.

export const API_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
});

export const PRODUCTION_ALLOWED_ORIGINS: readonly string[] = Object.freeze([
  'https://2327charlotte.oilgateai.com',
  'https://oilgaterealty.github.io',
  'https://ops.oilgaterealty.com',
  'https://realty.oggenerationalwealth.com',
]);

const LOCAL_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

function readEnv(name: string): string {
  const denoEnv = (globalThis as { Deno?: { env?: { get?: (key: string) => string | undefined } } }).Deno?.env;
  if (denoEnv && typeof denoEnv.get === 'function') {
    return (denoEnv.get(name) ?? '').trim();
  }
  const procEnv = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
  return (procEnv?.[name] ?? '').trim();
}

export function resolveAllowedOrigin(
  origin: string | null,
  options?: { configuredOrigins?: string; allowLocalCors?: boolean },
): string | null {
  if (!origin) return null;
  const normalized = origin.trim().replace(/\/$/, '');
  if (!normalized || normalized === '*') return null;

  const configuredRaw = options?.configuredOrigins ?? readEnv('COMMERCIAL_ALLOWED_ORIGINS');
  const allowlist = configuredRaw
    ? configuredRaw.split(',').map((v) => v.trim().replace(/\/$/, '')).filter((v) => Boolean(v) && v !== '*')
    : PRODUCTION_ALLOWED_ORIGINS;

  if (allowlist.includes(normalized)) return normalized;

  const allowLocal = options?.allowLocalCors ?? (readEnv('ALLOW_LOCAL_CORS').toLowerCase() === 'true');
  if (allowLocal && LOCAL_ORIGIN_RE.test(normalized)) return normalized;

  return null;
}

export function buildCorsHeaders(
  req: Request,
  options: { methods: string; allowHeaders?: string; configuredOrigins?: string; allowLocalCors?: boolean },
): Record<string, string> {
  const headers: Record<string, string> = {
    ...API_SECURITY_HEADERS,
    Vary: 'Origin',
  };
  const allowedOrigin = resolveAllowedOrigin(req.headers.get('origin'), {
    configuredOrigins: options.configuredOrigins,
    allowLocalCors: options.allowLocalCors,
  });
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
    headers['Access-Control-Allow-Methods'] = options.methods;
    headers['Access-Control-Allow-Headers'] =
      options.allowHeaders ?? 'authorization, apikey, content-type, x-client-info';
    headers['Access-Control-Max-Age'] = '600';
  }
  return headers;
}

export function preflightResponse(
  req: Request,
  options: { methods: string; allowHeaders?: string; configuredOrigins?: string; allowLocalCors?: boolean },
): Response {
  return new Response(null, {
    status: 204,
    headers: buildCorsHeaders(req, options),
  });
}

export function secureJsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...API_SECURITY_HEADERS,
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}
