// Role-specific voice/perspective ("tense") helpers so every role reads from its own point of view:
// - owner: buyer first-person ("you/your" for buyer; "seller" for seller)
// - seller: seller first-person ("you/your" for seller; never buyer numbers)
// - realtor / reviewer / lender / viewer: third-person ("Buyer's ...", "Paid to the seller")
export function voiceForRole(role = 'owner') {
  const isOwner = role === 'owner';
  const isSeller = role === 'seller';

  return {
    role,
    isOwner,
    isSeller,
    // Buyer-perspective labels
    moneyIn: isOwner ? 'Your money in' : 'Buyer’s cash in',
    cashIn: isOwner ? 'Your cash in' : 'Buyer’s cash in',
    youNet: isOwner ? 'You net' : 'Buyer nets',
    youNetContUsed: isOwner ? 'You net, contingency used' : 'Buyer nets, contingency used',
    leftForBuyer: isOwner ? 'Left for you' : 'Left for buyer',
    youBreakEvenAt: isOwner ? 'You break even at' : 'Buyer breaks even at',
    takeHome: (amt) => (isOwner ? `You take home ${amt}` : `Buyer takes home ${amt}`),
    bring: (amt) => (isOwner ? `You bring ${amt}` : `Buyer brings ${amt}`),
    maxSellerAtRefi: isOwner ? 'Most the seller can get at refi with $0 from you' : 'Most the seller can get at refi with $0 from buyer',
    keepBeforeBuyout: isOwner ? 'You keep before the buyout (after step-ups)' : 'Buyer keeps before the buyout (after step-ups)',
    keepAfterRefi: isOwner ? 'You keep after refinance' : 'Buyer keeps after refinance',
    keepAfterBuyRefi: isOwner ? 'You keep after we buy and refinance' : 'Buyer keeps after buying and refinancing',
    fillTarget: isOwner ? 'Units filled before you share in the rent' : 'Units filled before buyer shares in the rent',
    buyerSplitPct: isOwner ? 'Your share of what’s left after that' : 'Buyer’s share of what’s left after that',
    whatIfKeepHeading: isOwner ? 'What you would keep each month, whole building:' : 'What buyer would keep each month, whole building:',
    // Seller-perspective labels
    paidToSeller: isSeller ? 'Paid to you' : 'Paid to the seller',
    sellerProtections: isSeller ? 'Your protections' : 'Seller’s protections',
    sellerMonthlyPay: isSeller ? 'Your monthly payment' : 'Seller’s monthly payment',
    sellerCostsCovered: (structure) => (
      isSeller
        ? (structure === 'wrap' ? 'Covered?' : 'Your costs covered')
        : (structure === 'wrap' ? 'Covered?' : 'Seller’s costs covered')
    ),
    addedToSellerPayoff: isSeller ? 'added to your payoff' : 'added to the seller’s payoff',
    keepingSellerUpdated: isSeller ? 'Keeping you updated' : 'Keeping the seller updated',
    sellerCurrentLoan: isOwner ? 'Seller’s loan' : isSeller ? 'Your current loan' : 'Seller’s current loan',
    whatSellerContributes: isSeller ? 'What you contribute and receive' : 'What the seller contributes and receives',
    sellerLoanQuestionAria: isSeller ? 'Your question about the offer' : 'Question about the offer',
  };
}

// Rewrites stored seller second-person strings into third-person when viewed by non-sellers (e.g. realtor).
export function translateSellerCopy(text, role = 'seller') {
  const str = String(text ?? '');
  if (!str || role === 'seller') return str;
  return str
    .replace(/\bYour monthly payments\b/gi, (m) => (m[0] === 'Y' ? 'Seller’s monthly payments' : 'the seller’s monthly payments'))
    .replace(/\bYour monthly payment\b/gi, (m) => (m[0] === 'Y' ? 'Seller’s monthly payment' : 'the seller’s monthly payment'))
    .replace(/\bPaid to you\b/gi, (m) => (m[0] === 'P' ? 'Paid to the seller' : 'paid to the seller'))
    .replace(/\bYour protections\b/gi, 'Seller’s protections')
    .replace(/\bKeeping you updated\b/gi, 'Keeping the seller updated')
    .replace(/\bAt closing you deed the building to the buyer\./g, 'At closing the seller deeds the building to the buyer.')
    .replace(/\bYour purchase note\b/gi, (m) => (m[0] === 'Y' ? 'The purchase note' : 'the purchase note'))
    .replace(/\bYou are paid back in full\b/gi, (m) => (m[0] === 'Y' ? 'The seller is paid back in full' : 'the seller is paid back in full'))
    .replace(/\byou receive\b/gi, 'the seller receives')
    .replace(/\bYou fund\b/gi, (m) => (m[0] === 'Y' ? 'The seller funds' : 'the seller funds'))
    .replace(/\bYou put in nothing\b/gi, 'The seller puts in nothing')
    .replace(/\bRent pays the building bills first, then you\./g, 'Rent pays the building bills first, then the seller.')
    .replace(/\bto what you are paid back\b/gi, 'to what the seller is paid back')
    .replace(/\badded to your payoff\b/gi, (m) => (m[0] === 'A' ? 'Added to the seller’s payoff' : 'added to the seller’s payoff'))
    .replace(/\byour final payoff — you never pay out of pocket\b/gi, 'the seller’s final payoff — the seller never pays out of pocket')
    .replace(/\bYour payments\b/gi, (m) => (m[0] === 'Y' ? 'Seller payments' : 'seller payments'))
    .replace(/\byour note\b/gi, 'the seller’s note')
    .replace(/\byour payment\b/gi, 'the seller’s payment')
    .replace(/\byour purchase\b/gi, 'the seller’s purchase');
}

// Rewrites stored buyer first-person guide strings into third-person when viewed by non-owners.
export function translateBuyerCopy(text, role = 'owner') {
  const str = String(text ?? '');
  if (!str || role === 'owner') return str;
  return str
    .replace(/\bYou net:/g, 'Buyer nets:')
    .replace(/\bYou pay\b/g, 'Buyer pays')
    .replace(/\bLeft for you\b/g, 'Left for buyer')
    .replace(/\bwith \$0 from you\b/g, 'with $0 from buyer')
    .replace(/\bYou take home\b/g, 'Buyer takes home')
    .replace(/\bYou bring\b/g, 'Buyer brings');
}
