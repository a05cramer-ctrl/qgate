// The only door out of the server. Every handler fetches through this, so a URL outside the
// allowlist (1Click, the POA bridge, the two NEAR RPCs, Jupiter, Helius) is refused before any
// connection is made.

import { ALLOWED_HOSTS } from './constants.js';

const ALLOWED = new Set(ALLOWED_HOSTS);

export function hostAllowed(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ALLOWED.has(u.hostname) && (u.port === '' || u.port === '443');
  } catch {
    return false;
  }
}

export function guard(fetchImpl) {
  return (url, init) => {
    if (!hostAllowed(String(url))) return Promise.reject(new Error('outbound host not allowed'));
    return fetchImpl(url, init);
  };
}

/** globalThis.fetch behind the allowlist (looked up on every call, so tests can swap it). */
export const safeFetch = guard((...a) => globalThis.fetch(...a));
