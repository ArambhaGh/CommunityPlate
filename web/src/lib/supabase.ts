import {fetchWithDeadline} from './network';
import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
let browserClient: import('@supabase/supabase-js').SupabaseClient | null = null;
let sessionMigration: Promise<void> | null = null;

export function browserSupabase() {
  if (!url || !key) throw new Error('Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.');
  if (typeof window === 'undefined') throw new Error('The browser Supabase client is only available in the browser.');
  if (!browserClient) {
    // This app authenticates browser API calls with Bearer tokens and does not
    // use Supabase cookies for server rendering. Use the standard browser
    // storage so Chrome reliably keeps the session across page reloads.
    browserClient = createClient(url, key, {
      db: { retry: false },
      global: { fetch: fetchWithDeadline },
      auth: {
        storage: window.localStorage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return browserClient;
}

export async function restoreBrowserSession() {
  if (!url || !key || typeof window === 'undefined') return;
  if (!sessionMigration) {
    sessionMigration = (async () => {
      const client = browserSupabase();
      const { data: current, error: currentError } = await client.auth.getSession();
      if (currentError) throw currentError;
      if (current.session) return;

      // Migrate a session created by the previous cookie-backed client once,
      // preserving existing signed-in users during this storage change.
      if (!document.cookie.split(';').some(c => /^sb-.*-auth-token(?:[.]\d+)?=/.test(c.trim()))) return;
      const { createBrowserClient } = await import('@supabase/ssr');
      const legacy = createBrowserClient(url, key, {
        isSingleton: false,
        global: { fetch: fetchWithDeadline },
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      });
      const { data: previous, error: previousError } = await legacy.auth.getSession();
      if (previousError) throw previousError;
      if (previous.session) {
        const { error } = await client.auth.setSession({
          access_token: previous.session.access_token,
          refresh_token: previous.session.refresh_token,
        });
        if (error) throw error;
      }
    })().catch(error => { sessionMigration = null; throw error; });
  }
  await sessionMigration;
}

export function requestSupabase(accessToken?: string) {
  if (!url || !key) throw new Error('Supabase is not configured. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY.');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    db: { retry: false },
    global: { fetch: fetchWithDeadline, headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {} },
  });
}
