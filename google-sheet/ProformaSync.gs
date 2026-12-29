// Apps Script bound to the "23-27 Charlotte St — Live Proforma" Google Sheet.
// Event-driven: nothing runs on a timer. When the owner changes a deal number in the app,
// a database trigger (migrations 0061 and 0068) posts JSON with a shared secret to this
// script's web app URL, and doPost pulls the live proforma from the deal app (proforma-feed)
// and rewrites each tab.
// Auth: doPost verifies payload.secret in constant time against Script Property SHEET_SYNC_SECRET
// before acquiring LockService or calling syncProforma().
// Setup (once): paste this file and appsscript.json, set Script Property SHEET_SYNC_SECRET in
// Project Settings > Script Properties, Deploy > New deployment > Web app
// (Execute as: Me, Who has access: Anyone), Allow, then save the web app URL and matching
// secret in commercial_access_private.sheet_sync_targets for the deal's slug.

var FEED_URL = 'https://ylvgptemlfdjcnjmhgta.supabase.co/functions/v1/proforma-feed?slug=charlotte';
var SHEET_SYNC_SECRET_PROPERTY = 'SHEET_SYNC_SECRET';

function timingSafeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  var len = Math.max(a.length, b.length);
  var diff = a.length ^ b.length;
  for (var i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function syncProforma() {
  var res = UrlFetchApp.fetch(FEED_URL, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + ScriptApp.getIdentityToken() },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('Feed HTTP ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  var feed = JSON.parse(res.getContentText());
  var book = SpreadsheetApp.getActiveSpreadsheet();
  (feed.order || Object.keys(feed.tabs)).forEach(function (name) {
    var grid = feed.tabs[name];
    if (!grid || !grid.length) return;
    var width = grid.reduce(function (w, r) { return Math.max(w, r.length); }, 1);
    var rows = grid.map(function (r) { var out = r.slice(); while (out.length < width) out.push(''); return out; });
    var sheet = book.getSheetByName(name) || book.insertSheet(name);
    sheet.clear();
    sheet.getRange(1, 1, rows.length, width).setValues(rows);
    styleTab(sheet, rows, width);
  });
  return feed.syncedAt;
}

// Same look on every tab: navy title and section bars, bold column headers, numbers right-aligned.
function styleTab(sheet, rows, width) {
  var NAVY = '#0f1b2d', GOLD = '#c49a52', HEAD = '#eee8da';
  sheet.getRange(1, 1, rows.length, width).setFontFamily('Arial').setFontSize(10).setVerticalAlignment('middle');
  if (width > 1) sheet.getRange(1, 2, rows.length, width - 1).setHorizontalAlignment('right');
  sheet.getRange(1, 1, 1, width).merge().setBackground(NAVY).setFontColor('#ffffff').setFontWeight('bold').setFontSize(13).setHorizontalAlignment('center');
  sheet.getRange(2, 1, 1, width).merge().setFontColor('#5b6577').setFontStyle('italic').setHorizontalAlignment('center').setWrap(true);
  var headers = { 'Line item': 1, 'Metric': 1, 'Section': 1 };
  for (var i = 2; i < rows.length; i++) {
    var r = rows[i], first = String(r[0] || ''), rest = r.slice(1).join('');
    if (headers[first]) {
      sheet.getRange(i + 1, 1, 1, width).setBackground(HEAD).setFontWeight('bold');
    } else if (first && !rest && i + 1 < rows.length && headers[String(rows[i + 1][0] || '')]) {
      sheet.getRange(i + 1, 1, 1, width).merge().setBackground(NAVY).setFontColor('#ffffff').setFontWeight('bold').setHorizontalAlignment('left');
      sheet.getRange(i + 1, 1, 1, width).setBorder(true, null, null, null, null, null, GOLD, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
    } else if (first && !rest && first.length > 60) {
      sheet.getRange(i + 1, 1, 1, width).merge().setWrap(true).setFontColor('#5b6577').setHorizontalAlignment('left');
    }
  }
  sheet.setColumnWidth(1, 330);
  for (var c = 2; c <= width; c++) sheet.setColumnWidth(c, 190);
  sheet.setFrozenRows(0);
}

// Called by the deal app's database right after a number changes.
function doPost(e) {
  var expectedSecret = PropertiesService.getScriptProperties().getProperty(SHEET_SYNC_SECRET_PROPERTY) || '';
  var rawBody = e && e.postData && typeof e.postData.contents === 'string' ? e.postData.contents : '';
  var payload = null;
  try {
    payload = rawBody ? JSON.parse(rawBody) : null;
  } catch (_err) {
    return ContentService.createTextOutput('unauthorized');
  }
  var providedSecret = payload && typeof payload === 'object' && !Array.isArray(payload) && typeof payload.secret === 'string'
    ? payload.secret
    : '';
  if (!timingSafeEqual_(providedSecret, expectedSecret)) {
    return ContentService.createTextOutput('unauthorized');
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return ContentService.createTextOutput('busy');
  try {
    return ContentService.createTextOutput('synced ' + syncProforma());
  } catch (err) {
    console.error(err);
    return ContentService.createTextOutput('error');
  } finally {
    lock.releaseLock();
  }
}

// Removes any old every-minute timer from the first version of this script.
function removeTimers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}
