// Apps Script bound to the "23-27 Charlotte St — Proforma" Google Sheet.
// Every minute it pulls the live proforma from the deal app (proforma-feed edge function)
// and rewrites each tab, so the sheet always matches the owner's numbers in the app.
// Setup (once, as the sheet's owner): Extensions → Apps Script, paste this file,
// Project Settings → Script properties: FEED_URL and FEED_KEY, then run installTrigger().

function syncProforma() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('FEED_URL');
  const key = props.getProperty('FEED_KEY');
  if (!url || !key) throw new Error('Set FEED_URL and FEED_KEY in Script properties.');
  const res = UrlFetchApp.fetch(url, { method: 'get', headers: { 'x-feed-key': key }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error('Feed HTTP ' + res.getResponseCode());
  const feed = JSON.parse(res.getContentText());
  const book = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(props.getProperty('SHEET_ID'));
  (feed.order || Object.keys(feed.tabs)).forEach(function (name) {
    const grid = feed.tabs[name];
    if (!grid || !grid.length) return;
    const width = grid.reduce(function (w, r) { return Math.max(w, r.length); }, 1);
    const rows = grid.map(function (r) { const out = r.slice(); while (out.length < width) out.push(''); return out; });
    const sheet = book.getSheetByName(name) || book.insertSheet(name);
    sheet.clearContents();
    sheet.getRange(1, 1, rows.length, width).setValues(rows);
  });
  props.setProperty('LAST_SYNC', feed.syncedAt || new Date().toISOString());
}

function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'syncProforma') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('syncProforma').timeBased().everyMinutes(1).create();
  syncProforma();
}
