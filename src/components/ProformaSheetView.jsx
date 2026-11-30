import { Card, CardTitle } from './Shell.jsx';

const SHEET_BASE = 'https://docs.google.com/spreadsheets/d/1AGDbIhEwjoQREIPnnLJddh2MT0WwFikf-ZWwDi7DRiM';

export default function ProformaSheetView() {
  return (
    <div className="min-w-0 space-y-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1 basis-64">
            <CardTitle>Proforma sheet</CardTitle>
            <p className="mt-2 text-sm text-ink-soft">Plan 1A, Plan 1B &amp; Rent Comps — view-only. Open in Google Sheets to make your own copy.</p>
          </div>
          <a href={`${SHEET_BASE}/edit?usp=sharing`} target="_blank" rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-ink px-4 py-2 text-sm font-medium text-white transition hover:bg-ink-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink">
            Open in Google Sheets
          </a>
        </div>
      </Card>
      <iframe src={`${SHEET_BASE}/preview`} loading="lazy" title="23-27 Charlotte St Proforma Google Sheet"
        className="min-h-[72vh] w-full rounded-xl border border-line bg-white" />
    </div>
  );
}
