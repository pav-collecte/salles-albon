/* « Cette appli déménage » : invite douce à passer à l'appli unique de la mairie (le portail).
 * Même fichier dans Collecte, Agenda et Salles (copie dans chaque moteur, source : portail-moteur/demenage/).
 * Ne fait rien tant que la commune n'a pas de fichier portail.json (propre à la commune, jamais diffusé) :
 *   { "adresse": "https://appli.mairie-albon.fr/", "nom": "Mairie d'Albon" }
 * Rien n'est imposé : « Ouvrir l'appli de la mairie » (avec le code de la personne, pour arriver connectée)
 * ou « Plus tard » (on redemande dans 7 jours). Rien n'est envoyé ailleurs.
 * Balise : <script src="demenage.js" data-cle-code="pav-code" defer></script> */
(function () {
  var moi = document.currentScript, CLE_CODE = (moi && moi.getAttribute("data-cle-code")) || "";
  var CLE_PLUS_TARD = "pav-demenage-plus-tard", DELAI = 7 * 24 * 3600 * 1000;
  var lire = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } };
  var ecrire = function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} };
  if (/[?&#]demo\b/.test(location.href)) return;
  /* Arrivée depuis le portail (lien « …#code=…&portail=1 », ou page d'origine = le portail) : on ne propose plus
   * jamais le portail ici, ni l'installation de cette appli-ci (sinon on tourne en rond). Retenu sur l'appareil. */
  var VIA = "pav-via-portail";
  try {
    var u = new URL(location.href), h = new URLSearchParams(u.hash.replace(/^#/, ""));
    if (h.get("portail") === "1") {
      ecrire(VIA, "1"); h.delete("portail");
      var reste = h.toString(); history.replaceState(history.state, "", u.pathname + u.search + (reste ? "#" + reste : ""));
    }
  } catch (e) {}
  var calmer = function () {
    ecrire(VIA, "1");
    /* Bandeaux d'installation automatiques de Collecte, Agenda et Salles : repoussés (le bouton manuel reste). */
    var loin = String(Date.now() + 3650 * 864e5);
    ["pav-install-plus-tard", "agenda-install-plus-tard", "salles-install-plus-tard"].forEach(function (k) { ecrire(k, loin); });
  };
  if (lire(VIA) === "1") { calmer(); return; }
  var t = +lire(CLE_PLUS_TARD) || 0; if (t && Date.now() - t < DELAI) return;
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };

  fetch("portail.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : null; }).then(function (p) {
    if (!p || !/^https:\/\/[^\s"<>]+$/.test(p.adresse || "")) return;
    try {
      var o = new URL(p.adresse).origin; if (o === location.origin) return;
      if (document.referrer && new URL(document.referrer).origin === o) { calmer(); return; }
    } catch (e) { return; }
    setTimeout(function () { montrer(p); }, 1200);
  }).catch(function () {});

  function montrer(p) {
    if (document.getElementById("demenage")) return;
    var code = CLE_CODE ? (lire(CLE_CODE) || "") : "";
    var lien = p.adresse + (code ? (p.adresse.indexOf("#") < 0 ? "#" : "&") + "code=" + encodeURIComponent(code) : "");
    var nom = p.nom || "la mairie";
    var st = document.createElement("style");
    st.textContent = "#demenage{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:rgba(0,0,0,.5);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}"
      + "#demenage .dm-f{background:#fff;color:#1d2a23;width:100%;max-width:26rem;max-height:100%;overflow:auto;border-radius:18px;padding:22px 20px 18px;box-shadow:0 10px 40px rgba(0,0,0,.25);display:flex;flex-direction:column;gap:12px;animation:dm-in .18s ease-out}"
      + "@keyframes dm-in{from{opacity:0;transform:translateY(12px) scale(.97)}to{opacity:1;transform:none}}"
      + "@media (prefers-reduced-motion:reduce){#demenage .dm-f{animation:none}}"
      + "#demenage h2{margin:0;font-size:19px;line-height:1.25}#demenage p{margin:0;font-size:15px;line-height:1.45}#demenage .dm-p{font-size:13px;color:#5b665f}"
      + "#demenage a.dm-ok{display:flex;align-items:center;justify-content:center;min-height:50px;border-radius:14px;background:#1f3d2b;color:#fff;font-weight:700;font-size:16px;text-decoration:none;text-align:center;padding:0 14px}"
      + "#demenage button{appearance:none;min-height:46px;border-radius:14px;border:1px solid #cfd4cd;background:#fff;color:#1d2a23;font:inherit;font-size:15px;font-weight:600;cursor:pointer}";
    var d = document.createElement("div");
    d.id = "demenage"; d.setAttribute("role", "dialog"); d.setAttribute("aria-modal", "true"); d.setAttribute("aria-labelledby", "dm-titre");
    d.innerHTML = '<div class="dm-f"><h2 id="dm-titre">Nouveau : l’appli « ' + esc(nom) + ' »</h2>'
      + "<p>Tous les outils de la commune sont maintenant réunis dans une seule appli. Vous y retrouverez celui-ci dans <b>Mes outils</b>" + (code ? ", déjà connecté avec votre code" : " avec votre code") + ".</p>"
      + '<a class="dm-ok" href="' + esc(lien) + '">Ouvrir l’appli de la mairie</a>'
      + '<p class="dm-p">Une fois ouverte, ajoutez-la à l’écran d’accueil. Ensuite, vous pourrez retirer cette icône-ci.</p>'
      + '<button type="button" data-plus-tard>Plus tard</button></div>';
    document.head.appendChild(st); document.body.appendChild(d);
    var fermer = function () { ecrire(CLE_PLUS_TARD, String(Date.now())); d.remove(); document.removeEventListener("keydown", touche); };
    var touche = function (e) { if (e.key === "Escape") fermer(); };
    d.querySelector("[data-plus-tard]").onclick = fermer;
    d.onclick = function (e) { if (e.target === d) fermer(); };
    document.addEventListener("keydown", touche);
    var ok = d.querySelector(".dm-ok"); ok.focus();
  }
})();
