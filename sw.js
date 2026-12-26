/* Service worker de l'appli Salles : installation sur téléphone et ordinateur, et
   ouverture sans réseau (état des lieux sur place, sans connexion).
   Réseau d'abord, mais pas plus de 3 s : au-delà (réseau faible ou coupé), la copie
   gardée sur l'appareil répond aussitôt. Les appels au serveur (n8n, autre origine)
   ne passent pas ici : l'appli les met en attente elle-même. */
const CACHE = "salles-v101";
const BASE = ["./", "./index.html", "./config.json", "./version.json", "./salles.js", "./mock.js", "./avis.js", "./qr.js", "./partage-qr.js", "./menage.js", "./demenage.js", "./pictos.js", "./modeles-salles.js",
  "./icon-192.png", "./icon-512.png", "./favicon.png", "./apple-touch-icon.png", "./manifest.webmanifest"];
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(BASE.map(u => c.add(new Request(u, { cache: "no-cache" })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Copie gardée : sans tenir compte de « ?v=… » (les scripts sont demandés avec le numéro de version).
const garde = r => caches.match(r, { ignoreSearch: true }).then(rep => rep || (r.mode === "navigate" ? caches.match("./index.html") : undefined));
self.addEventListener("fetch", e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== self.location.origin) return;
  // Pages publiques (dépôt des pièces, demande en ligne) : toujours le réseau, sans passer par la copie de l'appli (22/12 : lien de dépôt en erreur)
  if (/\/(depot|demande|voir)\.html$/.test(u.pathname)) return;
  const cle = new Request(u.origin + u.pathname);   // une seule copie par fichier
  e.respondWith(new Promise(ok => {
    let fini = false;
    const repondre = rep => { if (!fini && rep) { fini = true; ok(rep); } };
    const t = setTimeout(() => garde(cle).then(rep => repondre(rep)), 3000);
    fetch(r.mode === "navigate" ? r.url : r, { cache: "no-cache" })
      .then(rep => { clearTimeout(t); if (rep.ok) { const c = rep.clone(); caches.open(CACHE).then(x => x.put(cle, c)).catch(() => {}); } repondre(rep); })
      .catch(() => { clearTimeout(t); garde(cle).then(rep => rep ? repondre(rep) : fetch(r).then(repondre, () => repondre(Response.error()))); });
  }));
});
