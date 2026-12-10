/* Faire connaître la page de demande de réservation : QR code agrandissable, partage, image PNG, affiche A4.
 *
 * Utilisé par l'appli Salles (⚙️ Paramètres → Demandes en ligne) et par la console d'installation
 * (onglet Salles → Réglages d'une commune, chargé depuis le site de la commune comme qr.js).
 *
 *   import("./partage-qr.js").then(m => m.barre(conteneur, { url, commune, logo, couleur }));
 *
 * Tout se fabrique dans le navigateur : rien n'est envoyé à un serveur.
 */
import { dessiner } from "./qr.js";

const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const TEXTES = {
  titre: "Réserver une salle municipale",
  texte: "Scannez ce code avec l'appareil photo de votre téléphone : choisissez la salle, la date et l'horaire. La mairie vous répond par e-mail.",
};

/* QR en SVG (texte), pour l'affiche et l'image. */
function svgQr(url) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  if (!dessiner(s, url)) return "";
  s.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  return s.outerHTML;
}

/* Image PNG nette du QR (1200 px), avec une marge blanche. */
export function png(url, taille = 1200) {
  return new Promise((ok, ko) => {
    const svg = svgQr(url); if (!svg) return ko(new Error("Adresse trop longue pour un QR code."));
    const im = new Image(), u = URL.createObjectURL(new Blob([svg.replace("<svg ", `<svg width="${taille}" height="${taille}" `)], { type: "image/svg+xml" }));
    im.onload = () => {
      const c = document.createElement("canvas"); c.width = c.height = taille;
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, taille, taille); g.imageSmoothingEnabled = false; g.drawImage(im, 0, 0, taille, taille);
      URL.revokeObjectURL(u); c.toBlob(b => b ? ok(b) : ko(new Error("Image impossible.")), "image/png");
    };
    im.onerror = () => { URL.revokeObjectURL(u); ko(new Error("Image impossible.")); };
    im.src = u;
  });
}

/* QR en plein écran (le montrer à quelqu'un, le scanner directement). Un toucher ou Échap ferme. */
export function agrandir(url, legende) {
  const svg = svgQr(url); if (!svg) return;
  const d = document.createElement("div");
  d.setAttribute("role", "dialog"); d.setAttribute("aria-label", "QR code agrandi");
  d.style.cssText = "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.85);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:20px;cursor:zoom-out";
  d.innerHTML = `<div style="background:#fff;border-radius:16px;padding:14px;width:min(86vw,78vh);height:min(86vw,78vh)">${svg.replace("<svg ", '<svg style="width:100%;height:100%" ')}</div>`
    + `<p style="color:#fff;font:600 15px system-ui,sans-serif;text-align:center;margin:0;max-width:90vw;word-break:break-all">${esc(legende || url)}</p>`
    + `<p style="color:#ddd;font:13px system-ui,sans-serif;margin:0">Toucher pour fermer</p>`;
  const fermer = () => { d.remove(); document.removeEventListener("keydown", touche); };
  const touche = e => { if (e.key === "Escape") fermer(); };
  d.addEventListener("click", fermer); document.addEventListener("keydown", touche);
  document.body.appendChild(d);
}

