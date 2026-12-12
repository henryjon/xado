// build.ts supplies CACHE and FILES for this release.
const urls = FILES.map((path) => new URL(path, self.registration.scope).href);
const home = urls[0];

async function download(cache, url) {
  const response = await fetch(url, { cache: "reload", redirect: "error" });
  // Static hosts can return the home page with status 200 for a missing file.
  if (
    !response.ok || (url !== home && response.headers.get("Content-Type")?.includes("text/html"))
  ) {
    throw new Error("Could not download " + url);
  }
  await cache.put(url, response);
}

async function prepare() {
  const cache = await caches.open(CACHE);
  await Promise.all(urls.map((url) => download(cache, url)));
  await self.skipWaiting();
}

self.addEventListener("install", (event) => event.waitUntil(prepare()));

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith("xado-shell-") && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  url.search = "";
  url.hash = "";
  const key = url.href === home + "index.html" ? home : url.href;
  if (!urls.includes(key)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(key)) ?? fetch(event.request);
  })());
});

async function verify() {
  const cache = await caches.open(CACHE);
  await Promise.all(urls.map(async (url) => {
    if (!await cache.match(url)) await download(cache, url);
  }));
}

self.addEventListener("message", (event) => {
  if (event.data !== "check-files") return;
  const reply = event.ports[0];
  event.waitUntil(verify().then(() => reply.postMessage(true), () => reply.postMessage(false)));
});
