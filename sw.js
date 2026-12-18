const CACHE_NAME = "novel-game-v19";
const ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/icon-192.png",
  "/icon-512.png",
  "/js/movement_config.js",
  "/js/wirye_map.js",
  "/js/game_modes.js",
  "/js/mode_client.js",
  "/js/hires_sprites.js",
  "/js/vfx_engine.js",
  "/js/physics_engine.js",
  "/assets/pixel/sprites/choi_yul.png",
  "/assets/pixel/sprites/kim_hyunseung.png",
  "/assets/pixel/sprites/kim_gyua.png",
  "/assets/pixel/sprites/kim_eunchan.png",
  "/assets/pixel/sprites/seo_yeonwoo.png",
  "/assets/pixel/sprites/kwon_dokyung.png",
  "/assets/pixel/sprites/jang_kijun.png",
  "/assets/pixel/sprites/kim_junhyuk.png",
  "/assets/pixel/sprites/shin_dongbin.png",
  "/assets/pixel/sprites/kim_hajin.png",
  "/assets/pixel/sprites/lee_hyena.png",
  "/assets/pixel/sprites/jeong_siwoo.png",
  "/assets/pixel/sprites/jeon_hyunjun.png",
  "/assets/pixel/sprites/giraffe.png",
  "/assets/pixel/sprites/slime.png",
  "/assets/pixel/sprites/wolf.png",
  "/assets/pixel/sprites/golem.png",
  "/assets/pixel/sprites/boss.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE_NAME).then((c) => c.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    fetch(e.request).catch(() => caches.match(e.request))
  );
});
