import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.js';
import { slugify } from '../lib/format.js';
import { Card, CardTitle, Button, Field, Empty } from '../components/Shell.jsx';
import { appendLensToHash, normalizeLenderLens, readStoredLenderLens } from '../lib/lenderLens.js';
import { SITE_KIND, requestAccessAllowed } from '../lib/site.js';
import { SITE_BRAND, filterDeals, formatDealLocation, sortDealsForPicker, statusLabel } from '../lib/dealsHome.js';
import { OgIdInstallButton } from '../components/og-id-install.tsx';

export default function Home({ session, urlLens = '' }) {
  const activeLens = normalizeLenderLens(urlLens) || readStoredLenderLens();
  const [deals, setDeals] = useState(null);
  const [owner, setOwner] = useState(false);
  const [query, setQuery] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ title: '', address: '', slug: '', folder: '' });
  const [msg, setMsg] = useState('');
  const [folderWarn, setFolderWarn] = useState(null);

  const load = async () => {
    const [{ data }, { data: o }] = await Promise.all([
      supabase.from('commercial_deals').select('id,slug,title,address,status,created_at').order('created_at', { ascending: true }),
      supabase.from('commercial_owners').select('email'),
    ]);
    setDeals(data || []);
    setOwner((o || []).length > 0);
  };
  useEffect(() => { load(); }, []);

  const create = async (e) => {
    e.preventDefault();
    const slug = slugify(form.slug || form.title);
    const folder = (form.folder.match(/[A-Za-z0-9_-]{20,}/) || [''])[0];
    setFolderWarn(null);
    setMsg('Creating…');
    const { data, error } = await supabase.from('commercial_deals').insert({ slug, title: form.title.trim(), address: form.address.trim() }).select('id,slug').single();
    if (error) return setMsg(error.code === '23505' ? 'That page name is taken. Pick another.' : 'Couldn’t create the deal.');
    if (folder) {
      const { error: folderErr } = await supabase.from('commercial_deal_private').insert({ deal_id: data.id, drive_folder_id: folder });
      if (folderErr) {
        setMsg('');
        setFolderWarn({
          slug: data.slug,
          message: 'Deal was created, but the Drive folder link did not save. You can add it in Property settings.',
        });
        load();
        return;
      }
    }
    setForm({ title: '', address: '', slug: '', folder: '' });
    setMsg('');
    window.location.hash = `#/d/${data.slug}`;
  };

  const sortedDeals = sortDealsForPicker(deals);
  const visibleDeals = filterDeals(sortedDeals, query);
  const showSearch = (deals || []).length > 3;
  const showRequestAccess = !owner && requestAccessAllowed(SITE_KIND);

  return (
    <div className="min-h-screen overflow-x-clip bg-[#f5f3ee] text-[#0f1b2d]">
      <main className="mx-auto max-w-6xl px-3 pb-10 pt-3 sm:px-5 sm:pt-5">
        <header className="mb-5 overflow-hidden rounded-2xl border border-[#223552] bg-[#0f1b2d] text-white shadow-[0_10px_30px_rgba(15,27,45,0.14)]">
          <div className="h-1 w-full bg-[#c49a52]" />
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5">
            <div className="flex min-w-0 items-center gap-3">
              <img src="./brand/oilgate-commercial-icon.png?v=7" alt="" aria-hidden="true" width="40" height="40" className="h-10 w-10 shrink-0" />
              <h1 className="min-w-0 font-display text-xl font-semibold tracking-tight text-white sm:text-3xl">
                {SITE_BRAND}
              </h1>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {owner && (
                <button
                  type="button"
                  aria-expanded={showCreate}
                  aria-controls="add-deal-panel"
                  onClick={() => setShowCreate((v) => !v)}
                  className="inline-flex min-h-[36px] items-center rounded-xl border border-[#c49a52]/60 bg-[#c49a52] px-3 py-1.5 text-xs font-semibold text-[#0f1b2d] transition hover:bg-[#d5ad68] lg:hidden"
                >
                  {showCreate ? 'Close' : '+ Add a deal'}
                </button>
              )}
              {session && (
                <div className="flex items-center gap-2 text-xs sm:gap-2.5 sm:text-sm">
                  <span className="hidden max-w-[200px] truncate text-white/75 md:inline">{session.user.email}</span>
                  <span
                    className="shrink-0"
                    style={{
                      '--ogi-border': 'rgba(255,255,255,0.2)',
                      '--ogi-bg': 'rgba(255,255,255,0.1)',
                      '--ogi-ink': '#ffffff',
                      '--ogi-hover': 'rgba(255,255,255,0.2)',
                      '--ogi-hover-ink': '#ffffff',
                      '--ogi-hover-border': 'rgba(255,255,255,0.35)',
                      '--ogi-radius': '12px',
                    }}
                  >
                    <OgIdInstallButton appName={SITE_BRAND} className="whitespace-nowrap" />
                  </span>
                  <button
                    type="button"
                    className="inline-flex min-h-[36px] shrink-0 items-center whitespace-nowrap rounded-xl border border-white/20 bg-white/10 px-3 text-xs font-medium text-white transition hover:bg-white/20"
                    onClick={() => supabase.auth.signOut()}
                  >
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className={owner ? 'grid gap-6 lg:grid-cols-[1fr_360px] lg:items-start' : 'space-y-4'}>
          <section aria-label="Deals" className="space-y-4">
            {showSearch && (
              <div>
                <Field
                  type="search"
                  aria-label="Find a deal"
                  placeholder="Find a deal"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="border-[#d8d0c0] bg-white"
                />
              </div>
            )}

            {deals === null && (
              <Card><Empty>Loading…</Empty></Card>
            )}

            {deals?.length === 0 && (
              <Card className="border-[#ddd6c7]">
                <Empty>{owner ? 'No deals yet.' : 'No deals assigned to this email.'}</Empty>
                {showRequestAccess && (
                  <a
                    className="mt-3 inline-flex min-h-[40px] items-center rounded-xl border border-[#0f1b2d] bg-[#0f1b2d] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#1e2f4b]"
                    href={appendLensToHash('#/request-access', activeLens)}
                  >
                    Request access
                  </a>
                )}
              </Card>
            )}

            {deals && deals.length > 0 && visibleDeals.length === 0 && (
              <Card className="flex flex-wrap items-center justify-between gap-3 border-[#ddd6c7]">
                <Empty>No matching deals.</Empty>
                <Button kind="secondary" type="button" onClick={() => setQuery('')}>Clear</Button>
              </Card>
            )}

            {visibleDeals.length > 0 && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {visibleDeals.map((d) => {
                  const active = String(d.status || '').toLowerCase() === 'active';
                  const location = formatDealLocation(d);
                  return (
                    <a
                      key={d.id}
                      href={appendLensToHash(`#/d/${d.slug}`, activeLens)}
                      className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-[#d9d1c0] bg-white shadow-[0_2px_10px_rgba(15,27,45,0.05)] transition hover:-translate-y-0.5 hover:border-[#0f1b2d] hover:shadow-[0_10px_24px_rgba(15,27,45,0.1)]"
                    >
                      <div>
                        <div className={`h-1 w-full ${active ? 'bg-[#c49a52]' : 'bg-[#cbd5e1]'}`} />
                        <div className="p-5">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${
                              active ? 'bg-[#f4ebd9] text-[#7c581c]' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {statusLabel(d.status)}
                          </span>
                          <h2 className="mt-2.5 font-display text-2xl font-semibold leading-snug text-[#0f1b2d] group-hover:underline">
                            {d.title}
                          </h2>
                          {location && (
                            <p className="mt-1 text-sm font-medium text-[#3b4a6b]">{location}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center justify-between border-t border-[#ece6d9] bg-[#faf8f4] px-5 py-3 text-sm font-semibold text-[#0f1b2d]">
                        <span>Open deal</span>
                        <span aria-hidden="true" className="transition-transform group-hover:translate-x-1">→</span>
                      </div>
                    </a>
                  );
                })}
              </div>
            )}
          </section>

          {owner && (
            <div id="add-deal-panel" className={showCreate ? 'block' : 'hidden lg:block'}>
              <Card className="border-[#d9d1c0]">
                <CardTitle>Add a deal</CardTitle>
                <form onSubmit={create} className="space-y-3">
                  <Field required placeholder="Deal name" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
                  <Field required placeholder="Full address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                  <Field placeholder={`URL slug (${slugify(form.title) || 'auto'})`} value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} />
                  <Field placeholder="Drive folder link" value={form.folder} onChange={(e) => setForm({ ...form, folder: e.target.value })} />
                  <Button type="submit" className="w-full bg-[#0f1b2d] hover:bg-[#1e2f4b]">Create deal page</Button>
                  {msg && <p role="status" className="text-sm text-ink">{msg}</p>}
                  {folderWarn && (
                    <div role="alert" className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                      <p>{folderWarn.message}</p>
                      <a
                        href={appendLensToHash(`#/d/${folderWarn.slug}`, activeLens)}
                        className="inline-flex font-semibold underline"
                      >
                        Open new deal
                      </a>
                    </div>
                  )}
                </form>
              </Card>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
