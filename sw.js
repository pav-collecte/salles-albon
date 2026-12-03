/* Service worker de l'appli Salles : permet l'installation sur téléphone et ordinateur,
   et ouvre la page même sans réseau. Réseau d'abord : une version diffusée arrive
   au prochain chargement. Les appels au serveur (n8n, autre origine) ne passent pas ici. */
const CACHE = "salles-v1";
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(["./", "./index.html", "./config.json"])).catch(() => {}).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const r = e.request;
  if (r.method !== "GET" || new URL(r.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(r.mode === "navigate" ? r.url : r, { cache: "no-cache" })
      .then(rep => { const c = rep.clone(); caches.open(CACHE).then(x => x.put(r, c)).catch(() => {}); return rep; })
      .catch(() => caches.match(r).then(rep => rep || caches.match("./index.html")))
  );
});
