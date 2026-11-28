// URL helpers: deciding whether a redirect stayed on "the same site".

// Public suffixes that consist of two labels. Without this list,
// "shop.co.uk" and "other.co.uk" would look like the same site. The list is
// deliberately short (Dutch webshops live on .nl/.com/.eu/.be/.de); extend it
// if your sample contains other two-label suffixes.
const TWO_LABEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'com.au', 'co.nz', 'co.jp', 'com.br',
  'com.tr', 'co.za', 'com.mx', 'com.pl', 'co.at', 'com.es',
]);

/**
 * Registrable domain ("site") of a hostname, e.g.
 *   www.bol.com -> bol.com,  shop.example.co.uk -> example.co.uk
 * IP addresses and single-label hosts (localhost) are returned unchanged.
 */
export function registrableDomain(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
  if (isIp || !host.includes('.')) return host;
  const labels = host.split('.');
  const lastTwo = labels.slice(-2).join('.');
  return TWO_LABEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo;
}

/** True if both URLs belong to the same registrable domain. */
export function sameSite(urlA, urlB) {
  try {
    return (
      registrableDomain(new URL(urlA).hostname) === registrableDomain(new URL(urlB).hostname)
    );
  } catch {
    return false;
  }
}

export function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
