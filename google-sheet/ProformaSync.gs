// Apps Script bound to the "23-27 Charlotte St — Live Proforma" Google Sheet.
// Event-driven: nothing runs on a timer. When the owner changes a deal number in the app,
// a database trigger (migration 0061) posts to this script's web app URL, and doPost pulls
// the live proforma from the deal app (proforma-feed) and rewrites each tab.
// No password is stored here: the feed checks the Google account running this script.
// A stray post can only cause a harmless refresh from the app's own numbers.
// Setup (once): paste this file and appsscript.json, Deploy > New deployment > Web app
// (Execute as: Me, Who has access: Anyone), Allow, then save the web app URL in
// commercial_access_private.sheet_sync_targets for the deal's slug.

var FEED_URL = 'https://ylvgptemlfdjcnjmhgta.supabase.co/functions/v1/proforma-feed?slug=charlotte';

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
    sheet.clearContents();
    sheet.getRange(1, 1, rows.length, width).setValues(rows);
  });
  return feed.syncedAt;
}

// Called by the deal app's database right after a number changes.
function doPost() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return ContentService.createTextOutput('busy');
  try {
    return ContentService.createTextOutput('synced ' + syncProforma());
  } catch (e) {
    console.error(e);
    return ContentService.createTextOutput('error');
  } finally {
    lock.releaseLock();
  }
}

// Removes any old every-minute timer from the first version of this script.
function removeTimers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
}
