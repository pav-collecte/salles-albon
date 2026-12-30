/* Encart « Votre avis » : un onglet bien visible sur le bord droit (+ bulle d'invitation), qui ouvre un petit
   formulaire (note de simplicité 1 à 5, idée, contact facultatif). Les avis vont
   dans l'onglet « Avis » du classeur commun via n8n. Rien n'est envoyé sans clic.
   Inclusion : <script src="avis.js" data-page="collecte" defer></script>
               <script src="../avis.js" data-page="meteo" defer></script> */
(function () {
  "use strict";
  var moi = document.currentScript; if (!moi || window.__pavAvis) return; window.__pavAvis = true;
  var PAGE = moi.dataset.page || "autre";
  /* Arrivée depuis le bouton « Votre avis » de l'encart posé sur le site de la mairie :
     le formulaire s'ouvre tout seul et l'avis est étiqueté « encart ». */
  var VIA_ENCART = /[?&]avis=/.test(location.search) || location.hash === "#avis";
  if (VIA_ENCART) PAGE = "encart";
  var BASE = new URL(".", moi.src).href;
  var URL_AVIS = "https://serveur.mairie-albon.fr/webhook/pav-avis";
  var CLE = "pav-avis-envoye";
  /* data-commune force la commune (ex. « Console ») ; sinon on lit le config.json de la commune. */
  var commune = moi.dataset.commune || "";
  if (!commune) fetch(BASE + "config.json", { cache: "no-cache" }).then(function (r) { return r.json(); })
    .then(function (c) { commune = (c.commune && (c.commune.nom || c.commune)) || ""; }).catch(function () {});
  function lire(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function ecrire(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  var dejaEnvoye = Number(lire(CLE)) > Date.now() - 30 * 864e5;

  var css = document.createElement("style");
  css.textContent =
    ".pav-avis-tab{position:fixed;right:0;top:50%;z-index:45;transform:translateY(-50%);writing-mode:vertical-rl;"
    + "background:#E08A00;color:#fff;border:0;border-radius:16px 0 0 16px;padding:22px 13px;font:700 17px/1 system-ui,sans-serif;letter-spacing:.03em;"
    + "box-shadow:-4px 4px 18px rgba(0,0,0,.28);cursor:pointer;animation:pavAvisPulse 2.2s ease-in-out 3}"
    + ".pav-avis-tab .ic{writing-mode:horizontal-tb;font-size:24px;margin-bottom:8px;display:block}"
    + ".pav-avis-tab:hover,.pav-avis-tab:focus{background:#C77700;padding-right:17px}"
    + ".pav-avis-tab.discret{background:#1F3A2E;padding:16px 10px;font-size:14px;animation:none}"
    + ".pav-avis-tab.discret .ic{font-size:19px}"
    + ".pav-avis-tab{touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}"
    + ".pav-avis-tab{transition:padding .5s ease,font-size .5s ease,opacity .5s ease}"
    + ".pav-avis-tab.mini{padding:12px 7px;font-size:0;letter-spacing:0;border-radius:12px 0 0 12px;opacity:.85}.pav-avis-tab.mini .ic{font-size:20px;margin:0}.pav-avis-tab.mini .lb{display:none}"
    + ".pav-avis-tab.glisse{opacity:.7;transition:none;animation:none}"
    + ".pav-avis .reduire{display:block;margin:10px auto 0;background:none;border:0;color:#5d6a66;font:13px system-ui,sans-serif;text-decoration:underline;cursor:pointer}"
    + "@keyframes pavAvisPulse{0%,100%{box-shadow:-4px 4px 18px rgba(0,0,0,.28)}50%{box-shadow:-4px 4px 18px rgba(0,0,0,.28),0 0 0 10px rgba(224,138,0,.28)}}"
    + ".pav-avis-bulle{position:fixed;right:62px;top:50%;transform:translateY(-50%);z-index:45;background:#fff;color:#1A1F1C;border:2px solid #E08A00;border-radius:14px;"
    + "padding:12px 14px;max-width:220px;font:600 15px/1.35 system-ui,sans-serif;box-shadow:0 6px 22px rgba(0,0,0,.2);cursor:pointer;transition:opacity .4s}"
    + ".pav-avis-bulle:after{content:'';position:absolute;right:-9px;top:50%;margin-top:-8px;border:8px solid transparent;border-right:0;border-left-color:#E08A00}"
    + ".pav-avis-bulle small{display:block;font-weight:400;color:#5d6a66;font-size:13px;margin-top:3px}"
    + "@media(max-width:600px){.pav-avis-tab{padding:18px 11px;font-size:16px}.pav-avis-bulle{right:56px;max-width:180px;font-size:14px}}"
    + ".pav-avis-fond{position:fixed;inset:0;z-index:80;background:rgba(0,0,0,.35);display:flex;align-items:flex-end;justify-content:center;padding:12px}"
    + "@media(min-width:600px){.pav-avis-fond{align-items:center}}"
    + ".pav-avis{background:#fff;color:#1A1F1C;width:100%;max-width:360px;border-radius:14px;padding:16px 16px 14px;box-shadow:0 10px 40px rgba(0,0,0,.3);font:15px/1.4 system-ui,sans-serif;"
    + "margin-bottom:env(safe-area-inset-bottom,0px)}"
    + ".pav-avis h3{margin:0 0 4px;font-size:1.05rem}.pav-avis p{margin:0 0 10px;color:#5d6a66;font-size:.86rem}"
    + ".pav-avis label{display:block;font-weight:600;font-size:.86rem;margin:10px 0 4px}"
    + ".pav-avis .etoiles{display:flex;gap:4px}.pav-avis .etoiles button{border:0;background:none;font-size:28px;line-height:1;color:#cfd5cf;cursor:pointer;padding:2px}"
    + ".pav-avis .etoiles button.on{color:#E08A00}"
    + ".pav-avis .etoiles.coeurs button{font-size:32px}.pav-avis .etoiles.coeurs button.on{color:#D6334A}"
    + ".pav-avis textarea,.pav-avis input{width:100%;box-sizing:border-box;border:1px solid #D8DCD7;border-radius:9px;padding:9px 10px;font:inherit;font-size:16px}"
    + ".pav-avis textarea{min-height:84px;resize:vertical}"
    + ".pav-bug-cap{border:1px dashed #D8DCD7;border-radius:10px;min-height:60px;display:flex;align-items:center;justify-content:center;overflow:hidden;background:#F4F7F4}"
    + ".pav-bug-cap img{display:block;max-width:100%;max-height:30vh;object-fit:contain}.pav-bug-att{color:#5d6a66;font-size:.84rem;padding:10px}"
    + ".pav-bug-act{display:flex;gap:8px;margin-top:6px;flex-wrap:wrap}.pav-bug-act button{border:1px solid #D8DCD7;background:#fff;border-radius:9px;padding:6px 10px;font:600 13px system-ui,sans-serif;cursor:pointer;color:#1A1F1C}"
    + ".pav-avis .piege{position:absolute;left:-9999px;width:1px;height:1px;opacity:0}"
    + ".pav-avis .act{display:flex;gap:8px;margin-top:12px}.pav-avis .act button{flex:1;border-radius:10px;padding:10px;font:600 15px system-ui,sans-serif;cursor:pointer}"
    + ".pav-avis .ok{background:#1F3A2E;color:#fff;border:0}.pav-avis .non{background:#fff;color:#1A1F1C;border:1px solid #D8DCD7}"
    + ".pav-avis .msg{font-size:.84rem;margin-top:8px;min-height:1.2em}"
    + ".pav-aide-fil{max-height:46vh;overflow:auto;display:flex;flex-direction:column;gap:8px;margin:4px 0 10px}"
    + ".pav-aide-b{padding:9px 12px;border-radius:12px;max-width:88%;white-space:pre-wrap;font-size:.92rem;line-height:1.4}"
    + ".pav-aide-b.ia{background:#EEF3EF;color:#1A1F1C;align-self:flex-start;border-bottom-left-radius:4px}"
    + ".pav-aide-b.moi{background:#1F3A2E;color:#fff;align-self:flex-end;border-bottom-right-radius:4px}"
    + ".pav-aide-b.attente{opacity:.6}"
    + ".pav-astuce{position:fixed;right:62px;top:50%;transform:translateY(-50%);z-index:46;background:#fff;color:#1A1F1C;border:2px solid #1F3A2E;border-radius:14px;"
    + "padding:12px 14px 10px;width:min(300px,calc(100vw - 84px));font:15px/1.4 system-ui,sans-serif;box-shadow:0 6px 22px rgba(0,0,0,.22);transition:opacity .4s}"
    + ".pav-astuce:after{content:'';position:absolute;right:-9px;top:50%;margin-top:-8px;border:8px solid transparent;border-right:0;border-left-color:#1F3A2E}"
    + ".pav-astuce b{display:block;font-size:13px;color:#1F6B3A;letter-spacing:.02em;margin-bottom:3px}"
    + ".pav-astuce .ac{display:flex;gap:6px;align-items:center;margin-top:9px;flex-wrap:wrap}"
    + ".pav-astuce .ac button{border:1px solid #D8DCD7;background:#fff;border-radius:9px;padding:6px 10px;font:600 13px system-ui,sans-serif;cursor:pointer;color:#1A1F1C}"
    + ".pav-astuce .ac .ok{background:#1F3A2E;color:#fff;border-color:#1F3A2E}"
    + ".pav-astuce .ac .stop{border:0;background:none;color:#5d6a66;font-weight:400;text-decoration:underline;padding:6px 2px;margin-left:auto}"
    + ".pav-astuces-l{margin:4px 0 0;padding:0;list-style:none;max-height:56vh;overflow:auto;display:flex;flex-direction:column;gap:8px}"
    + ".pav-astuces-l li{background:#F4F7F4;border-radius:10px;padding:9px 11px;font-size:.92rem;line-height:1.4}";
  document.head.appendChild(css);

  var tab = document.createElement("button");
  tab.type = "button"; tab.className = "pav-avis-tab" + (dejaEnvoye ? " discret" : "");
  tab.innerHTML = '<span class="ic" aria-hidden="true">💡</span><span class="lb">' + (dejaEnvoye ? "Votre avis" : "Donnez votre avis") + '</span>';
  tab.setAttribute("aria-label", "Donner votre avis ou une idée");
  tab.title = "Glisser vers le haut ou le bas pour déplacer · vers la droite pour réduire";
  document.body.appendChild(tab);
  /* Applis qui ont aussi l'aide (chatbot limité à l'appli) : tournée et agenda. */
  var AIDE = {
    collecte: { titre: "Aide sur l'application", intro: "Posez votre question sur la tournée : photos, GPS, code d'accès, envoi…",
      exemple: "Ex. : mes photos restent en attente, que faire ?", bonjour: "Bonjour ! Je réponds uniquement aux questions sur l'application de tournée. Que se passe-t-il ?",
      code: "pav-code", app: "collecte" },
    agenda: { titre: "Aide sur l'agenda", intro: "Posez votre question sur l'agenda : créer ou modifier un événement, salles, abonnement Google ou Outlook, installation, code d'accès…",
      exemple: "Ex. : comment ajouter l'agenda à mon Google Agenda ?", bonjour: "Bonjour ! Je réponds uniquement aux questions sur l'agenda de la mairie. Que voulez-vous faire ?",
      code: "pav-agenda-code", app: "agenda" },
    salles: { titre: "Aide sur les salles", intro: "Posez votre question sur l'appli Salles : réserver, séance répétée, option, conflit, ajouter une salle, code d'accès…",
      exemple: "Ex. : comment réserver une salle toutes les semaines ?", bonjour: "Bonjour ! Je réponds uniquement aux questions sur l'appli de gestion des salles. Que voulez-vous faire ?",
      code: "pav-salles-code", app: "salles" }
  };
  var AVEC_AIDE = !!AIDE[PAGE] && !VIA_ENCART;
  if ((PAGE === "agenda" || PAGE === "salles") && !VIA_ENCART) {
    tab.innerHTML = '<span class="ic" aria-hidden="true">💡</span><span class="lb">Aide et avis</span>';
    tab.setAttribute("aria-label", PAGE === "salles" ? "Aide sur les salles, ou donner votre avis" : "Aide sur l'agenda, ou donner votre avis");
  }
  /* Appli de tournée : l'onglet n'apparaît qu'une fois l'agent rodé, après un certain nombre de
     photos envoyées (config.json : avis.apresEnvois, 10 par défaut ; 0 = tout de suite). */
  var CACHE = false;
  if (PAGE === "collecte" && !VIA_ENCART) {
    var seuilAvis = 10;
    try { var cfgA = JSON.parse(lire("pav-config") || "null"); var vA = cfgA && cfgA.avis && Number(cfgA.avis.apresEnvois); if (vA >= 0 && isFinite(vA)) seuilAvis = vA; } catch (e) {}
    CACHE = (Number(lire("pav-envois-total")) || 0) < seuilAvis;
    /* L'onglet sert aussi d'aide (chatbot limité à l'appli) : toujours visible en tournée. */
    tab.innerHTML = '<span class="ic" aria-hidden="true">💡</span><span class="lb">' + (CACHE ? "Besoin d'aide ?" : "Aide et avis") + '</span>';
    tab.setAttribute("aria-label", CACHE ? "Aide sur l'application" : "Aide sur l'application, ou donner votre avis");
  }
  /* ── Astuces : une astuce à l'ouverture de l'appli (au plus toutes les 4 h), à côté de
     l'onglet 💡, avec « Astuce suivante » et « Ne plus afficher ». Toutes les astuces restent
     consultables depuis l'onglet (« 💡 Toutes les astuces »), même après « Ne plus afficher ». */
  var ASTUCES = {
    collecte: [
      "Photographie chaque point, même quand tout va bien : un point « rien à signaler » est une information utile pour la mairie.",
      "Pas de réseau ? Continue ta tournée : les photos restent sur le téléphone. Appuie sur « Envoyer », elles partiront toutes seules dès que tu captes (le bandeau rouge te prévient).",
      "Rien ne part tant que tu n'as pas appuyé sur « Envoyer » : avant, tu peux revoir chaque photo sous son point et la supprimer si elle est ratée.",
      "Après chaque photo, une fenêtre te propose de signaler un conteneur plein, un dépôt au sol ou un îlot propre : ton œil voit ce que la photo ne montre pas toujours.",
      "En haut de l'écran, « Points à relever en priorité » liste les points sans photo depuis plusieurs jours : appuie sur l'un d'eux pour le choisir.",
      "Le GPS choisit le point le plus proche. Si tu n'es pas tout près, appuie sur le bon point dans la liste « Points de collecte » pour le choisir à la main.",
      "Un doute sur un envoi ? « Mes derniers envois », en bas de l'écran, liste point par point les photos bien arrivées sur le serveur ces 10 derniers jours.",
      "Envoi parti trop vite ? Le jour même, « Annuler le dernier envoi » remet les photos sur leurs points, en attente : tu corriges, puis tu renvoies.",
      "Une photo prise avec l'appareil photo du téléphone ? « Importer depuis la galerie », en bas de l'écran, la rattache au bon point.",
      "Ajoute l'appli à l'écran d'accueil (menu du navigateur → « Installer » ou « Ajouter à l'écran d'accueil ») : elle s'ouvre en plein écran, même sans réseau.",
      "« Voir la météo » montre l'état de tous les points de la commune, tel que les habitants le voient.",
      "Une question sur l'appli ? Touche l'onglet 💡 puis « Obtenir de l'aide » : l'assistant répond en quelques secondes.",
      "L'onglet 💡 te gêne ? Fais-le glisser vers le haut ou le bas, ou vers la droite pour le réduire en petite ampoule."
    ],
    agenda: [
      "Touche le titre de la période (📅 ▼) : un mini-calendrier s'ouvre. ‹ › change de mois et le planning suit tout de suite ; touche un jour pour y aller, ou le nom du mois pour le voir en entier.",
      "Administrateur : ⚙️ Paramètres → « 🧹 Ménage des essais » supprime d'un coup les événements créés pour essayer l'agenda, avec leurs pièces jointes (rien n'est coché par défaut).",
      "Ajoute l'agenda à ton Google Agenda ou à Outlook (menu → Abonnement) : les événements de la mairie apparaissent avec les tiens.",
      "Un événement peut être privé (cadenas) : seuls toi et les personnes invitées le voient.",
      "Joins un document à un événement (image, PDF, Word) : tout le monde a la convocation ou le plan sous la main.",
      "Ajoute un lien à un événement (visio, document en ligne) : il devient cliquable pour tous.",
      "Fond blanc ou fond noir ? Choisis l'apparence dans le menu, elle est gardée sur ton appareil.",
      "Pour ouvrir l'agenda sur un autre appareil, menu → Mon code : scanne le QR code, il s'ouvre déjà connecté.",
      "Une question sur l'agenda ? Touche l'onglet 💡 puis « Obtenir de l'aide »."
    ],
    salles: [
      "Le tampon de la mairie : dans le cadre « Pour la commune », touchez « 🔴 Apposer le tampon » (avec le bruit du tampon). Pour mettre le vôtre : ⚙️ Paramètres → Tampon de la mairie, photo du tampon sur une feuille blanche. L'image est gardée en privé : seuls les gestionnaires des salles la voient et la modifient.",
      "Un document papier à mettre dans l'appli ? ⚙️ Paramètres → Modèle de convention, État des lieux ou Pièces à fournir → « 📷 Depuis … papier » : photographiez les pages, Claude les transcrit, vous relisez puis enregistrez.",
      "Retrouver une réservation : touche 🔍 en haut et tape quelques lettres (nom, association, manifestation comme « loto », salle). Les réservations à venir passent d'abord ; un appui ouvre la réservation.",
      "État des lieux par salle, rangé par pièce : ⚙️ Paramètres → État des lieux → choisis la salle → « Partir d'un modèle ». Le jour J, tout est « Bon » d'office : on n'ouvre une pièce que pour signaler un problème (état, nombre, remarque, photo).",
      "Conventions par type : ⚙️ Paramètres → Modèle de convention → « Conventions par type ». Dans la convention, le type (association de la commune gratuite ou payante, extérieure, particulier habitant ou extérieur) est coché d'après le demandeur : vérifie-le d'un geste.",
      "Dans le dossier, « 📨 Bordereau d'envoi et attestation » prépare le bordereau (pièces jointes, pièces à retourner avec leurs dates) et l'attestation sur l'honneur pré-remplie ; il part avec « Envoyer le dossier complet ».",
      "État des lieux de sortie avec dégâts : la case « 📝 Joindre un constat de détérioration » ajoute le constat (dégâts, coût retenu sur la caution, signatures) au document signé.",
      "Fermer une salle toute une journée (ménage, préparation) : dans une nouvelle réservation, « ⛔ Fermer cette salle toute la journée ». Et 📌 pour poser un post-it de rappel sur un jour.",
      "Faites connaître la page de demande : ⚙️ Paramètres → Demandes en ligne → « Faire connaître la page » : QR code à agrandir, partage du lien, affiche A4 à imprimer, image pour le bulletin.",
      "Le règlement intérieur des salles en PDF : ⚙️ Paramètres → Documents → « Règlement intérieur ». Il est mis en ligne et sert partout : page de demande, e-mail d'acceptation, dépôt des pièces, convention ({reglement}).",
      "Touche le titre de la période (📅 ▼) : un mini-calendrier s'ouvre. ‹ › change de mois et le planning suit tout de suite ; touche un jour pour y aller, ou le nom du mois pour le voir en entier.",
      "Administrateur : ⚙️ Paramètres → « 🧹 Ménage des essais » supprime d'un coup les réservations d'essai et leurs pièces jointes ; les réservations reprises de Teamup ne sont jamais proposées.",
      "Touche une case vide du planning pour réserver directement cette salle à cette heure.",
      "Une association vient chaque semaine ? Choisis « Chaque semaine » ou « Toutes les deux semaines » : une seule réservation pour toute la saison.",
      "Une séance annulée dans une série (vacances, Téléthon) ? Ouvre-la et touche « Retirer le … » : le reste de la série est gardé.",
      "Date posée mais dossier pas encore rendu ? Choisis l'étape « Pré-réservée » : la salle est bloquée, la réservation apparaît en pointillés.",
      "Trop de colonnes ? Touche le nom d'une salle en haut du planning pour la masquer.",
      "L'appli refuse les doubles réservations : si la salle est déjà prise, elle te dit par qui et à quelle heure.",
      "Nouveau : les habitants et associations peuvent demander une salle en ligne. ⚙️ Paramètres → « Demandes en ligne » : ouvre la page, copie son lien pour le site de la commune.",
      "Une demande en ligne arrive ? Un bandeau orange « 📨 Demande de réservation en ligne à traiter » s'affiche en haut : touche « Voir et répondre », accepte (option ou confirmée) ou refuse, le demandeur reçoit l'e-mail tout seul. Supprimer la demande, au contraire, ne le prévient pas.",
      "Planning : en bas de chaque vue (jour, semaine, mois), « 🖨️ Imprimer » sort la liste des réservations affichées, jour par jour.",
      "Écran d'accueil : « 🗂️ Dossier vierge signé » — choisissez la salle (et un demandeur si besoin, créé s'il n'existe pas) : ses documents, tamponnés par la mairie, à imprimer ou à partager par e-mail.",
      "📦 Envoyer le dossier au demandeur : part avec les documents signés par la mairie, ce qui manque encore et le lien de dépôt pour tout retourner. Dans l'aperçu, touchez une pièce jointe pour la revoir.",
      "📦 Envoyer le dossier : les documents de la salle pas encore dans le dossier sont d'abord pré-remplis, signés du tampon de la mairie et rangés ; le demandeur les complète, les signe et les retourne par le lien de dépôt inclus dans le message.",
      "📨 Chaque envoi du dossier est noté dans la réservation (jour, heure, destinataire, pièces jointes) : touchez « 📨 Dossier envoyé le… » sous les actions pour revoir l'historique.",
      "🛡️ Secours (⚙️ Paramètres → Secours) : mode urgence en lecture seule, copie du planning sur le téléphone, sauvegarde chaque nuit et planning papier chaque lundi.",
      "Documents à remplir : les dates ont un calendrier (au jour d'aujourd'hui) ; l'adresse, le téléphone ou l'e-mail saisis complètent la fiche du contact s'ils manquaient.",
      "État des lieux : « 👁 Voir le document avant de signer » montre tout le document (pièces, observations, photos) avant les signatures.",
      "Dossier : chaque document fait (convention, règlement, documents importés, états des lieux, bordereau) a « 🗑️ supprimer », même signé ou envoyé, pour le refaire.",
      "Version améliorée d'un document : écrivez une idée dans « 💡 » (ex. tarifs en tableau, tout sur une page) pour orienter Claude, sans changer le fond.",
      "Plus de documents imposés : chaque salle a ses propres documents, importés depuis le papier (⚙️ Paramètres → Documents → ➕). Coche « ⭐ Obligatoire » pour ceux sans lesquels le dossier n'est pas complet.",
      "Ajouter un document de la commune : ⚙️ Paramètres → Documents → choisis la salle → « ➕ Ajouter un document ». Photo ou PDF : il est reproduit à l'identique, se corrige sur la page, puis se remplit et se signe depuis le dossier.",
      "Après la lecture d'un document papier, il s'affiche tel qu'il sortira : touche le texte pour le corriger directement. En jaune, ce qui reste à renseigner ; « 🟨 Insérer un champ » ajoute une case (date, heure…) demandée avant la signature.",
      "Chaque salle a ses documents : ⚙️ Paramètres → Documents, choisis la salle, puis ouvre l'état des lieux, le règlement ou la convention. Le règlement se lit depuis les photos du papier (📷) et part en ligne en PDF tout seul.",
      "Chaque document se signe à part, en un seul exemplaire : la convention, et le règlement intérieur de la salle (ligne « 📜 Règlement intérieur » du dossier → ✍️ faire signer). L'original reste dans le dossier, l'utilisateur reçoit une copie.",
      "Un habitant a déposé un document ? Touche « 🔍 Vérifier » dans le bandeau 📥 (ou sur la ligne du dossier) : tu vois le document, tu dis ce que c'est, tu valides. Il est sauvegardé numériquement dans le dossier, et tu peux en imprimer une copie pour le classeur.",
      "Sur la page de demande, les créneaux déjà pris s'affichent sans aucun nom. Tu préfères ne rien montrer ? Décoche « Montrer le calendrier » dans les réglages des demandes."
    ]
  };
  var LISTE_ASTUCES = ASTUCES[PAGE] || null;
  var CLE_AST = "pav-astuce-" + PAGE, CLE_AST_OFF = "pav-astuces-off-" + PAGE, CLE_AST_VU = "pav-astuce-vu-" + PAGE;
  var astuceMontree = false;
  function montrerAstuce(i) {
    var anc = document.querySelector(".pav-astuce"); if (anc) anc.remove();
    var n = LISTE_ASTUCES.length; i = ((i % n) + n) % n; ecrire(CLE_AST, String(i));
    var b = document.createElement("div"); b.className = "pav-astuce"; b.setAttribute("role", "status");
    b.innerHTML = "<b>💡 ASTUCE " + (i + 1) + "/" + n + "</b><span></span>"
      + '<div class="ac"><button type="button" class="ok">OK</button><button type="button" class="suiv">Suivante ›</button><button type="button" class="stop">Ne plus afficher</button></div>';
    b.querySelector("span").textContent = LISTE_ASTUCES[i];
    if (tab.style.top) b.style.top = tab.style.top; if (tab.classList.contains("mini")) b.style.right = "44px";
    document.body.appendChild(b);
    var fermer = function () { b.style.opacity = "0"; setTimeout(function () { b.remove(); }, 400); };
    b.querySelector(".ok").addEventListener("click", function () { ecrire(CLE_AST, String(i + 1)); fermer(); });
    b.querySelector(".suiv").addEventListener("click", function () { montrerAstuce(i + 1); });
    b.querySelector(".stop").addEventListener("click", function () { ecrire(CLE_AST_OFF, "1"); fermer(); });
    tab.addEventListener("click", fermer, { once: true });
  }
  function toutesAstuces() {
    var fond = document.createElement("div"); fond.className = "pav-avis-fond";
    fond.innerHTML = '<div class="pav-avis" role="dialog" aria-modal="true"><h3>💡 Les astuces</h3><ul class="pav-astuces-l"></ul>'
      + '<div class="act"><button type="button" class="non bascule"></button><button type="button" class="ok">Fermer</button></div></div>';
    var ul = fond.querySelector("ul");
    LISTE_ASTUCES.forEach(function (t) { var li = document.createElement("li"); li.textContent = t; ul.appendChild(li); });
    var bs = fond.querySelector(".bascule");
    var maj = function () { bs.textContent = lire(CLE_AST_OFF) === "1" ? "Réafficher à l'ouverture" : "Ne plus afficher à l'ouverture"; };
    maj();
    bs.addEventListener("click", function () { ecrire(CLE_AST_OFF, lire(CLE_AST_OFF) === "1" ? "0" : "1"); maj(); });
    document.body.appendChild(fond);
    fond.addEventListener("click", function (e) { if (e.target === fond || e.target.classList.contains("ok")) fond.remove(); });
  }
  if (LISTE_ASTUCES && !VIA_ENCART && lire(CLE_AST_OFF) !== "1" && !(Number(lire(CLE_AST_VU)) > Date.now() - 4 * 3600e3)) {
    astuceMontree = true;
    /* On attend que rien ne soit ouvert par-dessus (saisie du code, fenêtre « plein »…), 2 min au plus. */
    var essais = 0;
    var tenter = function () {
      var occupe = document.querySelector(".pav-avis-fond") || Array.prototype.some.call(document.querySelectorAll('.sheet, [aria-modal="true"], .plein-b'), function (x) {
        return !x.hidden && !x.closest("[hidden]") && x.offsetParent !== null;
      });
      if (occupe) { if (++essais < 60) setTimeout(tenter, 2000); return; }
      ecrire(CLE_AST_VU, String(Date.now()));
      montrerAstuce(Number(lire(CLE_AST)) || 0);
    };
    setTimeout(tenter, 1800);
  }

  /* L'onglet se déplace (glisser vers le haut / le bas) et se réduit (glisser vers la droite ;
     vers la gauche pour l'agrandir). Position et taille sont mémorisées sur l'appareil. */
  var CLE_POS = "pav-avis-pos", CLE_MINI = "pav-avis-mini";
  function placer(fr) { fr = Math.min(.92, Math.max(.08, fr)); tab.style.top = (fr * 100) + "%"; return fr; }
  function reduire(oui) { tab.classList.toggle("mini", !!oui); ecrire(CLE_MINI, oui ? "1" : "0"); }
  if (Number(lire(CLE_POS)) > 0) placer(Number(lire(CLE_POS)));
  /* À l'ouverture de la page, l'onglet se montre en grand quelques secondes, puis se réduit
     tout seul en petite languette (une ampoule). Il reste glissable et agrandissable. */
  var auto = setTimeout(function () {
    tab.classList.add("mini");
    var bu = document.querySelector(".pav-avis-bulle"); if (bu) bu.style.right = "44px";
  }, 6000);
  tab.addEventListener("pointerdown", function () { clearTimeout(auto); });
  var gl = null, glisseA = 0;
  tab.addEventListener("pointerdown", function (e) { gl = { x: e.clientX, y: e.clientY, mode: "" }; try { tab.setPointerCapture(e.pointerId); } catch (er) {} });
  tab.addEventListener("pointermove", function (e) {
    if (!gl) return; var dx = e.clientX - gl.x, dy = e.clientY - gl.y;
    if (!gl.mode) { if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) gl.mode = "v"; else if (Math.abs(dx) > 25) gl.mode = "h"; }
    if (gl.mode === "v") { tab.classList.add("glisse"); gl.fr = placer(e.clientY / window.innerHeight); var bu = document.querySelector(".pav-avis-bulle"); if (bu) bu.remove(); }
  });
  function fin(e) {
    if (!gl) return; var dx = e.clientX - gl.x;
    if (gl.mode === "v") { ecrire(CLE_POS, String(gl.fr)); glisseA = Date.now(); }
    else if (gl.mode === "h") { reduire(dx > 0); glisseA = Date.now(); }
    tab.classList.remove("glisse"); gl = null;
  }
  tab.addEventListener("pointerup", fin);
  tab.addEventListener("pointercancel", function () { tab.classList.remove("glisse"); gl = null; });
  tab.addEventListener("click", function (e) { if (Date.now() - glisseA < 500) { e.stopImmediatePropagation(); e.preventDefault(); } }, true);

  /* Bulle d'invitation : au plus une fois par jour, jamais après un envoi récent. */
  var CLE_BULLE = "pav-avis-bulle";
  if (!astuceMontree && !CACHE && !VIA_ENCART && !dejaEnvoye && !(Number(lire(CLE_BULLE)) > Date.now() - 864e5)) {
    setTimeout(function () {
      if (document.querySelector(".pav-avis-fond")) return;
      var b = document.createElement("div"); b.className = "pav-avis-bulle"; b.setAttribute("role", "status");
      b.innerHTML = "Une idée pour améliorer ?<small>30 secondes, c'est anonyme.</small>";
      if (tab.style.top) b.style.top = tab.style.top; if (tab.classList.contains("mini")) b.style.right = "44px";
      document.body.appendChild(b); ecrire(CLE_BULLE, String(Date.now()));
      b.addEventListener("click", function () { b.remove(); ouvrir(); });
      tab.addEventListener("click", function () { b.remove(); });
      setTimeout(function () { b.style.opacity = "0"; setTimeout(function () { b.remove(); }, 450); }, 9000);
    }, 2500);
  }

  /* Critères notés selon la page (3 au plus, tous facultatifs). */
  var CRIT = {
    collecte: [["simplicite", "Simplicité d'utilisation"], ["fiabilite", "Fiabilité (photos bien envoyées, pas de bug)"], ["rapidite", "Rapidité (temps passé par point)"]],
    console: [["simplicite", "Simplicité d'utilisation"], ["fiabilite", "Fiabilité"]],
    agenda: [["simplicite", "Simplicité d'utilisation"], ["utilite", "Utilité au quotidien (gain de temps, moins d'oublis)"], ["fiabilite", "Fiabilité (événements à jour, synchronisation)"]],
    salles: [["simplicite", "Simplicité d'utilisation"], ["utilite", "Utilité (planning clair, moins de doubles réservations)"], ["fiabilite", "Fiabilité"]],
    defaut: [["clarte", "Clarté de la page"], ["utilite", "Utilité"], ["justesse", "Justesse (les notes correspondent à ce qu'on voit sur place)"]]
  };
  /* Premier critère : l'appréciation globale du système, notée avec des cœurs. */
  var CRITERES = [["global", "Votre note globale du système", 1]].concat(CRIT[PAGE] || CRIT.defaut);
  var notes = {};
  function ouvrir() {
    var fond = document.createElement("div"); fond.className = "pav-avis-fond";
    fond.innerHTML = '<form class="pav-avis" role="dialog" aria-modal="true" aria-labelledby="pav-avis-t">'
      + '<h3 id="pav-avis-t">Votre avis nous aide</h3>'
      + '<p>' + ({ collecte: "L'application de relevé est-elle simple à utiliser ?", agenda: "L'agenda de la mairie est-il simple et utile ?", salles: "L'appli de gestion des salles est-elle simple et utile ?", encart: "L'encart sur le site de la commune est-il clair et utile ?", integrer: "Ces explications pour intégrer l'encart sont-elles simples à suivre ?", console: "La console est-elle simple à utiliser ?" }[PAGE] || "Cette page est-elle claire et utile ?") + '</p>'
      + CRITERES.map(function (c) {
        return '<label>' + c[1] + '</label><div class="etoiles' + (c[2] ? ' coeurs' : '') + '" role="radiogroup" data-c="' + c[0] + '" aria-label="' + c[1] + ' : note de 1 à 5">'
          + [1, 2, 3, 4, 5].map(function (i) { return '<button type="button" data-n="' + i + '" role="radio" aria-checked="false" aria-label="' + i + ' sur 5">' + (c[2] ? '♥' : '★') + '</button>'; }).join("") + '</div>';
      }).join("")
      + '<label for="pav-avis-idee">Une idée, une remarque ? <span style="font-weight:400;color:#5d6a66">(facultatif)</span></label>'
      + '<textarea id="pav-avis-idee" maxlength="1500" placeholder="Ce qui vous a gêné, ce qui manque, ce qui vous plaît…"></textarea>'
      + '<label for="pav-avis-contact">Pour une réponse <span style="font-weight:400;color:#5d6a66">(facultatif)</span></label>'
      + '<input id="pav-avis-contact" maxlength="120" placeholder="E-mail ou téléphone" autocomplete="email">'
      + '<input class="piege" name="site_web" tabindex="-1" autocomplete="off" aria-hidden="true">'
      + '<div class="msg" aria-live="polite"></div>'
      + '<div class="act"><button type="button" class="non">Fermer</button><button type="submit" class="ok">Envoyer</button></div>'
      + '<button type="button" class="reduire">' + (tab.classList.contains("mini") ? "Agrandir l\'onglet 💡" : "Réduire l\'onglet 💡 (on peut aussi le glisser)") + '</button></form>';
    document.body.appendChild(fond);
    var f = fond.querySelector("form"), m = fond.querySelector(".msg");
    function fermer() { fond.remove(); tab.focus(); }
    fond.querySelector(".reduire").addEventListener("click", function () { reduire(!tab.classList.contains("mini")); fermer(); });
    fond.addEventListener("click", function (e) { if (e.target === fond) fermer(); });
    fond.querySelector(".non").addEventListener("click", fermer);
    document.addEventListener("keydown", function esc(e) { if (e.key === "Escape" && document.body.contains(fond)) { fermer(); document.removeEventListener("keydown", esc); } });
    notes = {};
    fond.querySelectorAll(".etoiles button").forEach(function (b) {
      b.addEventListener("click", function () {
        var g = b.closest(".etoiles"), n = Number(b.dataset.n);
        notes[g.dataset.c] = n;
        g.querySelectorAll("button").forEach(function (x) { var on = Number(x.dataset.n) <= n; x.classList.toggle("on", on); x.setAttribute("aria-checked", String(Number(x.dataset.n) === n)); });
      });
    });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var idee = fond.querySelector("#pav-avis-idee").value.trim();
      var note = notes[CRITERES[0][0]] || 0;
      if (!Object.keys(notes).length && !idee) { m.style.color = "#B3261E"; m.textContent = "Choisissez une note ou écrivez une idée."; return; }
      var ok = f.querySelector(".ok"); ok.disabled = true; m.style.color = "#5d6a66"; m.textContent = "Envoi…";
      fetch(URL_AVIS, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        page: PAGE, commune: commune, note: note || "", notes: JSON.stringify(notes), idee: idee, contact: fond.querySelector("#pav-avis-contact").value.trim(),
        site_web: f.querySelector(".piege").value, appareil: (navigator.userAgent || "").slice(0, 120) }) })
        .then(function (r) { return r.json().catch(function () { return { ok: r.ok }; }); })
        .then(function (j) {
          if (!j.ok) throw new Error(j.motif || "Envoi impossible pour le moment.");
          ecrire(CLE, String(Date.now())); tab.classList.add("discret"); tab.innerHTML = '<span class="ic" aria-hidden="true">💡</span><span class="lb">Votre avis</span>';
          f.innerHTML = '<h3>Merci !</h3><p>Votre avis a bien été transmis à l\'équipe du projet.</p><div class="act"><button type="button" class="ok">Fermer</button></div>';
          f.querySelector(".ok").addEventListener("click", fermer); notes = {};
        })
        .catch(function (er) { ok.disabled = false; m.style.color = "#B3261E"; m.textContent = er.message || "Envoi impossible pour le moment."; });
    });
    var premier = fond.querySelector(".etoiles button"); if (premier) premier.focus();
  }
  /* Tournée : un appui ouvre l'aide ; une fois l'agent rodé, un choix « Aide » / « Donner mon avis ». */
  tab.addEventListener("click", function () {
    if (VIA_ENCART) return ouvrir();
    prendreCapture();   // l'écran tel qu'il est, avant que le menu ne le couvre (🐞 Signaler un bug, 18/12)
    var fond = document.createElement("div"); fond.className = "pav-avis-fond";
    fond.innerHTML = '<div class="pav-avis" role="dialog" aria-modal="true"><h3>Que voulez-vous faire ?</h3>'
      + '<div class="act" style="flex-direction:column">' + (AVEC_AIDE ? '<button type="button" class="ok" data-c="aide">❓ Obtenir de l\'aide sur ' + (PAGE === "agenda" ? "l\'agenda" : PAGE === "salles" ? "les salles" : "l\'appli") + '</button>' : '')
      + (LISTE_ASTUCES ? '<button type="button" class="ok" data-c="astuces" style="background:#1F6B3A">✨ Toutes les astuces</button>' : '')
      + (CACHE && AVEC_AIDE ? '' : '<button type="button" class="ok" data-c="avis" style="background:#E08A00">💡 Donner mon avis</button>')
      + '<button type="button" class="ok" data-c="bug" style="background:#B3261E">🐞 Signaler un bug</button>'
      + '<button type="button" class="non">Fermer</button></div></div>';
    document.body.appendChild(fond);
    fond.addEventListener("click", function (e) { var b = e.target.closest("button"); if (e.target === fond || (b && b.classList.contains("non"))) { fond.remove(); return; }
      if (b && b.dataset.c) { fond.remove(); if (b.dataset.c === "aide") ouvrirAide(); else if (b.dataset.c === "astuces") toutesAstuces(); else if (b.dataset.c === "bug") ouvrirBug(); else ouvrir(); } });
  });

  /* ── Aide : chatbot limité à l'utilisation de l'appli (n8n → Claude). ── */
  var AIDE_HIST = [];
  function urlAide() {
    try { var c = JSON.parse(lire("pav-config") || "null"); var e = c && c.depot && c.depot.endpoint; if (e && /pav-photo\/?$/.test(e)) return e.replace(/pav-photo(\/?)$/, "pav-aide$1"); } catch (er) {}
    return "https://serveur.mairie-albon.fr/webhook/pav-aide";
  }
  function ouvrirAide() {
    var A = AIDE[PAGE] || AIDE.collecte;
    var fond = document.createElement("div"); fond.className = "pav-avis-fond";
    fond.innerHTML = '<form class="pav-avis pav-aide" role="dialog" aria-modal="true" aria-labelledby="pav-aide-t">'
      + '<h3 id="pav-aide-t"></h3><p class="pav-aide-intro"></p>'
      + '<div class="pav-aide-fil" aria-live="polite"></div>'
      + '<textarea id="pav-aide-q" maxlength="600" style="min-height:64px"></textarea>'
      + '<div class="msg"></div><div class="act"><button type="button" class="non">Fermer</button><button type="submit" class="ok">Envoyer</button></div></form>';
    document.body.appendChild(fond);
    var f = fond.querySelector("form"), fil = fond.querySelector(".pav-aide-fil"), q = fond.querySelector("#pav-aide-q"), m = fond.querySelector(".msg"), ok = fond.querySelector(".ok");
    fond.querySelector("#pav-aide-t").textContent = A.titre; fond.querySelector(".pav-aide-intro").textContent = A.intro; q.placeholder = A.exemple;
    function bulle(t, qui) { var d = document.createElement("div"); d.className = "pav-aide-b " + qui; d.textContent = t; fil.appendChild(d); fil.scrollTop = fil.scrollHeight; return d; }
    if (!AIDE_HIST.length) bulle(A.bonjour, "ia");
    AIDE_HIST.forEach(function (x) { bulle(x.content, x.role === "user" ? "moi" : "ia"); });
    function fermer() { fond.remove(); tab.focus(); }
    fond.addEventListener("click", function (e) { if (e.target === fond) fermer(); });
    fond.querySelector(".non").addEventListener("click", fermer);
    q.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); f.requestSubmit ? f.requestSubmit() : f.dispatchEvent(new Event("submit")); } });
    f.addEventListener("submit", function (e) {
      e.preventDefault(); var t = q.value.trim(); if (!t || ok.disabled) return;
      if (!navigator.onLine) { m.textContent = "Pas de réseau : l'aide a besoin d'une connexion."; return; }
      var cfg = null; try { cfg = JSON.parse(lire("pav-config") || "null"); } catch (er) {}
      bulle(t, "moi"); q.value = ""; m.textContent = ""; ok.disabled = true;
      var att = bulle("…", "ia attente");
      fetch(urlAide(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        commune: (cfg && cfg.commune && cfg.commune.nom) || commune || "", code: lire(A.code) || "", app: A.app,
        version: (document.getElementById("ver") || {}).textContent || "", question: t, historique: AIDE_HIST.slice(-8) }) })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          att.remove();
          if (!j || !j.ok) { bulle((j && j.motif) || "L'aide ne répond pas pour le moment.", "ia"); return; }
          AIDE_HIST.push({ role: "user", content: t }, { role: "assistant", content: j.texte });
          bulle(j.texte, "ia");
        })
        .catch(function () { att.remove(); bulle("L'aide est injoignable pour le moment : réessayez dans un instant.", "ia"); })
        .then(function () { ok.disabled = false; q.focus(); });
    });
    setTimeout(function () { q.focus(); }, 50);
  }

  /* ── 🐞 Signaler un bug (portail le 16/12, toutes les applis le 18/12) : texte + capture de l'écran prise toute seule à l'ouverture du menu
     (html2canvas, chargé seulement à ce moment-là), qu'on peut retirer ou remplacer par une image de la galerie.
     Envoyé à pav-avis avec type « bug » ; n8n range la capture sur Drive et met son lien dans l'onglet Avis. ── */
  var CAPTURE = null, CAPTURE_EN_COURS = null;
  function chargerH2C() {
    if (window.html2canvas) return Promise.resolve(window.html2canvas);
    return new Promise(function (ok, ko) { var s = document.createElement("script"); s.src = BASE + "html2canvas.min.js"; s.onload = function () { ok(window.html2canvas); }; s.onerror = ko; document.head.appendChild(s); });
  }
  function reduireImage(canvas, max) {
    var r = Math.min(1, max / Math.max(canvas.width, canvas.height)), c = document.createElement("canvas");
    c.width = Math.round(canvas.width * r); c.height = Math.round(canvas.height * r);
    c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", .72);
  }
  /* html2canvas ne lit pas les couleurs « color(srgb …) » (color-mix des feuilles de style) : dans la copie
     de la page, on les réécrit en rgba avant la capture (sinon pas de capture dans Collecte, 18/12). */
  function couleursSimples(doc) {
    var vue = doc.defaultView, props = ["color", "background-color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color", "outline-color", "text-decoration-color", "fill", "stroke", "box-shadow", "background-image"];
    var conv = function (v) { return v.replace(/color\(srgb ([\d.e-]+) ([\d.e-]+) ([\d.e-]+)(?: \/ ([\d.e-]+))?\)/g, function (m, r, g, b, a) { var k = function (x) { return Math.round(Math.max(0, Math.min(1, +x)) * 255); }; return "rgba(" + k(r) + "," + k(g) + "," + k(b) + "," + (a === undefined ? 1 : +a) + ")"; })
      .replace(/(?:oklch|oklab|lab|lch|color)\([^)]*\)/g, "rgba(0,0,0,0)"); };
    Array.prototype.forEach.call(doc.querySelectorAll("*"), function (el) {
      var cs = vue.getComputedStyle(el);
      props.forEach(function (p) { var v = cs.getPropertyValue(p); if (v && /(color|oklch|oklab|lab|lch)\(/.test(v)) el.style.setProperty(p, p === "background-image" ? "none" : conv(v), "important"); });
    });
  }
  function prendreCapture() {
    CAPTURE = null;
    CAPTURE_EN_COURS = chargerH2C().then(function (h2c) {
      return h2c(document.body, { x: window.scrollX, y: window.scrollY, width: window.innerWidth, height: window.innerHeight, scale: Math.min(2, window.devicePixelRatio || 1),
        useCORS: true, logging: false, onclone: couleursSimples, backgroundColor: getComputedStyle(document.body).backgroundColor || "#fff",
        ignoreElements: function (el) { return el.classList && (el.classList.contains("pav-avis-tab") || el.classList.contains("pav-avis-fond") || el.classList.contains("pav-astuce") || el.classList.contains("pav-avis-bulle")); } });
    }).then(function (c) { CAPTURE = reduireImage(c, 1280); return CAPTURE; }).catch(function () { return null; });
  }
  function ouvrirBug() {
    var fond = document.createElement("div"); fond.className = "pav-avis-fond";
    fond.innerHTML = '<form class="pav-avis" role="dialog" aria-modal="true" aria-labelledby="pav-bug-t">'
      + '<h3 id="pav-bug-t">🐞 Signaler un bug</h3><p>Qu\'est-ce qui ne marche pas ? La capture de l\'écran part avec votre message.</p>'
      + '<textarea id="pav-bug-txt" maxlength="1500" placeholder="Ex. : le bouton Enregistrer ne fait rien"></textarea>'
      + '<label>Capture de l\'écran</label><div class="pav-bug-cap"><span class="pav-bug-att">Capture en cours…</span></div>'
      + '<div class="pav-bug-act"><button type="button" class="pav-bug-gal">🖼️ Choisir une autre image</button><button type="button" class="pav-bug-ret">Retirer la capture</button></div>'
      + '<input type="file" accept="image/*" hidden class="pav-bug-fich">'
      + '<label for="pav-bug-contact">Pour une réponse <span style="font-weight:400;color:#5d6a66">(facultatif)</span></label>'
      + '<input id="pav-bug-contact" maxlength="120" placeholder="E-mail ou téléphone" autocomplete="email">'
      + '<input class="piege" name="site_web" tabindex="-1" autocomplete="off" aria-hidden="true">'
      + '<div class="msg" aria-live="polite"></div>'
      + '<div class="act"><button type="button" class="non">Fermer</button><button type="submit" class="ok">Envoyer</button></div></form>';
    document.body.appendChild(fond);
    var f = fond.querySelector("form"), m = fond.querySelector(".msg"), zone = fond.querySelector(".pav-bug-cap"), fich = fond.querySelector(".pav-bug-fich");
    var image = null;
    function montrer(u) { image = u || null; zone.innerHTML = u ? '<img alt="Capture de l\'écran" src="' + u + '">' : '<span class="pav-bug-att">Pas de capture</span>'; fond.querySelector(".pav-bug-ret").hidden = !u; }
    (CAPTURE_EN_COURS || Promise.resolve(null)).then(function () { if (document.body.contains(fond) && image === null) montrer(CAPTURE); });
    fond.querySelector(".pav-bug-ret").addEventListener("click", function () { montrer(null); image = ""; });
    fond.querySelector(".pav-bug-gal").addEventListener("click", function () { fich.click(); });
    fich.addEventListener("change", function () {
      var fi = fich.files && fich.files[0]; if (!fi) return;
      var img = new Image(); img.onload = function () { var c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d").drawImage(img, 0, 0); montrer(reduireImage(c, 1280)); URL.revokeObjectURL(img.src); };
      img.src = URL.createObjectURL(fi);
    });
    function fermer() { fond.remove(); tab.focus(); }
    fond.addEventListener("click", function (e) { if (e.target === fond) fermer(); });
    fond.querySelector(".non").addEventListener("click", fermer);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var t = fond.querySelector("#pav-bug-txt").value.trim();
      if (!t && !image) { m.style.color = "#B3261E"; m.textContent = "Décrivez le problème en quelques mots."; return; }
      var ok = f.querySelector(".ok"); ok.disabled = true; m.style.color = "#5d6a66"; m.textContent = "Envoi…";
      var ver = ((document.querySelector(".pied") || {}).textContent || "").match(/version ([\w.-]+)/);
      fetch(URL_AVIS, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        type: "bug", page: PAGE, commune: commune, idee: t, contact: fond.querySelector("#pav-bug-contact").value.trim(), site_web: f.querySelector(".piege").value,
        equipe: "", version: ver ? ver[1] : ((document.getElementById("ver") || {}).textContent || "").trim().slice(0, 40), ecran: window.innerWidth + "x" + window.innerHeight,
        adresse: location.pathname, capture: image || "", appareil: (navigator.userAgent || "").slice(0, 120) }) })
        .then(function (r) { return r.json().catch(function () { return { ok: r.ok }; }); })
        .then(function (j) {
          if (!j.ok) throw new Error(j.motif || "Envoi impossible pour le moment.");
          f.innerHTML = '<h3>Merci !</h3><p>Le bug a bien été transmis à l\'équipe du projet' + (j.capture === false ? " (sans la capture)" : "") + '.</p><div class="act"><button type="button" class="ok">Fermer</button></div>';
          f.querySelector(".ok").addEventListener("click", fermer);
        })
        .catch(function (er) { ok.disabled = false; m.style.color = "#B3261E"; m.textContent = er.message || "Envoi impossible pour le moment."; });
    });
    setTimeout(function () { fond.querySelector("#pav-bug-txt").focus(); }, 50);
  }

  /* Nouvelle version de l'application (version.json, écrit à chaque diffusion) :
     un bandeau propose de mettre à jour. Vérifié chaque minute et au retour sur l'appli. */
  /* (L'agenda a son propre bandeau de mise à jour.) */
  if (PAGE !== "console" && PAGE !== "agenda" && PAGE !== "salles" && !window.__pavMaj) {
    window.__pavMaj = true;
    var versionVue = null, bandeau = false;
    var lireVersion = function () {
      return fetch(BASE + "version.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return j && j.version ? String(j.version) : null; }).catch(function () { return null; });
    };
    var verifier = function () {
      if (bandeau || document.hidden) return;
      lireVersion().then(function (v) {
        if (!v) return;
        if (versionVue === null) { versionVue = v; return; }
        if (v === versionVue) return;
        bandeau = true;
        var b = document.createElement("div");
        b.setAttribute("role", "alert");
        b.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:95;background:#C9752B;color:#fff;padding:14px 16px;font:700 17px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.25);display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap;text-align:center";
        b.innerHTML = '🆕 Nouvelle version de l\'application disponible.<button type="button" style="border:0;border-radius:10px;padding:10px 18px;font:800 16px system-ui,sans-serif;background:#fff;color:#1F3A2E;cursor:pointer">Mettre à jour maintenant</button>';
        b.querySelector("button").addEventListener("click", function () {
          var aller = function () { location.replace(location.pathname + "?maj=" + Date.now() + location.hash); };
          try {
            if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
              navigator.serviceWorker.getRegistration().then(function (reg) { return reg && reg.update(); }).catch(function () {}).then(aller);
              setTimeout(aller, 2500);
              return;
            }
          } catch (e) {}
          aller();
        });
        document.body.appendChild(b);
      });
    };
    verifier();
    setInterval(verifier, 60 * 1000);
    document.addEventListener("visibilitychange", verifier);
    window.addEventListener("focus", verifier);
  }
  if (VIA_ENCART) setTimeout(ouvrir, 400);
})();
