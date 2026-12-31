import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const source = readFileSync(new URL('../supabase/functions/proforma-feed/index.ts', import.meta.url), 'utf8');
const fnCode = source.slice(source.indexOf('async function googleEmailAllowed'), source.indexOf('Deno.serve'));
const sameKeyCode = source.slice(source.indexOf('function sameKey'), source.indexOf('const DEFAULT_EMAILS'));
const makeAuthorize = (fetchImpl, env = {}) =>
  Function(
    'fetch',
    'Deno',
    'DEFAULT_EMAILS',
    stripTypeScriptTypes(fnCode) + '; return googleEmailAllowed;',
  )(fetchImpl, { env: { get: (k) => env[k] } }, 'allowed@example.test');
const makeSameKey = () => Function(stripTypeScriptTypes(sameKeyCode) + '; return sameKey;')();

const bearer = (claims) => {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return 'Bearer e30.' + payload + '.sig';
};

test('Hub crew owner passes for varying base64url payload lengths (mod 4 = 0,2,3)', async () => {
  const lengths = new Set();
  for (const padLen of [0, 1, 2, 3]) {
    const claims = {
      iss: 'https://qapbcjvcslablonfpuyd.supabase.co/auth/v1',
      role: 'authenticated',
      sub: 'u-' + 'a'.repeat(padLen),
    };
    const b64 = Buffer.from(JSON.stringify(claims)).toString('base64url');
    lengths.add(b64.length % 4);
    let calledUrl = '';
    const auth = makeAuthorize(async (url) => {
      calledUrl = String(url);
      return Response.json({ apps: [{ slug: 'crew', level: 'owner' }] });
    });
    assert.equal(await auth(bearer(claims)), true);
    assert.equal(calledUrl, 'https://qapbcjvcslablonfpuyd.supabase.co/functions/v1/oilgate-id/me');
  }
  assert.ok(lengths.size >= 2, 'must exercise multiple unpadded base64url lengths');
});

test('Hub rejects OAuth client_id, anonymous, wrong role, and non-owner without calling Google', async () => {
  const hubIss = 'https://qapbcjvcslablonfpuyd.supabase.co/auth/v1';
  const fetchNonOwner = async (url) => {
    assert.ok(!String(url).includes('googleapis.com'), 'must never send Hub token to Google');
    return Response.json({ apps: [{ slug: 'crew', level: 'viewer' }] });
  };
  const auth = makeAuthorize(fetchNonOwner);
  assert.equal(await auth(bearer({ iss: hubIss, role: 'authenticated', client_id: 'oauth-app' })), false);
  assert.equal(await auth(bearer({ iss: hubIss, role: 'authenticated', is_anonymous: true })), false);
  assert.equal(await auth(bearer({ iss: hubIss, role: 'anon' })), false);
  assert.equal(await auth(bearer({ iss: hubIss, role: 'authenticated' })), false);
});

test('Unknown issuer rejected without network call', async () => {
  let called = false;
  const auth = makeAuthorize(async () => { called = true; return Response.json({}); });
  assert.equal(await auth(bearer({ iss: 'https://evil.example' })), false);
  assert.equal(called, false);
});

test('Google ID token allowlist path preserved', async () => {
  const auth = makeAuthorize(
    async (url) => {
      assert.ok(String(url).includes('oauth2.googleapis.com/tokeninfo'));
      return Response.json({
        iss: 'https://accounts.google.com',
        exp: String(Math.floor(Date.now() / 1000) + 600),
        email_verified: true,
        email: 'allowed@example.test',
      });
    },
    { PROFORMA_FEED_EMAILS: 'allowed@example.test' },
  );
  assert.equal(await auth(bearer({ iss: 'https://accounts.google.com' })), true);
});

test('sameKey constant-time helper preserved', () => {
  const sameKey = makeSameKey();
  assert.equal(sameKey('abc', 'abc'), true);
  assert.equal(sameKey('abc', 'abd'), false);
  assert.equal(sameKey('', ''), false);
});
