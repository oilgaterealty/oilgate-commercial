import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import OilgateFamilyFooter from './components/OilgateFamilyFooter.jsx';
import { SITE_KIND } from './lib/site.js';
import { isAllowedFrameParent, isSelfFramed } from './lib/frameAuth.js';
import { installNumberInputGuard } from './lib/numberInputGuard.js';

installNumberInputGuard();

// Refuse to run inside another site's frame (GitHub Pages can't send a frame-blocking header).
const framed = (() => { try { return window.top !== window.self; } catch { return true; } })();
const allowedParent = import.meta.env?.VITE_FRAME_PARENT || '';
const allowedFramedOwner = framed && isAllowedFrameParent({
  siteKind: SITE_KIND,
  allowedParent,
  framed,
  ancestorOrigins: window.location?.ancestorOrigins,
  referrer: document.referrer,
});

// The site framing itself (e.g. the Oilgate phone view extension) is not a foreign frame.
const selfFramed = isSelfFramed({
  framed,
  ownOrigin: window.location?.origin,
  topOrigin: (() => { try { return window.top.location.origin; } catch { return null; } })(),
  ancestorOrigins: window.location?.ancestorOrigins,
});

const root = document.getElementById('root');
if (framed && !allowedFramedOwner && !selfFramed) {
  if (SITE_KIND === 'owner') root.replaceChildren();
  else root.textContent = 'Open this page directly.';
} else {
  createRoot(root).render(
    <StrictMode>
      <App framedOwner={allowedFramedOwner} />
      {SITE_KIND !== 'owner' && <OilgateFamilyFooter />}
    </StrictMode>,
  );
}
