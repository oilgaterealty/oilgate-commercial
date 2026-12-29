/* Oilgate Universal Telemetry Beacon + Vision Support/Feedback Trigger ($0 Hub Supabase)
 * Obeys Oilgate Universal UI Law v4/v5: zero bulky pills, subtle contrast, dark/light aware.
 * Optional GA4 & Cloudflare Web Analytics hooks stay silent no-op unless real verified IDs are provided.
 */
(function () {
  if (typeof window === 'undefined' || window.__OILGATE_TELEMETRY_LOADED__) return;

  // Silent on local dev, loopback, private networks, link-local, mDNS .local, and file: origins.
  function isSilentOrigin(loc) {
    if (!loc) return true;
    var proto = String(loc.protocol || '').toLowerCase();
    if (proto !== 'http:' && proto !== 'https:') return true;
    var h = String(loc.hostname || '')
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .replace(/\.$/, '');
    if (!h) return true;
    if (h === 'localhost' || /\.localhost$/.test(h) || /\.local$/.test(h)) return true;
    if (h === '0.0.0.0' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (h === '::1' || h === '0:0:0:0:0:0:0:1') return true;
    if (/^fe[89ab][0-9a-f]:/i.test(h) || /^f[cd][0-9a-f]{2}:/i.test(h)) return true;
    if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^169\.254\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(h)) return true;
    return false;
  }

  // OG-ID: never on sign-in, join, invite, reset, account or callback pages (including hash
  // routes like #/join/...), or on any address holding a code or token.
  var AUTH_SEGMENT_RE = /(^|\/)(sso|account|ogid-callback|login|signin|sign-in|join|invite|reset|auth)(\/|$)/i;
  var AUTH_PARAM_RE = /(^|[?&#])(code|state|token|access_token|refresh_token|id_token|provider_token|provider_refresh_token|token_hash|error_description|ogid_[^=&#?]*)=/i;

  function isAuthAddress() {
    if (AUTH_SEGMENT_RE.test(location.pathname || '/')) return true;
    var hashPath = (location.hash || '').replace(/^#/, '').split('?')[0];
    if (hashPath && AUTH_SEGMENT_RE.test(hashPath)) return true;
    if (AUTH_PARAM_RE.test((location.search || '') + (location.hash || ''))) return true;
    return false;
  }

  // Replace random-looking path or hash segments of 20+ chars, OGS- referral codes,
  // and 7-9 digit parcel IDs with ":id" while preserving normal lowercase hyphenated route slugs
  // (e.g. /buy/property-intelligence).
  function isRandomSegment(seg) {
    if (!seg || !/^[A-Za-z0-9._~-]+$/.test(seg)) return false;
    if (/^OGS-[A-Z0-9-]+$/i.test(seg)) return true;
    if (/^\d{7,9}$/.test(seg)) return true;
    if (seg.length < 20) return false;
    if (/\.(html?|xml|txt|json)$/i.test(seg)) return false;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return true;
    if (/^[0-9a-f]{20,}$/i.test(seg)) return true;
    if (/^\d{20,}$/.test(seg)) return true;
    if (/[0-9]/.test(seg) && /[A-Za-z]/.test(seg)) return true;
    if (/[A-Z]/.test(seg) && /[a-z]/.test(seg)) return true;
    if (seg.indexOf('-') === -1 && /[._]/.test(seg)) return true;
    return false;
  }

  function scrubPath(pathStr) {
    if (!pathStr) return pathStr;
    var prev = '';
    return String(pathStr)
      .split('/')
      .map(function (seg) {
        var prevLower = prev.toLowerCase();
        prev = seg;
        if (!seg) return seg;
        if (prevLower === 'track' || prevLower === 'referrals') return ':code';
        if (prevLower === 'd' || prevLower === 'view') return ':id';
        if (/^OGS-[A-Z0-9-]+$/i.test(seg)) return ':code';
        return isRandomSegment(seg) ? ':id' : seg;
      })
      .join('/');
  }

  // Round 3, I: every address that leaves this page (telemetry path, referrer, GA, feedback)
  // loses its code, state, token and ogid_* fields and 20+ char random segments first.
  var SECRET_FIELD_RE = /^(code|state|token|access_token|refresh_token|id_token|provider_token|provider_refresh_token|token_hash|token_type|expires_in|expires_at|error|error_code|error_description|ogid_.*)$/i;
  function cleanFields(part) {
    if (!part || part.indexOf('=') === -1) return part;
    var lead = part.charAt(0) === '?' || part.charAt(0) === '#' ? part.charAt(0) : '';
    var params = new URLSearchParams(lead ? part.slice(1) : part);
    var found = false;
    var keep = new URLSearchParams();
    params.forEach(function (v, k) {
      if (SECRET_FIELD_RE.test(k)) found = true;
      else keep.append(k, v);
    });
    if (!found) return part;
    var rest = keep.toString();
    return rest ? lead + rest : '';
  }

  function cleanHash(hash) {
    if (!hash) return '';
    if (/^#\//.test(hash)) {
      var q = hash.indexOf('?');
      var routePart = q !== -1 ? hash.slice(0, q) : hash;
      var queryPart = q !== -1 ? hash.slice(q) : '';
      return '#' + scrubPath(routePart.slice(1)) + cleanFields(queryPart);
    }
    if (hash.indexOf('=') !== -1) {
      var eqQ = /^#[^=?]*\?/.test(hash) ? hash.indexOf('?') : -1;
      if (eqQ !== -1) {
        return cleanHash(hash.slice(0, eqQ)) + cleanFields(hash.slice(eqQ));
      }
      return cleanFields(hash);
    }
    var frag = hash.slice(1);
    return isRandomSegment(frag) ? '#:id' : hash;
  }

  function cleanAddress(value) {
    var text = String(value || '');
    if (!text) return '';
    try {
      var u = new URL(text, location.origin);
      var absolute = /^[a-z][a-z0-9+.-]*:/i.test(text);
      return (absolute ? u.origin : '') + scrubPath(u.pathname) + cleanFields(u.search) + cleanHash(u.hash);
    } catch {
      return scrubPath(text.split(/[?#]/)[0]);
    }
  }

  function getRouteHash(hash) {
    var h = String(hash || '');
    return h.indexOf('#/') === 0 ? h : '';
  }

  function getRoutePath() {
    return (location.pathname || '/') + getRouteHash(location.hash);
  }

  function getCleanPageLocation() {
    var hashRoute = getRouteHash(location.hash);
    try {
      var u = new URL(location.href);
      u.hash = hashRoute;
      return cleanAddress(u.href);
    } catch {
      return cleanAddress((location.origin || '') + (location.pathname || '/') + (location.search || '') + hashRoute);
    }
  }

  if (window.__OILGATE_TELEMETRY_OFF__ || isSilentOrigin(location) || isAuthAddress()) return;
  window.__OILGATE_TELEMETRY_LOADED__ = true;

  var scriptEl = document.currentScript || document.querySelector('script[src*="oilgate-telemetry.js"]');
  var FLEET = (scriptEl && scriptEl.getAttribute('data-fleet')) || 'ai';
  var SURFACE = (scriptEl && scriptEl.getAttribute('data-surface')) || 'public';
  var GA4_ID = (scriptEl && scriptEl.getAttribute('data-ga4')) || window.__OILGATE_GA4_ID__ || '';
  var CF_TOKEN = (scriptEl && scriptEl.getAttribute('data-cf-beacon')) || window.__OILGATE_CF_BEACON_TOKEN__ || '';
  var FEEDBACK_OFF = String((scriptEl && scriptEl.getAttribute('data-feedback')) || '').toLowerCase() === 'off';

  var HUB_URL = 'https://qapbcjvcslablonfpuyd.supabase.co';
  var HUB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFhcGJjanZjc2xhYmxvbmZwdXlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAyNDIsImV4cCI6MjExMTcyNjI0Mn0.JStGdcXfiqTfa0hmxblTsRut-oS5k_9g8gCl8SxKAYc';
  var INTERNAL_RE = /(\/oilgate-admin|\/admin|\/ops|\/str\b|\/internal|\/command-center|\/switches|\/botmaker|\/security|#\/d(?=\/|$)|#\/view(?=\/|$)|\/property\/|\/scout(?=\/|$)|\/challenges(?=\/|$)|\/track(?=\/|$))/i;

  function isInternalHost(hostname) {
    var h = String(hostname || '').replace(/\.$/, '');
    return /(^|\.)(oggenerationalwealth\.com|pi\.oilgateai\.com|deals\.oilgaterealty\.com)$/i.test(h);
  }

  function isInternalRoute(p, host) {
    var h = host !== undefined ? host : location.hostname;
    if (isInternalHost(h)) return true;
    if (INTERNAL_RE.test(p || '')) return true;
    return /(^|[-_+])(ops|internal)$/i.test(SURFACE) || /^admin$/i.test(SURFACE);
  }

  function getSessionHash() {
    try {
      var k = 'og_tel_sid';
      var v = sessionStorage.getItem(k);
      if (!v) {
        v = 's_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        sessionStorage.setItem(k, v);
      }
      return v;
    } catch {
      return 'anon';
    }
  }

  function postHub(table, payload) {
    if (isSilentOrigin(location) || isAuthAddress()) return Promise.resolve();
    try {
      return fetch(HUB_URL + '/rest/v1/' + table, {
        method: 'POST',
        keepalive: true,
        headers: {
          apikey: HUB_ANON,
          Authorization: 'Bearer ' + HUB_ANON,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(payload),
      });
    } catch {
      return Promise.resolve();
    }
  }

  function track(eventType, metadata) {
    if (isSilentOrigin(location) || isAuthAddress()) return Promise.resolve();
    var pathStr = getRoutePath();
    if (isInternalRoute(pathStr, location.hostname)) return Promise.resolve();
    var meta = {};
    if (metadata && typeof metadata === 'object') {
      for (var k in metadata) {
        if (Object.prototype.hasOwnProperty.call(metadata, k)) meta[k] = metadata[k];
      }
    }
    meta.host = location.host || '';
    return postHub('telemetry_events', {
      fleet_slug: FLEET,
      app_surface: SURFACE,
      event_type: String(eventType || 'page_view').slice(0, 64),
      path: cleanAddress(pathStr).slice(0, 500),
      referrer: cleanAddress(document.referrer || '').slice(0, 500),
      session_hash: getSessionHash(),
      is_internal: isInternalRoute(pathStr, location.hostname),
      metadata: meta,
    });
  }

  window.oilgateTrack = track;

  var VALID_GA4 = /^G-[A-Z0-9]{6,14}$/.test(GA4_ID);
  var ga4Loaded = false;

  // gtag('config', ...) fires 1 automatic page_view on initial load (even when send_page_view:false
  // is passed to Google Tag's GA4 container), and 0 automatic page_views on SPA route changes.
  // So we send config on initial load only (sentOnInit: true) and manual page_view on later route changes.
  function syncGa4Gate(cleanPagePath, cleanPageLoc, pageTitle) {
    if (!VALID_GA4) return { allowed: false, sentOnInit: false };
    if (isSilentOrigin(location) || isAuthAddress()) {
      window['ga-disable-' + GA4_ID] = true;
      return { allowed: false, sentOnInit: false };
    }
    var internal = isInternalRoute(getRoutePath(), location.hostname);
    window['ga-disable-' + GA4_ID] = internal;
    if (internal) return { allowed: false, sentOnInit: false };
    if (!ga4Loaded) {
      ga4Loaded = true;
      var gs = document.createElement('script');
      gs.async = true;
      gs.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA4_ID);
      document.head.appendChild(gs);
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', GA4_ID, {
        anonymize_ip: true,
        page_path: cleanPagePath,
        page_location: cleanPageLoc,
        page_title: pageTitle,
      });
      return { allowed: true, sentOnInit: true };
    }
    return { allowed: true, sentOnInit: false };
  }

  var lastPath = '';
  function trackPageView() {
    if (isSilentOrigin(location) || isAuthAddress()) {
      if (VALID_GA4) window['ga-disable-' + GA4_ID] = true;
      return;
    }
    var cur = getRoutePath();
    var hashRoute = getRouteHash(location.hash);
    var title = (document.title || '').slice(0, 140);
    var cleanPagePath = cleanAddress((location.pathname || '/') + (location.search || '') + hashRoute);
    var cleanPageLoc = getCleanPageLocation();
    var ga = syncGa4Gate(cleanPagePath, cleanPageLoc, title);
    if (cur === lastPath) return;
    lastPath = cur;
    track('page_view', { title: title });
    if (ga.allowed && !ga.sentOnInit && typeof window.gtag === 'function') {
      window.gtag('event', 'page_view', {
        page_path: cleanPagePath,
        page_location: cleanPageLoc,
        page_title: title,
      });
    }
  }

  // Optional Cloudflare Web Analytics hook (silently no-op until real 32-hex token is set)
  if (/^[a-f0-9]{32}$/i.test(CF_TOKEN) && !isInternalRoute(getRoutePath(), location.hostname)) {
    var cfs = document.createElement('script');
    cfs.defer = true;
    cfs.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    cfs.setAttribute('data-cf-beacon', JSON.stringify({ token: CF_TOKEN }));
    document.head.appendChild(cfs);
  }

  // Tiny, inconspicuous Vision-owned Support/Feedback trigger (UI Law v4/v5: 28x28, zero bulky pills)
  function shouldHideFeedback() {
    var pathStr = getRoutePath();
    return FEEDBACK_OFF || isSilentOrigin(location) || isInternalRoute(pathStr, location.hostname) || isAuthAddress();
  }

  function syncFeedbackVisibility() {
    var btn = document.getElementById('og-vision-fb-btn');
    var backdrop = document.getElementById('og-vision-fb-backdrop');
    if (shouldHideFeedback()) {
      if (btn) btn.remove();
      if (backdrop) backdrop.remove();
      return;
    }
    if (!btn && document.body) mountFeedbackWidget();
  }

  function mountFeedbackWidget() {
    if (!document.body || shouldHideFeedback() || document.getElementById('og-vision-fb-btn')) return;
    var style = document.createElement('style');
    style.textContent = [
      '#og-vision-fb-btn{position:fixed;right:12px;bottom:12px;z-index:2147483000;width:28px;height:28px;border-radius:9999px;border:1px solid rgba(128,128,128,.35);background:rgba(15,23,42,.72);color:#f8fafc;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;opacity:.52;transition:opacity .18s ease,transform .18s ease;backdrop-filter:blur(6px);padding:0;font-family:system-ui,-apple-system,sans-serif;}',
      '#og-vision-fb-btn:hover,#og-vision-fb-btn:focus-visible{opacity:.96;transform:scale(1.06);outline:none;}',
      '@media (prefers-color-scheme:light){#og-vision-fb-btn{background:rgba(255,255,255,.86);color:#0f172a;border-color:rgba(15,23,42,.22);}}',
      '#og-vision-fb-backdrop{position:fixed;inset:0;z-index:2147483001;background:rgba(2,6,23,.55);backdrop-filter:blur(3px);display:none;align-items:flex-end;justify-content:flex-end;padding:16px;font-family:system-ui,-apple-system,sans-serif;}',
      '#og-vision-fb-backdrop[data-open="1"]{display:flex;}',
      '#og-vision-fb-card{width:min(340px,100%);border-radius:12px;border:1px solid rgba(148,163,184,.28);background:#0f172a;color:#f8fafc;padding:14px;box-shadow:0 16px 40px rgba(0,0,0,.38);font-size:13px;}',
      '@media (prefers-color-scheme:light){#og-vision-fb-card{background:#ffffff;color:#0f172a;border-color:rgba(15,23,42,.15);}}',
      '#og-vision-fb-card h3{margin:0 0 8px;font-size:14px;font-weight:600;display:flex;align-items:center;justify-content:space-between;}',
      '#og-vision-fb-card select,#og-vision-fb-card textarea,#og-vision-fb-card input{width:100%;box-sizing:border-box;margin:0 0 8px;padding:7px 9px;border-radius:8px;border:1px solid rgba(148,163,184,.35);background:transparent;color:inherit;font:inherit;}',
      '#og-vision-fb-card textarea{min-height:76px;resize:vertical;}',
      '#og-vision-fb-card .og-fb-row{display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:4px;}',
      '#og-vision-fb-card button[type="submit"]{background:#0ea5e9;color:#ffffff;border:none;border-radius:8px;padding:6px 12px;font-weight:600;cursor:pointer;font-size:12px;}',
      '#og-vision-fb-card button.og-fb-close{background:transparent;border:none;color:inherit;cursor:pointer;opacity:.7;font-size:16px;line-height:1;padding:2px 4px;}',
      '#og-vision-fb-status{font-size:12px;opacity:.85;margin-right:auto;}'
    ].join('');
    document.head.appendChild(style);

    var btn = document.createElement('button');
    btn.id = 'og-vision-fb-btn';
    btn.type = 'button';
    btn.title = 'Support & Feedback';
    btn.setAttribute('aria-label', 'Support and feedback');
    btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';

    var backdrop = document.createElement('div');
    backdrop.id = 'og-vision-fb-backdrop';
    backdrop.innerHTML = [
      '<form id="og-vision-fb-card" role="dialog" aria-label="Support and Feedback">',
      '<h3><span>Feedback &amp; Support</span><button type="button" class="og-fb-close" aria-label="Close">&times;</button></h3>',
      '<select name="category" aria-label="Category">',
      '<option value="bug">Bug / Issue</option>',
      '<option value="dial_in">UI Dial-In / Polish</option>',
      '<option value="support">Support Request</option>',
      '<option value="security">Security / Access</option>',
      '</select>',
      '<textarea name="message" required maxlength="2000" placeholder="What happened or what should we dial in?"></textarea>',
      '<input name="contact_email" type="email" maxlength="160" placeholder="Email (optional)" />',
      '<div class="og-fb-row"><span id="og-vision-fb-status"></span><button type="submit">Send</button></div>',
      '</form>'
    ].join('');

    function close() { backdrop.removeAttribute('data-open'); }
    btn.addEventListener('click', function () {
      backdrop.setAttribute('data-open', '1');
      var ta = backdrop.querySelector('textarea');
      if (ta) ta.focus();
    });
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });
    backdrop.querySelector('.og-fb-close').addEventListener('click', close);
    backdrop.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var form = e.currentTarget;
      var status = document.getElementById('og-vision-fb-status');
      var msg = (form.message.value || '').trim();
      if (!msg) return;
      status.textContent = 'Sending...';
      var pathStr = getRoutePath();
      postHub('support_feedback', {
        fleet_slug: FLEET,
        app_surface: SURFACE,
        page_url: cleanAddress(location.href).slice(0, 600),
        category: form.category.value || 'bug',
        message: msg.slice(0, 2000),
        contact_email: (form.contact_email.value || '').trim().slice(0, 160) || null,
        user_agent: (navigator.userAgent || '').slice(0, 300),
        status: 'new',
        owner_section: '28-security-vision',
        metadata: {
          source: 'oilgate-telemetry-widget',
          host: location.host || '',
          is_internal: isInternalRoute(pathStr, location.hostname),
        },
      }).then(function (res) {
        if (res && res.ok) {
          status.textContent = 'Sent to Vision triage.';
          form.message.value = '';
          setTimeout(function () { status.textContent = ''; close(); }, 1100);
        } else {
          status.textContent = 'Could not send right now.';
        }
      }).catch(function () {
        status.textContent = 'Could not send right now.';
      });
    });

    document.body.appendChild(btn);
    document.body.appendChild(backdrop);
  }

  function onRouteChange() {
    trackPageView();
    syncFeedbackVisibility();
  }

  trackPageView();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncFeedbackVisibility);
  } else {
    syncFeedbackVisibility();
  }
  window.addEventListener('popstate', onRouteChange);
  window.addEventListener('hashchange', onRouteChange);
  var origPush = history.pushState;
  if (typeof origPush === 'function') {
    history.pushState = function () {
      var ret = origPush.apply(this, arguments);
      setTimeout(onRouteChange, 0);
      return ret;
    };
  }
  var origReplace = history.replaceState;
  if (typeof origReplace === 'function') {
    history.replaceState = function () {
      var ret = origReplace.apply(this, arguments);
      setTimeout(onRouteChange, 0);
      return ret;
    };
  }
})();
