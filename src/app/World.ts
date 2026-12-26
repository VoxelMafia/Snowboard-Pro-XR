/**
 * Where the world's list of the line of the day answers (server/README.md). Empty: there is none, and the game shows none.
 * It is an address like any other, no secret.
 */
const SERVICE = '';

/** (A game running on one's own computer may be pointed at a service there: ?world=http://localhost:8787) */
export function worldAddress(params: URLSearchParams): string {
  const own = /^(localhost$|127\.|\[::1\])/.test(location.hostname), told = own ? params.get('world') : null;
  return crypto.subtle ? (told ?? SERVICE).replace(/\/$/, '') : ''; // (no sealing without https: no list)
}
