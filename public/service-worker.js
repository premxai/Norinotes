const VERSION = 'now-v1';
const SHELL = [
  '/',
  '/index.html',
  '/style.css',
  '/camera.js',
  '/app.js',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
];
const LIVE = /^\/(analyze|tts|score|log|health)(\/|$)/;
const NET_TIMEOUT = 2500;

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('now-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (LIVE.test(url.pathname)) return;
  event.respondWith(respond(request, url));
});

async function precache() {
  const cache = await caches.open(VERSION);
  await Promise.all(
    SHELL.map(async (path) => {
      try {
        const response = await fetch(path === '/' ? '/index.html' : path, { cache: 'reload' });
        if (response.ok) await cache.put(urlFor(path), response);
      } catch {}
    }),
  );
}

function urlFor(path) {
  return new URL(path, self.location.origin).href;
}

async function respond(request, url) {
  const navigation = request.mode === 'navigate';
  const key = navigation || url.pathname === '/index.html' ? urlFor('/index.html') : request.url;
  const cache = await caches.open(VERSION);
  const cached = await cache.match(key);

  try {
    const response = await fetchFresh(request);
    if (response && response.ok && response.type === 'basic' && (navigation || SHELL.includes(url.pathname))) {
      cache.put(key, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    if (cached) return cached;
    if (navigation) {
      const shell = await cache.match(urlFor('/index.html'));
      if (shell) return shell;
    }
    return new Response('offline', { status: 503, statusText: 'offline' });
  }
}

async function fetchFresh(request) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NET_TIMEOUT);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
