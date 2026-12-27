// Realtor invites the seller to the existing seller page; seller messages go to the realtor;
// seller table shows the note and bills; photos share with the seller the same way as the walkthrough.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WALK_SHARES, walkShareButtons, walkTable, saveWalkShare } from '../src/acquisitions/lib/walkShare.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (p) => readFileSync(join(root, p), 'utf8');

test('invite: realtor only, seller role only, owner told, no new page', () => {
  const mig = read('supabase/migrations/0021_realtor_invites_seller.sql');
  assert.match(mig, /if r is distinct from 'realtor' then raise exception/);
  assert.match(mig, /values \(p_deal, e, 'seller', n, 'active', me\)/);
  assert.doesNotMatch(mig, /insert into commercial_members[^;]*'(lender|reviewer|realtor|viewer|guest)'/);
  assert.match(mig, /commercial_record\(p_deal, 'invite',[^;]*'owner'\)/);
  assert.match(mig, /from public, anon/);
  const realtor = read('src/acquisitions/views/Realtor.jsx');
  assert.match(realtor, /<SellerOffer [^>]*canInvite/);
  const offer = read('src/acquisitions/components/SellerOffer.jsx');
  assert.match(offer, /commercial_realtor_invite_seller/);
  assert.match(offer, /publicSiteUrl/);
  assert.doesNotMatch(read('src/acquisitions/views/Seller.jsx'), /InviteSeller|canInvite|invite_seller/);
  assert.match(read('src/acquisitions/views/Owner.jsx'), /Invited by \{r\.invited_by_email\}/);
});

test('seller messages go to the realtor', () => {
  const msg = read('src/acquisitions/components/Messages.jsx');
  assert.match(msg, /commercial_seller_messages_to/);
  assert.match(msg, /'Message the realtor'/);
  assert.match(msg, /sellerTo === 'buyer' \? `\$\{buyerName\(\)\} and the realtor` : 'The realtor'/);
  const loan = read('src/acquisitions/components/LoanPosition.jsx');
  // The seller now saves his own loan numbers directly; a notice still goes out through sendToOwner.
  assert.match(loan, /'Save loan'/);
  assert.match(loan, /sendToOwner\(deal, me, role, `I updated my loan details/);
  const seller = read('src/acquisitions/views/Seller.jsx');
  assert.match(seller, /sendTo=\{sellerTo\}/);
  assert.match(seller, /sellerTo=\{sellerTo\}/);
  const mig = read('supabase/migrations/0023_seller_messages_to_realtor.sql');
  assert.match(mig, /'seller_messages_to:' \|\| slug, 'realtor'/);
  assert.match(mig, /if new\.author_role <> 'owner' and not skip_owner then/);
});

test('seller table: Paid to you, Buyer pays bills, "Covered?"', () => {
  const card = read('src/acquisitions/components/LeadOfferCard.jsx');
  assert.match(card, /v\.paidToSeller|'Paid to you'/);
  assert.match(card, /Buyer pays bills/);
  assert.match(card, /coveredWord = \(c\) => \(c === 'yes' \? 'Yes'/);
  const mig = read('supabase/migrations/0022_seller_table_costs.sql');
  assert.match(mig, /'note', t->'note', 'bills', t->'bills', 'billsLines', t->'billsLines'/);
  assert.doesNotMatch(mig, /buyerNet|interest|reserve/);
});

test('photos by unit share the same way as the walkthrough', async () => {
  assert.deepEqual(WALK_SHARES.map(([f]) => f), ['share_seller', 'share_public_viewer']);
  assert.equal(walkTable('video'), 'commercial_walkthrough_videos');
  assert.equal(walkTable('photo'), 'commercial_walkthrough_photos');
  const calls = [];
  const btns = walkShareButtons({ id: 'a', share_seller: true }, (row, field) => calls.push([row.id, field]));
  assert.deepEqual(btns.map((b) => [b.key, b.pressed]), [['seller', true], ['public_viewer', false]]);
  btns[0].onClick();
  assert.deepEqual(calls, [['a', 'share_seller']]);
  const seen = [];
  const fake = { from: (t) => ({ update: (v) => ({ eq: (k1, v1) => ({ eq: async (k2, v2) => { seen.push([t, v, v1, v2]); return { error: null }; } }) }) }) };
  assert.equal(await saveWalkShare(fake, 'd', { id: 'p' }, 'share_seller', true), null);
  assert.deepEqual(seen, [['commercial_walkthrough_photos', { share_seller: true }, 'p', 'd']]);
  assert.ok(await saveWalkShare(fake, 'd', { id: 'p' }, 'owner_id', true));
  const gallery = read('src/acquisitions/components/UnitGallery.jsx');
  assert.match(gallery, /walkShareButtons\(p, toggleShare, shareBusy\)/);
  assert.match(gallery, /shareBoxes\(v, 'video'\)/);
  assert.match(gallery, /const canShare = role === 'owner' && !preview/);
  assert.match(read('src/acquisitions/views/Walkthrough.jsx'), /walkShareButtons\(row, toggleShare, busy\)/);
  const seller = read('src/acquisitions/views/Seller.jsx');
  assert.match(seller, /useDealGallery\(deal, 'seller', preview, \{ includeWalkthrough: true, includeVideos: true, externalRows: rows \}\)/);
  assert.match(seller, /<Cover items=\{gallery\.items\} compact flatGrid/);
});

test('no qualifiers on any figure: no estimate, about, or what you owe, assumed', () => {
  const files = ['src/acquisitions/lib/dealplan.js', 'src/acquisitions/lib/dealmath.js', 'src/acquisitions/lib/plain.js', 'src/acquisitions/lib/leaseUp.js', 'src/acquisitions/components/LoanPosition.jsx', 'src/acquisitions/components/LeadOfferCard.jsx', 'src/acquisitions/components/UnitsRentedGuide.jsx', 'src/acquisitions/views/Offers.jsx', 'src/acquisitions/views/Lender.jsx', 'src/acquisitions/views/Reviewer.jsx', 'src/acquisitions/views/Dashboard.jsx', 'src/acquisitions/views/Comps.jsx', 'src/acquisitions/views/Seller.jsx'];
  for (const f of files) {
    const code = read(f).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.doesNotMatch(code, /\(estimate\)|estimates\)|Estimated value|estimated value|or what (you|he) owe|Rent assumed|Refinance assumed|`about \$\{|, about \$\{|About \$\{/, f);
  }
});
