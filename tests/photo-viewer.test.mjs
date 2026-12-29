import test from 'node:test';
import assert from 'node:assert/strict';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { loadJsx, SHELL_STUB } from './helpers/loadJsx.mjs';
import { walkShareButtons } from '../src/acquisitions/lib/walkShare.js';

const ITEMS = [
  { url: 'https://example.invalid/unit-1.jpg', caption: 'Front exterior', mime: 'image/jpeg' },
  { url: 'https://example.invalid/unit-2.mp4', caption: 'Hallway video', type: 'video', mime: 'video/mp4' },
  { url: 'https://example.invalid/unit-3.jpg', caption: 'Kitchen', mime: 'image/jpeg' },
];

const PhotoViewerMod = loadJsx('src/acquisitions/components/PhotoViewer.jsx', {
  'react-dom': { createPortal: (node) => node },
}, { globals: { document: { body: {} } } });

const FilesMod = loadJsx('src/acquisitions/components/Files.jsx', {
  '../lib/supabase.js': { supabase: { from: () => ({}), channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {} }, BUCKET: 'commercial-files' },
  './Shell.jsx': SHELL_STUB,
  './PhotoViewer.jsx': PhotoViewerMod,
});

test('PhotoViewer renders image, video controls, Close button, and Previous/Next boundary behavior', () => {
  const PhotoViewer = PhotoViewerMod.default;

  // Index 0: Next shown, Previous hidden
  const first = renderToStaticMarkup(React.createElement(PhotoViewer, {
    items: ITEMS,
    index: 0,
    onIndex: () => {},
  }));
  assert.match(first, /aria-label="Close"/);
  assert.match(first, /1 \/ 3/);
  assert.match(first, /aria-label="Next photo"/);
  assert.doesNotMatch(first, /aria-label="Previous photo"/);
  assert.match(first, /<img[^>]*object-contain/);

  // Index 1 (video): both Previous and Next shown, <video controls> rendered
  const middle = renderToStaticMarkup(React.createElement(PhotoViewer, {
    items: ITEMS,
    index: 1,
    onIndex: () => {},
  }));
  assert.match(middle, /2 \/ 3/);
  assert.match(middle, /aria-label="Previous photo"/);
  assert.match(middle, /aria-label="Next photo"/);
  assert.match(middle, /<video[^>]*controls/);

  // Index 2 (last): Previous shown, Next hidden
  const last = renderToStaticMarkup(React.createElement(PhotoViewer, {
    items: ITEMS,
    index: 2,
    onIndex: () => {},
  }));
  assert.match(last, /3 \/ 3/);
  assert.match(last, /aria-label="Previous photo"/);
  assert.doesNotMatch(last, /aria-label="Next photo"/);
});

test('PhotoViewer action toolbar renders caller actions with aria-pressed states', () => {
  const PhotoViewer = PhotoViewerMod.default;
  const html = renderToStaticMarkup(React.createElement(PhotoViewer, {
    items: ITEMS,
    index: 0,
    onIndex: () => {},
    actions: () => [
      { key: 'select', icon: '✓', label: 'Select', pressed: true, onClick: () => {} },
      { key: 'share', icon: '↗', label: 'Share with seller', pressed: false, onClick: () => {} },
    ],
  }));
  assert.match(html, /role="toolbar"[^>]*aria-label="Photo actions"/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /aria-pressed="false"/);
  assert.match(html, /Share with seller/);
});

test('ThumbOverlay renders overlay buttons and stops click propagation', () => {
  const { ThumbOverlay } = PhotoViewerMod;
  let clicked = 0;
  const el = ThumbOverlay({
    buttons: [{ key: 'sel', icon: '✓', label: 'Select', pressed: true, onClick: () => { clicked += 1; } }],
  });
  const html = renderToStaticMarkup(el);
  assert.match(html, /aria-pressed="true"/);
  assert.match(html, /Select/);

  // Invoke the button onClick handler directly to verify stopPropagation & preventDefault
  const btn = el.props.children[0];
  let stopped = false;
  let prevented = false;
  btn.props.onClick({
    stopPropagation() { stopped = true; },
    preventDefault() { prevented = true; },
  });
  assert.equal(stopped, true);
  assert.equal(prevented, true);
  assert.equal(clicked, 1);
});

test('FileList opens photos in-app via button (never target="_blank") while documents keep external link', () => {
  const html = renderToStaticMarkup(React.createElement(FilesMod.FileList, {
    rows: [
      { id: 'f1', kind: 'photo', file_name: 'front.jpg', url: 'https://example.invalid/front.jpg', visibility: 'team', created_at: '2026-01-01T00:00:00Z' },
      { id: 'f2', kind: 'document', file_name: 'inspection.pdf', url: 'https://example.invalid/inspection.pdf', visibility: 'team', created_at: '2026-01-01T00:00:00Z' },
    ],
    role: 'owner',
  }));
  assert.match(html, /<button[^>]*>[\s\S]*front\.jpg[\s\S]*<\/button>/);
  assert.doesNotMatch(html, /<a[^>]*front\.jpg/);
  assert.match(html, /<a[^>]*href="https:\/\/example\.invalid\/inspection\.pdf"[^>]*target="_blank"/);
});

test('walkShareButtons exposes Share with seller and never Share with lender', () => {
  const btns = walkShareButtons({ id: 'p1', share_seller: false }, () => {}, false);
  const labels = btns.map((b) => b.label);
  assert.ok(labels.includes('Share with seller'));
  assert.ok(!labels.includes('Share with lender'));
});
