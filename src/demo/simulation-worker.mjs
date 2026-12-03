// This service worker caches the public game shell, never account requests or private responses.
const CACHE = "chicken-egg-public-simulation-v11";
const PATHS = new Set([
  "/", "/demo.css", "/visuals.css", "/visuals.mjs", "/story.css", "/story-content.mjs", "/sounds.mjs", "/app.mjs", "/game.mjs", "/game-save.mjs", "/scenarios.mjs",
  "/trap-lessons.mjs", "/shop-journey.mjs", "/pastoral.css", "/transfer-practice.mjs", "/transfer-study.mjs", "/transfer.css",
  "/art/welcome.webp", "/art/map.webp", "/art/coop.webp", "/art/care.webp", "/art/chick.webp", "/art/egg.webp",
  "/art/father.webp", "/art/mother.webp", "/art/weasel.webp", "/art/pastoral-hero.webp", "/art/pastoral-market.webp", "/art/pastoral-trial.webp", "/art/pastoral-group.webp",
  "/market-first.mjs", "/market-first-ui.mjs", "/market-first.css",
  "/first-week.mjs", "/first-week-study.mjs", "/first-week-ui.mjs", "/first-week-study-ui.mjs", "/first-week.css",
  "/art/week-yard.webp", "/art/week-straw.webp", "/art/week-sign.webp",
  "/art/market-stall-drink.webp", "/art/market-stall-stamp.webp", "/art/market-stall-basket.webp", "/art/market-stall-pot.webp", "/art/market-stall-jam.webp", "/art/market-stall-lantern.webp",
]);

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([...PATHS])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter((name) => name.startsWith("chicken-egg-public-simulation-") && name !== CACHE);
    await Promise.all(old.map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin || !PATHS.has(url.pathname)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok && !response.redirected) {
        const cache = await caches.open(CACHE);
        await cache.put(url.pathname, response.clone());
      }
      return response;
    } catch (error) {
      const cached = await caches.match(url.pathname, { cacheName: CACHE });
      if (!cached) throw error;
      return cached;
    }
  })());
});
