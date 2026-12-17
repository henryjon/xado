// build.ts supplies CACHE, FILES and the expected script hashes for this release.
const urls = FILES.map((path) => new URL(path, self.registration.scope).href);
const home = urls[0];
const entry = FILES.find((path) => path.endsWith("/startup.js"));

// A successful HTTP response can still be a module from a different release.
async function matchesRelease(url, response) {
  if (url === home) return (await response.text()).includes(entry);
  const expected = SCRIPTS[url.slice(home.length)];
  if (!expected) return true;
  const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"));
  return hex.join("") === expected;
}

async function download(cache, url) {
  const response = await fetch(url, { cache: "reload", redirect: "error" });
  // Static hosts can return the home page with status 200 for a missing file.
  if (
    !response.ok || (url !== home && response.headers.get("Content-Type")?.includes("text/html")) ||
    !await matchesRelease(url, response.clone())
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
  let repaired = false;
  await Promise.all(urls.map(async (url) => {
    try {
      const response = await cache.match(url);
      if (response && await matchesRelease(url, response)) return;
      await download(cache, url);
      repaired = true;
    } catch {
      throw new Error(url.slice(home.length) || "index.html");
    }
  }));
  return repaired ? "repaired" : true;
}

self.addEventListener("message", (event) => {
  if (event.data !== "check-files") return;
  const reply = (result, file) =>
    event.ports[0].postMessage({ result, file, version: CACHE.slice("xado-shell-".length) });
  event.waitUntil(
    verify().then((result) => reply(result), (error) => reply(false, error.message)),
  );
});
