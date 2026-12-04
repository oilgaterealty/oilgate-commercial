// Apps Script bound to the "23-27 Charlotte St — Proforma" Google Sheet.
// Every minute it pulls the live proforma from the deal app (proforma-feed edge function)
// and rewrites each tab, so the sheet always matches the owner's numbers in the app.
// No password is stored here: the feed checks the Google account running this script.
// Setup (once): Extensions → Apps Script, paste this file and appsscript.json, run installTrigger, Allow.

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
}

function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncProforma') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncProforma').timeBased().everyMinutes(1).create();
  syncProforma();
}
