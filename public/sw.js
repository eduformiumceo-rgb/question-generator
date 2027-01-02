/* ─────────────────────────────────────────────
   Eduformium Assessment Studio Service Worker  v1.1
   - App shell works fully offline
   - API / auth / Supabase always go to network
   - Dynamic assets cached on first visit
───────────────────────────────────────────── */

const CACHE_VERSION = "eduformium-questions-v2"; // bumped with the rename: activate() deletes the old cache so installed apps pick up the new name
const OFFLINE_PAGE  = "/index.html";

// Hashed script/style files get a new name on every deploy, and the old ones used to stay in the cache forever, so storage on a
// teacher's phone grew with every release. Keep the newest MAX_CACHED_FILES and drop the oldest; the app shell is never dropped.
const MAX_CACHED_FILES = 250;
const SHELL_URLS = ["/", "/index.html", "/manifest.json", "/questions-icon-192.png", "/questions-icon-512.png", "/questions-icon-192-maskable.png",
  "/questions-icon-512-maskable.png", "/questions-logo.png", "/questions-apple-touch-icon.png", "/questions-favicon-32.png"];
async function cachePut(request, response) {
  try {
    const cache = await caches.open(CACHE_VERSION);
    await cache.put(request, response);
    const keys = await cache.keys();
    if (keys.length <= MAX_CACHED_FILES) return;
    const droppable = keys.filter((k) => !SHELL_URLS.includes(new URL(k.url).pathname));   // keys() lists the oldest first
    await Promise.all(droppable.slice(0, keys.length - MAX_CACHED_FILES).map((k) => cache.delete(k)));
  } catch { /* the cache is a speed-up; a full disk or a blocked cache must never break the page */ }
}

// ── Install: cache the app shell ──────────────
// IMPORTANT: cache.addAll() fails ENTIRELY (rejecting the whole install
// event) if even one URL in the list 404s. Vite outputs content-hashed
// filenames (e.g. /assets/main-<hash>.js), so literal paths like
// "/assets/index.js" never exist and always 404 - which was silently
// breaking install() on every single deploy. Because install() never
// succeeded, this new service worker (and every fix shipped since) never
// activated; the browser kept running whatever old SW last installed
// successfully, serving its stale cached bundle forever regardless of
// how many times the site was redeployed. Only cache paths guaranteed to
// exist with stable, unhashed names; hashed JS/CSS chunks are picked up
// dynamically by the fetch handler below on first request instead.
self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE_VERSION).then((cache) =>
      cache.addAll(SHELL_URLS.map((u) => new Request(u, { cache: "reload" })))
    ).then(() => self.skipWaiting())
  );
});

// ── Activate: wipe old caches ─────────────────
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_VERSION)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// ── Fetch: smart routing ──────────────────────
self.addEventListener("fetch", (e) => {
  const { request } = e;
  const url = new URL(request.url);

  // 1. Always bypass: API calls, auth, Supabase, cross-origin
  const bypass =
    url.pathname.startsWith("/api/") ||
    url.hostname.includes("supabase") ||
    url.hostname.includes("anthropic") ||
    url.hostname.includes("googleapis") ||
    url.hostname.includes("paystack") ||
    url.hostname !== self.location.hostname;

  if (bypass) return; // let browser handle natively

  // 1b. The web-app manifest drives the browser's install dialog and the
  // installed app's icon + name - never serve it from a stale cache.
  if (url.pathname === "/manifest.json") {
    e.respondWith(
      fetch(request, { cache: "no-store" })
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(request, clone));
          }
          return res;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // 2. HTML navigation - network first, fall back to cached shell
  if (request.mode === "navigate") {
    e.respondWith(
      fetch(request)
        .then((res) => {
          // Cache a fresh copy while online - but only a GOOD page. An error page (404/500) used to be stored too and then
          // served back later. Every route is the same single-page shell, so the copy kept for offline use is refreshed as well;
          // before, it stayed the one saved at install time and pointed at long-gone script files after a deploy.
          if (res.ok) {
            const forRoute = res.clone(), forShell = res.clone();
            caches.open(CACHE_VERSION).then((c) => { c.put(request, forRoute); c.put(OFFLINE_PAGE, forShell); }).catch(() => {});
          }
          return res;
        })
        .catch(() =>
          // Offline: serve cached shell - React router handles the rest
          caches.match(OFFLINE_PAGE).then((r) => r || Response.error())
        )
    );
    return;
  }

  // 3. JS / CSS / images / fonts - cache first, update in background
  if (
    url.pathname.match(/\.(js|css|png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/)
  ) {
    e.respondWith(
      caches.match(request).then((cached) => {
        const fetchPromise = fetch(request).then((res) => {
          if (res.ok) cachePut(request, res.clone());
          return res;
        }).catch(() => cached || Response.error());   // offline: the saved copy, and no unhandled rejection in the background refresh
        // Return cache instantly if available, fetch updates it silently
        return cached || fetchPromise;
      })
    );
    return;
  }

  // 4. Everything else - network first, cache fallback
  e.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok) cachePut(request, res.clone());
        return res;
      })
      .catch(() => caches.match(request).then((r) => r || Response.error()))
  );
});

// ── Message: force update from app ───────────
self.addEventListener("message", (e) => {
  if (e.data === "SKIP_WAITING") self.skipWaiting();
});

/* A message from the admin arrived (the app may be closed). The open app shows it in the bell, so stay quiet then. */
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    all.forEach((c) => c.postMessage({ type: "sba-notify" }));
    if (all.some((c) => c.visibilityState === "visible" && c.focused)) return;
    await self.registration.showNotification(d.title || "Assessment Studio", { body: d.body || "", tag: d.tag || undefined, renotify: !!d.tag, vibrate: [200, 100, 200], icon: "/questions-icon-192.png", badge: "/questions-icon-192.png" });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const c = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).find((w) => new URL(w.url).pathname === "/");   // the app, not a parent report page
    if (c) { await c.focus(); c.postMessage({ type: "sba-open-notifications" }); }
    else await self.clients.openWindow("/?open=notifications");
  })());
});
