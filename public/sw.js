/**
 * Service Worker für den Offline-Betrieb.
 *
 * Strategie:
 *   - App-Dateien (eigene Herkunft): stale-while-revalidate. Die App startet
 *     sofort aus dem Cache und aktualisiert sich im Hintergrund.
 *   - Navigationen: bei fehlendem Netz die gecachte index.html ausliefern,
 *     damit die installierte App auch offline startet.
 *   - Sprachmodelle vom CDN (jsdelivr/unpkg): cache-first, damit die
 *     Texterkennung ab dem zweiten Scan ohne Internet funktioniert.
 *   - Die Claude API wird bewusst NIE gecacht.
 */
const CACHE = 'vocascan-v1';
// Die eigene Registrierungs-Scope-URL als Basis nehmen statt fester
// Root-Pfade – dadurch funktioniert der Service Worker unverändert sowohl
// im Domain-Root (Netlify) als auch in einem Unterordner (GitHub Pages,
// z. B. https://username.github.io/vocascan/).
const SCOPE = self.registration.scope; // endet immer auf "/"
const APP_SHELL = [
  SCOPE,
  `${SCOPE}index.html`,
  `${SCOPE}manifest.webmanifest`,
  `${SCOPE}icons/icon-192.png`,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function isModelCdn(url) {
  return (
    url.hostname.endsWith('jsdelivr.net') ||
    url.hostname.endsWith('unpkg.com') ||
    url.pathname.includes('traineddata')
  );
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // API-Aufrufe niemals cachen.
  if (url.hostname.endsWith('anthropic.com')) return;

  // Seitenaufrufe: Netz zuerst, sonst die gecachte Startseite.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match(`${SCOPE}index.html`).then((r) => r ?? Response.error()),
      ),
    );
    return;
  }

  // Sprachmodelle und WASM vom CDN: cache-first (sie ändern sich nicht).
  if (url.origin !== self.location.origin) {
    if (!isModelCdn(url)) return;
    event.respondWith(
      caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
        return response;
      }),
    );
    return;
  }

  // Eigene Dateien: sofort aus dem Cache, im Hintergrund aktualisieren.
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(request);
      const network = fetch(request)
        .then((response) => {
          if (response.ok) cache.put(request, response.clone());
          return response;
        })
        .catch(() => hit ?? Response.error());
      return hit ?? network;
    }),
  );
});
