// A tiny local "webshop" server for testing the scanner offline, without
// touching any real site. Each path simulates one situation the scanner must
// handle (different banner types, block pages, errors, redirects, timeouts).
//
//   node test/fixture-server.js        (listens on http://127.0.0.1:8787)
//
// Every scenario answers on /<name>/ (homepage) and /<name>/product.

import http from 'node:http';

const PORT = Number(process.env.FIXTURE_PORT ?? 8787);

// Body shared by all pages: enough text to count as a real page, one image
// without alt text (a WCAG 1.1.1 failure), and a section that is only added
// once the user scrolls down (lazy loading) containing a second such image.
const SHOP_BODY = `
<header><h1>Testwinkel</h1><nav><a href="#a">Aanbiedingen</a> <a href="#b">Klantenservice</a></nav></header>
<main>
  <p>Welkom bij de testwinkel. Hier vind je een ruim assortiment aan producten voor huis, tuin en keuken,
     met snelle levering en gratis retourneren binnen dertig dagen.</p>
  <img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="200" height="100">
  <div style="height:3000px">Productoverzicht</div>
  <div id="lazy"></div>
  <section><h2>Nieuwsbrief</h2><p>Wil je onze aanbiedingen ontvangen?</p>
    <button type="button">Nee, bedankt</button> <button type="button" class="tiny" style="width:10px;height:10px;padding:0">i</button></section>
</main>
<script>
  // Lazy loading: add content the first time the visitor scrolls far down.
  addEventListener('scroll', () => {
    const lazy = document.getElementById('lazy');
    if (scrollY > 1500 && !lazy.dataset.done) {
      lazy.dataset.done = '1';
      lazy.innerHTML = '<p>Meer producten</p><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="50" height="50">';
    }
  });
</script>`;

const BAR = 'position:fixed;bottom:0;left:0;right:0;background:#fff;border-top:2px solid #000;padding:1rem';
// The image without alt inside each banner is a violation that exists only
// while the banner is open.
const BANNER_IMG = '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="20" height="20">';
const HIDE = `onclick="this.closest('[data-banner]').remove()"`;

const page = (banner = '', body = SHOP_BODY, title = 'Testwinkel') =>
  `<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}${banner}</body></html>`;

const scenarios = {
  // Known CMP (OneTrust ids) with a reject button -> method "cmp", kind "reject"
  onetrust: () => page(`<div id="onetrust-banner-sdk" data-banner style="${BAR}">${BANNER_IMG} Wij gebruiken cookies.
     <button id="onetrust-accept-btn-handler" ${HIDE}>Alles accepteren</button>
     <button id="onetrust-reject-all-handler" ${HIDE}>Alles weigeren</button></div>`),

  // Unknown banner without reject option -> method "text", kind "accept".
  // The "Nee, bedankt" newsletter button on the page must NOT be chosen.
  'text-accept': () => page(`<div class="melding" data-banner style="${BAR}">${BANNER_IMG} Deze site gebruikt cookies voor statistieken.
     <button>Instellingen</button> <button ${HIDE}>Alles accepteren</button></div>`),

  // Banner inside an open shadow root, reject by text
  shadow: () => page(`<div id="host" data-banner></div><script>
     const root = document.getElementById('host').attachShadow({ mode: 'open' });
     root.innerHTML = '<div style="${BAR}">${BANNER_IMG.replace(/"/g, '\\"')} Wij plaatsen cookies. <button id="yes">Accepteren</button> <button id="no">Weigeren</button></div>';
     root.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => document.getElementById('host').remove()));
   </script>`),

  // Banner inside an iframe, "only necessary" by text
  iframe: () => page(`<iframe data-banner title="Cookiemelding" src="/iframe-banner" style="${BAR};height:120px;width:100%"></iframe>
     <script>addEventListener('message', (e) => { if (e.data === 'close') document.querySelector('iframe').remove(); });</script>`),

  // Rejecting stores a cookie and reloads the page; no banner after reload
  reload: (req) => page(/consent=no/.test(req.headers.cookie ?? '') ? '' :
    `<div class="cookie-bar" data-banner style="${BAR}">${BANNER_IMG} Cookies? <button onclick="document.cookie='consent=no;path=/';location.reload()">Weigeren</button></div>`),

  // Only closable through the per-site selector from the CSV
  // Only closable through the per-site selector from the CSV. The banner also
  // contains a link without text (fails 2.4.4 and 4.1.2: one rule, two criteria).
  custom: () => page(`<div class="cookiebar" data-banner style="${BAR}">${BANNER_IMG} Wij gebruiken cookies.
     <a href="/privacy" style="display:inline-block;width:8px;height:8px"></a>
     <span class="close-x" ${HIDE} style="cursor:pointer">✕</span></div>`),

  // Button is found but clicking does not close the banner -> banner_not_closed
  stuck: () => page(`<div class="cookie-notice" data-banner style="${BAR}">${BANNER_IMG} Wij gebruiken cookies. <button>Akkoord</button></div>`),

  // No banner at all -> banner_not_found (or declared in the CSV with "none")
  nobanner: () => page(),
  declared: () => page(),

  // Bot protection interstitial -> excluded
  challenge: () => ({ status: 403, body: page('', '<h1>Checking your browser…</h1>', 'Just a moment...') }),

  // HTTP error, blank page, cross-domain redirect, timeout -> excluded
  notfound: () => ({ status: 404, body: page('', `<h1>Pagina niet gevonden</h1><p>${'Deze pagina bestaat niet meer. '.repeat(6)}</p>`) }),
  empty: () => page('', ''),
  redirect: () => ({ status: 302, location: `http://localhost:${PORT}/onetrust/` }),
  slow: () => null, // never answers
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/iframe-banner') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(`<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><title>Cookies</title></head><body>
      ${BANNER_IMG} Wij gebruiken cookies. <button onclick="parent.postMessage('close','*')">Alleen noodzakelijke cookies</button>
      <button onclick="parent.postMessage('close','*')">Alle cookies accepteren</button></body></html>`);
    return;
  }
  const name = url.pathname.split('/')[1];
  const scenario = scenarios[name];
  if (!scenario) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('unknown fixture');
    return;
  }
  const result = scenario(req);
  if (result === null) return; // "slow": leave the connection hanging
  if (typeof result === 'string') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(result);
  } else if (result.location) {
    res.writeHead(result.status, { location: result.location });
    res.end();
  } else {
    res.writeHead(result.status, { 'content-type': 'text/html; charset=utf-8' });
    res.end(result.body);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Fixture shops on http://127.0.0.1:${PORT}/  (Ctrl+C to stop)`);
});
