/* Faire connaître la page de demande de réservation : QR code agrandissable, partage, image PNG, affiche A4.
 *
 * Utilisé par l'appli Salles (⚙️ Paramètres → Demandes en ligne) et par la console d'installation
 * (onglet Salles → Réglages d'une commune, chargé depuis le site de la commune comme qr.js).
 *
 *   import("./partage-qr.js").then(m => m.barre(conteneur, { url, commune, logo, couleur }));
 *
 * Tout se fabrique dans le navigateur : rien n'est envoyé à un serveur.
 */
import { dessiner, encoder } from "./qr.js";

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

/* ── Même affiche, en image PNG (1240 × 1754, proportions A4) : à diffuser sur les réseaux, par message, dans le bulletin ── */
function chargerImage(src) { return new Promise(ok => { if (!src) return ok(null); const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => ok(im); im.onerror = () => ok(null); im.src = src; }); }
export async function afficheImage({ url, commune, logo, couleur, titre, texte }) {
  const m = encoder(url); if (!m) throw new Error("Adresse trop longue pour un QR code.");
  const W = 1240, H = 1754, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d"), C = /^#[0-9a-f]{6}$/i.test(couleur || "") ? couleur : "#1F3A2E", F = 'Helvetica, Arial, "Segoe UI", sans-serif', lg = await chargerImage(logo);
  g.fillStyle = "#fff"; g.fillRect(0, 0, W, H);
  // Cadre arrondi aux couleurs de l'appli
  const M = 70, r = 46; g.strokeStyle = C; g.lineWidth = 17; g.beginPath();
  g.moveTo(M + r, M); g.arcTo(W - M, M, W - M, H - M, r); g.arcTo(W - M, H - M, M, H - M, r); g.arcTo(M, H - M, M, M, r); g.arcTo(M, M, W - M, M, r); g.closePath(); g.stroke();
  g.textAlign = "center"; g.textBaseline = "alphabetic";
  const lignes = (t, taille, gras, max) => { g.font = (gras ? "bold " : "") + taille + "px " + F; const l = [], mots = String(t).split(/\s+/); let x = "";
    mots.forEach(w => { const y = x ? x + " " + w : w; if (g.measureText(y).width <= max || !x) x = y; else { l.push(x); x = w; } }); if (x) l.push(x); return l; };
  let y = 160;
  if (lg) { const hh = 165, ll = Math.min(420, lg.width * hh / lg.height), hr = ll * lg.height / lg.width; g.drawImage(lg, (W - ll) / 2, y, ll, hr); y += hr + 70; } else y += 30;
  const nomM = commune ? "Mairie " + (/^[aeiouyhéèêâîô]/i.test(commune) ? "d’" : "de ") + commune : "";
  if (nomM) { g.font = "bold 42px " + F; g.fillStyle = C; g.fillText(nomM, W / 2, y); y += 100; }
  g.fillStyle = C; lignes(titre || TEXTES.titre, 84, true, W - 2 * M - 120).forEach(l => { g.fillText(l, W / 2, y); y += 96; });
  y += 10; g.fillStyle = "#1A1F1C"; lignes(texte || TEXTES.texte, 32, false, W - 2 * M - 220).forEach(l => { g.fillText(l, W / 2, y); y += 45; });
  // QR code (modules nets)
  const n = m.length, cote = Math.min(630, H - y - 360), mod = Math.floor(cote / n), q = mod * n, qx = Math.round((W - q) / 2), qy = Math.round(y + 40);
  g.fillStyle = "#000"; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (m[j][i]) g.fillRect(qx + i * mod, qy + j * mod, mod, mod);
  y = qy + q + 70;
  g.fillStyle = "#1A1F1C"; g.font = "bold 28px " + F; g.fillText(url.replace(/^https:\/\//, ""), W / 2, y); y += 60;
  g.font = "26px " + F; g.fillText("Associations, particuliers, entreprises : demande en ligne, 24 h/24.", W / 2, y); y += 40;
  g.fillStyle = "#5A615D"; g.fillText("Sans téléphone ? Demandez à l’accueil de la mairie.", W / 2, y);
  return new Promise((ok, ko) => c.toBlob(b => b ? ok(b) : ko(new Error("Image impossible.")), "image/png"));
}
const nomFichier = (base, commune, ext) => base + (commune ? "-" + String(commune).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-") : "") + "." + ext;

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
export async function telecharger(o) {
  const b = await afficheImage(o), a = document.createElement("a");
  a.href = URL.createObjectURL(b); a.download = nomFichier("Affiche-reservation-salles", o.commune, "png");
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* Partage du lien (et de l'image du QR quand l'appareil le permet) : WhatsApp, e-mail, SMS, Facebook…
   Sans partage possible (ordinateur sans cette fonction) : le lien est copié. Renvoie le message à afficher. */
export async function partager(o) {
  const url = o.url, commune = o.commune;
  const titre = TEXTES.titre + (commune ? " — " + commune : ""), texte = "Demandez une salle municipale" + (commune ? " de " + commune : "") + " en ligne : " + url;
  if (navigator.share) {
    try {
      let fichier = null;
      try { fichier = new File([await afficheImage(o)], nomFichier("Affiche-reservation-salles", commune, "png"), { type: "image/png" }); } catch (e) { fichier = null; }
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

/* ── Affiche A4 en PDF, fabriquée dans le navigateur (sans bibliothèque) : texte Helvetica, QR vectoriel, logo en JPEG ── */
const CP1252 = { "€": 128, "‚": 130, "„": 132, "…": 133, "‘": 145, "’": 146, "“": 147, "”": 148, "–": 150, "—": 151, "œ": 156, "Œ": 140, " ": 32, " ": 32 };
const octetsTexte = t => Array.from(String(t), ch => CP1252[ch] || (ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 63));
const chainePdf = t => "(" + octetsTexte(t).map(b => b === 40 || b === 41 || b === 92 ? "\\" + String.fromCharCode(b) : b < 32 || b > 126 ? "\\" + b.toString(8).padStart(3, "0") : String.fromCharCode(b)).join("") + ")";
// Largeur d'un texte en points : mesurée sur Arial/Helvetica (mêmes métriques que la police standard du PDF)
const ctxMesure = (() => { let c = null; return () => c || (c = document.createElement("canvas").getContext("2d")); })();
const largeur = (t, taille, gras) => { const g = ctxMesure(); g.font = (gras ? "bold " : "") + "100px Helvetica, Arial, sans-serif"; return g.measureText(t).width * taille / 100; };
function couper(t, taille, gras, max) {
  const l = [], mots = String(t).split(/\s+/); let ligne = "";
  mots.forEach(m => { const x = ligne ? ligne + " " + m : m; if (largeur(x, taille, gras) <= max || !ligne) ligne = x; else { l.push(ligne); ligne = m; } });
  if (ligne) l.push(ligne); return l;
}
const rvb = h => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h || "") || [0, "1f", "3a", "2e"]; return [1, 2, 3].map(i => (parseInt(m[i], 16) / 255).toFixed(3)).join(" "); };
// Logo → JPEG (fond blanc) : { octets, l, h }
function logoJpeg(src) {
  return new Promise(ok => {
    if (!src) return ok(null);
    const im = new Image(); im.crossOrigin = "anonymous";
    im.onload = () => { try { const k = Math.min(1, 600 / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k));
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      const b = atob(c.toDataURL("image/jpeg", .9).split(",")[1]), o = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) o[i] = b.charCodeAt(i);
      ok({ octets: o, l: c.width, h: c.height }); } catch (e) { ok(null); } };
    im.onerror = () => ok(null); im.src = src;
  });
}
export async function affichePdf({ url, commune, logo, couleur, titre, texte }) {
  const m = encoder(url); if (!m) throw new Error("Adresse trop longue pour un QR code.");
  const W = 595.28, H = 841.89, C = rvb(/^#[0-9a-f]{6}$/i.test(couleur || "") ? couleur : "#1F3A2E"), lg = await logoJpeg(logo);
  const ops = [], txt = (t, x, y, taille, gras, coul) => ops.push(`BT /${gras ? "F2" : "F1"} ${taille} Tf ${coul || "0.1 0.12 0.11"} rg ${x.toFixed(2)} ${y.toFixed(2)} Td ${chainePdf(t)} Tj ET`);
  const centre = (t, y, taille, gras, coul) => txt(t, (W - largeur(t, taille, gras)) / 2, y, taille, gras, coul);
  // Cadre aux couleurs de l'appli (coins arrondis)
  const M = 34, r = 22, k = r * 0.5523, x0 = M, y0 = M, x1 = W - M, y1 = H - M;
  ops.push(`${C} RG 8 w ${x0 + r} ${y0} m ${x1 - r} ${y0} l ${x1 - r + k} ${y0} ${x1} ${y0 + r - k} ${x1} ${y0 + r} c ${x1} ${y1 - r} l ${x1} ${y1 - r + k} ${x1 - r + k} ${y1} ${x1 - r} ${y1} c ${x0 + r} ${y1} l ${x0 + r - k} ${y1} ${x0} ${y1 - r + k} ${x0} ${y1 - r} c ${x0} ${y0 + r} l ${x0} ${y0 + r - k} ${x0 + r - k} ${y0} ${x0 + r} ${y0} c S`);
  let y = H - 80;
  // En-tête : logo et « Mairie d'… »
  const nomM = commune ? "Mairie " + (/^[aeiouyhéèêâîô]/i.test(commune) ? "d’" : "de ") + commune : "";
  if (lg) { const hh = 78, ll = Math.min(200, lg.l * hh / lg.h), hr = ll * lg.h / lg.l; ops.push(`q ${ll.toFixed(2)} 0 0 ${hr.toFixed(2)} ${((W - ll) / 2).toFixed(2)} ${(y - hr + 20).toFixed(2)} cm /Im1 Do Q`); y -= hr + 14; }
  if (nomM) { centre(nomM, y, 20, true, C); y -= 46; }
  couper(titre || TEXTES.titre, 40, true, W - 2 * M - 60).forEach(l => { centre(l, y, 40, true, C); y -= 46; });
  y -= 4;
  couper(texte || TEXTES.texte, 15, false, W - 2 * M - 110).forEach(l => { centre(l, y, 15, false); y -= 21; });
  // QR code vectoriel (modules noirs), centré dans la place restante
  const n = m.length, cote = Math.min(300, y - 175), mod = cote / n, qx = (W - cote) / 2, qy = y - 24 - cote;
  const q = ["0 0 0 rg"]; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (m[j][i]) q.push(`${(qx + i * mod).toFixed(2)} ${(qy + (n - 1 - j) * mod).toFixed(2)} ${(mod + .05).toFixed(2)} ${(mod + .05).toFixed(2)} re`);
  ops.push(q.join("\n") + "\nf");
  y = qy - 34;
  centre(url.replace(/^https:\/\//, ""), y, 13, true); y -= 30;
  centre("Associations, particuliers, entreprises : demande en ligne, 24 h/24.", y, 12, false); y -= 18;
  centre("Sans téléphone ? Demandez à l’accueil de la mairie.", y, 12, false, "0.35 0.38 0.36");
  // Assemblage du fichier PDF
  const flux = ops.join("\n"), enc = new TextEncoder();
  const objets = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >>${lg ? " /XObject << /Im1 7 0 R >>" : ""} >> /Contents 6 0 R >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    { tete: `<< /Length ${octetsTexte(flux).length} >>\nstream\n`, corps: new Uint8Array(octetsTexte(flux)), fin: "\nendstream" },
  ];
  if (lg) objets.push({ tete: `<< /Type /XObject /Subtype /Image /Width ${lg.l} /Height ${lg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${lg.octets.length} >>\nstream\n`, corps: lg.octets, fin: "\nendstream" });
  const morceaux = [], decal = []; let pos = 0;
  const ajout = u => { const b = typeof u === "string" ? enc.encode(u) : u; morceaux.push(b); pos += b.length; };
  ajout("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n".replace(/[\x80-\xff]/g, "")); 
  objets.forEach((o, i) => { decal.push(pos); ajout(`${i + 1} 0 obj\n`); if (typeof o === "string") ajout(o); else { ajout(o.tete); ajout(o.corps); ajout(o.fin); } ajout("\nendobj\n"); });
  const xref = pos;
  ajout(`xref\n0 ${objets.length + 1}\n0000000000 65535 f \n` + decal.map(d => String(d).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(morceaux, { type: "application/pdf" });
}
export async function telechargerPdf(o) {
  const b = await affichePdf(o), a = document.createElement("a");
  a.href = URL.createObjectURL(b); a.download = "Affiche-reservation-salles" + (o.commune ? "-" + String(o.commune).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-") : "") + ".pdf";
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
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
    + `<button type="button" class="${o.classe || "btn"}" data-q="partager" title="Envoyer le lien de la page (et l'affiche en image) par message, e-mail, réseaux sociaux…">📤 Partager la page</button>`
    + `<button type="button" class="${o.classe || "btn"}" data-q="pdf" title="Affiche A4 en PDF, prête à imprimer et à afficher en mairie ou dans les salles : logo de la commune, titre, QR code en grand, adresse de la page">📄 Affiche A4 (PDF)</button>`
    + `<button type="button" class="${o.classe || "btn"}" data-q="png" title="La même affiche en image (PNG) : pour Facebook, WhatsApp, le site ou le bulletin municipal">🖼️ Affiche en image</button>`
    + `</div></div><p class="petit" style="margin:6px 0 0">Touchez le QR code pour l'agrandir. L'affiche (PDF ou image) reprend le logo de la commune, réglé dans la console.</p>`;
  el.querySelector('[data-q="agrandir"]').onclick = () => agrandir(o.url, o.url);
  el.querySelector('[data-q="partager"]').onclick = async () => { const m = await partager(o); if (m) dire(m, "ok"); };
  el.querySelector('[data-q="pdf"]').onclick = async e => { const b = e.currentTarget; b.disabled = true;
    try { await telechargerPdf(o); dire("Affiche PDF enregistrée : ouvrez-la pour l'imprimer.", "ok"); } catch (er) { if (!affiche(o)) dire(er.message || "Affiche impossible.", "err"); } b.disabled = false; };
  el.querySelector('[data-q="png"]').onclick = () => telecharger(o).catch(e => dire(e.message, "err"));
}
