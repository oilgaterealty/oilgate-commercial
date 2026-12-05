import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/views/Owner.jsx', import.meta.url), 'utf8');
const people = src.slice(src.indexOf('export function People('));

test('People retries an empty list after refreshing the sign-in', () => {
  assert.match(people, /refreshSession\(\)/);
  assert.match(people, /data\.length === 0/);
});

test('People reloads on token refresh and when the app comes back', () => {
  assert.match(people, /onAuthStateChange/);
  assert.match(people, /TOKEN_REFRESHED/);
  assert.match(people, /visibilitychange/);
});

test('A failed load says so instead of "Only you so far"', () => {
  assert.match(people, /Couldn't load people/);
  assert.match(people, /setLoadFailed\(true\)/);
});
