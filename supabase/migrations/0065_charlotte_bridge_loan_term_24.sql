-- 0065 (owner, Dec 9 2026, from Chris Long's Facebook advice and Jev):
-- ask for a 24-month bridge loan term but keep the refinance planned at month 18.
-- bridgeLoanTermMonths is loan maturity only; interest and the plan still run to holdMonths (18).
begin;
update public.commercial_models m
   set base = coalesce(m.base, '{}'::jsonb) || jsonb_build_object(
         'bridgeLoanTermMonths', 24,
         'bridgeLoanTermSource', '24-month bridge term with no prepayment penalty, refinance aimed at month 18 (owner, Dec 9 2026).'),
       updated_at = now()
  from public.commercial_deals d
 where d.id = m.deal_id and d.slug = 'charlotte';
commit;
