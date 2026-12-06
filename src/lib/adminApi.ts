import { supabase } from '@/lib/supabase';

/**
 * fetch() for the /api/admin/* endpoints.
 * Adds the logged-in user's access token so the server can verify the caller is an admin.
 *
 * B-F39: every /api/admin/* endpoint returns JSON, so a non-OK status or a
 * non-JSON response is a real failure — throw a clear, human-readable error
 * here instead of letting callers hit a cryptic `res.json()` parse failure.
 * Callers only ever receive an OK JSON response (or a thrown Error), so the
 * `if (!res.ok)` checks in callers are now just a safety net. A network
 * failure still throws fetch's own error, unchanged.
 */
export async function adminFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;

  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(input, { ...init, headers });

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');

  if (!res.ok) {
    // Surface the server's own error message when it sent JSON.
    let detail = '';
    if (isJson) {
      try {
        const body = await res.clone().json();
        if (body && typeof body.error === 'string' && body.error.trim()) detail = body.error.trim();
      } catch {
        // fall through to the generic message below
      }
    }
    throw new Error(
      detail ||
        `Admin request failed (HTTP ${res.status}${res.statusText ? ` — ${res.statusText}` : ''}). The admin service did not return a usable response — please try again.`,
    );
  }

  if (!isJson) {
    throw new Error(
      `Admin request returned an unexpected response (HTTP ${res.status}) — expected JSON but got ${contentType || 'an unknown format'}. The admin service may be unavailable — please try again.`,
    );
  }

  return res;
}
