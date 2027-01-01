import { createElement, useEffect } from 'react';
import { OgIdHelpButton } from './og-id-help.tsx';

const SCRIPT = 'https://oilgateai.com/brand/footer.js';

/**
 * Oilgate family footer row: Crew x Commercial x Realty (owner rule, 2026-12-10).
 * The logos and the row come from oilgateai.com/brand, so a logo swap there updates
 * this site too without changing this placement's size.
 */
export default function OilgateFamilyFooter() {
  useEffect(() => {
    if (document.querySelector(`script[src="${SCRIPT}"]`)) return;
    const script = document.createElement('script');
    script.type = 'module';
    script.src = SCRIPT;
    document.head.append(script);
  }, []);
  return (
    <footer className="px-4 pb-8 pt-10">
      {createElement('oilgate-brand-footer', {
        brands: 'crew commercial realty',
        style: { '--og-brand-footer-logo-height': '32px' },
      })}
      <OgIdHelpButton testId="footer-get-help" className="mx-auto mt-4 block min-h-[44px] px-3 text-xs text-ink-soft underline-offset-4 hover:underline" />
    </footer>
  );
}
