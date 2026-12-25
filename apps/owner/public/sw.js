// Despawn service worker: caches the app shell so the app opens offline. It never touches
// /v1/ (sessions) or /s/ (the shop page), and it never stores documents or keys. A file shared from
// Android's share sheet is held in memory only until the app page collects it.
const CACHE = 'despawn-shell-v1';
const SHELL = ['/app/', '/app/manifest.webmanifest', '/app/favicon.svg'];

const SHARE_PATH = '/app/share-target';
let shared = null;

async function receiveShare(request) {
  try {
    const file = (await request.formData()).get('file');
    if (file instanceof File) {
      shared = file;
      setTimeout(() => {
        if (shared === file) shared = null;
      }, 60_000);
    }
  } catch {
    // not a file share; the app opens on its home screen
  }
  return Response.redirect('/app/?shared', 303);
}

self.addEventListener('message', (event) => {
  if (event.data !== 'take-shared-file') return;
  event.ports[0]?.postMessage(shared);
  shared = null;
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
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

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname === SHARE_PATH) {
    event.respondWith(receiveShare(req));
    return;
  }
  if (
    req.method !== 'GET' ||
    url.origin !== self.location.origin ||
    !url.pathname.startsWith('/app/')
  )
    return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('/app/')));
    return;
  }
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && url.pathname.startsWith('/app/assets/')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
