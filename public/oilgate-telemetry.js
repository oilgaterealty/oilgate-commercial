/* Oilgate Universal Telemetry Beacon + Vision Support/Feedback Trigger ($0 Hub Supabase)
 * Obeys Oilgate Universal UI Law v4/v5: zero bulky pills, subtle contrast, dark/light aware.
 * Optional GA4 & Cloudflare Web Analytics hooks stay silent no-op unless real verified IDs are provided.
 */
(function () {
  if (typeof window === 'undefined' || window.__OILGATE_TELEMETRY_LOADED__) return;
  window.__OILGATE_TELEMETRY_LOADED__ = true;

  var scriptEl = document.currentScript || document.querySelector('script[src*="oilgate-telemetry.js"]');
  var FLEET = (scriptEl && scriptEl.getAttribute('data-fleet')) || 'ai';
  var SURFACE = (scriptEl && scriptEl.getAttribute('data-surface')) || 'public';
  var GA4_ID = (scriptEl && scriptEl.getAttribute('data-ga4')) || window.__OILGATE_GA4_ID__ || '';
  var CF_TOKEN = (scriptEl && scriptEl.getAttribute('data-cf-beacon')) || window.__OILGATE_CF_BEACON_TOKEN__ || '';

  var HUB_URL = 'https://qapbcjvcslablonfpuyd.supabase.co';
  var HUB_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFhcGJjanZjc2xhYmxvbmZwdXlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxNTAyNDIsImV4cCI6MjExMTcyNjI0Mn0.JStGdcXfiqTfa0hmxblTsRut-oS5k_9g8gCl8SxKAYc';
  var INTERNAL_RE = /(\/oilgate-admin|\/admin|\/ops|\/str\b|\/internal|\/command-center|\/switches|\/botmaker|\/security)/i;

  function isInternalRoute(p) {
    if (INTERNAL_RE.test(p || '')) return true; return /^(admin|ops|internal)$/i.test(SURFACE);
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
    } catch (_) {
      return 'anon';
    }
  }

  function postHub(table, payload) {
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
    } catch (_) {
      return Promise.resolve();
    }
  }

  function track(eventType, metadata) {
    var pathStr = (location.pathname || '/') + (location.hash || '');
    return postHub('telemetry_events', {
      fleet_slug: FLEET,
      app_surface: SURFACE,
      event_type: String(eventType || 'page_view').slice(0, 64),
      path: pathStr.slice(0, 500),
      referrer: (document.referrer || '').slice(0, 500),
      session_hash: getSessionHash(),
      is_internal: isInternalRoute(pathStr),
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
    });
  }

  window.oilgateTrack = track;

  var VALID_GA4 = /^G-[A-Z0-9]{6,14}$/.test(GA4_ID);
  var ga4Loaded = false;
  function syncGa4Gate() {
    if (!VALID_GA4) return false;
    var internal = isInternalRoute(location.pathname || '/');
    window['ga-disable-' + GA4_ID] = internal;
    if (!internal && !ga4Loaded) {
      ga4Loaded = true;
      var gs = document.createElement('script');
      gs.async = true;
      gs.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA4_ID);
      document.head.appendChild(gs);
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', GA4_ID, { anonymize_ip: true, send_page_view: false });
    }
    return !internal;
  }

  var lastPath = '';
  function trackPageView() {
    var cur = (location.pathname || '/') + (location.hash || '');
    var allowGa4 = syncGa4Gate();
    if (cur === lastPath) return;
    lastPath = cur;
    track('page_view', { title: (document.title || '').slice(0, 140) });
    if (allowGa4 && typeof window.gtag === 'function') {
      window.gtag('event', 'page_view', {
        page_path: (location.pathname || '/') + (location.search || ''),
        page_location: location.href,
        page_title: (document.title || '').slice(0, 140),
      });
    }
  }
  trackPageView();
  window.addEventListener('popstate', trackPageView);
  window.addEventListener('hashchange', trackPageView);
  var origPush = history.pushState;
  if (typeof origPush === 'function') {
    history.pushState = function () {
      var ret = origPush.apply(this, arguments);
      setTimeout(trackPageView, 0);
      return ret;
    };
  }
  var origReplace = history.replaceState;
  if (typeof origReplace === 'function') {
    history.replaceState = function () {
      var ret = origReplace.apply(this, arguments);
      setTimeout(trackPageView, 0);
      return ret;
    };
  }

  // Optional Cloudflare Web Analytics hook (silently no-op until real 32-hex token is set)
  if (/^[a-f0-9]{32}$/i.test(CF_TOKEN)) {
    var cfs = document.createElement('script');
    cfs.defer = true;
    cfs.src = 'https://static.cloudflareinsights.com/beacon.min.js';
    cfs.setAttribute('data-cf-beacon', JSON.stringify({ token: CF_TOKEN }));
    document.head.appendChild(cfs);
  }

  // Tiny, inconspicuous Vision-owned Support/Feedback trigger (UI Law v4/v5: 28x28, zero bulky pills)
  function syncFeedbackVisibility() {
    var internal = isInternalRoute(location.pathname);
    var btn = document.getElementById('og-vision-fb-btn');
    var backdrop = document.getElementById('og-vision-fb-backdrop');
    if (internal) {
      if (btn) btn.remove();
      if (backdrop) backdrop.remove();
      return;
    }
    if (!btn && document.body) mountFeedbackWidget();
  }

  function mountFeedbackWidget() {
    if (!document.body || isInternalRoute(location.pathname) || document.getElementById('og-vision-fb-btn')) return;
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
      postHub('support_feedback', {
        fleet_slug: FLEET,
        app_surface: SURFACE,
        page_url: location.href.slice(0, 600),
        category: form.category.value || 'bug',
        message: msg.slice(0, 2000),
        contact_email: (form.contact_email.value || '').trim().slice(0, 160) || null,
        user_agent: (navigator.userAgent || '').slice(0, 300),
        status: 'new',
        owner_section: '28-security-vision',
        metadata: { source: 'oilgate-telemetry-widget', is_internal: isInternalRoute(location.pathname) },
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncFeedbackVisibility);
  } else {
    syncFeedbackVisibility();
  }
  window.addEventListener('popstate', syncFeedbackVisibility);
  window.addEventListener('hashchange', syncFeedbackVisibility);
  var _origPush = history.pushState;
  if (typeof _origPush === 'function') {
    history.pushState = function () {
      var res = _origPush.apply(this, arguments);
      setTimeout(syncFeedbackVisibility, 0);
      return res;
    };
  }
  var _origReplace = history.replaceState;
  if (typeof _origReplace === 'function') {
    history.replaceState = function () {
      var res = _origReplace.apply(this, arguments);
      setTimeout(syncFeedbackVisibility, 0);
      return res;
    };
  }
})();
