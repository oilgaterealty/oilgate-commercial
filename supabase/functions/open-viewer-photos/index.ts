import { createClient } from 'jsr:@supabase/supabase-js@2';

const BUCKET = 'commercial-files';
const EXPIRES_IN = 3600;
const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const DEFAULT_ALLOWED_ORIGINS = 'https://2327charlotte.oilgateai.com';
const CORS_ALLOW_HEADERS = 'authorization, apikey, content-type, x-client-info';
const CORS_ALLOW_METHODS = 'POST, OPTIONS';

export function normalizeOrigin(raw: string | null | undefined): string {
  const trimmed = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (!trimmed || trimmed === '*') return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (parsed.pathname !== '/' || parsed.search || parsed.hash) return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

export function parseAllowedOrigins(raw: string | null | undefined): Set<string> {
  const source = typeof raw === 'string' && raw.trim() !== '' ? raw : DEFAULT_ALLOWED_ORIGINS;
  const origins = new Set<string>();
  for (const part of source.split(',')) {
    const normalized = normalizeOrigin(part);
    if (normalized) {
      origins.add(normalized);
    }
  }
  return origins;
}

export function buildCorsHeaders(
  originHeader: string | null,
  allowedOrigins: Set<string>,
): { allowed: boolean; headers: Record<string, string> } {
  if (!originHeader || !originHeader.trim()) {
    return { allowed: true, headers: { Vary: 'Origin' } };
  }
  const normalized = normalizeOrigin(originHeader);
  if (normalized && allowedOrigins.has(normalized)) {
    return {
      allowed: true,
      headers: {
        'Access-Control-Allow-Origin': normalized,
        'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
        'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
        Vary: 'Origin',
      },
    };
  }
  return { allowed: false, headers: { Vary: 'Origin' } };
}

type SnapshotRow = {
  id?: unknown;
  storage_path?: unknown;
  featured?: unknown;
  share_public_viewer?: unknown;
};

type SignedItem = {
  id: string;
  url: string;
};

type HandlerDeps = {
  createSupabaseClient?: typeof createClient;
};

export async function handleOpenViewerPhotosRequest(
  req: Request,
  deps: HandlerDeps = {},
): Promise<Response> {
  const createSupabaseClient = deps.createSupabaseClient ?? createClient;
  const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS'));
  const cors = buildCorsHeaders(req.headers.get('origin'), allowedOrigins);

  const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        ...cors.headers,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    });

  if (req.method === 'OPTIONS') {
    return new Response(null, { status: cors.allowed ? 204 : 403, headers: cors.headers });
  }
  if (!cors.allowed) {
    return json({ error: 'origin_not_allowed' }, 403);
  }
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  try {
    let body: Record<string, unknown> | null = null;
    try {
      const parsed = await req.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        body = parsed as Record<string, unknown>;
      }
    } catch {
      return json({ error: 'invalid_request' }, 400);
    }

    const token = typeof body?.token === 'string' ? body.token : '';
    const slug = typeof body?.slug === 'string' ? body.slug.trim().toLowerCase() : '';
    const hasToken = TOKEN_RE.test(token);
    if (!hasToken && !/^[a-z0-9-]{1,64}$/.test(slug)) {
      return json({ error: 'invalid_token' }, 400);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceKey) {
      return json({ error: 'unavailable' }, 500);
    }

    const client = createSupabaseClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: snapshot, error: rpcError } = hasToken
      ? await client.rpc('commercial_open_viewer', { p_token: token })
      : await client.rpc('commercial_open_viewer_public', { p_slug: slug });
    if (rpcError) {
      return json({ error: 'unavailable' }, 500);
    }
    if (!snapshot || typeof snapshot !== 'object' || !(snapshot as { deal?: unknown }).deal) {
      return json({ photos: [] }, 404);
    }

    const rawPhotosAll = Array.isArray((snapshot as { photos?: unknown }).photos)
      ? ((snapshot as { photos: SnapshotRow[] }).photos)
      : [];
    const rawWalkthroughAll = Array.isArray((snapshot as { walkthrough_photos?: unknown }).walkthrough_photos)
      ? ((snapshot as { walkthrough_photos: SnapshotRow[] }).walkthrough_photos)
      : [];
    const rawPhotos = hasToken
      ? rawPhotosAll
      : rawPhotosAll.filter((row) => row?.featured === true || row?.share_public_viewer === true);
    const rawWalkthrough = hasToken
      ? rawWalkthroughAll
      : rawWalkthroughAll.filter((row) => row?.share_public_viewer === true);

    const uniquePaths: string[] = [];
    const seen = new Set<string>();
    for (const row of [...rawPhotos, ...rawWalkthrough]) {
      const p = typeof row?.storage_path === 'string' ? row.storage_path.trim() : '';
      if (p && !seen.has(p)) {
        seen.add(p);
        uniquePaths.push(p);
      }
    }

    if (uniquePaths.length === 0) {
      return json({ photos: [], walkthrough_photos: [] }, 200);
    }

    const { data: signed, error: signError } = await client.storage
      .from(BUCKET)
      .createSignedUrls(uniquePaths, EXPIRES_IN);
    if (signError) {
      return json({ error: 'unavailable' }, 500);
    }

    const urlByPath = new Map<string, string>();
    if (Array.isArray(signed)) {
      signed.forEach((entry, index) => {
        const pathKey = typeof entry?.path === 'string' && entry.path ? entry.path : uniquePaths[index];
        const signedUrl = typeof entry?.signedUrl === 'string' ? entry.signedUrl : '';
        if (pathKey && signedUrl) {
          urlByPath.set(pathKey, signedUrl);
        }
      });
    }

    const toSignedList = (rows: SnapshotRow[]): SignedItem[] => {
      const out: SignedItem[] = [];
      for (const row of rows) {
        const id = row?.id != null ? String(row.id) : '';
        const p = typeof row?.storage_path === 'string' ? row.storage_path.trim() : '';
        const url = p ? urlByPath.get(p) : undefined;
        if (id && url) {
          out.push({ id, url });
        }
      }
      return out;
    };

    return json(
      {
        photos: toSignedList(rawPhotos),
        walkthrough_photos: toSignedList(rawWalkthrough),
      },
      200,
    );
  } catch {
    return json({ error: 'unavailable' }, 500);
  }
}

if (typeof Deno !== 'undefined' && typeof Deno.serve === 'function') {
  Deno.serve((req: Request) => handleOpenViewerPhotosRequest(req));
}
