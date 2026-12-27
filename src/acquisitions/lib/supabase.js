// Acquisitions Supabase client adapter.
// Hosts (standalone oilgate-commercial or Oilgate Realty) inject their shared Supabase client
// via setSupabaseClient(client) or <AcquisitionsProvider supabaseClient={client}>.
export const BUCKET = 'commercial-files';

let activeClient = null;

export function setSupabaseClient(client) {
  activeClient = client || null;
}

export function getSupabaseClient() {
  return activeClient;
}

export const supabase = new Proxy(
  {},
  {
    get(_target, prop) {
      if (!activeClient) return undefined;
      const val = activeClient[prop];
      return typeof val === 'function' ? val.bind(activeClient) : val;
    },
    has(_target, prop) {
      return Boolean(activeClient && prop in activeClient);
    },
  },
);