/* Enregistre le QR en PNG sur l'appareil. */
export async function telecharger(url, commune) {
  const b = await png(url), a = document.createElement("a");
  a.href = URL.createObjectURL(b); a.download = "QR-reservation-salles" + (commune ? "-" + String(commune).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-") : "") + ".png";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* Partage du lien (et de l'image du QR quand l'appareil le permet) : WhatsApp, e-mail, SMS, Facebook…
   Sans partage possible (ordinateur sans cette fonction) : le lien est copié. Renvoie le message à afficher. */
export async function partager(url, commune) {
  const titre = TEXTES.titre + (commune ? " — " + commune : ""), texte = "Demandez une salle municipale" + (commune ? " de " + commune : "") + " en ligne : " + url;
  if (navigator.share) {
    try {
      let fichier = null;
      try { fichier = new File([await png(url, 800)], "QR-reservation-salles.png", { type: "image/png" }); } catch (e) { fichier = null; }
      if (fichier && navigator.canShare && navigator.canShare({ files: [fichier] })) await navigator.share({ title: titre, text: texte, files: [fichier] });
      else await navigator.share({ title: titre, text: texte, url });
      return "";
    } catch (e) { if (e && e.name === "AbortError") return ""; }
  }
  try { await navigator.clipboard.writeText(url); return "Lien copié : collez-le dans un message, un e-mail ou une publication."; }
  catch (e) { return "Partage impossible sur cet appareil : copiez l'adresse " + url; }
}

/* Affiche A4 à imprimer (ou enregistrer en PDF) : logo, titre, QR en grand, adresse en clair. */
export function affiche({ url, commune, logo, couleur, titre, texte }) {
  const svg = svgQr(url); if (!svg) return false;
  const c = /^#[0-9a-f]{6}$/i.test(couleur || "") ? couleur : "#1F3A2E";
  const lg = /^(data:image\/|https:\/\/)/.test(logo || "") ? logo : "";
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Affiche — ${esc(titre || TEXTES.titre)}</title>
<style>@page{size:A4;margin:14mm}*{box-sizing:border-box}body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1A1F1C;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.p{min-height:265mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;text-align:center;border:3mm solid ${c};border-radius:8mm;padding:12mm 12mm 10mm}
.h{display:flex;align-items:center;justify-content:center;gap:6mm}.h img{max-height:28mm;max-width:60mm;object-fit:contain}.h b{font-size:7mm;color:${c}}
h1{font-size:13mm;line-height:1.1;margin:6mm 0 0;color:${c}}.t{font-size:5.6mm;line-height:1.4;max-width:150mm;margin:5mm auto 0}
.q{width:min(120mm,76vw);height:min(120mm,76vw);margin:6mm auto}.q svg{width:100%;height:100%}.u{font-size:5mm;font-weight:600;word-break:break-all;margin:0}
.b{margin-top:6mm;display:flex;gap:6mm;justify-content:center}.b button{font:inherit;font-size:16px;padding:10px 18px;border-radius:10px;border:1px solid #ccc;background:#fff;cursor:pointer}.b button.p1{background:${c};color:#fff;border-color:${c}}
@media print{.b{display:none}}</style></head><body>
<div class="p"><div><div class="h">${lg ? `<img src="${esc(lg)}" alt="">` : ""}<b>${commune ? "Mairie " + (/^[aeiouyhéèêâîô]/i.test(commune) ? "d'" : "de ") + esc(commune) : ""}</b></div>
<h1>${esc(titre || TEXTES.titre)}</h1><p class="t">${esc(texte || TEXTES.texte)}</p></div>
<div class="q">${svg}</div><div><p class="u">${esc(url.replace(/^https:\/\//, ""))}</p><p class="t" style="font-size:4.2mm;margin-top:3mm">Sans téléphone ? Demandez à l'accueil de la mairie.</p></div></div>
<div class="b"><button class="p1" onclick="print()">🖨️ Imprimer / enregistrer en PDF</button><button onclick="close()">Fermer</button></div>
<script>addEventListener("load",function(){setTimeout(function(){try{print()}catch(e){}},400)});</script></body></html>`;
  const w = window.open("", "_blank");
  if (w) { w.document.open(); w.document.write(html); w.document.close(); return true; }
  // Fenêtre bloquée (appli installée, bloqueur) : affiche dans un fichier à ouvrir
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([html], { type: "text/html" })); a.download = "affiche-reservation-salles.html";
  document.body.appendChild(a); a.click(); a.remove(); return true;
}

/* Bloc complet : QR (toucher pour agrandir) et quatre boutons. msg(texte, genre) affiche un retour à l'utilisateur. */
export function barre(el, o) {
  if (!el || !o || !o.url) return;
  const svg = svgQr(o.url);
  if (!svg) { el.innerHTML = '<p class="petit">QR code indisponible (adresse trop longue).</p>'; return; }
  const dire = o.msg || ((t) => { if (t) alert(t); });
  el.innerHTML = `<div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">`
    + `<button type="button" data-q="agrandir" title="Agrandir le QR code en plein écran (pour le montrer ou le scanner)" style="appearance:none;border:1px solid #CFD4CD;background:#fff;border-radius:12px;padding:6px;cursor:zoom-in;width:132px;height:132px;flex:none">${svg.replace("<svg ", '<svg style="width:100%;height:100%;display:block" ')}</button>`
    + `<div style="display:flex;flex-direction:column;gap:6px;flex:1;min-width:190px">`
    + `<button type="button" class="${o.classe || "btn"}" data-q="partager" title="Envoyer le lien de la page (et l'image du QR) par message, e-mail, réseaux sociaux…">📤 Partager la page</button>`
    + `<button type="button" class="${o.classe || "btn"}" data-q="affiche" title="Page A4 prête à afficher en mairie ou dans les salles : logo, titre, QR code en grand, adresse">🖨️ Imprimer l'affiche</button>`
    + `<button type="button" class="${o.classe || "btn"}" data-q="png" title="Image PNG nette du QR code (1200 px), pour le bulletin municipal ou le site">⬇️ Télécharger le QR code</button>`
    + `</div></div><p class="petit" style="margin:6px 0 0">Touchez le QR code pour l'agrandir. L'affiche s'imprime ou s'enregistre en PDF.</p>`;
  el.querySelector('[data-q="agrandir"]').onclick = () => agrandir(o.url, o.url);
  el.querySelector('[data-q="partager"]').onclick = async () => { const m = await partager(o.url, o.commune); if (m) dire(m, "ok"); };
  el.querySelector('[data-q="affiche"]').onclick = () => { if (!affiche(o)) dire("Affiche impossible.", "err"); };
  el.querySelector('[data-q="png"]').onclick = () => telecharger(o.url, o.commune).catch(e => dire(e.message, "err"));
}
