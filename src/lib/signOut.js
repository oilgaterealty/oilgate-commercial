// Set when someone presses Sign Out, so the sign-in page waits for a press instead of signing them
// straight back in, and OG-ID asks which account to use. Cleared once someone is signed in.
export const MANUAL_SIGNOUT_KEY = 'oilgate_commercial_manual_signout_prompt';

const storage = () => {
  try { return window.localStorage; } catch { return null; }
};
export const signedOutByHand = (store = storage()) => {
  try { return Boolean(store?.getItem(MANUAL_SIGNOUT_KEY)); } catch { return false; }
};
export const markSignedOut = (store = storage()) => {
  try { store?.setItem(MANUAL_SIGNOUT_KEY, String(Date.now())); } catch { /* storage is blocked */ }
};
export const clearSignedOut = (store = storage()) => {
  try { store?.removeItem(MANUAL_SIGNOUT_KEY); } catch { /* storage is blocked */ }
};

// Only the Sign Out buttons call auth.signOut(); a session that merely ran out never does.
export function withSignOutMark(client) {
  const original = client.auth.signOut.bind(client.auth);
  client.auth.signOut = (...args) => {
    markSignedOut();
    return original(...args);
  };
  return client;
}

// OG-ID's account question is open to this address only; other builds just wait at the button.
const ASKS_WHICH_ACCOUNT = ['https://2327charlotte.oilgateai.com'];
export const asksWhichAccount = (win = window) => ASKS_WHICH_ACCOUNT.includes(win.location.origin) && signedOutByHand();
