const cacheName = "krikbuzz-4";
self.addEventListener("push", (event) => {
  const { title, body } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/assets/icon.svg",
      tag: "krikbuzz-wicket",
    }),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/"));
});
const assets = [
  "/",
  "/js/app.js",
  "/js/commentary.js",
  "/js/ask.js",
  "/js/scorecard.js",
  "/js/dom.js",
  "/css/style.css",
  "/body.woff2",
  "/score.woff2",
  "/assets/icon.svg",
  "/assets/ground.svg",
  "/manifest.webmanifest",
  ...[
    "sparkles",
    "user-round",
    "radio",
    "chart-no-axes-column",
    "target",
    "circle-help",
    "messages-square",
    "trophy",
    "send",
    "x",
    "mic",
  ].map((x) => "/icons/" + x + ".svg"),
];
self.addEventListener("install", (event) =>
  event.waitUntil(
    caches
      .open(cacheName)
      .then((cache) => cache.addAll(assets))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("krikbuzz-") && k !== cacheName)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    url.origin !== location.origin ||
    !assets.includes(url.pathname) ||
    event.request.method !== "GET"
  )
    return;
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(cacheName).then((c) => c.put(url.pathname, copy));
        }
        return response;
      })
      .catch(() => caches.match(url.pathname)),
  );
});
