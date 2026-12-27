#!/usr/bin/env node
// Syncs live Charlotte Master-Page underwriting from Supabase into Proforma Sheet payload / optional Apps Script webhook.
import pg from 'pg';
import { buildProformaSheetData } from '../src/acquisitions/lib/proformaSheet.js';

const SHEET_ID = '1AGDbIhEwjoQREIPnnLJddh2MT0WwFikf-ZWwDi7DRiM';

async function main() {
  const dbUrl = process.env.SUPABASE_DB_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    console.log('No SUPABASE_DB_URL set; skipping remote sheet webhook push.');
    return;
  }
  const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const { rows: deals } = await client.query("select id, slug, title from public.commercial_deals where slug = 'charlotte' limit 1");
    if (!deals.length) return;
    const deal = deals[0];
    const { rows: models } = await client.query('select base from public.commercial_models where deal_id = $1 limit 1', [deal.id]);
    const { rows: comps } = await client.query('select * from public.commercial_comps where deal_id = $1 order by created_at asc', [deal.id]);
    const { rows: offers } = await client.query('select * from public.commercial_offers where deal_id = $1 order by sort asc', [deal.id]);
    const { rows: settings } = await client.query("select value from public.commercial_settings where key = 'deal_plan:charlotte' limit 1");
    const base = models[0]?.base || {};
    const plan = settings[0]?.value ? JSON.parse(settings[0].value) : null;
    const wrapOffer = offers.find((o) => o.structure === 'wrap') || offers[0] || null;
    const bridgeOffer = offers.find((o) => o.structure !== 'wrap') || null;
    const guide = wrapOffer?.seller_summary?.guide || bridgeOffer?.seller_summary?.guide || null;
    const data = buildProformaSheetData({ base, plan, offer: wrapOffer, bridgeOffer, guide, comps, role: 'owner' });
    const payload = {
      sheetId: SHEET_ID,
      tabs: ['Mobile Summary', 'Plan 1A \u2014 Bridge Loan', 'Plan 1B \u2014 Seller Financing', 'Rent Comp Analysis', 'Deal Inputs'],
      trackingSince: base.trackingSince || '2026-04-01',
      syncedAt: new Date().toISOString(),
      purchasePrice: data.snapshot.ledger1A.purchaseOriginal,
      repairsExContingency: data.snapshot.ledger1A.plannedRepairs,
      contingency: data.snapshot.ledger1A.contingencyTotal,
      repairsTotal: data.snapshot.ledger1A.plannedRepairs + data.snapshot.ledger1A.contingencyTotal,
      noiAnnual: data.snapshot.noiAnnual,
      arv: data.snapshot.arv,
      refiLoan: data.snapshot.refiLoan,
      realtorFee: data.snapshot.realtorFee,
      plan1A: data.snapshot.plan1A.metrics,
      plan1AContingency: data.withContingency.plan1A.metrics,
      plan1B: data.snapshot.plan1B.metrics,
      plan1BContingency: data.withContingency.plan1B.metrics,
      dealInputs: data.dealInputs,
    };
    console.log('Computed Master-Page Proforma sync payload:', JSON.stringify({
      purchasePrice: payload.purchasePrice,
      repairsTotal: payload.repairsTotal,
      noiAnnual: Math.round(payload.noiAnnual),
      arv: Math.round(payload.arv),
      plan1ARefiCash: Math.round(payload.plan1A.refiCash),
      plan1BRefiCash: Math.round(payload.plan1B.refiCash),
      dealInputsCount: payload.dealInputs.length,
    }));
    if (process.env.PROFORMA_SHEET_WEBHOOK_URL) {
      const res = await fetch(process.env.PROFORMA_SHEET_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('Webhook HTTP ' + res.status);
      console.log('Synced Google Sheet via webhook:', SHEET_ID);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => { console.error(err); process.exit(1); });