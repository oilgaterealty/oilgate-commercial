import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx, SHELL_STUB } from './helpers/loadJsx.mjs';

function makeQuery(rows = []) {
  const q = {
    select() { return q; },
    eq() { return q; },
    order() { return q; },
    limit() { return q; },
    in() { return q; },
    maybeSingle() { return Promise.resolve({ data: null, error: null }); },
    then(resolve) { return Promise.resolve({ data: rows, error: null }).then(resolve); },
  };
  return q;
}

function createRealtimeHarness() {
  const channels = [];
  const removed = [];
  const effects = [];
  const supabase = {
    from: () => makeQuery([]),
    rpc: () => Promise.resolve({ data: [], error: null }),
    storage: { from: () => ({ createSignedUrl: async () => ({ data: { signedUrl: 'https://example.invalid/f' } }) }) },
    channel(name) {
      const ch = {
        name,
        on() { return ch; },
        subscribe() { return ch; },
      };
      channels.push(ch);
      return ch;
    },
    removeChannel(ch) {
      removed.push(ch);
    },
  };
  const mockReact = {
    ...React,
    useEffect(fn) { effects.push(fn); },
    useState(init) { return [typeof init === 'function' ? init() : init, () => {}]; },
    useRef(init) { return { current: init }; },
    useCallback(fn) { return fn; },
    useMemo(fn) { return fn(); },
  };
  return {
    channels,
    removed,
    effects,
    supabase,
    mockReact,
    runEffects() {
      const cleanups = [];
      for (const fn of effects.splice(0)) {
        const c = fn();
        if (typeof c === 'function') cleanups.push(c);
      }
      return cleanups;
    },
  };
}

const DEAL = { id: 'deal-001', slug: 'sample-deal', title: '123 Oak Ave' };
const ME = { uid: 'user-1', email: 'alex@example.com', name: 'Alex Rivera' };

test('Files useUploads opens distinct realtime channel names across two mounts and cleans up on unmount', () => {
  const h = createRealtimeHarness();
  const FilesMod = loadJsx('src/acquisitions/components/Files.jsx', {
    '../lib/supabase.js': { supabase: h.supabase, BUCKET: 'commercial-files' },
    './Shell.jsx': SHELL_STUB,
    './PhotoViewer.jsx': { __esModule: true, default: () => null, ThumbOverlay: () => null },
  }, h.mockReact);

  function Probe() {
    FilesMod.useUploads(DEAL.id);
    return null;
  }

  renderToStaticMarkup(React.createElement(Probe));
  const c1 = h.runEffects();
  renderToStaticMarkup(React.createElement(Probe));
  const c2 = h.runEffects();

  assert.equal(h.channels.length, 2, 'two mounts create two channels');
  assert.notEqual(h.channels[0].name, h.channels[1].name, 'channel names must be unique per mount');
  for (const fn of [...c1, ...c2]) fn();
  assert.equal(h.removed.length, 2, 'unmount removes both channels');
});

test('Messages opens distinct realtime channel names across two mounts and cleans up on unmount', () => {
  const h = createRealtimeHarness();
  const MessagesMod = loadJsx('src/acquisitions/components/Messages.jsx', {
    '../lib/supabase.js': { supabase: h.supabase },
    './Shell.jsx': SHELL_STUB,
    './Dictation.jsx': { DictationButton: () => null },
  }, { reactOverride: h.mockReact, globals: { window: { location: { hash: '' }, addEventListener() {}, removeEventListener() {} } } });

  renderToStaticMarkup(React.createElement(MessagesMod.default, { deal: DEAL, me: ME, role: 'owner' }));
  const c1 = h.runEffects();
  renderToStaticMarkup(React.createElement(MessagesMod.default, { deal: DEAL, me: ME, role: 'owner' }));
  const c2 = h.runEffects();

  assert.ok(h.channels.length >= 2, 'two mounts create channels');
  const names = new Set(h.channels.map((c) => c.name));
  assert.equal(names.size, h.channels.length, 'every mount uses a unique channel name');
  for (const fn of [...c1, ...c2]) fn();
  assert.equal(h.removed.length, h.channels.length, 'unmount removes every created channel');
});

test('Activity opens distinct realtime channel names across two mounts and cleans up on unmount', () => {
  const h = createRealtimeHarness();
  const ActivityMod = loadJsx('src/acquisitions/components/Activity.jsx', {
    '../lib/supabase.js': { supabase: h.supabase },
    './Shell.jsx': SHELL_STUB,
  }, h.mockReact);

  renderToStaticMarkup(React.createElement(ActivityMod.default, { deal: DEAL, role: 'owner' }));
  const c1 = h.runEffects();
  renderToStaticMarkup(React.createElement(ActivityMod.default, { deal: DEAL, role: 'owner' }));
  const c2 = h.runEffects();

  assert.equal(h.channels.length, 2, 'two mounts create two channels');
  assert.notEqual(h.channels[0].name, h.channels[1].name, 'channel names must be unique per mount');
  for (const fn of [...c1, ...c2]) fn();
  assert.equal(h.removed.length, 2, 'unmount removes both channels');
});
