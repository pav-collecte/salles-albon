/* Salles de la commune — planning des salles municipales, pour la personne qui les gère.
   - Même code d'accès que les autres applis de la commune ; le serveur vérifie le droit « Salles »
     coché dans la console (consultation, ou gestion), à chaque appel.
   - Réservations lues et écrites à la demande via n8n (webhook pav-salles), dans le classeur de la commune.
   - La liste des salles est partagée avec l'agenda de la mairie quand la commune a les deux applis.
   - Une colonne par salle (vue Jour), ou les 7 jours (vue Semaine) ; pas de double réservation.
   - Affichage « colonnes » (maquette, par défaut) : une colonne par salle en vue Jour, liste en portrait en vue Semaine.
   - Affichage « chevauchement » (⚙️ Paramètres) : toutes les salles sur la colonne du jour, côte à côte ; grille aussi en portrait.
   - Vue Mois : une case par jour, réservations en étiquettes ; un appui sur le jour ouvre la vue Jour.
   - Journées entières en bandeau « Journée ». */
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const esc = t => String(t == null ? "" : t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const lire = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const ecrire = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} };

  let CONF = {}, CODE = "", SESSION = null, DEMO = false, VERSION = "";
  let DATA = { salles: [], reservations: [], qui: [], demandeurs: [] }, HORS_LIGNE = false, DERNIERE_PANNE = "";
  let VUE = "mois", ONG = "planning", VUE_CHOISIE = false;   // vue à l'ouverture : réglage de la commune (⚙️ Paramètres), mois sinon
  /* Affichage (⚙️ Paramètres) : « colonnes » = une colonne par salle (vue Jour) et liste en portrait (vue Semaine) ;
     « chevauchement » = toutes les salles sur la même colonne du jour, côte à côte quand les horaires se croisent. */
  let MODE = lire("salles-mode") === "chevauchement" ? "chevauchement" : "colonnes";
  let REF = new Date(); REF.setHours(12, 0, 0, 0);
  let VOIR = null;   // élément à ouvrir dès l'entrée (lien « #voir=… »)
  let MASQUE = new Set(); try { MASQUE = new Set(JSON.parse(lire("salles-masquees") || "[]")); } catch {}
  let CHARGE = { du: "", au: "" }, TOUT = null, TOUT_T = 0, TOUT_P = null;   // TOUT : toutes les réservations (bilans, fiches), gardées en mémoire et rafraîchies en arrière-plan
  const P = k => (CONF.salles || CONF.agenda || {})[k];
  const H0 = 7, H1 = 24;
  const COULEURS = ["#2F55C4", "#D9467A", "#E07A2E", "#2E9E86", "#B88A00", "#6B5BA8", "#1F6B3A", "#B3382C", "#3A8DBF", "#7A5230"];

  /* ── Dates ── */
  const p2 = n => String(n).padStart(2, "0");
  const iso = d => d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
  const deIso = s => { const [a, m, j] = String(s).split("-").map(Number); return new Date(a, m - 1, j, 12); };
  const ajJ = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
  const lundi = d => ajJ(d, -((d.getDay() + 6) % 7));
  const minutes = h => { const m = /^(\d{1,2}):(\d{2})/.exec(h || ""); return m ? +m[1] * 60 + +m[2] : 0; };
  const fr = (d, o) => d.toLocaleDateString("fr-FR", o);
  const maj = t => t.charAt(0).toUpperCase() + t.slice(1);
  const JOURS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

  /* Une réservation a-t-elle lieu ce jour-là ? (une fois, chaque semaine, toutes les deux semaines) */
  function aLieu(r, d) {
    const j = iso(d), exc = String(r.exceptions || "").split(",").map(x => x.trim());
    if (r.supprime === "oui" || exc.includes(j)) return false;
    if (r.repetition !== "hebdo" && r.repetition !== "bihebdo") return r.date === j;
    if (j < r.date || (r.repetition_fin && j > r.repetition_fin)) return false;
    return Math.round((deIso(j) - deIso(r.date)) / 864e5) % (r.repetition === "bihebdo" ? 14 : 7) === 0;
  }
  /* ── Dossier de réservation : statut, fiche du demandeur, valorisation ── */
  const STATUTS = [["demande", "📨 Demande"], ["option", "⏳ Pré-réservée"], ["confirmee", "✅ Confirmée"], ["cles_remises", "🔑 Clés remises"], ["terminee", "🏁 Terminée (clés rendues)"], ["soldee", "💶 Soldée"], ["annulee", "✖ Annulée"]];
  const TYPES = [["association", "Association"], ["particulier", "Particulier"], ["entreprise", "Entreprise"], ["ecole", "École"], ["service", "Service municipal"], ["autre", "Autre"]];
  const GRATUITS = ["association", "ecole", "service"];   // facturé 0 € par défaut : la valeur devient un avantage accordé
  const lib = (l, k) => (l.find(x => x[0] === k) || [k, k])[1];
  const statutDe = r => r.statut || (r.option === "oui" ? "option" : "confirmee");
  const provisoire = r => ["demande", "option"].includes(statutDe(r));
  const annulee = r => statutDe(r) === "annulee";
  // Journée fermée par le gestionnaire (21/12 : ménage, préparation entre deux locations) : une réservation « ⛔ Salle fermée »
  // sur toute la journée, confirmée, sans valeur. Le serveur refuse donc tout autre créneau ce jour-là, et la page de demande la montre prise.
  const FERMEE = "⛔ Salle fermée";
  const bloque = r => String((r && r.qui) || "").indexOf(FERMEE) === 0;
  const nomCle = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const ficheDe = r => (DATA.demandeurs || []).find(d => d.id === r.demandeur) || (DATA.demandeurs || []).find(d => nomCle(d.nom) === nomCle(r.qui)) || null;
  const euros = n => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
  const num = v => Number(String(v == null ? "" : v).replace(",", ".")) || 0;
  const saisi = v => v !== undefined && v !== null && String(v).trim() !== "";
  // Valeur locative d'une séance : tarif de la salle × durée (journée entière : tarif journée), plafonnée au tarif journée.
  // Options proposées par chaque salle (⚙️ Paramètres › Salles), et celles retenues dans une réservation (prix du moment gardé).
  const optionsSalle = id => { const o = ((DATA.reglages || {}).options || {})[id]; return Array.isArray(o) ? o : []; };
  const optionsDe = r => { const d = r && r.dos ? r.dos : lireDossier(r); return Array.isArray(d.options) ? d.options : []; };
  const prixOptions = r => optionsDe(r).reduce((t, o) => t + num(o.prix), 0);
  const libOption = o => o.nom + (num(o.prix) ? " (" + euros(o.prix) + ")" : "");
  // Valeur locative d'une séance : tarif de la salle × durée (journée entière : tarif journée), plafonnée au tarif journée, plus les options retenues.
  function valeurAuto(r) {
    if (bloque(r)) return 0;
    const sa = salle(r.salle), th = num(sa.tarif_heure), tj = num(sa.tarif_journee);
    const h = journee(r) ? 0 : Math.max(0, (minutes(r.fin) - minutes(r.debut)) / 60);
    const base = journee(r) ? (tj || th * 8) : th ? (tj ? Math.min(th * h, tj) : th * h) : tj;
    return base + prixOptions(r);
  }
  const valeurDe = r => saisi(r.valeur) ? num(r.valeur) : valeurAuto(r);
  const factureDe = r => saisi(r.facture) ? num(r.facture) : (GRATUITS.includes((ficheDe(r) || {}).type) ? 0 : valeurDe(r));
  /* ── Pièces à fournir : liste réglée par le gestionnaire (⚙️ Paramètres), sinon celle-ci ── */
  const SAUF_SERVICE = ["association", "particulier", "entreprise", "ecole", "autre"];
  const PIECES_DEFAUT = [
    { id: "convention", nom: "Convention signée", types: SAUF_SERVICE, delai: 15 },
    { id: "assurance", nom: "Attestation d'assurance", types: SAUF_SERVICE, delai: 15 },
    { id: "caution", nom: "Chèque de caution", types: ["particulier", "entreprise"], delai: 7 },
    { id: "reglement", nom: "Paiement de la location (chèque)", types: ["particulier"], delai: 7 },
  ];
  // Modèles de la console (réglages communs) : convention type, pièces à fournir, logo de la commune ; la commune les adapte ici.
  const MODELES = () => (DATA.reglages || {}).modeles || {};
  const piecesModele = () => Array.isArray(MODELES().pieces) && MODELES().pieces.length ? MODELES().pieces : PIECES_DEFAUT;
  /* « Règlement de la location » (bordereau papier) = le paiement, à ne pas confondre avec le règlement intérieur (22/12) : affiché « Paiement de la location (chèque) ». */
  const nomPieceClair = p => p && p.id === "reglement" && /^règlement de la location$/i.test(String(p.nom || "").trim()) ? Object.assign({}, p, { nom: "Paiement de la location (chèque)" }) : p;
  const piecesListe = () => (Array.isArray((DATA.reglages || {}).pieces) ? DATA.reglages.pieces : piecesModele()).map(nomPieceClair);
  const lireDossier = r => { if (r && r.dossier && typeof r.dossier === "object") return r.dossier; try { const d = JSON.parse((r && r.dossier) || "{}"); return d && typeof d === "object" ? d : {}; } catch { return {}; } };
  const ETAPES = ["demande", "option", "confirmee", "cles_remises", "terminee", "soldee"];
  // État du dossier : pièces dues (selon le type de demandeur), reçues, en retard (délai avant le jour J dépassé).
  function etatDossier(r, dos) {
    dos = dos || lireDossier(r);
    const fi = ficheDe(r), type = fi ? fi.type : "autre", auj = iso(new Date()), j = r.date;
    const retirees = new Set(dos.retirees || []), recus = dos.pieces || {};
    // Alertes de retard seulement pour les dossiers suivis : réservation faite depuis la mise en service du dossier, ou dossier commencé (pas l'historique repris de Teamup).
    const suivi = !r.id || (r.auteur || "") !== "teamup" || (r.cree_le || "") >= "2026-12-04T16" || Object.keys(dos).some(k => k !== "retirees" && dos[k] && Object.keys(dos[k]).length);
    // Réservation faite tardivement : une pièce ne peut pas être attendue avant l'ouverture du dossier.
    const cree = (r.cree_le || "").slice(0, 10), ouv = /^\d{4}-\d{2}-\d{2}$/.test(cree) && cree <= j ? cree : "";
    const dues = piecesListe().filter(p => !retirees.has(p.id) && (!p.types || !p.types.length || p.types.includes(type)) && (!Array.isArray(p.salles) || !p.salles.length || p.salles.includes(r.salle))).concat((dos.extra || []).map(x => Object.assign({ extra: true }, x)));
    const pieces = dues.map(p => {
      const rc = (recus[p.id] || {}).recu || "", parFiche = p.id === "assurance" && fi && fi.assurance_fin && fi.assurance_fin >= j;
      const du0 = iso(ajJ(deIso(j), -(Number(p.delai) || 0))), du = ouv && du0 < ouv ? ouv : du0, ok = !!rc || !!parFiche;
      const dep = (recus[p.id] || {}).par === "demandeur" && !rc ? (recus[p.id] || {}).depose || "" : "";   // déposée avec le lien, à vérifier
      return { id: p.id, nom: p.nom, delai: Number(p.delai) || 0, extra: !!p.extra, recu: rc, pj: (recus[p.id] || {}).pj || "", parFiche: !!parFiche, du, ok, depose: dep, retard: suivi && !ok && !dep && !annulee(r) && du < auj && j >= auj };
    });
    // 23/12 : documents importés obligatoires pas encore faits (hors ceux portés par une pièce du même nom, déjà comptée)
    const docsObl = (typeof documentsSalle === "function" ? documentsSalle(r.salle) : []).filter(dc => dc.obligatoire && !((dos.docs || {})[dc.id] || {}).fait && !pieces.some(p => memeNom(dc.nom, p.nom)))
      .map(dc => ({ id: "doc:" + dc.id, nom: dc.nom, doc: true, ok: false, du: r.date, delai: 0, recu: "", pj: "", depose: "", retard: false }));
    const aujE = iso(new Date()), edlE = dos.edl || {};
    const edlObl = (typeof edlObligatoire === "function" && edlObligatoire(r.salle)) ? ["entree", "sortie"].filter(sn => !(edlE[sn] || {}).fait && (sn === "entree" ? r.date <= aujE : r.date < aujE))
      .map(sn => ({ id: "edl:" + sn, nom: sn === "entree" ? "État des lieux d'entrée" : "État des lieux de sortie", edl: true, ok: false, du: r.date, delai: 0, recu: "", pj: "", depose: "", retard: false })) : [];
    const manque = pieces.filter(p => !p.ok).concat(docsObl, edlObl);
    const autres = (Array.isArray(dos.deposes) ? dos.deposes : []).filter(x => !x.vu);   // « Autre document » déposé avec le lien, pas encore vu
    // Convention renvoyée signée par le lien de dépôt, pas encore validée (quand la convention n'est pas une pièce demandée)
    const cvd = dos.conv && dos.conv.depose && !dos.conv.fait && !pieces.some(p => p.depose && p.pj === dos.conv.depose.pj) ? dos.conv.depose : null;
    return { pieces, manque, complet: !manque.length, retard: pieces.some(p => p.retard), aVerifier: pieces.filter(p => p.depose).length + autres.length + (cvd ? 1 : 0), autres, convDepose: cvd, dos };
  }
  const convPiece = pieces => pieces.find(p => p.id === "convention") || pieces.find(p => /convention/i.test(p.nom));
  const alerteDossier = r => gestion() && !annulee(r) && r.date >= iso(new Date()) && etatDossier(r).retard ? ` <span class="pj-ind" title="Pièce en retard dans le dossier">⚠️</span>` : "";
  const duJour = (d, sid) => DATA.reservations.filter(r => (!sid || r.salle === sid) && !annulee(r) && aLieu(r, d));
  const salle = id => DATA.salles.find(s => s.id === id) || { id, nom: "Salle supprimée", couleur: "#888" };
  const couleur = s => /^#[0-9a-f]{6}$/i.test(s.couleur || "") ? s.couleur : COULEURS[Math.max(0, DATA.salles.indexOf(s)) % COULEURS.length];
  const VIDES = /^(salle|salles|local|petite|petit|grande|grand|espace|associatif|de|du|des|d'|la|le|l')$/i;
  const initiales = n => { const m = String(n || "?").replace(/[’']/g, "' ").split(/\s+/).filter(Boolean), u = m.filter(x => !VIDES.test(x)); return ((u.length ? u : m).slice(0, 2).map(x => x.charAt(0).toUpperCase()).join("")) || "?"; };
  const pic = s => s.photo ? `<img class="pic" src="${esc(s.photo)}" alt="" style="--c:${couleur(s)}" onerror="var x=document.createElement('span');x.className='pic';x.style.cssText=this.style.cssText;x.textContent=this.dataset.i;this.replaceWith(x)" data-i="${esc(initiales(s.nom))}">`
    : `<span class="pic" style="--c:${couleur(s)}">${esc(initiales(s.nom))}</span>`;
  const gestion = () => !!(SESSION && SESSION.gestion);

  /* ── Serveur ── */
  function endpoint() {
    const a = CONF.salles || {}, d = CONF.depot || {};
    return a.endpoint || (CONF.agenda && CONF.agenda.endpoint ? CONF.agenda.endpoint.replace(/pav-agenda(\/?)$/, "pav-salles$1") : "") || (d.endpoint ? String(d.endpoint).replace(/pav-photo(\/?)$/, "pav-salles$1") : "");
  }
  // progres (facultatif) : fonction appelée avec la part envoyée (0 à 1), pour les fichiers lourds (photos).
  async function api(action, donnees, progres) {
    const corps = Object.assign({ action, code: CODE, commune: (CONF.commune && (CONF.commune.id || CONF.commune.nom)) || "" }, donnees || {});
    if (window.__secoursHL && action !== "lister" && action !== "session") throw new Error("📴 Copie de secours : consultation seulement, rien n'est modifié tant que le serveur ne répond pas.");
    if (DEMO && window.__horsLigne) { const e = new Error("Réseau indisponible : réessayez dans un instant."); e.reseau = true; throw e; }   // essais hors ligne en démonstration
    if (DEMO) { if (progres) for (let i = 1; i <= 4; i++) { await new Promise(ok => setTimeout(ok, 120)); progres(i / 4); }
      const j = await window.PAV_SALLES_DEMO(corps); if (!j || !j.ok) { const e = new Error((j && j.motif) || "Refusé."); e.conflit = j && j.conflit; throw e; } return j; }
    const url = endpoint(); if (!url) throw new Error("Aucun serveur configuré pour les salles de cette commune.");
    // Réponse attendue au plus 25 s (90 s pour un fichier) : au-delà, on considère le réseau comme absent.
    const ms = action === "document-lire" ? 180000 : action === "pj-ajouter" || action === "envoyer-doc" ? 90000 : 25000, panne = delai => { const e = new Error("Réseau indisponible : réessayez dans un instant."); e.reseau = true;
      DERNIERE_PANNE = (delai ? "le serveur n'a pas répondu à temps" : "serveur injoignable") + " (" + new Date().toLocaleTimeString("fr-FR") + ", " + (navigator.onLine ? "le téléphone se dit connecté" : "le téléphone se dit sans réseau") + ")"; return e; };
    let r;
    if (progres) r = await new Promise((ok, ko) => {   // XMLHttpRequest : seul moyen de suivre l'envoi d'un fichier
      const x = new XMLHttpRequest(); x.open("POST", url); x.setRequestHeader("Content-Type", "application/json"); x.timeout = ms;
      x.upload.onprogress = e => { if (e.lengthComputable) progres(Math.min(1, e.loaded / e.total)); };
      x.onload = () => ok({ status: x.status, text: () => Promise.resolve(x.responseText) }); x.onerror = () => ko(panne(false)); x.ontimeout = () => ko(panne(true));
      x.send(JSON.stringify(corps));
    });
    else {
      const ab = new AbortController(), t0 = setTimeout(() => ab.abort(), ms);
      try { r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps), signal: ab.signal }); }
      catch (er) { throw panne(ab.signal.aborted); }
      finally { clearTimeout(t0); }
    }
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    if (r.status === 401 || (r.status === 403 && j && /code|accès/i.test(j.motif || ""))) { const e = new Error((j && j.motif) || "Code refusé."); e.refus = true; throw e; }
    if (!j) throw new Error(r.status >= 500 ? "Le serveur a rencontré une erreur : réessayez plus tard." : "Réponse inattendue du serveur (" + r.status + ").");
    if (j.urgence && !j.ok && DATA && !DATA.urgence) { DATA.urgence = true; bandeauSecours(); }
    if (!j.ok) { const e = new Error(j.motif || "Refusé."); e.conflit = j.conflit; e.urgence = !!j.urgence; throw e; }
    return j;
  }

  /* ── Hors ligne : enregistrements gardés sur l'appareil (IndexedDB), envoyés au retour du réseau ──
     Sert surtout à l'état des lieux fait sur place sans connexion : photos, PDF signé, dossier et envoi par e-mail. */
  const ATTENTE = (() => {
    let db = null, liste = [], enCours = false, lance = false;
    const ouvrir = () => db || (db = new Promise((ok, ko) => {
      const r = indexedDB.open("pav-salles", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("attente", { keyPath: "id" }); r.result.createObjectStore("fichiers", { keyPath: "id" }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
    }));
    const tx = async (magasin, mode, f) => { const d = await ouvrir(); return new Promise((ok, ko) => {
      const t = d.transaction(magasin, mode); let res; const q = f(t.objectStore(magasin)); if (q) q.onsuccess = () => { res = q.result; };
      t.oncomplete = () => ok(res); t.onerror = () => ko(t.error); }); };
    const tout = async () => { try { return ((await tx("attente", "readonly", s => s.getAll())) || []).filter(a => a.code === CODE); } catch { return []; } };
    const versRes = a => Object.assign({}, a.st, { id: a.st.id || a.id, pj: JSON.stringify(a.st.pj || []), dossier: JSON.stringify(a.st.dos || {}), attente: true });
    // Garde la réservation (et ses fichiers locaux) ; si elle était déjà en attente, la remplace.
    async function ajouter(st, envoi) {
      if (window.__secoursHL) throw new Error("📴 Copie de secours : consultation seulement, rien n'est modifié tant que le serveur ne répond pas.");
      const anc = liste.find(a => (st.id && a.st.id === st.id) || a.id === st.id), id = anc ? anc.id : "att-" + Date.now().toString(36);
      for (const p of st.pj.filter(p => p.local)) { const b = (st.locaux || {})[p.id]; if (b) await tx("fichiers", "readwrite", s => s.put({ id: p.id, blob: b, nom: p.nom, type: p.type })); }
      const copie = JSON.parse(JSON.stringify(Object.assign({}, st, { locaux: undefined, apercus: undefined, minis: undefined, id: st.id === id ? "" : st.id })));
      const rec = { id, quand: new Date().toISOString(), code: CODE, st: copie, envoi: envoi || (anc && anc.envoi) || null };
      await tx("attente", "readwrite", s => s.put(rec)); await appliquer(); return versRes(rec);
    }
    const fichier = async id => { try { const f = await tx("fichiers", "readonly", s => s.get(id)); return f && f.blob; } catch { return null; } };
    // Les réservations en attente remplacent leur version chargée, pour que l'écran montre ce qui a été fait.
    async function appliquer() {
      liste = await tout();
      for (const a of liste) { const r = versRes(a), i = DATA.reservations.findIndex(x => x.id === r.id); if (i >= 0) DATA.reservations[i] = r; else DATA.reservations.push(r); }
      badge();
    }
    function badge() {
      const b = $("b-attente"); if (!b) return;
      b.hidden = !liste.length && !HORS_LIGNE;
      b.textContent = liste.length ? "⏳ " + liste.length + " en attente" + (HORS_LIGNE ? " · hors ligne" : "") : "📴 Hors ligne";
      b.classList.toggle("err", liste.some(a => a.erreur));
      b.title = (liste.length ? "Enregistré sur cet appareil, pas encore envoyé : touchez pour envoyer maintenant." : "Le serveur ne répond pas : vous pouvez continuer, l'envoi se fera au retour du réseau. Touchez pour réessayer.") + (DERNIERE_PANNE ? "\nDernière panne : " + DERNIERE_PANNE : "");
    }
    async function synchroniser(auto) {
      if (enCours || DEMO && window.__horsLigne) return; enCours = true;
      let n = 0, err = "";
      try {
        for (const a of await tout()) {
          if (auto && a.erreur) continue;
          const st = a.st; let dj = JSON.stringify(st.dos || {});
          for (const p of (st.pj || []).filter(p => p.local)) {
            const f = await tx("fichiers", "readonly", s => s.get(p.id));
            if (!f) { st.pj = st.pj.filter(x => x.id !== p.id); continue; }
            const j = await api("pj-ajouter", await preparerPj(new File([f.blob], f.nom, { type: f.type })));
            st.pj = st.pj.map(x => x.id === p.id ? j.pj : x); dj = dj.split(p.id).join(j.pj.id); if (a.envoi && a.envoi.pj === p.id) a.envoi.pj = j.pj.id;
            st.dos = JSON.parse(dj); await tx("attente", "readwrite", s => s.put(a)); await tx("fichiers", "readwrite", s => s.delete(p.id));
          }
          st.dos = JSON.parse(dj); st.dossier = st.dos;
          let j;
          try { j = await api("reserver", { reservation: st }); }
          catch (e) { if (e.reseau) throw e; a.erreur = e.message; await tx("attente", "readwrite", s => s.put(a)); err = "Pas envoyé (" + (st.qui || "réservation") + ") : " + e.message; continue; }
          if (a.envoi) try {
            await api("envoyer-doc", { reservation: j.reservation.id, pj: a.envoi.pj, a: a.envoi.a, objet: a.envoi.objet, message: a.envoi.message, couleur: a.envoi.couleur, logo: await logoData() });
            if (a.envoi.sens) { marquerEnvoi(st.dos, a.envoi.sens, a.envoi.a); st.dossier = st.dos; j = await api("reserver", { reservation: Object.assign({}, st, { id: j.reservation.id }) }); }
          } catch (e) { err = "Envoi par e-mail impossible : " + e.message; }
          await tx("attente", "readwrite", s => s.delete(a.id));
          DATA.reservations = DATA.reservations.filter(x => x.id !== (st.id || a.id) && x.id !== j.reservation.id); DATA.reservations.push(j.reservation); majTout(j.reservation); n++;
        }
        if (n) { HORS_LIGNE = false; marquerReseau(); }
      } catch (e) { if (e.reseau) { HORS_LIGNE = true; marquerReseau(); } else err = e.message; }
      enCours = false; await appliquer(); rendre();
      if (n) toast(n > 1 ? n + " enregistrements faits hors ligne sont envoyés." : "L'enregistrement fait hors ligne est envoyé.");
      if (err) toast(err);
    }
    function demarrer() {
      appliquer().then(() => { rendre(); if (liste.length) synchroniser(true); });
      if (lance) return; lance = true;
      addEventListener("online", () => synchroniser(true));
      setInterval(() => { if (liste.length && !document.hidden) synchroniser(true); }, 60000);
      // Hors ligne : on réessaie toutes les 30 s ; dès que le serveur répond, l'appli repasse en ligne d'elle-même.
      setInterval(() => { if (HORS_LIGNE && !document.hidden && SESSION) charger(true); }, 30000);
      const b = $("b-attente"); if (b) b.onclick = () => { if (!liste.length) { toast("Nouvel essai… " + (DERNIERE_PANNE ? "(dernière panne : " + DERNIERE_PANNE + ")" : "")); return charger(true); } liste.forEach(a => { delete a.erreur; }); Promise.all(liste.map(a => tx("attente", "readwrite", s => s.put(a)))).then(() => synchroniser(false)); };
    }
    return { ajouter, fichier, appliquer, synchroniser, demarrer, badge, enAttente: () => liste.length };
  })();
  function marquerReseau() { document.body.classList.toggle("hors-ligne", HORS_LIGNE); ATTENTE.badge(); if (!HORS_LIGNE) bandeauSecours(); }
  /* 🛡️ Bandeau de secours (24/12) : mode urgence (lecture seule décidée par la mairie) ou planning hors ligne (copie de l'appareil). */
  function bandeauSecours(horsLigneDu) {
    let b = document.getElementById("secours-bandeau");
    const t = DATA && DATA.urgence ? "🚨 Mode urgence : l'appli est en lecture seule (décidé par la mairie)." : HORS_LIGNE && horsLigneDu ? "📴 Hors ligne : planning du " + fr(new Date(horsLigneDu), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + ", consultation seulement." : "";
    if (!t) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement("div"); b.id = "secours-bandeau"; b.setAttribute("role", "status"); document.body.prepend(b); }
    b.className = DATA && DATA.urgence ? "urg" : "hl"; b.textContent = t;
  }

  /* ── Code d'accès ── */
  function lireCodeAdresse() {
    try {
      const u = new URL(location.href), h = new URLSearchParams(u.hash.replace(/^#/, ""));
      // « #voir=res:ID:AAAA-MM-JJ » ou « #voir=dem:ID » : ouvrir directement une réservation ou un contact (lien de la console, RGPD).
      const v = h.get("voir"); if (v) { const [t, id, date] = v.split(":"); VOIR = { t, id, date }; h.delete("voir"); }
      const c = h.get("code") || u.searchParams.get("code");
      if (c) ecrire("pav-salles-code", c.trim().toUpperCase());
      if (!c && !v) return;
      u.searchParams.delete("code"); h.delete("code"); const reste = h.toString();
      history.replaceState(null, "", u.pathname + u.search + (reste ? "#" + reste : ""));
    } catch {}
  }
  function iosEcranAccueil() {
    try {
      const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
      if (!ios || navigator.standalone === true || !CODE) return;
      const m = document.querySelector('link[rel="manifest"]'); if (m) m.remove();
      const u = new URL(location.href), h = new URLSearchParams(u.hash.replace(/^#/, ""));
      if (h.get("code") === CODE) return; h.set("code", CODE);
      history.replaceState(null, "", u.pathname + u.search + "#" + h.toString());
    } catch {}
  }
  function ecranCode(texte) {
    $("ecran-salles").hidden = true; $("ecran-code").hidden = false; $("b-param").hidden = true; $("b-cherche").hidden = true; $("onglets").hidden = true; $("b-creer").hidden = true;
    if (texte) $("code-texte").textContent = texte;
    $("code-in").value = ""; setTimeout(() => $("code-in").focus(), 50);
  }
  const gardee = cle => { try { const v = JSON.parse(lire(cle) || "null"); return v && v.code === CODE ? v : null; } catch { return null; } };
  function ouvrirSession(j) {
    SESSION = { id: j.id, nom: j.nom || "", gestion: !!j.gestion };
    ecrire("pav-salles-code", CODE); iosEcranAccueil();
    $("code-msg").textContent = "";
    $("ecran-code").hidden = true; $("ecran-salles").hidden = false; $("onglets").hidden = false; $("b-param").hidden = !SESSION.gestion; $("b-cherche").hidden = false;
    $("t-qui").textContent = (SESSION.id === "admin" ? "Administrateur commun" : SESSION.nom || "") + (SESSION.gestion ? " · gestion des salles" : " · consultation");
  }
  async function entrer(code) {
    CODE = String(code || "").trim().toUpperCase(); if (!CODE) return ecranCode();
    $("code-msg").textContent = "Vérification…"; $("code-msg").className = "msg";
    const m = gardee("pav-salles-session"), g = gardee("pav-salles-donnees");
    if (m) {
      // Ouverture immédiate avec la dernière session et les dernières données de cet appareil ;
      // le code est vérifié et les données rechargées en même temps, en arrière-plan.
      ouvrirSession(m); ONG = "planning";
      if (g) { DATA = g.data; CHARGE = { du: "", au: "" }; await ATTENTE.appliquer(); rendre(); } else CHARGE = { du: "", au: "" };
      const [s] = await Promise.allSettled([api("session"), charger(true)]);
      if (s.status === "fulfilled") {
        const j = s.value; ecrire("pav-salles-session", JSON.stringify({ code: CODE, id: j.id, nom: j.nom || "", gestion: !!j.gestion }));
        if (!!j.gestion !== !!m.gestion || j.nom !== m.nom) { ouvrirSession(j); rendre(); }
      } else if (s.reason && s.reason.refus) {
        ecrire("pav-salles-code", null); ecrire("pav-salles-session", null); oublierTampon(); CODE = ""; SESSION = null;
        ecranCode(); $("code-msg").textContent = s.reason.message; $("code-msg").className = "msg err"; return;
      } else if (s.reason && s.reason.reseau) { HORS_LIGNE = true; marquerReseau(); }
      ATTENTE.demarrer(); ouvrirVoir(); return;
    }
    try {
      let j;
      try { j = await api("session"); ecrire("pav-salles-session", JSON.stringify({ code: CODE, id: j.id, nom: j.nom || "", gestion: !!j.gestion })); }
      catch (e) { throw e; }
      ouvrirSession(j);
      CHARGE = { du: "", au: "" }; ONG = "planning"; await charger(true); ATTENTE.demarrer(); ouvrirVoir();
    } catch (e) {
      if (e.refus) { ecrire("pav-salles-code", null); oublierTampon(); CODE = ""; }
      ecranCode(); $("code-msg").textContent = e.message; $("code-msg").className = "msg err";
    }
  }

  /* Lien direct (console) : réservation ouverte au bon jour, ou contact ouvert dans l'onglet Contacts. */
  async function ouvrirVoir() {
    // Retour depuis la page publique ouverte par « Voir la page des habitants » : on rouvre les réglages des demandes
    try { if (sessionStorage.getItem("pav-salles-retour") === "demandes") { sessionStorage.removeItem("pav-salles-retour"); if (gestion()) { reglagesDemandes(); return; } } } catch {}
    const v = VOIR; VOIR = null; if (!v || !SESSION) return;
    try {
      if (v.t === "dem") {
        if (gestion()) { ONG = "demandeurs"; rendre(); }
        const d = (DATA.demandeurs || []).find(x => x.id === v.id);
        return d ? ficheDemandeur(d) : toast("Contact introuvable (supprimé ou anonymisé ?).");
      }
      if (v.t === "res") {
        if (/^\d{4}-\d{2}-\d{2}$/.test(v.date || "")) { REF = deIso(v.date); VUE = "jour"; VUE_CHOISIE = true; ONG = "planning"; await charger(true); }
        let r = (DATA.reservations || []).find(x => x.id === v.id);
        if (!r && gestion()) { try { await toutes(); } catch {} r = (TOUT || []).find(x => x.id === v.id); }
        return r ? fiche(r, { date: v.date }) : toast("Réservation introuvable (supprimée ?).");
      }
    } catch (e) { toast(e.message); }
  }

  /* ── Chargement ── */
  async function charger(force) {
    /* Trois semaines autour, et tout le mois affiché (points du mini-calendrier). */
    const l = lundi(REF), m0 = lundi(new Date(REF.getFullYear(), REF.getMonth(), 1, 12));
    let du = iso(m0 < ajJ(l, -14) ? m0 : ajJ(l, -14)), au = iso(ajJ(m0, 41) > ajJ(l, 21) ? ajJ(m0, 41) : ajJ(l, 21));
    if (VUE === "mois") { const a0 = iso(new Date()), a30 = iso(ajJ(new Date(), 31)); if (a0 < du) du = a0; if (a30 > au) au = a30; }   // « Prochains » sous le mois
    rendre();
    if (!force && CHARGE.du && du >= CHARGE.du && au <= CHARGE.au) return;
    try {
      const j = await api("lister", { du, au });
      DATA = { salles: j.salles || [], reservations: j.reservations || [], qui: j.qui || [], demandeurs: j.demandeurs || [], reglages: j.reglages || {}, demandes: j.demandes || [], urgence: !!j.urgence }; TOUT_T = 0;
      if (SESSION) SESSION.admin = !!j.admin; window.__secoursHL = false; bandeauSecours(); majDemandes(); if (j.aVerifier) DATA.aVerifier = j.aVerifier; alerteDepots();
      if (!window.__rappelBrouillon) { window.__rappelBrouillon = 1; setTimeout(() => { try { BROUILLON_DOC.lire().then(b => { if (b) toast("📄 « " + (b.doc.nom || "Document") + " » n'est pas encore enregistré : ⚙️ Paramètres → Documents → ↩️ Reprendre."); }); } catch {} }, 1500); }
      if (SESSION && SESSION.gestion) cachetMairie();
      HORS_LIGNE = false; marquerReseau(); await ATTENTE.appliquer();   // les enregistrements en attente restent visibles
      { const v = ((DATA.reglages || {}).defauts || {}).vue; if (!VUE_CHOISIE && v && v !== VUE) { VUE = v; setTimeout(() => charger(), 0); } }
      ecrire("pav-salles-donnees", JSON.stringify({ code: CODE, quand: new Date().toISOString(), du, au, data: DATA }));
      if (gestion() && !TOUT && !TOUT_P) setTimeout(() => toutes().catch(() => {}), 200);   // préchargement : les fiches s'ouvrent ensuite sans attente
      if (SESSION) SESSION.gestion = !!j.gestion;
      CHARGE = { du, au }; rendre();
    } catch (e) {
      if (e.refus) return ecranCode(e.message);
      if (e.reseau) {   // sans réseau : les dernières données chargées sur cet appareil
        HORS_LIGNE = true; marquerReseau();
        let g = null; try { g = JSON.parse(lire("pav-salles-donnees") || "null"); } catch {}
        // 🛡️ Secours : copie complète du planning gardée sur l'appareil (gestionnaire) — toutes les réservations, consultation
        const sc = await SECOURS_LOCAL.lire().catch(() => null);
        if (sc && sc.code === CODE && (!g || g.code !== CODE || sc.quand > g.quand || !DATA.reservations.length)) { DATA = Object.assign({}, (g && g.code === CODE && g.data) || {}, { salles: sc.salles, reservations: sc.reservations, demandeurs: sc.demandeurs, reglages: sc.reglages || {}, qui: [], demandes: [] });
          TOUT = sc.reservations; TOUT_T = Date.now(); CHARGE = { du: "2000-01-01", au: "2100-12-31" }; window.__secoursHL = true; rendre(); bandeauSecours(sc.quand);
          return toast("📴 Hors ligne : planning complet du " + fr(new Date(sc.quand), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + ", en consultation."); }
        if (g && g.code === CODE && (!DATA.reservations.length || force)) { DATA = g.data; CHARGE = { du: g.du, au: g.au }; await ATTENTE.appliquer(); rendre();
          return toast("Hors ligne : données du " + fr(new Date(g.quand), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + ". Vos enregistrements partiront au retour du réseau."); }
      }
      toast(e.message);
    }
  }

  /* ── Rendu ── */
  /* Journée entière (00:00–24:00, reprise Teamup par exemple) : bandeau en tête, jamais un bloc de 24 h. */
  const journee = r => minutes(r.debut) === 0 && (minutes(r.fin) === 0 || minutes(r.fin) >= 23 * 60 + 59);
  const parHeure = (a, b) => (journee(b) - journee(a)) || minutes(a.debut) - minutes(b.debut);
  const ETROIT = matchMedia("(max-width: 640px)");
  // État des lieux fait (gestionnaire) : 📝 à l'entrée, 📝✓ quand la sortie est faite aussi.
  const edlInd = r => { if (!gestion()) return ""; const e = (lireDossier(r).edl || {}), a = (e.entree || {}).fait, b = (e.sortie || {}).fait; return a || b ? ` <span class="pj-ind" title="État des lieux ${b ? "d'entrée et de sortie faits" : "d'entrée fait"}">📝${b ? "✓" : ""}</span>` : ""; };
  const depInd = r => gestion() && !annulee(r) && etatDossier(r).aVerifier ? ` <span class="pj-ind" title="Document déposé par le demandeur, à vérifier">📥</span>` : "";
  const trombone = r => alerteDossier(r) + depInd(r) + edlInd(r) + (pjListe(r).length ? ` <span class="pj-ind" title="${pjListe(r).length} pièce${pjListe(r).length > 1 ? "s" : ""} jointe${pjListe(r).length > 1 ? "s" : ""}">📎</span>` : "");
  const detail = r => [r.objet, r.repetition !== "aucune" ? (r.repetition === "bihebdo" ? "↻ toutes les 2 semaines" : "↻ chaque semaine") : "", provisoire(r) ? lib(STATUTS, statutDe(r)).replace(/^\S+ /, "").toLowerCase() : ""].filter(Boolean).map(esc).join(" · ");
  // Option ou demande (pas encore confirmée) : pointillés et « ? » partout sur le planning, pour voir que le créneau est déjà pris.
  const qOpt = r => provisoire(r) ? `<i class="q-opt" title="${statutDe(r) === "demande" ? "Demande" : "Pré-réservée"} : pas encore confirmée">?</i>` : "";
  function bandeau(r, s, d, avecSalle) {
    return `<button type="button" class="jbande${provisoire(r) ? " opt" : ""}" data-r="${esc(r.id)}" data-d="${d}" style="background-color:${couleur(s)}" title="Journée entière">`
      + `<b>${qOpt(r)}${esc(r.qui)}${trombone(r)}</b>${avecSalle ? `<span>${esc(s.nom)}</span>` : ""}</button>`;
  }
  /* Téléphone en portrait : une carte par salle (jour) ou par jour (semaine), réservations en liste : rien ne se chevauche. */
  function ligne(r, s, d, avecSalle) {
    return `<button type="button" class="ligne" data-r="${esc(r.id)}" data-d="${d}"><span class="h">${journee(r) ? "Journée<br>entière" : esc(r.debut) + "<br>" + esc(r.fin)}</span>`
      + `<span class="c${provisoire(r) ? " opt" : ""}" style="--c:${couleur(s)}"><b>${qOpt(r)}${esc(r.qui)}${trombone(r)}</b>${avecSalle ? `<small class="sal"><i style="background:${couleur(s)}"></i>${esc(s.nom)}</small>` : ""}${detail(r) ? `<small>${detail(r)}</small>` : ""}</span></button>`;
  }
  function liste(cartes) {
    return `<div class="jours">${cartes.map(c => `<section class="jour${c.auj ? " auj" : ""}"><div class="jour-t">${c.tete}`
      + (gestion() ? `<button type="button" class="btn" data-nouv="1" data-d="${c.d}" data-s="${esc(c.s || "")}" aria-label="Réserver">＋</button>` : "") + `</div>`
      + (c.lignes || `<p class="vide">${c.vide}</p>`) + `</section>`).join("")}</div>`;
  }
  /* Sous la vue mois : les prochaines réservations (à partir de maintenant, 30 jours, 8 au plus), comme dans l'agenda. */
  /* 🖨️ Impression de la vue affichée (26/12) : liste par jour des réservations des salles visibles (horaires, salle, demandeur, objet, étape). */
  function imprimerVue() {
    const d0 = VUE === "jour" ? new Date(REF) : VUE === "mois" ? new Date(REF.getFullYear(), REF.getMonth(), 1, 12) : lundi(REF);
    const n = VUE === "jour" ? 1 : VUE === "mois" ? new Date(REF.getFullYear(), REF.getMonth() + 1, 0).getDate() : 7;
    const titre = VUE === "jour" ? maj(fr(REF, { weekday: "long", day: "numeric", month: "long", year: "numeric" })) : VUE === "mois" ? maj(fr(REF, { month: "long", year: "numeric" })) : "Semaine du " + fr(d0, { day: "numeric", month: "long", year: "numeric" });
    const vis = DATA.salles.filter(x => !MASQUE.has(x.id)); let corps = "", total = 0;
    for (let i = 0; i < n; i++) { const d = ajJ(d0, i), l = duJour(d).filter(r => !MASQUE.has(r.salle)).sort(parHeure); if (!l.length && VUE === "mois") continue;
      total += l.length;
      corps += `<h2>${esc(maj(fr(d, { weekday: "long", day: "numeric", month: "long" })))}</h2>` + (l.length ? `<table><tr><th>Horaires</th><th>Salle</th><th>Demandeur</th><th>Objet</th><th>Étape</th></tr>${l.map(r => `<tr><td>${journee(r) ? "Journée" : esc(r.debut || "") + (r.fin ? " – " + esc(r.fin) : "")}</td><td><span class="pt" style="background:${couleur(salle(r.salle))}"></span>${esc(salle(r.salle).nom)}</td><td>${esc(r.qui || "")}</td><td>${esc(r.objet || "")}</td><td>${esc(lib(STATUTS, statutDe(r)).replace(/^\S+ /, "").replace(/ \(.*\)$/, ""))}</td></tr>`).join("")}</table>` : `<p class="vide">Aucune réservation</p>`); }
    const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>${esc("Planning des salles — " + titre)}</title><style>
      body { font: 11pt system-ui, sans-serif; margin: 14mm; color: #111; } h1 { font-size: 16pt; margin: 0 0 2mm; } .sous { color: #555; margin: 0 0 6mm; font-size: 9.5pt; }
      h2 { font-size: 11.5pt; margin: 5mm 0 1.5mm; border-bottom: 1px solid #999; padding-bottom: 1mm; break-after: avoid; } table { width: 100%; border-collapse: collapse; font-size: 9.5pt; table-layout: fixed; } th:nth-child(1) { width: 15%; } th:nth-child(2) { width: 25%; } th:nth-child(3) { width: 26%; } th:nth-child(4) { width: 20%; } th:nth-child(5) { width: 14%; }
      th, td { text-align: left; padding: 1.2mm 2mm; border-bottom: 1px solid #ddd; vertical-align: top; } th { color: #555; font-weight: 600; } tr { break-inside: avoid; }
      .pt { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; -webkit-print-color-adjust: exact; print-color-adjust: exact; } .vide { color: #888; font-size: 9.5pt; margin: 1mm 0; }
      @page { size: A4; margin: 0; }</style></head><body><h1>Planning des salles — ${esc(titre)}</h1>
      <p class="sous">${esc(nomCommune())} · ${esc(vis.map(x => x.nom).join(", ") || "aucune salle")} · ${total} réservation${total > 1 ? "s" : ""} · imprimé le ${esc(fr(new Date(), { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</p>${corps || `<p class="vide">Aucune réservation sur la période.</p>`}</body></html>`;
    const ifr = document.createElement("iframe"); ifr.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0"; document.body.appendChild(ifr);
    const dc = ifr.contentWindow.document; dc.open(); dc.write(html); dc.close();
    setTimeout(() => { try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch { toast("Impression impossible sur cet appareil."); } setTimeout(() => ifr.remove(), 60000); }, 300);
  }
  function prochains() {
    const maint = new Date(), hm = p2(maint.getHours()) + ":" + p2(maint.getMinutes()), occ = [];
    for (let i = 0; i <= 30 && occ.length < 8; i++) {
      const d = ajJ(maint, i), di = iso(d);
      duJour(d).filter(r => !MASQUE.has(r.salle) && (i > 0 || journee(r) || r.fin > hm)).sort(parHeure).forEach(r => occ.push({ r, d, di }));
    }
    const quand = o => maj(fr(o.d, { weekday: "short", day: "numeric", month: "short" })) + (journee(o.r) ? " · journée" : " · " + o.r.debut + "–" + o.r.fin);
    return `<section class="jour prochains"><div class="jour-t"><b>Prochaines réservations</b></div>`
      + (occ.length ? occ.slice(0, 8).map(o => ligne(o.r, salle(o.r.salle), o.di, true).replace(/<span class="h">.*?<\/span>/, `<span class="h">${esc(quand(o))}</span>`)).join("")
        : '<p class="vide">Rien de prévu dans les 30 prochains jours.</p>') + `</section>`;
  }
  function bloc(r, s, extra, avecSalle) {
    const d0 = Math.max(minutes(r.debut), H0 * 60), d1 = Math.min(minutes(r.fin) || 24 * 60, H1 * 60);
    const top = (d0 - H0 * 60) / 60, h = Math.max((d1 - d0) / 60, .45);
    return `<button type="button" class="resa${provisoire(r) ? " opt" : ""}" data-r="${esc(r.id)}" style="${extra || ""}top:calc(${top} * var(--heure));height:calc(${h} * var(--heure) - 2px);background-color:${couleur(s)}">`
      + `<b>${qOpt(r)}${esc(r.qui)}${trombone(r)}</b><span>${esc(r.debut)}–${esc(r.fin)}${r.repetition !== "aucune" ? " ↻" : ""}${provisoire(r) ? " · " + (statutDe(r) === "demande" ? "demande" : "option") : ""}</span>${avecSalle ? `<span>${esc(s.nom)}</span>` : ""}${r.objet ? `<span>${esc(r.objet)}</span>` : ""}</button>`;
  }
  function grille(cols, large) {
    const tpl = `52px repeat(${cols.length}, minmax(${large}px, 1fr))`, auj = new Date();
    const nowTop = (auj.getHours() * 60 + auj.getMinutes() - H0 * 60) / 60;
    const jour = cols.some(c => c.journee) ? `<div class="jrang" style="grid-template-columns:${tpl}"><div class="jlib">Journée</div>${cols.map(c => `<div data-d="${c.d}">${c.journee || ""}</div>`).join("")}</div>` : "";
    return `<div class="grille" style="--larg:${52 + cols.length * large}px"><div class="entete"><div class="tete" style="grid-template-columns:${tpl}"><div></div>${cols.map(c => `<div>${c.tete}</div>`).join("")}</div>${jour}</div>`
      + `<div class="corps" style="grid-template-columns:${tpl}"><div class="heures">${Array.from({ length: H1 - H0 }, (_, i) => `<div>${i ? p2(H0 + i) + ":00" : ""}</div>`).join("")}</div>`
      + cols.map(c => `<div class="col${c.auj ? " auj" : ""}${gestion() ? "" : " lect"}" data-d="${c.d}" data-s="${esc(c.s || "")}" style="height:calc(${H1 - H0} * var(--heure))">${c.blocs}`
        + ((c.auj || c.maint) && nowTop > 0 && nowTop < H1 - H0 ? `<div class="maint" style="top:calc(${nowTop} * var(--heure))"></div>` : "") + `</div>`).join("")
      + `</div></div>`;
  }
  /* ── 📌 Post-it de rappel sur un jour (21/12, sixtine : « poser très simplement un post-it de rappel sur un jour ») ──
   * Un post-it par jour (texte court, salle facultative), visible de tous ; posé, modifié ou retiré par la gestionnaire.
   * Barre jaune au-dessus du planning : post-its du jour, de la semaine ou du mois affiché ; 📌 dans les cases du mois. */
  const POSTITS = () => ((DATA.reglages || {}).postits) || {};
  function barrePostits(lun) {
    let el = $("postits"); if (!el) { el = document.createElement("div"); el.id = "postits"; $("vue").before(el); }
    const p = POSTITS(), d0 = VUE === "jour" ? iso(REF) : VUE === "semaine" ? iso(lun) : iso(new Date(REF.getFullYear(), REF.getMonth(), 1, 12));
    const d1 = VUE === "jour" ? d0 : VUE === "semaine" ? iso(ajJ(lun, 6)) : iso(new Date(REF.getFullYear(), REF.getMonth() + 1, 0, 12));
    const l = Object.keys(p).filter(k => k >= d0 && k <= d1).sort();
    el.className = "postits" + (l.length ? " plein" : "");
    el.innerHTML = l.map(k => `<button type="button" class="postit" data-post="${k}"${gestion() ? "" : " disabled"}><b>📌 ${VUE === "jour" ? "" : esc(maj(fr(deIso(k), { weekday: "short", day: "numeric" }))) + " · "}${p[k].salle ? esc(salle(p[k].salle).nom || "") + " · " : ""}</b>${esc(p[k].texte)}</button>`).join("")
      + (gestion() && !(VUE === "jour" && p[d0]) ? `<button type="button" class="postit-aj" data-post="${VUE === "jour" ? d0 : ""}">📌 ${VUE === "jour" ? "Post-it pour ce jour" : "Post-it"}</button>` : "");
    el.querySelectorAll("[data-post]").forEach(b => b.onclick = () => editerPostit(b.dataset.post || (VUE === "jour" ? d0 : iso(new Date()) >= d0 && iso(new Date()) <= d1 ? iso(new Date()) : d0)));
  }
  function editerPostit(date) {
    if (!gestion()) return;
    const p0 = POSTITS()[date] || {};
    const f = fenetre(`<h2>📌 Post-it de rappel</h2><p class="sous">Un petit mot sur un jour : ménage, clés à préparer, livraison… Visible par tous dans le planning.</p>`
      + `<div class="deux"><label class="champ"><span>Jour</span><input type="date" id="pi-d" value="${esc(date)}"></label><label class="champ"><span>Salle (facultatif)</span><select id="pi-s"><option value="">Toutes</option>${DATA.salles.map(s => `<option value="${esc(s.id)}"${s.id === p0.salle ? " selected" : ""}>${esc(s.nom)}</option>`).join("")}</select></label></div>`
      + `<label class="champ"><span>Rappel</span><textarea id="pi-t" rows="3" maxlength="300" placeholder="Ex. : faire le ménage après le loto, préparer 20 tables">${esc(p0.texte || "")}</textarea></label>`
      + (p0.par ? `<p class="petit">Posé par ${esc(p0.par)} le ${esc(fr(deIso(p0.le), { day: "numeric", month: "long" }))}.</p>` : "")
      + `<div class="msg"></div><div class="actions"><button type="button" class="btn" data-a="x">Annuler</button>${p0.texte ? `<button type="button" class="btn" data-a="sup">Retirer</button>` : ""}<button type="button" class="btn prim" data-a="ok">Enregistrer</button></div>`);
    const q = x => f.querySelector(x), m = q(".msg");
    setTimeout(() => q("#pi-t").focus(), 50);
    const envoyer = async texte => {
      const d = q("#pi-d").value; if (!d) { m.textContent = "Choisissez le jour."; m.className = "msg err"; return; }
      f.querySelectorAll(".actions button").forEach(b => b.disabled = true); m.className = "msg"; m.textContent = "Enregistrement…";
      try {
        if (d !== date && POSTITS()[date]) await api("reglages-dossier", { postit: { date, texte: "" } });   // jour changé : l'ancien est retiré
        const j = await api("reglages-dossier", { postit: { date: d, texte, salle: q("#pi-s").value } });
        DATA.reglages = Object.assign({}, DATA.reglages, { postits: j.postits || {} }); f.fermer(); rendre();
        toast(texte ? "📌 Post-it posé." : "Post-it retiré.");
      } catch (e) { f.querySelectorAll(".actions button").forEach(b => b.disabled = false); m.className = "msg err"; m.textContent = e.reseau ? "Pas de réseau : réessayez dans un instant." : e.message; }
    };
    q('[data-a="x"]').onclick = f.fermer;
    q('[data-a="ok"]').onclick = () => { const t = q("#pi-t").value.trim(); if (!t) { m.textContent = "Écrivez le rappel (ou « Retirer »)."; m.className = "msg err"; return; } envoyer(t); };
    const sp = q('[data-a="sup"]'); if (sp) sp.onclick = () => envoyer("");
  }
  function rendre() {
    document.querySelectorAll("[data-ong]").forEach(b => b.classList.toggle("on", b.dataset.ong === ONG));
    document.querySelectorAll("[data-ong-g]").forEach(b => { b.hidden = !gestion(); });
    document.querySelectorAll("[data-ong-c]").forEach(b => { b.hidden = gestion(); });
    if (!gestion() && (ONG === "demandeurs" || ONG === "bilan" || ONG === "dossiers")) ONG = "planning";
    if (gestion() && ONG === "salles") ONG = "planning";
    $("b-creer").hidden = !gestion() || ONG === "bilan";
    $("b-creer").setAttribute("aria-label", ONG === "demandeurs" ? "Créer un contact" : "Créer une réservation");
    $("planning").hidden = ONG !== "planning"; $("liste-salles").hidden = ONG !== "salles"; $("liste-dem").hidden = ONG !== "demandeurs"; $("bilan").hidden = ONG !== "bilan"; $("suivi-dos").hidden = ONG !== "dossiers";
    if (ONG === "dossiers") return rendreDossiers();
    if (ONG === "salles") return rendreSalles();
    if (ONG === "demandeurs") return rendreDemandeurs();
    if (ONG === "bilan") return rendreBilan();
    document.querySelectorAll("[data-vue]").forEach(b => b.classList.toggle("on", b.dataset.vue === VUE));
    const l = lundi(REF), aujIso = iso(new Date());
    $("periode").textContent = VUE === "jour" ? maj(fr(REF, { weekday: "long", day: "numeric", month: "long" })) : VUE === "mois" ? maj(fr(REF, { month: "long", year: "numeric" })) : "Semaine du " + fr(l, { day: "numeric", month: "long" });
    barrePostits(l);
    const vis = DATA.salles.filter(s => !MASQUE.has(s.id));
    $("puces").innerHTML = DATA.salles.length > 1 ? DATA.salles.map(s => `<button type="button" class="puce${MASQUE.has(s.id) ? " off" : ""}" data-masque="${esc(s.id)}" aria-pressed="${!MASQUE.has(s.id)}">${pic(s)}${esc(s.nom)}</button>`).join("") : "";
    // 25/12 : actions par salle sur l'écran d'accueil (gestionnaire) : imprimer ou envoyer un dossier signé
    { let ba = document.getElementById("act-salles"); if (!ba) { ba = document.createElement("div"); ba.id = "act-salles"; ba.className = "act-salles"; $("puces").after(ba); }
      ba.hidden = !gestion() || !DATA.salles.length;
      if (!ba.hidden && !ba.firstChild) { ba.innerHTML = `<button type="button" class="btn">🗂️ Dossier vierge signé : imprimer ou envoyer</button>`; ba.firstChild.onclick = () => dossiersSignes(); } }
    // 26/12 : en bas de chaque vue (jour, semaine, mois), imprimer ce qui est affiché
    { let bi = document.getElementById("imp-vue"); if (!bi) { bi = document.createElement("div"); bi.id = "imp-vue"; bi.className = "imp-vue"; $("vue").after(bi); bi.innerHTML = `<button type="button" class="btn">🖨️ Imprimer cette vue</button>`; bi.firstChild.onclick = () => imprimerVue(); }
      bi.hidden = !DATA.salles.length; bi.firstChild.textContent = "🖨️ Imprimer " + (VUE === "jour" ? "cette journée" : VUE === "mois" ? "ce mois" : "cette semaine"); }
    if (!DATA.salles.length) { $("vue").innerHTML = `<p class="vide">Aucune salle pour l'instant.${gestion() ? " Ajoutez-les dans ⚙️ Paramètres › Salles." : ""}</p>`; return; }
    /* Téléphone en portrait, vue Semaine : 7 colonnes seraient trop étroites (réservations serrées côte à côte) → une carte par jour. */
    /* Vue Mois : une case par jour, les réservations en étiquettes (heure + qui, couleur de la salle) ;
       un appui sur une réservation l'ouvre, sur le jour ouvre la vue Jour. Téléphone : des traits de couleur. */
    if (VUE === "mois") {
      const m0 = new Date(REF.getFullYear(), REF.getMonth(), 1, 12), debut = lundi(m0), max = 3;
      let h = `<div class="mois">` + ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"].map(j => `<div class="jt petit">${j}</div>`).join("");
      for (let i = 0; i < 42; i++) {
        const d = ajJ(debut, i); if (i === 35 && d.getMonth() !== m0.getMonth()) break;
        const di = iso(d), l2 = duJour(d).filter(r => !MASQUE.has(r.salle)).sort(parHeure);
        h += `<div class="j${d.getMonth() !== m0.getMonth() ? " hors" : ""}${di === aujIso ? " auj" : ""}" data-mj="${di}" title="${esc(fr(d, { weekday: "long", day: "numeric", month: "long" }))} : ${l2.length} réservation${l2.length > 1 ? "s" : ""}"><span class="n">${d.getDate()}</span>${l2.some(r => pjListe(r).length) ? '<span class="jpj" title="Pièce jointe">📎</span>' : ""}${POSTITS()[di] ? `<span class="jpost" title="📌 ${esc(POSTITS()[di].texte)}">📌</span>` : ""}${l2.some(bloque) ? `<span class="jferme" title="Salle fermée : ${esc(l2.filter(bloque).map(r => salle(r.salle).nom).join(", "))}">⛔</span>` : ""}`
          + l2.slice(0, max).map(r => { const sa = salle(r.salle); return `<button type="button" class="ev${provisoire(r) ? " opt" : ""}${bloque(r) ? " ferme" : ""}" data-r="${esc(r.id)}" data-d="${di}" style="--c:${couleur(sa)}" title="${esc(r.qui + " — " + sa.nom + (journee(r) ? " (journée entière)" : " " + r.debut + "–" + r.fin))}">${pjListe(r).length ? '<span class="pj-ind">📎</span>' : ""}<b>${journee(r) ? "Jour" : esc(r.debut)}</b>${qOpt(r)}${esc(r.qui)}</button>`; }).join("")
          + (l2.length > max ? `<span class="plus">+${l2.length - max}</span>` : "") + `</div>`;
      }
      $("vue").innerHTML = h + `</div>` + prochains();
      return;
    }
    /* Une colonne de jour, toutes salles confondues : réservations côte à côte quand elles se croisent. */
    const colDuJour = (d, tete) => {
      const tout = duJour(d).filter(r => !MASQUE.has(r.salle)), liste = tout.filter(r => !journee(r)).sort((a, b) => minutes(a.debut) - minutes(b.debut));
      return { d: iso(d), auj: VUE === "semaine" && iso(d) === aujIso, maint: iso(d) === aujIso, tete,
        journee: tout.filter(journee).map(r => bandeau(r, salle(r.salle), iso(d), true)).join(""),
        blocs: liste.map(r => { const lot = liste.filter(o => minutes(o.debut) < minutes(r.fin) && minutes(o.fin) > minutes(r.debut)), n = lot.length, k = lot.indexOf(r);
          return bloc(r, salle(r.salle), n > 1 ? `left:calc(${k} * 100% / ${n} + 2px);right:auto;width:calc(100% / ${n} - 4px);` : "", true); }).join("") };
    };
    if (ETROIT.matches && VUE === "semaine" && MODE === "colonnes") {
      $("vue").innerHTML = liste(Array.from({ length: 7 }, (_, i) => {
        const d = ajJ(l, i), l2 = duJour(d).filter(r => !MASQUE.has(r.salle)).sort(parHeure);
        return { d: iso(d), auj: iso(d) === aujIso, tete: `<b>${esc(maj(fr(d, { weekday: "long", day: "numeric", month: "long" })))}</b>`,
          lignes: l2.map(r => ligne(r, salle(r.salle), iso(d), true)).join(""), vide: "Aucune réservation" };
      }));
      return;
    }
    if (VUE === "jour" && MODE === "chevauchement") {
      $("vue").innerHTML = grille([colDuJour(REF, `${esc(maj(fr(REF, { weekday: "long", day: "numeric", month: "long" })))}`)], 200);
    } else if (VUE === "jour") {
      const d = iso(REF);
      $("vue").innerHTML = grille(vis.map(s => { const l2 = duJour(REF, s.id);
        return { d, s: s.id, auj: false, maint: d === aujIso, tete: `${pic(s)}${esc(s.nom)}`,   // fond blanc : toutes les colonnes sont le même jour
          journee: l2.filter(journee).map(r => bandeau(r, s, d)).join(""), blocs: l2.filter(r => !journee(r)).map(r => bloc(r, s)).join("") }; }), 118);
    } else {
      $("vue").innerHTML = grille(Array.from({ length: 7 }, (_, i) => { const d = ajJ(l, i); return colDuJour(d, `${JOURS[d.getDay()]} <b style="font-size:1.05rem">${d.getDate()}</b>`); }), 96);
    }
    ajusterGrille();
    const g = document.querySelector(".grille"); if (g && !g.dataset.vu) { g.dataset.vu = 1; g.scrollTop = (8 - H0) * parseFloat(getComputedStyle(g).getPropertyValue("--heure") || 52) - 12; }   // « 08:00 » lisible sous l'en-tête
  }
  /* La grille tient dans l'écran : un seul défilement (celui de la grille), la page ne bouge pas,
     l'en-tête des jours ne passe pas sous la barre du haut. */
  function ajusterGrille() {
    const g = document.querySelector(".grille"); if (!g) return;
    if (window.scrollY) window.scrollTo(0, 0);   // retour en haut (venant d'une liste défilée)
    const h = (window.visualViewport ? visualViewport.height : innerHeight) - g.getBoundingClientRect().top - 10;
    g.style.maxHeight = Math.max(260, Math.floor(h)) + "px";
  }
  addEventListener("resize", () => { if (ONG === "planning") ajusterGrille(); });
  if (window.visualViewport) visualViewport.addEventListener("resize", () => { if (ONG === "planning") ajusterGrille(); });
  function rendreSalles() {
    $("liste-salles").innerHTML = `<div class="cartes">${DATA.salles.map(s => `<article class="carte" style="--c:${couleur(s)}"><div class="ban">${pic(s)}</div><div class="in">
      <h3>${esc(s.nom)}</h3>${s.lieu ? `<div class="sous" style="margin:0">${esc(s.lieu)}</div>` : ""}
      <span class="badge ${s.louable === "oui" || s.louable === "asso" ? "oui" : "non"}">${s.louable === "oui" ? "Louable" : s.louable === "asso" ? "Associations seulement" : "Non louable"}</span>
      ${s.capacite ? `<div>${esc(s.capacite)}</div>` : ""}${num(s.tarif_heure) || num(s.tarif_journee) ? `<div class="sous" style="margin:0">💶 ${[num(s.tarif_heure) ? euros(s.tarif_heure) + "/h" : "", num(s.tarif_journee) ? euros(s.tarif_journee) + " forfait" : ""].filter(Boolean).join(" · ")}</div>` : ""}${s.description ? `<div class="sous" style="margin:0">${esc(s.description)}</div>` : ""}
      ${s.equipements ? `<div class="tags">${s.equipements.split(/[;,]/).map(x => x.trim()).filter(Boolean).map(x => `<span class="tag">${esc(x)}</span>`).join("")}</div>` : ""}
      ${gestion() ? `<div class="actions" style="margin-top:auto"><button type="button" class="btn" data-sedit="${esc(s.id)}">Modifier</button></div>` : ""}</div></article>`).join("")}
      ${gestion() ? `<button type="button" class="carte" data-sedit="" style="align-items:center;justify-content:center;min-height:200px;border-style:dashed;font-weight:600;color:var(--muted)">+ Ajouter une salle</button>` : ""}</div>`
      + (DATA.salles.length || gestion() ? "" : `<p class="vide">Aucune salle pour l'instant.</p>`);
  }

  /* ── Toutes les réservations (pour les fiches et les bilans), chargées une fois à la demande ── */
  // Réponse immédiate si l'historique est déjà en mémoire ; s'il date de plus d'une minute, on le rafraîchit en arrière-plan (puis apres() redessine).
  function chargerTout() {
    if (!TOUT_P) TOUT_P = api("lister", { du: "2000-01-01", au: "2100-12-31" }).then(j => { TOUT = j.reservations || []; TOUT_T = Date.now(); if (j.demandeurs) DATA.demandeurs = j.demandeurs; alerteDepots();
      if (j.gestion) try { SECOURS_LOCAL.garder({ code: CODE, quand: new Date().toISOString(), salles: j.salles || [], reservations: TOUT, demandeurs: j.demandeurs || [], reglages: j.reglages || {} }); } catch {}
      return TOUT; }).finally(() => { TOUT_P = null; });
    return TOUT_P;
  }
  /* Documents déposés par les demandeurs (lien de dépôt) à vérifier : bandeau à l'ouverture et pastille sur l'onglet Dossiers. */
  let DEP_VU = 0;
  /* Documents déposés à vérifier, pour toutes les réservations : l'historique complet s'il est chargé, sinon la liste
     « aVerifier » renvoyée dès le premier chargement (bandeau affiché sans attendre l'historique). */
  function resasAVerifier() {
    if (TOUT) return TOUT;
    const m = new Map((DATA.reservations || []).map(r => [r.id, r])); (DATA.aVerifier || []).forEach(r => { if (!m.has(r.id)) m.set(r.id, r); });
    return [...m.values()];
  }
  function docsDeposes(r) {
    const e = etatDossier(r), pjs = pjListe(r), nomPj = id => (pjs.find(f => f.id === id) || {}).nom || "", cv = e.dos.conv || {}, l = [];
    e.pieces.filter(p => p.depose).forEach(p => { const conv = cv.depose && p.pj === cv.depose.pj; l.push({ r, sorte: conv ? "conv" : "piece", piece: p.id, pj: p.pj, type: conv ? "Convention signée" : p.nom, fichier: nomPj(p.pj), le: p.depose }); });
    if (e.convDepose && !l.some(d => d.pj === e.convDepose.pj)) l.push({ r, sorte: "conv", pj: e.convDepose.pj, type: "Convention signée", fichier: nomPj(e.convDepose.pj), le: e.convDepose.le });
    e.autres.forEach(a => l.push({ r, sorte: "autre", pj: a.pj, type: "Autre document", fichier: nomPj(a.pj), le: a.le }));
    return l;
  }
  /* 22/12 : bandeau simplifié — une ligne par document, un seul bouton « 🔍 Vérifier » qui ouvre la même fenêtre que depuis le dossier. */
  function alerteDepots() {
    if (!gestion() || (!TOUT && !DATA.reservations)) return;
    const docs = []; resasAVerifier().filter(r => !annulee(r)).forEach(r => docs.push(...docsDeposes(r)));
    const n = docs.length;
    const ong = document.querySelector('[data-ong="dossiers"]');
    if (ong) { let p = ong.querySelector(".pastille"); if (!n) { if (p) p.remove(); } else { if (!p) { p = document.createElement("span"); p.className = "pastille"; ong.appendChild(p); } p.textContent = n; p.title = n + " document" + (n > 1 ? "s" : "") + " déposé" + (n > 1 ? "s" : "") + " à vérifier"; } }
    let b = document.getElementById("alerte-dep");
    if (!n) { if (b) b.remove(); return; }
    if (n <= DEP_VU && !b) return;   // déjà fermé pour cette session, rien de nouveau
    if (!b) { b = document.createElement("div"); b.id = "alerte-dep"; b.className = "alerte-dep"; b.setAttribute("role", "status"); const h = document.querySelector("header") || document.body.firstChild; h.parentNode.insertBefore(b, h.nextSibling); }
    docs.sort((a, c) => String(c.le || "").localeCompare(String(a.le || "")));
    const MAX = 5;
    b.innerHTML = `<span>📥 <b>${n} document${n > 1 ? "s" : ""} déposé${n > 1 ? "s" : ""}</b>, à vérifier :<ul class="alerte-l">${docs.slice(0, MAX).map((d, i) =>
        `<li><div><b>${esc(d.r.qui)}</b> — ${esc(d.type)} <small>· réservation du ${esc(fr(deIso(d.r.date), { day: "numeric", month: "short" }))}</small></div><button type="button" class="dp-doc dep-ok" data-dver="${i}">🔍 Vérifier</button></li>`).join("")}`
      + `${n > MAX ? `<li>… et ${n - MAX} autre${n > MAX + 1 ? "s" : ""} (onglet Dossiers)</li>` : ""}</ul></span>`
      + `<button type="button" class="lien" data-a="fermer" aria-label="Fermer">✕</button>`;
    b.querySelector('[data-a="fermer"]').onclick = () => { DEP_VU = n; b.remove(); };
    b.querySelectorAll("[data-dver]").forEach(x => x.onclick = () => { const d = docs[+x.dataset.dver]; verifierDepot(d.r, d.pj || "", null, d); });
  }
  /* Range un document déposé dans un dossier (objet modifié sur place). v : "conv", "vu" (garder comme autre document) ou l'id d'une pièce. */
  function appliquerRangement(r, dos, pj, v, le) {
    dos.deposes = (dos.deposes || []).map(x => x.pj === pj ? Object.assign({}, x, { vu: le }) : x);
    if (v === "vu") return;
    dos.pieces = dos.pieces || {};
    if (v === "conv") { dos.conv = Object.assign({}, dos.conv, { pj, fait: le, mode: "papier" }); const pc = convPiece(etatDossier(r, dos).pieces); if (pc) dos.pieces[pc.id] = Object.assign({}, dos.pieces[pc.id], { recu: le, pj }); }
    else dos.pieces[v] = Object.assign({}, dos.pieces[v], { recu: le, pj });
  }
  /* Impression d'un document joint : image dans une page A4 ; PDF imprimé directement (ordinateur) ou ouvert pour l'imprimer (téléphone). */
  async function imprimerPj(r, p) {
    const jg = jaugeOuverture(p.nom, p.taille); let j;
    try { j = await api("pj-lire", { reservation: r.id, pj: p.id }); jg.fin(true); } catch (e) { jg.fin(false); throw e; }
    const bin = atob(j.contenu64), oct = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) oct[i] = bin.charCodeAt(i);
    const type = typePj(j.type || p.type, p.nom), url = URL.createObjectURL(new Blob([oct], { type }));
    const fr0 = document.createElement("iframe"); fr0.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
    if (/^image\//.test(type)) {
      document.body.appendChild(fr0); const doc = fr0.contentDocument; doc.open();
      doc.write(`<!doctype html><title>${esc(p.nom)}</title><style>@page{size:A4;margin:10mm}body{margin:0}img{max-width:100%;max-height:277mm;display:block;margin:auto}</style><img src="${url}">`); doc.close();
      fr0.contentWindow.onload = null; setTimeout(() => { try { fr0.contentWindow.focus(); fr0.contentWindow.print(); } catch (e) { toast(e.message); } setTimeout(() => { fr0.remove(); URL.revokeObjectURL(url); }, 60000); }, 500);
    } else if (matchMedia("(min-width: 700px)").matches) {
      fr0.src = url; fr0.onload = () => setTimeout(() => { try { fr0.contentWindow.focus(); fr0.contentWindow.print(); } catch { window.open(url, "_blank"); } setTimeout(() => { fr0.remove(); URL.revokeObjectURL(url); }, 60000); }, 300);
      document.body.appendChild(fr0);
    } else { const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener"; a.download = p.nom; document.body.appendChild(a); a.click(); a.remove(); toast("Document ouvert : imprimez-le depuis le lecteur (⋮ → Imprimer)."); setTimeout(() => URL.revokeObjectURL(url), 120000); }
  }
  /* 22/12 : UN seul endroit pour vérifier un document déposé — depuis le bandeau comme depuis le dossier.
     On voit le document, on dit ce que c'est, on valide : c'est enregistré dans le dossier numérique, puis on propose une copie papier pour le classeur.
     surFiche(appliquer) : la réservation est ouverte ; appliquer(dos) reporte le rangement dans la fiche à l'écran. */
  async function verifierDepot(r0, pj, surFiche, d1) {
    const r = (TOUT || []).find(x => x.id === r0.id) || (DATA.reservations || []).find(x => x.id === r0.id) || (DATA.aVerifier || []).find(x => x.id === r0.id) || r0;
    const d = docsDeposes(r).find(x => d1 && d1.piece ? x.piece === d1.piece : x.pj === pj), p0 = pjListe(r).find(x => x.id === pj);
    if (!d) return toast("Ce document a déjà été vérifié.");
    const p = p0 || { id: pj, nom: d.fichier || d.type, type: "" };
    const e = etatDossier(r), cv = e.dos.conv || {}, image = /^image\//.test(p.type || "") && !/heic/i.test(p.type || ""), pdf = /pdf/i.test(p.type || "") || /\.pdf$/i.test(p.nom);
    const choix = [(!cv.fait || d.sorte === "conv") ? `<option value="conv"${d.sorte === "conv" ? " selected" : ""}>Convention signée</option>` : ""]
      .concat(e.pieces.filter(x => !x.ok || x.id === d.piece).filter(x => x !== convPiece(e.pieces) || d.sorte !== "conv").map(x => `<option value="${esc(x.id)}"${d.sorte === "piece" && x.id === d.piece ? " selected" : ""}>${esc(x.nom)}</option>`))
      .concat(`<option value="vu">Autre document (le garder tel quel)</option>`).join("");
    const f = fenetre(`<h2>📥 Document déposé par ${esc(r.qui)}</h2>`
      + `<p class="sous">${esc(p.nom)} · réservation du ${esc(fr(deIso(r.date), { day: "numeric", month: "long" }))}${d.le ? " · déposé le " + esc(fr(deIso(String(d.le).slice(0, 10)), { day: "numeric", month: "short" })) : ""}</p>`
      + `<div id="vd-ap" class="vd-ap"><p class="petit">⏳ Ouverture du document…</p></div>`
      + `<div id="vd-c"><label class="vd-l">Ce document, c'est :<select id="vd-t">${d.sorte === "autre" ? `<option value="">— choisir —</option>` : ""}${choix}</select></label>`
      + `<p class="petit">En validant, il est rangé dans le dossier numérique de la réservation${d.sorte === "autre" ? "" : " et la pièce est cochée"}.</p>`
      + `<div class="actions"><button type="button" class="btn" data-a="fermer">Plus tard</button>${surFiche ? "" : `<button type="button" class="btn" data-a="dos">📂 Réservation</button>`}<button type="button" class="btn prim" data-a="ok"${d.sorte === "autre" ? " disabled" : ""}>✅ Valider</button></div></div>`);
    const q = s => f.querySelector(s); let url = "";
    q('[data-a="fermer"]').onclick = () => f.fermer();
    if (q('[data-a="dos"]')) q('[data-a="dos"]').onclick = () => { f.fermer(); fiche(r, { date: r.date }); };
    q("#vd-t").onchange = () => { q('[data-a="ok"]').disabled = !q("#vd-t").value; };
    if (!p0 || !pj) q("#vd-ap").innerHTML = `<p class="petit">Document non joint à la réservation : vérifiez-le sur le Drive, puis validez.</p>`;
    else api("pj-lire", { reservation: r.id, pj }).then(j => {
      const bin = atob(j.contenu64), oct = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) oct[i] = bin.charCodeAt(i);
      url = URL.createObjectURL(new Blob([oct], { type: typePj(j.type || p.type, p.nom) }));
      q("#vd-ap").innerHTML = image ? `<img src="${url}" alt="Document déposé">`
        : pdf ? `<div class="pdf-z"><p class="petit">⏳ Ouverture du document…</p></div>`
        : `<a class="btn" href="${url}" target="_blank" rel="noopener">📄 Ouvrir le document</a>`;
      if (pdf) rendrePdf(url, q("#vd-ap .pdf-z")).catch(er => { q("#vd-ap").innerHTML = `<p class="msg err">${esc(er.message)}</p><a class="btn" href="${url}" target="_blank" rel="noopener">📄 Ouvrir le document</a>`; });
    }).catch(er => { q("#vd-ap").innerHTML = `<p class="msg err">${esc(er.message)}</p>`; });
    const fermer0 = f.fermer; f.fermer = () => { fermer0(); if (url) setTimeout(() => URL.revokeObjectURL(url), 60000); };
    q('[data-a="ok"]').onclick = async () => {
      const v = q("#vd-t").value; if (!v) return;
      const le = iso(new Date()), dos = JSON.parse(JSON.stringify(lireDossier(r))); appliquerRangement(r, dos, pj, v, le);
      const bt = q('[data-a="ok"]'); bt.disabled = true; bt.textContent = "⏳ Enregistrement…";
      try {
        const j = await api("reserver", { reservation: Object.assign({}, r, { dossier: dos }) }); majTout(j.reservation);
        if (surFiche) surFiche(x => appliquerRangement(r, x, pj, v, le)); else rendre();
      } catch (er) { bt.disabled = false; bt.textContent = "✅ Valider"; return toast("Pas enregistré : " + er.message); }
      const quoi = v === "conv" ? "La convention signée" : v === "vu" ? "Le document" : "La pièce « " + (e.pieces.find(x => x.id === v) || {}).nom + " »";
      q("#vd-c").innerHTML = `<p class="msg ok">✅ <b>C'est enregistré.</b> ${esc(quoi)} est rangé${v !== "vu" ? "e" : ""} dans le dossier de ${esc(r.qui)}. Le document est sauvegardé numériquement et reste consultable à tout moment depuis la réservation.</p>`
        + `<p>Besoin d'un exemplaire papier pour le classeur de la mairie ?</p>`
        + `<div class="actions"><button type="button" class="btn" data-a="imp">🖨️ Imprimer une copie</button><button type="button" class="btn prim" data-a="fin">Terminé</button></div>`;
      q('[data-a="fin"]').onclick = () => f.fermer();
      q('[data-a="imp"]').onclick = async ev => { const b2 = ev.currentTarget; b2.disabled = true; try { if (!p0) throw new Error("Document non joint : rien à imprimer."); await imprimerPj(j0(), p); } catch (er) { toast(er.message); } b2.disabled = false; };
      const j0 = () => (TOUT || []).find(x => x.id === r.id) || r;
    };
  }
  // Appli ouverte : nouveaux dépôts vérifiés toutes les 5 minutes (fenêtre visible seulement).
  setInterval(() => { if (gestion() && TOUT && !document.hidden && !HORS_LIGNE) chargerTout().catch(() => {}); }, 300000);
  /* 🗂️ Dossier vierge par salle (25/12, demande de Laurent) : les documents de la salle, signés (tampon) par la mairie,
     à imprimer pour être remplis sur papier ou à partager par e-mail. Un demandeur peut y être rattaché (pré-remplissage) ;
     s'il n'existe pas, sa fiche contact est créée. */
  let DS_SALLE = "";
  const tamponDataUrl = async () => { await cachetMairie().catch(() => null); if (!CACHET_IMG) return "";
    const cv = document.createElement("canvas"); cv.width = 944; cv.height = 324; const g = cv.getContext("2d"), h = cv.height * .94, k = h / CACHET_IMG.height, w = CACHET_IMG.width * k;
    g.translate(cv.width * .62, cv.height / 2); g.rotate(-.1); g.globalAlpha = .93; g.drawImage(CACHET_IMG, -w / 2, -h / 2, w, h); return cv.toDataURL("image/png"); };
  async function dossiersSignes() {
    const f = fenetre(""), box = f.querySelector(".fen"), q = s => box.querySelector(s);
    if (!DS_SALLE || !salle(DS_SALLE).id) DS_SALLE = (DATA.salles.find(x => !MASQUE.has(x.id)) || DATA.salles[0] || {}).id || "";
    let nomD = "", mailD = "", telD = "", coches = null, tamp = true, msg = "", cl = "";
    await cachetMairie().catch(() => null);
    const fiche = () => { const n = nomCle(nomD); return n ? DATA.demandeurs.find(x => x.supprime !== "oui" && nomCle(x.nom) === n) : null; };
    const docsS = () => documentsSalle(DS_SALLE);
    const dessiner = () => {
      const ds = docsS(); if (!coches) coches = new Set(ds.map(d => d.id));
      const fi = fiche();
      box.innerHTML = `<h2>🗂️ Dossier vierge</h2><p class="sous">Les documents de la salle, déjà signés par la mairie : à imprimer pour être remplis sur papier, ou à envoyer.</p>`
        + `<div class="sch-l">${DATA.salles.map(x => `<button type="button" class="sch${x.id === DS_SALLE ? " on" : ""}" data-dss="${esc(x.id)}" style="--c:${couleur(x)}">${pic(x)}<span>${esc(x.nom)}</span></button>`).join("")}</div>`
        + `<label class="champ"><span>Demandeur (facultatif : pré-remplit nom, adresse, téléphone…)</span><input type="text" id="dv-n" list="dv-l" maxlength="120" value="${esc(nomD)}" placeholder="laisser vide pour un dossier tout vierge"><datalist id="dv-l">${DATA.demandeurs.filter(x => x.supprime !== "oui").map(x => `<option value="${esc(x.nom)}">`).join("")}</datalist></label>`
        + (nomD.trim() && !fi ? `<p class="petit">➕ Nouveau contact : sa fiche sera créée.</p><div class="dv-2"><label class="champ"><span>E-mail</span><input type="email" id="dv-m" value="${esc(mailD)}"></label><label class="champ"><span>Téléphone</span><input type="tel" id="dv-t" value="${esc(telD)}"></label></div>` : fi ? `<p class="petit">✅ Contact existant${fi.email ? " · " + esc(fi.email) : ""}${fi.telephone ? " · " + esc(fi.telephone) : ""}</p>` : "")
        + `<div class="champ"><span>Documents de ${esc(salle(DS_SALLE).nom)}</span>${ds.length ? `<div class="v-docs">${ds.map(d => `<label><input type="checkbox" data-dvd="${esc(d.id)}"${coches.has(d.id) ? " checked" : ""}> <b>${esc(d.nom)}</b> <small class="petit">${d.pages.length} page${d.pages.length > 1 ? "s" : ""}${d.obligatoire ? " · ⭐ obligatoire" : ""}</small></label>`).join("")}</div>` : `<p class="petit">Aucun document importé pour cette salle : ⚙️ Paramètres → Documents → ➕.</p>`}</div>`
        + `<label class="coche"><input type="checkbox" id="dv-tp"${tamp && CACHET_IMG ? " checked" : ""}${CACHET_IMG ? "" : " disabled"}><span>🔴 Tampon de la mairie apposé${CACHET_IMG ? "" : " (aucun tampon réglé : ⚙️ Paramètres → Tampon)"}</span></label>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${msg}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="prev">👁 Aperçu</button><button type="button" class="btn" data-a="part">📤 Envoyer / partager</button><button type="button" class="btn" data-a="imp">🖨️ Imprimer</button></div>`;
      q('[data-a="x"]').onclick = f.fermer;
      box.querySelectorAll("[data-dss]").forEach(b => b.onclick = () => { lireV(); DS_SALLE = b.dataset.dss; coches = null; msg = ""; dessiner(); });
      q("#dv-n").addEventListener("change", () => { lireV(); dessiner(); });
      q("#dv-n").addEventListener("input", () => { const avant = !!(nomD.trim() && !fiche()); lireV(); const apres = !!(nomD.trim() && !fiche()); if (avant !== apres || (!nomD.trim()) !== (!avant && !apres)) { const pos = q("#dv-n").selectionStart; dessiner(); const e = q("#dv-n"); e.focus(); try { e.setSelectionRange(pos, pos); } catch {} } });
      q('[data-a="imp"]').onclick = () => agir("imp"); q('[data-a="part"]').onclick = () => agir("part"); q('[data-a="prev"]').onclick = () => apercuV();
    };
    const lireV = () => { const n = q("#dv-n"); if (n) nomD = n.value; const m = q("#dv-m"); if (m) mailD = m.value.trim(); const t = q("#dv-t"); if (t) telD = t.value.trim();
      const tp = q("#dv-tp"); if (tp) tamp = tp.checked; if (coches) box.querySelectorAll("[data-dvd]").forEach(c => { if (c.checked) coches.add(c.dataset.dvd); else coches.delete(c.dataset.dvd); }); };
    // Pages du dossier ; fi : fiche existante, ou { nom, email, telephone } d'un nouveau contact (aperçu, sans créer la fiche)
    const pagesV = async (ds, fi) => {
      const sa = salle(DS_SALLE), v = { commune: nomCommune(), salle: sa.nom, demandeur: fi ? fi.nom : "", contact: (fi && fi.contact) || "", adresse: (fi && fi.adresse) || "", telephone: (fi && fi.telephone) || "", email: (fi && fi.email) || "" };
      const logo = await logoDataUrl(), sigC = tamp ? await tamponDataUrl() : "", pages = [];
      for (const d of ds) { const champs = {}; champsDoc(d).forEach(k => { const x = fi ? valeurAuto(k, v) : ""; if (x) champs[k] = x; if (/^(salle|nom de la salle)$/.test(nomCle(k))) champs[k] = sa.nom; });
        pages.push(...await pagesDoc(d, { champs, cases: {}, logo, sig: sigC ? { commune: sigC } : {} })); }
      return pages;
    };
    const apercuV = async () => {
      lireV(); const ds = docsS().filter(d => coches.has(d.id)); if (!ds.length) { msg = "Cochez au moins un document."; cl = "err"; return dessiner(); }
      const g = fenetre(""), bx = g.querySelector(".fen"); bx.classList.add("large");
      bx.innerHTML = `<h2>👁 Aperçu du dossier vierge</h2><p class="sous">${esc(salle(DS_SALLE).nom)}${nomD.trim() ? " · " + esc(nomD.trim()) : " · sans demandeur"} · ${ds.length} document${ds.length > 1 ? "s" : ""}</p><div class="dv-ap"><p class="petit">⏳ Préparation…</p></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="ret">← Retour</button><button type="button" class="btn" data-a="part">📤 Envoyer / partager</button><button type="button" class="btn prim" data-a="imp">🖨️ Imprimer</button></div>`;
      bx.querySelector('[data-a="ret"]').onclick = g.fermer;
      bx.querySelector('[data-a="imp"]').onclick = () => { g.fermer(); agir("imp"); };
      bx.querySelector('[data-a="part"]').onclick = () => { g.fermer(); agir("part"); };
      try { const fi = fiche() || (nomD.trim() ? { nom: nomD.trim(), email: mailD, telephone: telD } : null), ps = await pagesV(ds, fi), z = bx.querySelector(".dv-ap");
        if (z) z.innerHTML = ps.map((c, i) => `<p class="petit dc-num">Page ${i + 1} / ${ps.length}</p><img src="${c.toDataURL("image/jpeg", .8)}" alt="Page ${i + 1}">`).join("");
      } catch (e) { const z = bx.querySelector(".dv-ap"); if (z) z.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; }
    };
    const agir = async quoi => {
      lireV(); const ds = docsS().filter(d => coches.has(d.id)); if (!ds.length) { msg = "Cochez au moins un document."; cl = "err"; return dessiner(); }
      msg = "⏳ Préparation du dossier…"; cl = ""; dessiner();
      try {
        let fi = fiche();
        if (nomD.trim() && !fi) { const j = await api("demandeur", { demandeur: { nom: nomD.trim().slice(0, 120), email: mailD, telephone: telD } }); fi = j.demandeur; DATA.demandeurs.push(fi); toast("Fiche contact créée : " + fi.nom + "."); }
        const sa = salle(DS_SALLE), pages = await pagesV(ds, fi);
        if (quoi === "imp") { imprimerPages(pages); msg = "✅ " + ds.length + " document" + (ds.length > 1 ? "s" : "") + " (" + pages.length + " page" + (pages.length > 1 ? "s" : "") + ") envoyé" + (ds.length > 1 ? "s" : "") + " à l'impression."; cl = "ok"; return dessiner(); }
        const pdf = await pdfDePages(pages), nom = ("Dossier " + sa.nom + (fi ? " " + fi.nom : "")).replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 70) + ".pdf";
        const fichier = new File([pdf], nom, { type: "application/pdf" });
        const texte = "Bonjour,\n\nVoici le dossier de réservation de la salle « " + sa.nom + " », signé par la mairie de " + nomCommune() + ". Merci de le compléter, de le signer et de nous le retourner.\n\nCordialement,\nLa mairie de " + nomCommune();
        if (navigator.canShare && navigator.canShare({ files: [fichier] })) { await navigator.share({ files: [fichier], title: nom, text: texte }); msg = "✅ Dossier partagé."; cl = "ok"; }
        else { const a = document.createElement("a"); a.href = URL.createObjectURL(fichier); a.download = nom; document.body.appendChild(a); a.click(); a.remove(); msg = "✅ PDF téléchargé : joignez-le à votre e-mail" + (fi && fi.email ? " pour " + esc(fi.email) : "") + "."; cl = "ok"; }
        dessiner();
      } catch (e) { if (e && e.name === "AbortError") { msg = ""; cl = ""; } else { msg = esc(e.message || String(e)); cl = "err"; } dessiner(); }
    };
    dessiner();
  }
  async function toutes(apres) {
    if (!TOUT) return chargerTout();
    if (Date.now() - TOUT_T > 60000) chargerTout().then(l => { if (apres) apres(l); }).catch(() => {});
    return TOUT;
  }
  // Après un enregistrement ou une suppression : l'historique en mémoire est corrigé tout de suite.
  function majTout(r, retire) {
    if (!TOUT) return;
    const i = TOUT.findIndex(x => x.id === (r.id || r));
    if (retire) { if (i >= 0) TOUT.splice(i, 1); } else if (i >= 0) TOUT[i] = r; else TOUT.push(r);
    alerteDepots();
  }
  // Dates des séances d'une réservation dans une période (annulées exclues).
  function seances(r, du, au) {
    if (r.supprime === "oui" || annulee(r)) return [];
    if (r.repetition !== "hebdo" && r.repetition !== "bihebdo") return r.date >= du && r.date <= au && aLieu(r, deIso(r.date)) ? [r.date] : [];
    const out = [], pas = r.repetition === "bihebdo" ? 14 : 7, finR = r.repetition_fin && r.repetition_fin < au ? r.repetition_fin : au;
    for (let d = deIso(r.date), n = 0; iso(d) <= finR && n < 600; d = ajJ(d, pas), n++) if (iso(d) >= du && aLieu(r, d)) out.push(iso(d));
    return out;
  }
  // Bilan d'une période, par demandeur : séances, heures, journées, valeur locative, facturé, avantage accordé, détail par salle.
  function bilan(liste, du, au) {
    const m = new Map();
    for (const r of liste) {
      const ds = seances(r, du, au); if (!ds.length) continue;
      const fi = ficheDe(r), cle = fi ? fi.id : "nom:" + nomCle(r.qui);
      const b = m.get(cle) || { cle, fiche: fi, nom: fi ? fi.nom : r.qui, type: fi ? fi.type : "", seances: 0, heures: 0, journees: 0, valeur: 0, facture: 0, salles: {}, dates: [] };
      const n = ds.length, h = journee(r) ? 0 : Math.max(0, minutes(r.fin) - minutes(r.debut)) / 60, sa = salle(r.salle).nom;
      b.seances += n; b.heures += h * n; if (journee(r)) b.journees += n; b.valeur += valeurDe(r) * n; b.facture += factureDe(r) * n;
      const x = b.salles[sa] || (b.salles[sa] = { seances: 0, heures: 0, journees: 0, valeur: 0, facture: 0 });
      x.seances += n; x.heures += h * n; if (journee(r)) x.journees += n; x.valeur += valeurDe(r) * n; x.facture += factureDe(r) * n;
      m.set(cle, b);
    }
    return [...m.values()].sort((a, b) => (b.valeur - b.facture) - (a.valeur - a.facture) || a.nom.localeCompare(b.nom, "fr"));
  }
  const duree = b => [b.heures ? (Math.round(b.heures * 10) / 10).toLocaleString("fr-FR") + " h" : "", b.journees ? b.journees + " journée" + (b.journees > 1 ? "s" : "") : ""].filter(Boolean).join(" + ") || "—";
  const PERIODE = { du: new Date().getFullYear() + "-01-01", au: new Date().getFullYear() + "-12-31", type: "" };
  const periodeTxt = (du, au) => du.slice(5) === "01-01" && au.slice(5) === "12-31" && du.slice(0, 4) === au.slice(0, 4) ? "l'année " + du.slice(0, 4) : "la période du " + fr(deIso(du), { day: "numeric", month: "long", year: "numeric" }) + " au " + fr(deIso(au), { day: "numeric", month: "long", year: "numeric" });

  /* ── Onglet Demandeurs : fiches des associations, particuliers… ── */
  let FILTRE_DEM = "";
  function assuranceTxt(d) {
    if (!d.assurance_fin) return d.type === "association" ? '<span class="badge non">assurance ?</span>' : "";
    const j = Math.round((deIso(d.assurance_fin) - deIso(iso(new Date()))) / 864e5);
    return j < 0 ? '<span class="badge alerte">assurance expirée</span>' : j <= 30 ? `<span class="badge non">assurance : fin dans ${j} j</span>` : "";
  }
  function rendreDemandeurs() {
    const l = (DATA.demandeurs || []).filter(d => !FILTRE_DEM || nomCle(d.nom + " " + d.contact).includes(nomCle(FILTRE_DEM))).sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
    const avec = new Set((DATA.demandeurs || []).map(d => nomCle(d.nom)));
    const sans = [...new Set(DATA.qui.filter(q => !avec.has(nomCle(q))))];
    $("liste-dem").innerHTML = `<div class="dem-barre"><input type="search" id="dem-cherche" placeholder="Rechercher un contact…" value="${esc(FILTRE_DEM)}"></div>`
      + (l.length ? `<div class="dem-l">${l.map(d => `<button type="button" class="dem" data-dem="${esc(d.id)}"><b>${esc(d.nom)}</b><span class="badge">${esc(lib(TYPES, d.type))}</span>${assuranceTxt(d)}`
        + `<small>${esc([d.contact, d.telephone, d.email].filter(Boolean).join(" · ") || "Pas de contact renseigné")}</small></button>`).join("")}</div>`
        : `<p class="vide">${FILTRE_DEM ? "Aucun contact ne correspond." : "Aucun contact pour l'instant."}</p>`)
      + (sans.length && !FILTRE_DEM ? `<details class="dem-sans"><summary>${sans.length} nom${sans.length > 1 ? "s" : ""} du planning sans contact</summary><p class="sous">Un contact se relie aux réservations par le nom (« Pour qui »). Touchez un nom pour créer son contact.</p>`
        + `<div class="tags">${sans.sort((a, b) => a.localeCompare(b, "fr")).map(q => `<button type="button" class="tag" data-demnom="${esc(q)}">+ ${esc(q)}</button>`).join("")}</div></details>` : "");
    const c = $("dem-cherche"); c.oninput = () => { FILTRE_DEM = c.value; const p = c.selectionStart; rendreDemandeurs(); const c2 = $("dem-cherche"); c2.focus(); c2.setSelectionRange(p, p); };
  }

  function ficheDemandeur(d, apres) {
    const st = Object.assign({ id: "", nom: "", type: "association", contact: "", telephone: "", email: "", adresse: "", rna: "", assurance_fin: "", notes: "" }, d || {});
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    if (st.id) box.classList.add("large");
    let confirmer = false;
    function lireD() { ["nom", "contact", "telephone", "email", "adresse", "rna", "assurance_fin", "notes"].forEach(k => { st[k] = q("#d-" + k).value.trim(); }); st.type = q("#d-type").value; }
    function dessiner(msg, cl) {
      box.innerHTML = `<h2>${st.id ? esc(st.nom) : "Nouveau contact"}</h2>`
        + `<label class="champ"><span>Nom (tel qu'il apparaît dans « Pour qui »)</span><input type="text" id="d-nom" maxlength="80" value="${esc(st.nom)}" placeholder="ex. Gym volontaire"></label>`
        + `<label class="champ"><span>Type</span><select id="d-type">${TYPES.map(t => `<option value="${t[0]}"${t[0] === st.type ? " selected" : ""}>${t[1]}${GRATUITS.includes(t[0]) ? " (prêt gratuit par défaut)" : ""}</option>`).join("")}</select></label>`
        + `<div class="deux"><label class="champ"><span>Contact (président, responsable…)</span><input type="text" id="d-contact" maxlength="80" value="${esc(st.contact)}"></label><label class="champ"><span>Téléphone</span><input type="tel" id="d-telephone" maxlength="30" value="${esc(st.telephone)}"></label></div>`
        + `<label class="champ"><span>E-mail</span><input type="email" id="d-email" maxlength="120" value="${esc(st.email)}"></label>`
        + `<label class="champ"><span>Adresse</span><input type="text" id="d-adresse" maxlength="200" value="${esc(st.adresse)}"></label>`
        + `<div class="deux"><label class="champ"><span>N° RNA (associations)</span><input type="text" id="d-rna" maxlength="20" value="${esc(st.rna)}" placeholder="W…"></label><label class="champ"><span>Assurance valable jusqu'au</span><input type="date" id="d-assurance_fin" value="${esc(st.assurance_fin)}"></label></div>`
        + `<label class="champ"><span>Notes</span><textarea id="d-notes" maxlength="1000" rows="2">${esc(st.notes)}</textarea></label>`
        + (st.id ? `<div id="d-dossiers" class="d-dossiers"><p class="sous charge">⏳ Recherche des réservations de ce contact dans tout l'historique…</p></div>` : "")
        + (st.id ? `<div class="dos-btns" style="margin-top:14px"><button type="button" class="lien" data-a="rgpd">🛡️ RGPD : effacer les données de ce contact</button></div>` : "")
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button>${st.id ? `<button type="button" class="btn dang" data-a="sup">${confirmer ? "Oui, supprimer" : "Supprimer"}</button>` : ""}<button type="button" class="btn prim" data-a="ok">Enregistrer</button></div>`;
      q('[data-a="x"]').onclick = f.fermer;
      const rg = q('[data-a="rgpd"]'); if (rg) rg.onclick = () => rgpd(st, () => f.fermer());
      q('[data-a="ok"]').onclick = async () => {
        lireD(); if (!st.nom) return dessiner("Indiquez le nom.", "err");
        try {
          const j = await api("demandeur", { demandeur: st });
          const i = DATA.demandeurs.findIndex(x => x.id === j.demandeur.id); if (i >= 0) DATA.demandeurs[i] = j.demandeur; else DATA.demandeurs.push(j.demandeur);
          f.fermer(); toast("Contact enregistré."); if (apres) apres(j.demandeur); if (ONG !== "planning") rendre();
        } catch (e) { dessiner(e.message, "err"); }
      };
      const sp = q('[data-a="sup"]');
      if (sp) sp.onclick = async () => {
        lireD(); if (!confirmer) { confirmer = true; return dessiner("Touchez « Oui, supprimer » pour confirmer. Les réservations restent, sans contact.", "err"); }
        try { await api("demandeur", { demandeur: { id: st.id, supprimer: true } }); DATA.demandeurs = DATA.demandeurs.filter(x => x.id !== st.id); f.fermer(); rendre(); }
        catch (e) { confirmer = false; dessiner(e.message, "err"); }
      };
      if (st.id) dossiers();
    }
    async function dossiers() {
      const el = q("#d-dossiers"); if (!el) return;
      try {
        const l = (await toutes(() => { if (document.body.contains(el)) dossiers(); })).filter(r => { const fi = ficheDe(r); return fi && fi.id === st.id; });
        const a = new Date().getFullYear(), b = bilan(l, a + "-01-01", a + "-12-31")[0];
        const auj = iso(new Date()), prochaines = l.filter(r => !annulee(r) && seances(r, auj, "2100-12-31").length).sort((x, y) => (seances(x, auj, "2100-12-31")[0] || "").localeCompare(seances(y, auj, "2100-12-31")[0] || ""));
        el.innerHTML = `<h3>Avantages accordés en ${a}</h3>`
          + (b ? `<div class="d-bilan"><span>${b.seances} séance${b.seances > 1 ? "s" : ""} · ${duree(b)}</span><span>Valeur locative <b>${euros(b.valeur)}</b></span><span>Facturé <b>${euros(b.facture)}</b></span><span>Avantage <b>${euros(b.valeur - b.facture)}</b></span></div>`
            + `<button type="button" class="btn" data-a="att">📄 Attestation ${a}</button>` : `<p class="sous">Aucune séance en ${a}.</p>`)
          + documents(l)
          + gantt(l)
          + `<h3>Réservations (${l.length}) <small class="petit" style="font-weight:400">· touchez pour ouvrir</small></h3>` + (l.length ? `<div class="d-res">${l.sort((x, y) => y.date.localeCompare(x.date)).slice(0, 30).map(r => {
              const pro = seances(r, auj, "2100-12-31")[0];
              return `<button type="button" class="d-r" data-dr="${esc(r.id)}" data-d="${esc(pro || r.date)}"><span>${esc(lib(STATUTS, statutDe(r)))}</span><b>${esc(salle(r.salle).nom)}</b><small>${esc(r.repetition !== "aucune" ? (r.repetition === "bihebdo" ? "Toutes les 2 semaines" : "Chaque semaine") + " depuis le " + fr(deIso(r.date), { day: "numeric", month: "short", year: "numeric" }) + (pro ? " · prochaine le " + fr(deIso(pro), { day: "numeric", month: "short" }) : "") : fr(deIso(r.date), { weekday: "short", day: "numeric", month: "short", year: "numeric" }))} · ${esc(r.debut)}–${esc(r.fin)}${pjListe(r).length ? " · 📎" : ""}</small></button>`; }).join("")}</div>`
            : `<p class="sous">Aucune réservation à ce nom.</p>`)
          + (prochaines.length ? "" : "");
        const at = el.querySelector('[data-a="att"]'); if (at) at.onclick = () => attestation(b, a + "-01-01", a + "-12-31");
        const gp = el.querySelector('[data-a="gplein"]'); if (gp) gp.onclick = () => { const on = el.querySelector("[data-gch].on"), r = l.find(y => y.id === (on && on.dataset.gch)); if (!r) return;
          const g = fenetre(`<h2>Dossier — ${esc(r.qui)}</h2><p class="sous">${esc(salle(r.salle).nom)} · ${esc(fr(deIso(r.date), { weekday: "long", day: "numeric", month: "long" }))} · ${esc(lib(STATUTS, statutDe(r)))}</p>${ganttDossier(r)}<div class="actions"><button type="button" class="btn" data-x="1">Fermer</button></div>`);
          g.querySelector(".fen").classList.add("tres-large"); g.querySelector("[data-x]").onclick = g.fermer; };
        const gd = el.querySelector('[data-a="gdepot"]'); if (gd) gd.onclick = () => { const on = el.querySelector("[data-gch].on"), r = l.find(y => y.id === (on && on.dataset.gch)); if (!r) return; if (["soldee", "annulee"].includes(statutDe(r))) return toast("Dossier clos ou réservation annulée : plus de lien de dépôt."); lienDepot(r, nv => majTout(nv)); };
        const ge = el.querySelector('[data-a="genv"]'); if (ge) ge.onclick = () => { const on = el.querySelector("[data-gch].on"), r = l.find(y => y.id === (on && on.dataset.gch)); if (r) envoyerDossier(r, () => dossiers()); };
        el.querySelectorAll("[data-gch]").forEach(x => x.onclick = () => { el.querySelectorAll("[data-gch]").forEach(y => y.classList.toggle("on", y === x)); const r = l.find(y => y.id === x.dataset.gch); el.querySelector("#g-vue").innerHTML = ganttDossier(r); });
        el.querySelectorAll("[data-dr]").forEach(x => x.onclick = () => { const r = l.find(y => y.id === x.dataset.dr); f.fermer(); fiche(r, { date: x.dataset.d }); });
      } catch (e) { el.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; }
    }
    dessiner();
  }

  /* ── Gantt d'un dossier : une ligne par tâche (ouverture, pièces, caution, clés, jour J), le temps de gauche à droite ── */
  function ganttDossier(r) {
    const e = etatDossier(r), D = e.dos, c = D.caution || {}, k = D.cles || {}, auj = iso(new Date()), J = r.date;
    const cree = (r.cree_le || "").slice(0, 10), ouv = /^\d{4}-\d{2}-\d{2}$/.test(cree) && cree <= J ? cree : iso(ajJ(deIso(J), -30));
    const dates = [ouv, J, auj, iso(ajJ(deIso(J), 5))].concat(e.pieces.map(p => p.recu).filter(Boolean), [c.recue, c.rendue, c.encaissee, k.remises, k.rendues].filter(Boolean));
    let a0 = dates.reduce((m, d) => d < m ? d : m), a1 = dates.reduce((m, d) => d > m ? d : m);
    a0 = iso(ajJ(deIso(a0), -2)); a1 = iso(ajJ(deIso(a1), 2));
    const tot = Math.max(1, Math.round((deIso(a1) - deIso(a0)) / 864e5)), x = d => Math.max(0, Math.min(100, Math.round((deIso(d) - deIso(a0)) / 864e5) / tot * 100));
    const court = d => fr(deIso(d), { day: "numeric", month: "short" });
    // Graduations : chaque semaine (lundi), ou chaque mois si la période est longue.
    const pas = Math.max(1, Math.ceil(tot / 7 / (ETROIT.matches ? 3 : 6))) * 7, ticks = [];
    if (tot <= 150) { for (let d = lundi(ajJ(deIso(a0), 7)); iso(d) <= a1; d = ajJ(d, pas)) ticks.push(iso(d)); }
    else for (let d = new Date(deIso(a0).getFullYear(), deIso(a0).getMonth() + 1, 1, 12); iso(d) <= a1; d = new Date(d.getFullYear(), d.getMonth() + 1, 1, 12)) ticks.push(iso(d));
    // Une barre couvre des jours entiers (au moins le jour même) : jamais réduite à un trait.
    const barre = (d1, d2, cls, txt) => { const fin = iso(ajJ(deIso(d2 < d1 ? d1 : d2), 1)); const l = x(d1), w = Math.max(2, x(fin) - l), c = w < 24 ? (l + w > 70 ? " gb-court g-gauche" : " gb-court") : "";   // libellé à côté d'une barre trop courte
      return `<i class="gb ${cls}${c}" style="left:${l}%;width:${w}%">${txt ? `<em>${esc(txt)}</em>` : ""}</i>`; };
    const jalon = (d, cls, t) => `<i class="gm ${cls}" style="left:${x(d)}%" title="${esc(t)}"></i>`;
    // Une ligne par tâche ; quand un document est rangé, toute la ligne l'ouvre (bouton « 📄 Voir » bien visible).
    const ligne = (nom, sous, contenu, cls, doc) => { const g = doc && doc.f;
      return `<div class="gr${cls ? " " + cls : ""}${g ? " a-doc" : ""}"${g ? ` data-gpj="${esc(r.id + "|" + g.id)}" title="Ouvrir « ${esc(g.nom)} »"` : ""}><div class="gn"><b>${esc(nom)}</b><small>${esc(sous)}</small>${doc ? doc.html : ""}</div><div class="gt">${contenu}</div></div>`; };
    const pjs = pjListe(r), doc = (p, vide) => { const f = p.pj && pjs.find(x => x.id === p.pj);
      return f ? { f, html: `<span class="g-doc">📄 Voir le document</span>` } : vide ? { html: `<span class="g-sans">${esc(vide)}</span>` } : null; };
    const lignes = [ligne("Ouverture du dossier", court(ouv), jalon(ouv, "gm-ouv", "Ouvert le " + court(ouv)))];
    e.pieces.forEach(p => {
      const lim = p.du < ouv ? ouv : p.du;
      if (p.recu) lignes.push(ligne(p.nom, "reçue le " + court(p.recu), barre(ouv, p.recu, "gb-ok", "reçue") + jalon(p.recu, "gm-ok", "Reçue le " + court(p.recu)) + jalon(lim, "gm-lim", "Attendue avant le " + court(lim)), "", doc(p, "📎 reçue sans document joint")));
      else if (p.parFiche) lignes.push(ligne(p.nom, "valable (contact)", barre(ouv, lim, "gb-ok", "valable")));
      else if (p.retard) lignes.push(ligne(p.nom, "en retard depuis le " + court(lim), barre(ouv, lim, "gb-att", "") + barre(lim, auj < J ? auj : J, "gb-ret", "en retard") + jalon(lim, "gm-lim", "Attendue avant le " + court(lim)), "retard", doc(p, "📎 à joindre")));
      else lignes.push(ligne(p.nom, "avant le " + court(lim), barre(ouv, lim, "gb-att", "à recevoir") + jalon(lim, "gm-lim", "Attendue avant le " + court(lim)), "", doc(p, "📎 à joindre")));
    });
    if (c.recue) lignes.push(ligne("Caution" + (c.montant ? " " + euros(c.montant) : ""), c.rendue ? "rendue le " + court(c.rendue) : c.encaissee ? "encaissée le " + court(c.encaissee) : c.recue ? "reçue le " + court(c.recue) : "à recevoir",
      (c.recue ? barre(c.recue, c.rendue || c.encaissee || (auj > J ? auj : J), c.rendue || c.encaissee ? "gb-ok" : "gb-cours", c.rendue ? "rendue" : c.encaissee ? "encaissée" : "détenue") : barre(ouv, J, "gb-att", "à recevoir"))));
    lignes.push(ligne("Clés", k.rendues ? "rendues le " + court(k.rendues) : k.remises ? "remises le " + court(k.remises) + (k.a ? " à " + k.a : "") : "à remettre",
      k.remises ? barre(k.remises, k.rendues || (auj > J ? auj : J), k.rendues ? "gb-ok" : "gb-cours", k.rendues ? "rendues" : "chez le demandeur") : jalon(iso(ajJ(deIso(J), -1)), "gm-lim", "À remettre avant le jour J")));
    ["entree", "sortie"].forEach(sn => { const x = (D.edl || {})[sn] || {}, lim = sn === "entree" ? J : iso(ajJ(deIso(J), 1));
      lignes.push(ligne(SENS_EDL[sn], x.fait ? "fait le " + court(x.fait) + (x.mode === "papier" ? " (papier)" : "") : "à faire le " + court(lim),
        x.fait ? jalon(x.fait, "gm-ok", "Fait le " + court(x.fait)) : jalon(lim, "gm-lim", "À faire le " + court(lim)), "", doc({ pj: x.pj }, x.fait ? "" : "📝 à faire"))); });
    lignes.push(ligne("Jour J", fr(deIso(J), { weekday: "short", day: "numeric", month: "short" }) + " · " + r.debut + "–" + r.fin, jalon(J, "gm-j", "Jour J : " + court(J)), "gr-j"));
    return `<div class="gantt2"><div class="gr gh"><div class="gn"></div><div class="gt">${ticks.map(t => `<span class="gtk" style="left:${x(t)}%">${esc(court(t))}</span>`).join("")}</div></div>`
      + `<div class="gcorps"><div class="gz"><i class="gauj" style="left:${x(auj)}%" title="Aujourd'hui"></i>${ticks.map(t => `<i class="gv" style="left:${x(t)}%"></i>`).join("")}</div>${lignes.join("")}</div>`
      + `<div class="g-leg"><span><i class="gb gb-att"></i>à recevoir</span><span><i class="gb gb-ok"></i>fait</span><span><i class="gb gb-ret"></i>en retard</span><span><i class="gb gb-cours"></i>en cours</span><span><i class="gm gm-ok"></i>reçu / fait le</span><span><i class="gm gm-lim"></i>échéance</span><span><i class="gm gm-j"></i>jour J</span><span><i class="gauj"></i>aujourd'hui</span></div></div>`;
  }
  // Dans la fiche du demandeur : un dossier à la fois (le prochain par défaut), choisi par des pastilles.
  // Fiche du demandeur : tous les documents attendus, pièce par pièce, sur ses dossiers (à venir d'abord, puis les plus récents).
  function documents(l) {
    const auj = iso(new Date()), ds = l.filter(r => !annulee(r)).sort((a, b) => (b.date >= auj) - (a.date >= auj) || (a.date >= auj ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date))).slice(0, 8);
    const par = new Map();
    ds.forEach(r => { const e = etatDossier(r), pjs = pjListe(r); e.pieces.forEach(p => { if (!par.has(p.nom)) par.set(p.nom, []); par.get(p.nom).push({ r, p, f: p.pj && pjs.find(x => x.id === p.pj) }); });
      ["entree", "sortie"].forEach(sn => { const x = (e.dos.edl || {})[sn] || {}, nom = SENS_EDL[sn]; if (!x.fait && r.date < auj) return; if (!par.has(nom)) par.set(nom, []);
        par.get(nom).push({ r, p: { recu: x.fait || "", du: sn === "entree" ? r.date : iso(ajJ(deIso(r.date), 1)), edl: true }, f: x.pj && pjs.find(y => y.id === x.pj) }); }); });
    if (!par.size) return "";
    const court = d => fr(deIso(d), { day: "numeric", month: "short", year: "2-digit" });
    return `<h3>Documents attendus</h3><div class="d-docs">${[...par].map(([nom, xs]) => `<div class="d-doc"><b>${esc(nom)}</b>${xs.map(({ r, p, f }) => `<div class="d-docl"><span>${esc(court(r.date))} · ${esc(salle(r.salle).nom)}</span>`
      + (f ? `<span><button type="button" class="lien" data-gpj="${esc(r.id + "|" + f.id)}">📄 ${esc(f.nom)}</button> <button type="button" class="lien" data-gsend="${esc(r.id + "|" + f.id)}" title="Envoyer par e-mail">✉️</button></span>` : p.parFiche ? `<span class="ok">✅ assurance valable (fiche)</span>` : p.recu ? `<span class="ok">✅ reçue le ${esc(court(p.recu))} <small>(papier)</small></span>` : `<span class="${p.retard ? "ko" : "petit"}">${p.retard ? "⚠️ en retard" : p.edl ? "⏳ à faire le " + esc(court(p.du)) : "⏳ attendue avant le " + esc(court(p.du))}</span>`)
      + `</div>`).join("")}</div>`).join("")}</div><p class="petit">Pour joindre un document : ouvrez la réservation, puis « 📎 joindre » en face de la pièce, ou « 📝 » pour l'état des lieux.</p>`;
  }
  function gantt(l) {
    const auj = iso(new Date());
    const ds = l.filter(r => !annulee(r)).sort((a, b) => a.date.localeCompare(b.date));
    if (!ds.length) return `<h3>Suivi du dossier</h3><p class="sous">Aucun dossier.</p>`;
    const futurs = ds.filter(r => r.date >= auj), choix = (futurs.length ? futurs.slice(0, 6) : ds.slice(-6));
    return `<h3>Suivi du dossier</h3><div class="dos-btns"><button type="button" class="lien" data-a="gplein">⤢ Agrandir</button><button type="button" class="lien" data-a="genv">📦 Envoyer le dossier au demandeur</button><button type="button" class="lien" data-a="gdepot">🔗 Lien de dépôt des pièces</button></div><div class="g-choix">${choix.map((r, i) => `<button type="button" class="chip-t${i === 0 ? " on" : ""}" data-gch="${esc(r.id)}">${esc(fr(deIso(r.date), { day: "numeric", month: "short" }))} · ${esc(salle(r.salle).nom)}</button>`).join("")}</div>`
      + `<div id="g-vue">${ganttDossier(choix[0])}</div>`;
  }

  /* ── Onglet Bilan : valorisation des mises à disposition sur une période ── */
  /* ── Suivi des dossiers en cours (gestionnaire) : tout ce qui reste à faire, en retard d'abord ── */
  let FILTRE_DOS = "tous";
  // Bouton « Appeler » : numéro de la fiche contact, sinon celui donné dans la demande en ligne
  const telDe = (r, dos, fi) => txt0((fi && fi.telephone) || ((dos || {}).demande || {}).telephone);
  const txt0 = v => String(v == null ? "" : v).trim();
  const boutonTel = (tel, qui) => tel ? `<a class="lien tel-l" href="tel:${esc(tel.replace(/[^0-9+]/g, ""))}" title="Appeler ${esc(qui || "le demandeur")} depuis ce téléphone (ou l'application téléphone de l'ordinateur)">📞 ${esc(tel)}</a>` : "";
  function dossiersEnCours(l) {
    const auj = iso(new Date()), loin = iso(ajJ(new Date(), 120)), avant = iso(ajJ(new Date(), -45));
    return l.filter(r => {
      if (annulee(r) || bloque(r) || statutDe(r) === "soldee") return false;
      const fin = r.repetition && r.repetition !== "aucune" ? (r.repetition_fin || r.date) : r.date;
      if (fin < avant || r.date > loin) return false;
      const dos = lireDossier(r), suivi = (r.auteur || "") !== "teamup" || Object.keys(dos).some(k => k !== "retirees" && dos[k] && Object.keys(dos[k]).length);
      return suivi;
    }).map(r => {
      const e = etatDossier(r), d = e.dos, edl = d.edl || {}, c = d.caution || {}, k = d.cles || {};
      const dus = e.pieces.filter(p => !p.parFiche || p.recu), recues = dus.filter(p => p.ok || p.recu).length, retards = e.pieces.filter(p => p.retard).length;
      const aFaire = [];
      if (retards) aFaire.push("⚠️ " + retards + " pièce" + (retards > 1 ? "s" : "") + " en retard");
      if (e.aVerifier) aFaire.push("📥 " + e.aVerifier + " pièce" + (e.aVerifier > 1 ? "s" : "") + " déposée" + (e.aVerifier > 1 ? "s" : "") + " à vérifier");
      if (r.date <= auj && !(edl.entree || {}).fait) aFaire.push("📝 état des lieux d'entrée");
      if (r.date < auj && !(edl.sortie || {}).fait) aFaire.push("📝 état des lieux de sortie");
      if (k.remises && !k.rendues && r.date < auj) aFaire.push("🔑 clés à récupérer");
      if (c.recue && !c.rendue && !c.encaissee && r.date < auj) aFaire.push("💶 caution à rendre");
      const serie = r.repetition && r.repetition !== "aucune", jour = serie ? (seances(r, auj, "2100-12-31")[0] || r.date) : r.date;   // série : la prochaine séance
      return { r, e, recues, dus: dus.length, retards, aFaire, edl, c, k, jour, serie };
    }).sort((a, b) => (b.retards > 0) - (a.retards > 0) || (b.aFaire.length > 0) - (a.aFaire.length > 0) || a.jour.localeCompare(b.jour));
  }
  async function rendreDossiers() {
    const el = $("suivi-dos");
    el.innerHTML = `<p class="sous">Chargement des dossiers…</p>`;
    let l;
    try { l = dossiersEnCours(await toutes(() => { if (ONG === "dossiers") rendreDossiers(); })); } catch (e) { el.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; return; }
    if (ONG !== "dossiers") return;
    const auj = iso(new Date()), sem = iso(ajJ(new Date(), 7));
    const F = { tous: ["Tous", () => true], afaire: ["À faire", x => x.aFaire.length], retard: ["En retard", x => x.retards], semaine: ["7 prochains jours", x => x.jour >= auj && x.jour <= sem], cles: ["Clés / caution", x => x.aFaire.some(t => /clés|caution/.test(t))] };
    const vis = l.filter(F[FILTRE_DOS][1]);
    const court = d => fr(deIso(d), { weekday: "short", day: "numeric", month: "short" });
    const coche = (ok, t) => `<span class="sd-c${ok ? " ok" : ""}" title="${esc(t)}">${ok ? "✓" : "○"} ${esc(t)}</span>`;
    el.innerHTML = `<div class="sd-filtres">${Object.entries(F).map(([k, f]) => `<button type="button" class="chip-t${k === FILTRE_DOS ? " on" : ""}" data-fd="${k}">${f[0]} <b>${l.filter(f[1]).length}</b></button>`).join("")}</div>`
      + (vis.length ? vis.map(x => { const r = x.r, fi = ficheDe(r);
          return `<div class="sd${x.retards ? " retard" : ""}"><button type="button" class="sd-ouv" data-sd="${esc(r.id)}" title="Ouvrir la réservation">`
            + `<div class="sd-t"><b>${esc(r.qui || "Sans nom")}</b><span class="badge">${esc(lib(STATUTS, statutDe(r)))}</span></div>`
            + `<div class="petit">${x.serie ? "prochaine le " : ""}${esc(court(x.jour))} · ${esc(r.debut)}–${esc(r.fin)} · ${esc(salle(r.salle).nom)}${x.serie ? " · 🔁" : ""}</div>`
            + `<div class="sd-cs">${x.dus ? coche(x.recues === x.dus, "pièces " + x.recues + "/" + x.dus) : ""}${coche((x.edl.entree || {}).fait, "entrée")}${coche((x.edl.sortie || {}).fait, "sortie")}${x.c.montant ? coche(x.c.rendue || x.c.encaissee, "caution") : ""}</div>`
            + (x.aFaire.length ? `<div class="sd-af">${x.aFaire.map(esc).join(" · ")}</div>` : "") + `</button>`
            + `<div class="sd-liens">${boutonTel(telDe(r, x.e.dos, fi), r.qui)}<button type="button" class="lien" data-sdd="${esc(r.id)}">📋 Pièces du dossier</button>${fi ? `<button type="button" class="lien" data-sdf="${esc(fi.id)}">📇 Contact</button>` : ""}<button type="button" class="lien" data-sdp="${esc(x.jour)}">📅 Planning</button></div></div>`; }).join("")
        : `<p class="sous">Aucun dossier ${FILTRE_DOS === "tous" ? "en cours" : "dans ce filtre"}.</p>`)
      + `<p class="petit">Dossiers suivis entre 45 jours en arrière et 4 mois à venir, ni annulés ni soldés.</p>`;
    el.querySelectorAll("[data-fd]").forEach(b => b.onclick = () => { FILTRE_DOS = b.dataset.fd; rendreDossiers(); });
    el.querySelectorAll("[data-sd]").forEach(b => b.onclick = () => { const r = l.find(x => x.r.id === b.dataset.sd); if (r) fiche(r.r, { date: r.jour }); });
    el.querySelectorAll("[data-sdd]").forEach(b => b.onclick = () => { const r = l.find(x => x.r.id === b.dataset.sdd); if (r) fiche(r.r, { date: r.jour, versPieces: true }); });
    el.querySelectorAll("[data-sdf]").forEach(b => b.onclick = () => { const fi = (DATA.demandeurs || []).find(f => f.id === b.dataset.sdf); if (fi) ficheDemandeur(fi); });
    el.querySelectorAll("[data-sdp]").forEach(b => b.onclick = () => allerAuPlanning(b.dataset.sdp));
  }
  // Va au planning, vue Jour, à la date donnée.
  function allerAuPlanning(date) {
    document.querySelectorAll(".fond").forEach(x => x.remove());
    REF = deIso(date); VUE = "jour"; VUE_CHOISIE = true; ONG = "planning"; charger(); rendre(); scrollTo({ top: 0, behavior: "smooth" });
  }

  async function rendreBilan() {
    const el = $("bilan"), a = new Date().getFullYear();
    el.innerHTML = `<div class="bil-barre"><label class="champ"><span>Du</span><input type="date" id="b-du" value="${PERIODE.du}"></label><label class="champ"><span>Au</span><input type="date" id="b-au" value="${PERIODE.au}"></label>`
      + `<div class="bil-rapides"><button type="button" class="btn" data-an="${a}">${a}</button><button type="button" class="btn" data-an="${a - 1}">${a - 1}</button></div>`
      + `<label class="champ"><span>Contacts</span><select id="b-type"><option value="">Tous</option>${TYPES.map(t => `<option value="${t[0]}"${t[0] === PERIODE.type ? " selected" : ""}>${t[1]}</option>`).join("")}<option value="-"${PERIODE.type === "-" ? " selected" : ""}>Sans contact</option></select></label></div>`
      + `<div id="b-corps"><p class="sous">Calcul en cours…</p></div>`;
    const maj = () => { PERIODE.du = $("b-du").value || PERIODE.du; PERIODE.au = $("b-au").value || PERIODE.au; PERIODE.type = $("b-type").value; rendreBilan(); };
    $("b-du").onchange = maj; $("b-au").onchange = maj; $("b-type").onchange = maj;
    el.querySelectorAll("[data-an]").forEach(b => b.onclick = () => { PERIODE.du = b.dataset.an + "-01-01"; PERIODE.au = b.dataset.an + "-12-31"; rendreBilan(); });
    let l;
    try { l = bilan(await toutes(() => { if (ONG === "bilan") rendreBilan(); }), PERIODE.du, PERIODE.au); } catch (e) { $("b-corps").innerHTML = `<p class="msg err">${esc(e.message)}</p>`; return; }
    if (ONG !== "bilan") return;
    l = l.filter(b => !PERIODE.type || (PERIODE.type === "-" ? !b.fiche : b.type === PERIODE.type));
    const t = l.reduce((s, b) => ({ seances: s.seances + b.seances, valeur: s.valeur + b.valeur, facture: s.facture + b.facture }), { seances: 0, valeur: 0, facture: 0 });
    const sansTarif = DATA.salles.filter(s => !num(s.tarif_heure) && !num(s.tarif_journee));
    const nSans = l.filter(b => !b.fiche).length;
    $("b-corps").innerHTML = (nSans ? `<p class="avert">ℹ️ ${nSans} nom${nSans > 1 ? "s" : ""} sans contact ${nSans > 1 ? "sont comptés" : "est compté"} comme payant${nSans > 1 ? "s" : ""}. Créez leur contact (onglet Contacts, type Association) pour que leurs prêts gratuits apparaissent en avantages accordés.</p>` : "")
      + (sansTarif.length ? `<p class="avert">⚠️ Sans tarif, la valeur est à 0 € pour : ${sansTarif.map(s => esc(s.nom)).join(", ")}. Renseignez la valeur locative dans l'onglet Salles.</p>` : "")
      + `<div class="bil-tot"><div><small>Séances</small><b>${t.seances}</b></div><div><small>Valeur locative</small><b>${euros(t.valeur)}</b></div><div><small>Facturé</small><b>${euros(t.facture)}</b></div><div class="av"><small>Avantages accordés</small><b>${euros(t.valeur - t.facture)}</b></div></div>`
      + (l.length ? `<div class="bil-t"><table><thead><tr><th>Demandeur</th><th>Séances</th><th>Durée</th><th>Valeur</th><th>Facturé</th><th>Avantage</th><th></th></tr></thead><tbody>${l.map((b, i) => `<tr>
          <td><button type="button" class="lien" data-bf="${i}">${esc(b.nom)}</button><small>${b.fiche ? esc(lib(TYPES, b.type)) : "sans contact"}</small></td><td>${b.seances}</td><td>${duree(b)}</td><td>${euros(b.valeur)}</td><td>${euros(b.facture)}</td><td><b>${euros(b.valeur - b.facture)}</b></td>
          <td><button type="button" class="btn" data-ba="${i}" title="Attestation">📄</button></td></tr>`).join("")}</tbody></table></div>`
        : `<p class="vide">Aucune séance sur ${periodeTxt(PERIODE.du, PERIODE.au)}.</p>`)
      + `<div class="actions" style="justify-content:flex-start"><button type="button" class="btn" id="b-csv">⬇️ Exporter (tableur)</button><button type="button" class="btn" id="b-imp">🖨️ Imprimer le bilan</button></div>`;
    $("b-corps").querySelectorAll("[data-ba]").forEach(b => b.onclick = () => attestation(l[+b.dataset.ba], PERIODE.du, PERIODE.au));
    $("b-corps").querySelectorAll("[data-bf]").forEach(b => b.onclick = () => { const x = l[+b.dataset.bf]; ficheDemandeur(x.fiche || { nom: x.nom }); });
    $("b-csv").onclick = () => {
      const lignes = [["Demandeur", "Type", "Séances", "Heures", "Journées", "Valeur locative (€)", "Facturé (€)", "Avantage accordé (€)"]].concat(l.map(b => [b.nom, b.fiche ? lib(TYPES, b.type) : "sans contact", b.seances, Math.round(b.heures * 10) / 10, b.journees, b.valeur.toFixed(2), b.facture.toFixed(2), (b.valeur - b.facture).toFixed(2)]));
      const csv = "﻿" + lignes.map(x => x.map(v => '"' + String(v).replace(/"/g, '""').replace(/^(\d+)\.(\d+)$/, "$1,$2") + '"').join(";")).join("\r\n");
      const a2 = document.createElement("a"); a2.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); a2.download = "bilan-salles-" + PERIODE.du + "-" + PERIODE.au + ".csv"; a2.click();
    };
    $("b-imp").onclick = () => imprimer("Bilan des mises à disposition de salles", `<h1>Mises à disposition des salles municipales</h1><p>Commune : <b>${esc(nomCommune())}</b> — ${esc(periodeTxt(PERIODE.du, PERIODE.au))}</p>`
      + `<table><thead><tr><th>Demandeur</th><th>Type</th><th>Séances</th><th>Durée</th><th>Valeur locative</th><th>Facturé</th><th>Avantage accordé</th></tr></thead><tbody>${l.map(b => `<tr><td>${esc(b.nom)}</td><td>${b.fiche ? esc(lib(TYPES, b.type)) : "—"}</td><td>${b.seances}</td><td>${duree(b)}</td><td>${euros(b.valeur)}</td><td>${euros(b.facture)}</td><td>${euros(b.valeur - b.facture)}</td></tr>`).join("")}`
      + `<tr class="tot"><td colspan="2">Total</td><td>${t.seances}</td><td></td><td>${euros(t.valeur)}</td><td>${euros(t.facture)}</td><td>${euros(t.valeur - t.facture)}</td></tr></tbody></table>`);
  }
  const nomCommune = () => (CONF.commune && CONF.commune.nom) || "la commune";
  function imprimer(titre, corps) {
    const w = window.open("", "_blank"); if (!w) return toast("Autorisez les fenêtres pour imprimer.");
    w.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(titre)}</title><style>body{font:14px/1.5 system-ui,sans-serif;color:#222;max-width:760px;margin:30px auto;padding:0 20px}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #bbb;padding:6px 8px;text-align:left}th{background:#f2f2f2}td:nth-child(n+3){text-align:right}.tot td{font-weight:700}.sign{margin-top:40px;display:flex;justify-content:space-between}.np{margin:20px 0}@media print{.np{display:none}}</style></head><body><div class="np"><button onclick="print()">🖨️ Imprimer</button></div>${corps}</body></html>`);
    w.document.close();
  }
  /* Attestation de mise à disposition (valorisation de l'avantage en nature, utile aux subventions et aux comptes de l'association). */
  function attestation(b, du, au) {
    if (!b) return;
    const fi = b.fiche || {}, aj = fr(new Date(), { day: "numeric", month: "long", year: "numeric" });
    imprimer("Attestation — " + b.nom, `<h1>Attestation de mise à disposition de locaux</h1>`
      + `<p>Je soussigné(e), le maire de ${esc(nomCommune())}, atteste que la commune a mis à disposition ${GRATUITS.includes(fi.type) || !b.facture ? "gracieusement " : ""}de <b>${esc(b.nom)}</b>${fi.rna ? " (RNA " + esc(fi.rna) + ")" : ""}${fi.adresse ? ", " + esc(fi.adresse) : ""}, les salles municipales suivantes sur ${esc(periodeTxt(du, au))} :</p>`
      + `<table><thead><tr><th>Salle</th><th>Séances</th><th>Durée</th><th>Valeur locative</th><th>Payé</th></tr></thead><tbody>${Object.entries(b.salles).map(([n, x]) => `<tr><td>${esc(n)}</td><td>${x.seances}</td><td>${duree(x)}</td><td>${euros(x.valeur)}</td><td>${euros(x.facture)}</td></tr>`).join("")}`
      + `<tr class="tot"><td>Total</td><td>${b.seances}</td><td>${duree(b)}</td><td>${euros(b.valeur)}</td><td>${euros(b.facture)}</td></tr></tbody></table>`
      + `<p>La valeur de cette mise à disposition, calculée d'après les tarifs de location de la commune, s'élève à <b>${euros(b.valeur)}</b>. Le demandeur a réglé <b>${euros(b.facture)}</b> ; l'avantage en nature accordé par la commune représente donc <b>${euros(b.valeur - b.facture)}</b>.</p>`
      + `<p>Cette somme peut figurer dans les comptes de l'association au titre des contributions volontaires en nature (mise à disposition gratuite de biens).</p>`
      + `<div class="sign"><span>Fait à ${esc(nomCommune())}, le ${esc(aj)}</span><span>Le maire<br><br><br></span></div>`);
  }

  /* ── Réglages du dossier : la liste des pièces à fournir, par type de demandeur, avec un délai avant le jour J ── */
  /* Jauge d'envoi flottante, en haut de l'écran (toujours visible, quelle que soit la fenêtre) ; jaugeFlot(null) la retire. */
  function jaugeFlot(titre, x, etape) {
    let el = document.getElementById("jauge-flot");
    if (titre == null) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement("div"); el.id = "jauge-flot"; el.setAttribute("role", "status"); document.body.appendChild(el); }
    const pc = etape === "préparation" ? 0 : Math.round((x || 0) * 100);
    el.innerHTML = `<div class="jauge-l"><span>${esc(titre)} · ${etape === "préparation" ? "préparation…" : pc + " %"}</span><div class="jauge${etape === "préparation" ? " attente" : ""}"><i style="width:${etape === "préparation" ? 30 : Math.max(4, pc)}%"></i></div></div>`;
  }
  /* ── État des lieux d'entrée (remise des clés) et de sortie (retour des clés) ──
     Rempli et signé sur l'écran (PDF rangé dans le dossier), ou imprimé pré-rempli, signé sur papier puis joint en photo ou scan. */
  const EDL_DEFAUT = [
    { id: "proprete", nom: "Propreté générale" }, { id: "sols", nom: "Sols" }, { id: "murs", nom: "Murs, portes et fenêtres" },
    { id: "tables", nom: "Tables", compte: true }, { id: "chaises", nom: "Chaises", compte: true }, { id: "cuisine", nom: "Cuisine et électroménager" },
    { id: "vaisselle", nom: "Vaisselle" }, { id: "sanitaires", nom: "Sanitaires" }, { id: "eclairage", nom: "Éclairage et chauffage" },
    { id: "exterieurs", nom: "Abords extérieurs" }, { id: "poubelles", nom: "Poubelles et tri" }, { id: "cles", nom: "Clés et badges", compte: true },
  ];
  const EDL_TEXTES = {
    intro: "État des lieux établi contradictoirement entre la commune et le demandeur.",
    mention: "Le demandeur reconnaît avoir reçu les clés et trouvé la salle dans l'état décrit ci-dessus. Il s'engage à la rendre dans le même état, rangée et nettoyée.",
    mention_sortie: "Les deux parties reconnaissent l'état de la salle au retour des clés tel que décrit ci-dessus.",
  };
  // Réglage de la commune (ancienne forme : simple liste de points), sinon la liste de départ.
  // Liste propre à la salle si elle existe (21/12 : états des lieux papier par salle, rangés par pièce), sinon celle de la commune.
  // 24/12 : état des lieux obligatoire par salle (« * » = toutes les salles).
  function edlObligatoire(sid) { const o = ((DATA.reglages || {}).edl || {}).obligatoire; return Array.isArray(o) && (o.includes("*") || o.includes(sid)); }
  function edlConf(salleId) {
    const e = (DATA.reglages || {}).edl, o = Array.isArray(e) ? { points: e } : (e && typeof e === "object" ? e : {});
    const ps = salleId && o.salles && o.salles[salleId] && Array.isArray(o.salles[salleId].points) && o.salles[salleId].points.some(p => !p.rub) ? o.salles[salleId].points : null;
    return { points: ps || (Array.isArray(o.points) && o.points.length ? o.points : EDL_DEFAUT), propre: !!ps, salles: o.salles || {}, intro: saisi(o.intro) ? o.intro : EDL_TEXTES.intro,
      mention: saisi(o.mention) ? o.mention : EDL_TEXTES.mention, mention_sortie: saisi(o.mention_sortie) ? o.mention_sortie : EDL_TEXTES.mention_sortie, logo: o.logo || "" };
  }
  const edlListe = salleId => edlConf(salleId).points.filter(p => !p.rub);
  const tousPointsEdl = () => { const c = edlConf(); return c.points.concat(...Object.values(c.salles || {}).map(x => (x && x.points) || [])); };
  const ETATS_EDL = [["bon", "Bon"], ["moyen", "Moyen"], ["mauvais", "À revoir"]];
  const SENS_EDL = { entree: "État des lieux d'entrée", sortie: "État des lieux de sortie" };

  // Logo de la commune (réglages de l'appli), chargé une fois ; laissé de côté s'il ne peut pas être dessiné.
  const LOGOS = {};
  // Logo : celui des réglages de l'état des lieux, sinon celui de l'appli, sinon celui du site de collecte de la commune (Tournée PAV).
  // (salles.commune.fr → collecte.commune.fr, sinon l'adresse GitHub du site de collecte)
  const logoCollecte = () => { if (DEMO || !CONF.commune || !CONF.commune.id) return [];
    const h = location.hostname, l = []; if (/^salles\./.test(h)) l.push("https://" + h.replace(/^salles\./, "collecte.") + "/logo.png");
    return l.concat("https://pav-collecte.github.io/pav-" + encodeURIComponent(CONF.commune.id) + "/logo.png"); };
  const chargerLogo = u => new Promise(ok => {
    if (!u) return ok(null);
    const i = new Image(); i.crossOrigin = "anonymous";
    i.onload = () => { try { const c = document.createElement("canvas"); c.width = c.height = 2; c.getContext("2d").drawImage(i, 0, 0, 2, 2); c.toDataURL(); ok(i); } catch { ok(null); } };
    i.onerror = () => ok(null); i.src = u;
  });
  const logoEdl = () => { const l = [MODELES().logo || edlConf().logo || P("logo") || (CONF.commune || {}).logo].filter(Boolean).concat(logoCollecte()), cle = l.join("|");
    return LOGOS[cle] || (LOGOS[cle] = (async () => { for (const u of l) { const i = await chargerLogo(u); if (i) return i; } return null; })()); };
  /* 🔴 Tampon de la mairie (22/12) : réglage de la commune (⚙️ Paramètres → Tampon de la mairie). Depuis le 30/12, l'image est rangée en privé :
     le serveur ne la donne qu'aux gestionnaires des salles (« tampon-lire »). Copie gardée sur l'appareil (état des lieux sans réseau), effacée à la déconnexion.
     Sans tampon protégé : l'ancienne image du site (cachet.png ou tampon/…), si elle y est encore. En mémoire (CACHET_IMG) pour les fenêtres qui s'ouvrent sans attendre. */
  let CACHET = null, CACHET_IMG = null;
  const TAMPON_LOCAL = "pav-salles-tampon", tamponSha = () => ((DATA.reglages || {}).tampon || {}).sha || "";
  const tamponUrl = () => { const t = (DATA.reglages || {}).tampon, base = location.href.split("#")[0].split("?")[0]; return new URL(t && /^tampon\//.test(t.chemin || "") ? t.chemin : "cachet.png", base).href; };
  async function tamponProtege(sha) {
    let g = null; try { g = JSON.parse(lire(TAMPON_LOCAL) || "null"); } catch {}
    if (!g || g.sha !== sha || !g.image) {
      const j = await api("tampon-lire"); if (!j.contenu64) return null;
      g = { sha, image: "data:" + (j.type || "image/png") + ";base64," + j.contenu64 }; ecrire(TAMPON_LOCAL, JSON.stringify(g));
    }
    return chargerLogo(g.image);
  }
  // Une lecture par tampon ; après un échec (réseau coupé), le prochain appel réessaie.
  const cachetMairie = () => { const sha = gestion() ? tamponSha() : ""; if (CACHET && CACHET.sha === sha) return CACHET;
    const p = (sha ? tamponProtege(sha).catch(() => null) : chargerLogo(tamponUrl())).then(i => { if (CACHET === p) { CACHET_IMG = i; if (!i && sha) CACHET = null; } return i; });
    p.sha = sha; return (CACHET = p); };
  const oublierTampon = () => { ecrire(TAMPON_LOCAL, null); CACHET = CACHET_IMG = null; };
  // Coup de tampon : petit bruit sourd fabriqué sur place (aucun fichier son)
  function sonTampon() { try { const A = window.AudioContext || window.webkitAudioContext; if (!A) return; const a = sonTampon.a || (sonTampon.a = new A()); if (a.state === "suspended") a.resume();
    const t = a.currentTime, o = a.createOscillator(), g = a.createGain(); o.type = "sine"; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(45, t + .12);
    g.gain.setValueAtTime(.9, t); g.gain.exponentialRampToValueAtTime(.001, t + .18); o.connect(g).connect(a.destination); o.start(t); o.stop(t + .2);
    const n = a.createBuffer(1, a.sampleRate * .06, a.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
    const b = a.createBufferSource(), gb = a.createGain(); b.buffer = n; gb.gain.value = .35; b.connect(gb).connect(a.destination); b.start(t); if (navigator.vibrate) navigator.vibrate(30); } catch {} }
  // Logo en petite image intégrée (pour l'en-tête du courriel quand aucun logo n'est réglé côté serveur).
  let LOGO_DATA = null;
  const logoData = () => LOGO_DATA || (LOGO_DATA = logoEdl().then(i => { if (!i) return ""; try {
    const k = Math.min(1, 240 / Math.max(i.width, i.height)), c = document.createElement("canvas"); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", .85); } catch { return ""; } }));
  // Logo choisi dans les réglages : réduit (240 px) pour tenir dans le classeur.
  async function logoReduit(fichier) {
    const url = URL.createObjectURL(fichier), i = new Image(); i.src = url; await i.decode();
    const k = Math.min(1, 240 / Math.max(i.width, i.height)), c = document.createElement("canvas"); c.width = Math.round(i.width * k); c.height = Math.round(i.height * k);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(i, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    let q = .9, d = c.toDataURL("image/jpeg", q); while (d.length > 38000 && q > .4) { q -= .1; d = c.toDataURL("image/jpeg", q); }
    if (d.length > 38000) throw new Error("Logo trop lourd, même réduit."); return d;
  }
  /* Modèle des courriels (⚙️ Paramètres) : {document}, {salle}, {date}, {demandeur}, {commune} sont remplacés. */
  const COURRIEL_DEFAUT = {
    objet: "{document} — {salle} — {date}",
    message: "Bonjour,\n\nVeuillez trouver ci-joint {document} pour la salle « {salle} » du {date}.\n\nNous restons à votre disposition pour toute question.\n\nCordialement,\nLa mairie de {commune}",
  };
  const courriel = () => { const c = (DATA.reglages || {}).courriel || {}; return { objet: saisi(c.objet) ? c.objet : COURRIEL_DEFAUT.objet, message: saisi(c.message) ? c.message : COURRIEL_DEFAUT.message }; };
  const remplir = (t, v) => String(t).replace(/\{(document|salle|date|demandeur|commune)\}/g, (m, k) => k === "commune" ? nomCommune() : (v[k] || ""));
  // Ce qu'il faut pour le modèle, à partir de la réservation et du document.
  // Envoi noté dans le dossier (le document devient verrouillé) : état des lieux (entree/sortie), convention signée (conv), convention à signer (conv-a).
  const marquerEnvoi = (dos, sn, a) => { const e = { a, le: iso(new Date()) };
    if (sn === "conv" || sn === "conv-a") dos.conv = Object.assign({}, dos.conv, sn === "conv" ? { envoi: e } : { aSigner: e });
    else { dos.edl = dos.edl || {}; dos.edl[sn] = Object.assign({}, dos.edl[sn], { envoi: e }); } };
  const phraseDoc = sn => sn === "conv" ? (/^convention/i.test(titreDoc("conv")) ? "la " + titreDoc("conv").charAt(0).toLowerCase() + titreDoc("conv").slice(1) : "le document « " + titreDoc("conv") + " »")
    : "l'" + SENS_EDL[sn].charAt(0).toLowerCase() + SENS_EDL[sn].slice(1);
  const varsCourriel = (res, pj, sn) => ({ titre: sn ? titreDoc(sn) : (pj.nom || "Document"), document: sn ? phraseDoc(sn) : "le document « " + pj.nom + " »",
    salle: salle(res.salle).nom, demandeur: res.qui || "", date: res.date ? fr(deIso(res.date), { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "" });
  const majuscule = t => t.charAt(0).toUpperCase() + t.slice(1);
  // Dans l'objet, {document} devient le titre court (« État des lieux d'entrée ») ; dans le message, la formule (« l'état des lieux d'entrée »).
  function modeleEnvoi(v) { const c = courriel(); return { objet: majuscule(remplir(c.objet, Object.assign({}, v, { document: v.titre }))), message: remplir(c.message, v) }; }
  /* Envoi d'un document de la réservation par courriel (depuis la boîte de l'appli), avec l'objet et le message modifiables. */
  function envoyerDocument(o) {
    if (o.vars && !o.message) { const m = modeleEnvoi(o.vars); o.objet = o.objet || m.objet; o.message = m.message; }
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    const multi = Array.isArray(o.docs), choisis = () => o.sansPj ? [] : multi ? o.docs.filter((d, i) => { const c = q(`[data-vd="${i}"]`); return c && c.checked; }) : [{ pj: o.pj }];
    if (multi || o.sansPj) o.pj = { nom: o.titre || "Dossier" };
    box.innerHTML = (o.sansPj ? `<h2>✉️ ${esc(o.titre)}</h2><p class="sous">Le message part depuis la boîte de l'application, avec le logo de la commune.</p>` : multi ? `<h2>📦 ${esc(o.titre || "Envoyer le dossier complet")}</h2><p class="sous">Les documents cochés partent ensemble, en pièces jointes du même e-mail, depuis la boîte de l'application. Ceux qui n'avaient pas encore été envoyés sont ensuite verrouillés.</p>`
        + `<div class="champ"><span>Documents</span><div class="v-docs">${o.docs.map((d, i) => `<label><input type="checkbox" data-vd="${i}"${d.mairie === false ? "" : " checked"}> <b>${esc(d.nom)}</b>${d.mairie === false ? ' <small class="petit">(déposé par le demandeur)</small>' : ""} <small class="petit">${esc(d.pj.nom)}${d.deja ? " · déjà envoyé le " + esc(fr(deIso(d.deja.le), { day: "numeric", month: "short" })) : d.sn ? " · 🔒 sera verrouillé" : ""}</small></label>`).join("")}</div></div>`
      : `<h2>✉️ Envoyer « ${esc(o.pj.nom)} »</h2><p class="sous">Le document part en pièce jointe, depuis la boîte de l'application.</p>`)
      + (o.avert ? `<p class="msg err">${o.avert}</p>` : "")
      + `<label class="champ"><span>À</span><input type="email" id="v-a" maxlength="120" value="${esc(o.a || "")}" placeholder="adresse e-mail"></label>`
      + `<label class="champ"><span>Objet</span><input type="text" id="v-o" maxlength="150" value="${esc(o.objet || o.pj.nom)}"></label>`
      + `<label class="champ"><span>Message</span><textarea id="v-m" maxlength="3000" rows="6">${esc(o.message || ("Bonjour,\n\nVeuillez trouver ci-joint le document « " + o.pj.nom + " ».\n\nCordialement,\nLa mairie de " + nomCommune()))}</textarea></label>`
      + `<div class="champ"><span>Aperçu — tel que le recevra le destinataire</span><div class="v-apercu" id="v-ap"></div></div>`
      + `<div class="msg" aria-live="polite"></div><div class="actions"><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn prim" data-a="ok">Envoyer</button></div>`;
    // Aperçu fidèle au courriel envoyé par le serveur (même mise en page : logo, bandeau, message, pièce jointe, pied)
    let logoUrl = ""; logoData().then(u => { logoUrl = u; apercu(); });
    const apercu = () => { const coul = P("couleur") || "#1F6B3A", com = nomCommune();
      const paras = esc(q("#v-m").value).split(/\n{2,}/).map(t => `<p style="margin:0 0 12px">${t.replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" target="_blank" rel="noopener" style="color:${esc(coul)};font-weight:bold;word-break:break-all">${u}</a>`).replace(/\n/g, "<br>")}</p>`).join("");
      q("#v-ap").innerHTML = `<div class="va-obj"><b>${esc(q("#v-o").value)}</b><small>De : Mairie ${/^[aeiouyhéèêâîô]/i.test(com) ? "d'" : "de "}${esc(com)} · À : ${esc(q("#v-a").value)}</small></div>`
        + `<div class="va-carte"><div class="va-tete" style="border-bottom-color:${esc(coul)}">${logoUrl ? `<img src="${logoUrl}" alt="">` : ""}<span>Mairie ${/^[aeiouyhéèêâîô]/i.test(com) ? "d'" : "de "}${esc(com)}</span></div>`
        + `<div class="va-corps">${paras}</div>${o.sansPj ? "" : `<div class="va-pj">`}${o.sansPj ? "" : (l => l.length > 1 ? `📎 ${l.length} pièces jointes — touchez pour les revoir :<br>` + l.map(d => `<button type="button" class="va-pjb" data-vap="${esc(d.pj.id)}">📄 ${esc(d.pj.nom)}</button>`).join("") : l[0] && l[0].pj && l[0].pj.id ? `📎 Pièce jointe — touchez pour la revoir :<br><button type="button" class="va-pjb" data-vap="${esc(l[0].pj.id)}">📄 ${esc(l[0].pj.nom)}</button>` : `📎 Pièce jointe : <b>${esc((l[0] || { pj: { nom: "aucune" } }).pj.nom)}</b>`)(choisis())}${o.sansPj ? "" : `</div>`}`
        + `<div class="va-pied">Message envoyé par la mairie de ${esc(com)} (réservation des salles municipales).</div></div>`; };
    q("#v-ap").addEventListener("click", ev => { const b = ev.target.closest("[data-vap]"); if (!b) return;
      const l = multi ? o.docs : [{ pj: o.pj }], d = l.find(x => x.pj && x.pj.id === b.dataset.vap); if (!d || !o.resId) return;
      b.disabled = true; ouvrirPj({ id: o.resId }, d.pj).catch(e => toast(e.message)).finally(() => { b.disabled = false; }); });
    ["#v-a", "#v-o", "#v-m"].forEach(x => q(x).addEventListener("input", apercu)); box.querySelectorAll("[data-vd]").forEach(c => c.addEventListener("change", apercu)); apercu();
    const ta = q("#v-m"), grandir = () => { ta.style.height = "auto"; ta.style.height = (ta.scrollHeight + 4) + "px"; }; ta.addEventListener("input", grandir); setTimeout(grandir, 0);   // tout le message visible, sans défilement dans la case
    q('[data-a="x"]').onclick = f.fermer;
    q('[data-a="ok"]').onclick = async () => {
      const a = q("#v-a").value.trim(), m = q(".msg"); if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(a)) { m.className = "msg err"; m.textContent = "Adresse e-mail invalide."; return; }
      const ch = choisis(); if (!ch.length && !o.sansPj) { m.className = "msg err"; m.textContent = "Cochez au moins un document."; return; }
      const b = q('[data-a="ok"]'); b.disabled = true; m.className = "msg"; m.textContent = "⏳ Envoi…";
      try { await api("envoyer-doc", Object.assign({ reservation: o.resId, a, objet: q("#v-o").value.trim(), message: q("#v-m").value.trim(), couleur: P("couleur") || "", logo: await logoData() }, o.sansPj ? { sansPj: true } : multi ? { pjs: ch.map(d => d.pj.id) } : { pj: o.pj.id }));
        f.fermer(); toast("Envoyé à " + a + "."); if (o.apres) o.apres(a, ch); }
      catch (e) { b.disabled = false; m.className = "msg err"; m.textContent = e.message; }
    };
  }
  /* Dossier complet : tous les documents rangés (états des lieux, convention, pièces), envoyés dans un seul e-mail.
     Ceux qui n'avaient pas encore été envoyés (états des lieux, convention) sont notés envoyés, donc verrouillés. */
  const envoiDe = (dos, sn) => sn === "conv" ? (dos.conv || {}).envoi : sn ? ((dos.edl || {})[sn] || {}).envoi : null;
  function docsDossier(r) {
    const dos = lireDossier(r), pj = pjListe(r), out = [], vus = new Set();
    // 25/12 : d'abord les documents faits et signés par la mairie (cochés d'office), puis les pièces déposées par le demandeur (décochées : il les a déjà)
    const ajout = (id, nom, sn, mairie) => { const p = pj.find(x => x.id === id); if (!p || vus.has(id)) return; vus.add(id); out.push({ pj: p, nom, sn, deja: envoiDe(dos, sn), mairie }); };
    const cv = dos.conv || {}; if (cv.pj) ajout(cv.pj, titreDoc("conv"), "conv", true);
    Object.values(dos.docs || {}).forEach(x => { if (x && x.pj) ajout(x.pj, x.nom || "Document", "", true); });
    if ((dos.regl || {}).pj) ajout(dos.regl.pj, "Règlement intérieur signé", "", true);
    if ((dos.bord || {}).pj) ajout(dos.bord.pj, "Bordereau d'envoi et attestation", "", true);
    ["entree", "sortie"].forEach(sn => { const x = (dos.edl || {})[sn] || {}; if (x.pj) ajout(x.pj, SENS_EDL[sn], sn, true); });
    etatDossier(r, dos).pieces.forEach(p => { if (p.pj) ajout(p.pj, p.nom, "", false); });
    return out;
  }
  /* Lien de dépôt : page publique (depot.html, même site pour toutes les communes) où le demandeur dépose ses pièces.
     Les fichiers arrivent rangés sur la pièce, « à vérifier » : la mairie coche la pièce une fois vérifiée. */
  const urlDepot = jeton => new URL("depot.html", location.href.split("#")[0].split("?")[0]).href + "#t=" + jeton;
  async function lienDepot(r, apres, nouveau) {
    let j; try { j = await api("depot-lien", { reservation: r.id, nouveau: !!nouveau }); } catch (e) { return toast(e.message); }
    if (j.reservation && apres) apres(j.reservation);
    const u = urlDepot(j.jeton), fi = ficheDe(r), f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    const date = fr(deIso(r.date), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    box.innerHTML = `<h2>🔗 Lien de dépôt des pièces</h2><p class="sous">${esc(r.qui)} · ${esc(salle(r.salle).nom)} · ${esc(date)}</p>`
      + `<p class="petit">Le demandeur ouvre ce lien sur son téléphone ou son ordinateur et dépose ses pièces (attestation d'assurance…), sans code d'accès. Elles arrivent rangées dans le dossier, « à vérifier » : cochez chaque pièce une fois vérifiée. Le lien est supprimé quand le dossier est soldé ou la réservation annulée (au plus tard un mois après la réservation).</p>`
      + `<label class="champ"><span>Lien personnel</span><input type="text" id="l-u" readonly value="${esc(u)}"></label>`
      + `<div class="dos-btns"><button type="button" class="lien" data-a="copier">📋 Copier le lien</button><button type="button" class="lien" data-a="ouvrir">👁️ Voir la page</button><button type="button" class="lien" data-a="nouveau">🔄 Nouveau lien (l'ancien ne marchera plus)</button></div>`
      + `<div class="msg" aria-live="polite"></div><div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="mail">✉️ Envoyer par e-mail</button></div>`;
    const dire3 = (t, cl) => { const m = q(".msg"); m.textContent = t; m.className = "msg " + (cl || ""); };
    q('[data-a="x"]').onclick = f.fermer;
    q('[data-a="copier"]').onclick = async () => { try { await navigator.clipboard.writeText(u); dire3("Lien copié : collez-le dans un SMS ou un e-mail.", "ok"); } catch { q("#l-u").select(); dire3("Sélectionné : copiez-le avec Ctrl+C (ou appui long sur téléphone)."); } };
    q('[data-a="ouvrir"]').onclick = () => window.open(u, "_blank", "noopener");
    let conf = false;
    q('[data-a="nouveau"]').onclick = () => { if (!conf) { conf = true; return dire3("Touchez de nouveau pour confirmer : l'ancien lien ne marchera plus.", "err"); } f.fermer(); lienDepot(r, apres, true); };
    q('[data-a="mail"]').onclick = () => { f.fermer();
      envoyerDocument({ resId: r.id, sansPj: true, titre: "Envoyer le lien de dépôt", a: (fi && fi.email) || "", objet: "Vos pièces pour la réservation — " + salle(r.salle).nom + " — " + date,
        message: "Bonjour,\n\nPour votre réservation de la salle « " + salle(r.salle).nom + " » du " + date + ", vous pouvez déposer les pièces demandées (attestation d'assurance…) en suivant ce lien personnel :\n\n" + u + "\n\nIl suffit de toucher « Déposer » en face de chaque pièce, puis de choisir le fichier ou de prendre une photo.\n\nCordialement,\nLa mairie de " + nomCommune() }); };
  }
  /* 26/12 (demande de Laurent) : avant l'envoi, chaque document de la salle pas encore dans le dossier est pré-rempli
     (salle, date, demandeur…), signé du tampon de la mairie et rangé dans le dossier. Il reste « à faire » : le demandeur
     le complète, le signe et le retourne par le lien de dépôt. */
  async function signerDocsSalle(r) {
    const dos = JSON.parse(JSON.stringify(lireDossier(r))); dos.docs = dos.docs || {};
    const ids0 = new Set(pjListe(r).map(p => p && p.id));
    const manquent = documentsSalle(r.salle).filter(dc => { const x = dos.docs[dc.id] || {}; return !x.pj || !ids0.has(x.pj); });   // pièce perdue (envoi raté) : refaite
    if (!manquent.length) return r;
    const fi = ficheDe(r), sa = salle(r.salle), sig = await tamponDataUrl().catch(() => ""), logo = await logoDataUrl(), pjs = pjListe(r).slice();
    const v = { dateIso: r.date, commune: nomCommune(), salle: sa.nom, date: r.date ? fr(deIso(r.date), { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "", debut: r.debut || "", fin: r.fin || "", objet: r.objet || "", demandeur: r.qui || "",
      contact: (fi && fi.contact) || "", adresse: (fi && fi.adresse) || "", telephone: (fi && fi.telephone) || "", email: (fi && fi.email) || "", aujourdhui: fr(new Date(), { day: "numeric", month: "long", year: "numeric" }) };
    try {
      for (let i = 0; i < manquent.length; i++) { const dc = manquent[i]; jaugeFlot("🔴 Signature : " + dc.nom, i / manquent.length, "envoi");
        const champs = {}; champsDoc(dc).forEach(k => { const x = valeurAuto(k, v); if (x) champs[k] = x; if (/^(salle|nom de la salle)$/.test(nomCle(k))) champs[k] = sa.nom; });
        const pages = await pagesDoc(dc, { champs, cases: {}, logo, sig: sig ? { commune: sig } : {} });
        const nom = (dc.nom + " " + (r.qui || "")).replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 70) + ".pdf";
        const d = await preparerPj(new File([await pdfDePages(pages)], nom, { type: "application/pdf" })); delete d.mini;
        const j = await api("pj-ajouter", d); pjs.push(j.pj);
        dos.docs[dc.id] = { nom: dc.nom, pj: j.pj.id, mode: "tampon", tampon: iso(new Date()) }; }
      jaugeFlot("🔴 Signature des documents", 1, "enregistrement");
      const j = await api("reserver", { reservation: Object.assign({}, r, { dossier: dos, pj: pjs }) }); majTout(j.reservation); rendre();
      toast(manquent.length + " document" + (manquent.length > 1 ? "s" : "") + " de la salle " + (sig ? "signé" + (manquent.length > 1 ? "s" : "") + " du tampon de la mairie" : "préparé" + (manquent.length > 1 ? "s" : "") + " (aucun tampon réglé : ⚙️ Paramètres → Tampon)") + " et rangé" + (manquent.length > 1 ? "s" : "") + " dans le dossier.");
      return j.reservation;
    } finally { jaugeFlot(null); }
  }
  async function envoyerDossier(r, apres) {
    jaugeFlot("📦 Préparation du dossier", 0, "préparation");
    try { const r2 = await signerDocsSalle(r); if (r2 !== r) { r = r2; if (apres) apres(r2); } } catch (e) { jaugeFlot(null); return toast("Documents de la salle non signés : " + e.message); }
    jaugeFlot("📦 Préparation du message", .6, "envoi");
    const docs = docsDossier(r);
    const fi = ficheDe(r), date = r.date ? fr(deIso(r.date), { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "";
    // 25/12 : le message rappelle ce qui manque encore et donne le lien de dépôt pour retourner les documents
    const manque = etatDossier(r, lireDossier(r)).manque.filter(p => !p.ok).map(p => p.nom);
    let lien = ""; if (!["soldee", "annulee", "terminee"].includes(statutDe(r))) try { const j = await api("depot-lien", { reservation: r.id, nouveau: false }); lien = urlDepot(j.jeton); if (j.reservation) { majTout(j.reservation); r = j.reservation; } } catch {}
    const m0 = modeleEnvoi({ titre: "Dossier de réservation", document: "les documents de votre dossier de réservation, signés par la mairie", salle: salle(r.salle).nom, demandeur: r.qui || "", date });
    const aSigner = Object.values(lireDossier(r).docs || {}).some(x => x && x.pj && x.mode === "tampon" && !x.fait);
    const ajoutMsg = (aSigner ? "\n\nMerci de compléter et de signer les documents ci-joints, déjà signés par la mairie." : "") + (manque.length ? "\n\nIl nous manque encore : " + manque.join(", ") + "." : "") + (lien ? "\n\nPour nous retourner vos documents (pièces demandées, documents signés), déposez-les ici, sans code :\n" + lien : "");
    const msg = ajoutMsg ? m0.message.replace(/(\n\n(?:Cordialement|Bien cordialement|Bonne journée)[\s\S]*)$/i, ajoutMsg + "$1") : m0.message;
    jaugeFlot(null);
    // 26/12 : salle sans document importé → dit clairement que le mail partira sans pièce jointe
    const avert = !docs.length ? "⚠️ <b>Aucune pièce jointe</b> : aucun document n'est importé pour « " + esc(salle(r.salle).nom) + " ». Le message partira avec le lien de dépôt seulement. Pour en joindre : ⚙️ Paramètres → Documents, ouvrez un document et cochez cette salle dans « Pour quelles salles ? », ou importez-en un avec ➕."
      : !docs.some(d => d.mairie) ? "⚠️ Aucun document de la mairie dans ce dossier : seules les pièces déposées par le demandeur sont proposées." : "";
    envoyerDocument({ resId: r.id, docs, avert, sansPj: !docs.length, titre: "Envoyer le dossier au demandeur", a: (fi && fi.email) || "", objet: m0.objet, message: msg === m0.message && ajoutMsg ? m0.message + ajoutMsg : msg,
      apres: async (a, ch) => {
        const dos = JSON.parse(JSON.stringify(lireDossier(r))); let n = 0;
        ch.forEach(d => { if (d.sn && !envoiDe(dos, d.sn)) { marquerEnvoi(dos, d.sn, a); n++; } });
        // 26/12 : trace de chaque envoi du dossier (jour, heure, destinataire, pièces jointes), visible dans la réservation
        dos.envois = (dos.envois || []).concat({ le: iso(new Date()) + "T" + new Date().toTimeString().slice(0, 5), a, pj: ch.map(d => String(d.nom || "").slice(0, 80)), lien: !!lien }).slice(-20);
        try { const j = await api("reserver", { reservation: Object.assign({}, r, { dossier: dos }) }); majTout(j.reservation); rendre(); toast("Dossier envoyé à " + a + (ch.length ? " avec " + ch.length + " pièce" + (ch.length > 1 ? "s" : "") + " jointe" + (ch.length > 1 ? "s" : "") : " (sans pièce jointe)") + (n ? ", " + n + " document" + (n > 1 ? "s" : "") + " verrouillé" + (n > 1 ? "s" : "") : "") + " : envoi noté dans le dossier."); if (apres) apres(j.reservation); }
        catch (e) { toast("Envoi fait, mais pas encore noté dans le dossier : " + e.message); }
      } });
  }
  // Pages A4 (150 dpi) dessinées sur des canvas : servent au PDF signé comme à l'impression.
  function pagesEdl(d) {
    const W = 1240, H = 1754, M = 90, pages = [];
    let c, g, y;
    const R = RES_DOC(1.6), page = () => { c = document.createElement("canvas"); c.width = Math.round(W * R); c.height = Math.round(H * R); g = c.getContext("2d"); g.scale(R, R); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.fillStyle = "#111"; g.textBaseline = "top"; pages.push(c); y = M; };
    const police = (t, gras) => { g.font = (gras ? "600 " : "") + t + "px Helvetica, Arial, sans-serif"; };
    const lignes = (txt, larg) => { const out = []; String(txt || "").split("\n").forEach(par => { let l = ""; par.split(/\s+/).forEach(m => { const t = l ? l + " " + m : m; if (g.measureText(t).width > larg && l) { out.push(l); l = m; } else l = t; }); out.push(l); }); return out; };
    const place = h => { if (y + h > H - M) page(); };
    const texte = (t, x, larg, taille, gras, coul) => { police(taille, gras); g.fillStyle = coul || "#111"; const ls = lignes(t, larg); ls.forEach((l, i) => g.fillText(l, x, y + i * taille * 1.3)); return ls.length * taille * 1.3; };
    const caseC = (x, yy, coche) => { g.strokeStyle = "#333"; g.lineWidth = 2; g.strokeRect(x, yy, 22, 22); if (coche) { g.beginPath(); g.moveTo(x + 4, yy + 12); g.lineTo(x + 9, yy + 18); g.lineTo(x + 19, yy + 4); g.lineWidth = 3.5; g.stroke(); } };
    page();
    let lw = 0;
    if (d.logo) { const k = Math.min(220 / d.logo.width, 150 / d.logo.height); lw = d.logo.width * k; g.drawImage(d.logo, W - M - lw, M, lw, d.logo.height * k); lw += 20; }
    y += texte(d.commune, M, W - 2 * M - lw, 26, false, "#555");
    y += texte(SENS_EDL[d.sens], M, W - 2 * M - lw, 46, true) + 10;
    const info = [["Salle", d.salle], ["Date", d.date], ["Horaires", d.horaires], ["Demandeur", d.demandeur], ["Contact", d.contact]].filter(x => x[1]);
    info.forEach(([k, v]) => { police(24, true); g.fillText(k, M, y); const h = texte(v, M + 200, W - 2 * M - 200, 24); y += Math.max(h, 32); });
    if (d.intro) { y += 8; y += texte(d.intro, M, W - 2 * M, 21, false, "#333"); }
    y += 18;
    // Tableau des points
    const xE = d.sens === "sortie" ? 640 : 560, cols = [xE, xE + 120, xE + 250];
    const entete = () => { g.fillStyle = "#eee"; g.fillRect(M, y, W - 2 * M, 40); police(21, true); g.fillStyle = "#111"; g.fillText("Point vérifié", M + 10, y + 10); if (d.sens === "sortie") g.fillText("À l'entrée", 470, y + 10); ETATS_EDL.forEach((e, i) => g.fillText(e[1], cols[i] + 30, y + 10)); g.fillText("Observations", xE + 400, y + 10); y += 44; };
    entete();
    d.items.forEach(it => {
      if (it.rub) { if (y + 44 + 46 > H - M - 40) { page(); entete(); } g.fillStyle = "#dfe8f3"; g.fillRect(M, y + 4, W - 2 * M, 36); police(22, true); g.fillStyle = "#13325b"; g.fillText(it.nom, M + 10, y + 11); y += 44; return; }
      police(20); const obs = lignes(it.o || "", W - M - (xE + 400) - 10); let haut = Math.max(d.rub ? 38 : 46, obs.length * 26 + (d.rub ? 10 : 16)) + (it.compte ? 26 : 0) + (it.nph ? 26 : 0);
      if (it.compte && d.rub) haut -= 26;
      if (y + haut > H - M - 40) { page(); entete(); }
      if (d.rub) {   // rangé par pièce : nom et nombre sur une ligne, police réduite si la colonne est étroite
        const lb = it.nom + (it.compte ? " · " + (it.n !== "" && it.n != null ? it.n : "____") : ""), larg = (d.sens === "sortie" ? 470 : xE) - M - 24; let t = 20;
        do { police(t, true); } while (g.measureText(lb).width > larg && --t > 13); g.fillStyle = "#111"; g.fillText(lb, M + 10, y + 8);
      } else { police(22, true); g.fillStyle = "#111"; g.fillText(it.nom, M + 10, y + 10); }
      if (it.compte && !d.rub) { police(20); g.fillStyle = "#333"; g.fillText("Nombre : " + (it.n !== "" && it.n != null ? it.n : "______"), M + 10, y + 40); }
      if (it.nph) { police(18); g.fillStyle = "#555"; g.fillText(it.nph + " photo" + (it.nph > 1 ? "s" : "") + " (en annexe)", M + 10, y + (it.compte ? 66 : 40)); }
      if (d.sens === "sortie" && it.entree) { police(19); g.fillStyle = "#555"; g.fillText(it.entree, 470, y + 12); }
      ETATS_EDL.forEach((e, i) => caseC(cols[i], y + (d.rub ? 7 : 10), it.e === e[0]));
      police(20); g.fillStyle = "#111"; obs.forEach((l, i) => g.fillText(l, xE + 400, y + 10 + i * 26));
      y += haut; g.strokeStyle = "#ccc"; g.lineWidth = 1; g.beginPath(); g.moveTo(M, y); g.lineTo(W - M, y); g.stroke();
    });
    y += 20;
    place(130); police(24, true); g.fillText("Observations générales", M, y); y += 36;
    if (d.obs) y += texte(d.obs, M, W - 2 * M, 22) + 10; else { g.strokeStyle = "#bbb"; for (let i = 0; i < 2; i++) { g.beginPath(); g.moveTo(M, y + 34); g.lineTo(W - M, y + 34); g.stroke(); y += 40; } }
    if (d.caution) { y += 10; place(80); y += texte(d.caution, M, W - 2 * M, 22, true) + 10; }
    // Annexe photos d'abord (à partir de la page 2), deux par ligne avec le point concerné ; la signature vient ensuite, à la fin du document.
    if ((d.photos || []).length) {
      page(); y += texte("Photos — " + SENS_EDL[d.sens].toLowerCase(), M, W - 2 * M, 34, true) + 14;
      const lw = (W - 2 * M - 30) / 2, lh = lw * .75;
      d.photos.forEach((ph, i) => {
        if (i % 2 === 0) { if (i) y += lh + 56; if (y + lh + 50 > H - M - 40) { page(); } }
        const x = M + (i % 2) * (lw + 30), k = Math.min(lw / ph.img.width, lh / ph.img.height), w = ph.img.width * k, h = ph.img.height * k;
        g.fillStyle = "#f2f2f2"; g.fillRect(x, y, lw, lh); g.drawImage(ph.img, x + (lw - w) / 2, y + (lh - h) / 2, w, h);
        police(20, true); g.fillStyle = "#111"; g.fillText(ph.nom, x, y + lh + 10);
      });
      y += lh + 70;
    }
    // Signatures, en fin de document
    y += 14; place(d.mention ? 330 : 270);
    if (d.mention) y += texte(d.mention, M, W - 2 * M, 21, false, "#222") + 14;
    y += texte("Fait le " + d.faitLe + (d.papier ? "" : ", signé sur l'écran") + ".", M, W - 2 * M, 22) + 16;
    const bloc = (x, titre, s) => { police(22, true); g.fillStyle = "#111"; g.fillText(titre, x, y); police(20); g.fillText(s.nom || "Nom : ____________________", x, y + 32); g.strokeStyle = "#999"; g.lineWidth = 1.5; g.strokeRect(x, y + 60, 440, 151); if (s.img) g.drawImage(s.img, x + 4, y + 64, 432, 143); };
    bloc(M, "Pour la commune", d.gest); bloc(W / 2 + 10, "Le demandeur", d.dem);
    // Constat de détérioration de matériel (document papier « annexe 3 B ») : dégâts, coût retenu sur la caution, signatures.
    if (d.constat) {
      const k0 = d.constat; page(); y += texte(d.commune, M, W - 2 * M, 24, false, "#555");
      y += texte("Constat de détérioration de matériel", M, W - 2 * M, 40, true) + 16;
      [["Salle", d.salle], ["Location du", k0.location], ["Preneur", d.demandeur], ["Date du constat", k0.le], ["Constat effectué par", k0.par || "________________________"]].forEach(([a, b]) => { police(23, true); g.fillStyle = "#111"; g.fillText(a, M, y); const h = texte(b, M + 280, W - 2 * M - 280, 23); y += Math.max(h, 34); });
      y += 12; police(24, true); g.fillStyle = "#111"; g.fillText("Détail des dégâts", M, y); y += 38;
      if (k0.degats.length) k0.degats.forEach(t => { place(40); y += texte("• " + t, M + 10, W - 2 * M - 10, 22) + 6; });
      else { g.strokeStyle = "#bbb"; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(M, y + 34); g.lineTo(W - M, y + 34); g.stroke(); y += 42; } }
      y += 14; police(24, true); g.fillText("Coût des réparations : " + (k0.cout || "______________ €"), M, y); y += 46;
      y += texte("Nota : la commune se réserve un délai de huit jours pour constater d'éventuels dégâts non visibles le jour de l'état des lieux. Le coût des réparations est déduit de la caution ; s'il la dépasse, le reste est réglé par chèque à l'ordre du Trésor public.", M, W - 2 * M, 20, false, "#333") + 24;
      place(260); bloc(M, "Le responsable des salles", d.gest); bloc(W / 2 + 10, "Le preneur", d.dem);
    }
    // Sur chaque page : pied (document, page n/N) et paraphes des deux parties (signatures en petit, ou cases à parapher sur papier) ;
    // à partir de la 2e page, rappel en tête avec le logo de la commune.
    pages.forEach((p, i) => {
      const k = p.getContext("2d"); k.textBaseline = "top";
      k.font = "18px Helvetica, Arial, sans-serif"; k.fillStyle = "#777"; k.fillText(SENS_EDL[d.sens] + " · " + d.salle + " · " + d.date + " · page " + (i + 1) + "/" + pages.length, M, H - 62);
      if (pages.length > 1 && i < pages.length - 1) [["Commune", d.gest], ["Demandeur", d.dem]].forEach(([t, sg], j) => {   // la dernière page porte la signature : pas de paraphe
        const x = W - M - 260 + j * 135, yy = H - 84;
        k.strokeStyle = "#999"; k.lineWidth = 1.2; k.strokeRect(x, yy, 125, 52);
        k.font = "13px Helvetica, Arial, sans-serif"; k.fillStyle = "#777"; k.fillText("Paraphe " + t.toLowerCase(), x + 4, yy - 16);
        if (sg.img) k.drawImage(sg.img, x + 3, yy + 3, 119, 46);
      });
      if (i > 0) {
        if (d.logo) { const r = Math.min(110 / d.logo.width, 56 / d.logo.height); k.drawImage(d.logo, W - M - d.logo.width * r, 22, d.logo.width * r, d.logo.height * r); }
        k.font = "18px Helvetica, Arial, sans-serif"; k.fillStyle = "#555"; k.fillText(d.commune + " — " + SENS_EDL[d.sens] + " (suite)", M, 40);
      }
    });
    return pages;
  }
  /* Netteté des documents (22/12 : « un peu flou » à l'impression) : les pages sont dessinées 2 fois plus fines (300 points par pouce au lieu de 150),
     1,6 fois pour l'état des lieux qui a beaucoup de pages (mémoire des téléphones), et le JPEG du PDF est moins compressé. */
  const RES_DOC = r => r;
  // PDF minimal : une image JPEG par page A4.
  async function pdfDePages(pages) {
    const enc = new TextEncoder(), parts = [], off = []; let len = 0;
    const push = x => { const b = typeof x === "string" ? enc.encode(x) : x; parts.push(b); len += b.length; };
    const obj = (id, corps) => { off[id] = len; push(id + " 0 obj\n"); corps(); push("\nendobj\n"); };
    const jpegs = await Promise.all(pages.map(c => new Promise(ok => c.toBlob(b => b.arrayBuffer().then(a => ok(new Uint8Array(a))), "image/jpeg", .9))));
    const W = 595.28, H = 841.89, n = pages.length;
    push("%PDF-1.4\n");
    obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
    obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => (3 + 3 * i) + " 0 R").join(" ")}] >>`));
    pages.forEach((c, i) => {
      const pg = 3 + 3 * i, ct = `q ${W} 0 0 ${H} 0 0 cm /I${i} Do Q`;
      obj(pg, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /I${i} ${pg + 1} 0 R >> >> /Contents ${pg + 2} 0 R >>`));
      obj(pg + 1, () => { push(`<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegs[i].length} >>\nstream\n`); push(jpegs[i]); push("\nendstream"); });
      obj(pg + 2, () => push(`<< /Length ${ct.length} >>\nstream\n${ct}\nendstream`));
    });
    const nb = 3 + 3 * n, xref = len;
    push(`xref\n0 ${nb}\n0000000000 65535 f \n` + off.slice(1).map(o => String(o).padStart(10, "0") + " 00000 n \n").join(""));
    push(`trailer\n<< /Size ${nb} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    return new Blob(parts, { type: "application/pdf" });
  }
  // Impression : les pages dans un cadre caché, puis la boîte d'impression du navigateur.
  function imprimerPages(pages) {
    const fr0 = document.createElement("iframe"); fr0.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0"; document.body.appendChild(fr0);
    const doc = fr0.contentDocument; doc.open();
    doc.write(`<!doctype html><title>État des lieux</title><style>@page{size:A4;margin:0}body{margin:0}img{width:210mm;height:297mm;display:block;page-break-after:always}</style>${pages.map(p => `<img src="${p.toDataURL("image/png")}">`).join("")}`);
    doc.close();
    setTimeout(() => { try { fr0.contentWindow.focus(); fr0.contentWindow.print(); } catch (e) { toast(e.message); } setTimeout(() => fr0.remove(), 60000); }, 400);
  }
  // Zone de signature au doigt ou à la souris.
  /* 22/12 : la zone de signature est verrouillée tant qu'on n'a pas touché « ✍️ Signer ici » : on peut faire défiler la page par-dessus
     sans laisser de trait. « Effacer » la rouvre. */
  function zoneSignature(cv) {
    const g = cv.getContext("2d"); let trace = false, vide = true, touche = false;
    let w = cv.parentNode; if (!w.classList || !w.classList.contains("sig-w")) { w = document.createElement("div"); w.className = "sig-w"; cv.parentNode.insertBefore(w, cv); w.appendChild(cv); }
    const ouv = document.createElement("button"); ouv.type = "button"; ouv.className = "sig-on"; w.appendChild(ouv);
    const verrou = on => { cv.classList.toggle("verr", on); ouv.hidden = !on; ouv.textContent = vide ? "✍️ Toucher ici pour signer" : "✍️ Modifier la signature"; ouv.classList.toggle("coin", !vide); };
    ouv.onclick = () => verrou(false); verrou(true);
    const ajuster = () => { const r = cv.getBoundingClientRect(); cv.width = Math.max(200, Math.round(r.width * 2)); cv.height = Math.round(cv.width * 162 / 472); g.lineWidth = 4; g.lineCap = g.lineJoin = "round"; g.strokeStyle = "#13325b"; };
    ajuster();
    const pt = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
    cv.addEventListener("pointerdown", e => { if (cv.classList.contains("verr")) return; e.preventDefault(); cv.setPointerCapture(e.pointerId); trace = true; vide = false; touche = true; const [x, y] = pt(e); g.beginPath(); g.moveTo(x, y); g.lineTo(x + .1, y); g.stroke(); });
    cv.addEventListener("pointermove", e => { if (!trace) return; const [x, y] = pt(e); g.lineTo(x, y); g.stroke(); });
    // Protégée dès qu'on a fini de signer : reverrouillée 1,5 s après le dernier trait (un passage du doigt ne l'abîme plus)
    let tv = 0; ["pointerup", "pointercancel"].forEach(t => cv.addEventListener(t, () => { trace = false; clearTimeout(tv); tv = setTimeout(() => { if (!trace && !vide) verrou(true); }, 1500); }));
    cv.addEventListener("pointerdown", () => clearTimeout(tv));
    return { vide: () => vide, touche: () => touche, effacer: () => { g.clearRect(0, 0, cv.width, cv.height); vide = true; touche = true; verrou(false); },
      // Signature déjà faite (reprise pour une modification) : redessinée telle quelle
      charger: url => new Promise(ok => { const i = new Image(); i.onload = () => { g.drawImage(i, 0, 0, cv.width, cv.height); vide = false; verrou(true); ok(); }; i.onerror = () => ok(); i.src = url; }),
      // Image réduite (gardée dans le dossier, quelques kilo-octets)
      // Image compacte (1 à 2 Ko) : réduite, en deux couleurs (trait ou rien), pour tenir dans le dossier
      compacte: () => { if (vide) return ""; const c = document.createElement("canvas"); c.width = 300; c.height = 103; const k = c.getContext("2d"); k.drawImage(cv, 0, 0, c.width, c.height);
        const im = k.getImageData(0, 0, c.width, c.height), d = im.data; for (let i = 0; i < d.length; i += 4) { const on = d[i + 3] > 70; d[i] = 19; d[i + 1] = 50; d[i + 2] = 91; d[i + 3] = on ? 255 : 0; }
        k.putImageData(im, 0, 0); return c.toDataURL("image/png"); } };
  }
  /* 🔴 Zone « Pour la commune » avec le tampon de la mairie (22/12) : un appui sur « Apposer le tampon » le pose (bruit de tampon), un autre le retire.
     Même interface que zoneSignature ; « tampon » est gardé dans le dossier à la place d'une image. Sans tampon réglé : signature au doigt. */
  const zoneCommune = cv => CACHET_IMG ? zoneTampon(cv) : zoneSignature(cv);
  // Représentant de la commune (⚙️ Paramètres → Tampon de la mairie) : pré-rempli dans « Pour la commune »
  const representant = () => String(((DATA.reglages || {}).tampon || {}).representant || "");
  function zoneTampon(cv) {
    const g = cv.getContext("2d"); let pose = false, touche = false;
    const bloc = cv.parentNode, ef = bloc && bloc.querySelector('[data-ef="g"]'); if (ef) ef.hidden = true;
    cv.classList.add("tp-z"); const bt = document.createElement("button"); bt.type = "button"; bt.className = "btn tp-b"; cv.after(bt);
    const dess = () => { const r = cv.getBoundingClientRect(); cv.width = Math.max(200, Math.round(r.width * 2)); cv.height = Math.round(cv.width * 162 / 472); g.clearRect(0, 0, cv.width, cv.height);
      if (pose && CACHET_IMG) { const h = cv.height * .94, k = h / CACHET_IMG.height, w = CACHET_IMG.width * k; g.save(); g.translate(cv.width * .62, cv.height / 2); g.rotate(-.1); g.globalAlpha = .93; g.drawImage(CACHET_IMG, -w / 2, -h / 2, w, h); g.restore(); }
      bt.textContent = pose ? "Retirer le tampon" : "🔴 Apposer le tampon de la mairie"; bt.classList.toggle("prim", !pose); cv.classList.toggle("pose", pose); };
    bt.onclick = () => { pose = !pose; touche = true; if (pose) { sonTampon(); cv.classList.remove("coup"); void cv.offsetWidth; cv.classList.add("coup"); } dess(); cv.dispatchEvent(new Event("pointerup")); };
    dess();
    return { tampon: true, vide: () => !pose, touche: () => touche, effacer: () => { pose = false; touche = true; dess(); }, charger: v => { pose = !!v; dess(); return Promise.resolve(); }, compacte: () => pose ? "tampon" : "" };
  }
  /* Fenêtre de l'état des lieux. ctx : { st (réservation en cours), sens, jour, fiche, envoyerPj(file), apres() } */
  function etatDesLieux(ctx) {
    const { st, sens } = ctx, D = st.dos, E = Object.assign({ items: {} }, (D.edl || {})[sens]), ent = (D.edl || {}).entree || { items: {} };
    const c = D.caution || {}, fi = ctx.fiche, auj = iso(new Date());
    let mode = E.mode || "ecran", caution = { decision: c.retenue ? "retenir" : "rendre", retenue: c.retenue || "", motif: c.motif || "" };
    const conf = edlConf(st.salle), tous = conf.points, it0 = tous.filter(p => !p.rub);
    // Rangé par pièce (rubriques) : tout est « Bon » d'office, avec le nombre prévu et les défauts déjà connus ; on ne touche qu'aux lignes à signaler.
    const RUB = tous.some(p => p.rub), neuf = !E.fait && !Object.keys(E.items || {}).length;
    // À la sortie, les points repartent de l'entrée (état et nombre) : on ne change que ce qui a bougé.
    const items = {}; it0.forEach(p => { const en = (ent.items || {})[p.id] || {};
      items[p.id] = Object.assign({ e: "", n: "", o: "", ph: [] }, RUB && neuf ? { e: "bon", n: p.prevu || "", o: p.avant || "" } : {},
        sens === "sortie" && !E.fait ? Object.assign({ e: en.e || (RUB ? "bon" : ""), n: en.n || (RUB ? p.prevu || "" : "") }, RUB && neuf && en.o ? { o: en.o } : {}) : {}, (E.items || {})[p.id]); });
    const ouvertes = new Set();
    // Ligne à signaler : état autre que « Bon », remarque nouvelle, nombre différent du prévu, ou photo.
    const aSignaler = p => { const v = items[p.id]; return (v.e && v.e !== "bon") || (v.o && v.o !== (p.avant || "")) || (p.prevu && v.n !== "" && v.n !== p.prevu) || (v.ph || []).length; };
    const groupes = () => { const g = []; tous.forEach(p => { if (p.rub) g.push({ r: p, l: [] }); else { if (!g.length) g.push({ r: { id: "_", nom: "Général" }, l: [] }); g[g.length - 1].l.push(p); } }); return g.filter(x => x.l.length); };
    const resume = l => { const n = l.filter(aSignaler).length, vides = l.filter(p => !items[p.id].e).length; return n ? `⚠️ ${n} à signaler` : vides ? `${vides} à vérifier` : `✓ RAS · ${l.length}`; };
    let constat = !!(D.edl && D.edl.sortie && D.edl.sortie.constat);
    let obs = E.obs || "", nomG = E.gest || representant(), nomD = E.dem || (fi && fi.contact) || st.qui || "", sigs = Object.assign({}, E.sign);   // signatures reprises pour « refaire »
    let envA = (E.envoi || {}).a || (fi && fi.email) || "", envOn = !!envA;
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large");
    const sa = salle(st.salle), jourTxt = fr(deIso(ctx.jour), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    let sigG = null, sigD = null;
    /* Brouillon sur le téléphone (21/12) : si l'iPhone ferme la page pendant une photo (mémoire), la saisie (états, nombres,
     * observations, photos déjà envoyées) est reprise à la réouverture de l'état des lieux. Effacé une fois l'état des lieux terminé. */
    const CLE_EDL = "salles-edl-" + (st.id || "nouvelle") + "-" + sens;
    const brouillon = () => { try { lire(); localStorage.setItem(CLE_EDL, JSON.stringify({ t: Date.now(), items, obs })); } catch {} };
    if (!E.fait) try { const b = JSON.parse(localStorage.getItem(CLE_EDL) || "null");
      if (b && Date.now() - b.t < 3 * 864e5) { Object.keys(b.items || {}).forEach(id => { if (items[id]) items[id] = Object.assign(items[id], b.items[id], { ph: (b.items[id].ph || []).filter(x => st.pj.some(y => y.id === x)) }); }); if (b.obs) obs = b.obs; } } catch {}
    function lire() {
      box.querySelectorAll("[data-en]").forEach(x => { items[x.dataset.en].n = x.value.trim(); });
      box.querySelectorAll("[data-eo]").forEach(x => { items[x.dataset.eo].o = x.value.trim().slice(0, 200); });
      const o = q("#e-obs"); if (o) obs = o.value.trim().slice(0, 1000);
      const g = q("#e-nomg"); if (g) nomG = g.value.trim().slice(0, 60); const dd = q("#e-nomd"); if (dd) nomD = dd.value.trim().slice(0, 60);
      // signatures : reprises telles quelles, sauf si on a redessiné ou effacé
      if (sigG && q("#e-sg") && sigG.touche()) sigs.g = sigG.compacte() || ""; if (sigD && q("#e-sd") && sigD.touche()) sigs.d = sigD.compacte() || "";
      const ea = q("#e-mail"); if (ea) envA = ea.value.trim(); const ec = q("#e-envc"); if (ec) envOn = ec.checked;
      const r = q("#e-ret"); if (r) caution.retenue = r.value.trim().replace(",", "."); const m = q("#e-mot"); if (m) caution.motif = m.value.trim().slice(0, 200);
    }
    const degats = () => it0.filter(p => items[p.id].e === "mauvais" || ((items[p.id].o || "") && items[p.id].o !== (p.avant || "") && items[p.id].e && items[p.id].e !== "bon")).map(p => p.nom + (items[p.id].o ? " : " + items[p.id].o : ""));
    const avecConstat = () => sens === "sortie" && (q("#e-constat") ? q("#e-constat").checked : (constat || degats().length > 0 || (caution.decision === "retenir" && num(caution.retenue))));
    const donnees = (papier, imgs, vierge) => ({
      constat: avecConstat() ? { location: jourTxt, degats: degats().concat(caution.motif ? ["Motif de la retenue : " + caution.motif] : []), cout: caution.decision === "retenir" && num(caution.retenue) ? euros(caution.retenue) : "", par: papier ? "" : nomG,
        le: papier ? "____ / ____ / ________" : fr(new Date(), { day: "numeric", month: "long", year: "numeric" }) } : null,
      rub: RUB,
      sens, papier, commune: "Commune de " + nomCommune(), salle: sa.nom, date: jourTxt, horaires: st.debut + " – " + st.fin,
      demandeur: st.qui, contact: fi ? [fi.contact, fi.telephone].filter(Boolean).join(" · ") : "", intro: conf.intro, mention: mentionEdl(sens === "entree" ? conf.mention : conf.mention_sortie, papier), photos: imgs && imgs.photos, logo: imgs && imgs.logo,
      items: tous.map(p => { if (p.rub) return { rub: true, nom: p.nom }; const v = vierge ? { e: "", n: p.prevu || "", o: p.avant || "", ph: [] } : items[p.id], en = vierge ? {} : (ent.items || {})[p.id] || {}; return { nom: p.nom, compte: !!p.compte, e: v.e, n: v.n, o: v.o, nph: (v.ph || []).filter(id => st.pj.some(x => x.id === id)).length, entree: sens === "sortie" ? [en.e ? lib(ETATS_EDL, en.e) : "", en.n ? "nb " + en.n : ""].filter(Boolean).join(" · ") : "" }; }),
      obs: vierge ? "" : obs, faitLe: papier ? "____ / ____ / ________" : fr(new Date(), { day: "numeric", month: "long", year: "numeric" }),
      caution: sens === "sortie" && num(c.montant) ? (caution.decision === "retenir" && num(caution.retenue) ? "Caution de " + euros(c.montant) + " : " + euros(caution.retenue) + " retenus" + (caution.motif ? " (" + caution.motif + ")" : "") + ", le reste rendu." : "Caution de " + euros(c.montant) + " : rendue en totalité.") : "",
      gest: { nom: papier ? "" : nomG, img: imgs && imgs.g }, dem: { nom: papier ? "" : nomD, img: imgs && imgs.d },
    });
    function dessiner(msg, cl) {
      const doc = E.pj && st.pj.find(x => x.id === E.pj);
      const ligne = p => { const v = items[p.id], en = (ent.items || {})[p.id] || {}, phs = (v.ph || []).map(id => st.pj.find(x => x.id === id)).filter(Boolean);
            return `<div class="e-i"><div class="e-n"><b>${esc(p.nom)}</b>${sens === "sortie" && (en.e || en.n) ? `<small>entrée : ${esc([en.e ? lib(ETATS_EDL, en.e) : "", en.n ? "nb " + en.n : ""].filter(Boolean).join(" · "))}</small>` : ""}</div>`
              + `<div class="e-c">${ETATS_EDL.map(e => `<button type="button" class="e-b e-${e[0]}${v.e === e[0] ? " on" : ""}" data-ei="${esc(p.id)}" data-e="${e[0]}">${e[1]}</button>`).join("")}${p.compte ? `<input type="text" inputmode="numeric" data-en="${esc(p.id)}" value="${esc(v.n)}" placeholder="Nb" aria-label="Nombre de ${esc(p.nom)}">` : ""}</div>`
              + `<input type="text" class="e-o" data-eo="${esc(p.id)}" value="${esc(v.o)}" maxlength="200" placeholder="${p.avant ? "Déjà noté : " + esc(p.avant) : "Observation"}">`
              + (p.photo || RUB ? `<div class="e-phs"><label class="lien e-ph">📷 Photo<input type="file" accept="image/*" capture="environment" multiple data-ep="${esc(p.id)}" hidden></label><label class="lien e-ph">🖼️ Galerie<input type="file" accept="image/*" multiple data-ep="${esc(p.id)}" hidden></label>${phs.map(x => `<button type="button" class="e-mini" data-epv="${esc(x.id)}" title="${esc(x.nom)}">${(st.minis || {})[x.id] ? `<img src="${st.minis[x.id]}" alt="" loading="lazy">` : "🖼️"}</button><button type="button" class="pj-x" data-epx="${esc(p.id)}|${esc(x.id)}" aria-label="Retirer la photo">✕</button>`).join("")}</div>` : "")
              + `</div>`; };
      const haut = `<h2>${SENS_EDL[sens]}</h2><p class="sous">${esc(sa.nom)} · ${esc(jourTxt)} · ${esc(st.qui || "")}${E.fait ? ` · <b>fait le ${esc(fr(deIso(E.fait), { day: "numeric", month: "short" }))}</b>${doc ? ` <button type="button" class="lien" data-a="voir">📄 voir</button>` : ""}` : ""}</p>`
        + `<div class="e-mode"><button type="button" class="chip-t${mode === "ecran" ? " on" : ""}" data-mode="ecran">✍️ Signé sur l'écran</button><button type="button" class="chip-t${mode === "papier" ? " on" : ""}" data-mode="papier">🖨️ Sur papier</button></div>`
        + `<div class="e-mode"><button type="button" class="lien" data-a="vierge" title="Formulaire à remplir à la main : cases vides, matériel prévu et défauts déjà connus">🖨️ Document vierge</button></div>`
        + (mode === "papier" ? `<p class="petit">Imprimez l'état des lieux pré-rempli (vous pouvez d'abord cocher ci-dessous ce que vous savez déjà), faites-le signer, puis joignez la photo ou le scan : il est rangé dans le dossier.</p>` : "")
        + `<div class="e-mode"><button type="button" class="btn" data-a="toutbon" title="Met « Bon » sur tous les points pas encore remplis">✓ Tout en bon</button><button type="button" class="btn" data-a="toutrien" title="Enlève l'état choisi sur tous les points (nombres, observations et photos restent)">✕ Tout décocher</button>${sens === "sortie" ? `<span class="petit" style="align-self:center">Les états et nombres repartent de l'entrée.</span>` : ""}</div>`
        + (RUB ? `<p class="petit">Tout est noté « Bon » (RAS) avec le matériel prévu et les défauts déjà connus. Ouvrez une pièce seulement pour signaler un problème : état, nombre, remarque ou photo.</p>` : "")
        + `<div class="e-l">${RUB ? groupes().map((gr, gi) => `<details class="e-rub" data-rub="${gi}"${ouvertes.has(gi) ? " open" : ""}><summary><b>${esc(gr.r.nom)}</b><span class="e-rs${gr.l.some(aSignaler) ? " ko" : ""}">${esc(resume(gr.l))}</span></summary>${gr.l.map(ligne).join("")}</details>`).join("") : it0.map(ligne).join("")}</div>`;
      box.innerHTML = haut + `<label class="champ"><span>Observations générales</span><textarea id="e-obs" maxlength="1000" rows="2">${esc(obs)}</textarea></label>`
        + (sens === "sortie" && num(c.montant) ? `<div class="champ"><span>Caution de ${esc(euros(c.montant))}</span><div class="e-mode"><button type="button" class="chip-t${caution.decision === "rendre" ? " on" : ""}" data-cau="rendre">Rendre en totalité</button><button type="button" class="chip-t${caution.decision === "retenir" ? " on" : ""}" data-cau="retenir">Retenir une partie</button></div>`
            + (caution.decision === "retenir" ? `<div class="deux"><label class="champ" style="margin:0"><span class="petit">Montant retenu (€)</span><input type="text" inputmode="decimal" id="e-ret" value="${esc(caution.retenue)}"></label><label class="champ" style="margin:0"><span class="petit">Motif</span><input type="text" id="e-mot" maxlength="200" value="${esc(caution.motif)}"></label></div>` : "") + `</div>` : "")
        + (sens === "sortie" ? `<label class="rg-d e-cst"><input type="checkbox" id="e-constat"${constat || degats().length || (caution.decision === "retenir" && num(caution.retenue)) ? " checked" : ""}> 📝 Joindre un constat de détérioration (points « À revoir », coût retenu, signatures)</label>` : "")
        + (mode === "ecran" ? `<div class="e-mode e-prev"><button type="button" class="btn prim" data-a="prevoir">👁 Voir le document avant de signer</button></div>`
          + `<div class="e-sig"><div><label class="champ"><span>Pour la commune</span><input type="text" id="e-nomg" maxlength="60" value="${esc(nomG)}" placeholder="Nom de l'agent"></label><canvas class="sig" id="e-sg"></canvas><button type="button" class="lien" data-ef="g">Effacer</button></div>`
            + `<div><label class="champ"><span>Le demandeur</span><input type="text" id="e-nomd" maxlength="60" value="${esc(nomD)}" placeholder="Nom de la personne présente"></label><canvas class="sig" id="e-sd"></canvas><button type="button" class="lien" data-ef="d">Effacer</button></div></div>`
            : `<div class="e-mode"><button type="button" class="btn" data-a="imprimer">🖨️ Imprimer à signer</button><label class="btn prim">📎 Joindre l'état des lieux signé<input type="file" id="e-scan" accept="image/*,.pdf" hidden></label></div>`)
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${msg || ""}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button>${mode === "ecran" ? `<button type="button" class="btn" data-a="imprimer">🖨️ Imprimer</button><button type="button" class="btn prim" data-a="ok">Valider et ranger dans le dossier</button>` : ""}</div>`;
      if (mode === "ecran") { sigG = zoneCommune(q("#e-sg")); sigD = zoneSignature(q("#e-sd")); // anciennes signatures lourdes : recompactées au passage
        if (sigs.g) sigG.charger(sigs.g).then(() => { if (sigs.g.length > 4000) sigs.g = sigG.compacte(); }); if (sigs.d) sigD.charger(sigs.d).then(() => { if (sigs.d.length > 4000) sigs.d = sigD.compacte(); }); }
      box.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { lire(); mode = b.dataset.mode; dessiner(); });
      box.querySelectorAll("[data-ei]").forEach(b => b.onclick = () => { lire(); const v = items[b.dataset.ei]; v.e = v.e === b.dataset.e ? "" : b.dataset.e; box.querySelectorAll(`[data-ei="${b.dataset.ei}"]`).forEach(x => x.classList.toggle("on", x.dataset.e === v.e)); majRub(b); });
      // Pièces (rubriques) : ouvertes gardées d'un affichage à l'autre ; le résumé « RAS / à signaler » suit la saisie.
      const majRub = el => { const d = el.closest(".e-rub"); if (!d) return; lire(); const gr = groupes()[+d.dataset.rub], sp = d.querySelector(".e-rs"); sp.textContent = resume(gr.l); sp.classList.toggle("ko", gr.l.some(aSignaler)); };
      box.querySelectorAll(".e-rub").forEach(d => d.addEventListener("toggle", () => { if (d.open) ouvertes.add(+d.dataset.rub); else ouvertes.delete(+d.dataset.rub); }));
      box.querySelectorAll(".e-rub input").forEach(x => x.addEventListener("change", () => majRub(x)));
      const cst = q("#e-constat"); if (cst) cst.onchange = () => { constat = cst.checked; };
      q('[data-a="toutrien"]').onclick = () => { lire(); it0.forEach(p => { items[p.id].e = ""; }); dessiner(); };
      q('[data-a="toutbon"]').onclick = () => { lire(); it0.forEach(p => { if (!items[p.id].e) items[p.id].e = "bon"; }); dessiner(); };
      box.querySelectorAll(".e-ph").forEach(l => l.addEventListener("pointerdown", brouillon));
      box.querySelectorAll("[data-ep]").forEach(inp => inp.onchange = async () => {
        const id = inp.dataset.ep, fs = [...inp.files]; inp.value = ""; lire();
        const zone = document.createElement("div"); zone.className = "e-jauge"; (inp.closest(".e-phs") || inp.closest(".e-i")).after(zone); zone.scrollIntoView({ block: "nearest" });
        for (let k = 0; k < fs.length; k++) {
          if (st.pj.length >= PJ_NB) { dessiner(PJ_NB + " pièces jointes au plus par réservation.", "err"); break; }
          // Jauge sur la ligne du point photographié
          const jauge = (x, etape) => { const pc = etape === "préparation" ? 0 : Math.round((x || 0) * 100);
            zone.innerHTML = `<div class="jauge-l"><span>📷 Photo ${k + 1}/${fs.length} · ${etape === "préparation" ? "préparation…" : pc + " %"}</span><div class="jauge${etape === "préparation" ? " attente" : ""}"><i style="width:${etape === "préparation" ? 30 : Math.max(4, pc)}%"></i></div></div>`; };
          jauge(0, "préparation");
          const ph = await ctx.envoyerPj(fs[k], jauge); if (ph) items[id].ph = (items[id].ph || []).concat(ph.id);
        }
        zone.remove();
        garder(false); dessiner(); brouillon();
      });
      box.querySelectorAll("[data-epv]").forEach(b => b.onclick = () => { const x = st.pj.find(y => y.id === b.dataset.epv); if (x) ctx.voirPj(x); });
      box.querySelectorAll("[data-epx]").forEach(b => b.onclick = () => { lire(); const [id, pid] = b.dataset.epx.split("|"); items[id].ph = (items[id].ph || []).filter(x => x !== pid); const k = st.pj.findIndex(x => x.id === pid); if (k >= 0) st.pj.splice(k, 1); garder(false); dessiner(); });
      box.querySelectorAll("[data-cau]").forEach(b => b.onclick = () => { lire(); caution.decision = b.dataset.cau; dessiner(); });
      box.querySelectorAll("[data-ef]").forEach(b => b.onclick = () => { (b.dataset.ef === "g" ? sigG : sigD).effacer(); sigs[b.dataset.ef] = ""; });
      q('[data-a="vierge"]').onclick = async () => { lire(); dire2("⏳ Préparation…"); const dn = donnees(true, { logo: await logoEdl() }, true); dn.caution = ""; dn.constat = null; imprimerPages(deuxExemplaires(() => pagesEdl(dn))); dire2(""); };
      // Imprimer (21/12) : sur papier, le document pré-rempli à signer ; signé sur l'écran, ce qui est à l'écran, signatures comprises.
      { const pv = q('[data-a="prevoir"]'); if (pv) pv.onclick = prevoir; }
      box.querySelectorAll('[data-a="imprimer"]').forEach(b => b.onclick = async () => { lire(); dire2("⏳ Préparation…");
        const ecran = mode === "ecran", sig = async (z, id) => { if (!z || z.vide() || !q(id)) return null; const i = new Image(); i.src = q(id).toDataURL("image/png"); await new Promise(ok => { i.onload = ok; i.onerror = ok; }); return i; };
        const dn = donnees(!ecran, { photos: await photos(), logo: await logoEdl(), g: ecran ? await sig(sigG, "#e-sg") : null, d: ecran ? await sig(sigD, "#e-sd") : null });
        imprimerPages(ecran ? pagesEdl(dn) : deuxExemplaires(() => pagesEdl(dn))); dire2(""); });
      const vb = q('[data-a="voir"]'); if (vb) vb.onclick = () => ctx.voirPj(doc);
      q('[data-a="x"]').onclick = () => { lire(); garder(false); f.fermer(); ctx.apres(false); };
      const ok = q('[data-a="ok"]'); if (ok) ok.onclick = valider;
      const sc = q("#e-scan"); if (sc) sc.onchange = async () => { const fi2 = sc.files[0]; sc.value = ""; if (!fi2) return; lire(); dessiner("⏳ Envoi…"); const p = await ctx.envoyerPj(fi2); if (!p) return dessiner("Envoi impossible.", "err"); remplacer(p.id); garder(true, "papier"); const res = await ctx.sauver(); if (!res || res.erreur) return dessiner("Pas enregistré : " + esc((res && res.erreur) || "erreur inconnue") + ".", "err"); apercu(null, res); };
    }
    // Garde la saisie dans le dossier ; fait = état des lieux terminé (document rangé).
    function garder(fait, m) {
      const its = {}; it0.forEach(p => { const v = items[p.id], ph = (v.ph || []).filter(id => st.pj.some(x => x.id === id)); if (v.e || v.n || v.o || ph.length) its[p.id] = Object.assign({ e: v.e, n: v.n, o: v.o }, ph.length ? { ph } : {}); });
      D.edl = D.edl || {};
      if (sens === "sortie") { const cb = q("#e-constat"); if (cb) constat = cb.checked; }
      D.edl[sens] = Object.assign({}, E, { items: its, obs, gest: nomG, dem: nomD, mode: m || mode, constat: sens === "sortie" && constat ? true : undefined, sign: (sigs.g || sigs.d) ? { g: sigs.g || "", d: sigs.d || "" } : undefined }, fait ? { fait: auj } : {});
      if (!fait) return;
      try { localStorage.removeItem(CLE_EDL); } catch {}
      D.cles = Object.assign({}, D.cles);
      if (sens === "entree") { if (!D.cles.remises) D.cles.remises = auj; if (!D.cles.a) D.cles.a = nomD; }
      else {
        if (!D.cles.rendues) D.cles.rendues = auj;
        if (num(c.montant) && c.recue) D.caution = Object.assign({}, c, caution.decision === "retenir" && num(caution.retenue) ? { retenue: caution.retenue, motif: caution.motif, encaissee: c.encaissee || auj } : { rendue: c.rendue || auj, retenue: "", motif: "" });
      }
    }
    // 24/12 : aperçu du document complet (toutes les pièces, observations, photos) avant les signatures — on ne signe pas sans avoir tout vu.
    async function prevoir() {
      lire(); const g0 = fenetre(""), bx = g0.querySelector(".fen"); bx.classList.add("large");
      bx.innerHTML = `<h2>👁 ${esc(SENS_EDL[sens])} — avant signature</h2><p class="sous">Relisez tout le document : c'est exactement ce qui sera signé et rangé dans le dossier.</p><div class="e-apercu"><p class="petit">⏳ Préparation de l'aperçu…</p></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="cor">← Corriger</button><button type="button" class="btn prim" data-a="sig">✍️ C'est bon, signer</button></div>`;
      bx.querySelector('[data-a="cor"]').onclick = () => g0.fermer();
      bx.querySelector('[data-a="sig"]').onclick = () => { g0.fermer(); const z = q(".e-sig"); if (z) z.scrollIntoView({ block: "center", behavior: "smooth" }); };
      try { const pages = pagesEdl(donnees(false, { photos: await photos(), logo: await logoEdl() })), z = bx.querySelector(".e-apercu");
        if (z) z.innerHTML = pages.map((c, i) => `<p class="petit dc-num">Page ${i + 1} / ${pages.length}</p><img src="${c.toDataURL("image/jpeg", .8)}" alt="Page ${i + 1} du document">`).join("");
      } catch (e) { const z = bx.querySelector(".e-apercu"); if (z) z.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; }
    }
    async function valider() {
      lire();
      if (sigG.vide() || sigD.vide()) return dessiner("Les deux signatures sont nécessaires (commune et demandeur).", "err");
      if (!nomD) return dessiner("Indiquez le nom du demandeur présent.", "err");
      const img = id => { const cv = q(id), i = new Image(); i.src = cv.toDataURL("image/png"); return new Promise(ok => { i.onload = () => ok(i); }); };
      const b = q('[data-a="ok"]'); b.disabled = true; dire2("⏳ Préparation du document signé…");
      try {
        const imgs = { g: await img("#e-sg"), d: await img("#e-sd"), photos: await photos(), logo: await logoEdl() };
        const pdf = await pdfDePages(pagesEdl(donnees(false, imgs)));
        const nom = (sens === "entree" ? "Etat des lieux entree " : "Etat des lieux sortie ") + ctx.jour + " " + (st.qui || "").replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 40) + ".pdf";
        const p = await ctx.envoyerPj(new File([pdf], nom, { type: "application/pdf" }), (x, et) => jaugeFlot("📄 Document signé", x, et)); jaugeFlot(null);
        if (!p) { b.disabled = false; return dire2("Envoi du document impossible.", "err"); }
        remplacer(p.id); garder(true, "ecran");
        const res = await ctx.sauver();   // rangé dans le dossier, la réservation reste ouverte
        if (!res || res.erreur) { b.disabled = false; return dire2("Pas enregistré : " + esc((res && res.erreur) || "erreur inconnue") + ". Corrigez puis validez de nouveau.", "err"); }
        apercu(pagesEdl(donnees(false, imgs)), res);
      } catch (e) { b.disabled = false; dire2(esc(e.message), "err"); }
    }
    // Refait avant envoi : le nouveau document remplace l'ancien (qui disparaît des pièces jointes).
    function remplacer(id) { if (E.pj && E.pj !== id) { const k = st.pj.findIndex(x => x.id === E.pj); if (k >= 0) st.pj.splice(k, 1); } E.pj = id; }
    /* Après l'enregistrement : on reste ici, on relit le document, on peut le modifier, puis l'envoyer quand on veut.
       Une fois envoyé, il est verrouillé. */
    function apercu(pages, res) {
      const doc = st.pj.find(x => x.id === E.pj), modele = modeleEnvoi(varsCourriel(Object.assign({}, st, { date: ctx.jour }), {}, sens));
      box.innerHTML = `<h2>${SENS_EDL[sens]}</h2><p class="sous">${esc(sa.nom)} · ${esc(jourTxt)} · ${esc(st.qui || "")}</p>`
        + `<p class="msg ok">✅ Rangé dans le dossier${res.enAttente ? " (sur l'appareil : envoi au retour du réseau)" : ""}. Relisez-le : vous pouvez encore le modifier tant qu'il n'est pas envoyé.</p>`
        + (E.mode === "papier" ? "" : `<div class="explic"><b>Un seul exemplaire signé</b><p class="petit">📁 <strong>L'original</strong> est sauvegardé numériquement dans le dossier.<br>✉️ <strong>L'utilisateur</strong> en reçoit une copie PDF par e-mail ci-dessous.</p></div>`)
        + (pages ? `<div class="e-apercu">${pages.map(c => `<img src="${c.toDataURL("image/jpeg", .8)}" alt="Page du document">`).join("")}</div>` : doc ? `<p><button type="button" class="btn" data-a="voir">📄 Voir le document joint</button></p>` : "")
        + `<div class="champ"><span>Envoyer au signataire</span><input type="email" id="e-mail" maxlength="120" value="${esc(envA)}" placeholder="adresse e-mail du signataire"></div>`
        + `<div class="msg" aria-live="polite"></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="modif">✏️ Modifier</button><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="env">✉️ Envoyer</button></div>`;
      const vb = q('[data-a="voir"]'); if (vb) vb.onclick = () => ctx.voirPj(doc);
      q('[data-a="modif"]').onclick = () => dessiner("Tout est repris tel quel (cases, photos, signatures) : modifiez ce qu'il faut, puis validez de nouveau. Le nouveau document remplacera celui-ci.");
      q('[data-a="x"]').onclick = () => { f.fermer(); ctx.apres(false); };
      // Envoyer : on passe par la fenêtre d'e-mail (destinataire, objet et message modifiables avant l'envoi)
      q('[data-a="env"]').onclick = () => {
        envA = q("#e-mail").value.trim();
        if (!doc) return dire2("Document introuvable.", "err");
        ctx.ecrire({ pj: doc, a: envA, objet: modele.objet, message: modele.message, apres: a => {
          envA = a;
          box.querySelector(".actions").innerHTML = `<button type="button" class="btn prim" data-a="x">Fermer</button>`; q('[data-a="x"]').onclick = () => { f.fermer(); ctx.apres(false); };
          dire2("✅ Envoyé à " + esc(a) + " : l'état des lieux est maintenant verrouillé.", "ok");
        } });
      };
    }
    // Photos des points, chargées pour l'annexe du document (les HEIC, illisibles ici, sont laissées de côté).
    async function photos() {
      const out = [];
      for (const p of it0) for (const id of (items[p.id].ph || [])) {
        const x = st.pj.find(y => y.id === id); if (!x || /heic/i.test(x.type || x.nom)) continue;
        // Réduite à 800 px pour le document (iPhone : 20 photos en pleine taille faisaient fermer la page, 21/12).
        try { const url = await ctx.urlPj(x), im = new Image(); im.src = url; await im.decode();
          const k = Math.min(1, 800 / Math.max(im.naturalWidth || im.width, im.naturalHeight || im.height)), c = document.createElement("canvas");
          c.width = Math.max(1, Math.round((im.naturalWidth || im.width) * k)); c.height = Math.max(1, Math.round((im.naturalHeight || im.height) * k));
          c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); im.src = ""; out.push({ nom: p.nom, img: c }); } catch {}
      }
      return out;
    }
    const dire2 = (t, cl) => { const m = q(".msg"); m.innerHTML = t; m.className = "msg " + (cl || ""); };
    dessiner();
  }
  /* Réglage des points de l'état des lieux (⚙️ Paramètres). */
  function reglagesCourriel() {
    const c = courriel(), f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    box.innerHTML = `<h2>✉️ Modèle des e-mails</h2><p class="sous">Utilisé pour envoyer un document au demandeur (état des lieux, pièces…). Le message reste modifiable à chaque envoi. L'e-mail part avec le logo de la commune (réglages de l'état des lieux).</p>`
      + `<p class="petit">Mots remplacés automatiquement : <b>{document}</b> (ex. « l'état des lieux d'entrée »), <b>{salle}</b>, <b>{date}</b>, <b>{demandeur}</b>, <b>{commune}</b>.</p>`
      + `<label class="champ"><span>Objet</span><input type="text" id="c-o" maxlength="150" value="${esc(c.objet)}"></label>`
      + `<label class="champ"><span>Message</span><textarea id="c-m" maxlength="3000" rows="9">${esc(c.message)}</textarea></label>`
      + `<div class="msg" aria-live="polite"></div><div class="actions"><button type="button" class="btn" data-a="defaut">Modèle de départ</button><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn prim" data-a="ok">Enregistrer</button></div>`;
    const ta = q("#c-m"), grandir = () => { ta.style.height = "auto"; ta.style.height = (ta.scrollHeight + 4) + "px"; }; ta.addEventListener("input", grandir); setTimeout(grandir, 0);
    q('[data-a="x"]').onclick = f.fermer;
    q('[data-a="defaut"]').onclick = () => { q("#c-o").value = COURRIEL_DEFAUT.objet; ta.value = COURRIEL_DEFAUT.message; grandir(); };
    q('[data-a="ok"]').onclick = async () => {
      const m = q(".msg");
      try { const j = await api("reglages-dossier", { courriel: { objet: q("#c-o").value.trim(), message: ta.value.trim() }, pieces: piecesListe() });
        if (!j.courriel) { m.className = "msg err"; m.textContent = "Le serveur n'est pas encore à jour : réessayez un peu plus tard."; return; }
        DATA.reglages = Object.assign({}, DATA.reglages, { courriel: j.courriel }); f.fermer(); toast("Modèle des e-mails enregistré."); }
      catch (e) { m.className = "msg err"; m.textContent = e.message; }
    };
  }
  async function reglagesEdl(sid0, apres) {
    const c0 = edlConf(), Mo = await import("./modeles-salles.js");
    let l = c0.points.map(p => Object.assign({}, p)), tx = { intro: c0.intro, mention: c0.mention, mention_sortie: c0.mention_sortie, logo: c0.logo };
    // Listes propres à une salle (21/12) : écrites en texte, une ligne par point, « ## » pour une pièce, « | nombre | défaut connu ».
    let cible = sid0 || "commune"; const txs = {}; Object.keys(c0.salles || {}).forEach(k => { if (DATA.salles.some(x => x.id === k)) txs[k] = Mo.pointsVersTexte((c0.salles[k] || {}).points); });
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large");
    const obl = new Set((((DATA.reglages || {}).edl || {}).obligatoire) || []);
    const lireR = () => {
      const ob = q("#r-obl"); if (ob) { const k = cible === "commune" ? "*" : cible; if (ob.checked) obl.add(k); else obl.delete(k); }
      const tt = q("#r-txt"); if (tt && cible !== "commune") txs[cible] = tt.value;
      box.querySelectorAll("[data-pn]").forEach(e => { l[+e.dataset.pn].nom = e.value.trim(); });
      box.querySelectorAll("[data-pc]").forEach(e => { l[+e.dataset.pc].compte = e.checked; });
      box.querySelectorAll("[data-pp]").forEach(e => { l[+e.dataset.pp].photo = e.checked; });
      ["intro", "mention", "mention_sortie"].forEach(k => { const e = q("#r-" + k); if (e) tx[k] = e.value.trim(); });
    };
    // 22/12 : l'état des lieux tel qu'il sortira, modifiable directement (pièces, points, nombres, défauts connus, textes) + aperçu final.
    function editeurEdl(info) {
      lireR(); const nomC = cible === "commune" ? "liste commune" : (DATA.salles.find(x => x.id === cible) || {}).nom || "";
      const pts = cible === "commune" ? l : Mo.texteVersPoints(txs[cible] || "");
      const g0 = fenetre(""), bx = g0.querySelector(".fen"); bx.classList.add("large");
      const ligne = p => `<div class="eb-l"><span class="eb-nom" data-edit="1" data-ph="Point vérifié">${esc(p.nom)}</span><span class="eb-nb" data-edit="1" data-ph="nb">${esc(p.prevu || "")}</span><span class="eb-av" data-edit="1" data-ph="défaut connu">${esc(p.avant || "")}</span><button type="button" class="pj-x eb-x" aria-label="Retirer">✕</button></div>`;
      const rub = (nom, lignes) => `<div class="eb-r"><div class="eb-rh"><span class="eb-rn" data-edit="1" data-ph="Pièce (ex. Cuisine)">${esc(nom)}</span><button type="button" class="pj-x eb-rx" aria-label="Retirer la pièce">✕</button></div><div class="eb-ls">${lignes.map(ligne).join("")}</div><button type="button" class="lien eb-plus">+ point</button></div>`;
      const grp = []; let cur = null; pts.forEach(p => { if (p.rub) { cur = { nom: p.nom, l: [] }; grp.push(cur); } else { if (!cur) { cur = { nom: "", l: [] }; grp.push(cur); } cur.l.push(p); } });
      if (!grp.length) grp.push({ nom: "Salle", l: [] });
      const lireE = () => { const out = []; bx.querySelectorAll(".eb-r").forEach(r => { const n = texteEdit(r.querySelector(".eb-rn")).replace(/\s+/g, " ").trim(); if (n) out.push("## " + n);
          r.querySelectorAll(".eb-l").forEach(x => { const [a, b, c] = [".eb-nom", ".eb-nb", ".eb-av"].map(s => texteEdit(x.querySelector(s)).replace(/[|\n]+/g, " ").trim()); if (a) out.push(a + (b || c ? " | " + b + (c ? " | " + c : "") : "")); }); });
        return { texte: out.join("\n"), intro: texteEdit(bx.querySelector("[data-ed='intro']")).trim(), mention: texteEdit(bx.querySelector("[data-ed='mention']")).trim() }; };
      bx.innerHTML = `<h2>${info ? "✅ " : "✍️ "}État des lieux · ${esc(nomC)}</h2><p class="sous">${info ? esc(info.msg) + " " : ""}Voici le document : touchez un texte pour le modifier. Une ligne = un point vérifié, avec le nombre prévu et un défaut déjà connu.</p>`
        + (info && info.remarques ? `<p class="msg">🔎 Remarques de la lecture : ${esc(info.remarques)}</p>` : "")
        + `<div class="ed-vue" role="tablist"><button type="button" role="tab" class="on" data-vue="edit">✍️ Modifier le texte</button><button type="button" role="tab" data-vue="final">👁️ Aperçu du document final</button></div>`
        + `<div class="ed-final" hidden><p class="petit">Le document tel qu'il sera imprimé (état des lieux d'entrée, exemple fictif).</p><div class="e-apercu ed-pages"></div><div class="e-mode"><button type="button" class="btn" data-a="impf">🖨️ Imprimer cet aperçu</button></div></div>`
        + `<div class="ed-zone"><div class="ed-feuille"><div class="ed-tete"><div class="ed-com">Commune de ${esc(nomCommune())}</div><div class="ed-titre">${esc(SENS_EDL.entree)}</div><div class="ed-li"><b>Salle</b><span>${esc(cible === "commune" ? "(toutes les salles sans liste propre)" : nomC)}</span></div></div>`
          + `<div class="ed-ax ed-intro" data-edit="1" data-ed="intro" data-ph="Texte en tête du document">${htmlEdit(tx.intro)}</div>`
          + `<div class="eb-tete"><span>Point vérifié</span><span>Nb</span><span>Défaut connu</span><span></span></div><div class="eb-rs">${grp.map(g => rub(g.nom, g.l)).join("")}</div>`
          + `<button type="button" class="btn ed-plus" data-a="rub">+ Ajouter une pièce</button> <button type="button" class="btn ed-plus" data-a="compl">📷 Compléter avec une page oubliée</button>`
          + `<div class="ed-ax ed-fin" data-edit="1" data-ed="mention" data-ph="Mention avant les signatures">${htmlEdit(tx.mention)}</div>`
          + `<div class="ed-sig"><div><b>Pour la commune</b><span>Signature</span></div><div><b>L'utilisateur</b><span>Signature</span></div></div></div></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">${info ? "✏️ Retoucher dans la liste" : "Fermer sans garder"}</button><button type="button" class="btn prim" data-a="ok">💾 Enregistrer</button></div>`;
      const brancherE = r => {
        r.querySelectorAll("[data-edit]").forEach(el => {
          el.addEventListener("click", ev => { if (el.isContentEditable) return; el.contentEditable = "true"; el.focus(); const rg = document.caretRangeFromPoint ? document.caretRangeFromPoint(ev.clientX, ev.clientY) : null; if (rg && el.contains(rg.startContainer)) { const s0 = getSelection(); s0.removeAllRanges(); s0.addRange(rg); } });
          el.addEventListener("blur", () => { el.contentEditable = "false"; });
          el.addEventListener("paste", ev => { ev.preventDefault(); document.execCommand("insertText", false, (ev.clipboardData || window.clipboardData).getData("text/plain")); });
          if (!el.dataset.ed) el.addEventListener("keydown", ev => { if (ev.key === "Enter") { ev.preventDefault(); const l0 = el.closest(".eb-l"); if (l0) { const d = document.createElement("div"); d.innerHTML = ligne({ nom: "" }); const n = d.firstChild; l0.after(n); brancherE(n); const s = n.querySelector(".eb-nom"); s.contentEditable = "true"; s.focus(); } } });
        });
        r.querySelectorAll(".eb-x").forEach(b => b.onclick = () => b.closest(".eb-l").remove());
        r.querySelectorAll(".eb-rx").forEach(b => b.onclick = () => { if (b.dataset.conf !== "1") { b.dataset.conf = "1"; b.textContent = "Retirer la pièce ?"; b.classList.add("dang"); return; } b.closest(".eb-r").remove(); });
        r.querySelectorAll(".eb-plus").forEach(b => b.onclick = () => { const d = document.createElement("div"); d.innerHTML = ligne({ nom: "" }); const n = d.firstChild; b.previousElementSibling.appendChild(n); brancherE(n); const s = n.querySelector(".eb-nom"); s.contentEditable = "true"; s.focus(); });
      };
      brancherE(bx);
      bx.querySelector('[data-a="compl"]').onclick = () => { const r = lireE(); tx.intro = r.intro; tx.mention = r.mention; g0.fermer();
        lireDocument("edl", p => { const ajout = String(p.texte || "").trim(), n = Mo.texteVersPoints(ajout).filter(x => !x.rub).length;
          if (cible === "commune") { const ps = Mo.texteVersPoints(r.texte + "\n" + ajout).filter(x => !x.rub); l = ps.map((x, k) => Object.assign({ id: "e" + Date.now().toString(36) + k, photo: false }, l.find(y => y.nom === x.nom) || {}, { nom: x.nom, compte: !!x.compte }, x.prevu ? { prevu: x.prevu } : {}, x.avant ? { avant: x.avant } : {})); }
          else txs[cible] = (r.texte + "\n" + ajout).slice(0, 20000);
          dessiner(); editeurEdl({ msg: n + " points ajoutés depuis la page oubliée, à la fin.", remarques: p.remarques || "" }); }); };
      bx.querySelector('[data-a="rub"]').onclick = () => { const d = document.createElement("div"); d.innerHTML = rub("", []); const n = d.firstChild; bx.querySelector(".eb-rs").appendChild(n); brancherE(n); const s = n.querySelector(".eb-rn"); s.contentEditable = "true"; s.focus(); };
      let pagesF = [];
      bx.querySelectorAll("[data-vue]").forEach(b => b.onclick = async () => {
        bx.querySelectorAll("[data-vue]").forEach(x => x.classList.toggle("on", x === b)); const fin = b.dataset.vue === "final";
        bx.querySelector(".ed-zone").hidden = fin; bx.querySelector(".ed-final").hidden = !fin; if (!fin) return;
        const z = bx.querySelector(".ed-pages"); z.innerHTML = `<p class="petit">⏳ Préparation de l'aperçu…</p>`;
        try { const r = lireE(), ps = Mo.texteVersPoints(r.texte), sa = DATA.salles.find(x => x.id === cible);
          pagesF = pagesEdl({ constat: null, rub: ps.some(p => p.rub), sens: "entree", papier: true, commune: "Commune de " + nomCommune(), salle: sa ? sa.nom : "Salle", date: "samedi 14 mars 2027", horaires: "18:00 – 23:59",
            demandeur: "Exemple Dupont", contact: "", intro: r.intro, mention: mentionEdl(r.mention, true), photos: null, logo: await logoEdl(),
            items: ps.map(p => p.rub ? { rub: true, nom: p.nom } : { nom: p.nom, compte: !!p.compte, e: "", n: p.prevu || "", o: p.avant || "", nph: 0, entree: "" }), obs: "", faitLe: "____ / ____ / ________", caution: "", gest: { nom: "" }, dem: { nom: "" } });
          z.innerHTML = pagesF.map(c => `<img src="${c.toDataURL("image/jpeg", .8)}" alt="Page du document">`).join("");
        } catch (e) { z.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; } });
      bx.querySelector('[data-a="impf"]').onclick = () => { if (pagesF.length) imprimerPages(pagesF); };
      bx.querySelector('[data-a="x"]').onclick = () => g0.fermer();
      bx.querySelector('[data-a="ok"]').onclick = () => { const r = lireE(); g0.fermer(); tx.intro = r.intro; tx.mention = r.mention;
        if (cible === "commune") { const ps = Mo.texteVersPoints(r.texte).filter(p => !p.rub); l = ps.map((p, k) => Object.assign({}, l.find(x => x.nom === p.nom) || { id: "e" + Date.now().toString(36) + k, photo: false }, { nom: p.nom, compte: !!p.compte }, p.prevu ? { prevu: p.prevu } : {}, p.avant ? { avant: p.avant } : {})); }
        else txs[cible] = r.texte;
        dessiner(); const b = q('[data-a="ok"]'); if (b) b.click(); };
    }
    function dessiner(msg, cl) {
      const nb = k => (Mo.texteVersPoints(txs[k] || "").filter(p => !p.rub)).length;
      const nS = cible === "commune" ? "" : (DATA.salles.find(x => x.id === cible) || {}).nom || "", nP = cible === "commune" ? l.length : nb(cible), nR = cible === "commune" ? 0 : Mo.texteVersPoints(txs[cible] || "").filter(p => p.rub).length;
      // 24/12 : à l'ouverture, l'essentiel seulement (voir/modifier, importer) ; le reste est replié dans « Autres options ».
      box.innerHTML = `<h2>📋 État des lieux${nS ? " · " + esc(nS) : " · liste commune"}</h2>`
        + `<p class="sous">${cible === "commune" ? "Liste utilisée par les salles qui n'ont pas leur propre état des lieux : " + nP + " points." : nP ? "<b>" + nP + " points" + (nR ? " rangés en " + nR + " pièce" + (nR > 1 ? "s" : "") : "") + "</b>. Le jour de la location, tout est « Bon » d'office : on n'ouvre une pièce que pour signaler un problème ou ajouter une photo." : "Pas encore d'état des lieux pour cette salle : la liste commune (" + edlListe().length + " points) est utilisée. Importez le vôtre depuis le papier."}</p>`
        + `<div class="e-mode edl-prin">${nP || cible === "commune" ? `<button type="button" class="btn prim" data-a="visuel">✍️ Voir et modifier le document</button>` : ""}${cible !== "commune" ? `<button type="button" class="btn${nP ? "" : " prim"}" data-a="lire">📷 ${nP ? "Réimporter depuis le papier" : "Importer l'état des lieux papier"}</button>` : ""}</div>`
        + `<label class="coche edl-obl"><input type="checkbox" id="r-obl"${obl.has(cible === "commune" ? "*" : cible) ? " checked" : ""}><span>⭐ Obligatoire${cible === "commune" ? " pour toutes les salles" : ""} : le dossier reste incomplet tant qu'il n'est pas fait (une fois le jour de la location arrivé)</span></label>`
        + `<details class="dc-anciens edl-opt"><summary class="petit">Autres options : ${cible === "commune" ? "points un par un" : "partir d'un modèle, texte brut"}, autre salle, textes du document, logo</summary>`
        + (sid0 ? "" : `<div class="champ"><span>Liste de</span><div class="rg-t"><button type="button" class="chip-t${cible === "commune" ? " on" : ""}" data-cib="commune">Liste commune</button>${DATA.salles.map(x => `<button type="button" class="chip-t${cible === x.id ? " on" : ""}" data-cib="${esc(x.id)}">${esc(x.nom)}${nb(x.id) ? " · " + nb(x.id) : ""}</button>`).join("")}</div></div>`)
        + (cible !== "commune" ? `<div class="e-mode"><select id="r-mod"><option value="">📋 Partir d'un modèle…</option>${Mo.EDL_MODELES.map(m => `<option value="${m.id}">${esc(m.nom)}</option>`).join("")}</select>${txs[cible] ? `<button type="button" class="btn" data-a="vider">Revenir à la liste commune pour cette salle</button>` : ""}</div>`
            + `<div class="explic"><b>Texte brut de la liste</b><p>Une ligne par point vérifié. <b>## Cuisine</b> commence une pièce. <b>Chaises | 399</b> compte le matériel (nombre prévu). <b>Tables 1,70 m | 45 | Une table rayée</b> note un défaut déjà connu.</p></div>`
            + `<textarea id="r-txt" rows="18" class="r-txt" spellcheck="false" placeholder="## Salle&#10;Murs&#10;Sol&#10;Chaises | 80">${esc(txs[cible] || "")}</textarea><p class="petit">${nb(cible) ? nb(cible) + " points" : "Vide : cette salle prend la liste commune."}</p>`
          : l.map((p, i) => `<div class="rg-l"><input type="text" data-pn="${i}" value="${esc(p.nom)}" maxlength="80" placeholder="Point vérifié"><label class="rg-d"><input type="checkbox" data-pc="${i}"${p.compte ? " checked" : ""}> nombre</label><label class="rg-d"><input type="checkbox" data-pp="${i}"${p.photo ? " checked" : ""}> photos</label><button type="button" class="pj-x" data-px="${i}" aria-label="Retirer ${esc(p.nom)}">✕</button></div>`).join("")
        + `<button type="button" class="btn" data-a="plus">+ Ajouter un point</button>`)
        + (MODELES().logo ? `<div class="champ" style="margin-top:12px"><span>Logo de la commune (en haut à droite du document)</span><div class="r-logo"><img src="${MODELES().logo}" alt="Logo"><span class="petit">Réglé dans la console (fiche de la commune) : le même logo sert aux e-mails, aux documents et aux pages publiques.</span></div></div>` : `<div class="champ" style="margin-top:12px"><span>Logo de la commune (en haut à droite du document)</span><div class="r-logo">${tx.logo ? `<img src="${tx.logo}" alt="Logo">` : `<span class="petit">Aucun logo choisi ici : celui de la commune (appli ou site de collecte) est utilisé s'il existe.</span>`}<label class="btn">🖼️ Choisir une image<input type="file" id="r-logo" accept="image/png,image/jpeg,image/webp" hidden></label>${tx.logo ? `<button type="button" class="lien" data-a="sanslogo">Retirer</button>` : ""}</div></div>`)
        + `<div class="e-mode" style="margin-top:12px"><button type="button" class="btn" data-a="txpapier">📋 Textes du document papier (remise des clés, copie interdite, constat)</button><button type="button" class="btn" data-a="defaut">Revenir au modèle de départ</button></div>`
        + `<label class="champ"><span>Texte en tête du document</span><textarea id="r-intro" maxlength="1500" rows="2">${esc(tx.intro)}</textarea></label>`
        + `<label class="champ"><span>Mention avant les signatures — entrée</span><textarea id="r-mention" maxlength="1500" rows="3">${esc(tx.mention)}</textarea></label>`
        + `<label class="champ"><span>Mention avant les signatures — sortie</span><textarea id="r-mention_sortie" maxlength="1500" rows="2">${esc(tx.mention_sortie)}</textarea></label>`
        + `</details>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="ok">Enregistrer</button></div>`;
      box.querySelectorAll("[data-px]").forEach(b => b.onclick = () => { lireR(); l.splice(+b.dataset.px, 1); dessiner(); });
      const pl = q('[data-a="plus"]'); if (pl) pl.onclick = () => { lireR(); l.push({ id: "e" + Date.now().toString(36), nom: "", compte: false, photo: false }); dessiner(); const e = box.querySelector(`[data-pn="${l.length - 1}"]`); if (e) e.focus(); };
      box.querySelectorAll("[data-cib]").forEach(b => b.onclick = () => { lireR(); cible = b.dataset.cib; dessiner(); });
      const md = q("#r-mod"); if (md) md.onchange = () => { const m = Mo.EDL_MODELES.find(x => x.id === md.value); if (!m) return; lireR();
        if (txs[cible] && txs[cible].trim() && md.dataset.conf !== m.id) { md.dataset.conf = m.id; md.value = ""; return dessiner("Cette salle a déjà une liste : choisissez de nouveau le modèle pour la remplacer.", "err"); }
        txs[cible] = m.texte; dessiner("Modèle chargé : adaptez les lignes (nombres, défauts connus), puis enregistrez."); };
      const ld = q('[data-a="lire"]'); if (ld) ld.onclick = () => { lireR(); lireDocument("edl", p => {
        const sa = salleParNom(p.salle); if (sa && sa.id !== cible && !(txs[sa.id] || "").trim()) cible = sa.id;
        txs[cible] = String(p.texte || "").slice(0, 20000); const nL = Mo.texteVersPoints(txs[cible]).filter(x => !x.rub).length;
        dessiner("✅ État des lieux lu : " + nL + " points. Relisez la liste, puis enregistrez." + (p.remarques ? " Remarques : " + p.remarques : ""));
        editeurEdl({ msg: "État des lieux lu : " + nL + " points.", remarques: p.remarques || "" });
      }); };
      const vd = q('[data-a="vider"]'); if (vd) vd.onclick = () => { delete txs[cible]; dessiner("Cette salle reprendra la liste commune : enregistrez pour confirmer."); };
      { const bv = q('[data-a="visuel"]'); if (bv) bv.onclick = () => editeurEdl(); }
      q('[data-a="txpapier"]').onclick = () => { lireR(); tx = Object.assign({}, tx, Mo.EDL_TEXTES_MODELE); dessiner("Textes repris : enregistrez pour les garder."); };
      const rl = q("#r-logo"); if (rl) rl.onchange = async () => { const fi = rl.files[0]; rl.value = ""; if (!fi) return; lireR(); try { tx.logo = await logoReduit(fi); dessiner(); } catch (e) { dessiner(e.message, "err"); } };
      const sl = q('[data-a="sanslogo"]'); if (sl) sl.onclick = () => { lireR(); tx.logo = ""; dessiner(); };
      q('[data-a="defaut"]').onclick = () => { l = EDL_DEFAUT.map(p => Object.assign({}, p)); tx = Object.assign({}, EDL_TEXTES, { logo: tx.logo }); dessiner("Modèle de départ remis : enregistrez pour le garder."); };
      q('[data-a="x"]').onclick = f.fermer;
      q('[data-a="ok"]').onclick = async () => {
        lireR(); l = l.filter(p => p.nom); if (!l.length) return dessiner("Gardez au moins un point.", "err");
        const sal = {}; Object.keys(txs).forEach(k => { const ps = Mo.texteVersPoints(txs[k]); if (ps.some(p => !p.rub)) sal[k] = { points: ps }; });
        try {   // la liste des pièces est renvoyée telle quelle : un serveur pas encore à jour la réécrit sans rien perdre
          const j = await api("reglages-dossier", { edl: Object.assign({ points: l, salles: sal, obligatoire: [...obl] }, tx), pieces: piecesListe() });
          if (Object.keys(sal).length && !j.edl.salles) return dessiner("Le serveur n'est pas encore à jour pour les listes par salle : réessayez un peu plus tard.", "err");
          if (!j.edl || !Array.isArray(j.edl.points)) return dessiner("Le serveur n'est pas encore à jour : réessayez un peu plus tard.", "err");
          if (obl.size && !(j.edl.obligatoire || []).length) { DATA.reglages = Object.assign({}, DATA.reglages, { edl: j.edl }); return dessiner("Liste enregistrée, mais « ⭐ Obligatoire » n'est pas encore pris en compte par le serveur : il doit être mis à jour.", "err"); }
          DATA.reglages = Object.assign({}, DATA.reglages, { edl: j.edl }); f.fermer(); toast("État des lieux enregistré."); if (apres) apres(); }
        catch (e) { dessiner(e.message, "err"); }
      };
    }
    dessiner();
  }
  /* ── Éditeur visuel (22/12) : le document tel qu'il sortira, modifiable directement sur la page.
     Les mots remplacés par la réservation ({salle}…) sont des pastilles bleues (exemple fictif), les champs à renseigner
     ({champ:Libellé}) des pastilles jaunes, les pointillés sont surlignés. Le texte modifié retourne dans le modèle. ── */
  function htmlEdit(t, v) {
    return esc(String(t || "")).replace(CHAMP_RE, (m, lb) => `<span class="ed-ch" contenteditable="false" data-ch="${esc(lb.trim())}" title="Champ à renseigner avant la signature">${esc(lb.trim())}</span>`)
      .replace(/\{([a-z_]+)\}/g, (m, k) => v && CONV_MOTS.includes(k) ? `<span class="ed-mot" contenteditable="false" data-mot="${k}" title="Remplacé par la réservation : {${k}}">${esc(saisi(v[k]) ? String(v[k]) : "{" + k + "}")}</span>` : m)
      .replace(RE_POINTS, m => `<mark class="ed-pt" title="À compléter à la main">${m}</mark>`).replace(/\n/g, "<br>");
  }
  function texteEdit(el) {
    let out = "";
    el.childNodes.forEach(n => {
      if (n.nodeType === 3) out += n.nodeValue.replace(/\u00a0/g, " ");
      else if (n.nodeName === "BR") out += "\n";
      else if (n.dataset && n.dataset.ch) out += "{champ:" + n.dataset.ch + "}";
      else if (n.dataset && n.dataset.mot) out += "{" + n.dataset.mot + "}";
      else { if (/^(DIV|P)$/.test(n.nodeName) && out && !out.endsWith("\n")) out += "\n"; out += texteEdit(n); }
    });
    return out;
  }
  // Reporte dans la liste complète les articles modifiés sur le document : texte, ordre, retraits, ajouts (avec la salle/le type affichés).
  function reporterEdit(l, visibles, blocs, nouveau) {
    const gardes = new Set(blocs.filter(b => b.i >= 0).map(b => b.i)), retires = new Set(visibles.filter(i => !gardes.has(i)));
    blocs.forEach(b => { if (b.i >= 0) Object.assign(l[b.i], { titre: b.titre, texte: b.texte }); });
    const places = visibles.filter(i => gardes.has(i)), ordre = blocs.filter(b => b.i >= 0).map(b => l[b.i]), copie = l.slice();
    places.forEach((p, k) => { copie[p] = ordre[k]; });
    return copie.filter((a, i) => !retires.has(i)).concat(blocs.filter(b => b.i < 0).map(b => Object.assign({ titre: b.titre, texte: b.texte }, nouveau)));
  }
  /* o : { titre, sous, info:{msg, remarques}, enTete:{commune, titre, lignes:[[k,v]]}, intro, blocs:[{titre, texte}], fin, v, motNouveau, enregistrer(res), impression(res) }
     res : { titre, intro, fin, blocs:[{i, titre, texte}] } — i = index d'origine, -1 pour un article ajouté. */
  function editeurVisuel(o) {
    const blocs = o.blocs.map((b, i) => Object.assign({ i }, b));
    const f = fenetre(""), box = f.querySelector(".fen"); box.classList.add("large");
    let derniere = null;
    const lire = () => ({ titre: texteEdit(box.querySelector("[data-ed='titre']")).replace(/\s+/g, " ").trim(),
      intro: o.intro !== undefined ? texteEdit(box.querySelector("[data-ed='intro']")).trim() : undefined,
      fin: o.fin !== undefined ? texteEdit(box.querySelector("[data-ed='fin']")).trim() : undefined,
      blocs: [...box.querySelectorAll(".ed-a")].map(a => ({ i: +a.dataset.i, titre: texteEdit(a.querySelector(".ed-at")).replace(/\s+/g, " ").trim(), texte: texteEdit(a.querySelector(".ed-ax")).replace(/\n{3,}/g, "\n\n").trim() })).filter(b => b.titre || b.texte) });
    const champs = () => [...new Set([...box.querySelectorAll(".ed-ch")].map(x => x.dataset.ch))], points = () => box.querySelectorAll(".ed-pt").length;
    const majRec = () => { const r = box.querySelector(".ed-rec"); if (r) r.outerHTML = recap(); };
    const recap = () => `<div class="explic ed-rec"><b>🟨 À renseigner</b> <span class="petit">${champs().length ? "Champs remplis avant la signature : " + champs().map(c => "<b>" + esc(c) + "</b>").join(", ") + "." : "Aucun champ à renseigner avant la signature."}${points() ? " " + points() + " pointillé(s) à compléter à la main (surlignés)." : ""}</span></div>`;
    const art = (b, n) => `<div class="ed-a" data-i="${b.i}"><div class="ed-ah"><span class="ed-n">Article ${n}</span><span class="ed-at" data-edit="1" spellcheck="true" data-ph="Titre de l'article">${esc(b.titre || "")}</span><button type="button" class="pj-x ed-x" title="Retirer l'article" aria-label="Retirer l'article">✕</button></div>`
      + `<div class="ed-ax" data-edit="1" spellcheck="true" data-ph="Texte de l'article">${htmlEdit(b.texte, o.v)}</div></div>`;
    box.innerHTML = `<h2>${o.info ? "✅ " : "✍️ "}${esc(o.titre)}</h2><p class="sous">${o.info ? esc(o.info.msg) + " " : ""}Voici le document final : touchez le texte pour le modifier directement. ${o.v ? "🔵 Bleu : rempli avec la réservation (exemple fictif). " : ""}🟨 Jaune : à renseigner.</p>`
      + (o.info && o.info.remarques ? `<p class="msg">🔎 Remarques de la lecture : ${esc(o.info.remarques)}</p>` : "")
      + (o.rendu ? `<div class="ed-vue" role="tablist"><button type="button" role="tab" class="on" data-vue="edit">✍️ Modifier le texte</button><button type="button" role="tab" data-vue="final">👁️ Aperçu du document final</button></div>` : "")
      + `<div class="ed-final" hidden><p class="petit">Le document tel qu'il sera imprimé ou envoyé en PDF (exemple fictif) : les champs non renseignés restent en pointillés.</p><div class="e-apercu ed-pages"></div><div class="e-mode"><button type="button" class="btn" data-a="impf">🖨️ Imprimer cet aperçu</button></div></div>`
      + `<div class="ed-zone"><div class="ed-outils"><button type="button" class="btn" data-a="champ" title="Ajoute, à l'endroit du curseur, une case à remplir avant la signature (date, heure, nom…)">🟨 Insérer un champ à renseigner</button>${o.completer ? `<button type="button" class="btn" data-a="compl" title="Lire une page oubliée : ses articles s'ajoutent à la fin">📷 Compléter avec une page oubliée</button>` : ""}</div>`
      + recap()
      + `<div class="ed-feuille"><div class="ed-tete"><div class="ed-com">${esc(o.enTete.commune)}</div><div class="ed-titre" data-edit="1" data-ed="titre" spellcheck="true">${htmlEdit(o.enTete.titre, o.v)}</div>`
        + (o.enTete.lignes || []).map(([k, x]) => `<div class="ed-li"><b>${esc(k)}</b><span>${esc(x)}</span></div>`).join("") + `</div>`
        + (o.intro !== undefined ? `<div class="ed-ax ed-intro" data-edit="1" data-ed="intro" spellcheck="true">${htmlEdit(o.intro, o.v)}</div>` : "")
        + `<div class="ed-arts">${blocs.map((b, n) => art(b, n + 1)).join("")}</div>`
        + `<button type="button" class="btn ed-plus" data-a="plus">+ Ajouter un article${o.motNouveau ? " " + esc(o.motNouveau) : ""}</button>`
        + (o.fin !== undefined ? `<div class="ed-ax ed-fin" data-edit="1" data-ed="fin" spellcheck="true">${htmlEdit(o.fin, o.v)}</div>` : "")
        + (o.signatures ? `<div class="ed-sig"><div><b>Pour la commune</b><span>Signature et cachet</span></div><div><b>L'utilisateur</b><span>« Lu et approuvé »</span></div></div>` : "") + `</div></div>`
      + `<div class="msg" aria-live="polite"></div>`
      + `<div class="actions"><button type="button" class="btn" data-a="x">${o.info ? "✏️ Retoucher dans la liste" : "Fermer sans garder"}</button><button type="button" class="btn prim" data-a="ok">${esc(o.libelleOk || "💾 Enregistrer")}</button></div>`;
    const renum = () => box.querySelectorAll(".ed-a .ed-n").forEach((x, k) => { x.textContent = "Article " + (k + 1); });
    const brancher = racine => {
      racine.querySelectorAll("[data-edit]").forEach(el => {
        /* 22/12 : le texte ne devient modifiable qu'au toucher (un tap, pas un défilement) : on fait défiler le document
           sans ouvrir le clavier ni déplacer le curseur par erreur ; il redevient fixe quand on quitte la zone. */
        el.addEventListener("click", ev => {
          if (el.isContentEditable || ev.target.closest(".ed-ch, .ed-mot")) { if (!el.isContentEditable) { el.contentEditable = "true"; el.focus(); } return; }
          el.contentEditable = "true"; el.focus();
          const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(ev.clientX, ev.clientY) : null;
          if (r && el.contains(r.startContainer)) { const s0 = getSelection(); s0.removeAllRanges(); s0.addRange(r); }
        });
        el.addEventListener("blur", () => { el.contentEditable = "false"; });
        el.addEventListener("paste", ev => { ev.preventDefault(); const tx = (ev.clipboardData || window.clipboardData).getData("text/plain"); document.execCommand("insertText", false, tx); });
        el.addEventListener("focus", () => { derniere = el; });
        el.addEventListener("keyup", () => { const s = getSelection(); if (s.rangeCount) derniere = el; });
        el.addEventListener("input", () => setTimeout(majRec, 0));
        if (el.classList.contains("ed-at") || el.dataset.ed === "titre") el.addEventListener("keydown", ev => { if (ev.key === "Enter") ev.preventDefault(); });
      });
      racine.querySelectorAll(".ed-x").forEach(b => b.onclick = () => { const a = b.closest(".ed-a");
        if (b.dataset.conf !== "1") { b.dataset.conf = "1"; b.textContent = "Retirer ?"; b.classList.add("dang"); setTimeout(() => { if (b.isConnected) { b.dataset.conf = ""; b.textContent = "✕"; b.classList.remove("dang"); } }, 3000); return; }
        a.remove(); renum(); majRec(); });
    };
    brancher(box); majRec();
    let plage = null;
    document.addEventListener("selectionchange", function suivre() { if (!box.isConnected) return document.removeEventListener("selectionchange", suivre); const s = getSelection(); if (s.rangeCount && derniere && derniere.contains(s.anchorNode)) plage = s.getRangeAt(0).cloneRange(); });
    box.querySelector('[data-a="plus"]').onclick = () => { const d = document.createElement("div"); d.innerHTML = art({ i: -1, titre: "", texte: "" }, box.querySelectorAll(".ed-a").length + 1); const a = d.firstChild; box.querySelector(".ed-arts").appendChild(a); brancher(a); const at = a.querySelector(".ed-at"); at.contentEditable = "true"; at.focus(); };
    box.querySelector('[data-a="champ"]').onclick = () => {
      const zone = derniere && derniere.isConnected && !derniere.classList.contains("ed-at") && derniere.dataset.ed !== "titre" ? derniere : null;
      const m = box.querySelector(".msg");
      if (!zone || !plage) { m.className = "msg err"; m.textContent = "Touchez d'abord l'endroit du texte où placer le champ, puis ce bouton."; return; }
      const lb = (prompt("Libellé du champ à renseigner (ex. Date de l'état des lieux avant, Heure de remise des clés) :", "") || "").replace(/[{}]/g, "").trim().slice(0, 60);
      if (!lb) return;
      { let n = plage.startContainer; while (n && n !== zone) { if (n.nodeType === 1 && (n.classList.contains("ed-ch") || n.classList.contains("ed-mot"))) { plage.setStartAfter(n); plage.collapse(true); break; } n = n.parentNode; } }
      const sp = document.createElement("span"); sp.className = "ed-ch"; sp.contentEditable = "false"; sp.dataset.ch = lb; sp.textContent = lb;
      plage.deleteContents(); plage.insertNode(sp); const esp = document.createTextNode(" "); sp.after(esp);
      { const av = sp.previousSibling; if (av && av.nodeType === 3 && av.nodeValue && !/\s$/.test(av.nodeValue)) av.nodeValue += " "; else if (av && av.nodeType === 1 && !/\s$/.test(av.textContent)) sp.before(document.createTextNode(" ")); }
      zone.contentEditable = "true"; zone.focus(); const s = getSelection(); s.removeAllRanges(); const r = document.createRange(); r.setStartAfter(esp); r.collapse(true); s.addRange(r); majRec();
      m.className = "msg ok"; m.textContent = "Champ « " + lb + " » ajouté : il sera demandé avant la signature.";
    };
    let pagesF = [];
    box.querySelectorAll("[data-vue]").forEach(b => b.onclick = async () => {
      box.querySelectorAll("[data-vue]").forEach(x => x.classList.toggle("on", x === b)); const fin = b.dataset.vue === "final";
      box.querySelector(".ed-zone").hidden = fin; box.querySelector(".ed-final").hidden = !fin;
      if (!fin) return; const z = box.querySelector(".ed-pages"); z.innerHTML = `<p class="petit">⏳ Préparation de l'aperçu…</p>`;
      try { pagesF = await o.rendu(lire()); z.innerHTML = pagesF.map(c => `<img src="${c.toDataURL("image/jpeg", .8)}" alt="Page du document">`).join(""); }
      catch (e) { z.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; } });
    const bf = box.querySelector('[data-a="impf"]'); if (bf) bf.onclick = () => { if (pagesF.length) imprimerPages(pagesF); };
    box.querySelector('[data-a="x"]').onclick = () => f.fermer();
    const bc = box.querySelector('[data-a="compl"]'); if (bc) bc.onclick = () => { const r = lire(); f.fermer(); o.completer(r); };
    box.querySelector('[data-a="ok"]').onclick = () => { const r = lire(); f.fermer(); o.enregistrer(r); };
    const p0 = box.querySelector(".ed-ch, .ed-pt"); if (p0) setTimeout(() => p0.scrollIntoView({ block: "center" }), 200);
  }
  /* ══ 📄 Documents de la commune reproduits à l'identique (23/12) ══
     Lus depuis la photo ou le PDF du papier (Claude), gardés en HTML simple (page par page), modifiables sur la page,
     rattachés à des salles, remplis avec la réservation et signés (un exemplaire) depuis le dossier. */
  const DOC_BAL = ["P", "DIV", "H1", "H2", "H3", "H4", "B", "STRONG", "I", "EM", "U", "BR", "HR", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "UL", "OL", "LI", "SPAN", "SMALL", "SUP", "SUB"];
  const DOC_ST = /^(text-align|font-weight|font-style|text-decoration|font-size|text-indent|margin-left|margin-top|margin-bottom|padding|padding-left|width|border|border-top|border-bottom|border-left|border-right|border-collapse|vertical-align|line-height|letter-spacing|text-transform)$/;
  // Nettoyage (liste blanche) avant tout affichage : le HTML vient d'une lecture automatique et de la saisie.
  function sainDoc(html) {
    const src = new DOMParser().parseFromString("<body>" + String(html || "") + "</body>", "text/html").body, out = document.createElement("div");
    const copier = (n, cible) => n.childNodes.forEach(c => {
      if (c.nodeType === 3) { cible.appendChild(document.createTextNode(c.nodeValue)); return; }
      if (c.nodeType !== 1) return;
      if (!DOC_BAL.includes(c.nodeName)) { if (!/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|SVG|MATH|TEMPLATE|NOSCRIPT|TEXTAREA|SELECT|BUTTON|FORM|IMG|VIDEO|AUDIO)$/.test(c.nodeName)) copier(c, cible); return; }
      const e = document.createElement(c.nodeName);
      const st = (c.getAttribute("style") || "").split(";").map(d => d.split(":")).filter(d => d.length === 2 && DOC_ST.test(d[0].trim().toLowerCase()) && !/url|expression|javascript|[<>"\\]/i.test(d[1])).map(d => d[0].trim().toLowerCase() + ":" + d[1].trim()).join(";");
      if (st) e.setAttribute("style", st.slice(0, 300));
      ["colspan", "rowspan"].forEach(a => { const v = c.getAttribute(a); if (v && /^\d{1,2}$/.test(v)) e.setAttribute(a, v); });
      ["data-ch", "data-case"].forEach(a => { const v = c.getAttribute(a); if (v && v.trim()) e.setAttribute(a, v.replace(/[<>"'&{}]/g, "").trim().slice(0, 60)); });
      const sg = c.getAttribute("data-sig"); if (sg === "utilisateur" || sg === "commune") e.setAttribute("data-sig", sg);
      if (c.hasAttribute("data-logo")) e.setAttribute("data-logo", "1");
      if (c.hasAttribute("data-sig") || c.hasAttribute("data-logo")) { cible.appendChild(e); return; }   // zones vides : leur contenu est géré par l'appli
      copier(c, e); cible.appendChild(e);
    });
    copier(src, out); return out.innerHTML;
  }
  try { document.head.insertAdjacentHTML("beforeend", "<style id=\"doc-css\"></style>"); } catch (e) {}
  const documentsCommune = () => Array.isArray((DATA.reglages || {}).documents) ? DATA.reglages.documents : [];
  // Document de la commune qui correspond à une pièce du même nom (ex. pièce « Bordereau d'envoi » ↔ document « Bordereau d'envoi – … »)
  const memeNom = (a, b) => { const x = nomCle(a), y = nomCle(b), m = s => s.split(" ")[0]; return !!x && !!y && (x.includes(y) || y.includes(x) || m(x) === m(y) && m(x).length > 4); };
  const docDePiece = (sid, nomP) => documentsSalle(sid).find(dc => memeNom(dc.nom, nomP));
  const documentsSalle = sid => documentsCommune().filter(d => !(d.salles || []).length || (d.salles || []).includes(sid));
  const DOC_CSS = `.doca4{box-sizing:border-box;width:794px;height:1123px;overflow:hidden;background:#fff;color:#111;padding:56px 66px;font:14px/1.38 Arial,Helvetica,sans-serif}
.doca4 .doc-in{transform-origin:0 0}.doca4 h1{font-size:1.6em;margin:.3em 0 .4em}.doca4 h2{font-size:1.3em;margin:.5em 0 .3em}.doca4 h3{font-size:1.1em;margin:.5em 0 .3em}.doca4 h4{font-size:1em;margin:.4em 0 .2em}
.doca4 p{margin:0 0 .45em}.doca4 ul,.doca4 ol{margin:.2em 0 .5em;padding-left:1.6em}.doca4 table{border-collapse:collapse;width:100%;margin:.3em 0 .6em}.doca4 td,.doca4 th{padding:3px 6px;vertical-align:top}
.doca4 hr{border:0;border-top:1px solid #000;margin:.5em 0}.doca4 [data-sig]{display:inline-block;width:240px;height:84px;vertical-align:top}.doca4 [data-sig] img{width:100%;height:100%;object-fit:contain}
.doca4 [data-logo]{display:inline-block}.doca4 [data-logo] img{max-height:90px;max-width:200px}.doca4 .doc-v{font-weight:600}`;
  { const e = document.getElementById("doc-css"); if (e) e.textContent = DOC_CSS; }
  let LOGO_URL = null;
  async function logoDataUrl() { if (LOGO_URL !== null) return LOGO_URL; LOGO_URL = "";
    try { const i = await logoEdl(); if (i) { const c = document.createElement("canvas"); c.width = i.naturalWidth || i.width; c.height = i.naturalHeight || i.height; c.getContext("2d").drawImage(i, 0, 0); LOGO_URL = c.toDataURL("image/png"); } } catch (e) { LOGO_URL = ""; }
    return LOGO_URL; }
  /* HTML d'une page remplie. r : { champs:{libellé:valeur}, cases:{libellé:true}, sig:{utilisateur:url, commune:url}, logo:url, montrer:true (surligner ce qui reste à remplir) } */
  function remplirPageDoc(html, r) {
    const d = document.createElement("div"); d.innerHTML = sainDoc(html); r = r || {};
    d.querySelectorAll("[data-ch]").forEach(e => { const v = (r.champs || {})[e.getAttribute("data-ch")]; if (saisi(v)) { e.textContent = v; e.className = "doc-v"; } else if (r.montrer) e.setAttribute("style", "background:#ffe27a;outline:1px solid #c99700"); });
    d.querySelectorAll("[data-case]").forEach(e => { if ((r.cases || {})[e.getAttribute("data-case")]) e.textContent = "☒"; });
    // Une seule signature par partie : à la dernière place prévue (une marque en haut de page, prise pour un cachet, reste vide)
    const derniers = {}; d.querySelectorAll("[data-sig]").forEach(e => { derniers[e.getAttribute("data-sig")] = e; });
    d.querySelectorAll("[data-sig]").forEach(e => { const u = derniers[e.getAttribute("data-sig")] === e ? (r.sig || {})[e.getAttribute("data-sig")] : ""; e.innerHTML = u ? `<img src="${u}" alt="">` : r.montrer ? `<span style="display:block;height:100%;border:1.5px dashed #c99700;background:#fff8d6;font:12px Arial;color:#7a5b00;padding:4px">✍️ signature ${e.getAttribute("data-sig") === "commune" ? "de la commune" : "de l'utilisateur"}</span>` : ""; });
    d.querySelectorAll("[data-logo]").forEach(e => { e.innerHTML = r.logo ? `<img src="${r.logo}" alt="">` : ""; });
    return d.innerHTML;
  }
  // Page A4 en image (SVG foreignObject → canvas) : le texte trop long est réduit pour tenir dans la page, comme sur l'original.
  async function pageDocCanvas(html) {
    const mes = document.createElement("div"); mes.style.cssText = "position:fixed;left:-10000px;top:0"; mes.innerHTML = `<style>${DOC_CSS}</style><div class="doca4" style="height:auto"><div class="doc-in">${html}</div></div>`; document.body.appendChild(mes);
    const h = mes.querySelector(".doc-in").scrollHeight, utile = 1123 - 112, k = h > utile ? utile / h : 1; mes.remove();
    const xhtml = new XMLSerializer().serializeToString(new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml"><style>${DOC_CSS}</style><div class="doca4"><div class="doc-in" style="${k < 1 ? `transform:scale(${k.toFixed(4)});width:${(662 / k).toFixed(1)}px` : ""}">${html}</div></div></div>`, "text/html").body.firstChild);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="794" height="1123"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
    const im = new Image(); await new Promise((ok, ko) => { im.onload = ok; im.onerror = () => ko(new Error("Mise en page impossible sur cet appareil.")); im.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); });
    const c = document.createElement("canvas"); c.width = 794 * 2; c.height = 1123 * 2; const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); return c;
  }
  const pagesDoc = async (doc, r) => { r = r || {}; const der = {}; doc.pages.forEach((p, i) => { ["utilisateur", "commune"].forEach(k => { if (p.includes('data-sig="' + k + '"')) der[k] = i; }); });
    const out = []; for (const [i, p] of doc.pages.entries()) out.push(await pageDocCanvas(remplirPageDoc(p, Object.assign({}, r, { sig: Object.fromEntries(Object.entries(r.sig || {}).filter(([k]) => der[k] === i)) })))); return out; };
  const champsDoc = doc => { const l = []; doc.pages.forEach(p => { const d = document.createElement("div"); d.innerHTML = sainDoc(p); d.querySelectorAll("[data-ch]").forEach(e => { const k = e.getAttribute("data-ch"); if (!l.includes(k)) l.push(k); }); }); return l; };
  const casesDoc = doc => { const l = []; doc.pages.forEach(p => { const d = document.createElement("div"); d.innerHTML = sainDoc(p); d.querySelectorAll("[data-case]").forEach(e => { const k = e.getAttribute("data-case"); if (!l.includes(k)) l.push(k); }); }); return l; };
  const sigsDoc = doc => doc.pages.join("").match(/data-sig="(utilisateur|commune)"/g) || [];
  // Valeur reprise de la réservation d'après le libellé du champ (le reste se remplit à la main).
  function valeurAuto(lb, v) {
    const n = nomCle(lb);
    // Cases d'un état des lieux ou d'un tableau (« Salle Florence Arthaud – Murs – avant »…) : jamais remplies d'office (23/12)
    if (/\b(avant|apres|etat|observations?|remarques?|commentaires?|constat|defauts?|quantite|nombre)\b/.test(n) || n.split(" ").length > 6) return "";
    if (/salle|local/.test(n) && !/^(nom de la |la )?(salle|local)( louee| reservee| concernee| demandee)?$/.test(n)) return valeurAutoSansSalle(n, v);
    return valeurAutoSansSalle(n, v, true);
  }
  function valeurAutoSansSalle(n, v, salleOk) {
    if (/heure/.test(n)) return /fin|depart|sortie|restitution/.test(n) ? v.fin || "" : /debut|arrivee|entree|remise/.test(n) ? v.debut || "" : "";
    if (/date/.test(n) && /(location|manifestation|reservation|utilisation|evenement|soiree|fete)/.test(n)) return v.date || "";
    if (/^(date|fait le|le|date du jour|date de signature|a .* le|fait a .* le)$/.test(n) || /signature/.test(n) && /date/.test(n)) return v.aujourdhui || "";
    if (salleOk && /salle|local/.test(n)) return v.salle || "";
    if (/association|organisme|societe|entreprise|structure|raison sociale/.test(n)) return v.demandeur || "";
    if (/nom|prenom|soussigne|signataire|responsable|preneur|locataire|utilisateur|represente|^par$|^m(r|me)?( ou m(me|r))?$|^monsieur|^madame/.test(n)) return v.contact || v.demandeur || "";
    if (/adresse|demeurant|domicile/.test(n)) return v.adresse || "";
    if (/tel|portable|mobile/.test(n)) return v.telephone || "";
    if (/mail|courriel/.test(n)) return v.email || "";
    if (/objet|motif|nature|manifestation|evenement/.test(n)) return v.objet || "";
    if (/caution/.test(n)) return v.caution || "";
    if (/montant|tarif|prix|cout|total/.test(n)) return v.tarif || "";
    if (/commune|ville/.test(n)) return v.commune || "";
    if (/fait a|lieu/.test(n)) return v.commune || "";
    return "";
  }
  /* Éditeur d'un document : la page A4 telle qu'elle sera imprimée, modifiable au toucher, à côté de l'original photographié. */
  /* Brouillon du document en cours (24/12) : le scan lu par Claude et les retouches sont gardés sur l'appareil (IndexedDB) tant que le
     document n'est pas enregistré ; un rafraîchissement ne fait rien perdre et ne relance pas la lecture (pas d'appel à Claude). */
  /* 🛡️ Copie complète du planning sur l'appareil du gestionnaire (IndexedDB), lue seulement sans réseau ; effacée à la déconnexion. */
  const SECOURS_LOCAL = (() => {
    const ouvrir = () => new Promise((ok, ko) => { const r = indexedDB.open("pav-salles", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("attente", { keyPath: "id" }); r.result.createObjectStore("fichiers", { keyPath: "id" }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
    const tx = async (mode, f) => { const d = await ouvrir(); return new Promise((ok, ko) => { const t = d.transaction("fichiers", mode); let res; const rq = f(t.objectStore("fichiers")); if (rq) rq.onsuccess = () => { res = rq.result; }; t.oncomplete = () => ok(res); t.onerror = () => ko(t.error); }); };
    return { garder: b => tx("readwrite", s => s.put(Object.assign({ id: "secours-planning" }, b))).catch(() => {}),
      lire: () => tx("readonly", s => s.get("secours-planning")).catch(() => null),
      effacer: () => tx("readwrite", s => s.delete("secours-planning")).catch(() => {}) };
  })();
  /* 🛡️ Secours : mode urgence, sauvegardes de nuit (restauration), planning papier du lundi. */
  async function fenetreSecours() {
    const f = fenetre(""), box = f.querySelector(".fen"), adm = !!(SESSION && (SESSION.admin || SESSION.id === "admin")), ges = adm || gestion();
    let L = null, msg = "", cl = "", conf = "";
    const quand = t => fr(new Date(t), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const dessiner = () => {
      const urg = !!(DATA && DATA.urgence);
      box.innerHTML = `<h2>🛡️ Secours des salles</h2><p class="sous">Si l'appli est piratée ou en panne : couper vite, consulter la copie, réparer.</p>`
        + `<div class="explic${urg ? " sec-urg" : ""}"><b>🚨 Mode urgence : ${urg ? "ACTIVÉ" : "désactivé"}</b><p class="petit">${urg ? "L'appli est en lecture seule pour tout le monde, les demandes en ligne et les dépôts de documents sont suspendus." : "Met l'appli en lecture seule pour tout le monde et suspend les demandes en ligne, le temps de comprendre ce qui se passe."}${adm ? "" : " Seul le code administrateur peut le lever."}</p>`
        + (urg ? (adm ? `<button type="button" class="btn${conf === "lever" ? " dang" : ""}" data-a="lever">${conf === "lever" ? "Confirmer : lever le mode urgence" : "✅ Lever le mode urgence"}</button>` : "")
          : `<button type="button" class="btn dang" data-a="urg">${conf === "urg" ? "Confirmer : tout passer en lecture seule" : "🚨 Activer le mode urgence"}</button>`) + `</div>`
        + `<div class="explic"><b>📴 Copie sur ce téléphone</b><p class="petit">Le planning complet (réservations, contacts, cautions) est gardé sur cet appareil et s'affiche en consultation si le serveur ne répond plus. Effacé quand on se déconnecte.</p><p class="petit" id="sec-loc">…</p></div>`
        + (ges ? `<p class="petit" style="margin:14px 0 4px"><b>💾 Sauvegardes de nuit</b> (Drive de la commune, 30 dernières)</p>`
          + (L ? (L.sauvegardes.length ? L.sauvegardes.map((x, i) => `<div class="sec-l"><span>${quand(x.le)}<small>${x.nb ? x.nb.reservations + " réservations · " + x.nb.demandeurs + " contacts" : ""}</small></span>${adm ? `<button type="button" class="btn" data-rest="${i}">${conf === "r" + i ? "Confirmer la restauration" : "↩️ Restaurer"}</button>` : ""}</div>`).join("") : `<p class="petit">Aucune sauvegarde encore : la première se fait cette nuit (ou maintenant).</p>`) : `<p class="petit">⏳ Chargement…</p>`)
          + `<div class="e-mode"><button type="button" class="btn" data-a="sauver">💾 Sauvegarder maintenant</button></div>`
          + `<p class="petit" style="margin:14px 0 4px"><b>🖨️ Secours papier</b> — chaque lundi, le planning des 6 prochains mois part en PDF à l'adresse d'alerte de la mairie (copie sur le Drive)</p>`
          + (L ? L.papiers.slice(0, 4).map((x, i) => `<div class="sec-l"><span>${quand(x.le)}</span><button type="button" class="btn" data-pap="${i}">📄 voir</button></div>`).join("") : "")
          + `<div class="e-mode"><button type="button" class="btn" data-a="papier">🖨️ Éditer et envoyer le planning maintenant</button></div>`
          + (adm ? "" : `<p class="petit">↩️ Restaurer une sauvegarde : réservé au code administrateur.</p>`) : "")
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${msg}</div><div class="actions"><button type="button" class="btn" data-a="x">Fermer</button></div>`;
      const qa = s => box.querySelector(s);
      qa('[data-a="x"]').onclick = f.fermer;
      SECOURS_LOCAL.lire().then(sc => { const z = qa("#sec-loc"); if (z) z.textContent = sc && sc.code === CODE ? "Copie du " + quand(sc.quand) + " : " + (sc.reservations || []).length + " réservations." : "Pas encore de copie sur ce téléphone (elle se fait à l'ouverture de l'historique)."; });
      const etat = async (on) => { try { await api("urgence", { actif: on }); DATA.urgence = on; conf = ""; bandeauSecours(); msg = on ? "🚨 Mode urgence activé : lecture seule pour tous." : "✅ Mode urgence levé."; cl = "ok"; } catch (e) { msg = esc(e.message); cl = "err"; } dessiner(); };
      const bu = qa('[data-a="urg"]'); if (bu) bu.onclick = () => conf === "urg" ? etat(true) : (conf = "urg", dessiner());
      const bl = qa('[data-a="lever"]'); if (bl) bl.onclick = () => conf === "lever" ? etat(false) : (conf = "lever", dessiner());
      const sauver = async () => { const j = await api("secours-nuit", {}); const p = j.pj || {}; await api("secours-noter", { sorte: "sauvegarde", drive: p.drive || "", sha: p.sha || "", nom: p.nom, taille: p.taille }); };
      const bs = qa('[data-a="sauver"]'); if (bs) bs.onclick = async () => { bs.disabled = true; msg = "⏳ Sauvegarde…"; cl = ""; try { await sauver(); L = await api("secours-liste", {}); msg = "✅ Sauvegarde faite sur le Drive."; cl = "ok"; } catch (e) { msg = esc(e.message); cl = "err"; } dessiner(); };
      const bp = qa('[data-a="papier"]'); if (bp) bp.onclick = async () => { bp.disabled = true; msg = "⏳ Planning en préparation…"; cl = ""; dessiner();
        try { const j = await api("secours-papier", {}), p = j.pj || {}; const n = await api("secours-noter", { sorte: "papier", drive: p.drive || "", sha: p.sha || "", nom: p.nom, taille: p.taille }); L = await api("secours-liste", {});
          msg = "✅ Planning de " + j.nb + " réservation" + (j.nb > 1 ? "s" : "") + " rangé sur le Drive" + (n.envoye ? " et envoyé à " + esc(n.envoye) : " (pas d'e-mail : réglez l'adresse d'alerte de la mairie)") + "."; cl = "ok"; } catch (e) { msg = esc(e.message); cl = "err"; } dessiner(); };
      const lireFichier = async x => { const j = await api("secours-lire", x.drive ? { drive: x.drive } : { sha: x.sha }); const oct = Uint8Array.from(atob(j.contenu64), c => c.charCodeAt(0)); return { j, oct }; };
      box.querySelectorAll("[data-pap]").forEach(b => b.onclick = async () => { const x = L.papiers[+b.dataset.pap]; try { const { oct } = await lireFichier(x); afficherPj({ nom: x.nom, type: "application/pdf" }, URL.createObjectURL(new Blob([oct], { type: "application/pdf" })), "application/pdf", true); } catch (e) { toast(e.message); } });
      box.querySelectorAll("[data-rest]").forEach(b => b.onclick = async () => { const i = +b.dataset.rest, x = L.sauvegardes[i];
        if (conf !== "r" + i) { conf = "r" + i; msg = "Restaurer remet les salles, réservations, contacts et réglages tels qu'ils étaient le " + quand(x.le) + ". L'état actuel est d'abord sauvegardé. Touchez de nouveau pour confirmer."; cl = "err"; return dessiner(); }
        b.disabled = true; msg = "⏳ Lecture de la sauvegarde…"; cl = ""; dessiner();
        try { const { oct } = await lireFichier(x), cliche = JSON.parse(new TextDecoder().decode(oct));
          const n = (cliche.onglets && cliche.onglets.Salles_Reservations || []).length - 1;
          msg = "⏳ Sauvegarde de l'état actuel, puis restauration (" + n + " lignes de réservations)…"; dessiner();
          await sauver(); const r = await api("secours-restaurer", { cliche });
          conf = ""; msg = "✅ Restauré au " + quand(x.le) + " : " + Object.entries(r.bilan || {}).map(([k, v]) => v + " " + ({ Salles_Reservations: "réservations", Salles_Demandeurs: "contacts", Agenda_Salles: "salles", Salles_Reglages: "réglages" })[k]).join(", ") + ". Rechargement…"; cl = "ok"; dessiner();
          TOUT = null; setTimeout(() => location.reload(), 2500);
        } catch (e) { conf = ""; msg = esc(e.message); cl = "err"; dessiner(); } });
    };
    dessiner();
    if (ges) try { L = await api("secours-liste", {}); if (typeof L.urgence === "boolean") DATA.urgence = L.urgence; } catch (e) { msg = esc(e.message); cl = "err"; } dessiner();
  }
  const BROUILLON_DOC = (() => {
    const ouvrir = () => new Promise((ok, ko) => { const r = indexedDB.open("pav-salles", 1);
      r.onupgradeneeded = () => { r.result.createObjectStore("attente", { keyPath: "id" }); r.result.createObjectStore("fichiers", { keyPath: "id" }); };
      r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
    const cle = () => "brouillon-doc-" + (CODE || "").slice(-6);
    const tx = async (mode, f) => { const d = await ouvrir(); return new Promise((ok, ko) => { const t = d.transaction("fichiers", mode); let res; const rq = f(t.objectStore("fichiers")); if (rq) rq.onsuccess = () => { res = rq.result; }; t.oncomplete = () => ok(res); t.onerror = () => ko(t.error); }); };
    return {
      garder: b => tx("readwrite", s => s.put(Object.assign({ id: cle(), t: Date.now() }, b))).catch(() => {}),
      lire: async () => { try { const b = await tx("readonly", s => s.get(cle())); return b && Date.now() - b.t < 14 * 864e5 ? b : null; } catch { return null; } },
      effacer: () => tx("readwrite", s => s.delete(cle())).catch(() => {}),
    };
  })();
  function editeurDocument(doc0, photos, apres, repris) {
    const doc = { id: doc0.id || "", nom: doc0.nom || "", salles: (doc0.salles || []).slice(), signer: !!doc0.signer, obligatoire: !!doc0.obligatoire, pages: (doc0.pages || []).map(sainDoc) };
    if (!doc.pages.length) doc.pages.push("<p></p>");
    /* ✨ Deux versions (23/12) : la copie fidèle du papier et une version améliorée par Claude (fond inchangé). On passe de l'une à l'autre ;
       celle qui est affichée est enregistrée, la copie fidèle est gardée à côté. */
    const V = { fidele: (doc0.fidele || []).length ? doc0.fidele.map(sainDoc) : null, ameliore: (doc0.fidele || []).length ? doc.pages.slice() : null };
    let variante = V.fidele ? "ameliore" : "fidele", refonte = null, idee = "";   // refonte : { changements, alertes }
    let modif = !doc.id;   // changé depuis le dernier enregistrement (un nouveau scan l'est d'office)
    if (repris) { Object.assign(doc, repris.doc); V.fidele = repris.V.fidele; V.ameliore = repris.V.ameliore; variante = repris.variante; refonte = repris.refonte; idee = repris.idee || ""; modif = true; }
    const brouillon = pages => { if (!modif) return; BROUILLON_DOC.garder({ doc: Object.assign({}, doc, pages ? { pages } : {}), V, variante, refonte, idee, photos: photos || [] }); };
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large");
    let pg = 0, vue = "edit", plage = null;
    const lirePage = () => { const zi = q("#dc-idee"); if (zi) idee = zi.value.trim().slice(0, 600); const z = q(".doc-ed .doc-in"); if (z && vue === "edit") { z.querySelectorAll("[contenteditable]").forEach(e => e.removeAttribute("contenteditable")); doc.pages[pg] = sainDoc(z.innerHTML); }
      const n = q("#dc-nom"); if (n) doc.nom = n.value.trim().slice(0, 80); const s = q("#dc-sig"); if (s) doc.signer = s.checked; const o = q("#dc-obl"); if (o) doc.obligatoire = o.checked; };
    // En modification, la page s'allonge pour tout montrer (23/12) ; un trait marque la fin de la page A4 : au-delà, le texte sera réduit à l'impression.
    const echelle = () => { const w = q(".doc-cadre"); if (!w) return; const a = w.querySelector(".doca4"); if (!a) return; const k = Math.min(1, (w.clientWidth - 2) / 794);
      if (a.classList.contains("doc-ed")) { a.style.height = "auto"; a.style.minHeight = "1123px"; }
      a.style.transform = `scale(${k})`; a.style.transformOrigin = "0 0"; const h = Math.max(1123, a.offsetHeight); w.style.height = (h * k + 2) + "px";
      const tr = w.querySelector(".doc-fin"); if (tr) { tr.style.top = (1123 * k) + "px"; tr.hidden = h <= 1124; } };
    function dessiner(msg, cl) {
      box.innerHTML = `<h2>📄 ${esc(doc.nom || "Nouveau document")}</h2><p class="sous">${variante === "ameliore" ? "Version améliorée par Claude (le fond est inchangé)" : "Reproduit à l'identique depuis le papier"} : touchez le texte pour le corriger. 🟨 zones à remplir, ✍️ emplacements de signature.</p>`
        + `<div class="dc-meta"><label class="champ"><span>Nom du document</span><input type="text" id="dc-nom" maxlength="80" value="${esc(doc.nom)}" placeholder="ex. Bordereau d'envoi"></label>`
        + `<div class="champ"><span>Pour quelles salles ? (rien de coché = toutes)</span><div class="rg-t">${DATA.salles.map(x => `<button type="button" class="chip-t${doc.salles.includes(x.id) ? " on" : ""}" data-ds="${esc(x.id)}">🏠 ${esc(x.nom)}</button>`).join("")}</div></div>`
        + `<div class="dc-coches"><label class="coche"><input type="checkbox" id="dc-obl"${doc.obligatoire ? " checked" : ""}><span>⭐ Obligatoire</span></label>`
        + `<label class="coche"><input type="checkbox" id="dc-sig"${doc.signer ? " checked" : ""}><span>✍️ À signer par l'utilisateur</span></label></div></div>`
        + (V.ameliore ? `<p class="petit dc-cmp">👀 <b>Comparer</b> : touchez l'un puis l'autre pour voir les deux versions.</p><div class="ed-vue dc-var" role="tablist"><button type="button" class="${variante === "fidele" ? "on" : ""}" data-var="fidele">📄 Original fidèle</button><button type="button" class="${variante === "ameliore" ? "on" : ""}" data-var="ameliore">✨ Version améliorée</button></div>`
            + `<p class="petit">${variante === "ameliore" ? "C'est la <b>version améliorée</b> qui sera enregistrée et utilisée ; la copie fidèle est gardée à côté." : "C'est la <b>copie fidèle</b> qui sera enregistrée et utilisée."}</p>` : "")
        + `<div class="ed-vue" role="tablist"><button type="button" class="${vue === "edit" ? "on" : ""}" data-vue="edit">✍️ Modifier</button>${photos && photos[pg] ? `<button type="button" class="${vue === "orig" ? "on" : ""}" data-vue="orig">📷 Original</button>` : ""}<button type="button" class="${vue === "final" ? "on" : ""}" data-vue="final">👁 Aperçu rempli</button></div>`
        + (doc.pages.length > 1 || true ? `<div class="dc-pages">${doc.pages.map((x, i) => `<button type="button" class="chip-t${i === pg ? " on" : ""}" data-pg="${i}">Page ${i + 1}</button>`).join("")}<button type="button" class="chip-t" data-a="pplus">+ page</button>${doc.pages.length > 1 ? `<button type="button" class="chip-t" data-a="pmoins">✕ retirer la page ${pg + 1}</button>` : ""}</div>` : "")
        + (vue === "edit" ? `<div class="ed-outils dc-outils"><button type="button" class="btn" data-x="bold"><b>G</b></button><button type="button" class="btn" data-x="italic"><i>I</i></button><button type="button" class="btn" data-x="underline"><u>S</u></button><button type="button" class="btn" data-x="justifyLeft">⬅</button><button type="button" class="btn" data-x="justifyCenter">↔</button><button type="button" class="btn" data-x="justifyRight">➡</button><button type="button" class="btn" data-a="champ">🟨 Zone à remplir</button><button type="button" class="btn" data-a="sig">✍️ Signature</button></div>` : "")
        + `<div class="doc-cadre"><div class="doc-fin" hidden>— fin de la page A4 : la suite sera réduite pour tenir sur la page —</div>${vue === "orig" ? `<img class="dc-orig" src="${photos[pg]}" alt="Original, page ${pg + 1}">` : `<div class="doca4 ${vue === "edit" ? "doc-ed" : ""}"><div class="doc-in"${vue === "edit" ? ` contenteditable="false"` : ""}>${vue === "edit" ? remplirPageDoc(doc.pages[pg], { montrer: true }) : `<p class="petit">⏳</p>`}</div></div>`}</div>`
        // 24/12 : pages suivantes sous le document (on lit page par page sans remonter)
        + (vue !== "final" && doc.pages.length > 1 ? `<div class="dc-nav"><button type="button" class="btn" data-pgn="-1"${pg ? "" : " disabled"}>◀ Page ${pg}</button><span class="petit">Page ${pg + 1} / ${doc.pages.length}</span><button type="button" class="btn prim" data-pgn="1"${pg < doc.pages.length - 1 ? "" : " disabled"}>Page ${pg + 2} ▶</button></div>` : "")
        + (vue === "final" ? "" : "")
        // 24/12 : l'amélioration se propose sous le document, en court ; on accepte ou on garde l'original.
        + (refonte && variante === "ameliore" && !refonte.vu ? `<div class="explic dc-ref"><b>✨ Version améliorée proposée</b><p class="petit">Vous voyez la version améliorée ci-dessus. Pour comparer, touchez « 📄 Original fidèle » au-dessus du document, puis « ✨ Version améliorée ».</p>${(refonte.changements || []).length ? `<details><summary class="petit">${refonte.changements.length} changement${refonte.changements.length > 1 ? "s" : ""} — voir le détail</summary><ul class="petit">${refonte.changements.map(x => `<li>${esc(x)}</li>`).join("")}</ul></details>` : ""}${(refonte.alertes || []).length ? `<p class="petit">⚠️ ${refonte.alertes.map(esc).join(" · ")}</p>` : ""}<div class="e-mode"><button type="button" class="btn prim" data-a="accref">✅ Accepter</button><button type="button" class="btn" data-a="refref">↩️ Garder l'original</button></div></div>` : "")
        + `<details class="dc-idee"${refonte && !refonte.vu ? "" : ""}><summary>✨ ${V.ameliore ? "Une autre version améliorée ?" : "Proposer une version améliorée"}</summary><textarea id="dc-idee" rows="2" maxlength="600" placeholder="💡 Une idée ? (facultatif)">${esc(idee)}</textarea><button type="button" class="btn" data-a="refonte">✨ Proposer</button></details>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${msg || ""}</div>`
        + `<div class="actions">${doc.id ? `<button type="button" class="btn dang" data-a="suppr">🗑️ Supprimer</button>` : ""}<button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="ok">💾 Enregistrer</button></div>`;
      if (vue === "orig") { const w = q(".doc-cadre"); w.style.height = "auto"; } else echelle();
      brouillon();
      const z = q(".doc-ed .doc-in");
      if (z) {
        // Modifiable au toucher (le défilement n'ouvre pas le clavier), zones et signatures gardées telles quelles
        z.querySelectorAll("[data-sig],[data-logo]").forEach(e => e.setAttribute("contenteditable", "false"));
        z.addEventListener("click", ev => { if (z.isContentEditable) return; z.contentEditable = "true"; z.focus(); const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(ev.clientX, ev.clientY) : null; if (r && z.contains(r.startContainer)) { const s0 = getSelection(); s0.removeAllRanges(); s0.addRange(r); } });
        z.addEventListener("paste", ev => { ev.preventDefault(); document.execCommand("insertText", false, (ev.clipboardData || window.clipboardData).getData("text/plain")); });
        let tb = 0; z.addEventListener("input", () => { echelle(); modif = true; clearTimeout(tb); tb = setTimeout(() => { if (!z.isConnected) return; const ps = doc.pages.slice(); ps[pg] = sainDoc(z.innerHTML); brouillon(ps); }, 1200); });
        document.addEventListener("selectionchange", function suivre() { if (!z.isConnected) return document.removeEventListener("selectionchange", suivre); const s = getSelection(); if (s.rangeCount && z.contains(s.anchorNode)) plage = s.getRangeAt(0).cloneRange(); });
      }
      if (vue === "final") (async () => { try { const lg = await logoDataUrl(), w = q(".doc-cadre"), imgs = [];
          for (let i = 0; i < doc.pages.length; i++) { const c = await pageDocCanvas(remplirPageDoc(doc.pages[i], { champs: Object.fromEntries(champsDoc({ pages: [doc.pages[i]] }).map(k => [k, valeurAuto(k, vExemple()) || ""])), logo: lg }));
            imgs.push(`<p class="petit dc-num">Page ${i + 1} / ${doc.pages.length}</p><img class="dc-orig" src="${c.toDataURL("image/jpeg", .85)}" alt="Aperçu, page ${i + 1}">`); if (!w.isConnected) return; w.innerHTML = imgs.join(""); w.style.height = "auto"; } } catch (e) { q(".doc-cadre").innerHTML = `<p class="msg err">${esc(e.message)}</p>`; } })();
      box.querySelectorAll("[data-ds]").forEach(b => b.onclick = () => { lirePage(); const id = b.dataset.ds; doc.salles = doc.salles.includes(id) ? doc.salles.filter(x => x !== id) : doc.salles.concat(id); dessiner(); });
      box.querySelectorAll("[data-vue]").forEach(b => b.onclick = () => { lirePage(); vue = b.dataset.vue; dessiner(); });
      box.querySelectorAll("[data-var]").forEach(b => b.onclick = () => { lirePage(); V[variante] = doc.pages.slice(); variante = b.dataset.var; doc.pages = V[variante].slice(); pg = Math.min(pg, doc.pages.length - 1); vue = "edit"; dessiner(); });
      const brf = q('[data-a="refonte"]'); if (brf) brf.onclick = async () => {
        lirePage(); idee = (q("#dc-idee") || { value: "" }).value.trim().slice(0, 600); brf.disabled = true; const m = q(".msg"), t0 = Date.now(), prevu = 25 + 20 * doc.pages.length;
        const tic = setInterval(() => { const e = (Date.now() - t0) / 1000, pc = Math.min(95, 100 * (1 - Math.exp(-e / (prevu * .55)))); m.className = "msg"; m.innerHTML = `<div class="jauge-l"><span>✨ Claude remet le document au propre · ${Math.round(pc)} %<small class="petit"> · ${Math.round(e)} s (environ ${prevu} s)</small></span><div class="jauge"><i style="width:${pc}%"></i></div></div>`; }, 400);
        try {
          const base = variante === "fidele" ? doc.pages : (V.fidele || doc.pages);
          const j = await api("document-lire", { sorte: "refonte", pages: base, idee }).finally(() => clearInterval(tic));
          const p = j.proposition || {}; if (!Array.isArray(p.pages) || !p.pages.length) throw new Error("Pas de version améliorée reçue : réessayez.");
          if (variante === "fidele") V.fidele = doc.pages.slice(); else if (!V.fidele) V.fidele = doc.pages.slice();
          V.ameliore = p.pages.map(x => sainDoc(String(x))); variante = "ameliore"; doc.pages = V.ameliore.slice(); pg = 0; vue = "edit";
          refonte = { changements: Array.isArray(p.changements) ? p.changements.map(String).slice(0, 30) : [], alertes: Array.isArray(p.alertes) ? p.alertes.map(String).slice(0, 20) : [] };
          dessiner(); setTimeout(() => { const r = q(".dc-ref"); if (r) r.scrollIntoView({ block: "center", behavior: "smooth" }); }, 50);
        } catch (e) { clearInterval(tic); brf.disabled = false; dessiner(esc(e.message), "err"); } };
      const bac = q('[data-a="accref"]'); if (bac) bac.onclick = () => { lirePage(); refonte.vu = true; dessiner("✅ Version améliorée gardée : enregistrez pour l'utiliser (l'original reste à côté).", "ok"); };
      const brr = q('[data-a="refref"]'); if (brr) brr.onclick = () => { lirePage(); doc.pages = (V.fidele || doc.pages).slice(); delete V.ameliore; variante = "fidele"; refonte = null; pg = 0; dessiner("↩️ Original gardé."); };
      box.querySelectorAll("[data-pg]").forEach(b => b.onclick = () => { lirePage(); pg = +b.dataset.pg; dessiner(); });
      box.querySelectorAll("[data-pgn]").forEach(b => b.onclick = () => { lirePage(); pg = Math.max(0, Math.min(doc.pages.length - 1, pg + +b.dataset.pgn)); dessiner(); const dp = q(".dc-pages"); if (dp) dp.scrollIntoView({ block: "start" }); });
      const pp = q('[data-a="pplus"]'); if (pp) pp.onclick = () => { lirePage(); doc.pages.splice(pg + 1, 0, "<p></p>"); pg++; vue = "edit"; dessiner(); };
      const pm = q('[data-a="pmoins"]'); if (pm) pm.onclick = () => { if (pm.dataset.conf !== "1") { pm.dataset.conf = "1"; pm.textContent = "Confirmer ?"; return; } doc.pages.splice(pg, 1); pg = Math.max(0, pg - 1); dessiner(); };
      box.querySelectorAll("[data-x]").forEach(b => b.onmousedown = ev => { ev.preventDefault(); if (z && !z.isContentEditable) { z.contentEditable = "true"; } document.execCommand(b.dataset.x, false, null); });
      const insere = node => { if (!z || !plage || !z.contains(plage.startContainer)) return dessinerMsg("Touchez d'abord l'endroit du texte, puis ce bouton."); z.contentEditable = "true"; plage.deleteContents(); plage.insertNode(node); node.after(document.createTextNode(" ")); };
      const dessinerMsg = t => { const m = q(".msg"); m.className = "msg err"; m.textContent = t; };
      const bc = q('[data-a="champ"]'); if (bc) bc.onmousedown = ev => { ev.preventDefault(); const lb = (prompt("Libellé de la zone à remplir (ex. Nom et prénom, Adresse, Date de la location) :", "") || "").replace(/[{}<>"]/g, "").trim().slice(0, 60); if (!lb) return;
        const sp = document.createElement("span"); sp.setAttribute("data-ch", lb); sp.textContent = "……………………"; sp.setAttribute("style", "background:#ffe27a;outline:1px solid #c99700"); insere(sp); };
      const bs = q('[data-a="sig"]'); if (bs) bs.onmousedown = ev => { ev.preventDefault(); const qui = confirm("Signature de l'utilisateur ? (Annuler = signature de la commune)") ? "utilisateur" : "commune";
        const sp = document.createElement("span"); sp.setAttribute("data-sig", qui); sp.setAttribute("contenteditable", "false"); sp.innerHTML = `<span style="display:block;height:100%;border:1.5px dashed #c99700;background:#fff8d6;font:12px Arial;color:#7a5b00;padding:4px">✍️ signature ${qui === "commune" ? "de la commune" : "de l'utilisateur"}</span>`; insere(sp); if (qui === "utilisateur") { doc.signer = true; const s = q("#dc-sig"); if (s) s.checked = true; } };
      q('[data-a="x"]').onclick = ev => { const b = ev.currentTarget; lirePage();
        if (modif && b.dataset.conf !== "1") { b.dataset.conf = "1"; b.textContent = "Fermer sans enregistrer ?"; b.classList.add("dang"); return; }
        BROUILLON_DOC.effacer(); f.fermer(); if (apres) apres(); };
      const bsu = q('[data-a="suppr"]'); if (bsu) bsu.onclick = async () => { if (bsu.dataset.conf !== "1") { bsu.dataset.conf = "1"; bsu.textContent = "Confirmer la suppression"; return; }
        try { await api("reglages-dossier", { document: { id: doc.id, retirer: true }, pieces: piecesListe() }); DATA.reglages = Object.assign({}, DATA.reglages, { documents: documentsCommune().filter(x => x.id !== doc.id) }); BROUILLON_DOC.effacer(); f.fermer(); toast("Document supprimé."); if (apres) apres(); } catch (e) { dessiner(esc(e.message), "err"); } };
      q('[data-a="ok"]').onclick = async () => { lirePage(); const b = q('[data-a="ok"]'); b.disabled = true;
        if (!doc.nom) { b.disabled = false; return dessiner("Donnez un nom au document.", "err"); }
        try { const j = await api("reglages-dossier", { document: Object.assign({}, doc, variante === "ameliore" && V.fidele ? { fidele: V.fidele } : {}), pieces: piecesListe() }); if (!j.document) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
          doc.id = j.document.id; modif = false; BROUILLON_DOC.effacer(); DATA.reglages = Object.assign({}, DATA.reglages, { documents: documentsCommune().filter(x => x.id !== j.document.id).concat(j.document) });
          dessiner("✅ Document enregistré" + (doc.salles.length ? " pour " + doc.salles.map(id => salle(id).nom).join(", ") : " pour toutes les salles") + ". Il apparaît dans le dossier de chaque réservation concernée.", "ok");
        } catch (e) { b.disabled = false; dessiner(esc(e.message), "err"); } };
    }
    const vExemple = () => ({ commune: nomCommune(), salle: (DATA.salles.find(x => x.id === doc.salles[0]) || DATA.salles[0] || {}).nom || "", date: "samedi 14 mars 2027", debut: "18:00", fin: "23:59", objet: "Anniversaire", demandeur: "Exemple Dupont", contact: "Exemple Dupont", adresse: "12 rue de l'Exemple", telephone: "06 00 00 00 00", email: "exemple@mail.fr", tarif: "250,00 €", caution: "500,00 €", aujourdhui: "1er mars 2027" });
    addEventListener("resize", function rz() { if (!box.isConnected) return removeEventListener("resize", rz); echelle(); });
    dessiner();
  }
  // Nouveau document : lecture fidèle du papier par Claude, puis l'éditeur (l'original reste visible à côté pour comparer).
  function nouveauDocument(sid, apres) {
    lireDocument("fidele", (p, j, photos) => {
      const sa = salleParNom(p.salle) || DATA.salles.find(x => x.id === sid);
      editeurDocument({ nom: String(p.nom || "").slice(0, 80), salles: sa ? [sa.id] : sid ? [sid] : [], signer: p.signer === true, pages: Array.isArray(p.pages) ? p.pages.map(String) : [] }, photos || [], apres);
      if (p.remarques || (j && j.coupe)) setTimeout(() => toast((j && j.coupe ? "Document long : la fin n'a peut-être pas été lue, vérifiez la dernière page. " : "") + (p.remarques ? "Remarques de la lecture : " + p.remarques : "")), 600);
    });
  }
  /* Remplir (et faire signer) un document de la commune pour une réservation : un exemplaire, rangé dans le dossier. */
  async function remplirDocument(ctx, doc) {
    const { st } = ctx, D = st.dos; D.docs = D.docs || {}; const X = Object.assign({}, D.docs[doc.id]), v = Object.assign({ aujourdhui: fr(new Date(), { day: "numeric", month: "long", year: "numeric" }) }, ctx.vars());
    const lbs = champsDoc(doc), cs = casesDoc(doc), sg = sigsDoc(doc), aSigU = sg.some(x => /utilisateur/.test(x)) || doc.signer, aSigC = sg.some(x => /commune/.test(x));
    let champs = Object.assign(Object.fromEntries(lbs.map(k => [k, valeurAuto(k, v)])), X.champs || {}), cases = Object.assign({}, X.cases), mode = X.mode || "ecran", sigU = null, sigC = null;
    /* 24/12 : vraies dates avec calendrier, au jour d'aujourd'hui. « Date (jour) / (mois) / (année) » deviennent un seul champ date qui remplit les trois. */
    const PART = /^(.*?)\s*\((jour|mois|ann[ée]e)\)\s*$/i, auj0 = iso(new Date());
    const estDateSign = k => { const n = nomCle(k); return /^(date|fait le|le|date du jour|date de signature|a .* le|fait a .* le)$/.test(n) || (/signature/.test(n) && /date/.test(n)); };
    // toute date (état des lieux, remise des clés, location…) : calendrier, au jour de la location ; « Fait le », signature : aujourd'hui
    const estDateSimple = k => !PART.test(k) && (estDateSign(k) || /\bdate\b/.test(nomCle(k)));
    const estHeure = k => /\bheures?\b/.test(nomCle(k));
    const jourLoc = v.dateIso || auj0;
    const dates = Object.assign({}, X.dates);
    const groupes = {}; lbs.forEach(k => { const m = k.match(PART); if (m) { const b = m[1].trim() || "Date", t = /^j/i.test(m[2]) ? "j" : /^m/i.test(m[2]) ? "m" : "a"; (groupes[b] = groupes[b] || {})[t] = k; } });
    Object.keys(groupes).forEach(b => { if (!dates["g:" + b]) dates["g:" + b] = auj0; });
    lbs.filter(estDateSimple).forEach(k => { if (!dates[k]) dates[k] = estDateSign(k) ? auj0 : jourLoc; });
    lbs.filter(estHeure).forEach(k => { if (!dates[k]) { const n = nomCle(k); dates[k] = /apres|sortie|fin|depart|restitution|retour|rendu/.test(n) ? (v.fin || "") : (v.debut || ""); } });
    const appliquerDates = () => {
      Object.entries(groupes).forEach(([b, g]) => { const d = dates["g:" + b]; if (!d) return; const [a, m, j] = d.split("-"); if (g.j) champs[g.j] = j; if (g.m) champs[g.m] = m; if (g.a) champs[g.a] = a; });
      lbs.filter(estDateSimple).forEach(k => { if (dates[k]) champs[k] = fr(deIso(dates[k]), estDateSign(k) ? { day: "numeric", month: "long", year: "numeric" } : { weekday: "long", day: "numeric", month: "long", year: "numeric" }); });
      lbs.filter(estHeure).forEach(k => { if (dates[k] !== undefined) champs[k] = dates[k]; });
    };
    appliquerDates();
    const dansGroupe = k => PART.test(k) && groupes[(k.match(PART)[1].trim() || "Date")];
    const champHtml = k => {
      if (dansGroupe(k)) { const b = k.match(PART)[1].trim() || "Date", g = groupes[b]; if (g.j !== k && !(g.j === undefined && (g.m === k || (g.m === undefined && g.a === k)))) return "";
        return `<label class="champ"><span>${esc(b)}</span><input type="date" data-fd="g:${esc(b)}" value="${esc(dates["g:" + b] || "")}"></label>`; }
      if (estDateSimple(k)) return `<label class="champ"><span>${esc(k)}</span><input type="date" data-fd="${esc(k)}" value="${esc(dates[k] || "")}"></label>`;
      if (estHeure(k)) return `<label class="champ"><span>${esc(k)}</span><input type="time" data-fd="${esc(k)}" value="${esc(dates[k] || "")}"></label>`;
      return `<label class="champ"><span>${esc(k)}</span><input type="text" data-fc="${esc(k)}" maxlength="200" value="${esc(champs[k] || "")}"></label>`; };
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large");
    const logo = await logoDataUrl(), cachet = await cachetMairie().catch(() => null);
    const urlDe = cv => cv ? cv.toDataURL("image/png") : "";
    const lire = () => { box.querySelectorAll("[data-fd]").forEach(e => { dates[e.dataset.fd] = e.value; }); appliquerDates(); box.querySelectorAll("[data-fc]").forEach(e => { champs[e.dataset.fc] = e.value.trim().slice(0, 200); }); box.querySelectorAll("[data-fk]").forEach(e => { cases[e.dataset.fk] = e.checked; }); };
    const etat = (papier, sig) => ({ champs: papier ? Object.fromEntries(Object.entries(champs).filter(([, x]) => saisi(x))) : champs, cases, logo, sig: sig || {} });
    const sigs = async () => { const s = {}; if (sigU && !sigU.vide()) s.utilisateur = urlDe(q("#df-su")); if (sigC && !sigC.vide()) s.commune = urlDe(q("#df-sc")); return s; };
    const majAp = async () => { const z = q("#df-ap"); if (!z) return; lire(); try { const ps = await pagesDoc(doc, etat(mode === "papier", mode === "papier" ? {} : await sigs())); z.innerHTML = ps.map(c => `<img src="${c.toDataURL("image/jpeg", .75)}" alt="Page">`).join(""); } catch (e) { z.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; } };
    function dessiner(msg, cl) {
      box.innerHTML = `<h2>📄 ${esc(doc.nom)}</h2><p class="sous">${esc(salle(st.salle).nom)} · ${esc(v.date || "")} · ${esc(st.qui || "")}${X.fait ? ` · <b>${aSigU ? "signé" : "rempli"} le ${esc(fr(deIso(X.fait), { day: "numeric", month: "short" }))}</b>` : ""}</p>`
        + `<section class="c-bloc"><div class="c-bloc-t"><span>1</span> Compléter</div>`
        + (lbs.length ? `<div class="ch-champs">${lbs.map(champHtml).join("")}</div>` : `<p class="petit">Aucune zone à remplir.</p>`)
        + (cs.length ? `<div class="rg-t">${cs.map(k => `<label class="coche"><input type="checkbox" data-fk="${esc(k)}"${cases[k] ? " checked" : ""}><span>${esc(k)}</span></label>`).join("")}</div>` : "")
        + `<details class="c-apd" open><summary>👁️ Le document tel qu'il sortira</summary><div id="df-ap" class="e-apercu"><p class="petit">⏳</p></div></details></section>`
        + (aSigU || aSigC ? `<section class="c-bloc c-bloc-sig"><div class="c-bloc-t"><span>2</span> Signer (un exemplaire)</div><div class="c-cartes">`
            + [["ecran", "📱 Sur ce téléphone", "On signe du doigt sur l'écran."], ["papier", "🖨️ Sur papier", "On imprime, on signe à la main, puis on joint la photo ou le scan."]].map(([m, t, d]) => `<button type="button" class="c-carte${mode === m ? " on" : ""}" data-mode="${m}"><b>${t}</b><small>${d}</small></button>`).join("") + `</div>`
            + (mode === "ecran" ? `<div class="e-sig">${aSigC ? `<div><span class="champ"><span>Pour la commune</span></span><canvas class="sig" id="df-sc"></canvas><button type="button" class="lien" data-ef="c">Effacer</button></div>` : ""}${aSigU ? `<div><span class="champ"><span>L'utilisateur</span></span><canvas class="sig" id="df-su"></canvas><button type="button" class="lien" data-ef="u">Effacer</button></div>` : ""}</div>`
              : `<div class="e-mode"><button type="button" class="btn" data-a="imp">🖨️ Imprimer à signer</button><label class="btn prim">📎 Joindre le document signé<input type="file" id="df-scan" accept="image/*,.pdf" hidden></label></div>`) + `</section>` : "")
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${msg || ""}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button>${aSigU || aSigC ? (mode === "ecran" ? `<button type="button" class="btn prim" data-a="ok">✅ Valider ${aSigU ? "les signatures" : ""}</button>` : "") : `<button type="button" class="btn" data-a="imp">🖨️ Imprimer</button><button type="button" class="btn prim" data-a="ok">💾 Ranger dans le dossier</button>`}</div>`;
      if (mode === "ecran") { if (q("#df-su")) sigU = zoneSignature(q("#df-su")); if (q("#df-sc")) sigC = zoneCommune(q("#df-sc")); } else { sigU = sigC = null; }
      box.querySelectorAll("canvas.sig").forEach(cv => ["pointerup", "pointercancel"].forEach(ev => cv.addEventListener(ev, () => setTimeout(majAp, 400))));
      box.querySelectorAll("[data-ef]").forEach(b => b.onclick = () => { (b.dataset.ef === "u" ? sigU : sigC).effacer(); setTimeout(majAp, 50); });
      box.querySelectorAll("[data-fc],[data-fk],[data-fd]").forEach(e => e.addEventListener("change", majAp));
      box.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { lire(); mode = b.dataset.mode; dessiner(); });
      box.querySelectorAll('[data-a="imp"]').forEach(b => b.onclick = async () => { lire(); imprimerPages(await pagesDoc(doc, etat(true, {}))); });
      q('[data-a="x"]').onclick = () => { lire(); f.fermer(); ctx.apres(); };
      const ok = q('[data-a="ok"]'); if (ok) ok.onclick = valider;
      const sc = q("#df-scan"); if (sc) sc.onchange = async () => { const fi = sc.files[0]; sc.value = ""; if (!fi) return; lire(); dire("⏳ Envoi…"); const p = await ctx.envoyerPj(fi); if (!p) return dire("Envoi impossible.", "err"); await ranger(p, "papier"); };
      majAp();
    }
    const dire = (t, cl) => { const m = q(".msg"); m.innerHTML = t; m.className = "msg " + (cl || ""); };
    async function ranger(p, m) {
      if (X.pj && X.pj !== p.id) { const k = st.pj.findIndex(x => x.id === X.pj); if (k >= 0) st.pj.splice(k, 1); }
      D.docs[doc.id] = { nom: doc.nom, fait: iso(new Date()), pj: p.id, mode: m, champs: Object.values(champs).some(saisi) ? champs : undefined, cases: Object.values(cases).some(Boolean) ? cases : undefined, dates: Object.keys(dates).length ? dates : undefined };
      if (ctx.majFiche) ctx.majFiche(champs);   // 24/12 : adresse, téléphone, e-mail saisis → complètent la fiche du contact si elle ne les a pas
      if (ctx.pieceId) { D.pieces = D.pieces || {}; D.pieces[ctx.pieceId] = Object.assign({}, D.pieces[ctx.pieceId], { recu: iso(new Date()), pj: p.id }); }   // la pièce du même nom est cochée
      const res = await ctx.sauver(); if (!res || res.erreur) return dire("Pas enregistré : " + esc((res && res.erreur) || "erreur inconnue"), "err");
      // 23/12 : on voit le document signé tel qu'il est rangé
      box.innerHTML = `<h2>📄 ${esc(doc.nom)}</h2><p class="sous">${esc(salle(st.salle).nom)} · ${esc(st.qui || "")}</p>`
        + `<p class="msg ok">✅ ${m === "papier" ? "Document signé joint" : m === "rempli" ? "Document rempli" : "Document signé"} et rangé dans le dossier${ctx.pieceId ? ", pièce cochée" : ""} : un exemplaire, sauvegardé numériquement.</p>`
        + (signes ? `<div class="e-apercu">${signes.map(c => `<img src="${c.toDataURL("image/jpeg", .8)}" alt="Page signée">`).join("")}</div>` : `<p><button type="button" class="btn" data-a="voirpj">📄 Voir le document joint</button></p>`)
        + `<div class="actions">${signes ? `<button type="button" class="btn" data-a="impf">🖨️ Imprimer</button>` : ""}<button type="button" class="btn prim" data-a="fin">Fermer</button></div>`;
      q('[data-a="fin"]').onclick = () => { f.fermer(); ctx.apres(); };
      const bi = q('[data-a="impf"]'); if (bi) bi.onclick = () => imprimerPages(signes);
      const bv = q('[data-a="voirpj"]'); if (bv) bv.onclick = () => ctx.voirPj(p);
    }
    let signes = null;
    async function valider() {
      lire(); if (aSigU && sigU && sigU.vide()) return dire("Faites signer l'utilisateur.", "err"); if (aSigC && sigC && sigC.vide()) return dire(sigC.tampon ? "Apposez le tampon de la mairie." : "Signez pour la commune.", "err");
      const b = q('[data-a="ok"]'); b.disabled = true; dire("⏳ Préparation du document…");
      try { const ps = await pagesDoc(doc, etat(false, await sigs())); const nom = doc.nom.replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 40) + " " + (st.qui || "").replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 30) + ".pdf";
        const p = await ctx.envoyerPj(new File([await pdfDePages(ps)], nom, { type: "application/pdf" }), (x, et) => jaugeFlot("📄 " + doc.nom, x, et)); jaugeFlot(null);
        if (!p) { b.disabled = false; return dire("Envoi du document impossible.", "err"); }
        signes = ps; await ranger(p, aSigU || aSigC ? "ecran" : "rempli");
      } catch (e) { b.disabled = false; dire(esc(e.message), "err"); }
    }
    dessiner();
  }

  /* ── Règlement intérieur (⚙️ Paramètres → Documents). 22/12 : comme la convention — un texte avec des articles communs
     et des articles propres à une salle, lu depuis les photos du règlement papier, ou un PDF tout fait. À l'enregistrement,
     l'appli fabrique le PDF de chaque salle (et le commun) et le met en ligne sur le site de l'appli (public, comme le règlement
     affiché en mairie ; une copie par version). Il sert sur la page de demande (case « J'ai lu le règlement »), dans l'e-mail
     d'acceptation, sur la page de dépôt, dans la convention ({reglement}) et le bordereau. ── */
  const frJour = d => /^\d{4}-\d{2}-\d{2}$/.test(d || "") ? d.split("-").reverse().join("/") : "";
  const reglementConf = sid => { const g0 = (DATA.reglages || {}).reglement || {}, gs = sid ? (g0.salles || {})[sid] : null, propre = !!(gs && gs.chemin), g = propre ? gs : g0;
    return { chemin: g.chemin || "", nom: g.nom || "", le: g.le || "", par: g.par || "", taille: g.taille || 0, texte: !!g.texte, propre,
      lien: propre ? new URL(gs.chemin, location.href).href : g0.lien || (g0.chemin ? new URL(g0.chemin, location.href).href : ""), source: propre ? "pdf" : g0.source || (g0.chemin ? "pdf" : ""), depotSite: g0.depotSite !== false }; };
  const texteReglement = sid => { const g = reglementConf(sid); return (g.propre ? "règlement intérieur de la salle" : "règlement intérieur des salles de la commune") + (g.chemin ? " (version du " + frJour(g.le) + ")" : ""); };
  const REGL_TITRE = "Règlement intérieur des salles municipales";
  const reglTexte = () => { const t = (DATA.reglages || {}).reglementTexte || {}; return { titre: t.titre || "", articles: Array.isArray(t.articles) ? t.articles : [], titres: t.titres && typeof t.titres === "object" ? t.titres : {} }; };
  const sallesDe = a => Array.isArray(a.salles) ? a.salles : [];
  const reglPour = (arts, sid) => arts.filter(a => !sallesDe(a).length || (sid && sallesDe(a).includes(sid)));
  const reglPropre = (arts, sid) => arts.some(a => sallesDe(a).includes(sid));
  // Pages A4 du règlement : en-tête (logo, commune, titre, salle), articles, cachet de la mairie en fin de document.
  function pagesReglement(d) {
    const W = 1240, H = 1754, M = 100, pages = []; let c, g, y;
    const page = () => { c = document.createElement("canvas"); c.width = W * 2; c.height = H * 2; g = c.getContext("2d"); g.scale(2, 2); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.textBaseline = "top"; pages.push(c); y = pages.length > 1 ? 110 : M - 10; };
    const police = (t, gras) => { g.font = (gras ? "600 " : "") + t + "px Helvetica, Arial, sans-serif"; };
    const lignes = (txt, larg) => { const out = []; String(txt || "").split("\n").forEach(par => { let l = ""; par.split(/\s+/).forEach(m => { const t = l ? l + " " + m : m; if (g.measureText(t).width > larg && l) { out.push(l); l = m; } else l = t; }); out.push(l); }); return out; };
    const bas = H - M - 30, place = h => { if (y + h > bas) page(); };
    const texte = (t, taille, gras, coul, x, larg) => { x = x || M; larg = larg || W - 2 * M; police(taille, gras); const lh = taille * 1.36;
      lignes(t, larg).forEach(l => { place(lh); police(taille, gras); g.fillStyle = coul || "#111"; ecrireLigne(g, l, x, y, taille, ET); y += lh; }); };
    const ET = {};
    page(); let lw = 0;
    if (d.logo) { const k = Math.min(200 / d.logo.width, 130 / d.logo.height); lw = d.logo.width * k; g.drawImage(d.logo, W - M - lw, y, lw, d.logo.height * k); lw += 20; }
    texte(d.commune, 25, false, "#555", M, W - 2 * M - lw); y += 2;
    texte(d.titre, 36, true, "#111", M, W - 2 * M - lw); y += 6;
    if (d.salle) texte("Salle « " + d.salle + " »", 24, false, "#333", M, W - 2 * M - lw);
    if (d.sous) texte(d.sous, 20, false, "#555", M, W - 2 * M - lw);
    y = Math.max(y, M + 120) + 10; g.strokeStyle = "#ccc"; g.lineWidth = 1; g.beginPath(); g.moveTo(M, y); g.lineTo(W - M, y); g.stroke(); y += 20;
    d.articles.forEach((a, i) => { place(80); texte("Article " + (i + 1) + (a.titre ? " — " + a.titre : ""), 23, true); y += 3; texte(a.texte, 21, false, "#222"); y += 14; });
    // Annexe signée avec la convention (22/12) : les mêmes signatures que la convention, en fin de règlement.
    if (d.sign) { place(300); y += 10; if (d.sign.mention) { texte(d.sign.mention, 21, false, "#111"); y += 12; }
      const hb = 150, bloc = (x, titre, sg, commune) => { police(22, true); g.fillStyle = "#111"; g.fillText(titre, x, y); police(19); g.fillStyle = "#555"; g.fillText(commune ? "Signature et cachet de la mairie" : "« Lu et approuvé »", x, y + 28); police(20); g.fillStyle = "#111"; g.fillText(sg.nom || "Nom : ____________________", x, y + 54);
        g.strokeStyle = "#999"; g.lineWidth = 1.5; g.strokeRect(x, y + 84, 440, hb); if (sg.img) g.drawImage(sg.img, x + 4, y + 88, 432, hb - 8);
        if (commune && d.sign.cachet && sg.tamponSeul) { const t = 190, k = t / Math.max(d.sign.cachet.width, d.sign.cachet.height); g.save(); g.globalAlpha = .92; g.translate(x + 440 - t * .55, y + 84 + hb - t * .45); g.rotate(-0.12); g.drawImage(d.sign.cachet, -d.sign.cachet.width * k / 2, -d.sign.cachet.height * k / 2, d.sign.cachet.width * k, d.sign.cachet.height * k); g.restore(); } };
      bloc(M, "Pour la commune", d.sign.gest || {}, true); bloc(W / 2 + 10, "L'utilisateur", d.sign.dem || {}); y += 84 + hb + 10; }
    else if (d.cachet || d.final) { place(260); y += 10; if (d.final) { texte(d.final, 21, false, "#111"); y += 10; }
      police(21, true); g.fillStyle = "#111"; g.fillText("Pour la commune", W - M - 420, y);
      if (d.cachet) { const t = 190, k = t / Math.max(d.cachet.width, d.cachet.height); g.save(); g.globalAlpha = .92; g.translate(W - M - 260, y + 130); g.rotate(-0.12); g.drawImage(d.cachet, -d.cachet.width * k / 2, -d.cachet.height * k / 2, d.cachet.width * k, d.cachet.height * k); g.restore(); } }
    pages.forEach((p, i) => { const k = p.getContext("2d"); k.textBaseline = "top"; k.font = "18px Helvetica, Arial, sans-serif"; k.fillStyle = "#777";
      k.fillText(d.court + (d.salle ? " · " + d.salle : "") + (d.version ? " · version du " + d.version : "") + " · page " + (i + 1) + "/" + pages.length, M, H - 62);
      if (i > 0) { if (d.logo) { const r = Math.min(110 / d.logo.width, 56 / d.logo.height); k.drawImage(d.logo, W - M - d.logo.width * r, 22, d.logo.width * r, d.logo.height * r); } k.font = "18px Helvetica, Arial, sans-serif"; k.fillStyle = "#555"; k.fillText(d.commune + " — " + d.court + " (suite)", M, 40); } });
    return pages;
  }
  async function donneesReglement(t, sid) {
    const sa = DATA.salles.find(x => x.id === sid), arts = reglPour(t.articles, sid).filter(a => a.titre || a.texte);
    const rc = s => String(s || "").replace(/\{commune\}/g, nomCommune()).replace(/\{salle\}/g, sa ? sa.nom : "");
    return { logo: await logoEdl(), cachet: await cachetMairie(), commune: "Commune de " + nomCommune(), court: "Règlement intérieur", titre: rc((sid && t.titres[sid]) || t.titre || REGL_TITRE),
      salle: sa && reglPropre(t.articles, sid) ? sa.nom : "", articles: arts.map(a => ({ titre: rc(a.titre), texte: rc(a.texte) })), version: fr(new Date(), { day: "numeric", month: "long", year: "numeric" }), final: "" };
  }
  const blobB64 = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).replace(/^data:[^,]*,/, "")); r.onerror = () => rej(new Error("Fichier illisible.")); r.readAsDataURL(b); });
  // Met en ligne un PDF de règlement (commun si sid vide) et l'enregistre dans les réglages.
  async function publierReglement(blob, nom, sid, texte) {
    const j = await api("reglement-deposer", { nom, contenu64: await blobB64(blob) });
    const p = j.pj || {}; if (!p.chemin || !p.sha) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
    const k = await api("reglages-dossier", { reglement: Object.assign({ nom: p.nom, taille: p.taille, chemin: p.chemin, sha: p.sha }, sid ? { salle: sid } : {}, texte ? { texte: true } : {}), pieces: piecesListe() });
    if (!k.reglement) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
    DATA.reglages = Object.assign({}, DATA.reglages, { reglement: Object.assign({}, (DATA.reglages || {}).reglement, k.reglement, sid ? {} : { lien: new URL(p.chemin, location.href).href, source: "pdf" }) });
  }
  function reglagesReglement(apres, sid0) {
    const t0 = reglTexte(); let t = { titre: t0.titre, titres: Object.assign({}, t0.titres) }, l = t0.articles.map(a => Object.assign({}, a)), sel = sid0 || "";
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large");
    const nomS = id => (DATA.salles.find(x => x.id === id) || {}).nom || "";
    const lireR = () => { const ti = q("#rg-titre"); if (ti) { if (sel) { if (ti.value.trim()) t.titres[sel] = ti.value.trim(); else delete t.titres[sel]; } else t.titre = ti.value.trim(); }
      box.querySelectorAll("[data-at]").forEach(e => { l[+e.dataset.at].titre = e.value.trim(); }); box.querySelectorAll("[data-ax]").forEach(e => { l[+e.dataset.ax].texte = e.value.trim(); }); };
    const visible = a => sel ? (!sallesDe(a).length || sallesDe(a).includes(sel)) : !sallesDe(a).length;
    const grandir = ta => { ta.style.height = "auto"; ta.style.height = (ta.scrollHeight + 4) + "px"; };
    const bascule = (arr, v) => arr.includes(v) ? arr.filter(x => x !== v) : arr.concat(v);
    // 22/12 : le règlement tel qu'il sera mis en ligne, modifiable directement.
    function editeurRegl(info) {
      lireR(); const vis = l.map((a, i) => [a, i]).filter(([a]) => visible(a)).map(([, i]) => i);
      const appliquer = r => { if (sel) { if (r.titre && r.titre !== (t.titre || REGL_TITRE)) t.titres[sel] = r.titre; else delete t.titres[sel]; } else t.titre = r.titre; l = reporterEdit(l, vis, r.blocs, sel ? { salles: [sel] } : {}); };
      editeurVisuel({ titre: "Règlement · " + (sel ? nomS(sel) : "commun à toutes les salles"), info,
        enTete: { commune: "Commune de " + nomCommune(), titre: (sel && t.titres[sel]) || t.titre || REGL_TITRE, lignes: sel && vis.some(i => sallesDe(l[i]).includes(sel)) ? [["Salle", nomS(sel)]] : [] },
        blocs: vis.map(i => ({ i, titre: l[i].titre, texte: l[i].texte })), motNouveau: sel ? "(pour " + nomS(sel) + ")" : "(commun)", libelleOk: "💾 Enregistrer et mettre en ligne",
        completer: r => { appliquer(r); dessiner(); const b = q('[data-a="lire"]'); if (b) b.click(); },
        rendu: async r => pagesReglement(await donneesReglement({ titre: sel ? t.titre : r.titre, titres: Object.assign({}, t.titres, sel ? { [sel]: r.titre } : {}),
          articles: r.blocs.map(b => Object.assign({ titre: b.titre, texte: b.texte }, b.i >= 0 && l[b.i].salles ? { salles: l[b.i].salles } : sel ? { salles: [sel] } : {})) }, sel)),
        enregistrer: r => { appliquer(r); dessiner(); const b = q('[data-a="ok"]'); if (b) b.click(); } });
    }
    async function apercu(info) { lireR(); const dn = await donneesReglement({ titre: t.titre, titres: t.titres, articles: l }, sel);
      const nPoints = (dn.articles.map(a => a.texte).join("\n").match(RE_POINTS) || []).length, montre = Object.assign({}, dn, { articles: dn.articles.map(a => ({ titre: a.titre, texte: surligner(a.texte) })) });
      const pages = pagesReglement(montre);
      const g = fenetre(`<h2>${info ? "✅ Règlement lu" : "👁️"} · ${esc(sel ? nomS(sel) : "Règlement commun")}</h2><p class="sous">${info ? esc(info.msg) + " Voici le document final, tel qu'il sera mis en ligne." : "Aperçu (enregistrez pour le mettre en ligne)."}</p>`
        + (info || nPoints ? encadreChamps([], nPoints, info && info.remarques).replace("Aucun champ à renseigner avant la signature.", nPoints ? "" : "Rien à renseigner : le règlement est complet.") : "")
        + `<div class="e-apercu">${pages.map(c => `<img src="${c.toDataURL("image/jpeg", .75)}" alt="Page">`).join("")}</div>`
        + `<div class="actions">${info ? `<button type="button" class="btn" data-x="1">✏️ Retoucher le texte</button><button type="button" class="btn prim" data-ok="1">💾 Enregistrer et mettre en ligne</button>` : `<button type="button" class="btn" data-i="1">🖨️ Imprimer</button><button type="button" class="btn prim" data-x="1">Fermer</button>`}</div>`);
      g.querySelector(".fen").classList.add("large"); g.querySelector("[data-x]").onclick = g.fermer;
      const gi = g.querySelector("[data-i]"); if (gi) gi.onclick = () => imprimerPages(pagesReglement(dn));
      const go = g.querySelector("[data-ok]"); if (go) go.onclick = () => { g.fermer(); const b = q('[data-a="ok"]'); if (b) b.click(); }; }
    function dessiner(msg, cl) {
      const g = reglementConf(sel), nv = l.filter(visible).length, propres = sel ? l.filter(a => sallesDe(a).includes(sel)).length : 0;
      const etat = g.chemin ? `<div class="regl-act"><b>📄 ${g.propre ? "Règlement de cette salle" : sel ? "Cette salle utilise le règlement commun" : "Règlement commun"}</b><small>${g.texte ? "fabriqué depuis le texte" : esc(g.nom || "PDF déposé")} · version du ${esc(frJour(g.le))}${g.par ? " · " + esc(g.par) : ""}</small>`
          + `<div class="dos-btns"><button type="button" class="btn" data-a="voirpdf">👁 Voir le règlement en ligne</button> <button type="button" class="btn" data-a="copier">📋 Copier le lien</button></div></div>`
        : g.source === "lien" ? `<p class="petit">Lien réglé dans la console : <a href="${esc(g.lien)}" target="_blank" rel="noopener">${esc(g.lien)}</a>. Un texte ou un PDF enregistré ici passe avant.</p>`
        : `<p class="petit">Aucun règlement en ligne${sel ? " pour cette salle" : ""} : la page de demande n'affiche pas de case à cocher.</p>`;
      box.innerHTML = `<h2>📜 Règlement intérieur</h2><p class="sous">Comme la convention : des articles communs à toutes les salles, et des articles propres à une salle. Enregistrer fabrique le PDF de chaque salle et le met en ligne (page de demande, e-mail d'acceptation, page de dépôt, convention).</p>`
        + `<div class="explic"><b>Règlement de</b><div class="rg-t"><button type="button" class="chip-t${!sel ? " on" : ""}" data-vs="">Toutes les salles (commun)</button>${DATA.salles.map(x => `<button type="button" class="chip-t${sel === x.id ? " on" : ""}" data-vs="${esc(x.id)}">🏠 ${esc(x.nom)}${reglPropre(l, x.id) || reglementConf(x.id).propre ? " ✓" : ""}</button>`).join("")}</div>`
          + `${etat}<div class="e-mode"><button type="button" class="btn" data-a="lire">📷 Depuis un règlement papier</button>${sel && (propres || reglementConf(sel).propre) ? `<button type="button" class="btn dang" data-a="retsalle">🗑️ Retirer le règlement propre à cette salle</button>` : ""}<button type="button" class="btn" data-a="apercu"${nv ? "" : " disabled"}>✍️ Voir et modifier le document</button><span class="petit" style="align-self:center">${sel ? nv + " articles pour cette salle" + (propres ? ", dont " + propres + " propres" : " (tous communs)") : nv + " articles communs"}</span></div></div>`
        + `<label class="champ"><span>Titre${sel ? " pour cette salle" : ""}</span><input type="text" id="rg-titre" maxlength="150" value="${esc(sel ? t.titres[sel] || "" : t.titre)}" placeholder="${esc(sel ? (t.titre || REGL_TITRE) : REGL_TITRE)}"></label>`
        + l.map((a, i) => `<div class="cv-a"${visible(a) ? "" : " hidden"}><div class="rg-l"><b>Article</b><input type="text" data-at="${i}" value="${esc(a.titre)}" maxlength="120" placeholder="Titre de l'article">`
            + `<button type="button" class="pj-x" data-am="${i}|-1" aria-label="Monter"${i ? "" : " disabled"}>↑</button><button type="button" class="pj-x" data-am="${i}|1" aria-label="Descendre"${i < l.length - 1 ? "" : " disabled"}>↓</button><button type="button" class="pj-x" data-ad="${i}" aria-label="Supprimer l'article">✕</button></div>`
            + `<textarea data-ax="${i}" maxlength="4000" rows="2">${esc(a.texte)}</textarea>`
            + `<details class="cv-pour"><summary class="petit">Pour : ${sallesDe(a).length ? esc(sallesDe(a).map(nomS).filter(Boolean).join(", ")) : "toutes les salles"}</summary><div class="rg-t">${DATA.salles.map(x => `<button type="button" class="chip-t${sallesDe(a).includes(x.id) ? " on" : ""}" data-asal="${i}|${esc(x.id)}">🏠 ${esc(x.nom)}</button>`).join("")}</div><small class="petit">Rien de coché = l'article vaut pour toutes les salles.</small></details></div>`).join("")
        + `<button type="button" class="btn" data-a="plus">+ Ajouter un article${sel ? " pour " + esc(nomS(sel)) : " commun"}</button>`
        + `<details class="cv-bd"><summary><b>📄 Ou déposer un PDF tout fait</b> <span class="petit">(${sel ? "pour " + esc(nomS(sel)) : "règlement commun"})</span></summary><label class="champ"><span>PDF, 8 Mo au plus</span><input type="file" id="r-fic" accept="application/pdf,.pdf"></label>`
          + `<button type="button" class="btn" data-a="pdf" disabled>Mettre ce PDF en ligne</button>${g.chemin && (g.propre || !sel) ? ` <button type="button" class="btn dang" data-a="retirer">${sel ? "Ne plus utiliser de règlement propre à cette salle" : "Ne plus utiliser le règlement commun"}</button>` : ""}</details>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="ok">Enregistrer et mettre en ligne</button></div>`;
      box.querySelectorAll("textarea").forEach(ta => { ta.addEventListener("input", () => grandir(ta)); setTimeout(() => grandir(ta), 0); });
      box.querySelectorAll("[data-vs]").forEach(b => b.onclick = () => { lireR(); sel = b.dataset.vs; dessiner(); });
      box.querySelectorAll("[data-ad]").forEach(b => b.onclick = () => { lireR(); l.splice(+b.dataset.ad, 1); dessiner(); });
      box.querySelectorAll("[data-am]").forEach(b => b.onclick = () => { lireR(); const [i, s] = b.dataset.am.split("|").map(Number); let j = i + s; while (j >= 0 && j < l.length && !visible(l[j])) j += s; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; dessiner(); });
      box.querySelectorAll("[data-asal]").forEach(b => b.onclick = () => { lireR(); const [i, c] = b.dataset.asal.split("|"); l[+i].salles = bascule(sallesDe(l[+i]), c); if (!l[+i].salles.length) delete l[+i].salles; dessiner(); const d = box.querySelectorAll(".cv-pour")[+i]; if (d) d.open = true; });
      q('[data-a="plus"]').onclick = () => { lireR(); l.push(Object.assign({ titre: "", texte: "" }, sel ? { salles: [sel] } : {})); dessiner(); const e = box.querySelector(`[data-at="${l.length - 1}"]`); if (e) e.focus(); };
      q('[data-a="apercu"]').onclick = () => editeurRegl();
      const brs = q('[data-a="retsalle"]'); if (brs) brs.onclick = () => { if (brs.dataset.conf !== "1") { brs.dataset.conf = "1"; brs.textContent = "Confirmer : retirer le règlement propre à cette salle"; return; }
        lireR(); const avant = l.length; l = l.map(a => sallesDe(a).includes(sel) ? Object.assign({}, a, { salles: sallesDe(a).filter(x => x !== sel), _ret: true }) : a).filter(a => !(a._ret && !a.salles.length)).map(a => { const b = Object.assign({}, a); delete b._ret; return b; }); delete t.titres[sel];
        const n = avant - l.length; dessiner("✅ " + n + " article" + (n > 1 ? "s" : "") + " retiré" + (n > 1 ? "s" : "") + " : enregistrez pour confirmer (la salle reprend le règlement commun), puis refaites-le avec « 📷 Depuis un règlement papier ».", "ok"); };
      q('[data-a="x"]').onclick = () => { f.fermer(); if (apres) apres(); };
      const lv = lienVoir(g.lien, g.propre ? "Règlement intérieur — " + nomS(sel) : "Règlement intérieur des salles");
      const bc = q('[data-a="copier"]'); if (bc) bc.onclick = () => { try { navigator.clipboard.writeText(lv); toast("Lien du règlement copié : il s'ouvre dans le navigateur, sans téléchargement."); } catch (e) { toast(lv); } };
      const bv = q('[data-a="voirpdf"]'); if (bv) bv.onclick = () => afficherPj({ nom: g.propre ? "Règlement intérieur — " + nomS(sel) + ".pdf" : "Règlement intérieur des salles.pdf", type: "application/pdf" }, g.lien + "?t=" + Date.now(), "application/pdf", false, lv);
      q('[data-a="lire"]').onclick = () => { lireR(); lireDocument("reglement", p => {
        const sa = salleParNom(p.salle) || DATA.salles.find(x => x.id === sel), arts = (Array.isArray(p.articles) ? p.articles : []).filter(a => a && (a.titre || a.texte));
        arts.forEach(a => l.push(Object.assign({ titre: String(a.titre || "").replace(/\s*:\s*$/, "").slice(0, 120), texte: String(a.texte || "").slice(0, 4000) }, sa ? { salles: [sa.id] } : {})));
        if (p.titre) { if (sa) t.titres[sa.id] = String(p.titre).slice(0, 150); else t.titre = String(p.titre).slice(0, 150); }
        sel = sa ? sa.id : "";
        const msgL = arts.length + " articles lus" + (sa ? " pour « " + sa.nom + " »" : " (communs à toutes les salles)") + ", ajoutés en bas.";
        dessiner("✅ " + msgL + " Relisez-les, vérifiez « Pour : … », retirez les doublons, puis « Enregistrer et mettre en ligne »." + (p.remarques ? " Remarques de la lecture : " + p.remarques : ""), "ok");
        editeurRegl({ msg: msgL, remarques: p.remarques || "" });
      }); };
      const fic = q("#r-fic"), bp = q('[data-a="pdf"]'); fic.onchange = () => { bp.disabled = !fic.files.length; };
      bp.onclick = async () => { const fl = fic.files[0]; if (!fl) return;
        if (!/\.pdf$/i.test(fl.name) && fl.type !== "application/pdf") return dessiner("Choisissez un fichier PDF.", "err");
        if (fl.size > 8 * 1024 * 1024) return dessiner("Fichier trop lourd : 8 Mo au plus.", "err");
        bp.disabled = true; bp.textContent = "Envoi…";
        try { await publierReglement(fl, /\.pdf$/i.test(fl.name) ? fl.name : fl.name + ".pdf", sel, false); dessiner("✅ PDF en ligne dans une minute environ" + (sel ? " pour « " + nomS(sel) + " »." : "."), "ok"); }
        catch (e) { dessiner(e.message, "err"); } };
      const br = q('[data-a="retirer"]'); if (br) br.onclick = async () => {
        if (br.dataset.conf !== "1") { br.dataset.conf = "1"; br.textContent = "Confirmer"; return; }
        br.disabled = true;
        try { const j = await api("reglages-dossier", { reglement: Object.assign({ retirer: true }, sel ? { salle: sel } : {}), pieces: piecesListe() }); if (!j.reglement) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
          DATA.reglages = Object.assign({}, DATA.reglages, { reglement: Object.assign({ depotSite: g.depotSite }, j.reglement) }); await charger(true).catch(() => {}); dessiner(sel ? "Cette salle reprend le règlement commun." : "Le règlement commun n'est plus utilisé.", "ok"); }
        catch (e) { br.disabled = false; dessiner(e.message, "err"); } };
      q('[data-a="ok"]').onclick = async () => {
        lireR(); l = l.filter(a => a.titre || a.texte); const bo = q('[data-a="ok"]'); bo.disabled = true;
        const T = { titre: t.titre, titres: t.titres, articles: l }, avant = reglTexte();
        // PDF à refaire : le commun et chaque salle dont le texte a changé (ou qui n'a pas encore son PDF fabriqué depuis le texte).
        const sig = (tt, sid) => JSON.stringify([sid ? tt.titres[sid] || "" : "", tt.titre, reglPour(tt.articles, sid)]);
        const cibles = [""].concat(DATA.salles.filter(x => reglPropre(l, x.id)).map(x => x.id)).filter(sid => reglPour(l, sid).length && (sig(T, sid) !== sig(avant, sid) || !(sid ? reglementConf(sid).propre && reglementConf(sid).texte : reglementConf().chemin && reglementConf().texte)));
        const aRetirer = DATA.salles.filter(x => !reglPropre(l, x.id) && reglementConf(x.id).propre && reglementConf(x.id).texte).map(x => x.id);
        try {
          dessiner("⏳ Enregistrement du texte…");
          const j = await api("reglages-dossier", { reglementTexte: T, pieces: piecesListe() });
          if (!j.reglementTexte) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
          DATA.reglages = Object.assign({}, DATA.reglages, { reglementTexte: j.reglementTexte });
          for (const [k, sid] of cibles.entries()) {
            dessiner("⏳ Mise en ligne du règlement " + (sid ? "de « " + nomS(sid) + " »" : "commun") + " (" + (k + 1) + "/" + cibles.length + ")…");
            const blob = new Blob([await pdfDePages(pagesReglement(await donneesReglement(j.reglementTexte, sid)))], { type: "application/pdf" });
            await publierReglement(blob, "Reglement interieur" + (sid ? " " + nomS(sid) : "") + ".pdf", sid, true);
          }
          for (const sid of aRetirer) { const r = await api("reglages-dossier", { reglement: { retirer: true, salle: sid }, pieces: piecesListe() }); DATA.reglages = Object.assign({}, DATA.reglages, { reglement: Object.assign({}, DATA.reglages.reglement, r.reglement) }); }
          dessiner("✅ Règlement enregistré" + (cibles.length ? " : " + cibles.length + " PDF mis en ligne (" + cibles.map(s => s ? nomS(s) : "commun").join(", ") + "), visibles dans une minute environ." : " (aucun PDF à refaire)."), "ok");
        } catch (e) { dessiner(e.message, "err"); }
      };
    }
    dessiner();
  }

  /* ── Convention de mise à disposition : modèle de la commune (⚙️ Paramètres), pré-remplie avec la réservation,
     signée sur l'écran ou sur papier (imprimée ou envoyée à signer), rangée dans le dossier comme l'état des lieux. ── */
  const CONV_DEFAUT = {
    titre: "Convention de mise à disposition d'une salle municipale",
    parties: "Entre la commune de {commune}, représentée par son maire ou son représentant, ci-après « la commune »,\net {demandeur}, représenté(e) par {contact}, domicilié(e) {adresse}, téléphone {telephone}, e-mail {email}, ci-après « l'utilisateur »,\nil est convenu ce qui suit.",
    articles: [
      { titre: "Objet", texte: "La commune met à la disposition de l'utilisateur la salle « {salle} » ({lieu}) le {date}, de {debut} à {fin}, pour l'usage suivant : {objet}." },
      { titre: "Capacité et usage", texte: "L'utilisateur s'engage à ne pas dépasser la capacité de la salle ({capacite}) et à l'utiliser uniquement pour l'usage prévu. La sous-location ou le prêt à un tiers sont interdits." },
      { titre: "Conditions financières", texte: "Le montant de la mise à disposition est de : {tarif}.\nOptions retenues : {options}.\nUne caution de {caution} est remise à la commune. Elle est rendue après l'état des lieux de sortie, déduction faite des éventuels dégâts, frais de nettoyage ou pertes de clés." },
      { titre: "Clés et état des lieux", texte: "Les clés sont remises après un état des lieux d'entrée établi contradictoirement. Un état des lieux de sortie est établi au retour des clés. L'utilisateur signale sans délai tout dommage constaté." },
      { titre: "Assurance", texte: "L'utilisateur fournit une attestation d'assurance responsabilité civile couvrant les risques liés à l'utilisation de la salle pendant toute la durée de la mise à disposition." },
      { titre: "Règlement intérieur", texte: "L'utilisateur déclare avoir pris connaissance de {reglement} et s'engage à le respecter, ainsi que les personnes qu'il accueille." },
      { titre: "Sécurité", texte: "L'utilisateur prend connaissance des consignes de sécurité et des issues de secours, qu'il laisse dégagées. Il est interdit de fumer et de vapoter dans la salle, d'utiliser des appareils à flamme ou de modifier les installations électriques." },
      { titre: "Tranquillité du voisinage", texte: "L'utilisateur veille à la tranquillité du voisinage, en particulier en soirée : musique modérée, portes et fenêtres fermées, départ dans le calme. Il respecte les arrêtés municipaux en vigueur." },
      { titre: "Rangement et propreté", texte: "La salle, le mobilier et le matériel sont rendus rangés et propres. Les déchets sont triés et déposés aux endroits prévus." },
      { titre: "Responsabilité", texte: "L'utilisateur est responsable des dommages causés aux locaux, au mobilier et au matériel pendant la mise à disposition. La commune n'est pas responsable des vols ou pertes d'objets appartenant à l'utilisateur ou à ses invités." },
      { titre: "Annulation", texte: "L'utilisateur prévient la commune au plus tôt en cas d'annulation. La commune peut retirer la mise à disposition en cas de force majeure, de nécessité de service ou de non-respect de la présente convention." },
      { titre: "Litiges", texte: "En cas de désaccord, les parties recherchent d'abord une solution amiable. À défaut, le litige est porté devant la juridiction compétente." },
    ],
    final: "Fait en deux exemplaires à {commune}, le {aujourdhui}.",
  };
  const CONV_MOTS = ["commune", "salle", "lieu", "capacite", "date", "debut", "fin", "horaires", "objet", "demandeur", "contact", "adresse", "telephone", "email", "tarif", "acompte", "solde", "options", "caution", "reglement", "cas", "aujourdhui"];
  /* Types de convention (21/12, conventions papier) : choisis d'office selon le demandeur (type de contact, gratuit ou payant, adresse dans la commune),
     et cochables à la main dans la convention. Un article du modèle peut être réservé à certains types ou à certaines salles. */
  const CAS_CONV = [["asso-gratuit", "Association de la commune, gratuit", "à titre gratuit par une association de la commune"], ["asso-payant", "Association de la commune, payant", "à titre payant par une association de la commune"],
    ["asso-ext", "Association extérieure", "par une association extérieure à la commune"], ["part-hab", "Particulier habitant la commune", "par un particulier de la commune"],
    ["part-ext", "Particulier extérieur", "par un particulier extérieur à la commune"], ["autre", "Autre (entreprise, école…)", ""]];
  function casAuto(fi, facture) {
    const t = fi ? fi.type : "autre", ad = nomCle((fi && fi.adresse) || ""), nc = nomCle(nomCommune()), cp = String((CONF.commune || {}).cp || ""), hab = !ad || (nc && ad.includes(nc)) || (cp && ad.includes(cp));
    if (t === "association") return !hab ? "asso-ext" : facture > 0 ? "asso-payant" : "asso-gratuit";
    if (t === "particulier") return hab ? "part-hab" : "part-ext";
    return "autre";
  }
  // Titre propre à une salle (21/12) : un article intitulé « Titre du document », réservé à cette salle, remplace le titre commun (il n'est pas imprimé comme article).
  const TITRE_ART = /^titre du document$/i, estTitre = a => TITRE_ART.test(String((a && a.titre) || "").trim());
  const pourCas = (a, cas, salleId) => (!Array.isArray(a.cas) || !a.cas.length || a.cas.includes(cas)) && (!Array.isArray(a.salles) || !a.salles.length || a.salles.includes(salleId));
  // Modèle de départ : celui de la console s'il existe, sinon celui de l'appli.
  const convModele = () => { const m = MODELES().convention; return m && saisi(m.titre) && Array.isArray(m.articles) && m.articles.length ? Object.assign({}, CONV_DEFAUT, m) : CONV_DEFAUT; };
  function convConf() {
    const o = (DATA.reglages || {}).convention || {};
    const M = convModele();
    return { titre: saisi(o.titre) ? o.titre : M.titre, parties: saisi(o.parties) ? o.parties : M.parties,
      articles: Array.isArray(o.articles) && o.articles.length ? o.articles : M.articles, final: saisi(o.final) ? o.final : M.final, bordereau: o.bordereau || M.bordereau || {} };
  }
  // Mots entre accolades remplacés par la réservation ; ce qui manque reste en pointillés (à compléter à la main sur papier).
  /* Champs à compléter (22/12) : {champ:Libellé} dans le modèle devient une case à remplir avant la signature (date et heure d'un rendez-vous…) ;
     vide, il reste en pointillés pour être complété à la main sur papier. « date » ou « heure » dans le libellé donnent un sélecteur de date ou d'heure. */
  const CHAMP_RE = /\{champ:([^{}]{1,60})\}/g;
  /* Aperçu d'un modèle (22/12) : les champs à renseigner et les pointillés du document sont surlignés en jaune.
     Repères invisibles autour du passage à surligner (sans largeur : la coupure des lignes ne change pas). */
  const CH_O = "\u2061", CH_F = "\u2062", RE_POINTS = /(?:…|\.{3,}|_{4,})+/g;
  const surligner = t => String(t || "").replace(RE_POINTS, m => CH_O + m + CH_F);
  function ecrireLigne(g, l, x, y, taille, et) {
    if (!/[\u2061\u2062]/.test(l) && !et.dedans) { g.fillText(l, x, y); return; }
    const coul = g.fillStyle; let cx = x;
    l.split(/([\u2061\u2062])/).forEach(seg => {
      if (seg === CH_O) { et.dedans = true; return; } if (seg === CH_F) { et.dedans = false; return; } if (!seg) return;
      const w = g.measureText(seg).width;
      if (et.dedans) { g.fillStyle = "#ffe27a"; g.fillRect(cx - 3, y - 3, w + 6, taille * 1.24); g.strokeStyle = "#c99700"; g.lineWidth = 1.5; g.strokeRect(cx - 3, y - 3, w + 6, taille * 1.24); g.fillStyle = "#5a3d00"; }
      else g.fillStyle = coul;
      g.fillText(seg, cx, y); cx += w; });
    g.fillStyle = coul;
  }
  /* Encadré sous l'aperçu : champs à renseigner avant la signature, pointillés à compléter à la main, remarques de la lecture. */
  function encadreChamps(champs, nPoints, remarques) {
    return `<div class="explic ch-rec"><b>🟨 À renseigner (surligné en jaune dans le document)</b>`
      + (champs.length ? `<p class="petit">Champs remplis avant la signature, dans la fenêtre de la convention :</p><ul class="petit">${champs.map(c => `<li>${esc(c)}</li>`).join("")}</ul>` : `<p class="petit">Aucun champ à renseigner avant la signature.</p>`)
      + (nPoints ? `<p class="petit">${nPoints} pointillé${nPoints > 1 ? "s" : ""} laissé${nPoints > 1 ? "s" : ""} tel${nPoints > 1 ? "s" : ""} quel${nPoints > 1 ? "s" : ""} : à compléter à la main sur papier, ou à remplacer par un champ <b>{champ:Libellé}</b> dans le texte.</p>` : "")
      + (remarques ? `<p class="petit">🔎 <b>Remarques de la lecture :</b> ${esc(remarques)}</p>` : "") + `</div>`;
  }
  const champsDe = textes => [...new Set(textes.join("\n").match(CHAMP_RE) || [])].map(m => m.slice(7, -1).trim()).filter(Boolean);
  const valeurChamp = (lb, x) => { if (!saisi(x)) return ""; if (/^\d{4}-\d{2}-\d{2}$/.test(x)) return fr(deIso(x), { weekday: "long", day: "numeric", month: "long", year: "numeric" }); if (/^\d{2}:\d{2}$/.test(x)) return x.replace(":", " h "); return String(x); };
  const remplirConv = (t, v) => (v.montrer ? surligner(t) : String(t || "")).replace(CHAMP_RE, (m, lb) => valeurChamp(lb, ((v.champs || {})[lb.trim()]) || "") || (v.montrer ? CH_O + lb.trim() + CH_F : "…………………"))
    .replace(/\{([a-z_]+)\}/g, (m, k) => CONV_MOTS.includes(k) ? (saisi(v[k]) ? String(v[k]) : "…………………") : m);
  const titreDoc = sn => sn === "conv" ? convConf().titre.replace(/\s*«?\s*\{[a-z_]+\}\s*»?/g, " ").replace(/\s+/g, " ").trim() : SENS_EDL[sn];
  /* Bordereau d'envoi (21/12, document papier) : documents joints, pièces à retourner avec leurs dates, contact du responsable des salles ;
     puis l'attestation sur l'honneur (règlement lu), pré-remplie, à signer. Signé par une fonction, jamais par un nom de personne. */
  function pagesBordereau(d) {
    const W = 1240, H = 1754, M = 100, pages = []; let g, y;
    const R = RES_DOC(2), page = () => { const c = document.createElement("canvas"); c.width = Math.round(W * R); c.height = Math.round(H * R); g = c.getContext("2d"); g.scale(R, R); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.textBaseline = "top"; pages.push(c); y = M; };
    const police = (t, gras) => { g.font = (gras ? "600 " : "") + t + "px Helvetica, Arial, sans-serif"; };
    const lignes = (txt, larg) => { const out = []; String(txt || "").split("\n").forEach(par => { let l = ""; par.split(/\s+/).forEach(m => { const t = l ? l + " " + m : m; if (g.measureText(t).width > larg && l) { out.push(l); l = m; } else l = t; }); out.push(l); }); return out; };
    const texte = (t, taille, gras, coul, x, larg) => { x = x || M; larg = larg || W - 2 * M; police(taille, gras); g.fillStyle = coul || "#111"; lignes(t, larg).forEach(l => { g.fillText(l, x, y); y += taille * 1.38; }); };
    const entete = titre => { let lw = 0; if (d.logo) { const k = Math.min(220 / d.logo.width, 150 / d.logo.height); lw = d.logo.width * k; g.drawImage(d.logo, W - M - lw, M, lw, d.logo.height * k); lw += 20; }
      texte(d.commune, 24, false, "#555", M, W - 2 * M - lw); [d.bd.service, d.bd.adresse, [d.bd.telephone, d.bd.email].filter(Boolean).join(" · ")].filter(Boolean).forEach(t => texte(t, 20, false, "#333", M, W - 2 * M - lw));
      y = Math.max(y + 24, M + 170); texte(titre, 40, true); y += 18; };
    page(); entete("Bordereau d'envoi");
    [["Destinataire", d.demandeur], ["Adresse", d.adresse], ["Salle", d.salle], ["Date", d.date]].filter(x => x[1]).forEach(([k, v]) => { police(23, true); g.fillStyle = "#111"; g.fillText(k, M, y); const y0 = y; texte(v, 23, false, "#111", M + 200, W - 2 * M - 200); y = Math.max(y, y0 + 32); });
    y += 20; const col = [M, M + 640, M + 790];
    g.fillStyle = "#eee"; g.fillRect(M, y, W - 2 * M, 40); police(21, true); g.fillStyle = "#111"; g.fillText("Pièces jointes", col[0] + 10, y + 10); g.fillText("Nombre", col[1], y + 10); g.fillText("Observations", col[2], y + 10); y += 50;
    d.joints.forEach(([nom, nb, obs]) => { const y0 = y; texte(nom, 21, true, "#111", col[0] + 10, 600); const y1 = y; y = y0; texte(String(nb), 21, false, "#111", col[1] + 20, 120); y = y0; texte(obs, 19, false, "#333", col[2], W - M - col[2]); y = Math.max(y, y1) + 10; g.strokeStyle = "#ccc"; g.beginPath(); g.moveTo(M, y - 4); g.lineTo(W - M, y - 4); g.stroke(); });
    if (d.pieces.length) { y += 16; texte("À nous retourner", 24, true); y += 4; d.pieces.forEach(t => texte("☐ " + t, 21, false, "#111", M + 10, W - 2 * M - 10)); }
    if (d.bd.note) { y += 16; texte("Nota : " + d.bd.note, 21, true, "#13325b"); }
    y += 40; police(22); g.fillStyle = "#111"; g.fillText(d.faitLe, W / 2 + 10, y); y += 40; police(22, true); g.fillText(d.bd.signataire, W / 2 + 10, y);
    // Attestation sur l'honneur
    page(); entete("Attestation sur l'honneur");
    texte("Je soussigné(e) " + (d.contact || "……………………………………………………") + (d.demandeur && d.demandeur !== d.contact ? ", pour " + d.demandeur : "") + ",", 23); y += 6;
    texte("demeurant " + (d.adresse || "……………………………………………………………………………………"), 23); y += 6;
    texte("certifie avoir pris connaissance du " + d.reglement + " et m'engage à le respecter et à le faire respecter par les participants et partenaires de la manifestation du " + d.date + " (salle « " + d.salle + " »).", 23);
    y += 50; texte("Fait à ………………………………, le ____ / ____ / ________", 22); y += 30; texte("Signature, précédée de la mention « Lu et approuvé » :", 22);
    g.strokeStyle = "#999"; g.lineWidth = 1.5; g.strokeRect(M, y + 10, 520, 180);
    pages.forEach((p, i) => { const k = p.getContext("2d"); k.textBaseline = "top"; k.font = "18px Helvetica, Arial, sans-serif"; k.fillStyle = "#777"; k.fillText((i ? "Attestation" : "Bordereau d'envoi") + " · " + d.salle + " · " + d.date + " · page " + (i + 1) + "/" + pages.length, M, H - 62); });
    return pages;
  }
  async function donneesBordereau(r, fi, pieces) {
    const c = convConf(), b0 = c.bordereau || {}, rc = t => String(t || "").replace(/\{commune\}/g, nomCommune());
    const bd = { service: rc(b0.service) || "Responsable des salles — mairie de " + nomCommune(), adresse: rc(b0.adresse), telephone: rc(b0.telephone), email: rc(b0.email), ordre: rc(b0.ordre), signataire: rc(b0.signataire) || "Le responsable des salles", note: rc(b0.note) };
    const regl = reglementConf(r.salle), joints = [[titreDoc("conv"), 2, "Signer et nous retourner un exemplaire dans les 8 jours" + (bd.ordre ? ", avec le chèque d'acompte à l'ordre de « " + bd.ordre + " »" : "") + "."]];
    if (regl.chemin || regl.lien) joints.push([regl.propre ? "Règlement intérieur de la salle" : "Règlement intérieur des salles", 1, "À lire et à conserver."]);
    joints.push(["Attestation sur l'honneur", 1, "À signer et à nous retourner."]);
    return { logo: await logoEdl(), commune: "Commune de " + nomCommune(), bd, joints, demandeur: r.qui || "", contact: (fi && fi.contact) || "", adresse: (fi && fi.adresse) || "", salle: salle(r.salle).nom,
      date: r.date ? fr(deIso(r.date), { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "", reglement: texteReglement(r.salle), faitLe: "Le " + fr(new Date(), { day: "numeric", month: "long", year: "numeric" }),
      pieces: pieces.filter(p => !p.ok && !/convention/i.test(p.id + " " + p.nom)).map(p => p.nom + (p.du ? " — avant le " + fr(deIso(p.du), { day: "numeric", month: "long" }) : "")) };
  }
  // Pages A4 de la convention (même rendu que l'état des lieux : logo, paraphes sur chaque page sauf la dernière, signatures à la fin).
  /* Pages A4 de la convention. Une seule page si le texte peut y tenir en réduisant un peu les caractères (21/12 : comme le papier),
     sinon plusieurs pages au format normal. Cachet de la mairie (⚙️ Paramètres → Tampon) en bas, sur le bloc de la commune. */
  /* 22/12 : deux exemplaires. Sur papier : deux originaux (un pour la commune, un pour l'utilisateur), imprimés d'un coup.
     Signé sur l'écran ou à distance : un seul document signé, dont chaque partie reçoit le même PDF — la mention s'adapte. */
  const RE_EX = /Fait en (?:deux|2) exemplaires(?: originaux)?\s*((?:à|a) [^,.;]+)?\s*(,\s*le [^.;]+)?\s*\./i;
  const RE_EX2 = /en (?:deux|2) exemplaires(?: originaux)?/i;
  function mentionEx(t, mode) {
    t = String(t || "");
    if (!RE_EX.test(t) && RE_EX2.test(t)) return t.replace(RE_EX2, mode === "papier" ? "en un exemplaire original (conservé par la commune, une copie remise à l'utilisateur)"
      : mode === "ecran" ? "en un exemplaire signé électroniquement (conservé par la commune, une copie PDF remise à l'utilisateur)" : "en un exemplaire signé par la commune puis par l'utilisateur, qui en garde une copie");
    return t.replace(RE_EX, (m0, a, le) => { a = a ? " " + a.trim() : ""; le = le ? le.trim().replace(/^,\s*/, ", ") : "";
      return mode === "papier" ? "Fait en un exemplaire original" + a + le + ", conservé par la commune ; une copie est remise à l'utilisateur."
        : mode === "ecran" ? "Signé électroniquement" + a + le + ", en un exemplaire conservé par la commune ; une copie PDF est remise à l'utilisateur."
        : "Fait" + (a || "") + le + " ; signé par la commune puis par l'utilisateur, en un exemplaire conservé par la commune ; l'utilisateur en garde une copie."; });
  }
  const mentionEdl = (t, papier) => RE_EX.test(t || "") || RE_EX2.test(t || "") ? mentionEx(t, papier ? "papier" : "ecran")
    : (saisi(t) ? String(t).trim() + " " : "") + (papier ? "Établi en un exemplaire original, conservé par la commune ; une copie est remise à l'utilisateur." : "Signé électroniquement, en un exemplaire conservé par la commune ; une copie PDF est remise à l'utilisateur.");
  // Impression en deux exemplaires : mêmes pages, avec « Exemplaire de la commune » / « Exemplaire de l'utilisateur » en bas de chaque page.
  function deuxExemplaires(faire) {
    return faire();   // 23/12 : un seul exemplaire (demande de la mairie) — l'utilisateur en reçoit une copie
    // eslint-disable-next-line no-unreachable
    return [["Exemplaire de l'utilisateur"], ["Exemplaire de la commune"]].flatMap(([lb]) => faire().map(c => { const k = c.getContext("2d"); k.save(); k.setTransform(1, 0, 0, 1, 0, 0); const R = c.width / 1240;
      k.font = "600 " + Math.round(20 * R) + "px Helvetica, Arial, sans-serif"; k.fillStyle = "#13325b"; k.textAlign = "right"; k.textBaseline = "top"; k.fillText(lb, c.width - 100 * R, c.height - 38 * R); k.restore(); return c; }));
  }
  function pagesConv(d) {
    for (const K of [1, .94, .88, .82]) { const p = pagesConvK(d, K); if (p.length === 1) return p; }
    return pagesConvK(d, 1);
  }
  function pagesConvK(d, K) {
    const S = n => Math.round(n * K);
    const W = 1240, H = 1754, M = 100, pages = []; let c, g, y;
    const R = RES_DOC(2), page = () => { c = document.createElement("canvas"); c.width = Math.round(W * R); c.height = Math.round(H * R); g = c.getContext("2d"); g.scale(R, R); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.textBaseline = "top"; pages.push(c); y = pages.length > 1 ? 110 : M - S(10); };
    const police = (t, gras) => { g.font = (gras ? "600 " : "") + t + "px Helvetica, Arial, sans-serif"; };
    const lignes = (txt, larg) => { const out = []; String(txt || "").split("\n").forEach(par => { let l = ""; par.split(/\s+/).forEach(m => { const t = l ? l + " " + m : m; if (g.measureText(t).width > larg && l) { out.push(l); l = m; } else l = t; }); out.push(l); }); return out; };
    const bas = H - M - 40, place = h => { if (y + h > bas) page(); };
    // Texte coupé ligne à ligne : un long article passe sur la page suivante sans déborder.
    const texte = (t, taille, gras, coul, x, larg) => { x = x || M; larg = larg || W - 2 * M; police(taille, gras); const lh = taille * 1.36;
      lignes(t, larg).forEach(l => { place(lh); police(taille, gras); g.fillStyle = coul || "#111"; ecrireLigne(g, l, x, y, taille, ET); y += lh; }); };
    const ET = {};
    page();
    let lw = 0;
    if (d.logo) { const k = Math.min(S(200) / d.logo.width, S(130) / d.logo.height); lw = d.logo.width * k; g.drawImage(d.logo, W - M - lw, y, lw, d.logo.height * k); lw += 20; }
    texte(d.commune, S(25), false, "#555", M, W - 2 * M - lw); y += 2;
    texte(d.titre, S(36), true, "#111", M, W - 2 * M - lw); y += S(10);
    [["Salle", d.salle], ["Date", d.date], ["Horaires", d.horaires], ["Utilisateur", d.demandeur], ["Options", d.options]].filter(x => x[1]).forEach(([k, v]) => { police(S(22), true); g.fillStyle = "#111"; g.fillText(k, M, y); const y0 = y; texte(v, S(22), false, "#111", M + S(180), W - 2 * M - S(180) - (y0 < M + 150 ? lw : 0)); y = Math.max(y, y0 + S(30)); });
    y += S(12); g.strokeStyle = "#ccc"; g.lineWidth = 1; g.beginPath(); g.moveTo(M, y); g.lineTo(W - M, y); g.stroke(); y += S(14);
    texte(d.parties, S(21), false, "#222"); y += S(12);
    const arts = d.articles.concat(saisi(d.part) ? [{ titre: "Conditions particulières", texte: d.part }] : []);
    arts.forEach((a, i) => { place(S(80)); texte("Article " + (i + 1) + (a.titre ? " — " + a.titre : ""), S(22), true); y += 3; texte(a.texte, S(21), false, "#222"); y += S(12); });
    // Signatures et cachet, en fin de document
    y += 4; place(S(300));
    texte(d.final, S(22), false, "#111"); y += S(12);
    const hb = S(150), bloc = (x, titre, s, cachet) => { police(S(22), true); g.fillStyle = "#111"; g.fillText(titre, x, y); police(S(19)); g.fillStyle = "#555"; g.fillText(cachet ? "Signature et cachet de la mairie" : "« Lu et approuvé »", x, y + S(28)); police(S(20)); g.fillStyle = "#111"; g.fillText(s.nom || "Nom : ____________________", x, y + S(54));
      g.strokeStyle = "#999"; g.lineWidth = 1.5; g.strokeRect(x, y + S(84), 440, hb); if (s.img) g.drawImage(s.img, x + 4, y + S(84) + 4, 432, hb - 8);
      // Cachet de la mairie posé en bas à droite du cadre de la commune, un peu en débord comme un vrai tampon
      if (cachet && d.cachet && d.gest.tamponSeul) { const t = S(190), k = t / Math.max(d.cachet.width, d.cachet.height); g.save(); g.globalAlpha = .92; g.translate(x + 440 - t * .55, y + S(84) + hb - t * .45); g.rotate(-0.12); g.drawImage(d.cachet, -d.cachet.width * k / 2, -d.cachet.height * k / 2, d.cachet.width * k, d.cachet.height * k); g.restore(); } };
    bloc(M, "Pour la commune", d.gest, true); bloc(W / 2 + 10, "L'utilisateur", d.dem);
    pages.forEach((p, i) => {
      const k = p.getContext("2d"); k.textBaseline = "top";
      k.font = "18px Helvetica, Arial, sans-serif"; k.fillStyle = "#777"; k.fillText(d.court + " · " + d.salle + " · " + d.date + " · page " + (i + 1) + "/" + pages.length, M, H - 62);
      if (pages.length > 1 && i < pages.length - 1) [["Commune", d.gest], ["Utilisateur", d.dem]].forEach(([t, sg], j) => {   // la dernière page porte la signature : pas de paraphe
        const x = W - M - 260 + j * 135, yy = H - 84;
        k.strokeStyle = "#999"; k.lineWidth = 1.2; k.strokeRect(x, yy, 125, 52);
        k.font = "13px Helvetica, Arial, sans-serif"; k.fillStyle = "#777"; k.fillText("Paraphe " + t.toLowerCase(), x + 4, yy - 16);
        if (sg.img) k.drawImage(sg.img, x + 3, yy + 3, 119, 46);
      });
      if (i > 0) {
        if (d.logo) { const r = Math.min(110 / d.logo.width, 56 / d.logo.height); k.drawImage(d.logo, W - M - d.logo.width * r, 22, d.logo.width * r, d.logo.height * r); }
        k.font = "18px Helvetica, Arial, sans-serif"; k.fillStyle = "#555"; k.fillText(d.commune + " — " + d.court + " (suite)", M, 40);
      }
    });
    return pages;
  }
  // Mode proposé à la prochaine ouverture de la convention (depuis l'acceptation d'une demande : signée par la commune, puis envoyée)
  let CONV_MODE_INIT = "";
  /* Fenêtre de la convention. ctx : { st, jour, fiche, vars, pieceId, envoyerPj, voirPj, sauver, ecrire(o), apres() } */
  async function convention(ctx) {
    /* 23/12 : la même fenêtre sert à signer le règlement intérieur de la salle (ctx.cle = "regl"), chaque document étant signé
       séparément, en un seul exemplaire. */
    const { st } = ctx, K = ctx.cle || "conv", R = K === "regl"; if (!R) setTimeout(() => { CONV_MODE_INIT = ""; }, 0);
    const rT = reglTexte(), rArts = reglPour(rT.articles, st.salle).filter(a => a.titre || a.texte);
    const D = st.dos, C = Object.assign({}, D[K]), conf = R ? { titre: rT.titres[st.salle] || rT.titre || REGL_TITRE, parties: "", final: "", articles: rArts } : convConf(), fi = ctx.fiche, auj = iso(new Date());
    const TD = R ? "Règlement intérieur" : TD, PD = R ? "le règlement intérieur de la salle" : PD;
    const T = x => !R ? x : String(x).replace(/convention pré-remplie/g, "règlement pré-rempli").replace(/Pré-remplie/g, "Pré-rempli").replace(/(L|l)a convention/g, (m, l) => (l === "L" ? "Le" : "le") + " règlement")
      .replace(/Convention/g, "Règlement").replace(/convention/g, "règlement").replace(/\b(signée|Rangée|rangée|envoyée|verrouillée|Signée|Envoyée)\b/g, m => m.slice(0, -1))
      .replace(/Relisez-la/g, "Relisez-le").replace(/la modifier tant qu'elle/g, "le modifier tant qu'il").replace(/elle est maintenant/g, "il est maintenant");
    const facture0 = num((ctx.vars() || {}).tarifNb), casUtile = conf.articles.some(a => Array.isArray(a.cas) && a.cas.length) || /\{cas\}/.test(conf.titre);
    let cas = C.cas || casAuto(fi, facture0);
    let champs = Object.assign({}, C.champs);
    let mode = (R ? "" : CONV_MODE_INIT) || C.mode || "ecran", part = C.part || "", nomG = C.gest || representant(), nomD = C.dem || (fi && fi.contact) || st.qui || "", sigs = Object.assign({}, C.sign);
    let envA = (C.envoi || C.aSigner || {}).a || (fi && fi.email) || ((D.demande || {}).email) || "";
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large");
    const sa = salle(st.salle), jourTxt = fr(deIso(ctx.jour), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    box.innerHTML = `<h2>${esc(TD)}</h2><p class="sous">⏳ Préparation…</p>`;
    const logo = await logoEdl(), cachet = await cachetMairie();
    let sigG = null, sigD = null, apOuvert = true;   // relecture ouverte d'office (22/12)
    const court = R ? "Règlement intérieur" : "Convention";
    /* 22/12 : le règlement intérieur de la salle est annexé à la convention et signé avec elle (une seule signature,
       sur le téléphone, à distance ou sur papier) ; ses champs à compléter s'ajoutent à ceux de la convention. */
    const annexeOn = () => false;   // 23/12 : plus d'annexe — le règlement se signe à part (ligne « Règlement intérieur » du dossier)
    const pagesC = dn => R ? pagesReglement(dn) : pagesConv(dn);
    /* Attestation recopiée du règlement papier (« Je soussigné …, demeurant à …, à Albon le …/…/…, Signature ») :
       dans l'annexe d'une réservation, les blancs sont remplis (nom, adresse, date de signature) et la ligne « Signature »
       laisse place aux cadres de signature en fin de document (22/12). */
    const PTS = "(?:…|\\.{2,}|_{3,})(?:[\\s/.…_]*(?:…|\\.{2,}|_{3,}))*";
    const remplirAttestation = (t, v, papier) => papier ? t : String(t || "")
      .replace(new RegExp("(soussign[ée]{1,2}(?:\\s*\\(e\\))?\\s*,?\\s*)" + PTS, "i"), (m, a) => a + (v.demandeur || v.contact || m.slice(a.length)))
      .replace(new RegExp("(demeurant\\s*(?:à|au|a)?\\s*:?\\s*)" + PTS, "i"), (m, a) => a + (saisi(v.adresse) ? v.adresse : m.slice(a.length)))
      .replace(new RegExp("(\\ble\\s*:?\\s*)" + PTS, "gi"), (m, a) => a + v.aujourdhui)
      .replace(/^\s*Signature\s*[,:.]?\s*$/gim, "").replace(/\n{3,}/g, "\n\n").trim();
    function lire() {
      const p = q("#c-part"); if (p) part = p.value.trim().slice(0, 3000);
      box.querySelectorAll("[data-ch]").forEach(x => { champs[x.dataset.ch] = x.value.trim().slice(0, 120); });
      const g = q("#c-nomg"); if (g) nomG = g.value.trim().slice(0, 60); const dd = q("#c-nomd"); if (dd) nomD = dd.value.trim().slice(0, 60);
      if (sigG && q("#c-sg") && sigG.touche()) sigs.g = sigG.compacte() || ""; if (sigD && q("#c-sd") && sigD.touche()) sigs.d = sigD.compacte() || "";
    }
    const donnees = (papier, imgs) => { const v = Object.assign({}, ctx.vars(), { aujourdhui: papier ? "____ / ____ / ________" : fr(new Date(), { day: "numeric", month: "long", year: "numeric" }) });
      v.cas = (CAS_CONV.find(x => x[0] === cas) || [])[2] || ""; v.champs = papier && !Object.values(champs).some(saisi) ? {} : champs;
      if (R) return { logo, cachet: null, commune: "Commune de " + nomCommune(), court, titre: remplirConv(conf.titre, v).replace(/\s+/g, " ").trim(), salle: sa.nom,
        sous: "Réservation du " + jourTxt + " — " + (st.qui || ""), version: "", final: "",
        articles: rArts.map(a => ({ titre: remplirConv(a.titre, v), texte: remplirAttestation(remplirConv(a.texte, v), v, papier) })).concat(part ? [{ titre: "Conditions particulières", texte: remplirConv(part, v) }] : []),
        sign: { mention: mentionEx("Fait en deux exemplaires à " + nomCommune() + ", le " + v.aujourdhui + ".", papier ? "papier" : "ecran") + " Lu et approuvé.", cachet, gest: { nom: papier ? "" : nomG, img: imgs && imgs.g }, dem: { nom: papier ? "" : nomD, img: imgs && imgs.d } } };
      const tA = conf.articles.find(a => estTitre(a) && pourCas(a, cas, st.salle));
      return { papier, logo, cachet, court, commune: "Commune de " + nomCommune(), titre: remplirConv(tA ? tA.texte : conf.titre, v).replace(/\s+/g, " ").trim(), salle: sa.nom, date: jourTxt, horaires: st.debut + " – " + st.fin, demandeur: st.qui || "",
        // Options retenues : toujours visibles en tête, sauf si le modèle de la commune les cite déjà ({options}).
        options: v.options && v.options !== "aucune" && !JSON.stringify(conf).includes("{options}") ? v.options : "",
        annexe: annexeOn() ? { logo, cachet: null, commune: "Commune de " + nomCommune(), court: "Règlement intérieur (annexe)", titre: remplirConv((st.salle && rT.titres[st.salle]) || rT.titre || REGL_TITRE, v).replace(/\s+/g, " ").trim(),
          salle: reglPropre(rT.articles, st.salle) ? sa.nom : "", sous: "Annexe à la convention du " + jourTxt + " — " + (st.qui || "") + ", acceptée par la signature de la convention.",
          articles: rArts.map(a => ({ titre: remplirConv(a.titre, v), texte: remplirAttestation(remplirConv(a.texte, v), v, papier) })), version: "", final: "",
          sign: { mention: "Lu et approuvé, signé avec la convention.", cachet, gest: { nom: papier ? "" : nomG, img: imgs && imgs.g, tamponSeul: !!(imgs && imgs.gTampon) }, dem: { nom: papier ? "" : nomD, img: imgs && imgs.d } } } : null,
        parties: remplirConv(conf.parties, v), articles: conf.articles.filter(a => !estTitre(a) && pourCas(a, cas, st.salle)).map(a => ({ titre: a.titre, texte: remplirConv(a.texte, v) })), part: remplirConv(part, v), final: mentionEx(remplirConv(conf.final, v), papier ? "papier" : mode === "commune" ? "commune" : "ecran") + (annexeOn() ? "\nLe règlement intérieur de la salle, annexé, est accepté par la signature de la présente convention." : ""),
        gest: { nom: papier ? "" : nomG, img: imgs && imgs.g }, dem: { nom: papier ? "" : nomD, img: imgs && imgs.d } }; };
    const vignettes = pages => `<div class="e-apercu">${pages.map(c => `<img src="${c.toDataURL("image/jpeg", .75)}" alt="Page de la convention">`).join("")}</div>`;
    const nomFichier = quoi => (R ? "Reglement interieur " : "Convention ") + quoi + ctx.jour + " " + (st.qui || "").replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 40) + ".pdf";
    function dessiner(msg, cl) {
      const doc = C.pj && st.pj.find(x => x.id === C.pj);
      box.innerHTML = T(`<h2>${esc(TD)}</h2><p class="sous">${esc(sa.nom)} · ${esc(jourTxt)} · ${esc(st.qui || "")}${C.fait ? ` · <b>signée le ${esc(fr(deIso(C.fait), { day: "numeric", month: "short" }))}</b>${doc ? ` <button type="button" class="lien" data-a="voir">📄 voir</button>` : ""}` : ""}</p>`
        + (R ? `<p class="petit">Le règlement de la salle (⚙️ Paramètres › Documents › Règlement intérieur), pré-rempli avec la réservation : il se signe à part, en un seul exemplaire. Ce qui manque reste en pointillés.</p>` : `<p class="petit">Pré-remplie avec la réservation à partir du modèle de la commune (⚙️ Paramètres › Modèle de convention). Ce qui manque reste en pointillés.</p>`)
        + `<section class="c-bloc"><div class="c-bloc-t"><span>1</span> Compléter la convention</div>`
        + (casUtile ? `<div class="champ"><span>Type de convention${C.cas ? "" : " (choisi d'après le demandeur : vérifiez)"}</span><div class="rg-t">${CAS_CONV.map(x => `<button type="button" class="chip-t${cas === x[0] ? " on" : ""}" data-cas="${x[0]}">${esc(x[1])}</button>`).join("")}</div></div>` : "")
        + (false ? `<label class="coche c-annexe"><input type="checkbox" id="c-annexe"${annexeOn() ? " checked" : ""}${C.fait ? " disabled" : ""}><span>📎 Annexer le règlement intérieur de la salle (${rArts.length} articles) : il est signé avec la convention</span></label>` : "")
        + (() => { const ap = conf.articles.filter(a => pourCas(a, cas, st.salle)), lbs = champsDe([conf.parties, conf.final].concat(ap.map(a => a.titre + " " + a.texte), annexeOn() ? rArts.map(a => a.titre + " " + a.texte) : []));
            return lbs.length ? `<div class="explic"><b>À compléter avant la signature</b><p class="petit">Laissés vides, ces champs restent en pointillés pour être remplis à la main sur papier.</p><div class="ch-champs">${lbs.map(lb => `<label class="champ"><span>${esc(lb)}</span><input type="${/date/i.test(lb) && !/heure/i.test(lb) ? "date" : /heure/i.test(lb) && !/date/i.test(lb) ? "time" : "text"}" data-ch="${esc(lb)}" value="${esc(champs[lb] || "")}" maxlength="120"></label>`).join("")}</div></div>` : ""; })()
        + `<label class="champ"><span>Conditions particulières pour cette réservation (facultatif, ajoutées en dernier article)</span><textarea id="c-part" maxlength="3000" rows="2">${esc(part)}</textarea></label>`
        + `<details class="c-apd"${apOuvert ? " open" : ""}><summary>👁️ Relire la convention pré-remplie</summary><div id="c-ap"></div></details>`
        + `</section>`
        + `<section class="c-bloc c-bloc-sig"><div class="c-bloc-t"><span>2</span> Signer</div><div class="c-sig-t">Comment ?</div><div class="c-cartes">`
          + [["ecran", "📱 Sur ce téléphone", "Commune et demandeur signent ensemble, du doigt, sur cet écran (ou une tablette)."], ["commune", "✉️ À distance, par e-mail", "La commune signe ici ; le demandeur reçoit le PDF par e-mail, le signe et le renvoie avec son lien."], ["papier", "🖨️ Sur papier", "On imprime, on signe à la main, puis on joint le scan ou une photo."]]
            .filter(([m]) => !R || m !== "commune").map(([m, t, d]) => `<button type="button" class="c-carte${mode === m ? " on" : ""}" data-mode="${m}" aria-pressed="${mode === m}"><b>${t}</b><small>${d}</small></button>`).join("") + `</div>`
        + (mode === "commune" ? `<div class="explic"><b>Signature en deux temps</b><p>${CACHET_IMG ? "1. Vous apposez le tampon de la mairie (c'est la signature de la commune). " : "1. Vous signez ici pour la commune. "}2. La convention, signée par la commune, part par e-mail au demandeur en PDF : il la signe à son tour et la renvoie (par son lien de dépôt des pièces ou par e-mail). 3. Joignez la convention signée par les deux parties dès son retour : la pièce est cochée.</p></div>`
            + `<div class="e-sig"><div><label class="champ"><span>Pour la commune</span><input type="text" id="c-nomg" maxlength="60" value="${esc(nomG)}" placeholder="Nom et qualité du signataire"></label><canvas class="sig" id="c-sg"></canvas><button type="button" class="lien" data-ef="g">Effacer</button></div>`
            + `<div><label class="champ"><span>L'utilisateur (signera de son côté)</span><input type="text" id="c-nomd" maxlength="60" value="${esc(nomD)}" placeholder="Nom du signataire"></label><p class="petit">Sa case de signature reste vide sur le PDF.</p></div></div>`
            + (C.aSigner && C.aSigner.commune ? `<p class="msg ok">✉️ Signée par la commune et envoyée à ${esc(C.aSigner.a)} le ${esc(fr(deIso(C.aSigner.le), { day: "numeric", month: "short" }))}. Joignez la convention signée par les deux parties dès son retour.</p>` : "")
            + `<div class="e-mode"><button type="button" class="btn prim" data-a="commune" title="Ranger la convention signée par la commune dans le dossier et l'envoyer au demandeur pour sa signature">${CACHET_IMG ? "✉️ Envoyer au demandeur pour sa signature" : "✍️ Signer pour la commune et envoyer"}</button><label class="btn">📎 Joindre la convention signée par les deux<input type="file" id="c-scan" accept="image/*,.pdf" hidden></label></div>`
          : mode === "ecran" ? `<div class="e-sig"><div><label class="champ"><span>Pour la commune</span><input type="text" id="c-nomg" maxlength="60" value="${esc(nomG)}" placeholder="Nom et qualité du signataire"></label><canvas class="sig" id="c-sg"></canvas><button type="button" class="lien" data-ef="g">Effacer</button></div>`
            + `<div><label class="champ"><span>L'utilisateur</span><input type="text" id="c-nomd" maxlength="60" value="${esc(nomD)}" placeholder="Nom du signataire"></label><canvas class="sig" id="c-sd"></canvas><button type="button" class="lien" data-ef="d">Effacer</button></div></div>`
          : `<p class="petit">1. Imprimez la convention (un seul exemplaire) ou envoyez-la par e-mail. 2. Faites-la signer à la main. 3. Joignez le scan ou la photo de l'exemplaire signé : il est rangé dans le dossier (l'original) et la pièce est cochée ; l'utilisateur peut en recevoir une copie.${C.aSigner ? ` <b>Envoyée à signer à ${esc(C.aSigner.a)} le ${esc(fr(deIso(C.aSigner.le), { day: "numeric", month: "short" }))}.</b>` : ""}</p>`
            + `<div class="e-mode"><button type="button" class="btn" data-a="imprimer">🖨️ Imprimer à signer</button>${R ? "" : `<button type="button" class="btn" data-a="asigner">✉️ Envoyer à signer</button>`}<label class="btn prim">📎 Joindre la convention signée<input type="file" id="c-scan" accept="image/*,.pdf" hidden></label></div>`)
        + `</section>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${msg || ""}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn" data-a="brouillon" title="Garder ce qui est rempli (champs, conditions, type, noms, signatures déjà faites) pour finir plus tard">💾 Enregistrer</button>${mode === "commune" ? `<button type="button" class="btn" data-a="imprimer" title="Imprime la convention avec la signature de la commune déjà tracée">🖨️ Imprimer</button>` : ""}${mode === "ecran" ? `<button type="button" class="btn" data-a="imprimer" title="Imprime la convention telle qu'elle est à l'écran, avec les signatures déjà tracées">🖨️ Imprimer</button><button type="button" class="btn prim" data-a="ok">✅ Valider</button>` : ""}</div>`);
      // Aperçu replié par défaut : la signature reste juste sous les conditions, sans faire défiler les pages.
      // Relecture avec les signatures déjà tracées (22/12 : l'aperçu les montrait vides)
      const sigImg = async (z, id) => { if (!z || z.vide() || !q(id)) return null; const i = new Image(); i.src = q(id).toDataURL("image/png"); await new Promise(ok => { i.onload = ok; i.onerror = ok; }); return i; };
      const apd = q(".c-apd"), majAp = async () => { if (!apd.open) return; const imgs = mode === "papier" ? null : { g: await sigImg(sigG, "#c-sg"), d: await sigImg(sigD, "#c-sd") }; q("#c-ap").innerHTML = vignettes(pagesC(donnees(mode === "papier", imgs))); };
      apd.addEventListener("toggle", () => { apOuvert = apd.open; if (apd.open) { lire(); majAp(); } }); majAp();
      const ca = q("#c-annexe"); if (ca) ca.onchange = () => { lire(); if (ca.checked) delete C.sansRegl; else C.sansRegl = true; dessiner(); };
      let tm = 0; q("#c-part").addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(() => { lire(); majAp(); }, 500); });
      box.querySelectorAll("[data-ch]").forEach(x => x.addEventListener("change", () => { lire(); majAp(); }));
      if (mode === "ecran") { sigG = zoneCommune(q("#c-sg")); sigD = zoneSignature(q("#c-sd")); if (sigs.g) sigG.charger(sigs.g); if (sigs.d) sigD.charger(sigs.d); }
      if (mode === "commune") { sigG = zoneCommune(q("#c-sg")); sigD = null; if (sigs.g) sigG.charger(sigs.g); }
      if (sigs.g || sigs.d) setTimeout(majAp, 300);   // signatures reprises : l'aperçu les montre une fois redessinées
      let ts = 0; box.querySelectorAll("canvas.sig").forEach(cv => ["pointerup", "pointercancel"].forEach(ev => cv.addEventListener(ev, () => { clearTimeout(ts); ts = setTimeout(majAp, 400); })));
      box.querySelectorAll("[data-ef]").forEach(b => b.addEventListener("click", () => setTimeout(majAp, 50)));
      box.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { lire(); mode = b.dataset.mode; dessiner(); });
      box.querySelectorAll("[data-cas]").forEach(b => b.onclick = () => { lire(); cas = b.dataset.cas; C.cas = cas; dessiner(); });
      box.querySelectorAll("[data-ef]").forEach(b => b.onclick = () => { (b.dataset.ef === "g" ? sigG : sigD).effacer(); sigs[b.dataset.ef] = ""; });
      const bvg = q('[data-a="vierge"]'); if (bvg) bvg.onclick = () => { lire(); imprimerPages(deuxExemplaires(() => pagesC(donnees(true)))); };
      box.querySelectorAll('[data-a="imprimer"]').forEach(b => b.onclick = async () => { lire();
        if (mode === "papier") return imprimerPages(deuxExemplaires(() => pagesC(donnees(true))));
        const sig = async (z, id) => { if (!z || z.vide() || !q(id)) return null; const i = new Image(); i.src = q(id).toDataURL("image/png"); await new Promise(ok => { i.onload = ok; i.onerror = ok; }); return i; };
        imprimerPages(pagesC(donnees(false, { g: await sig(sigG, "#c-sg"), d: await sig(sigD, "#c-sd") }))); });
      const vb = q('[data-a="voir"]'); if (vb) vb.onclick = () => ctx.voirPj(doc);
      q('[data-a="x"]').onclick = () => { lire(); garder(false); f.fermer(); ctx.apres(false); };
      const ok = q('[data-a="ok"]'); if (ok) ok.onclick = valider;
      // 22/12 : préparer la convention à l'avance — brouillon enregistré dans le dossier, repris tel quel à la prochaine ouverture
      q('[data-a="brouillon"]').onclick = async () => { const b = q('[data-a="brouillon"]'); lire(); C.brouillon = auj; garder(false); b.disabled = true; dire2("⏳ Enregistrement…");
        const res = await ctx.sauver(); b.disabled = false; if (!res || res.erreur) return dire2("Pas enregistré : " + esc((res && res.erreur) || "erreur inconnue"), "err");
        dire2("💾 Enregistrée : vous la retrouverez telle quelle dans le dossier pour la finir et la signer plus tard.", "ok"); };
      const as = q('[data-a="asigner"]'); if (as) as.onclick = aSigner;
      const sc1 = q('[data-a="commune"]'); if (sc1) sc1.onclick = signerCommune;
      const sc = q("#c-scan"); if (sc) sc.onchange = async () => { const fi2 = sc.files[0]; sc.value = ""; if (!fi2) return; lire(); dire2("⏳ Envoi…");
        const p = await ctx.envoyerPj(fi2); if (!p) return dire2("Envoi impossible.", "err");
        remplacer(p.id); garder(true, "papier"); const res = await ctx.sauver(); if (!res || res.erreur) return dire2("Pas enregistré : " + esc((res && res.erreur) || "erreur inconnue"), "err");
        apercu(null, res); };
    }
    function garder(fait, m) {
      D[K] = Object.assign({}, C, { part, champs: Object.values(champs).some(saisi) ? champs : undefined, gest: nomG, dem: nomD, mode: m || mode, cas: casUtile ? cas : undefined, sign: (sigs.g || sigs.d) ? { g: sigs.g || "", d: sigs.d || "" } : undefined }, fait ? { fait: auj } : {});
      if (!D[K].sign) delete D[K].sign; if (!D[K].part) delete D[K].part; if (R) delete D[K].cas;
      if (fait && ctx.pieceId) { D.pieces = D.pieces || {}; D.pieces[ctx.pieceId] = Object.assign({}, D.pieces[ctx.pieceId], { recu: auj, pj: C.pj }); }
    }
    // Refaite avant envoi : le nouveau document remplace l'ancien (qui disparaît des pièces jointes).
    function remplacer(id) { if (C.pj && C.pj !== id) { const k = st.pj.findIndex(x => x.id === C.pj); if (k >= 0) st.pj.splice(k, 1); } C.pj = id; }
    async function valider() {
      lire();
      if (sigG.vide() || sigD.vide()) return dire2(sigG.tampon ? (sigG.vide() ? "Apposez le tampon de la mairie" : "Faites signer l'utilisateur") + " avant de valider." : "Les deux signatures sont nécessaires (commune et utilisateur).", "err");
      if (!nomD) return dire2("Indiquez le nom du signataire pour l'utilisateur.", "err");
      const img = id => { const cv = q(id), i = new Image(); i.src = cv.toDataURL("image/png"); return new Promise(ok => { i.onload = () => ok(i); }); };
      const b = q('[data-a="ok"]'); b.disabled = true; dire2("⏳ Préparation de la convention signée…");
      try {
        const imgs = { g: await img("#c-sg"), d: await img("#c-sd") }, pages = pagesC(donnees(false, imgs));
        const p = await ctx.envoyerPj(new File([await pdfDePages(pages)], nomFichier(""), { type: "application/pdf" }), (x, et) => jaugeFlot("📄 Convention signée", x, et)); jaugeFlot(null);
        if (!p) { b.disabled = false; return dire2("Envoi du document impossible.", "err"); }
        remplacer(p.id); garder(true, "ecran");
        const res = await ctx.sauver();
        if (!res || res.erreur) { b.disabled = false; return dire2("Pas enregistré : " + esc((res && res.erreur) || "erreur inconnue") + ". Corrigez puis validez de nouveau.", "err"); }
        apercu(pages, res);
      } catch (e) { b.disabled = false; dire2(esc(e.message), "err"); }
    }
    // En deux temps : signée ici par la commune, puis envoyée en PDF au demandeur qui signe à son tour (sa case reste vide).
    /* 22/12 : convention à signer par le demandeur → son lien de dépôt est ajouté à l'e-mail, pour qu'il renvoie la convention signée
       (et ses autres pièces) sans code ; elle arrive rangée sur la pièce « convention », à vérifier. */
    async function ajouterLienDepot(m) {
      if (!ctx.depot) return; try { const u = await ctx.depot(); if (!u || m.message.includes(u)) return;
        const txt = "\n\nPour nous renvoyer la convention signée (photo ou scan), ainsi que vos autres pièces, utilisez votre lien personnel, sans code :\n" + u + "\n";
        const k = m.message.search(/\n\s*(Cordialement|Bien cordialement|Bien à vous)/i); m.message = k > 0 ? m.message.slice(0, k) + txt + m.message.slice(k) : m.message + txt; } catch {}
    }
    async function signerCommune() {
      lire(); if (!sigG || sigG.vide()) return dire2(sigG && sigG.tampon ? "Apposez d'abord le tampon de la mairie, dans le cadre « Pour la commune »." : "Signez d'abord pour la commune, dans le cadre « Pour la commune ».", "err");
      if (!nomG) return dire2("Indiquez le nom et la qualité du signataire pour la commune.", "err");
      const b = q('[data-a="commune"]'); b.disabled = true; dire2("⏳ Préparation de la convention signée par la commune…");
      try {
        const cv = q("#c-sg"), im = new Image(); im.src = cv.toDataURL("image/png"); await new Promise(ok => { im.onload = ok; });
        const dn = donnees(false, { g: im }); dn.dem = { nom: nomD, img: null };
        const p = await ctx.envoyerPj(new File([await pdfDePages(pagesC(dn))], nomFichier("signee commune "), { type: "application/pdf" }), (x, et) => jaugeFlot("📄 Convention signée par la commune", x, et)); jaugeFlot(null);
        if (!p) { b.disabled = false; return dire2("Envoi du document impossible.", "err"); }
        if (C.pjVierge && C.pjVierge !== p.id) { const k = st.pj.findIndex(x => x.id === C.pjVierge); if (k >= 0) st.pj.splice(k, 1); } C.pjVierge = p.id;
        garder(false, "commune"); const res = await ctx.sauver(); if (!res || res.erreur) { b.disabled = false; return dire2("Pas enregistré : " + esc((res && res.erreur) || "erreur inconnue"), "err"); }
        b.disabled = false; dire2("");
        const m = modeleEnvoi(Object.assign(ctx.varsMail(p), { titre: TD + " à signer", document: PD + ", déjà signée par la commune, à signer de votre côté et à nous renvoyer" }));
        await ajouterLienDepot(m);
        ctx.ecrire({ pj: p, a: envA, objet: m.objet, message: m.message, signee: false, apres: a => { envA = a; C.aSigner = { a, le: iso(new Date()), commune: true }; garder(false, "commune"); ctx.sauver(); dessiner("✅ Signée par la commune et envoyée à " + esc(a) + ". Joignez la convention signée par les deux parties dès son retour.", "ok"); } });
      } catch (e) { b.disabled = false; dire2(esc(e.message), "err"); }
    }
    // Sur papier : la convention pré-remplie part en PDF par e-mail pour être signée (elle n'est pas verrouillée).
    async function aSigner() {
      lire(); const b = q('[data-a="asigner"]'); b.disabled = true; dire2("⏳ Préparation…");
      try {
        const p = await ctx.envoyerPj(new File([await pdfDePages(pagesC(donnees(true)))], nomFichier("a signer "), { type: "application/pdf" }), (x, et) => jaugeFlot("📄 Convention à signer", x, et)); jaugeFlot(null);
        if (!p) { b.disabled = false; return dire2("Envoi du document impossible.", "err"); }
        if (C.pjVierge && C.pjVierge !== p.id) { const k = st.pj.findIndex(x => x.id === C.pjVierge); if (k >= 0) st.pj.splice(k, 1); } C.pjVierge = p.id;
        garder(false, "papier"); const res = await ctx.sauver(); if (!res || res.erreur) { b.disabled = false; return dire2("Pas enregistré : " + esc((res && res.erreur) || "erreur inconnue"), "err"); }
        b.disabled = false; dire2("");
        const m = modeleEnvoi(Object.assign(ctx.varsMail(p), { titre: TD + " à signer", document: PD + " à signer" }));
        await ajouterLienDepot(m);
        ctx.ecrire({ pj: p, a: envA, objet: m.objet, message: m.message, signee: false, apres: a => { envA = a; C.aSigner = { a, le: iso(new Date()) }; garder(false, "papier"); ctx.sauver(); dessiner("✅ Envoyée à signer à " + esc(a) + ". Joignez la convention signée dès son retour.", "ok"); } });
      } catch (e) { b.disabled = false; dire2(esc(e.message), "err"); }
    }
    // Après l'enregistrement : relecture, modification possible tant qu'elle n'est pas envoyée, puis envoi (verrouillée ensuite).
    function apercu(pages, res) {
      const doc = st.pj.find(x => x.id === C.pj), m = modeleEnvoi(Object.assign(ctx.varsMail(doc || {}), R ? { titre: "Règlement intérieur signé", document: "le règlement intérieur de la salle, signé" } : {}));
      box.innerHTML = T(`<h2>${esc(TD)}</h2><p class="sous">${esc(sa.nom)} · ${esc(jourTxt)} · ${esc(st.qui || "")}</p>`
        + `<p class="msg ok">✅ Rangée dans le dossier${ctx.pieceId ? ", pièce cochée" : ""}${res.enAttente ? " (sur l'appareil : envoi au retour du réseau)" : ""}. Relisez-la : vous pouvez encore la modifier tant qu'elle n'est pas envoyée.</p>`
        + `<div class="explic"><b>Un seul exemplaire signé</b><p class="petit">📁 <strong>L'original</strong> est sauvegardé numériquement dans le dossier (imprimez une copie pour le classeur si besoin).<br>✉️ <strong>L'utilisateur</strong> en reçoit une copie PDF par e-mail ci-dessous.</p></div>`
        + (pages ? vignettes(pages) : doc ? `<p><button type="button" class="btn" data-a="voir">📄 Voir le document joint</button></p>` : "")
        + `<div class="champ"><span>Envoyer à l'utilisateur</span><input type="email" id="c-mail" maxlength="120" value="${esc(envA)}" placeholder="adresse e-mail"></div>`
        + `<div class="msg" aria-live="polite"></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="modif">✏️ Modifier</button><button type="button" class="btn" data-a="impc">🖨️ Copie pour le classeur</button><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="env">✉️ Envoyer sa copie</button></div>`);
      const vb = q('[data-a="voir"]'); if (vb) vb.onclick = () => ctx.voirPj(doc);
      q('[data-a="impc"]').onclick = () => { if (pages) imprimerPages(pages); else if (doc) ctx.voirPj(doc); };
      q('[data-a="modif"]').onclick = () => dessiner("Tout est repris tel quel (conditions, signatures) : modifiez ce qu'il faut, puis validez de nouveau. Le nouveau document remplacera celui-ci.");
      q('[data-a="x"]').onclick = () => { f.fermer(); ctx.apres(false); };
      q('[data-a="env"]').onclick = () => {
        envA = q("#c-mail").value.trim(); if (!doc) return dire2("Document introuvable.", "err");
        ctx.ecrire({ pj: doc, a: envA, objet: m.objet, message: m.message, signee: true, apres: a => {
          envA = a; box.querySelector(".actions").innerHTML = `<button type="button" class="btn prim" data-a="x">Fermer</button>`; q('[data-a="x"]').onclick = () => { f.fermer(); ctx.apres(false); };
          dire2("✅ Copie envoyée à " + esc(a) + ". L'original reste dans le dossier ; la convention est maintenant verrouillée.", "ok"); } });
      };
    }
    const dire2 = (t, cl) => { const m = q(".msg"); m.innerHTML = T(t); m.className = "msg " + (cl || ""); };
    dessiner();
  }
  /* Modèle de convention de la commune (⚙️ Paramètres). */
  /* 🔴 Réglage du tampon de la mairie (22/12) : photo ou scan du tampon ; le fond blanc devient transparent, l'image est réduite,
     puis rangée en privé par le serveur (ni sur le site, ni dans la base). « Essayer » joue le bruit du tampon. */
  async function reglagesTampon(apres) {
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); let pret = null;
    const dessiner = (msg, cl) => {
      box.innerHTML = `<h2>🔴 Tampon de la mairie</h2><p class="sous">Il est apposé d'un geste (« Apposer le tampon ») dans le cadre « Pour la commune » des conventions et des états des lieux, avec un bruit de tampon.</p>`
        + `<div class="tp-ap"><canvas id="tp-c" width="360" height="360"></canvas></div>`
        + `<p class="petit">Tamponnez une feuille blanche, prenez-la en photo bien à plat (ou scannez-la), puis choisissez l'image : le fond blanc est retiré tout seul. L'image n'est visible que des gestionnaires des salles.</p>`
        + `<div class="e-mode"><label class="btn">📷 Choisir l'image du tampon<input type="file" id="tp-f" accept="image/*" hidden></label><button type="button" class="btn" data-a="son">🔊 Essayer</button></div>`
        + `<label class="champ" style="margin-top:14px"><span>Représentant de la commune (nom et qualité)</span><input type="text" id="tp-rep" maxlength="80" value="${esc(representant())}" placeholder="Ex. Laetitia Martin, adjointe au maire"></label>`
        + `<p class="petit">Rempli d'office dans « Pour la commune » des conventions et états des lieux : il ne reste qu'à apposer le tampon (modifiable au cas par cas).</p><div class="e-mode"><button type="button" class="btn" data-a="rep">Enregistrer le représentant</button></div>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${msg || ""}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="ok"${pret ? "" : " disabled"}>Enregistrer ce tampon</button></div>`;
      const c = q("#tp-c"), g = c.getContext("2d"); g.clearRect(0, 0, 360, 360); const im = pret || CACHET_IMG;
      if (im) { const k = Math.min(330 / im.width, 330 / im.height); g.drawImage(im, (360 - im.width * k) / 2, (360 - im.height * k) / 2, im.width * k, im.height * k); }
      else { g.fillStyle = "#999"; g.font = "16px sans-serif"; g.textAlign = "center"; g.fillText("Aucun tampon", 180, 185); }
      q('[data-a="x"]').onclick = f.fermer; q('[data-a="son"]').onclick = sonTampon;
      q('[data-a="rep"]').onclick = async () => { const v = q("#tp-rep").value.trim(), b = q('[data-a="rep"]'); b.disabled = true;
        try { const k = await api("reglages-dossier", { tampon: { representant: v }, pieces: piecesListe() }); if (!k.tampon) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
          DATA.reglages = Object.assign({}, DATA.reglages, { tampon: k.tampon }); dessiner(v ? "✅ Représentant enregistré : « " + esc(v) + " » sera pré-rempli." : "Représentant retiré.", "ok"); if (apres) apres();
        } catch (e) { b.disabled = false; dessiner(esc(e.message), "err"); } };
      q("#tp-f").onchange = async () => { const fl = q("#tp-f").files[0]; if (!fl) return;
        try { const i = await new Promise((ok, ko) => { const x = new Image(); x.onload = () => ok(x); x.onerror = () => ko(new Error("Image illisible.")); x.src = URL.createObjectURL(fl); });
          // Réduit à 600 px, fond clair rendu transparent, recadré au plus près de l'encre
          const k = Math.min(1, 600 / Math.max(i.width, i.height)), cv = document.createElement("canvas"); cv.width = Math.round(i.width * k); cv.height = Math.round(i.height * k);
          const cg = cv.getContext("2d"); cg.drawImage(i, 0, 0, cv.width, cv.height); URL.revokeObjectURL(i.src);
          const d = cg.getImageData(0, 0, cv.width, cv.height), p = d.data; let x0 = cv.width, y0 = cv.height, x1 = 0, y1 = 0;
          // Teinte du papier mesurée sur la photo (lumière de la pièce) : tout ce qui en est proche devient transparent
          const ls = []; for (let o = 0; o < p.length; o += 4 * 7) ls.push(.3 * p[o] + .59 * p[o + 1] + .11 * p[o + 2]); ls.sort((a, b) => a - b); const fond = ls[Math.floor(ls.length * .7)] || 230;
          for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) { const o = (y * cv.width + x) * 4, l = .3 * p[o] + .59 * p[o + 1] + .11 * p[o + 2], a = Math.max(0, Math.min(255, (fond - 35 - l) * 4));
            p[o + 3] = Math.min(p[o + 3], a); if (p[o + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
          if (x1 <= x0 || y1 <= y0) throw new Error("Aucun tampon visible sur l'image : photographiez-le sur fond blanc.");
          cg.putImageData(d, 0, 0); const r = document.createElement("canvas"); r.width = x1 - x0 + 8; r.height = y1 - y0 + 8; r.getContext("2d").drawImage(cv, x0 - 4, y0 - 4, r.width, r.height, 0, 0, r.width, r.height);
          pret = r; dessiner("Aperçu prêt : s'il vous convient, enregistrez-le.", "ok"); sonTampon();
        } catch (e) { dessiner(esc(e.message), "err"); } };
      q('[data-a="ok"]').onclick = async () => { if (!pret) return; const b = q('[data-a="ok"]'); b.disabled = true; b.textContent = "Envoi…";
        try { const j = await api("tampon-deposer", { type: "image/png", contenu64: pret.toDataURL("image/png").split(",")[1] });
          const pj = j.pj || {}; if (!pj.chemin) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
          const k = await api("reglages-dossier", { tampon: { chemin: pj.chemin, sha: pj.sha || "" }, pieces: piecesListe() }); if (!k.tampon || !k.tampon.sha) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
          DATA.reglages = Object.assign({}, DATA.reglages, { tampon: k.tampon }); 
          ecrire(TAMPON_LOCAL, JSON.stringify({ sha: k.tampon.sha, image: pret.toDataURL("image/png") })); CACHET = null; await cachetMairie(); CACHET_IMG = CACHET_IMG || pret;
          pret = null; dessiner("✅ Tampon enregistré : il sera apposé sur les prochains documents.", "ok"); if (apres) apres();
        } catch (e) { b.disabled = false; b.textContent = "Enregistrer ce tampon"; dessiner(esc(e.message), "err"); } };
    };
    await cachetMairie();
    // Ancienne image encore sur le site public : proposée telle quelle, un appui sur « Enregistrer ce tampon » la met à l'abri
    if (!tamponSha() && CACHET_IMG) { pret = document.createElement("canvas"); pret.width = CACHET_IMG.width; pret.height = CACHET_IMG.height; pret.getContext("2d").drawImage(CACHET_IMG, 0, 0);
      dessiner("🔓 Ce tampon est encore visible sur le site public. Touchez « Enregistrer ce tampon » pour le mettre à l'abri, ou choisissez une autre image."); }
    else dessiner();
  }
  /* 📷 Lire un document papier (21/12) : photos ou PDF envoyés à Claude par le serveur, qui renvoie une proposition (convention, état des lieux
     ou pièces à fournir). Rien n'est enregistré : la proposition revient dans l'éditeur, à relire avant « Enregistrer ». Les images ne sont pas gardées. */
  /* Lecture d'un document papier par Claude. 22/12 : 📷 appareil photo OU 🖼️ galerie / PDF ; les pages s'ajoutent une à une
     (une photo par page), on les voit en vignettes, puis « Lire avec Claude ». */
  function lireDocument(sorte, apres) {
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    const quoi = { convention: "la convention", edl: "l'état des lieux", pieces: "le bordereau ou la liste des pièces", reglement: "le règlement", fidele: "le document" }[sorte] || "le document";
    const pages = [];   // { type, contenu64, mini }
    const dire = (t, cl) => { const m = q(".msg"); m.innerHTML = t; m.className = "msg " + (cl || ""); };
    function dessiner() {
      box.innerHTML = `<h2>📷 Lire ${quoi} papier</h2><p class="sous">Prenez chaque page en photo (bien à plat, éclairée, sans reflet), ou choisissez les photos dans la galerie ou le PDF. Claude lit le document et prépare sa version numérique, que vous relisez avant d'enregistrer. Les photos ne sont pas gardées.</p>`
        + `<div class="e-mode"><label class="btn${pages.length ? " prim" : ""}">📷 ${pages.length ? "Ajouter une photo" : "Prendre une photo"}<input type="file" class="ld-f" accept="image/*" capture="environment" hidden></label><label class="btn">🖼️ ${pages.length ? "Ajouter depuis la galerie ou un PDF" : "Galerie ou PDF"}<input type="file" class="ld-f" accept="image/*,application/pdf,.pdf" multiple hidden></label></div>`
        + (pages.length ? `<div class="ld-p">${pages.map((p, i) => `<span class="ld-v">${p.mini ? `<img src="${p.mini}" alt="Page ${i + 1}">` : "📄 PDF"}<button type="button" class="pj-x" data-lx="${i}" aria-label="Retirer la page ${i + 1}">✕</button><b class="ld-n">${i + 1}</b>${i ? `<button type="button" class="pj-x ld-g" data-lg="${i}" aria-label="Avancer la page ${i + 1}" title="Placer avant">◀</button>` : ""}</span>`).join("")}</div><p class="petit">${pages.length} page${pages.length > 1 ? "s" : ""}. Une page oubliée ? Ajoutez-la avec les boutons ci-dessus, puis ◀ pour la remettre à sa place. Ensuite, lancez la lecture.</p>` : "")
        + `<div class="msg" aria-live="polite"></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn prim" data-a="lire"${pages.length ? "" : " disabled"}>✨ Lire avec Claude</button></div>`;
      q('[data-a="x"]').onclick = f.fermer;
      box.querySelectorAll("[data-lx]").forEach(b => b.onclick = () => { pages.splice(+b.dataset.lx, 1); dessiner(); });
      box.querySelectorAll("[data-lg]").forEach(b => b.onclick = () => { const i = +b.dataset.lg; [pages[i - 1], pages[i]] = [pages[i], pages[i - 1]]; dessiner(); });
      box.querySelectorAll(".ld-f").forEach(inp => inp.onchange = async () => {
        const fs = [...inp.files]; inp.value = ""; if (!fs.length) return;
        try { dire("⏳ Préparation…");
          for (const fi of fs) { if (pages.length >= 8) { dessiner(); return dire("8 pages au plus.", "err"); }
            if (/pdf$/i.test(fi.type) || /\.pdf$/i.test(fi.name)) { if (fi.size > 10 * 1024 * 1024) throw new Error("PDF trop lourd : 10 Mo au plus."); pages.push({ type: "application/pdf", contenu64: await lireBase64(fi) }); }
            else { const r = await reduireImage(fi, 2000, .85); pages.push({ type: "image/jpeg", contenu64: r.d.split(",")[1], mini: r.d }); } }
          dessiner();
        } catch (e) { dire(esc(e.message), "err"); } });
      q('[data-a="lire"]').onclick = async () => {
        const bt = q('[data-a="lire"]'); bt.disabled = true;
        // Jauge (22/12) : le serveur ne dit pas où il en est ; elle avance selon le temps prévu (≈ 12 s + 9 s par page), sans dépasser 95 % avant la réponse.
        const prevu = sorte === "fidele" ? 20 + 25 * pages.length : 12 + 9 * pages.length, t0 = Date.now(), m = q(".msg");
        const etape = pc => pc < 12 ? "envoi des " + pages.length + " page" + (pages.length > 1 ? "s" : "") : pc < 85 ? "Claude lit " + (pages.length > 1 ? "la page " + Math.min(pages.length, 1 + Math.floor((pc - 12) / 73 * pages.length)) + "/" + pages.length : "le document") : "mise en forme du document";
        const jauge = (pc, fin) => { const s0 = Math.round((Date.now() - t0) / 1000);
          m.className = "msg"; m.innerHTML = `<div class="jauge-l"><span>✨ ${fin ? "Lecture terminée" : esc(etape(pc))} · ${Math.round(pc)} %<small class="petit"> · ${s0} s${fin ? "" : " (environ " + prevu + " s prévues)"}</small></span><div class="jauge"><i style="width:${pc}%"></i></div></div>`; };
        jauge(1); const tic = setInterval(() => { const e = (Date.now() - t0) / 1000; jauge(Math.min(95, 100 * (1 - Math.exp(-e / (prevu * .55))))); }, 400);
        try {
          const j = await api("document-lire", { sorte, fichiers: pages.map(p => ({ type: p.type, contenu64: p.contenu64 })) }).finally(() => clearInterval(tic));
          jauge(100, true); await new Promise(r => setTimeout(r, 350));
          if (!j.proposition) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
          f.fermer(); apres(j.proposition, j, pages.map(p => p.mini || ""));
        } catch (e) { bt.disabled = false; dire(esc(e.message), "err"); } };
    }
    dessiner();
  }
  const salleParNom = n => { const k = nomCle(n || ""); if (!k) return null; return DATA.salles.find(x => nomCle(x.nom) === k) || DATA.salles.find(x => k.includes(nomCle(x.nom)) || nomCle(x.nom).includes(k)) || null; };
  function reglagesConvention(sid0) {
    const c0 = convConf(); let t = { titre: c0.titre, parties: c0.parties, final: c0.final }, l = c0.articles.map(a => Object.assign({}, a)), bd = Object.assign({}, c0.bordereau);
    const BD = [["service", "Service et contact (en tête du bordereau)", "Responsable des salles — mairie de {commune}"], ["adresse", "Adresse", ""], ["telephone", "Téléphone", ""], ["email", "E-mail", ""], ["ordre", "Chèques à l'ordre de", "Régie des salles"], ["signataire", "Signature (fonction, sans nom de personne)", "Le responsable des salles"], ["note", "Nota en bas du bordereau", ""]];
    const pour = a => { const c = (a.cas || []).map(x => (CAS_CONV.find(y => y[0] === x) || [])[1]).filter(Boolean), sl = (a.salles || []).map(x => (DATA.salles.find(y => y.id === x) || {}).nom).filter(Boolean);
      return c.length || sl.length ? [c.join(", "), sl.join(", ")].filter(Boolean).join(" · ") : "tous les types, toutes les salles"; };
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large");
    const lireR = () => { ["titre", "parties", "final"].forEach(k => { const e = q("#cv-" + k); if (e) t[k] = e.value.trim(); }); BD.forEach(([k]) => { const e = q("#bd-" + k); if (e) bd[k] = e.value.trim(); });
      box.querySelectorAll("[data-at]").forEach(e => { l[+e.dataset.at].titre = e.value.trim(); }); box.querySelectorAll("[data-ax]").forEach(e => { l[+e.dataset.ax].texte = e.value.trim(); }); };
    const grandir = ta => { ta.style.height = "auto"; ta.style.height = (ta.scrollHeight + 4) + "px"; };
    // « Voir la convention de » (21/12) : n'affiche que les articles d'une salle et d'un type de demandeur, avec l'aperçu du document.
    let voirS = sid0 || "", voirC = "";
    const visible = a => (!voirS || pourCas(Object.assign({}, a, { cas: [] }), "", voirS)) && (!voirC || !Array.isArray(a.cas) || !a.cas.length || a.cas.includes(voirC));
    const vFictif = (sa, cas) => ({ commune: nomCommune(), salle: sa.nom, lieu: sa.lieu || "", capacite: sa.capacite || "", date: "samedi 14 mars 2027", debut: "18:00", fin: "23:59", horaires: "18:00 – 23:59", objet: "Anniversaire",
      demandeur: "Exemple Dupont", contact: "Exemple Dupont", adresse: "12 rue de l'Exemple", telephone: "06 00 00 00 00", email: "exemple@mail.fr", tarif: "250,00 €", acompte: "75,00 €", solde: "175,00 €", options: "aucune", caution: "500,00 €", reglement: texteReglement(sa.id),
      cas: (CAS_CONV.find(x => x[0] === cas) || [])[2] || "", aujourdhui: "1er mars 2027" });
    // 22/12 : la convention telle qu'elle sortira, modifiable directement (après la lecture du papier, ou « 👁️ Voir et modifier »).
    function editeurConv(info) {
      lireR(); const sa = DATA.salles.find(x => x.id === voirS) || DATA.salles[0] || { nom: "Salle", id: "", capacite: "" }, cas = voirC || "part-hab", v = vFictif(sa, cas);
      const tA = l.find(a => estTitre(a) && pourCas(a, cas, sa.id)), vis = l.map((a, i) => [a, i]).filter(([a]) => !estTitre(a) && pourCas(a, cas, sa.id)).map(([, i]) => i);
      const appliquer = r => { if (tA) tA.texte = r.titre; else t.titre = r.titre; t.parties = r.intro; t.final = r.fin; l = reporterEdit(l, vis, r.blocs, Object.assign({}, voirS ? { salles: [voirS] } : {}, voirC ? { cas: [voirC] } : {})); };
      editeurVisuel({ titre: "Convention · " + sa.nom + " · " + ((CAS_CONV.find(x => x[0] === cas) || [])[1] || ""), info, v, signatures: true,
        enTete: { commune: "Commune de " + nomCommune(), titre: tA ? tA.texte : t.titre, lignes: [["Salle", sa.nom], ["Date", v.date], ["Horaires", v.horaires], ["Utilisateur", v.demandeur]] },
        intro: t.parties, fin: t.final, blocs: vis.map(i => ({ titre: l[i].titre, texte: l[i].texte })).map((b, k) => Object.assign(b, { i: vis[k] })),
        motNouveau: voirS || voirC ? "(pour " + [voirS ? sa.nom : "", voirC ? ((CAS_CONV.find(x => x[0] === voirC) || [])[1] || "") : ""].filter(Boolean).join(", ") + ")" : "(toutes les salles)",
        libelleOk: "💾 Enregistrer ce modèle",
        rendu: async r => pagesConv({ papier: true, logo: await logoEdl(), cachet: await cachetMairie(), court: "Convention", commune: "Commune de " + nomCommune(), titre: remplirConv(r.titre, v).replace(/\s+/g, " ").trim(),
          salle: sa.nom, date: v.date, horaires: v.horaires, demandeur: v.demandeur, options: "", parties: remplirConv(r.intro, v), articles: r.blocs.map(b => ({ titre: b.titre, texte: remplirConv(b.texte, v) })),
          part: "", final: mentionEx(remplirConv(r.fin, v), "papier"), gest: {}, dem: {} }),
        completer: r => { appliquer(r); dessiner(); const b = q('[data-a="lire"]'); if (b) b.click(); },
        enregistrer: r => { appliquer(r); dessiner(); const b = q('[data-a="ok"]'); if (b) b.click(); } });
    }
    async function apercuModele(info) {
      lireR(); const sa = DATA.salles.find(x => x.id === voirS) || DATA.salles[0] || { nom: "Salle", capacite: "" }, cas = voirC || "part-hab";
      const v = { commune: nomCommune(), salle: sa.nom, lieu: sa.lieu || "", capacite: sa.capacite || "", date: "samedi 14 mars 2027", debut: "18:00", fin: "23:59", horaires: "18:00 – 23:59", objet: "Anniversaire",
        demandeur: "Exemple Dupont", contact: "Exemple Dupont", adresse: "12 rue de l'Exemple", telephone: "06 00 00 00 00", email: "exemple@mail.fr", tarif: "250,00 €", acompte: "75,00 €", solde: "175,00 €", options: "aucune", caution: "500,00 €", reglement: texteReglement(sa.id),
        cas: (CAS_CONV.find(x => x[0] === cas) || [])[2] || "", aujourdhui: "1er mars 2027", montrer: true };
      const vus = l.filter(a => pourCas(a, cas, sa.id)), textes = [t.parties, t.final].concat(vus.map(a => a.texte));
      const champs = champsDe(textes), nPoints = textes.join("\n").replace(CHAMP_RE, "").match(RE_POINTS) || [];
      const pages = pagesConv({ papier: true, logo: await logoEdl(), cachet: await cachetMairie(), court: "Convention", commune: "Commune de " + nomCommune(), titre: remplirConv((l.find(a => estTitre(a) && pourCas(a, cas, sa.id)) || { texte: t.titre }).texte, v).replace(/\s+/g, " ").trim(), salle: sa.nom, date: v.date, horaires: v.horaires, demandeur: v.demandeur, options: "",
        parties: remplirConv(t.parties, v), articles: l.filter(a => !estTitre(a) && pourCas(a, cas, sa.id)).map(a => ({ titre: a.titre, texte: remplirConv(a.texte, v) })), part: "", final: remplirConv(t.final, v), gest: {}, dem: {} });
      const g = fenetre(`<h2>${info ? "✅ Document lu" : "👁️"} · ${esc(sa.nom)} · ${esc((CAS_CONV.find(x => x[0] === cas) || [])[1] || "")}</h2>`
        + `<p class="sous">${info ? esc(info.msg) + " Voici le document final, tel qu'il sera pré-rempli (réservation fictive pour l'exemple)." : "Exemple avec une réservation fictive (enregistrez d'abord pour garder vos modifications)."}</p>`
        + encadreChamps(champs, nPoints.length, info && info.remarques)
        + `<div class="e-apercu">${pages.map(c => `<img src="${c.toDataURL("image/jpeg", .75)}" alt="Page">`).join("")}</div>`
        + `<div class="actions">${info ? `<button type="button" class="btn" data-x="1">✏️ Retoucher le texte</button><button type="button" class="btn prim" data-ok="1">💾 Enregistrer ce modèle</button>` : `<button type="button" class="btn" data-x="1">Fermer</button>`}</div>`);
      g.querySelector(".fen").classList.add("large"); g.querySelector("[data-x]").onclick = g.fermer;
      const go = g.querySelector("[data-ok]"); if (go) go.onclick = () => { g.fermer(); const b = q('[data-a="ok"]'); if (b) b.click(); };
    }
    function dessiner(msg, cl) {
      box.innerHTML = `<h2>📄 Modèle de convention</h2><p class="sous">Adaptez le texte à la convention de votre mairie. Il sert pour chaque réservation : pré-rempli, signé sur l'écran ou sur papier, rangé dans le dossier. Le logo est celui de l'état des lieux.</p>`
        + `<p class="petit">Mots remplacés automatiquement : ${CONV_MOTS.map(m => `<b>{${m}}</b>`).join(", ")}. Ce qui n'est pas connu reste en pointillés, à compléter à la main. Un article intitulé <b>Titre du document</b>, coché pour une salle, remplace le titre pour cette salle. <b>{champ:Libellé}</b> crée une case à remplir avant la signature (ex. {champ:Date de l'état des lieux avant}, {champ:Heure de l'état des lieux avant}).</p>`
        + `<div class="explic"><b>Voir la convention de</b><div class="rg-t"><button type="button" class="chip-t${!voirS ? " on" : ""}" data-vs="">Toutes les salles</button>${DATA.salles.map(x => `<button type="button" class="chip-t${voirS === x.id ? " on" : ""}" data-vs="${esc(x.id)}">🏠 ${esc(x.nom)}</button>`).join("")}</div>`
          + `<div class="rg-t"><button type="button" class="chip-t${!voirC ? " on" : ""}" data-vc="">Tous les types</button>${CAS_CONV.map(x => `<button type="button" class="chip-t${voirC === x[0] ? " on" : ""}" data-vc="${x[0]}">${esc(x[1])}</button>`).join("")}</div>`
          + `<div class="e-mode"><button type="button" class="btn" data-a="apercu">✍️ Voir et modifier le document</button>${voirS || voirC ? `<span class="petit" style="align-self:center">${l.filter(visible).length} articles sur ${l.length} affichés</span>` : ""}</div></div>`
        + `<label class="champ"><span>Titre</span><input type="text" id="cv-titre" maxlength="150" value="${esc(t.titre)}"></label>`
        + `<label class="champ"><span>Les parties (en tête)</span><textarea id="cv-parties" maxlength="2000" rows="3">${esc(t.parties)}</textarea></label>`
        + l.map((a, i) => `<div class="cv-a"${visible(a) ? "" : " hidden"}><div class="rg-l"><b>Article ${i + 1}</b><input type="text" data-at="${i}" value="${esc(a.titre)}" maxlength="120" placeholder="Titre de l'article">`
            + `<button type="button" class="pj-x" data-am="${i}|-1" aria-label="Monter"${i ? "" : " disabled"}>↑</button><button type="button" class="pj-x" data-am="${i}|1" aria-label="Descendre"${i < l.length - 1 ? "" : " disabled"}>↓</button><button type="button" class="pj-x" data-ad="${i}" aria-label="Supprimer l'article">✕</button></div>`
            + `<textarea data-ax="${i}" maxlength="3000" rows="2">${esc(a.texte)}</textarea>`
            + `<details class="cv-pour"><summary class="petit">Pour : ${esc(pour(a))}</summary><div class="rg-t">${CAS_CONV.map(x => `<button type="button" class="chip-t${(a.cas || []).includes(x[0]) ? " on" : ""}" data-acas="${i}|${x[0]}">${esc(x[1])}</button>`).join("")}</div>`
            + `<div class="rg-t">${DATA.salles.map(x => `<button type="button" class="chip-t${(a.salles || []).includes(x.id) ? " on" : ""}" data-asal="${i}|${esc(x.id)}">🏠 ${esc(x.nom)}</button>`).join("")}</div><small class="petit">Rien de coché = l'article vaut pour tous.</small></details></div>`).join("")
        + `<button type="button" class="btn" data-a="plus">+ Ajouter un article</button>`
        + `<label class="champ" style="margin-top:12px"><span>Mention avant les signatures</span><textarea id="cv-final" maxlength="1500" rows="2">${esc(t.final)}</textarea></label>`
        + `<details class="cv-bd"><summary><b>📨 Bordereau d'envoi</b> <span class="petit">(accompagne la convention et le règlement)</span></summary>${BD.map(([k, lb, ph]) => `<label class="champ"><span>${esc(lb)}</span>${k === "note" ? `<textarea id="bd-${k}" maxlength="600" rows="2" placeholder="${esc(ph)}">${esc(bd[k] || "")}</textarea>` : `<input type="text" id="bd-${k}" maxlength="150" value="${esc(bd[k] || "")}" placeholder="${esc(ph)}">`}</label>`).join("")}</details>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="lire" title="Photos ou PDF d'une convention papier : Claude la transcrit, vous relisez avant d'enregistrer">📷 Depuis une convention papier</button><button type="button" class="btn" data-a="papier" title="Un seul modèle avec des articles réservés à certains types de demandeurs ou à certaines salles">📋 Conventions par type (modèle papier)</button>${voirS ? `<button type="button" class="btn dang" data-a="retsalle" title="Retire les articles propres à cette salle (ceux partagés avec d'autres salles lui sont seulement retirés) : on peut ensuite la refaire depuis le papier">🗑️ Retirer la convention propre à « ${esc((DATA.salles.find(x => x.id === voirS) || {}).nom || "")} »</button>` : ""}<button type="button" class="btn" data-a="defaut">Revenir au modèle de départ</button><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn prim" data-a="ok">Enregistrer</button></div>`;
      box.querySelectorAll("textarea").forEach(ta => { ta.addEventListener("input", () => grandir(ta)); setTimeout(() => grandir(ta), 0); });
      box.querySelectorAll("[data-ad]").forEach(b => b.onclick = () => { lireR(); l.splice(+b.dataset.ad, 1); dessiner(); });
      box.querySelectorAll("[data-am]").forEach(b => b.onclick = () => { lireR(); const [i, s] = b.dataset.am.split("|").map(Number), j = i + s; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; dessiner(); });
      q('[data-a="plus"]').onclick = () => { lireR(); l.push({ titre: "", texte: "" }); dessiner(); const e = box.querySelector(`[data-at="${l.length - 1}"]`); if (e) e.focus(); };
      const bascule = (arr, v) => arr.includes(v) ? arr.filter(x => x !== v) : arr.concat(v);
      box.querySelectorAll("[data-vs]").forEach(b => b.onclick = () => { lireR(); voirS = b.dataset.vs; dessiner(); });
      box.querySelectorAll("[data-vc]").forEach(b => b.onclick = () => { lireR(); voirC = b.dataset.vc; dessiner(); });
      // 23/12 : repartir de zéro pour une salle (articles propres retirés ; ceux partagés avec d'autres salles lui sont seulement retirés)
      const brs = q('[data-a="retsalle"]'); if (brs) brs.onclick = () => { if (brs.dataset.conf !== "1") { brs.dataset.conf = "1"; brs.textContent = "Confirmer : retirer les articles propres à cette salle"; return; }
        lireR(); const avant = l.length; l = l.map(a => Array.isArray(a.salles) && a.salles.includes(voirS) ? Object.assign({}, a, { salles: a.salles.filter(x => x !== voirS), _ret: true }) : a).filter(a => !(a._ret && !a.salles.length)).map(a => { if (a._ret) { const b = Object.assign({}, a); delete b._ret; return b; } return a; });
        const n = avant - l.length; dessiner("✅ " + n + " article" + (n > 1 ? "s" : "") + " propre" + (n > 1 ? "s" : "") + " à cette salle retiré" + (n > 1 ? "s" : "") + ". Enregistrez pour confirmer, puis refaites-la avec « 📷 Depuis une convention papier ».", "ok"); };
      q('[data-a="apercu"]').onclick = () => editeurConv();
      box.querySelectorAll("[data-acas]").forEach(b => b.onclick = () => { lireR(); const [i, c] = b.dataset.acas.split("|"); l[+i].cas = bascule(l[+i].cas || [], c); if (!l[+i].cas.length) delete l[+i].cas; const o = +i; dessiner(); const d = box.querySelectorAll(".cv-pour")[o]; if (d) d.open = true; });
      box.querySelectorAll("[data-asal]").forEach(b => b.onclick = () => { lireR(); const [i, c] = b.dataset.asal.split("|"); l[+i].salles = bascule(l[+i].salles || [], c); if (!l[+i].salles.length) delete l[+i].salles; const o = +i; dessiner(); const d = box.querySelectorAll(".cv-pour")[o]; if (d) d.open = true; });
      q('[data-a="lire"]').onclick = () => { lireR(); lireDocument("convention", p => {
        // Articles lus ajoutés au modèle, réservés à la salle et au type reconnus (modifiables ensuite dans « Pour : »).
        const sa = salleParNom(p.salle), cas = CAS_CONV.some(x => x[0] === p.cas) ? p.cas : "", arts = (Array.isArray(p.articles) ? p.articles : []).filter(a => a && (a.titre || a.texte));
        const pour = o => Object.assign(o, sa ? { salles: [sa.id] } : {}, cas ? { cas: [cas] } : {});
        if (p.titre && (sa || cas)) l.push(pour({ titre: "Titre du document", texte: String(p.titre).slice(0, 300) }));
        arts.forEach(a => l.push(pour({ titre: String(a.titre || "").replace(/\s*:\s*$/, "").slice(0, 120), texte: String(a.texte || "").slice(0, 3000) })));
        if (!sa && !cas && p.titre) t.titre = String(p.titre).slice(0, 150);
        voirS = sa ? sa.id : ""; voirC = cas;
        const msgL = arts.length + " rubriques lues" + (sa ? " pour « " + sa.nom + " »" : "") + (cas ? " (" + (CAS_CONV.find(x => x[0] === cas) || [])[1] + ")" : "") + ", ajoutées en bas du modèle.";
        dessiner("✅ " + msgL + " Relisez-les, vérifiez « Pour : … » et retirez les anciens articles qui font doublon, puis enregistrez." + (p.remarques ? " Remarques de la lecture : " + p.remarques : ""), "ok");
        editeurConv({ msg: msgL, remarques: p.remarques || "" });
      }); };
      q('[data-a="papier"]').onclick = async () => { lireR(); const b = q('[data-a="papier"]');
        if (b.dataset.conf !== "1") { b.dataset.conf = "1"; b.textContent = "Confirmer : remplacer le modèle actuel"; return; }
        const Mo = await import("./modeles-salles.js"), M = Mo.CONV_MODELE; t = { titre: M.titre, parties: M.parties, final: M.final }; l = Mo.rattacherSalles(M.articles, DATA.salles); bd = Object.assign({}, M.bordereau, bd.ordre ? { ordre: bd.ordre } : {});
        dessiner("Conventions par type chargées (association de la commune gratuite ou payante, extérieure, particulier habitant ou extérieur, petite salle). Vérifiez les articles « Pour : … », puis enregistrez."); };
      q('[data-a="defaut"]').onclick = () => { const M = convModele(); t = { titre: M.titre, parties: M.parties, final: M.final }; l = M.articles.map(a => Object.assign({}, a)); dessiner("Modèle de départ remis : enregistrez pour le garder."); };
      q('[data-a="x"]').onclick = f.fermer;
      q('[data-a="ok"]').onclick = async () => {
        lireR(); l = l.filter(a => a.titre || a.texte); if (!l.length) return dessiner("Gardez au moins un article.", "err");
        try { const j = await api("reglages-dossier", { convention: Object.assign({ articles: l, bordereau: bd }, t), pieces: piecesListe() });
          if (!j.convention) return dessiner("Le serveur n'est pas encore à jour : réessayez un peu plus tard.", "err");
          DATA.reglages = Object.assign({}, DATA.reglages, { convention: j.convention }); f.fermer(); toast("Modèle de convention enregistré."); }
        catch (e) { dessiner(e.message, "err"); }
      };
    }
    dessiner();
  }
  function reglagesDossier() {
    let l = piecesListe().map(p => Object.assign({}, p, { types: (p.types || []).slice(), salles: (p.salles || []).slice() }));
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    function lireR() { box.querySelectorAll("[data-pn]").forEach(e => { const p = l[+e.dataset.pn]; p.nom = e.value.trim(); }); box.querySelectorAll("[data-pd]").forEach(e => { l[+e.dataset.pd].delai = Math.max(0, Math.round(num(e.value))); });
      box.querySelectorAll("[data-pa]").forEach(e => { const v = e.value.trim().slice(0, 240); if (v) l[+e.dataset.pa].aide = v; else delete l[+e.dataset.pa].aide; }); }
    // 22/12 : le bordereau tel qu'il sortira : pièces à retourner (nom, délai, consigne) modifiables sur la page + aperçu final.
    function editeurPieces(info) {
      lireR(); const g0 = fenetre(""), bx = g0.querySelector(".fen"); bx.classList.add("large");
      const ligne = (p, i) => `<div class="ep-l" data-i="${i}"><span class="ep-nom" data-edit="1" data-ph="Nom de la pièce">${esc(p.nom || "")}</span><span class="ep-d">J-<span class="ep-dl" data-edit="1" data-ph="7">${esc(String(p.delai != null ? p.delai : 7))}</span></span><button type="button" class="pj-x ep-x" aria-label="Retirer">✕</button>`
        + `<span class="ep-aide" data-edit="1" data-ph="Consigne pour le demandeur (facultatif)">${esc(p.aide || "")}</span></div>`;
      const lireE = () => [...bx.querySelectorAll(".ep-l")].map(x => { const i = +x.dataset.i, nom = texteEdit(x.querySelector(".ep-nom")).replace(/\s+/g, " ").trim().slice(0, 80), d = parseInt(texteEdit(x.querySelector(".ep-dl")), 10), aide = texteEdit(x.querySelector(".ep-aide")).replace(/\s+/g, " ").trim().slice(0, 240);
        const b = i >= 0 ? Object.assign({}, l[i]) : { id: "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), types: [], salles: [] };
        b.nom = nom; b.delai = Number.isFinite(d) ? Math.max(0, Math.min(90, d)) : 7; if (aide) b.aide = aide; else delete b.aide; return b; }).filter(b => b.nom);
      const bd = convConf().bordereau || {};
      bx.innerHTML = `<h2>${info ? "✅ " : "✍️ "}Bordereau d'envoi</h2><p class="sous">${info ? esc(info.msg) + " " : ""}Voici les pièces à retourner telles qu'elles figurent sur le bordereau : touchez un texte pour le modifier. J-7 = à fournir 7 jours avant la réservation.</p>`
        + (info && info.remarques ? `<p class="msg">🔎 Remarques de la lecture : ${esc(info.remarques)}</p>` : "")
        + `<div class="ed-vue" role="tablist"><button type="button" role="tab" class="on" data-vue="edit">✍️ Modifier le texte</button><button type="button" role="tab" data-vue="final">👁️ Aperçu du document final</button></div>`
        + `<div class="ed-final" hidden><p class="petit">Le bordereau tel qu'il sera imprimé ou envoyé (exemple fictif ; chaque dossier ne reprend que les pièces de sa salle et de son type de demandeur).</p><div class="e-apercu ed-pages"></div><div class="e-mode"><button type="button" class="btn" data-a="impf">🖨️ Imprimer cet aperçu</button></div></div>`
        + `<div class="ed-zone"><div class="ed-feuille"><div class="ed-tete"><div class="ed-com">Commune de ${esc(nomCommune())}</div><div class="petit">${esc([bd.service, bd.adresse, bd.telephone, bd.email].filter(Boolean).join(" · ") || "Coordonnées : Paramètres → Convention → bordereau")}</div><div class="ed-titre">Bordereau d'envoi</div></div>`
          + `<p><b>Pièces à nous retourner</b></p><div class="ep-ls">${l.map(ligne).join("")}</div><button type="button" class="btn ed-plus" data-a="plusp">+ Ajouter une pièce</button> <button type="button" class="btn ed-plus" data-a="compl">📷 Compléter avec une page oubliée</button></div></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">${info ? "✏️ Retoucher dans la liste" : "Fermer sans garder"}</button><button type="button" class="btn prim" data-a="ok">💾 Enregistrer</button></div>`;
      const brancherE = r => {
        r.querySelectorAll("[data-edit]").forEach(el => {
          el.addEventListener("click", ev => { if (el.isContentEditable) return; el.contentEditable = "true"; el.focus(); const rg = document.caretRangeFromPoint ? document.caretRangeFromPoint(ev.clientX, ev.clientY) : null; if (rg && el.contains(rg.startContainer)) { const s0 = getSelection(); s0.removeAllRanges(); s0.addRange(rg); } });
          el.addEventListener("blur", () => { el.contentEditable = "false"; });
          el.addEventListener("paste", ev => { ev.preventDefault(); document.execCommand("insertText", false, (ev.clipboardData || window.clipboardData).getData("text/plain")); });
          el.addEventListener("keydown", ev => { if (ev.key === "Enter") ev.preventDefault(); });
        });
        r.querySelectorAll(".ep-x").forEach(b => b.onclick = () => b.closest(".ep-l").remove());
      };
      brancherE(bx);
      bx.querySelector('[data-a="compl"]').onclick = () => { l = lireE(); g0.fermer(); dessiner(); const b = q('[data-a="lire"]'); if (b) b.click(); };
      bx.querySelector('[data-a="plusp"]').onclick = () => { const d = document.createElement("div"); d.innerHTML = ligne({ nom: "", delai: 7 }, -1); const n = d.firstChild; bx.querySelector(".ep-ls").appendChild(n); brancherE(n); const s = n.querySelector(".ep-nom"); s.contentEditable = "true"; s.focus(); };
      let pagesF = [];
      bx.querySelectorAll("[data-vue]").forEach(b => b.onclick = async () => {
        bx.querySelectorAll("[data-vue]").forEach(x => x.classList.toggle("on", x === b)); const fin = b.dataset.vue === "final";
        bx.querySelector(".ed-zone").hidden = fin; bx.querySelector(".ed-final").hidden = !fin; if (!fin) return;
        const z = bx.querySelector(".ed-pages"); z.innerHTML = `<p class="petit">⏳ Préparation de l'aperçu…</p>`;
        try { const sa = DATA.salles[0] || { id: "" }, jour = "2027-03-14", r = { qui: "Exemple Dupont", salle: sa.id, date: jour };
          const ps = lireE().map(p => ({ id: p.id, nom: p.nom, ok: false, du: iso(ajJ(deIso(jour), -(p.delai || 0))) }));
          pagesF = pagesBordereau(await donneesBordereau(r, { contact: "Exemple Dupont", adresse: "12 rue de l'Exemple" }, ps));
          z.innerHTML = pagesF.map(c => `<img src="${c.toDataURL("image/jpeg", .8)}" alt="Page du document">`).join("");
        } catch (e) { z.innerHTML = `<p class="msg err">${esc(e.message)}</p>`; } });
      bx.querySelector('[data-a="impf"]').onclick = () => { if (pagesF.length) imprimerPages(pagesF); };
      bx.querySelector('[data-a="x"]').onclick = () => g0.fermer();
      bx.querySelector('[data-a="ok"]').onclick = () => { l = lireE(); g0.fermer(); dessiner(); const b = q('[data-a="ok"]'); if (b) b.click(); };
    }
    function dessiner(msg, cl) {
      box.innerHTML = `<h2>📋 Pièces à fournir</h2>`
        + `<p class="sous">Appliquées aux dossiers selon le type de demandeur. Une pièce ajoutée vaut pour les dossiers ouverts ensuite ; dans un dossier, on peut aussi retirer une pièce ou en ajouter une ponctuelle.</p>`
        + l.map((p, i) => `<div class="rg-p"><div class="rg-l"><input type="text" data-pn="${i}" value="${esc(p.nom)}" maxlength="80" placeholder="Nom de la pièce"><label class="rg-d">J-<input type="number" min="0" max="365" data-pd="${i}" value="${esc(p.delai)}"></label><button type="button" class="pj-x" data-px="${i}" aria-label="Retirer ${esc(p.nom)}">✕</button></div>`
          + `<input type="text" class="rg-aide" data-pa="${i}" value="${esc(p.aide || "")}" maxlength="240" placeholder="Consigne pour le demandeur sur sa page de dépôt (facultatif)">`
          + `<div class="rg-t">${TYPES.map(t => `<button type="button" class="chip-t${!p.types.length || p.types.includes(t[0]) ? " on" : ""}" data-pt="${i}" data-t="${t[0]}">${t[1]}</button>`).join("")}${p.id === "assurance" ? `<small>reçue d'office si le contact a une assurance valable</small>` : ""}</div>`
          + (DATA.salles.length > 1 ? `<div class="rg-t">${DATA.salles.map(x => `<button type="button" class="chip-t${!p.salles.length || p.salles.includes(x.id) ? " on" : ""}" data-psal="${i}" data-s="${esc(x.id)}">🏠 ${esc(x.nom)}</button>`).join("")}</div>` : "") + `</div>`).join("")
        + `<button type="button" class="btn" data-a="plus">+ Ajouter une pièce</button>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="lire" hidden>📷</button><button type="button" class="btn" data-a="visuel" hidden>✍️</button><button type="button" class="btn" data-a="papier">📋 Pièces du bordereau papier</button><button type="button" class="btn" data-a="defaut">Revenir à la liste de départ</button><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn prim" data-a="ok">Enregistrer</button></div>`;
      box.querySelectorAll("[data-px]").forEach(b => b.onclick = () => { lireR(); l.splice(+b.dataset.px, 1); dessiner(); });
      box.querySelectorAll("[data-pt]").forEach(b => b.onclick = () => {
        lireR(); const p = l[+b.dataset.pt], t = b.dataset.t; if (!p.types.length) p.types = TYPES.map(x => x[0]);
        p.types = p.types.includes(t) ? p.types.filter(x => x !== t) : p.types.concat(t); if (p.types.length === TYPES.length) p.types = []; dessiner();
      });
      box.querySelectorAll("[data-psal]").forEach(b => b.onclick = () => {   // pièce propre à certaines salles (caution 1 000 € ou 500 €…) ; toutes cochées = toutes les salles
        lireR(); const p = l[+b.dataset.psal], t = b.dataset.s; if (!p.salles.length) p.salles = DATA.salles.map(x => x.id);
        p.salles = p.salles.includes(t) ? p.salles.filter(x => x !== t) : p.salles.concat(t); if (p.salles.length === DATA.salles.length || !p.salles.length) p.salles = []; dessiner();
      });
      q('[data-a="lire"]').onclick = () => { lireR(); lireDocument("pieces", p => {
        const sa = salleParNom(p.salle), ty = TYPES.map(x => x[0]);
        const nv = (Array.isArray(p.pieces) ? p.pieces : []).filter(x => x && x.nom).map((x, i) => ({ id: "p" + Date.now().toString(36) + i, nom: String(x.nom).slice(0, 80), types: (Array.isArray(x.types) ? x.types : []).filter(t => ty.includes(t)), salles: sa && DATA.salles.length > 1 ? [sa.id] : [], delai: Math.max(0, Math.min(365, Math.round(Number(x.delai) || 0))) }));
        l = l.concat(nv); dessiner("✅ " + nv.length + " pièces lues" + (sa ? " pour « " + sa.nom + " »" : "") + ", ajoutées en bas. Retirez celles qui font doublon, puis enregistrez." + (p.bordereau && (p.bordereau.adresse || p.bordereau.ordre) ? " Coordonnées du bordereau lues (à reporter dans Modèle de convention → Bordereau d'envoi) : " + [p.bordereau.service, p.bordereau.adresse, p.bordereau.telephone, p.bordereau.email, p.bordereau.ordre ? "chèques à l'ordre de " + p.bordereau.ordre : ""].filter(Boolean).join(" · ") : ""));
        editeurPieces({ msg: nv.length + " pièces lues" + (sa ? " pour « " + sa.nom + " »" : "") + ", ajoutées en bas.", remarques: p.remarques || "" });
      }); };
      q('[data-a="visuel"]').onclick = () => editeurPieces();
      q('[data-a="papier"]').onclick = async () => { lireR(); const b = q('[data-a="papier"]'); if (b.dataset.conf !== "1") { b.dataset.conf = "1"; b.textContent = "Confirmer : remplacer la liste"; return; }
        const Mo = await import("./modeles-salles.js"); l = Mo.PIECES_MODELE.map(p => Object.assign({}, p, { types: p.types.slice(), salles: [] }));
        dessiner("Pièces du bordereau papier chargées. Pour une caution différente selon la salle, dupliquez « Chèque de caution » (ex. 1 000 € et 500 €) et cochez les salles. Enregistrez pour garder."); };
      q('[data-a="plus"]').onclick = () => { lireR(); l.push({ id: "p" + Date.now().toString(36), nom: "", types: [], salles: [], delai: 7 }); dessiner(); const e = box.querySelector(`[data-pn="${l.length - 1}"]`); if (e) e.focus(); };
      q('[data-a="defaut"]').onclick = () => { l = piecesModele().map(p => Object.assign({}, p, { types: (p.types || []).slice(), salles: [] })); dessiner("Liste de départ remise : enregistrez pour la garder."); };
      q('[data-a="x"]').onclick = f.fermer;
      q('[data-a="ok"]').onclick = async () => {
        lireR(); l = l.filter(p => p.nom).map(p => { const o = Object.assign({}, p); if (!o.salles || !o.salles.length) delete o.salles; return o; });
        try {
          const j = await api("reglages-dossier", { pieces: l }); DATA.reglages = Object.assign({}, DATA.reglages, { pieces: j.pieces });
          f.fermer(); toast("Pièces à fournir enregistrées."); charger(true); }
        catch (e) { dessiner(e.message, "err"); }
      };
    }
    dessiner();
  }

  /* ── RGPD : droit à l'effacement d'un contact, sur sa demande ──
     Protégé par le code d'un gestionnaire et le mot SUPPRIMER. Deux niveaux : anonymiser (réservations gardées pour les bilans)
     ou tout supprimer. Chaque effacement est noté (date, qui, niveau), sans donnée personnelle. */
  function rgpd(d, apres) {
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    let niveau = "anonymiser";
    const n = (TOUT || DATA.reservations).filter(r => !annulee(r) && (r.demandeur === d.id || nomCle(r.qui) === nomCle(d.nom))).length;
    function dessiner(msg, cl) {
      box.innerHTML = `<h2>🛡️ Effacer les données de « ${esc(d.nom)} »</h2>`
        + `<p class="sous">À la demande de la personne (droit à l'effacement, RGPD). ${n} réservation${n > 1 ? "s" : ""} à ce nom.</p>`
        + `<div class="e-mode" style="flex-direction:column;align-items:stretch">`
        + `<button type="button" class="rg-choix${niveau === "anonymiser" ? " on" : ""}" data-n="anonymiser"><b>Anonymiser</b><br><small>Le nom devient « Anonyme … » ; coordonnées, notes, signatures, noms dans les documents et pièces jointes sont retirés. Les réservations restent (dates, salle, montants) pour les bilans.</small></button>`
        + `<button type="button" class="rg-choix${niveau === "tout" ? " on" : ""}" data-n="tout"><b>Tout supprimer</b><br><small>Le contact et toutes ses réservations disparaissent de l'appli, y compris des bilans.</small></button></div>`
        + `<p class="avert">⚠️ Irréversible. Avant d'effacer, vérifiez que la mairie n'a pas l'obligation de garder certains documents (comptabilité, conventions, archives publiques) : en cas de doute, choisissez « Anonymiser » ou demandez à votre secrétariat.</p>`
        + `<label class="champ"><span>Votre code d'accès de gestionnaire</span><input type="password" id="g-code" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>`
        + `<label class="champ"><span>Tapez SUPPRIMER pour confirmer</span><input type="text" id="g-mot" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="SUPPRIMER"></label>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn dang" data-a="ok">${niveau === "tout" ? "Tout supprimer" : "Anonymiser"}</button></div>`;
      box.querySelectorAll("[data-n]").forEach(b => b.onclick = () => { const c = q("#g-code").value, m = q("#g-mot").value; niveau = b.dataset.n; dessiner(); q("#g-code").value = c; q("#g-mot").value = m; });
      q('[data-a="x"]').onclick = f.fermer;
      q('[data-a="ok"]').onclick = async () => {
        const mot = q("#g-mot").value.trim(); if (mot !== "SUPPRIMER") return dessiner("Tapez SUPPRIMER en majuscules.", "err");
        const b = q('[data-a="ok"]'); b.disabled = true;
        try {
          const j = await api("rgpd", { demandeur: d.id, niveau, codeConfirmation: q("#g-code").value.trim(), confirmation: mot });
          f.fermer(); if (apres) apres();
          toast(j.niveau === "tout" ? "Contact et " + j.reservations + " réservation(s) supprimés." : "Contact anonymisé (" + j.nom + "), " + j.reservations + " réservation(s) gardée(s) sans données personnelles.");
          TOUT_T = 0; await charger(true); chargerTout().catch(() => {}); rendre();
        } catch (e) { b.disabled = false; dessiner(e.message, "err"); }
      };
    }
    dessiner();
  }

  /* ── Complétion des e-mails : chaque champ e-mail (y compris dans les fenêtres ouvertes ensuite) propose les adresses connues :
        contacts, alertes, adresses déjà saisies sur cet appareil. Une adresse valide saisie est retenue. ── */
  const MAILS_CLE = "salles-mails";
  const mailsVus = () => { try { return JSON.parse(localStorage.getItem(MAILS_CLE) || "[]"); } catch { return []; } };
  const MAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i;
  function listeMails() {
    let dl = document.getElementById("mails-connus");
    if (!dl) { dl = document.createElement("datalist"); dl.id = "mails-connus"; document.body.appendChild(dl); }
    const D = (typeof DATA !== "undefined" && DATA) || {}, rg = D.reglages || {}, dm = rg.demandes || {};
    const l = [].concat(mailsVus(), (D.demandeurs || []).map(d => d.email), [(rg.alertes || {}).email, dm.alerte], Array.isArray(dm._alertes) ? dm._alertes : [],
      (D.demandes || []).map(r => ((() => { try { return (JSON.parse(r.dossier || "{}").demande || {}).email; } catch { return ""; } })())))
      .map(x => String(x || "").trim().toLowerCase()).filter(x => MAIL_RE.test(x));
    dl.innerHTML = [...new Set(l)].sort().map(x => `<option value="${esc(x)}">`).join("");
  }
  function brancherMail(i) {
    if (i.dataset.mailOk) return; i.dataset.mailOk = "1";
    i.setAttribute("list", "mails-connus"); if (!i.getAttribute("autocomplete")) i.setAttribute("autocomplete", "email");
    i.addEventListener("focus", listeMails);
    i.addEventListener("change", () => { const v = i.value.trim().toLowerCase(); if (!MAIL_RE.test(v)) return;
      try { localStorage.setItem(MAILS_CLE, JSON.stringify([v].concat(mailsVus().filter(x => x !== v)).slice(0, 60))); } catch {} });
  }
  const brancherMails = racine => (racine.querySelectorAll ? racine.querySelectorAll('input[type="email"], input[data-mail]') : []).forEach(brancherMail);
  try { brancherMails(document); new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) brancherMails(n); }))).observe(document.body, { childList: true, subtree: true }); } catch {}

  /* ── Bulles d'aide : chaque bouton sans « title » reçoit une explication au survol (dictionnaire par texte du bouton),
        y compris dans les fenêtres ouvertes ensuite. À enrichir à chaque nouveauté. ── */
  const AIDES = [
    [/^Planning$/, "Les réservations jour par jour, semaine ou mois"],
    [/^Salles$/, "La liste des salles : description, capacité, photo, tarifs, salle louable ou non"],
    [/^Contacts$/, "Les demandeurs (associations, particuliers…) : coordonnées, assurance, historique"],
    [/^Dossiers$/, "Le suivi des dossiers de réservation : pièces reçues, convention, état des lieux"],
    [/^Bilan$/, "Occupation des salles et valeur locative sur la période"],
    [/^Aujourd'hui$/, "Revenir à la date du jour"],
    [/^Jour$/, "Voir une journée"], [/^Semaine/, "Voir une semaine"], [/^Mois$/, "Voir un mois entier"],
    [/^Installer$/, "Installer l'appli sur cet appareil (icône sur l'écran d'accueil)"],
    [/^Plus tard$/, "Ne pas installer maintenant"],
    [/^Entrer$/, "Se connecter avec le code reçu de la mairie"],
    [/^Changer de code$/, "Se déconnecter pour entrer un autre code"],
    [/Imprimer pré-rempli/, "Imprimer le document avec les informations de la réservation déjà remplies"],
    [/Imprimer/, "Imprimer ou enregistrer en PDF"],
    [/Envoyer à signer/, "Envoyer la convention au demandeur par e-mail, pour signature"],
    [/Attestation/, "Produire l'attestation de la réservation"],
    [/Copier le lien/, "Copier l'adresse dans le presse-papiers"],
    [/Modèle de départ|Revenir au modèle de départ/, "Remettre le texte proposé au départ (vos modifications sont perdues)"],
    [/Revenir à la liste de départ/, "Remettre la liste proposée au départ (vos modifications sont perdues)"],
    [/Lien de dépôt des pièces/, "Lien personnel à envoyer au demandeur : il y dépose ses pièces (assurance, statuts…) sans code"],
    [/Envoyer le dossier complet/, "Envoyer par e-mail toutes les pièces du dossier en une fois"],
    [/^✉️ Envoyer par e-mail$/, "Envoyer ce document par e-mail"],
    [/^✉️ Envoyer$|^Envoyer$/, "Envoyer l'e-mail"],
    [/Créer le contact/, "Créer une fiche contact avec ces coordonnées"],
    [/Ouvrir le contact/, "Ouvrir la fiche du contact"],
    [/Gantt/, "Voir le déroulé du dossier sur une frise"],
    [/Agrandir/, "Afficher en plein écran"],
    [/^✏️ Modifier$/, "Modifier cette réservation"],
    [/Nouveau lien/, "Créer un nouveau lien : l'ancien ne fonctionnera plus"],
    [/^Accepter$|^✅ Accepter$/, "Accepter la demande : elle devient une réservation (option ou confirmée), le demandeur est prévenu par e-mail"],
    [/^Refuser$|^✖ Refuser$/, "Refuser la demande : elle est annulée, le demandeur reçoit le motif par e-mail"],
    [/^Anonymiser$/, "Remplacer le nom et les coordonnées par « anonyme » en gardant les réservations pour les statistiques"],
    [/^Tout supprimer$/, "Effacer le contact et ses données personnelles (RGPD)"],
    [/^Réserver$/, "Enregistrer la nouvelle réservation"],
    [/^Ajouter la salle$/, "Créer la salle"],
    [/^Enregistrer$/, "Enregistrer les modifications"],
    [/Valider et ranger/, "Valider la pièce et la ranger dans le dossier de la réservation"],
    [/^✅ Valider$/, "Valider"],
    [/Ajouter une option/, "Ajouter une option payante ou un équipement"],
    [/Voir la page/, "Ouvrir la page telle que le demandeur la voit"],
    [/^Partager$/, "Partager le dossier Drive avec une personne"],
    [/Voir au planning|^Voir le planning$/, "Aller au jour de cette réservation dans le planning"],
    [/Ajouter un article/, "Ajouter une ligne"], [/Ajouter un point/, "Ajouter un point à vérifier"], [/Ajouter une pièce/, "Ajouter une pièce demandée au dossier"],
    [/Supprimer la sélection/, "Supprimer les éléments cochés et mettre leurs pièces jointes à la corbeille (une confirmation est demandée)"],
    [/^Afficher$/, "Afficher la liste"], [/^Tout cocher$/, "Cocher tous les éléments affichés"], [/^Tout décocher$/, "Tout décocher"],
    [/Réglages des demandes/, "Ouvrir ou fermer les demandes en ligne, salles proposées, e-mails au demandeur"],
    [/RGPD/, "Effacer ou anonymiser les données personnelles de ce contact (droit à l'effacement)"],
    [/^Retirer$/, "Retirer cet élément"],
    [/^Oui, supprimer$/, "Confirmer la suppression : elle est définitive"],
    [/^Supprimer la série$/, "Supprimer toutes les séances de cette réservation répétée"],
    [/^Supprimer$/, "Supprimer (une confirmation est demandée)"],
    [/^Retirer le /, "Retirer seulement cette séance de la série (les autres restent)"],
    [/^Voir les dossiers$|^Voir le dossier$/, "Ouvrir le dossier de réservation"],
    [/voir/i, "Ouvrir le document"],
    [/^Annuler$/, "Fermer sans enregistrer"], [/^Fermer$|^✕$/, "Fermer"],
    [/^↑$/, "Monter"], [/^↓$/, "Descendre"],
  ];
  const aider = racine => (racine.querySelectorAll ? racine.querySelectorAll("button:not([title]),a.btn:not([title])") : []).forEach(b => {
    const t = (b.textContent || "").replace(/\s+/g, " ").trim(); if (!t) return;
    const a = AIDES.find(x => x[0].test(t)); if (a) b.title = a[1];
  });
  try { aider(document); new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) aider(n); }))).observe(document.body, { childList: true, subtree: true }); } catch {}

  /* ── 🧹 Ménage des essais (code administrateur) : écran commun avec l'agenda, chargé à la demande (menage.js) ── */
  function ouvrirMenage() {
    const go = () => window.PavMenage.ouvrir({ type: "salles", api, esc, ouvrirFen: () => { const f = fenetre(""); return { f, box: f.querySelector(".fen") }; }, apres: () => charger(true) });
    if (window.PavMenage) return go();
    const sc = document.createElement("script"); sc.src = "menage.js?v=" + encodeURIComponent(Date.now()); sc.onload = go; sc.onerror = () => toast("Écran de ménage indisponible : rechargez l'appli."); document.body.appendChild(sc);
  }
  /* ── 📨 Demandes en ligne : page publique demande.html → réservations « demande » à accepter ou refuser ── */
  const PAGE_DEMANDE = () => location.origin + location.pathname.replace(/[^/]*$/, "") + "demande.html";
  const DEM_DEFAUTS = {
    accuse: { objet: "Votre demande de réservation — {salle} le {date}", texte: "" },
    accepte: { objet: "Réservation acceptée — {salle} le {date}", texte: "" },
    refuse: { objet: "Votre demande de réservation — {salle} le {date}", texte: "" } };
  const demConf = () => { const c = (DATA.reglages || {}).demandes || {}, df = c._defauts || DEM_DEFAUTS, m = c.mails || {};
    const mails = {}; Object.keys(df).forEach(k => { mails[k] = { objet: (m[k] || {}).objet || df[k].objet, texte: (m[k] || {}).texte || df[k].texte }; });
    return { actif: c.actif === true, calendrier: c.calendrier !== false, salles: Array.isArray(c.salles) ? c.salles : [], grisees: Array.isArray(c.grisees) ? c.grisees : [], delai: c.delai == null ? 7 : +c.delai, horizon: +c.horizon || 12, association: c.association !== false, personnes: c.personnes !== false,
      reglement: c.reglement || "", accueil: c.accueil || "", alerte: c.alerte || "", copie: (Array.isArray(c.copie) ? c.copie : []).join(", "), mails, defauts: df }; };
  const infoDem = r => { try { return (JSON.parse(r.dossier || "{}") || {}).demande || null; } catch { return null; } };
  const remplirDem = (t, v) => String(t || "").replace(/\{(\w+)\}/g, (m, k) => v[k] !== undefined ? String(v[k]) : m).replace(/\b([Mm]airie|[Cc]ommune) de ([AEIOUYÉÈÊÂÎÔH])/g, "$1 d'$2").replace(/\n{3,}/g, "\n\n").trim();
  const frLong = d => fr(deIso(d), { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const demandesEnAttente = () => (DATA.demandes || []).filter(r => r.statut === "demande");
  function majDemandes() {
    const b = $("b-demandes"); if (!b) return;
    const n = demandesEnAttente().length;
    // Le bandeau orange suffit : le bouton de l'en-tête reste caché (doublon)
    b.hidden = true; const vis = gestion() && n > 0; b.textContent = "📨 " + n + " demande" + (n > 1 ? "s" : "");
    b.title = n + " demande" + (n > 1 ? "s" : "") + " de réservation en ligne à traiter";
    // Bandeau d'alerte bien visible sous l'en-tête, et pastille sur l'icône de l'appli installée
    const a = $("alerte-dem");
    if (a) {
      a.hidden = !vis;
      if (!a.hidden) {
        const l = demandesEnAttente().slice().sort((x, y) => (x.date + x.debut).localeCompare(y.date + y.debut));
        const nc = l.filter(x => x.conflit).length;
        const ligneD = x => `<li><b>${esc(x.qui)}</b> — ${esc(salle(x.salle).nom || "")}, ${esc(fr(deIso(x.date), { weekday: "short", day: "numeric", month: "short" }))} ${esc(x.debut)}–${esc(x.fin)}${x.conflit ? ` <span class="pris">⛔ créneau déjà pris (${esc(x.conflit.qui)})</span>` : ""}</li>`;
        a.classList.toggle("conflit", nc > 0);
        a.innerHTML = `<span class="ic" aria-hidden="true">📨</span><span><b>${n} demande${n > 1 ? "s" : ""} de réservation en ligne à traiter</b>`
          + `<ul class="alerte-l">${l.slice(0, 3).map(ligneD).join("")}${n > 3 ? `<li>… et ${n - 3} autre${n > 4 ? "s" : ""}</li>` : ""}</ul></span><span class="va">Voir et répondre</span>`;
        a.title = "Ouvrir la liste des demandes reçues par la page publique, pour les accepter ou les refuser";
      }
    }
    try { if (navigator.setAppBadge) { if (n && gestion()) navigator.setAppBadge(n); else navigator.clearAppBadge(); } } catch {}
  }
  // Décisions prises pendant cette session : compte rendu affiché en tête de la liste des demandes, avec la suite à faire
  const DEM_FAIT = [];
  function compteRendu(x) {
    const s = salle(x.r.salle), quand = esc(maj(frLong(x.r.date))) + ", " + esc(x.r.debut) + "–" + esc(x.r.fin === "24:00" ? "minuit" : x.r.fin);
    const fait = [];
    if (x.accepter) fait.push(x.statut === "confirmee" ? "La réservation est <b>confirmée</b> dans le planning." : "La réservation est <b>pré-réservée</b> dans le planning : le dossier reste à compléter.");
    else fait.push("La demande est <b>annulée</b> : le créneau est libéré dans le planning." + (x.mot ? " Motif noté sur la réservation." : ""));
    fait.push(x.prevenu ? `E-mail ${x.accepter ? "d'acceptation" : "de refus"} envoyé à <b>${esc(x.prevenu)}</b>${x.mot ? ", avec votre " + (x.accepter ? "message" : "motif") : ""}.` : "Aucun e-mail envoyé.");
    if (x.depot) fait.push("Liste des pièces et <b>lien de dépôt</b> joints à l'e-mail : les documents arriveront dans le dossier, « à vérifier ».");
    if (x.tel) fait.push("Appel téléphonique noté sur la réservation.");
    if (x.note) fait.push("Note interne enregistrée : « " + esc(x.note) + " ».");
    if (x.fiche === "creee") fait.push("Fiche contact <b>créée</b> pour " + esc(x.r.qui) + " (onglet Contacts).");
    if (x.fiche === "existante") fait.push("Rattachée à la fiche contact de " + esc(x.r.qui) + " (créée à la demande, ou déjà connue).");
    if (x.fiche === "supprimee") fait.push("Fiche contact créée à la demande : <b>supprimée</b> (demande refusée).");
    const suite = x.accepter ? [
      x.depot ? "Vérifier les pièces quand elles arrivent (bandeau jaune « document déposé »)." : "Envoyer au demandeur le <b>lien de dépôt des pièces</b> (attestation d'assurance…) : bouton « 🔗 Lien de dépôt des pièces » dans la réservation.",
      x.conv ? "Relire la convention ouverte et l'envoyer à signer." : "Préparer et envoyer la <b>convention</b> à signer, depuis la réservation.",
      x.statut === "confirmee" ? "Le jour venu : remise des clés et état des lieux." : "Une fois le dossier complet, passer la réservation en « confirmée »."
    ] : ["Rien d'autre à faire. Si vous avez proposé une autre date, le demandeur refera une demande en ligne, ou vous pouvez créer la réservation vous-même."];
    return `<div class="dem-fait ${x.accepter ? "ok" : "non"}"><b>${x.accepter ? "✅ Demande acceptée" : "✖ Demande refusée"} — ${esc(x.r.qui)}</b>`
      + `<p class="petit">${esc(s.nom || "")} · ${quand}</p><p><b>Ce qui a été fait</b></p><ul>${fait.map(t => "<li>" + t + "</li>").join("")}</ul>`
      + `<p><b>Et maintenant</b></p><ul>${suite.map(t => "<li>" + t + "</li>").join("")}</ul>`
      + `<div class="actions">${x.accepter ? `<button type="button" class="btn prim" data-fres="${esc(x.r.id)}" title="Ouvrir la réservation : dossier, lien de dépôt des pièces, convention">📂 Ouvrir la réservation</button>` : ""}<button type="button" class="btn" data-fplan="${esc(x.r.date)}" title="Aller au jour de la réservation dans le planning">📅 Voir au planning</button><button type="button" class="btn" data-fok="${esc(x.r.id)}" title="Retirer ce compte rendu">C'est noté</button></div></div>`;
  }
  function listeDemandes() {
    const f = fenetre(""), box = f.querySelector(".fen"); box.classList.add("large");
    function dessiner() {
      const l = demandesEnAttente().slice().sort((a, b) => (a.date + a.debut).localeCompare(b.date + b.debut));
      box.innerHTML = `<h2>📨 Demandes en ligne</h2><p class="sous">Reçues par la page de demande de la commune. Une demande n'est pas une réservation tant que vous ne l'avez pas acceptée ; le demandeur reçoit votre réponse par e-mail.</p>`
        + DEM_FAIT.map(compteRendu).join("")
        + (l.length ? (DEM_FAIT.length ? `<h3 class="sec">Demandes encore à traiter</h3>` : "") + l.map(r => { const d = infoDem(r) || {}, s = salle(r.salle);
            const croise = r.conflit || DATA.reservations.find(o => o.id !== r.id && o.salle === r.salle && o.date === r.date && o.statut !== "annulee" && o.debut < r.fin && o.fin > r.debut);
            return `<div class="dem-c${croise ? " conflit" : ""}"><div class="dem-t"><b>${esc(r.qui)}</b><span class="badge">${esc(s.nom)}</span></div>`
              + `<p>${esc(maj(frLong(r.date)))}, ${esc(r.debut)}–${esc(r.fin === "24:00" ? "minuit" : r.fin)} · ${esc(r.objet)}</p>`
              + `<p class="petit">${[d.nom && d.nom !== r.qui ? d.nom : "", d.telephone ? `<a href="tel:${esc(d.telephone.replace(/[^0-9+]/g, ""))}">${esc(d.telephone)}</a>` : "", d.email ? `<a href="mailto:${esc(d.email)}">${esc(d.email)}</a>` : "", d.personnes ? esc(d.personnes) + " personnes" : "", d.recu ? "reçue le " + esc(fr(new Date(d.recu), { day: "numeric", month: "short" })) : ""].filter(Boolean).join(" · ")}</p>`
              + (d.message ? `<p class="dem-m">${esc(d.message)}</p>` : "")
              + (croise ? `<div class="dem-conflit"><b>⛔ Créneau déjà pris</b> par « ${esc(croise.qui)} » de ${esc(croise.debut)} à ${esc(croise.fin)}${croise.statut === "demande" ? " (autre demande en attente)" : ""}.<br>Le demandeur n'en sait rien. Deux possibilités : <b>refuser</b> en lui proposant une autre date dans le message, ou <b>déplacer l'autre réservation</b> puis accepter.</div>` : "")
              + `<div class="actions"><button type="button" class="btn" data-voir="${esc(r.id)}">Voir le planning</button><button type="button" class="btn" data-ref="${esc(r.id)}">✖ Refuser</button><button type="button" class="btn prim" data-acc="${esc(r.id)}">✅ Accepter</button></div></div>`; }).join("")
          : `<p class="vide">${DEM_FAIT.length ? "✔ Plus aucune demande en attente : tout est traité." : "Aucune demande en attente."}</p>`)
        + `<div class="actions"><button type="button" class="btn" data-a="reglages">⚙️ Réglages des demandes</button><button type="button" class="btn" data-a="x">Fermer</button></div>`;
      box.querySelector('[data-a="x"]').onclick = f.fermer;
      box.querySelector('[data-a="reglages"]').onclick = () => { f.fermer(); reglagesDemandes(); };
      box.querySelectorAll("[data-fres]").forEach(b => b.onclick = () => { const x = DEM_FAIT.find(y => y.r.id === b.dataset.fres); f.fermer(); fiche(DATA.reservations.find(y => y.id === x.r.id) || x.r, { date: x.r.date }); });
      box.querySelectorAll("[data-fplan]").forEach(b => b.onclick = () => { f.fermer(); allerAuPlanning(b.dataset.fplan); });
      box.querySelectorAll("[data-fok]").forEach(b => b.onclick = () => { const i = DEM_FAIT.findIndex(y => y.r.id === b.dataset.fok); if (i >= 0) DEM_FAIT.splice(i, 1); dessiner(); });
      box.querySelectorAll("[data-voir]").forEach(b => b.onclick = () => { const r = l.find(x => x.id === b.dataset.voir); f.fermer(); allerAuPlanning(r.date); });
      box.querySelectorAll("[data-acc],[data-ref]").forEach(b => b.onclick = () => repondreDemande(l.find(x => x.id === (b.dataset.acc || b.dataset.ref)), !!b.dataset.acc, dessiner));
    }
    dessiner();
  }
  // Suppression d'une demande restée sans réponse : le demandeur n'en saurait rien.
  function avertirDemande(r, supprimer, refuser) {
    const d = infoDem(r) || {}, f = fenetre(`<h2>⚠️ Demande sans réponse</h2><p class="sous">${esc(r.qui)} · ${esc(salle(r.salle).nom)} · ${esc(frLong(r.date))}, ${esc(r.debut)}–${esc(r.fin === "24:00" ? "minuit" : r.fin)}</p>`
      + `<div class="avert"><b>Si vous la supprimez, le demandeur ne sera pas prévenu</b> et peut croire que sa demande est toujours en cours.</div>`
      + `<p>${d.email ? `Pour une vraie demande, choisissez plutôt <b>Refuser</b> : le créneau est libéré aussi, et un e-mail est préparé pour ${esc(d.email)}.` : `Pour une vraie demande, choisissez plutôt <b>Refuser</b> : le créneau est libéré aussi. Pas d'adresse e-mail : prévenez le demandeur par téléphone${d.telephone ? ` (${esc(d.telephone)})` : ""}.`}</p>`
      + `<div class="actions"><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn dang" data-a="sup">Supprimer sans prévenir</button><button type="button" class="btn prim" data-a="ref">✖ Refuser</button></div>`);
    f.querySelector('[data-a="x"]').onclick = f.fermer;
    f.querySelector('[data-a="sup"]').onclick = () => { f.fermer(); supprimer(); };
    f.querySelector('[data-a="ref"]').onclick = () => { f.fermer(); refuser(); };
  }
  function repondreDemande(r, accepter, apres) {
    const C = demConf(), d = infoDem(r) || {}, s = salle(r.salle), m = C.mails[accepter ? "accepte" : "refuse"];
    const v = { nom: d.nom || r.qui, salle: s.nom, date: frLong(r.date), debut: r.debut, fin: r.fin, motif: r.objet || "", commune: nomCommune() };
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    box.innerHTML = `<h2>${accepter ? "✅ Accepter" : "✖ Refuser"} la demande</h2><p class="sous">${esc(r.qui)} · ${esc(s.nom)} · ${esc(frLong(r.date))}, ${esc(r.debut)}–${esc(r.fin)}</p>`
      + (accepter ? `<label class="champ"><span>Étape de la réservation</span><select id="d-st"><option value="option">⏳ Pré-réservée (salle bloquée, dossier à compléter)</option><option value="confirmee">✅ Confirmée</option></select></label>` : "")
      + `<label class="champ"><span>${accepter ? "Message au demandeur (facultatif : horaires des clés, pièces à fournir…)" : "Motif du refus (envoyé au demandeur)"}</span><textarea id="d-mot" rows="3" maxlength="2000" placeholder="${accepter ? "Ex. : les clés sont à retirer en mairie la veille." : "Ex. : la salle est déjà prêtée ce jour-là pour une manifestation communale."}"></textarea></label>`
      + `<h3 class="sec">Prévenir le demandeur</h3>`
      + (d.telephone ? `<div class="dem-tel"><a class="btn" style="text-decoration:none" href="tel:${esc(d.telephone.replace(/[^0-9+]/g, ""))}" title="Appeler ${esc(d.nom || r.qui)} depuis ce téléphone (ou avec l'application téléphone de l'ordinateur)">📞 Appeler ${esc(d.telephone)}</a>`
        + `<label class="coche-l"><input type="checkbox" id="d-tel"> Je l'ai prévenu par téléphone <small>(noté sur la réservation)</small></label></div>` : "")
      + (d.email ? `<label class="coche-l"><input type="checkbox" id="d-prev" checked> <b>Envoyer un e-mail</b> à ${esc(d.email)}</label>`
        + `<div class="dem-ap" id="d-ap"><p class="petit">Aperçu de l'e-mail, mis à jour avec ${accepter ? "votre message" : "le motif"} ; vous pouvez aussi le modifier directement. Le logo de la commune est ajouté en tête.</p><label class="champ"><span>Objet</span><input type="text" id="d-o" maxlength="150"></label><label class="champ"><span>Message</span><textarea id="d-t" rows="9" maxlength="3000"></textarea></label>`
        + (accepter ? `<label class="coche-l"><input type="checkbox" id="d-depot" checked> <span><b>Joindre le lien de dépôt des pièces</b><br><small>La liste des pièces à fournir et le lien personnel pour les déposer en ligne sont ajoutés à l'e-mail, avant la signature.</small></span></label>` : "")
        + `</div>`
        : `<p class="petit">Pas d'adresse e-mail : prévenez le demandeur par téléphone.</p>`)
      + (accepter ? `<label class="coche-l"><input type="checkbox" id="d-conv"> <span><b>Préparer la convention à signer juste après</b><br><small>Elle s'ouvre pré-remplie pour relecture (tarif, caution, options) : vous signez pour la commune, puis elle part au demandeur dans un second e-mail, pour sa signature.</small></span></label>` : "")
      + `<h3 class="sec">Note interne</h3><label class="champ"><span>Note pour la mairie, jamais envoyée au demandeur (gardée sur la réservation)</span><textarea id="d-note" rows="2" maxlength="1000" placeholder="Ex. : rappelé le 10/12, propose le samedi suivant ; voir avec le comité des fêtes…"></textarea></label>`
      + `<div class="msg" aria-live="polite"></div><div class="actions"><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn prim" data-a="ok">${accepter ? "Accepter" : "Refuser"}</button></div>`;
    let touche = false;
    const apercu = () => { if (touche || !q("#d-o")) return; const mot = q("#d-mot").value.trim(); q("#d-o").value = remplirDem(m.objet, v); q("#d-t").value = remplirDem(m.texte, Object.assign({}, v, { message: mot })); };
    q("#d-mot").oninput = apercu; if (q("#d-o")) { q("#d-o").oninput = q("#d-t").oninput = () => { touche = true; }; } apercu();
    if (q("#d-prev")) q("#d-prev").onchange = () => { q("#d-ap").hidden = !q("#d-prev").checked; };
    q('[data-a="x"]').onclick = f.fermer;
    q('[data-a="ok"]').onclick = async () => {
      const b = q('[data-a="ok"]'), msg = q(".msg"); b.disabled = true;
      const mot = q("#d-mot").value.trim();
      if (!accepter && !mot && !confirm("Refuser sans donner de motif au demandeur ?")) { b.disabled = false; return; }
      try {
        const prev = q("#d-prev") ? q("#d-prev").checked : false;
        const tel = q("#d-tel") ? q("#d-tel").checked : false, note = q("#d-note").value.trim();
        if (!prev && !tel && !confirm("Le demandeur ne sera prévenu ni par e-mail ni par téléphone. Continuer ?")) { b.disabled = false; return; }
        const depot = prev && !!q("#d-depot") && q("#d-depot").checked, conv = !!q("#d-conv") && q("#d-conv").checked;
        const j = await api("demande-repondre", { id: r.id, decision: accepter ? "accepter" : "refuser", statut: q("#d-st") ? q("#d-st").value : "", message: mot, prevenir: prev, telephone: tel, note,
          depot, site: location.origin + location.pathname.replace(/[^/]*$/, ""), logo: await logoData(),
          objet: prev && touche ? q("#d-o").value.trim() : "", texte: prev && touche ? q("#d-t").value.trim() : "", couleur: P("couleur") || "" });
        DATA.demandes = (DATA.demandes || []).filter(x => x.id !== r.id);
        if (j.reservation) { const i = DATA.reservations.findIndex(x => x.id === r.id); if (i >= 0) DATA.reservations[i] = j.reservation; else DATA.reservations.push(j.reservation); }
        const avant = new Set((DATA.demandeurs || []).map(x => x.id)), res = j.reservation || r;
        DEM_FAIT.unshift({ r: res, d, accepter, statut: res.statut, prevenu: j.prevenu || "", depot: j.depot || "", conv, tel, note, mot, fiche: j.ficheSupprimee ? "supprimee" : accepter && res.demandeur ? (avant.has(res.demandeur) ? "existante" : "creee") : "" });
        f.fermer(); majDemandes(); rendre();
        if (conv) { fiche(DATA.reservations.find(y => y.id === res.id) || res, { date: res.date, convention: true }); return; }
        if (apres) apres(); else listeDemandes();
        charger(true);
      } catch (e) { b.disabled = false; msg.className = "msg err"; msg.textContent = e.message; }
    };
  }
  function reglagesDemandes() {
    const c0 = demConf(), f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large");
    let c = JSON.parse(JSON.stringify(c0)), mail = "accuse";
    const louables = DATA.salles.filter(s => s.louable === "oui" || s.louable === "asso");
    let CS = ((DATA.reglages || {}).demandes || {}).console || {};
    c.calendrier = !CS.calendrier || CS.calendrier.valeur !== "non";   // même réglage que la console (onglet Salles → Réglages)
    const ORIG = { commune: "réglage de la commune", commun: "réglage commun", defaut: "valeur par défaut" };
    const lireD = () => {
      c.actif = q("#g-actif").checked; if (q("#g-cal")) c.calendrier = q("#g-cal").checked; c.alerte = q("#g-al").value.trim().toLowerCase(); c.copie = q("#g-cp") ? q("#g-cp").value.trim().toLowerCase() : c.copie;
      const coch = [...box.querySelectorAll("[data-gs]")].filter(x => x.checked).map(x => x.dataset.gs); c.salles = coch.length === louables.length ? [] : coch;
      if (box.querySelector("[data-gg]")) c.grisees = [...box.querySelectorAll("[data-gg]")].filter(x => x.checked).map(x => x.dataset.gg);
      c.mails[mail] = { objet: q("#g-mo").value.trim(), texte: q("#g-mt").value.trim() };
    };
    const ligneC = (lib, k, aff) => { const x = CS[k]; if (!x) return ""; const v = aff ? aff(x.valeur) : x.valeur;
      return `<li><span>${esc(lib)}</span> <b>${esc(v || "—")}</b> <small>(${esc(ORIG[x.origine] || "")})</small></li>`; };
    const ouiNon = v => v === "non" ? "non" : "oui";
    function dessiner(msg, cl) {
      const lien = PAGE_DEMANDE();
      const LIB = { accuse: "Accusé de réception, envoyé automatiquement à chaque demande", accepte: "Envoyé quand vous acceptez une demande", refuse: "Envoyé quand vous refusez une demande" };
      box.innerHTML = `<h2>🌐 Demandes en ligne</h2>`
        + `<div class="voir-pub"><button type="button" class="btn" data-a="voirpage">👁️ Enregistrer et voir la page des habitants</button><span class="petit">Pour voir tout de suite l'effet de ces réglages ; un bandeau en haut de la page ramène ici.</span></div>`
        + `<div class="explic"><b>Comment ça marche</b><p>Les habitants et associations demandent une salle sur une page publique, sans code. La demande arrive ici (bouton « 📨 » en haut) : vous l'acceptez ou la refusez, et le demandeur reçoit la réponse par e-mail.</p><p>Tant que la case ci-dessous n'est pas cochée, la page indique que les demandes en ligne ne sont pas ouvertes.</p></div>`
        + `<label class="coche-l"><input type="checkbox" id="g-actif"${c.actif ? " checked" : ""}> <b>Demandes en ligne ouvertes</b></label>`
        + `<div class="champ"><span>Adresse de la page</span><div class="combo-l"><input type="text" readonly value="${esc(lien)}"><button type="button" class="btn" data-cp="lien">Copier</button><a class="btn" style="text-decoration:none" href="${esc(lien)}" target="_blank" rel="noopener">Ouvrir</a></div></div>`
        + `<h3 class="sec">📣 Faire connaître la page</h3><p class="petit">${c.actif ? "" : "⚠️ Les demandes sont fermées : ouvrez-les avant de diffuser la page. "}QR code à afficher en mairie et dans les salles, lien à partager (message, e-mail, réseaux sociaux), image pour le bulletin municipal.</p><div id="g-diff"></div>`
        + `<h3 class="sec">Calendrier</h3><label class="coche-l"><input type="checkbox" id="g-cal"${c.calendrier ? " checked" : ""}> <b>Montrer au public les créneaux déjà pris</b> (sans les noms)</label><p class="petit">Même réglage que dans la console (onglet Salles → Réglages) : le changer ici le change aussi là-bas, et sur la page publique dès son prochain chargement. Décoché, la page indique que la mairie dira si la salle est libre.</p>`
        + `<h3 class="sec">Salles proposées</h3><p class="petit">Décochez une salle pour la retirer de la page (travaux, salle indisponible) sans fermer les autres. Seules les salles « louables » peuvent être proposées.</p>`
        + `<div class="champ">${louables.length ? louables.map(s => `<label class="coche-l"><input type="checkbox" data-gs="${esc(s.id)}"${!c.salles.length || c.salles.includes(s.id) ? " checked" : ""}> ${esc(s.nom)}</label>`).join("") : `<p class="petit">Aucune salle louable : cochez « louable » dans la fiche d'une salle.</p>`}</div>`
        + (() => { const hors = DATA.salles.filter(s => (s.louable !== "oui" && s.louable !== "asso") || (c.salles.length && !c.salles.includes(s.id))); return hors.length ? `<h3 class="sec">Salles montrées grisées</h3><p class="petit">Pour information : la salle apparaît grisée sur la page publique (« Non réservable en ligne », ou « Indisponible pour le moment » si elle est louable mais décochée ci-dessus), avec sa description, sans tarif. On ne peut pas la demander. Laissez décochés les locaux internes.</p>`
          + `<div class="champ">${hors.map(s => `<label class="coche-l"><input type="checkbox" data-gg="${esc(s.id)}"${(c.grisees || []).includes(s.id) ? " checked" : ""}> ${esc(s.nom)} <small>(${s.louable === "oui" || s.louable === "asso" ? "louable, décochée" : "non louable"})</small></label>`).join("")}</div>` : ""; })()
        + `<h3 class="sec">Alerte</h3><label class="champ"><span>E-mail prévenu à chaque nouvelle demande</span><input type="email" id="g-al" maxlength="120" value="${esc(c.alerte)}" placeholder="${esc(((DATA.reglages || {}).alertes || {}).email || "ex. salles@mairie.fr")}"></label>`
        + `<label class="champ"><span>En copie <small style="font-weight:400">(une ou plusieurs adresses séparées par une virgule, par exemple pour vérifier que les alertes partent)</small></span><input type="text" id="g-cp" maxlength="300" value="${esc(c.copie || "")}" placeholder="ex. verification@mairie.fr" autocomplete="off"></label><p class="petit">Vide : l'adresse des alertes de l'appli, sinon les gestionnaires des salles qui ont un e-mail dans leur fiche agent (console). En répondant à ce message, vous écrivez directement au demandeur.</p>`
        + (() => { const al = ((DATA.reglages || {}).demandes || {})._alertes; if (!Array.isArray(al)) return ""; return al.length ? `<p class="msg ok">✉️ Prévenu(s) aujourd'hui à chaque demande : <b>${al.map(esc).join(", ")}</b></p>` : `<p class="msg err">⚠️ Personne n'est prévenu par e-mail des nouvelles demandes : indiquez une adresse ci-dessus.</p>`; })()
        + `<h3 class="sec">E-mails envoyés au demandeur</h3><p class="petit">Le logo de la commune est ajouté en tête. Au moment de répondre à une demande, vous pouvez encore modifier l'e-mail.</p>`
        + `<div class="champ"><div class="theme-ch">${Object.keys(LIB).map(k => `<button type="button" class="btn${k === mail ? " on" : ""}" data-gm="${k}">${{ accuse: "Accusé", accepte: "Accepté", refuse: "Refusé" }[k]}</button>`).join("")}</div><p class="petit">${LIB[mail]}. Mots remplacés automatiquement : <b>{nom}</b> <b>{salle}</b> <b>{date}</b> <b>{debut}</b> <b>{fin}</b> <b>{motif}</b> <b>{commune}</b>${mail !== "accuse" ? " <b>{message}</b> (votre message ou votre motif)" : ""}.</p></div>`
        + `<label class="champ"><span>Objet</span><input type="text" id="g-mo" maxlength="150" value="${esc(c.mails[mail].objet)}"></label><label class="champ"><span>Message</span><textarea id="g-mt" rows="9" maxlength="3000">${esc(c.mails[mail].texte)}</textarea></label>`
        + `<div class="actions" style="justify-content:flex-start"><button type="button" class="btn" data-a="defmail">Revenir au modèle de départ</button></div>`
        + `<h3 class="sec">Réglés par la mairie dans la console</h3><div class="explic"><p>Ces réglages engagent la commune vis-à-vis du public : ils se modifient dans la console d'installation, onglet Salles → Réglages. Ils sont rappelés ici pour information.</p>`
        + `<ul class="lec">${ligneC("Vérifier la disponibilité à l'envoi :", "verifier", ouiNon)}${ligneC("Délai minimum (jours) :", "delai")}${ligneC("Demandes possibles jusqu'à (mois) :", "horizon")}${ligneC("Association demandée :", "association", ouiNon)}${ligneC("Nombre de personnes demandé :", "personnes", ouiNon)}${(reglementConf().chemin ? `<li>Règlement : <b>PDF déposé dans l'appli</b> (version du ${esc(frJour(reglementConf().le))}) — ⚙️ Paramètres → Documents</li>` : ligneC("Règlement :", "reglement", v => v || "aucun (pas de case à cocher)"))}${ligneC("Message d'accueil :", "accueil", v => v ? (v.length > 80 ? v.slice(0, 80) + "…" : v) : "aucun")}</ul>`
        + `${Object.keys(CS).length ? "" : `<p class="petit">Le serveur n'est pas encore à jour : réglages non disponibles.</p>`}<p class="petit">Le code à coller sur le site de la commune est dans la console.</p></div>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div><div class="actions"><button type="button" class="btn" data-a="x">Annuler</button><button type="button" class="btn prim" data-a="ok">Enregistrer</button></div>`;
      box.querySelectorAll("[data-cp]").forEach(b => b.onclick = async () => { try { await navigator.clipboard.writeText(lien); toast("Copié."); } catch { toast("Copie impossible : sélectionnez le texte."); } });
      // Diffusion de la page : QR agrandissable, partage, affiche A4, image PNG (module partagé avec la console)
      import("./partage-qr.js").then(m => m.barre(q("#g-diff"), { url: lien, commune: (CONF.commune && CONF.commune.nom) || "", logo: MODELES().logo || edlConf().logo || "", msg: (t, g) => toast(t),
        couleur: getComputedStyle(document.documentElement).getPropertyValue("--brand").trim() })).catch(() => { const d = q("#g-diff"); if (d) d.innerHTML = '<p class="petit">QR code indisponible pour le moment.</p>'; });
      box.querySelectorAll("[data-gm]").forEach(b => b.onclick = () => { lireD(); mail = b.dataset.gm; dessiner(); });
      box.querySelectorAll("[data-gs]").forEach(b => b.onchange = () => { lireD(); dessiner(); });   // la liste des salles grisables suit
      q('[data-a="defmail"]').onclick = () => { q("#g-mo").value = c.defauts[mail].objet; q("#g-mt").value = c.defauts[mail].texte; };
      q('[data-a="x"]').onclick = f.fermer;
      const enregistrer = async () => {
        lireD();
        if (c.actif && !louables.length) return dessiner("Aucune salle louable : rendez au moins une salle louable avant d'ouvrir les demandes.", "err");
        try { const j = await api("reglages-dossier", { demandes: { actif: c.actif, calendrier: c.calendrier, salles: c.salles, grisees: c.grisees, alerte: c.alerte, copie: c.copie || "", mails: c.mails }, pieces: piecesListe() });
          if (!j.demandes) return dessiner("Le serveur n'est pas encore à jour : réessayez un peu plus tard.", "err");
          if (j.console) CS = j.console;
          DATA.reglages = Object.assign({}, DATA.reglages, { demandes: Object.assign({}, j.demandes, { _defauts: c.defauts, console: CS }) }); return true;
        } catch (e) { dessiner(e.message, "err"); return false; }
      };
      q('[data-a="ok"]').onclick = async () => { if (await enregistrer()) { f.fermer(); toast(c.actif ? "Demandes en ligne ouvertes." : "Réglages enregistrés (demandes en ligne fermées)."); } };
      q('[data-a="voirpage"]').onclick = async () => {
        const b = q('[data-a="voirpage"]'); b.disabled = true; b.textContent = "⏳ Enregistrement…";
        if (!(await enregistrer())) return;
        try { sessionStorage.setItem("pav-salles-retour", "demandes"); } catch {}
        location.href = PAGE_DEMANDE() + "?depuis=appli";
      };
    }
    dessiner();
  }

  /* ── ⚙️ Paramètres (gestionnaire) : tous les réglages, rangés par bloc ── */
  function parametres() {
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); box.classList.add("large", "par");
    const R = () => DATA.reglages || {};
    let vue = (R().defauts || {}).vue || "mois", statut = (R().defauts || {}).statut || "option", alerte = (R().alertes || {}).email || "", copie = ((R().alertes || {}).copie || []).join(", ");
    const lireP = () => { vue = q("#p-vue").value; statut = q("#p-statut").value; alerte = q("#p-alerte").value.trim().toLowerCase(); copie = q("#p-copie").value.trim().toLowerCase(); };
    const bloc = (ico, titre, corps) => `<section class="par-b"><h3>${ico} ${titre}</h3>${corps}</section>`;
    let docS = "";
    const ligneBtn = (cle, titre, detail) => `<button type="button" class="par-l" data-p="${cle}"><span><b>${titre}</b><small>${detail}</small></span><i>›</i></button>`;
    function dessiner(msg, cl) {
      const np = piecesListe().length, nedl = edlListe().length, nart = convConf().articles.length;
      box.innerHTML = `<h2>⚙️ Paramètres</h2><p class="sous">Réglages de la commune (sauf l'affichage, propre à cet appareil).</p>`
        + bloc("🗓️", "Planning",
          `<div class="deux"><label class="champ"><span>Vue à l'ouverture</span><select id="p-vue">${[["jour", "Jour"], ["semaine", "Semaine"], ["mois", "Mois"]].map(x => `<option value="${x[0]}"${x[0] === vue ? " selected" : ""}>${x[1]}</option>`).join("")}</select></label>`
          + `<label class="champ"><span>Étape d'une nouvelle réservation</span><select id="p-statut">${STATUTS.filter(x => ["demande", "option", "confirmee"].includes(x[0])).map(x => `<option value="${x[0]}"${x[0] === statut ? " selected" : ""}>${x[1]}</option>`).join("")}</select></label></div>`
          + `<div class="champ"><span>Affichage sur cet appareil</span><div class="theme-ch">${[["colonnes", "Une colonne par salle"], ["chevauchement", "Salles ensemble"]].map(x => `<button type="button" class="btn${MODE === x[0] ? " on" : ""}" data-mode="${x[0]}">${x[1]}</button>`).join("")}</div></div>`)
        + bloc("🏛️", "Salles",
          `<div class="par-salles">${DATA.salles.map(sa => `<button type="button" class="par-l" data-salle="${esc(sa.id)}"><span class="par-s">${pic(sa)}<span><b>${esc(sa.nom)}</b><small>${[sa.louable === "oui" ? "louable" : sa.louable === "asso" ? "associations seulement" : "non louable", num(sa.tarif_heure) ? euros(sa.tarif_heure) + "/h" : "", num(sa.tarif_journee) ? euros(sa.tarif_journee) + " forfait" : "", sa.capacite || ""].filter(Boolean).map(esc).join(" · ")}</small></span></span><i>›</i></button>`).join("")}</div>`
          + `<button type="button" class="btn" data-salle="">+ Ajouter une salle</button>`)
        + bloc("📋", "Dossier",
          ligneBtn("pieces", "Pièces à fournir", np + " pièce" + (np > 1 ? "s" : "") + ", délais et types de demandeurs"))
        // 22/12 : documents par salle — on choisit la salle, chaque document s'ouvre directement sur ce qui la concerne.
        + bloc("📝", "Documents", (() => {
          const sa = DATA.salles.find(x => x.id === docS), nS = sa ? sa.nom : "", ca = convConf().articles, rt = reglTexte();
          const nConv = docS ? ca.filter(a => !estTitre(a) && (!Array.isArray(a.salles) || !a.salles.length || a.salles.includes(docS))).length : ca.length, pConv = docS ? ca.filter(a => Array.isArray(a.salles) && a.salles.includes(docS)).length : 0;
          const ed = edlConf(), propreEdl = docS && (ed.salles || {})[docS], g = reglementConf(docS || ""), nR = reglPour(rt.articles, docS).length, pR = docS ? rt.articles.filter(a => sallesDe(a).includes(docS)).length : 0;
          return `<div class="rg-t doc-s"><button type="button" class="chip-t${!docS ? " on" : ""}" data-docs="">Toutes les salles</button>${DATA.salles.map(x => `<button type="button" class="chip-t${docS === x.id ? " on" : ""}" data-docs="${esc(x.id)}">🏠 ${esc(x.nom)}</button>`).join("")}</div>`
            + `<p class="petit" style="margin:4px 0 6px">${docS ? "Documents de <b>" + esc(nS) + "</b> : ceux que vous avez importés pour cette salle (ou pour toutes les salles)." : "Choisissez une salle pour voir ses documents ; « Toutes les salles » montre tout."}</p>`
            // 23/12 : plus de documents « typés » — chaque salle a les documents importés depuis le papier ; seul compte « obligatoire ».
            // 23/12 : documents de la commune reproduits à l'identique depuis le papier
            + (docS ? documentsSalle(docS) : documentsCommune()).map(dc => `<div class="dc-li"><button type="button" class="par-l" data-docc="${esc(dc.id)}"><span><b>📄 ${esc(dc.nom)}</b><small>${esc((dc.salles || []).length ? dc.salles.map(id => salle(id).nom).join(", ") : "toutes les salles")} · ${dc.pages.length} page${dc.pages.length > 1 ? "s" : ""}${dc.obligatoire ? " · ⭐ obligatoire" : " · facultatif"}${dc.signer ? " · à signer" : ""}${(dc.fidele || []).length ? " · version améliorée" : ""}</small></span><i>›</i></button><button type="button" class="lien dc-sup" data-docx="${esc(dc.id)}" aria-label="Supprimer ${esc(dc.nom)}">🗑️ supprimer</button></div>`).join("")
            // 23/12 : l'état des lieux est un document comme les autres (importé du papier, rangé par pièce), avec en plus photos et « tout en bon ».
            + `<button type="button" class="par-l" data-p="edl"><span><b>📋 État des lieux</b><small>${docS ? (propreEdl ? edlListe(docS).length + " points · rubriques de l'état des lieux importé" : "liste commune (" + edlListe().length + " points) · 📷 importez celui de la salle") : nedl + " points (liste commune)" + (Object.keys(ed.salles || {}).length ? " · propres à " + Object.keys(ed.salles).length + " salle" + (Object.keys(ed.salles).length > 1 ? "s" : "") : "")}${docS ? (edlObligatoire(docS) ? " · ⭐ obligatoire" : " · facultatif") : ""} · photos · ✓ tout en bon d'un geste</small></span><i>›</i></button>`
            + `<div id="dc-repr"></div>`
            + `<button type="button" class="btn doc-plus" data-a="docplus">➕ Ajouter un document${docS ? " pour " + esc(nS) : ""} (photo ou PDF)</button>`
            + `<p class="petit" style="margin:12px 0 4px"><b>Outils</b></p>`
            + ligneBtn("tampon", "🔴 Tampon de la mairie", ((DATA.reglages || {}).tampon && (DATA.reglages.tampon || {}).sha ? "🔒 protégé · réglé le " + frJour(DATA.reglages.tampon.le) + " · apposé d'un geste" : (CACHET_IMG ? "🔓 visible sur le site public · à mettre à l'abri" : "aucun · déposez l'image du tampon")) + (representant() ? " · représentant : " + esc(representant()) : "") + " · commun à toutes les salles")
            + ligneBtn("courriel", "Modèle des e-mails", "objet et message des documents envoyés · commun")
            + `<details class="dc-anciens"><summary class="petit">Anciens modèles de l'appli (convention, règlement) — utilisés seulement par les salles sans documents importés</summary>`
            + ligneBtn("reglement", "Règlement intérieur", (docS ? (pR || g.propre ? "propre à la salle" : "règlement commun") : "commun" + (DATA.salles.some(x => reglementConf(x.id).propre) ? " + propres à " + DATA.salles.filter(x => reglementConf(x.id).propre).length + " salle(s)" : ""))
              + (nR ? " · " + nR + " articles" + (pR ? " dont " + pR + " propres" : "") : "") + (g.chemin ? " · en ligne (version du " + frJour(g.le) + ")" : g.lien ? " · lien de la console" : " · aucun en ligne") + " · 📷 depuis le papier")
            + ligneBtn("convention", "Convention", docS ? nConv + " articles pour cette salle" + (pConv ? ", dont " + pConv + " propres" : " (tous communs)") : nart + " articles, pré-remplis avec la réservation")
            + `</details>`; })())
        + bloc("📁", "Documents sur le Drive", (() => { const dv = R().drive || {}, parts = dv.partages || [];
          return `<p class="petit" style="margin-top:0">Conventions signées, états des lieux, photos et pièces déposées sont rangés dans le dossier <b>« ${esc(dv.nom || "PAV Salles")} »</b> du Drive PAV. Contacts, réservations et modèles sont dans le classeur Google de la commune.</p>`
            + (dv.dossier ? `<div class="dos-btns"><a class="lien" href="https://drive.google.com/drive/folders/${encodeURIComponent(dv.dossier)}" target="_blank" rel="noopener">📂 Ouvrir le dossier Drive</a></div>` : `<p class="petit">Le dossier est créé au premier document joint.</p>`)
            + `<div class="champ"><span>Partager le dossier (modification) avec une adresse Google de la mairie</span><div class="combo-l"><input type="email" id="p-partage" maxlength="120" placeholder="ex. mairie@albon.fr"><button type="button" class="btn" data-a="partager">Partager</button></div></div>`
            + (parts.length ? `<p class="petit">Déjà partagé avec : ${parts.map(esc).join(", ")}</p>` : ""); })())
        + bloc("🌐", "Demandes en ligne", ligneBtn("demandes", "Page de demande de réservation", (demConf().actif ? "ouverte" : "fermée") + " · salles proposées, alerte, e-mails au demandeur"))
        + bloc("🛡️", "Secours", ligneBtn("secours", "Secours : urgence, sauvegardes, planning papier", (DATA.urgence ? "🚨 mode urgence ACTIVÉ · " : "") + "copie sur le téléphone · sauvegarde chaque nuit · planning papier le lundi"))
        + (SESSION && SESSION.id === "admin" ? bloc("🧹", "Ménage des essais", ligneBtn("menage", "Supprimer les réservations d'essai", "réservé à l'administrateur · avec leurs pièces jointes")) : "")
        + bloc("🔔", "Alertes",
          `<label class="champ"><span>E-mail prévenu quand un demandeur dépose un document</span><input type="email" id="p-alerte" maxlength="120" value="${esc(alerte)}" placeholder="ex. salles@mairie.fr — vide : pas d'e-mail"></label>`
          + `<label class="champ"><span>En copie <small style="font-weight:400">(une ou plusieurs adresses, séparées par une virgule)</small></span><input type="text" id="p-copie" maxlength="300" value="${esc(copie)}" placeholder="ex. verification@mairie.fr" autocomplete="off"></label>`)
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="ok">Enregistrer</button></div>`;
      box.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => { MODE = b.dataset.mode; ecrire("salles-mode", MODE); box.querySelectorAll("[data-mode]").forEach(x => x.classList.toggle("on", x === b)); rendre(); });
      box.querySelectorAll("[data-salle]").forEach(b => b.onclick = () => { lireP(); ficheSalle(DATA.salles.find(x => x.id === b.dataset.salle) || null, () => dessiner()); });
      box.querySelectorAll("[data-docx]").forEach(b => b.onclick = async () => { const dc = documentsCommune().find(x => x.id === b.dataset.docx); if (!dc) return;
        if (b.dataset.conf !== "1") { box.querySelectorAll("[data-docx]").forEach(x => { x.dataset.conf = ""; x.textContent = "🗑️ supprimer"; x.classList.remove("dang"); }); b.dataset.conf = "1"; b.textContent = "Confirmer la suppression de « " + dc.nom + " » ?"; b.classList.add("dang"); return; }
        b.disabled = true; try { await api("reglages-dossier", { document: { id: dc.id, retirer: true }, pieces: piecesListe() }); DATA.reglages = Object.assign({}, DATA.reglages, { documents: documentsCommune().filter(x => x.id !== dc.id) }); toast("« " + dc.nom + " » supprimé."); dessiner(); } catch (e) { b.disabled = false; toast(e.message); } });
      box.querySelectorAll("[data-docc]").forEach(b => b.onclick = () => { const dc = documentsCommune().find(x => x.id === b.dataset.docc); if (dc) editeurDocument(dc, [], () => dessiner()); });
      BROUILLON_DOC.lire().then(b => { const z = box.querySelector("#dc-repr"); if (!b || !z) return;
        z.innerHTML = `<button type="button" class="btn prim doc-plus" data-a="docrepr">↩️ Reprendre « ${esc(b.doc.nom || "document sans nom")} » — pas encore enregistré</button>`;
        z.querySelector("button").onclick = () => editeurDocument(b.doc, b.photos || [], () => dessiner(), b); });
      const bdp = box.querySelector('[data-a="docplus"]'); if (bdp) bdp.onclick = () => nouveauDocument(docS, () => dessiner());
      box.querySelectorAll("[data-docs]").forEach(b => b.onclick = () => { lireP(); docS = b.dataset.docs; dessiner(); const s0 = box.querySelector(".doc-s"); if (s0) s0.scrollIntoView({ block: "nearest" }); });
      const ouvrir = { tampon: () => reglagesTampon(() => dessiner()), pieces: reglagesDossier, edl: () => reglagesEdl(docS, () => dessiner()), reglement: () => reglagesReglement(() => dessiner(), docS), convention: () => reglagesConvention(docS), courriel: reglagesCourriel, demandes: () => { f.fermer(); reglagesDemandes(); }, menage: () => { f.fermer(); ouvrirMenage(); }, secours: () => { f.fermer(); fenetreSecours(); } };
      box.querySelectorAll("[data-p]").forEach(b => b.onclick = () => { lireP(); ouvrir[b.dataset.p](); });
      q('[data-a="x"]').onclick = f.fermer;
      const bpa = q('[data-a="partager"]'); if (bpa) bpa.onclick = async () => {
        lireP(); const em = q("#p-partage").value.trim(); if (!em) return dessiner("Indiquez l'adresse avec qui partager le dossier.", "err");
        bpa.disabled = true;
        try { const j = await api("drive-partager", { email: em });
          const parts = [...new Set(((R().drive || {}).partages || []).concat(j.email))];
          const k = await api("reglages-dossier", { drive: { partages: parts }, pieces: piecesListe() }).catch(() => null);
          DATA.reglages = Object.assign({}, R(), { drive: Object.assign({}, R().drive, { partages: (k && k.drive && k.drive.partages) || parts }) });
          dessiner("✅ Dossier partagé avec " + j.email + " : un e-mail de Google lui donne le lien.", "ok"); }
        catch (e) { bpa.disabled = false; dessiner(e.message, "err"); }
      };
      q('[data-a="ok"]').onclick = async () => {
        lireP(); const b = q('[data-a="ok"]'); b.disabled = true;
        try {
          const df = R().defauts || {};
          if (vue !== (df.vue || "mois") || statut !== (df.statut || "option")) { const k = await api("reglages-dossier", { defauts: { statut, vue }, pieces: piecesListe() }); if (!k.defauts) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard."); DATA.reglages = Object.assign({}, R(), { defauts: k.defauts }); }
          if (alerte !== ((R().alertes || {}).email || "") || copie !== ((R().alertes || {}).copie || []).join(", ")) { const k = await api("reglages-dossier", { alertes: { email: alerte, copie }, pieces: piecesListe() }); if (!k.alertes) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard."); DATA.reglages = Object.assign({}, R(), { alertes: k.alertes }); }
          f.fermer(); toast("Paramètres enregistrés.");
        } catch (e) { b.disabled = false; dessiner(e.message, "err"); }
      };
    }
    dessiner();
  }

  /* ── Fenêtres ── */
  /* ── Pièces jointes (gestionnaire) : dépôt privé de la commune, comme dans l'agenda ── */
  const PJ_NB = 40;   // pièces jointes par réservation (documents, photos de l'état des lieux)
  const PJ_EXT = ["jpg", "jpeg", "png", "gif", "webp", "heic", "pdf", "doc", "docx", "odt", "rtf", "txt", "xls", "xlsx", "ods", "csv", "ppt", "pptx", "odp"];
  const PJ_ACCEPT = "image/*,.pdf,.doc,.docx,.odt,.rtf,.txt,.xls,.xlsx,.ods,.csv,.ppt,.pptx,.odp";
  const PJ_MAX = 8 * 1024 * 1024;
  function pjListe(r) { if (r && Array.isArray(r.pj)) return r.pj; try { const a = JSON.parse((r && r.pj) || "[]"); return Array.isArray(a) ? a : []; } catch { return []; } }
  const pjIcone = p => /^image\//.test(p.type || "") || /\.(jpe?g|png|gif|webp|heic)$/i.test(p.nom) ? "🖼️" : /\.pdf$/i.test(p.nom) ? "📄" : /\.(xls|xlsx|ods|csv)$/i.test(p.nom) ? "📊" : "📝";
  const pjTaille = n => !n ? "" : n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + " Ko" : (n / 1048576).toFixed(1).replace(".", ",") + " Mo";
  const lireBase64 = fichier => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, "")); r.onerror = () => ko(new Error("Lecture du fichier impossible.")); r.readAsDataURL(fichier); });
  /* Photo lourde : réduite avant l'envoi (1600 px, JPEG), pour aller vite même en 4G.
   * iPhone (21/12, sixtine : « la photo a fait planter le panneau ou l'appli ») : la mémoire est libérée tout de suite
   * (adresse de l'image rendue, toile vidée) et une petite vignette (240 px) est faite pour l'affichage : on n'affiche plus
   * des photos de 12 millions de pixels en miniature, ce qui faisait fermer la page par l'iPhone. Aucun GPS n'est demandé. */
  async function reduireImage(f, cote, qualite) {
    const u = URL.createObjectURL(f);
    try {
      const img = new Image(); img.decoding = "async"; img.src = u;
      await (img.decode ? img.decode() : new Promise((ok, ko) => { img.onload = ok; img.onerror = ko; }));
      const fait = c2 => { const k = Math.min(1, c2 / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height)), c = document.createElement("canvas");
        c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * k)); c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * k));
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); return c; };
      const c = fait(cote), d = c.toDataURL("image/jpeg", qualite); c.width = c.height = 0;
      const m = fait(240), mini = m.toDataURL("image/jpeg", .7); m.width = m.height = 0;
      img.src = ""; return { d, mini };
    } finally { URL.revokeObjectURL(u); }
  }
  async function preparerPj(f) {
    const image = /^image\/(jpeg|png|webp|heic|heif)$/i.test(f.type) || /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name);
    if (!image) return { nom: f.name, type: f.type || "", contenu64: await lireBase64(f) };
    try {
      const r = await reduireImage(f, 1600, .82);
      return { nom: f.name.replace(/\.[^.]+$/, "") + ".jpg", type: "image/jpeg", contenu64: r.d.replace(/^data:[^,]*,/, ""), mini: r.mini };
    } catch { return { nom: f.name, type: f.type, contenu64: await lireBase64(f) }; }
  }
  /* 25/12 : jauge d'ouverture d'un document (en haut de l'écran) : on voit tout de suite que le toucher est pris en compte.
     Avancée estimée d'après la taille du fichier (le serveur ne donne pas la progression), puis 100 % à l'arrivée. */
  function jaugeOuverture(nom, taille) {
    const t0 = Date.now(), duree = 1500 + Math.min(20000, (Number(taille) || 300000) / 120);
    let fini = false; const nomC = "📄 Ouverture de « " + String(nom || "document").slice(0, 40) + (String(nom || "").length > 40 ? "…" : "") + " »";
    const tic = () => { if (fini) return; const x = 1 - Math.exp(-(Date.now() - t0) / duree * 2.2); jaugeFlot(nomC, Math.min(0.92, x)); setTimeout(tic, 150); };
    jaugeFlot(nomC, 0.03); setTimeout(tic, 150);
    return { fin: ok => { fini = true; if (ok) { jaugeFlot(nomC, 1); setTimeout(() => jaugeFlot(null), 350); } else jaugeFlot(null); } };
  }
  async function ouvrirPj(r, p) {
    const jg = jaugeOuverture(p.nom, p.taille);
    let j; try { j = await api("pj-lire", { reservation: r.id, pj: p.id }); } catch (e) { jg.fin(false); throw e; }
    jg.fin(true);
    const bin = atob(j.contenu64), oct = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) oct[i] = bin.charCodeAt(i);
    const type = typePj(j.type || p.type, p.nom);
    afficherPj(p, URL.createObjectURL(new Blob([oct], { type })), type, true);
  }
  /* Aperçu : image affichée, PDF intégré sur grand écran ; Ouvrir / Télécharger. */
  /* Lecteur PDF intégré (22/12) : les pages s'affichent dans l'appli (pdf.js, chargé à la demande), sans passer
     par le téléchargement ni la galerie du téléphone. */
  /* pdf.js 4.10.38 (Mozilla, licence Apache 2.0), version « legacy » pour les téléphones anciens, copié dans l'appli.
     31/12 : remplace la 3.11.174, où un PDF piégé pouvait exécuter du code dans la page (CVE-2024-4367). Extension .js et non .mjs :
     servi comme script par tous les hébergeurs. isEvalSupported: false : jamais de code fabriqué à partir du contenu d'un PDF. */
  const PDFJS = new URL("pdfjs/", document.baseURI).href, PDFJS_V = "4.10.38";
  let pdfjsP = null;
  const chargerPdfJs = () => pdfjsP || (pdfjsP = import(PDFJS + "pdf-" + PDFJS_V + ".min.js").then(L => { L.GlobalWorkerOptions.workerSrc = PDFJS + "pdf.worker-" + PDFJS_V + ".min.js"; return L; },
    () => { pdfjsP = null; throw new Error("Lecteur PDF indisponible (réseau) : utilisez « Télécharger »."); }));
  /* Type d'un fichier reçu : il est annoncé par celui qui dépose, donc jamais repris tel quel. Un nom en .pdf est toujours ouvert comme un PDF,
     et tout type qui pourrait s'exécuter dans l'appli (page web, SVG…) devient un simple fichier à télécharger. */
  const typePj = (type, nom) => { const t = String(type || "").split(";")[0].trim().toLowerCase();
    if (t === "application/pdf" || /\.pdf$/i.test(nom || "")) return "application/pdf";
    return /^(image\/(jpe?g|png|gif|webp|bmp|hei[cf])|text\/plain|application\/(msword|vnd\.[\w.-]+))$/.test(t) ? t : "application/octet-stream"; };
  async function rendrePdf(url, zone) {
    const L = await chargerPdfJs(), doc = await L.getDocument({ url, isEvalSupported: false }).promise, out = []; zone.innerHTML = "";
    for (let n = 1; n <= doc.numPages; n++) { const pg = await doc.getPage(n), v0 = pg.getViewport({ scale: 1 }), k = Math.min(3, Math.max(1.5, ((zone.clientWidth || 600) * (devicePixelRatio || 1)) / v0.width)), v = pg.getViewport({ scale: k });
      const c = document.createElement("canvas"); c.width = v.width; c.height = v.height; c.className = "pdf-p"; zone.appendChild(c); await pg.render({ canvasContext: c.getContext("2d"), viewport: v }).promise; out.push(c); }
    return out;
  }
  function afficherPj(p, url, type, liberer, lienPublic) {
    const image = /^image\//.test(type) && !/heic/i.test(type), pdf = /pdf/i.test(type) || /\.pdf$/i.test(p.nom);
    const f = fenetre(`<h2 style="word-break:break-word">${pjIcone(p)} ${esc(p.nom)}</h2>`
      + (image ? `<img src="${url}" alt="" style="max-width:100%;max-height:60vh;display:block;margin:8px auto;border-radius:8px">`
        : pdf ? `<div class="pdf-z"><p class="petit">⏳ Ouverture du document…</p></div>`
        : `<p class="sous">${esc(pjTaille(p.taille))}</p>`)
      + `<div class="actions"><button type="button" class="btn" data-a="fermer">Fermer</button>`
      + (pdf || image ? `<button type="button" class="btn" data-a="imp">🖨️ Imprimer</button>` : "")
      + (navigator.share ? `<button type="button" class="btn" data-a="part">📤 Partager</button>` : "")
      + `<a class="btn${pdf || image ? "" : " prim"}" href="${url}" download="${esc(p.nom)}">⬇️ Télécharger</a></div>`);
    if (pdf || image) f.querySelector(".fen").classList.add("large");
    let pages = [];
    if (pdf) rendrePdf(url, f.querySelector(".pdf-z")).then(ps => { pages = ps; }).catch(e => { f.querySelector(".pdf-z").innerHTML = `<p class="msg err">${esc(e.message)}</p><p><a class="btn" href="${url}" target="_blank" rel="noopener">Ouvrir</a></p>`; });
    const bi = f.querySelector('[data-a="imp"]'); if (bi) bi.onclick = () => { if (pdf) { if (pages.length) imprimerPages(pages); } else { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext("2d").drawImage(i, 0, 0); imprimerPages([c]); }; i.src = url; } };
    const bp = f.querySelector('[data-a="part"]'); if (bp) bp.onclick = async () => {
      try { if (lienPublic) return await navigator.share({ title: p.nom, url: lienPublic });
        const b = await fetch(url).then(r => r.blob()), fi = new File([b], p.nom, { type: b.type || type });
        if (navigator.canShare && navigator.canShare({ files: [fi] })) await navigator.share({ title: p.nom, files: [fi] }); else toast("Partage impossible sur cet appareil : utilisez « Télécharger »."); } catch (e) {} };
    f.querySelector('[data-a="fermer"]').onclick = () => { f.fermer(); if (liberer) setTimeout(() => URL.revokeObjectURL(url), 60000); };
  }
  // Règlement de la salle (ou commun) : le texte défini dans les Paramètres, sinon le PDF en ligne — affiché dans l'appli.
  async function voirReglementSalle(sid) {
    const rt = reglTexte(), arts = reglPour(rt.articles, sid).filter(a => a.titre || a.texte), rg = reglementConf(sid), nom = "Règlement intérieur" + (rg.propre || reglPropre(rt.articles, sid) ? " — " + salle(sid).nom : " des salles");
    if (!arts.length && (rg.chemin || rg.lien)) return afficherPj({ nom: nom + ".pdf", type: "application/pdf" }, rg.lien + (rg.chemin ? "?t=" + Date.now() : ""), "application/pdf", false, lienVoir(rg.lien, nom));
    const pages = pagesReglement(await donneesReglement(rt, sid));
    const f = fenetre(`<h2>📜 ${esc(nom)}</h2><p class="sous">Défini dans ⚙️ Paramètres → Documents → Règlement intérieur.${rg.chemin ? " Version en ligne du " + esc(frJour(rg.le)) + "." : ""}</p><div class="pdf-z">${pages.map(c => `<img class="pdf-p" src="${c.toDataURL("image/jpeg", .8)}" alt="Page du règlement">`).join("")}</div>`
      + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn" data-a="imp">🖨️ Imprimer</button>${rg.chemin && navigator.share ? `<button type="button" class="btn" data-a="part">📤 Partager le lien</button>` : ""}</div>`);
    f.querySelector(".fen").classList.add("large"); f.querySelector('[data-a="x"]').onclick = f.fermer; f.querySelector('[data-a="imp"]').onclick = () => imprimerPages(pages);
    const bp = f.querySelector('[data-a="part"]'); if (bp) bp.onclick = () => navigator.share({ title: nom, url: lienVoir(rg.lien, nom) }).catch(() => {});
  }
  // Lien public de lecture d'un PDF du site (règlement) : voir.html l'affiche dans la page.
  const lienVoir = (u, t) => { try { const x = new URL(u, location.href); if (x.origin === location.origin && /\.pdf$/i.test(x.pathname)) return new URL("voir.html?u=" + encodeURIComponent(x.pathname) + "&t=" + encodeURIComponent(t || "Document"), location.href).href; } catch (e) {} return u; };
  function fenetre(html) {
    const f = document.createElement("div"); f.className = "fond";
    f.innerHTML = `<div class="fen" role="dialog" aria-modal="true">${html}</div>`;
    document.body.appendChild(f);
    const fermer = () => { f.remove(); document.removeEventListener("keydown", k); };
    const k = e => { if (e.key === "Escape") fermer(); };
    f.addEventListener("mousedown", e => { if (e.target === f) fermer(); });
    document.addEventListener("keydown", k);
    f.fermer = fermer; return f;
  }
  /* Alerte sonore (et vibration sur téléphone) : créneau déjà réservé. Deux bips courts, son généré (aucun fichier). */
  let SON = null;
  function alerteSon() {
    try { if (navigator.vibrate) navigator.vibrate([120, 80, 120]); } catch {}
    try {
      SON = SON || new (window.AudioContext || window.webkitAudioContext)();
      if (SON.state === "suspended") SON.resume();
      [0, .22].forEach(t0 => {
        const o = SON.createOscillator(), g = SON.createGain(), t = SON.currentTime + t0;
        o.type = "square"; o.frequency.setValueAtTime(880, t); o.frequency.setValueAtTime(660, t + .09);
        g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.18, t + .015); g.gain.exponentialRampToValueAtTime(.0001, t + .18);
        o.connect(g).connect(SON.destination); o.start(t); o.stop(t + .2);
      });
    } catch {}
  }
  function toast(t) { const x = document.createElement("div"); x.className = "toast"; x.textContent = t; document.body.appendChild(x); setTimeout(() => x.remove(), 3500); }

  /* ── Réservation : voir (consultation) ou créer / modifier (gestion) ── */
  function fiche(r, pre) {
    pre = pre || {};
    // Ouverture demandée depuis l'acceptation d'une demande : la convention s'ouvre dès que le dossier est affiché
    if (pre.convention) { const t0 = Date.now(), ouvrir = () => { const b = document.querySelector('.fond:last-child [data-conv]') || document.querySelector('[data-conv]'); if (b) { CONV_MODE_INIT = "commune"; b.click(); } else if (Date.now() - t0 < 5000) setTimeout(ouvrir, 250); }; setTimeout(ouvrir, 300); }
    if (r && !gestion()) {
      const s = salle(r.salle), f = fenetre(`<h2>${esc(r.qui)}</h2><p class="sous">${pic(s)} ${esc(s.nom)}</p>`
        + `<p>${esc(maj(fr(deIso(pre.date || r.date), { weekday: "long", day: "numeric", month: "long" })))}, ${esc(r.debut)}–${esc(r.fin)}${r.repetition !== "aucune" ? `<br><small>${r.repetition === "bihebdo" ? "Toutes les deux semaines" : "Chaque semaine"}${r.repetition_fin ? " jusqu'au " + esc(fr(deIso(r.repetition_fin), { day: "numeric", month: "long", year: "numeric" })) : ""}</small>` : ""}</p>`
        + (r.objet ? `<p>${esc(r.objet)}</p>` : "") + (provisoire(r) ? `<p class="sous">${statutDe(r) === "demande" ? "Demande en attente de réponse." : "Pré-réservée : date posée, dossier non confirmé."}</p>` : "")
        + `<div class="actions"><button type="button" class="btn" data-x="1">Fermer</button></div>`);
      f.querySelector("[data-x]").onclick = f.fermer; return;
    }
    if (!gestion()) return;
    // ⛔ Journée fermée : petite fenêtre, sans le formulaire de réservation (21/12, sixtine : « bloquer et enlever le blocage simplement »).
    if (r && bloque(r)) {
      const s0 = salle(r.salle), jt = maj(fr(deIso(r.date), { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
      const f = fenetre(`<h2>⛔ Salle fermée</h2><p class="sous">${pic(s0)} ${esc(s0.nom)} · ${esc(jt)}</p>${r.objet ? `<p>${esc(r.objet)}</p>` : ""}`
        + `<p class="petit">Personne ne peut réserver cette salle ce jour-là.</p><div class="msg"></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Fermer</button><button type="button" class="btn prim" data-a="rouvrir">🔓 Rouvrir la salle ce jour-là</button></div>`);
      const m = f.querySelector(".msg");
      f.querySelector('[data-a="x"]').onclick = f.fermer;
      f.querySelector('[data-a="rouvrir"]').onclick = async e => {
        const b = e.currentTarget; b.disabled = true; m.className = "msg"; m.textContent = "Réouverture…";
        try { await api("supprimer", { id: r.id }); DATA.reservations = DATA.reservations.filter(x => x.id !== r.id); f.fermer(); rendre(); toast(s0.nom + " rouverte le " + fr(deIso(r.date), { day: "numeric", month: "long" }) + "."); }
        catch (x) { b.disabled = false; m.className = "msg err"; m.textContent = x.reseau ? "Pas de réseau : réessayez dans un instant." : x.message; }
      };
      return;
    }
    const nv = !r;
    const hDef = /^\d{2}:\d{2}$/.test(P("heure_debut") || "") ? P("heure_debut") : "18:00", dDef = Number(P("duree_min")) || 120;   // réglages de la commune
    const st = r ? Object.assign({}, r) : { id: "", salle: pre.salle || (DATA.salles.find(s => !MASQUE.has(s.id)) || DATA.salles[0] || {}).id, date: pre.date || iso(REF), debut: pre.debut || hDef, fin: "", qui: "", objet: "", repetition: "aucune", repetition_fin: "", option: "non", note: "", demandeur: "", valeur: "", facture: "" };
    st.statut = r ? statutDe(r) : (pre.statut || ((DATA.reglages || {}).defauts || {}).statut || "option");   // nouvelle réservation : étape réglée par la commune (option par défaut)
    st.dos = JSON.parse(JSON.stringify(lireDossier(r)));
    st.pj = pjListe(r); st.envois = 0; st.apercus = {}; st.minis = {};
    const orig = { salle: st.salle, debut: st.debut, fin: st.fin }; let valTouche = false;
    if (!st.fin) { const m = Math.min(minutes(st.debut) + dDef, 23 * 60 + 59); st.fin = p2(Math.floor(m / 60)) + ":" + p2(m % 60); }
    const f = fenetre(""), box = f.querySelector(".fen"); let ETAPE_OUV = false;
    function dessiner() {
      box.innerHTML = `<h2>${nv ? "Nouvelle réservation" : "Réservation"}</h2>`
        + `<div class="bloc-t">📅 La réservation</div>`
        + `<div class="champ"><span>Salle</span><div class="sch-l">${DATA.salles.map(s => `<button type="button" class="sch${s.id === st.salle ? " on" : ""}" data-cs="${esc(s.id)}" style="--c:${couleur(s)}">${pic(s)}<span>${esc(s.nom)}</span></button>`).join("")}</div></div>`
        + (nv ? `<div class="ferme-l"><button type="button" class="btn ferme-b" data-a="fermer-jour">⛔ Fermer cette salle toute la journée</button><small>Ménage, préparation… : plus personne ne peut la réserver ce jour-là. Pour rouvrir, supprimez la réservation « ${FERMEE} ».</small></div>` : "")
        + `<div class="champ combo"><span>Pour qui — tapez quelques lettres pour retrouver le contact</span><div class="combo-l"><input type="text" id="f-qui" maxlength="80" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="f-sugg" aria-expanded="false" value="${esc(st.qui)}" placeholder="ex. Gym volontaire"><button type="button" class="combo-plus" data-a="nouv-client" title="Créer un contact" aria-label="Créer un contact">＋</button></div><div class="sugg" id="f-sugg" role="listbox" hidden></div></div>`
        + `<div class="lien-fiche" id="f-fiche"></div>`
        + `<label class="champ"><span>Objet</span><input type="text" id="f-obj" maxlength="120" value="${esc(st.objet)}" placeholder="Cours, assemblée générale, repas…"></label>`
        + `<label class="champ"><span>Date${!nv && st.repetition !== "aucune" ? " de la première séance" : ""}</span><input type="date" id="f-date" value="${esc(st.date)}"></label>`
        + `<label class="champ jour-entier"><input type="checkbox" id="f-jour"${journee(st) ? " checked" : ""}> Toute la journée</label>`
        + `<div class="deux" id="f-heures"${journee(st) ? " hidden" : ""}><label class="champ"><span>Début</span><input type="time" id="f-deb" step="900" value="${esc(st.debut)}"></label><label class="champ"><span>Fin</span><input type="time" id="f-fin" step="900" value="${esc(st.fin === "24:00" ? "23:59" : st.fin)}"></label></div>`
        + `<div class="deux"><label class="champ"><span>Répétition</span><select id="f-rep"><option value="aucune">Une seule fois</option><option value="hebdo">Chaque semaine</option><option value="bihebdo">Toutes les deux semaines</option></select></label>`
        + `<label class="champ" id="l-frep"${st.repetition === "aucune" ? ' style="visibility:hidden"' : ""}><span>Jusqu'au</span><input type="date" id="f-frep" value="${esc(st.repetition_fin)}"></label></div>`
        // 25/12 : l'étape n'est plus en double (liste + frise) : elle se règle dans le dossier ; les cases d'état des lieux faisaient doublon avec la liste « À faire ».
        + `<select id="f-statut" hidden>${STATUTS.map(x => `<option value="${x[0]}"${x[0] === st.statut ? " selected" : ""}>${x[1]}</option>`).join("")}</select>`
        + `<div class="bloc-t">📋 Le dossier</div>`
        + `<details class="dos" id="f-dos" open></details>`
        + `<div class="bloc-t">💶 Options, prix et notes</div>`
        + (() => { const prop = optionsSalle(st.salle), pris = optionsDe(st), l = prop.concat(pris.filter(o => !prop.some(p => p.id === o.id)));
            return l.length ? `<div class="champ"><span>Options${st.repetition !== "aucune" ? " (par séance)" : ""}</span><div class="opt-l">${l.map(o => `<label class="case opt-c"><input type="checkbox" data-opt="${esc(o.id)}"${pris.some(p => p.id === o.id) ? " checked" : ""}> ${esc(libOption(pris.find(p => p.id === o.id) || o))}</label>`).join("")}</div></div>` : ""; })()
        + `<div class="champ"><span>Valorisation${st.repetition !== "aucune" ? " (par séance)" : ""}</span><div class="deux"><label class="champ" style="margin:0"><span class="petit">Valeur locative (€)</span><input type="text" inputmode="decimal" id="f-val" value="${esc(st.valeur)}"></label>`
        + `<label class="champ" style="margin:0"><span class="petit">Montant facturé (€)</span><input type="text" inputmode="decimal" id="f-fac" value="${esc(st.facture)}"></label></div><div class="petit" id="f-valinfo"></div></div>`
        + `<label class="champ"><span>Note (facultatif)</span><textarea id="f-note" maxlength="1000" rows="2" placeholder="Contact, clés, état des lieux…">${esc(st.note)}</textarea></label>`
        + `<div class="champ" id="f-pjs"><span>Autres pièces jointes</span><div class="pj-l">${st.pj.map((p, i) => { if (pieceDuPj(p.id)) return "";   // rangé dans le dossier (état des lieux, pièce) : visible là-bas, pas ici
          const mini = (st.minis || {})[p.id] && /^image\//.test(p.type || "");
          return `<div class="pj">${mini ? `<img class="pj-mini" src="${st.minis[p.id]}" alt="" loading="lazy">` : ""}<button type="button" class="pj-voir" data-pjv="${i}" title="Voir l'aperçu"><span>${mini ? "" : pjIcone(p) + " "}${esc(p.nom)}</span><small>${esc(pjTaille(p.taille))}${pieceDuPj(p.id) ? " · " + esc(pieceDuPj(p.id)) : ""}${p.depot === "demandeur" ? " · 📥 déposé par le demandeur" : ""} · aperçu</small></button><button type="button" class="pj-x" data-pjx="${i}" aria-label="Retirer ${esc(p.nom)}">✕</button></div>`; }).join("")}`
        + (st.pj.some(p => pieceDuPj(p.id)) ? `<p class="petit">${st.pj.filter(p => pieceDuPj(p.id)).length} document(s) rangé(s) dans le dossier ci-dessus (états des lieux, photos, pièces).</p>` : "")
        + (st.envois ? `<div class="pj envoi"><span>⏳ Envoi de ${st.envois} fichier${st.envois > 1 ? "s" : ""}…</span></div>` : "") + `</div>`
        + (st.pj.length < PJ_NB ? `<label class="btn pj-aj">📎 Ajouter une pièce jointe<input type="file" id="f-pj" multiple accept="${PJ_ACCEPT}" hidden></label><small class="pj-aide">Photo, PDF, Word, Excel… 8 Mo au plus par fichier. Visible seulement par les gestionnaires.</small>` : "") + `</div>`
        + `<div class="msg" aria-live="polite"></div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Annuler</button>`
        + (nv ? "" : (st.repetition !== "aucune" && pre.date ? `<button type="button" class="btn dang" data-a="sup1">Retirer le ${esc(fr(deIso(pre.date), { day: "numeric", month: "long" }))}</button>` : "") + `<button type="button" class="btn dang" data-a="sup">Supprimer${st.repetition !== "aucune" ? " la série" : ""}</button>`)
        + `<button type="button" class="btn prim" data-a="ok">${nv ? "Réserver" : "Enregistrer"}</button></div>`;
      const q = s => box.querySelector(s);
      q("#f-rep").value = st.repetition;
      q("#f-jour").onchange = () => { const on = q("#f-jour").checked; q("#f-heures").hidden = on;
        if (!on && journee(st)) { q("#f-deb").value = "08:00"; q("#f-fin").value = "18:00"; }
        lireF(); verifier(); majDossier(); };
      q("#f-rep").onchange = () => { q("#l-frep").style.visibility = q("#f-rep").value === "aucune" ? "hidden" : "visible"; verifier(); };
      const bf = q('[data-a="fermer-jour"]'); if (bf) bf.onclick = () => fermerJour();
      box.querySelectorAll("[data-cs]").forEach(b => b.onclick = () => { lireF(); st.salle = b.dataset.cs;
        if (st.dos && Array.isArray(st.dos.options)) { const ids = optionsSalle(st.salle).map(o => o.id); st.dos.options = st.dos.options.filter(o => ids.includes(o.id)); }
        dessiner(); });
      box.querySelectorAll("[data-opt]").forEach(c => c.onchange = () => {
        lireF(); const id = c.dataset.opt, l = optionsDe(st).filter(o => o.id !== id);
        if (c.checked) { const o = optionsSalle(st.salle).find(x => x.id === id); if (o) l.push({ id: o.id, nom: o.nom, prix: o.prix || "" }); }
        st.dos.options = l;
        if (!valTouche) { st.valeur = ""; q("#f-val").value = ""; }   // la valeur repart du tarif + options (figée à l'enregistrement)
        majDossier(); });
      ["#f-date", "#f-deb", "#f-fin", "#f-frep"].forEach(s => q(s).addEventListener("change", () => { lireF(); verifier(); majDossier(); }));
      ["#f-qui", "#f-val", "#f-fac", "#f-deb", "#f-fin"].forEach(s => q(s).addEventListener("input", () => { lireF(); majDossier(); }));
      q("#f-val").addEventListener("input", () => { valTouche = true; });
      q("#f-statut").onchange = () => { lireF(); verifier(); majDos(); };
      brancherDos();
      brancherSugg(); majDossier();
      q('[data-a="x"]').onclick = f.fermer;
      q('[data-a="ok"]').onclick = enregistrer;
      const sp = q('[data-a="sup"]'); if (sp) sp.onclick = () => supprimer();
      const s1 = q('[data-a="sup1"]'); if (s1) s1.onclick = () => supprimer(pre.date);
      // Retrait d'une pièce jointe : elle disparaît aussi du dossier (photo d'état des lieux, document d'une pièce).
      box.querySelectorAll("[data-pjx]").forEach(b => b.onclick = () => { lireF(); const [p] = st.pj.splice(Number(b.dataset.pjx), 1);
        if (p && st.dos) { Object.values(st.dos.edl || {}).forEach(x => Object.values((x && x.items) || {}).forEach(v => { if (v.ph) v.ph = v.ph.filter(id => id !== p.id); }));
          Object.values(st.dos.pieces || {}).forEach(v => { if (v && v.pj === p.id) delete v.pj; }); }
        dessiner(); dire("Pièce jointe retirée : touchez « Enregistrer » pour confirmer."); });
      box.querySelectorAll("[data-pjv]").forEach(b => b.onclick = () => { const p = st.pj[Number(b.dataset.pjv)]; if (p) voirPj(p, b); });
      const fp = q("#f-pj");
      if (fp) fp.onchange = async () => {
        lireF(); const fichiers = [...fp.files].slice(0, PJ_NB - st.pj.length); fp.value = "";
        for (const fi of fichiers) await envoyerPj(fi);
        if (!nv && fichiers.length) dire("Pensez à enregistrer la réservation pour garder les pièces jointes.");
      };
      verifier();
    }
    /* Envoi d'un fichier (pièce jointe de la réservation) ; rend la pièce jointe, ou rien en cas d'erreur (message affiché). */
    async function envoyerPj(fi, progres0) {
      const progres = progres0 || ((x, et) => jaugeFlot("📎 " + fi.name, x, et));   // jauge pour tout fichier envoyé
      const ext = (fi.name.split(".").pop() || "").toLowerCase();
      if (!PJ_EXT.includes(ext)) { dire("« " + esc(fi.name) + " » : type de fichier non accepté.", "err"); return null; }
      st.envois++; dessiner();
      let msg = "", pj = null;
      try {
        if (progres) progres(0, "préparation");
        const d = await preparerPj(fi);
        if (d.contenu64.length * 3 / 4 > PJ_MAX) throw new Error("« " + fi.name + " » est trop lourd : 8 Mo au plus.");
        const blob = d.nom === fi.name ? fi : await (await fetch("data:" + d.type + ";base64," + d.contenu64)).blob();
        const mini = d.mini; delete d.mini;
        try { const j = await api("pj-ajouter", d, progres && (x => progres(x, "envoi"))); pj = j.pj;
          // Dossier Drive de la commune : noté dans ses réglages la première fois (ouverture et partage depuis ⚙️ Paramètres).
          { const dv = (DATA.reglages || {}).drive || {}; if (j.dossier && j.dossier !== dv.dossier && gestion()) api("reglages-dossier", { drive: { dossier: j.dossier }, pieces: piecesListe() }).then(k => { DATA.reglages = Object.assign({}, DATA.reglages, { drive: Object.assign({}, dv, k.drive || { dossier: j.dossier }) }); }).catch(() => {}); }
          // Rangé sur GitHub faute de Drive : signalé une fois par session (diagnostic).
          if (j.stockage === "github" && !window.__driveSignale) { window.__driveSignale = true; toast("Drive indisponible : fichier gardé dans le dépôt de secours" + (j.driveErreur ? " (" + j.driveErreur.slice(0, 80) + ")" : "") + "."); } }
        catch (er) {   // sans réseau : fichier gardé sur l'appareil, envoyé avec la réservation au retour du réseau
          if (!er.reseau) throw er;
          pj = { id: "loc-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), nom: d.nom, type: d.type, taille: blob.size, local: true };
          st.locaux = st.locaux || {}; st.locaux[pj.id] = blob; msg = "Hors ligne : « " + d.nom + " » est gardé sur l'appareil."; HORS_LIGNE = true; marquerReseau();
        }
        st.apercus[pj.id] = URL.createObjectURL(blob); if (mini) (st.minis = st.minis || {})[pj.id] = mini; st.pj.push(pj);
      } catch (er) { msg = er.message; }
      if (!progres0) jaugeFlot(null);
      st.envois--; lireF(); dessiner(); if (msg) dire(esc(msg), pj ? "" : "err");
      return pj;
    }
    const pieceDuPj = id => { const ed = (st.dos || {}).edl || {}, cv = (st.dos || {}).conv || {};
      if (cv.pj === id) return titreDoc("conv"); if (cv.pjVierge === id) return titreDoc("conv") + " (à signer)";
      for (const sn of ["entree", "sortie"]) { const x = ed[sn] || {}; if (x.pj === id) return SENS_EDL[sn]; const it = Object.entries(x.items || {}).find(([, v]) => (v.ph || []).includes(id)); if (it) { const pt = tousPointsEdl().find(p => p.id === it[0]); return "Photo " + (sn === "entree" ? "entrée" : "sortie") + (pt ? " · " + pt.nom : ""); } }
      const e = Object.entries((st.dos || {}).pieces || {}).find(([, v]) => v && v.pj === id); if (!e) return ""; const pc = piecesListe().concat(st.dos.extra || []).find(x => x.id === e[0]); return pc ? pc.nom : ""; };
    // État des lieux envoyé : noté dans le dossier et enregistré tout de suite (il devient verrouillé).
    async function noterEnvoi(sn, a, resId) {
      marquerEnvoi(st.dos, sn, a);
      try { const j = await api("reserver", { reservation: Object.assign({}, st, { id: resId, dossier: st.dos }) }); st.modifie_le = j.reservation.modifie_le; majTout(j.reservation); rendre(); } catch (e) { toast("Envoi fait, mais pas encore noté dans le dossier : " + e.message); }
      majDos();
    }
    async function urlPj(p) {
      if (st.apercus[p.id]) return st.apercus[p.id];
      if (p.local) { const b = (st.locaux || {})[p.id] || await ATTENTE.fichier(p.id); if (!b) throw new Error("Fichier gardé sur un autre appareil."); return (st.apercus[p.id] = URL.createObjectURL(b)); }
      const jg = jaugeOuverture(p.nom, p.taille); let j;
      try { j = await api("pj-lire", { reservation: r.id, pj: p.id }); jg.fin(true); } catch (e) { jg.fin(false); throw e; }
      const bin = atob(j.contenu64), oct = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) oct[i] = bin.charCodeAt(i);
      return (st.apercus[p.id] = URL.createObjectURL(new Blob([oct], { type: typePj(j.type || p.type || "image/jpeg", p.nom) })));
    }
    async function voirPj(p, b) {
      if (p.local && !st.apercus[p.id]) try { await urlPj(p); } catch (e) { return dire(esc(e.message), "err"); }
      if (st.apercus[p.id]) return afficherPj(p, st.apercus[p.id], p.type || "", false);
      if (!r || !pjListe(r).some(x => x.id === p.id)) return;
      if (b) { b.disabled = true; b.dataset.txt = b.innerHTML; b.innerHTML = "⏳ ouverture…"; } dire("");
      try { await ouvrirPj(r, p); dire(""); } catch (er) { dire(esc(er.message), "err"); }
      if (b) { b.disabled = false; if (b.dataset.txt) b.innerHTML = b.dataset.txt; }
    }
    const q = s => box.querySelector(s);
    const dire = (t, c) => { const m = q(".msg"); m.innerHTML = t; m.className = "msg " + (c || ""); };
    // Fiche retenue : celle choisie dans la liste tant que le nom n'a pas été retapé, sinon celle qui porte ce nom.
    function ficheChoisie() {
      const ch = st.demandeur && (DATA.demandeurs || []).find(d => d.id === st.demandeur);
      return ch && nomCle(ch.nom) === nomCle(st.qui) ? ch : ficheDe({ demandeur: "", qui: st.qui });
    }
    /* Recherche au fil de la frappe : fiches d'abord, puis noms déjà utilisés sans fiche, puis « Créer la fiche ». */
    let choixSugg = [], idxSugg = -1;
    function suggerer() {
      const inp = q("#f-qui"), box2 = q("#f-sugg"), t = nomCle(inp.value);
      const score = n => { const k = nomCle(n); return !t ? 1 : k.startsWith(t) ? 0 : k.split(/[\s'’-]+/).some(m => m.startsWith(t)) ? 1 : k.includes(t) ? 2 : -1; };
      const fiches = (DATA.demandeurs || []).map(d => ({ d, sc: score(d.nom) })).filter(x => x.sc >= 0).sort((a, b) => a.sc - b.sc || a.d.nom.localeCompare(b.d.nom, "fr")).slice(0, 8);
      const avec = new Set((DATA.demandeurs || []).map(d => nomCle(d.nom)));
      const noms = t ? DATA.qui.filter(n => !avec.has(nomCle(n))).map(n => ({ n, sc: score(n) })).filter(x => x.sc >= 0).sort((a, b) => a.sc - b.sc || a.n.localeCompare(b.n, "fr")).slice(0, 4) : [];
      choixSugg = fiches.map(x => ({ type: "fiche", d: x.d })).concat(noms.map(x => ({ type: "nom", n: x.n })));
      if (t && !(DATA.demandeurs || []).some(d => nomCle(d.nom) === t)) choixSugg.push({ type: "creer", n: inp.value.trim() });
      idxSugg = choixSugg.length && t ? 0 : -1;
      if (!choixSugg.length) { box2.hidden = true; inp.setAttribute("aria-expanded", "false"); return; }
      box2.innerHTML = choixSugg.map((c, i) => `<div class="sg${i === idxSugg ? " on" : ""}" role="option" data-sg="${i}">`
        + (c.type === "fiche" ? `<b>📇 ${esc(c.d.nom)}</b><small>${esc([lib(TYPES, c.d.type), c.d.contact, c.d.telephone].filter(Boolean).join(" · "))}</small>`
          : c.type === "nom" ? `<b>${esc(c.n)}</b><small>déjà utilisé, sans contact</small>` : `<b>＋ Créer le contact « ${esc(c.n)} »</b>`) + `</div>`).join("");
      box2.hidden = false; inp.setAttribute("aria-expanded", "true");
    }
    function choisir(i) {
      const c = choixSugg[i], inp = q("#f-qui"); if (!c) return;
      q("#f-sugg").hidden = true; inp.setAttribute("aria-expanded", "false");
      if (c.type === "creer") return ficheDemandeur({ nom: c.n, type: "association" }, d => { st.qui = d.nom; st.demandeur = d.id; inp.value = d.nom; majDossier(); });
      inp.value = c.type === "fiche" ? c.d.nom : c.n; st.qui = inp.value; st.demandeur = c.type === "fiche" ? c.d.id : "";
      lireF(); majDossier(); q("#f-obj").focus();
    }
    function brancherSugg() {
      const inp = q("#f-qui"), box2 = q("#f-sugg");
      inp.addEventListener("input", suggerer);
      inp.addEventListener("focus", () => { if (!inp.value) suggerer(); });
      inp.addEventListener("blur", () => setTimeout(() => { box2.hidden = true; inp.setAttribute("aria-expanded", "false"); }, 150));
      inp.addEventListener("keydown", e => {
        if (box2.hidden) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); idxSugg = (idxSugg + (e.key === "ArrowDown" ? 1 : -1) + choixSugg.length) % choixSugg.length; box2.querySelectorAll(".sg").forEach((x, k) => x.classList.toggle("on", k === idxSugg)); }
        else if (e.key === "Enter" && idxSugg >= 0) { e.preventDefault(); choisir(idxSugg); }
        else if (e.key === "Escape") { box2.hidden = true; }
      });
      box2.addEventListener("mousedown", e => { const x = e.target.closest("[data-sg]"); if (x) { e.preventDefault(); choisir(+x.dataset.sg); } });
    }
    /* Lien avec la fiche du demandeur (par le nom) et valeur locative / montant facturé / avantage accordé. */
    function majDossier() {
      const fi = ficheChoisie(), el = q("#f-fiche");
      const pl = st.id ? ` <button type="button" class="lien" data-a="planning">📅 Voir au planning</button>` : "";
      el.innerHTML = (!st.qui ? "" : fi ? `📇 Contact : <b>${esc(fi.nom)}</b> · ${esc(lib(TYPES, fi.type))} <button type="button" class="lien" data-a="fiche">Ouvrir le contact</button>`
        : `Pas de contact pour « ${esc(st.qui)} ». <button type="button" class="lien" data-a="fiche">Créer le contact</button>`) + (st.qui ? pl : "");
      const bpl = el.querySelector('[data-a="planning"]'); if (bpl) bpl.onclick = () => allerAuPlanning((pre && pre.date) || st.date);
      majDos();
      const bt = el.querySelector('[data-a="fiche"]');
      const bn = q('[data-a="nouv-client"]'); if (bn) bn.onclick = () => { lireF(); const ex = ficheChoisie(); ficheDemandeur(ex ? { nom: "", type: "association" } : { nom: st.qui, type: "association" }, d => { st.qui = d.nom; q("#f-qui").value = d.nom; lireF(); st.demandeur = d.id; majDossier(); }); };
      if (bt) bt.onclick = () => ficheDemandeur(fi || { nom: st.qui, type: "association" }, d => { st.qui = d.nom; q("#f-qui").value = d.nom; lireF(); st.demandeur = d.id; majDossier(); });
      // Horaires ou salle changés sans toucher à la valeur : elle repart du tarif actuel (elle sera figée à l'enregistrement).
      if (!valTouche && saisi(st.valeur) && (st.salle !== orig.salle || st.debut !== orig.debut || st.fin !== orig.fin)) { q("#f-val").value = ""; st.valeur = ""; }
      const sa = salle(st.salle), va = valeurAuto(st), r0 = Object.assign({}, st, { demandeur: fi ? fi.id : "" });
      q("#f-val").placeholder = va ? String(Math.round(va * 100) / 100) + " (tarif)" : "pas de tarif";
      q("#f-fac").placeholder = String(Math.round(factureDe(Object.assign({}, r0, { facture: "" })) * 100) / 100) + (fi && GRATUITS.includes(fi.type) ? " (gratuit)" : " (tarif)");
      const v = valeurDe(r0), fa = factureDe(r0), av = Math.max(0, v - fa);
      q("#f-valinfo").innerHTML = (num(sa.tarif_heure) || num(sa.tarif_journee) ? `Tarif de la salle : ${[num(sa.tarif_heure) ? euros(sa.tarif_heure) + "/h" : "", num(sa.tarif_journee) ? euros(sa.tarif_journee) + " forfait" : ""].filter(Boolean).join(", ")}.`
          : `Pas de tarif pour ${esc(sa.nom)} : renseignez-le dans ⚙️ Paramètres › Salles, ou saisissez la valeur.`)
        + (v ? ` Avantage accordé : <b>${euros(av)}</b>${st.repetition !== "aucune" ? " par séance" : ""}.` : "") + (saisi(st.valeur) ? " Prix figé pour cette réservation." : " Le prix du tarif sera figé à l'enregistrement.");
    }
    /* ── Dossier : étapes, pièces à fournir, caution, clés ── */
    // 22/12 : « autre document » déposé par le demandeur, rangé comme convention signée ou comme une pièce (cochée), depuis le dossier
    function rangerDepose(pj, v) {
      const a = iso(new Date()), D = st.dos; D.deposes = (D.deposes || []).map(x => x.pj === pj ? Object.assign({}, x, { vu: a }) : x);
      const e = etatDossier(Object.assign({}, st, { dossier: "" }), st.dos);
      if (v === "conv") { D.conv = Object.assign({}, D.conv, { pj, fait: a, mode: "papier" }); const pc = convPiece(e.pieces); if (pc) { D.pieces = D.pieces || {}; D.pieces[pc.id] = Object.assign({}, D.pieces[pc.id], { recu: a, pj }); } }
      else { D.pieces = D.pieces || {}; D.pieces[v] = Object.assign({}, D.pieces[v], { recu: a, pj }); }
      majDos(); toast(v === "conv" ? "Rangé comme convention signée : enregistrez la réservation pour le garder." : "Rangé et coché : enregistrez la réservation pour le garder.");
    }
    function majDos() {
      const ec = q("#f-edlc"); if (ec) ec.innerHTML = ["entree", "sortie"].map(sn => { const x = ((st.dos || {}).edl || {})[sn] || {};
        return `<label title="Se coche dès que l'état des lieux est fait"><input type="checkbox" disabled${x.fait ? " checked" : ""}> ${SENS_EDL[sn]}${x.fait ? ` <small>(${esc(fr(deIso(x.fait), { day: "numeric", month: "short" }))})</small>` : ""}</label>`; }).join("");
      const el = q("#f-dos"); if (!el) return;
      const e = etatDossier(Object.assign({}, st, { dossier: "" }), st.dos), d = st.dos, c = d.caution || {}, k = d.cles || {}, ix = ETAPES.indexOf(st.statut);
      const fait = e.pieces.filter(p => p.ok).length, retirees = piecesListe().filter(p => (d.retirees || []).includes(p.id));
      // Convention : rédigée depuis le modèle de la commune, sur la ligne de la pièce « convention » (ou sur sa propre ligne si la pièce n'est pas demandée).
      const cv = d.conv || {}, pc = convPiece(e.pieces), vierge = cv.pjVierge && !cv.fait && st.pj.find(x => x.id === cv.pjVierge), cdoc = cv.pj && st.pj.find(x => x.id === cv.pj);
      // 23/12 : une salle qui a ses documents importés n'utilise plus les modèles typés de l'appli (convention, règlement, bordereau) — sauf ce qui est déjà fait
      const modeDocs = documentsSalle(st.salle).length > 0;
      const convAct = () => (cv.envoi || (modeDocs && !cv.fait && !cv.pj) ? "" : `<button type="button" class="dp-doc" data-conv="1">📝 ${cv.fait ? "refaire" : "rédiger"}</button>`)
        + (vierge ? `<button type="button" class="dp-doc" data-dpv="${esc(vierge.id)}" title="Convention pré-remplie envoyée ou à envoyer pour signature">📄 à signer</button>` : "")
        + (cdoc ? `<button type="button" class="dp-doc" data-dsend="${esc(cdoc.id)}" data-sn="conv" aria-label="Envoyer la convention par e-mail">✉️</button>` : "")
        + (cv.depose && !cv.fait && st.pj.some(x => x.id === cv.depose.pj) ? `<button type="button" class="dp-doc dep-ok" data-dver="${esc(cv.depose.pj)}">🔍 Vérifier</button>` : "")
        // 22/12 : supprimer la convention, même signée ou envoyée, pour recommencer
        + (cv.fait || cv.pj || cv.pjVierge || cv.envoi || cv.aSigner || cv.sign || cv.brouillon ? `<button type="button" class="dp-doc" data-convx="1" title="Supprimer cette convention (même signée ou envoyée) pour en refaire une">🗑️ supprimer</button>` : "");
      const convNote = () => cv.envoi ? `<small class="petit dp-env">🔒 envoyée à ${esc(cv.envoi.a)} le ${esc(fr(deIso(cv.envoi.le), { day: "numeric", month: "short" }))} : verrouillée</small>`
        : cv.aSigner && !cv.fait ? `<small class="petit dp-env">✉️ envoyée à signer à ${esc(cv.aSigner.a)} le ${esc(fr(deIso(cv.aSigner.le), { day: "numeric", month: "short" }))}</small>`
        : cv.depose && !cv.fait ? `<small class="petit dp-env dp-dep">📥 renvoyée signée par le demandeur le ${esc(fr(deIso(cv.depose.le), { day: "numeric", month: "short" }))} : à vérifier</small>`
        : cv.brouillon && !cv.fait ? `<small class="petit dp-env">💾 préparée le ${esc(fr(deIso(cv.brouillon), { day: "numeric", month: "short" }))}, à signer</small>` : "";
      el.innerHTML = `<summary><b>Dossier</b> <span class="petit">${st.statut === "annulee" ? "annulé" : e.pieces.length ? fait + "/" + e.pieces.length + " pièce" + (e.pieces.length > 1 ? "s" : "") : "aucune pièce demandée"}${e.retard ? ' · <span class="ko">pièce en retard</span>' : e.complet && e.pieces.length ? " · complet" : ""}</span></summary>`
        + `<div class="etape-l"><span>Étape <b>${st.statut === "annulee" ? "✖ Annulée" : (ix + 1) + "/" + ETAPES.length + " · " + esc(lib(STATUTS, st.statut).replace(/ \(.*\)$/, ""))}</b></span><button type="button" class="lien" data-a="etchg" aria-expanded="${ETAPE_OUV ? "true" : "false"}">${ETAPE_OUV ? "fermer" : "changer"}</button></div>`
        + (ETAPE_OUV ? `<div class="etapes">${ETAPES.map((x, i) => `<button type="button" class="et${i < ix ? " passe" : i === ix ? " cour" : ""}" data-et="${x}" title="${esc(lib(STATUTS, x))}"><i>${i + 1}</i><span>${esc(lib(STATUTS, x).replace(/^\S+ /, "").replace(/ \(.*\)$/, ""))}</span></button>`).join("")}<button type="button" class="et${st.statut === "annulee" ? " cour" : ""}" data-et="annulee" title="Annuler la réservation"><i>✖</i><span>Annulée</span></button></div>`
          + `<ul class="petit etape-aide"><li><b>Demande</b> : reçue, pas encore traitée</li><li><b>Pré-réservée</b> : salle bloquée, en attente de confirmation ou des pièces</li><li><b>Confirmée</b> : réservation acceptée</li><li><b>Clés remises</b> : la location a commencé</li><li><b>Terminée</b> : clés rendues</li><li><b>Soldée</b> : tout est payé, caution réglée</li><li><b>Annulée</b> : la salle est libérée</li></ul>` : "")
        + `<div class="dos-t">Actions</div><div class="dos-btns">${boutonTel(telDe(st, d, typeof ficheChoisie === "function" ? ficheChoisie() : null), st.qui)}<button type="button" class="lien" data-a="gantt">📊 Voir le Gantt du dossier</button><button type="button" class="lien" data-a="dossier-env">📦 Envoyer le dossier au demandeur</button>${["soldee", "annulee"].includes(st.statut) ? "" : `<button type="button" class="lien" data-a="depot">🔗 Lien de dépôt des pièces</button>`}</div>`
        + ((d.envois || []).length ? `<details class="dos-env"><summary>📨 Dossier envoyé ${d.envois.length > 1 ? d.envois.length + " fois · dernier envoi" : ""} le ${esc(fr(new Date(d.envois[d.envois.length - 1].le), { day: "numeric", month: "short" }))} à ${esc(d.envois[d.envois.length - 1].le.slice(11, 16).replace(":", " h "))}</summary><ul class="petit">${d.envois.slice().reverse().map(x => `<li><b>${esc(fr(new Date(x.le), { weekday: "short", day: "numeric", month: "short", year: "numeric" }))} à ${esc(x.le.slice(11, 16).replace(":", " h "))}</b> → ${esc(x.a)} · ${x.pj && x.pj.length ? x.pj.length + " pièce" + (x.pj.length > 1 ? "s" : "") + " : " + x.pj.map(esc).join(", ") : "sans pièce jointe"}${x.lien ? " · lien de dépôt" : ""}</li>`).join("")}</ul></details>` : "")
        + `<div class="dos-t">À faire</div>`
        + (e.pieces.length ? e.pieces.map(p => `<div class="dp${p.retard ? " retard" : ""}"><label><input type="checkbox" data-dp="${esc(p.id)}"${p.recu ? " checked" : ""}${p.parFiche && !p.recu ? " checked disabled" : ""}> <b>${esc(p.nom)}</b></label>`
            + (p.recu ? `<span class="petit dp-info">reçue le <input type="date" data-dpd="${esc(p.id)}" value="${esc(p.recu)}"></span>` : p.depose ? `<span class="petit dp-info dp-dep">📥 déposée par le demandeur le ${esc(fr(deIso(p.depose), { day: "numeric", month: "short" }))}, à vérifier</span>` : p.parFiche ? `<span class="petit dp-info">valable (contact)</span>` : `<span class="petit dp-info${p.retard ? " ko" : ""}">${p.retard ? "⚠️ attendue avant le " : "avant le "}${esc(fr(deIso(p.du), { day: "numeric", month: "short" }))}</span>`)
            + `<span class="dp-act">` + (p.depose && p.pj && !(cv.depose && cv.depose.pj === p.pj) ? `<button type="button" class="dp-doc dep-ok" data-dver="${esc(p.pj)}">🔍 Vérifier</button>` : "") + (p === pc ? convAct() : "")
              + (() => { const dc = (p !== pc || modeDocs) && docDePiece(st.salle, p.nom); return dc ? `<button type="button" class="dp-doc" data-docf="${esc(dc.id)}">✍️ ${p.recu ? "refaire" : "remplir et signer"}</button>` + (((d.docs || {})[dc.id] || {}).fait ? `<button type="button" class="dp-doc" data-docsup="doc:${esc(dc.id)}">🗑️ supprimer</button>` : "") : ""; })() + (p.pj && st.pj.some(x => x.id === p.pj) ? `<button type="button" class="dp-doc" data-dpv="${esc(p.pj)}">📄 voir</button>` : `<label class="dp-doc">📎 joindre<input type="file" data-dpf="${esc(p.id)}" accept="${PJ_ACCEPT}" hidden></label>`) + `</span>`
            + `<button type="button" class="pj-x" data-dpx="${esc(p.id)}" data-extra="${p.extra ? 1 : ""}" aria-label="Retirer ${esc(p.nom)} de ce dossier">✕</button>${p === pc ? convNote() : ""}</div>`).join("") : `<p class="petit">Aucune pièce pour ce type de demandeur.</p>`)
        + (pc || (modeDocs && !cv.fait && !cdoc) ? "" : `<div class="dp"><label><input type="checkbox" disabled${cv.fait ? " checked" : ""}> <b>${esc(titreDoc("conv"))}</b></label><span class="petit dp-info">${cv.fait ? "signée le " + esc(fr(deIso(cv.fait), { day: "numeric", month: "short" })) + (cv.mode === "papier" ? " (papier)" : "") : "facultative"}</span>`
            + `<span class="dp-act">${convAct()}${cdoc ? `<button type="button" class="dp-doc" data-dpv="${esc(cdoc.id)}">📄 voir</button>` : ""}</span><span class="pj-x" aria-hidden="true" style="visibility:hidden">✕</span>${convNote()}</div>`)
        + (() => { const bo = d.bord || {}, bdoc = bo.pj && st.pj.find(x => x.id === bo.pj);
            if (!bdoc && modeDocs) return "";   // 23/12 : le bordereau de la commune (reproduit à l'identique) remplace celui de l'appli
            return `<div class="dp"><label><input type="checkbox" disabled${bdoc ? " checked" : ""}> <b>📨 Bordereau d'envoi et attestation</b></label><span class="petit dp-info">${bdoc ? "préparé le " + esc(fr(deIso(bo.le), { day: "numeric", month: "short" })) + " · part avec « Envoyer le dossier complet »" : "accompagne la convention et le règlement"}</span>`
              + `<span class="dp-act"><button type="button" class="dp-doc" data-bord="imp">🖨️ imprimer</button><button type="button" class="dp-doc" data-bord="ranger" title="Préparer le PDF et le ranger dans le dossier">📄 ${bdoc ? "refaire" : "préparer"}</button>${bdoc ? `<button type="button" class="dp-doc" data-dpv="${esc(bdoc.id)}">📄 voir</button><button type="button" class="dp-doc" data-docsup="bord">🗑️ supprimer</button>` : ""}</span><span class="pj-x" aria-hidden="true" style="visibility:hidden">✕</span></div>`; })()
        // 📜 Règlement intérieur de la salle (23/12) : défini dans les Paramètres, il s'ouvre ici et se signe à part, en un seul exemplaire.
        + (() => { const rg = reglementConf(st.salle), rt = reglTexte(), arts = reglPour(rt.articles, st.salle).filter(a => a.titre || a.texte); if (!rg.chemin && !rg.lien && !arts.length) return "";
            if (modeDocs && !(d.regl || {}).fait) return "";
            const x = d.regl || {}, rdoc = x.pj && st.pj.find(y => y.id === x.pj), propre = rg.propre || reglPropre(rt.articles, st.salle);
            return `<div class="dp"><label><input type="checkbox" disabled${x.fait ? " checked" : ""}> <b>📜 Règlement intérieur${propre ? " de la salle" : ""}</b></label><span class="petit dp-info">${x.fait ? "signé le " + esc(fr(deIso(x.fait), { day: "numeric", month: "short" })) + (x.mode === "papier" ? " (papier)" : "") : arts.length ? "à faire signer par l'utilisateur" : "à lire par le demandeur (lien dans les e-mails et sur la page de dépôt)"}</span>`
              + `<span class="dp-act">${arts.length ? `<button type="button" class="dp-doc" data-rgs="1">✍️ ${x.fait ? "refaire" : "faire signer"}</button>` : ""}${rdoc ? `<button type="button" class="dp-doc" data-dpv="${esc(rdoc.id)}">📄 voir le signé</button>` : `<button type="button" class="dp-doc" data-rgv="1">👁 voir</button>`}${(x.fait || x.pj) ? `<button type="button" class="dp-doc" data-docsup="regl" title="Supprimer ce document (même signé ou envoyé) pour le refaire">🗑️ supprimer</button>` : ""}</span><span class="pj-x" aria-hidden="true" style="visibility:hidden">✕</span></div>`; })()
        // 📄 Documents de la commune pour cette salle (23/12) : remplis avec la réservation, signés en un exemplaire.
        + documentsSalle(st.salle).filter(dc => !e.pieces.some(p => (p !== pc || modeDocs) && memeNom(dc.nom, p.nom))).map(dc => { const x = (d.docs || {})[dc.id] || {}, xd = x.pj && st.pj.find(y => y.id === x.pj), sig = dc.signer || /data-sig="utilisateur"/.test(dc.pages.join(""));
            return `<div class="dp"><label><input type="checkbox" disabled${x.fait ? " checked" : ""}> <b>📄 ${esc(dc.nom)}</b></label><span class="petit dp-info${!x.fait && dc.obligatoire ? " ko" : ""}">${x.fait ? (sig && x.mode !== "rempli" ? "signé" : "rempli") + " le " + esc(fr(deIso(x.fait), { day: "numeric", month: "short" })) + (x.mode === "papier" ? " (papier)" : "") : (dc.obligatoire ? "⭐ obligatoire · " : "facultatif · ") + (sig ? "à remplir et faire signer" : "à remplir")}</span>`
              + `<span class="dp-act"><button type="button" class="dp-doc" data-docf="${esc(dc.id)}">✍️ ${x.fait ? "refaire" : sig ? "remplir et signer" : "remplir"}</button>${xd ? `<button type="button" class="dp-doc" data-dpv="${esc(xd.id)}">📄 voir</button>` : ""}${x.fait || x.pj ? `<button type="button" class="dp-doc" data-docsup="doc:${esc(dc.id)}" title="Supprimer ce document (même signé ou envoyé) pour le refaire">🗑️ supprimer</button>` : ""}</span><span class="pj-x" aria-hidden="true" style="visibility:hidden">✕</span></div>`; }).join("")
        // États des lieux : au même niveau que les autres documents (case cochée dès qu'il est fait).
        + ["entree", "sortie"].map(sn => { const x = (d.edl || {})[sn] || {}, doc = x.pj && st.pj.find(y => y.id === x.pj), jr = (pre && pre.date) || st.date, le = sn === "entree" ? jr : (jr ? iso(ajJ(deIso(jr), 1)) : "");
            return `<div class="dp"><label><input type="checkbox" disabled${x.fait ? " checked" : ""}> <b>${SENS_EDL[sn]}</b></label>`
              + `<span class="petit dp-info">${edlObligatoire(st.salle) && !x.fait ? `<span class="ko">⭐ obligatoire</span> · ` : ""}${x.fait ? "fait le " + esc(fr(deIso(x.fait), { day: "numeric", month: "short" })) + (x.mode === "papier" ? " (papier)" : " (signé)") : (Object.keys(x.items || {}).length ? "commencé · " : "") + (le ? "le " + esc(fr(deIso(le), { day: "numeric", month: "short" })) : "")}</span>`
              + `<span class="dp-act">${x.envoi ? "" : `<button type="button" class="dp-doc" data-edl="${sn}">📝 ${x.fait ? "refaire" : "faire"}</button>`}${x.fait || x.pj || x.envoi ? `<button type="button" class="dp-doc" data-docsup="edl:${sn}" title="Supprimer cet état des lieux (même signé ou envoyé) pour le refaire">🗑️ supprimer</button>` : ""}`
              + (doc ? `<button type="button" class="dp-doc" data-dpv="${esc(doc.id)}">📄 voir</button><button type="button" class="dp-doc" data-dsend="${esc(doc.id)}" data-sn="${sn}" aria-label="Envoyer par e-mail">✉️</button>` : "") + `</span>` + `<span class="pj-x" aria-hidden="true" style="visibility:hidden">✕</span>`
              + (x.envoi ? `<small class="petit dp-env">🔒 envoyé à ${esc(x.envoi.a)} le ${esc(fr(deIso(x.envoi.le), { day: "numeric", month: "short" }))} : verrouillé</small>` : "") + `</div>`; }).join("")
        + e.autres.map(x => { const doc = st.pj.find(y => y.id === x.pj); return doc ? `<div class="dp"><label><input type="checkbox" disabled> <b>${esc(doc.nom)}</b></label><span class="petit dp-info dp-dep">📥 autre document déposé par le demandeur le ${esc(fr(deIso(String(x.le).slice(0, 10)), { day: "numeric", month: "short" }))}</span>`
            + `<span class="dp-act"><button type="button" class="dp-doc dep-ok" data-dver="${esc(x.pj)}">🔍 Vérifier</button></span><span class="pj-x" aria-hidden="true" style="visibility:hidden">✕</span></div>` : ""; }).join("")
        + (retirees.length ? `<p class="petit">Retirée${retirees.length > 1 ? "s" : ""} de ce dossier : ${retirees.map(p => `<button type="button" class="lien" data-dpr="${esc(p.id)}">${esc(p.nom)} (remettre)</button>`).join(", ")}</p>` : "")
        + `<div class="dp-plus"><input type="text" id="f-dpn" maxlength="80" placeholder="Pièce ponctuelle (plan de table, autorisation de buvette…)"><button type="button" class="btn" data-a="dpplus">+ Ajouter</button></div>`
        + `<div class="dos-t">Caution</div><div class="dos-g"><label>Montant (€)<input type="text" inputmode="decimal" data-dc="montant" value="${esc(c.montant || "")}"></label><label>Reçue le<input type="date" data-dc="recue" value="${esc(c.recue || "")}"></label><label>Rendue le<input type="date" data-dc="rendue" value="${esc(c.rendue || "")}"></label><label>Encaissée le<input type="date" data-dc="encaissee" value="${esc(c.encaissee || "")}"></label></div>`
        + `<div class="dos-t">Clés</div><div class="dos-g"><label>Remises le<input type="date" data-dk="remises" value="${esc(k.remises || "")}"></label><label>À qui<input type="text" data-dk="a" maxlength="60" value="${esc(k.a || "")}"></label><label>Rendues le<input type="date" data-dk="rendues" value="${esc(k.rendues || "")}"></label></div>`;
    }
    function brancherDos() {
      const el = q("#f-dos"); if (!el) return;
      const d = () => st.dos, auj = () => iso(new Date());
      const avancer = cible => { const i = ETAPES.indexOf(st.statut), j = ETAPES.indexOf(cible); if (i >= 0 && j > i) { st.statut = cible; q("#f-statut").value = cible; } };
      el.addEventListener("change", ev => { const sg = ev.target.closest && ev.target.closest("[data-drg]"); if (sg && sg.value) rangerDepose(sg.dataset.drg, sg.value); });
      el.addEventListener("click", ev => {
        const t = ev.target;
        if (t.closest('[data-a="etchg"]')) { ETAPE_OUV = !ETAPE_OUV; return majDos(); }
        const et = t.closest("[data-et]"); if (et) { st.statut = et.dataset.et; q("#f-statut").value = st.statut; ETAPE_OUV = false; lireF(); verifier(); return majDos(); }
        const x = t.closest("[data-dpx]"); if (x) { const id = x.dataset.dpx; if (x.dataset.extra) d().extra = (d().extra || []).filter(p => p.id !== id); else d().retirees = [...new Set((d().retirees || []).concat(id))]; if (d().pieces) delete d().pieces[id]; return majDos(); }
        const dv = t.closest("[data-dpv]"); if (dv) { const p = st.pj.find(x => x.id === dv.dataset.dpv); if (p) voirPj(p, dv); return; }
        const ds = t.closest("[data-dsend]"); if (ds) { const p = st.pj.find(x => x.id === ds.dataset.dsend);
          if (!r || !p || !pjListe(r).some(x => x.id === p.id)) return dire("Enregistrez d'abord la réservation pour envoyer ce document.", "err");
          const fi = ficheChoisie(), sn = ds.dataset.sn;
          return envoyerDocument({ resId: r.id, pj: p, a: ((d().edl || {})[sn] || {}).envoi ? d().edl[sn].envoi.a : (fi && fi.email) || "",
            vars: varsCourriel(Object.assign({}, st, { date: (pre && pre.date) || st.date }), p, sn), apres: a => noterEnvoi(sn, a, r.id) }); }
        // Convention et état des lieux enregistrent la réservation : le demandeur doit être indiqué avant.
        const sansQui = () => { if ((st.qui || "").trim()) return false; dire("Indiquez d'abord pour qui est la réservation (champ « Pour qui »), puis ouvrez le document.", "err");
          const c = q("#f-qui"); if (c) { c.scrollIntoView({ block: "center", behavior: "smooth" }); setTimeout(() => c.focus(), 300); } return true; };
        const ed = t.closest("[data-edl]"); if (ed) { lireF(); if (sansQui()) return; const sn = ed.dataset.edl;
          if (((d().edl || {})[sn] || {}).envoi) return dire("Cet état des lieux a été envoyé au demandeur : il est verrouillé.", "err");
          return etatDesLieux({ st, sens: sn, jour: (pre && pre.date) || st.date, fiche: ficheChoisie(), envoyerPj, voirPj, urlPj,
            apres: () => { const y = box.scrollTop; dessiner(); box.scrollTop = y; },   // tout redessiné (liste des pièces jointes comprise), à la même position
            // Enregistre la réservation sans fermer (l'état des lieux reste affiché pour relecture)
            sauver: async () => { avancer(sn === "entree" ? "cles_remises" : "terminee"); majDos(); return await enregistrer(null, true); },
            ecrire: o => {
              if (st.pj.some(p => p.local) || String(st.id).startsWith("att-")) { ATTENTE.ajouter(st, Object.assign({ sens: sn, a: o.a, pj: o.pj.id, couleur: P("couleur") || "", objet: o.objet, message: o.message })).then(loc => { majTout(loc); toast("Hors ligne : l'e-mail partira au retour du réseau."); }); return; }
              envoyerDocument({ resId: st.id, pj: o.pj, a: o.a, objet: o.objet, message: o.message, apres: async a => { await noterEnvoi(sn, a, st.id); o.apres(a); } });
            },
            envoyer: async env => {
              if (st.pj.some(p => p.local) || String(st.id).startsWith("att-")) { const loc = await ATTENTE.ajouter(st, env); majTout(loc); return { enAttente: true }; }
              await api("envoyer-doc", { reservation: st.id, pj: env.pj, a: env.a, objet: env.objet, message: env.message, couleur: env.couleur, logo: await logoData() });
              await noterEnvoi(sn, env.a, st.id); return { ok: true };
            } }); }
        if (t.closest("[data-rgv]")) { voirReglementSalle(st.salle); return; }
        const dfc = t.closest("[data-docf]"); if (dfc) { lireF(); if (sansQui()) return; const dc = documentsCommune().find(x => x.id === dfc.dataset.docf); if (!dc) return;
          const jr = (pre && pre.date) || st.date;
          // Pièce du même nom (ex. « Bordereau d'envoi ») : cochée quand le document est rangé
          const pcs = etatDossier(Object.assign({}, st, { dossier: "" }), st.dos).pieces, pcv = convPiece(pcs), pc = pcs.find(x => (x !== pcv || documentsSalle(st.salle).length > 0) && memeNom(dc.nom, x.nom));
          const majFiche = async ch => { const f2 = ficheChoisie(); if (!f2 || !f2.id) return; const patch = {};
            Object.entries(ch || {}).forEach(([k, val]) => { const n = nomCle(k), x = String(val || "").trim(); if (!x) return;
              const cle = /adresse|demeurant|domicile/.test(n) ? "adresse" : /tel|portable|mobile/.test(n) ? "telephone" : /mail|courriel/.test(n) && /@/.test(x) ? "email" : "";
              if (cle && !String(f2[cle] || "").trim() && !patch[cle]) patch[cle] = x.slice(0, 200); });
            if (!Object.keys(patch).length) return;
            try { const j = await api("demandeur", { demandeur: Object.assign({}, f2, patch) }); const i = DATA.demandeurs.findIndex(x => x.id === j.demandeur.id); if (i >= 0) DATA.demandeurs[i] = j.demandeur;
              toast("Fiche de " + (f2.nom || "ce contact") + " complétée : " + Object.keys(patch).map(k => ({ adresse: "adresse", telephone: "téléphone", email: "e-mail" })[k]).join(", ") + "."); } catch {} };
          return remplirDocument({ st, pieceId: pc ? pc.id : "", envoyerPj, voirPj, majFiche, apres: () => { const y = box.scrollTop; dessiner(); box.scrollTop = y; }, sauver: async () => { majDos(); return await enregistrer(null, true); },
            vars: () => { const f2 = ficheChoisie(), sa = salle(st.salle), fa = factureDe(Object.assign({}, st, { demandeur: f2 ? f2.id : "" })), c = d().caution || {};
              return { dateIso: jr, commune: nomCommune(), salle: sa.nom, date: fr(deIso(jr), { weekday: "long", day: "numeric", month: "long", year: "numeric" }), debut: st.debut, fin: st.fin, objet: st.objet || "", demandeur: st.qui || "",
                contact: (f2 && f2.contact) || "", adresse: (f2 && f2.adresse) || "", telephone: (f2 && f2.telephone) || "", email: (f2 && f2.email) || "", tarif: fa > 0 ? euros(fa) : "gratuit", caution: num(c.montant) ? euros(c.montant) : "" }; } }, dc); }
        const bt = t.closest("[data-bord]"); if (bt) { lireF(); if (sansQui()) return;
          (async () => { const e = etatDossier(Object.assign({}, st, { dossier: "" }), st.dos), pages = pagesBordereau(await donneesBordereau(Object.assign({}, st, { date: (pre && pre.date) || st.date }), ficheChoisie(), e.pieces));
            if (bt.dataset.bord === "imp") return imprimerPages(pages);
            const nom = "Bordereau " + ((pre && pre.date) || st.date) + " " + (st.qui || "").replace(/[^\p{L}\p{N} _-]/gu, "").slice(0, 40) + ".pdf";
            const p = await envoyerPj(new File([await pdfDePages(pages)], nom, { type: "application/pdf" }), (x, et) => jaugeFlot("📨 Bordereau", x, et)); jaugeFlot(null); if (!p) return;
            const vieux = (d().bord || {}).pj; if (vieux && vieux !== p.id) { const k = st.pj.findIndex(x => x.id === vieux); if (k >= 0) st.pj.splice(k, 1); }
            d().bord = { pj: p.id, le: iso(new Date()) }; majDos(); const j = await enregistrer(null, true); if (j && !j.erreur) toast("Bordereau rangé dans le dossier : il part avec « Envoyer le dossier complet »."); })(); return; }
        if (t.closest("[data-convok]")) { lireF(); const c = d().conv || {}; if (!c.depose) return;
          // Convention renvoyée signée par le demandeur (lien de dépôt) : validée par la mairie, elle devient la convention signée du dossier
          d().conv = Object.assign({}, c, { pj: c.depose.pj, fait: auj(), mode: "papier" });
          const pcv = convPiece(etatDossier(Object.assign({}, st, { dossier: "" }), st.dos).pieces); if (pcv) { d().pieces = d().pieces || {}; d().pieces[pcv.id] = Object.assign({}, d().pieces[pcv.id], { recu: auj(), pj: c.depose.pj }); }
          majDos(); (async () => { const j = await enregistrer(null, true); if (j && !j.erreur) toast("Convention signée validée et cochée dans le dossier."); })(); return; }
        // 24/12 : supprimer n'importe quel document du dossier (signé, envoyé, verrouillé) pour le refaire — règlement, documents importés, états des lieux, bordereau.
        const dsx = t.closest("[data-docsup]"); if (dsx) { lireF();
          const k = dsx.dataset.docsup, D0 = d(), obj = k === "regl" ? D0.regl : k === "bord" ? D0.bord : k.startsWith("edl:") ? (D0.edl || {})[k.slice(4)] : k.startsWith("doc:") ? (D0.docs || {})[k.slice(4)] : null;
          if (!obj) return;
          if (dsx.dataset.conf !== "1") { dsx.dataset.conf = "1"; dsx.textContent = (obj.envoi ? "⚠️ Déjà envoyé : " : "") + "Confirmer la suppression"; dsx.classList.add("dang"); setTimeout(() => { if (dsx.isConnected && dsx.dataset.conf === "1") { dsx.dataset.conf = ""; dsx.textContent = "🗑️ supprimer"; dsx.classList.remove("dang"); } }, 6000); return; }
          if (obj.pj) { const i = st.pj.findIndex(x => x.id === obj.pj); if (i >= 0) st.pj.splice(i, 1); Object.keys(D0.pieces || {}).forEach(pid => { if ((D0.pieces[pid] || {}).pj === obj.pj) delete D0.pieces[pid]; }); }
          if (k === "regl") delete D0.regl; else if (k === "bord") delete D0.bord; else if (k.startsWith("edl:")) { delete D0.edl[k.slice(4)]; try { localStorage.removeItem("salles-edl-" + (st.id || "nouvelle") + "-" + k.slice(4)); } catch {} } else delete D0.docs[k.slice(4)];
          majDos(); (async () => { const j = await enregistrer(null, true); if (j && !j.erreur) toast("Document supprimé : vous pouvez le refaire."); })(); return; }
        const cx = t.closest("[data-convx]"); if (cx) { lireF();
          const cvx = d().conv || {};
          if (cx.dataset.conf !== "1") { cx.dataset.conf = "1"; cx.textContent = (cvx.envoi ? "⚠️ Déjà envoyée au demandeur : " : "") + "Confirmer la suppression"; cx.classList.add("dang"); setTimeout(() => { if (cx.isConnected && cx.dataset.conf === "1") { cx.dataset.conf = ""; cx.textContent = "🗑️ supprimer"; cx.classList.remove("dang"); } }, 6000); return; }
          // Documents de la convention retirés des pièces jointes (signée, à signer) ; la pièce « convention » est décochée si elle venait de là.
          [cvx.pj, cvx.pjVierge].filter(Boolean).forEach(id => { const k = st.pj.findIndex(x => x.id === id); if (k >= 0) st.pj.splice(k, 1); });
          const pcx = convPiece(etatDossier(Object.assign({}, st, { dossier: "" }), st.dos).pieces);
          if (pcx && d().pieces && d().pieces[pcx.id] && (!d().pieces[pcx.id].pj || d().pieces[pcx.id].pj === cvx.pj)) delete d().pieces[pcx.id];
          delete d().conv; majDos();
          (async () => { const j = await enregistrer(null, true); if (j && !j.erreur) toast("Convention supprimée : vous pouvez en rédiger une nouvelle."); })(); return; }
        if (t.closest("[data-conv]") || t.closest("[data-rgs]")) { lireF(); if (sansQui()) return;
          const cle = t.closest("[data-rgs]") ? "regl" : "conv";   // 23/12 : le règlement intérieur se signe dans la même fenêtre, à part
          if (cle === "conv" && (d().conv || {}).envoi) return dire("La convention a été envoyée : elle est verrouillée.", "err");
          const fi = ficheChoisie(), jr = (pre && pre.date) || st.date, pc = cle === "conv" ? convPiece(etatDossier(Object.assign({}, st, { dossier: "" }), st.dos).pieces) : null;
          return convention({ st, cle, jour: jr, fiche: fi, pieceId: pc ? pc.id : "", envoyerPj, voirPj,
            vars: () => { const f2 = ficheChoisie(), sa = salle(st.salle), fa = factureDe(Object.assign({}, st, { demandeur: f2 ? f2.id : "" })), c = d().caution || {};
              return { commune: nomCommune(), salle: sa.nom, lieu: sa.lieu || "", capacite: sa.capacite || "", date: fr(deIso(jr), { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
                debut: st.debut, fin: st.fin, horaires: st.debut + " – " + st.fin, objet: st.objet || "", demandeur: st.qui || "", contact: (f2 && f2.contact) || "", adresse: (f2 && f2.adresse) || "",
                telephone: (f2 && f2.telephone) || "", email: (f2 && f2.email) || "", reglement: texteReglement(st.salle), tarif: fa > 0 ? euros(fa) : "gratuit", tarifNb: fa,
                acompte: fa > 0 ? euros(Math.round(fa * 30) / 100) : "", solde: fa > 0 ? euros(fa - Math.round(fa * 30) / 100) : "", caution: num(c.montant) ? euros(c.montant) : "", options: optionsDe(st).length ? optionsDe(st).map(libOption).join(", ") : "aucune" }; },
            varsMail: p => varsCourriel(Object.assign({}, st, { date: jr }), p, "conv"),
            depot: async () => { if (HORS_LIGNE || !st.id || String(st.id).startsWith("att-")) return "";
              const j = await api("depot-lien", { reservation: st.id }); if (j.reservation) { st.modifie_le = j.reservation.modifie_le; st.dos.depot = lireDossier(j.reservation).depot; majTout(j.reservation); }
              return j.jeton ? urlDepot(j.jeton) : ""; },
            apres: () => { const y = box.scrollTop; dessiner(); box.scrollTop = y; },
            sauver: async () => { majDos(); return await enregistrer(null, true); },
            ecrire: o => { const sn = o.signee ? "conv" : "conv-a";
              if (st.pj.some(p => p.local) || String(st.id).startsWith("att-")) { ATTENTE.ajouter(st, { sens: sn, a: o.a, pj: o.pj.id, couleur: P("couleur") || "", objet: o.objet, message: o.message }).then(loc => { majTout(loc); toast("Hors ligne : l'e-mail partira au retour du réseau."); o.apres(o.a); }); return; }
              envoyerDocument({ resId: st.id, pj: o.pj, a: o.a, objet: o.objet, message: o.message, apres: async a => { if (o.signee && cle === "conv") await noterEnvoi(sn, a, st.id); o.apres(a); } }); } }); }
        const drg = t.closest("[data-drg]"); if (drg) return;
        const dver = t.closest("[data-dver]"); if (dver) { if (r && r.id) verifierDepot(r, dver.dataset.dver, appl => { appl(st.dos); majDos(); }); else toast("Enregistrez d'abord la réservation."); return; }
        const dvu = t.closest("[data-dvu]"); if (dvu) { d().deposes = (d().deposes || []).map(x => x.pj === dvu.dataset.dvu ? Object.assign({}, x, { vu: auj() }) : x); return majDos(); }
        const rr = t.closest("[data-dpr]"); if (rr) { d().retirees = (d().retirees || []).filter(i => i !== rr.dataset.dpr); return majDos(); }
        if (t.closest('[data-a="depot"]')) { lireF();
          if (HORS_LIGNE) return dire("Hors ligne : le lien de dépôt se crée au retour du réseau.", "err");
          (async () => { const j = await enregistrer(null, true); if (!j || j.erreur || j.enAttente) return j && j.enAttente ? dire("Enregistré sur l'appareil : créez le lien au retour du réseau.", "err") : null;
            lienDepot(j, nv => { st.modifie_le = nv.modifie_le; st.dos.depot = lireDossier(nv).depot; majTout(nv); }); })(); return; }
        if (t.closest('[data-a="dossier-env"]')) { lireF();
          if (HORS_LIGNE) return dire("Hors ligne : l'envoi du dossier complet attend le retour du réseau.", "err");
          jaugeFlot("📦 Préparation du dossier", 0, "préparation");
          (async () => { const j = await enregistrer(null, true); if (!j || j.erreur || j.enAttente) jaugeFlot(null); if (!j || j.erreur || j.enAttente) return j && j.enAttente ? dire("Enregistré sur l'appareil : envoyez le dossier au retour du réseau.", "err") : null;
            envoyerDossier(j, nv => { st.dos = JSON.parse(JSON.stringify(lireDossier(nv))); st.modifie_le = nv.modifie_le; st.pj = pjListe(nv).slice(); majDos(); }); })(); return; }
        if (t.closest('[data-a="gantt"]')) { lireF(); const g = fenetre(`<h2>Dossier — ${esc(st.qui || "sans nom")}</h2><p class="sous">${esc(salle(st.salle).nom)} · ${esc(lib(STATUTS, st.statut))}</p>${ganttDossier(Object.assign({}, st, { dossier: st.dos, cree_le: (r && r.cree_le) || "" }))}<div class="actions"><button type="button" class="btn" data-x="1">Fermer</button></div>`); g.querySelector(".fen").classList.add("tres-large"); g.querySelector("[data-x]").onclick = g.fermer; return; }
        if (t.closest('[data-a="dpplus"]')) { const n = q("#f-dpn").value.trim(); if (!n) return q("#f-dpn").focus(); d().extra = (d().extra || []).concat({ id: "x" + Date.now().toString(36), nom: n.slice(0, 80), delai: 0 }); return majDos(); }
      });
      el.addEventListener("change", ev => {
        const t = ev.target, D = d();
        if (t.dataset.dp) { D.pieces = D.pieces || {}; if (t.checked) D.pieces[t.dataset.dp] = Object.assign({}, D.pieces[t.dataset.dp], { recu: auj() });
          else {   // décochée : seule la date de réception part ; le document joint (ou déposé par le demandeur) reste rangé sur la pièce
            const v = Object.assign({}, D.pieces[t.dataset.dp]); delete v.recu;
            if (v.pj || v.depose) D.pieces[t.dataset.dp] = v; else delete D.pieces[t.dataset.dp]; }
          return majDos(); }
        if (t.dataset.dpd) { D.pieces = D.pieces || {}; if (t.value) D.pieces[t.dataset.dpd] = Object.assign({}, D.pieces[t.dataset.dpd], { recu: t.value }); else delete D.pieces[t.dataset.dpd]; return majDos(); }
        if (t.dataset.dpf) {   // document de la pièce : envoyé comme pièce jointe, relié à la pièce, qui passe « reçue »
          const id = t.dataset.dpf, fi = t.files[0]; t.value = ""; if (!fi) return;
          if (st.pj.length >= PJ_NB) return dire(PJ_NB + " pièces jointes au plus par réservation.", "err");
          (async () => { lireF(); const p = await envoyerPj(fi); if (!p) return;
            D.pieces = D.pieces || {}; D.pieces[id] = Object.assign({}, D.pieces[id], { pj: p.id, recu: (D.pieces[id] || {}).recu || auj() });
            dessiner(); dire("Document joint. Pensez à enregistrer la réservation."); })();
          return;
        }
        if (t.dataset.dc) { D.caution = Object.assign({}, D.caution, { [t.dataset.dc]: t.value.trim().replace(",", ".") }); return majDos(); }
        if (t.dataset.dk) { D.cles = Object.assign({}, D.cles, { [t.dataset.dk]: t.value.trim() }); if (t.dataset.dk === "remises" && t.value) avancer("cles_remises"); if (t.dataset.dk === "rendues" && t.value) avancer("terminee"); return majDos(); }
      });
      el.addEventListener("keydown", ev => { if (ev.target.id === "f-dpn" && ev.key === "Enter") { ev.preventDefault(); el.querySelector('[data-a="dpplus"]').click(); } });
      majDos();
    }
    function lireF() {
      st.qui = q("#f-qui").value.trim(); st.objet = q("#f-obj").value.trim(); st.date = q("#f-date").value; st.debut = q("#f-deb").value; st.fin = q("#f-fin").value;
      if (st.fin === "23:59" && orig.fin === "24:00") st.fin = "24:00";   // minuit (journée entière) : le champ heure ne connaît pas 24:00
      if (q("#f-jour") && q("#f-jour").checked) { st.debut = "00:00"; st.fin = "24:00"; }   // toute la journée
      st.repetition = q("#f-rep").value; st.repetition_fin = st.repetition === "aucune" ? "" : q("#f-frep").value; st.statut = q("#f-statut").value; st.option = st.statut === "option" ? "oui" : "non"; st.note = q("#f-note").value.trim();
      st.valeur = q("#f-val").value.trim().replace(",", "."); st.facture = q("#f-fac").value.trim().replace(",", ".");
      const fi = ficheChoisie(); st.demandeur = fi ? fi.id : "";
    }
    /* Contrôle immédiat des chevauchements avec ce qui est chargé ; le serveur revérifie sur toute la série. */
    let dernierConflit = "";   // une seule alerte sonore par conflit (pas à chaque frappe)
    function verifier() {
      lireF();
      if (!st.debut || !st.fin || minutes(st.fin) <= minutes(st.debut)) { dire(`<div class="conflit">L'heure de fin doit être après le début.</div>`); return false; }
      const jours = st.repetition === "aucune" ? [deIso(st.date)] : Array.from({ length: 6 }, (_, i) => ajJ(deIso(st.date), i * (st.repetition === "bihebdo" ? 14 : 7))).filter(d => !st.repetition_fin || iso(d) <= st.repetition_fin);
      for (const d of jours) for (const o of (st.statut === "annulee" ? [] : DATA.reservations))
        if (o.id !== st.id && !annulee(o) && o.salle === st.salle && aLieu(o, d) && minutes(o.debut) < minutes(st.fin) && minutes(o.fin) > minutes(st.debut)) {
          const cle = [st.salle, iso(d), o.id].join("|"); if (cle !== dernierConflit) { dernierConflit = cle; alerteSon(); }
          dire(`<div class="conflit">⚠️ ${esc(salle(st.salle).nom)} déjà occupée le ${esc(fr(d, { weekday: "long", day: "numeric", month: "long" }))} par <b>${esc(o.qui)}</b> (${esc(o.debut)}–${esc(o.fin)}).</div>`);
          return false;
        }
      dernierConflit = ""; dire(""); return true;
    }
    /* ⛔ Journée fermée (ménage, préparation) : un seul appui, la salle et la date choisies dans le formulaire, sans nom à saisir. */
    async function fermerJour() {
      lireF();
      const b = q('[data-a="fermer-jour"]');
      if (!st.date) { dire(`<div class="conflit">Choisissez d'abord la date.</div>`); return; }
      b.disabled = true; dire("Fermeture…");
      const blk = { id: "", salle: st.salle, date: st.date, debut: "00:00", fin: "23:59", qui: FERMEE, objet: (q("#f-obj") && q("#f-obj").value.trim()) || "Ménage / préparation",
        repetition: "aucune", repetition_fin: "", option: "non", note: "", demandeur: "", statut: "confirmee", valeur: "0", facture: "0", dossier: {} };
      try {
        const j = await api("reserver", { reservation: blk });
        DATA.reservations.push(j.reservation); majTout(j.reservation); f.fermer(); REF = deIso(st.date); rendre();
        toast(salle(st.salle).nom + " fermée le " + fr(deIso(st.date), { day: "numeric", month: "long" }) + ".");
      } catch (e) { b.disabled = false; if (e.conflit) alerteSon();
        dire(`<div class="conflit">${esc(e.reseau ? "Pas de réseau : réessayez dans un instant." : e.message)}</div>`); }
    }
    async function enregistrer(envoi, rester) {
      lireF();
      if (!st.qui) { dire(`<div class="conflit">Indiquez pour qui est la réservation.</div>`); q("#f-qui").focus(); return rester ? { erreur: "indiquez pour qui est la réservation" } : undefined; }
      if (!verifier()) return rester ? { erreur: (q(".msg") && q(".msg").textContent) || "la réservation n'est pas valide" } : undefined;
      const b = q('[data-a="ok"]'); b.disabled = true; dire("Enregistrement…");
      try {
        st.dossier = st.dos;
        if (!saisi(st.valeur) && valeurAuto(st) > 0) st.valeur = String(Math.round(valeurAuto(st) * 100) / 100);   // on garde le prix du moment
        let j;
        try {
          if (st.pj.some(p => p.local)) { const e = new Error("fichiers locaux"); e.reseau = true; throw e; }   // envoyés ensemble, dans l'ordre, par la file d'attente
          j = await api("reserver", { reservation: st });
        } catch (e) {
          if (!e.reseau) throw e;
          // Sans réseau : gardé sur l'appareil, envoyé au retour du réseau (fichiers, dossier, e-mail).
          const loc = await ATTENTE.ajouter(st, envoi);
          if (rester) { st.id = loc.id; b.disabled = false; dire(""); } else f.fermer();
          majTout(loc); REF = deIso(st.date); rendre();
          toast("Enregistré sur l'appareil : envoi automatique dès que le réseau revient."); if (!HORS_LIGNE) ATTENTE.synchroniser(true);
          return Object.assign(loc, { enAttente: true });
        }
        const i = DATA.reservations.findIndex(x => x.id === j.reservation.id);
        if (i >= 0) DATA.reservations[i] = j.reservation; else DATA.reservations.push(j.reservation);
        if (st.qui && !DATA.qui.includes(st.qui)) DATA.qui.push(st.qui);
        if (rester) { r = j.reservation; st.id = j.reservation.id; st.modifie_le = j.reservation.modifie_le; b.disabled = false; dire(""); majTout(j.reservation); rendre(); return j.reservation; }
        majTout(j.reservation); f.fermer(); REF = deIso(st.date); rendre(); toast(nv ? "Réservation enregistrée." : "Réservation modifiée.");
        return j.reservation;
      } catch (e) { b.disabled = false; if (e.conflit) alerteSon(); dire(`<div class="conflit">${esc(e.message)}</div>`); if (rester) return { erreur: e.message }; }
    }
    async function supprimer(date, averti) {
      // 30/12 : demande d'habitant sans réponse → avertir avant de supprimer (aucun e-mail ne part), et proposer « Refuser ».
      if (!date && !averti && statutDe(r) === "demande") return avertirDemande((DATA.demandes || []).find(x => x.id === r.id) || r, () => supprimer(null, true), () => { f.fermer(); repondreDemande(r, false); });
      if (!averti && !confirmer) { confirmer = date || "tout"; dire(`Confirmez : touchez de nouveau le bouton pour ${date ? "retirer cette date" : "supprimer " + (st.repetition !== "aucune" ? "toute la série" : "la réservation")}.`, "err"); return; }
      try {
        await api("supprimer", date ? { id: st.id, date } : { id: st.id });
        const r0 = DATA.reservations.find(x => x.id === st.id);
        if (date) r0.exceptions = [r0.exceptions, date].filter(Boolean).join(","); else DATA.reservations = DATA.reservations.filter(x => x.id !== st.id);
        if (date) { if (r0) majTout(Object.assign({}, r0)); } else { majTout(st.id, true); DATA.demandes = (DATA.demandes || []).filter(x => x.id !== st.id); majDemandes(); }
        f.fermer(); rendre(); toast(date ? "Date retirée de la série." : "Réservation supprimée.");
      } catch (e) { dire(`<div class="conflit">${esc(e.message)}</div>`); }
    }
    let confirmer = null;
    dessiner();
    // Ouverture directe sur les pièces du dossier (depuis l'onglet Dossiers)
    if (pre.versPieces) setTimeout(() => { const d = q("#f-dos"); if (!d) return; d.open = true; const t = [...d.querySelectorAll(".dos-t")].find(x => /Pièces/.test(x.textContent)) || d; t.scrollIntoView({ block: "start", behavior: "smooth" }); }, 80);
  }

  /* ── Salle : ajout et modification (gestion) ── */
  function ficheSalle(s, apres) {
    const st = s ? Object.assign({}, s) : { id: "", nom: "", lieu: "", capacite: "", equipements: "", description: "", louable: "non", couleur: COULEURS[DATA.salles.length % COULEURS.length], photo: "" };
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x);
    // Aperçu des pastilles (pictos.js) mis à jour pendant la saisie de la capacité ou des équipements
    box.addEventListener("input", e => { if (!window.PAV_PICTOS || !/^s-(eq|cap)$/.test(e.target.id || "")) return; const z = q("#s-pastilles"); if (z) z.innerHTML = PAV_PICTOS.pastilles(q("#s-cap").value.trim(), q("#s-eq").value.trim()); });
    let confirmer = false, apercuPhoto = "";   // aperçu local d'une photo importée (le site public la sert une minute plus tard)
    // Options proposées par la salle (ménage, vaisselle, sono…), avec un prix facultatif : cochées ensuite dans chaque réservation.
    const opts = optionsSalle(st.id).map(o => Object.assign({}, o)), opts0 = JSON.stringify(opts);
    const lireO = () => box.querySelectorAll("[data-on]").forEach(e => { const o = opts[+e.dataset.on]; o.nom = e.value.trim(); o.prix = box.querySelector(`[data-op="${e.dataset.on}"]`).value.trim().replace(",", "."); });
    function dessiner(msg, cl) {
      box.innerHTML = `<h2>${s ? "Modifier la salle" : "Nouvelle salle"}</h2>`
        + `<label class="champ"><span>Nom</span><input type="text" id="s-nom" maxlength="60" value="${esc(st.nom)}" placeholder="ex. Salle des fêtes"></label>`
        + `<label class="champ"><span>Adresse ou lieu <small>(montrée sur la page de demande, avec un lien vers la carte)</small></span><input type="text" id="s-lieu" maxlength="160" value="${esc(st.lieu)}" placeholder="ex. Espace Pierre Mendès France, 12 rue du Dauphiné"></label>`
          + (st.lieu ? `<p class="petit" style="margin-top:-6px"><a class="lien" href="https://www.openstreetmap.org/search?query=${encodeURIComponent(st.lieu + (st.lieu.toLowerCase().indexOf(nomCommune().toLowerCase()) < 0 ? ", " + nomCommune() : ""))}" target="_blank" rel="noopener">🗺️ Vérifier sur la carte</a></p>` : "")
        + `<label class="champ"><span>Qui peut la louer ?</span><select id="s-louable"><option value="oui"${st.louable === "oui" ? " selected" : ""}>Tout le monde (habitants, associations, entreprises)</option><option value="asso"${st.louable === "asso" ? " selected" : ""}>Associations seulement (réunions)</option><option value="non"${st.louable !== "oui" && st.louable !== "asso" ? " selected" : ""}>Personne (salle non louable)</option></select></label>`
        + `<label class="champ"><span>Capacité</span><input type="text" id="s-cap" maxlength="120" value="${esc(st.capacite)}" placeholder="ex. 280 pers. debout, 200 assises"></label>`
        + `<label class="champ"><span>Équipements (séparés par ;)</span><textarea id="s-eq" maxlength="300" rows="3" placeholder="Cuisine équipée; Parking; Sono">${esc(st.equipements)}</textarea></label>`
        + (window.PAV_PICTOS ? `<div class="champ" style="margin-top:-4px"><span class="petit">Aperçu sur la page de demande (le pictogramme est choisi d'après les mots : cuisine, tables, parking, sono, PMR…)</span><div id="s-pastilles">${PAV_PICTOS.pastilles(st.capacite, st.equipements)}</div></div>` : "")
        + `<label class="champ"><span>Description <small style="font-weight:400">(montrée sur la page de demande, 300 caractères au plus)</small></span><textarea id="s-desc" maxlength="300" rows="4">${esc(st.description)}</textarea></label>`
        + `<div class="champ"><span>Valeur locative (pour facturer ou valoriser les prêts gratuits) — un changement ne touche pas les réservations déjà faites</span><div class="deux"><label class="champ" style="margin:0"><span class="petit">€ par heure</span><input type="text" inputmode="decimal" id="s-th" value="${esc(st.tarif_heure || "")}" placeholder="ex. 25"></label><label class="champ" style="margin:0"><span class="petit">€ forfait (prix fixe de la location)</span><input type="text" inputmode="decimal" id="s-tj" value="${esc(st.tarif_journee || "")}" placeholder="ex. 180"></label></div></div>`
        + `<div class="champ"><span>Options proposées (cochées ensuite dans chaque réservation, ajoutées à la valeur locative)</span>`
        + (opts.length ? `<div class="so-l">${opts.map((o, i) => `<div class="so-r"><input type="text" data-on="${i}" maxlength="80" value="${esc(o.nom)}" placeholder="ex. Ménage, Vaisselle, Sono" aria-label="Nom de l'option"><input type="text" inputmode="decimal" data-op="${i}" value="${esc(o.prix || "")}" placeholder="€" aria-label="Prix de l'option (facultatif)"><button type="button" class="btn ico" data-ox="${i}" aria-label="Retirer l'option">✕</button></div>`).join("")}</div>` : `<p class="petit" style="margin:2px 0 6px">Aucune option pour cette salle.</p>`)
        + `<button type="button" class="btn" data-a="opt">+ Ajouter une option</button></div>`
        + `<div class="champ"><span>Photo de la salle <small>(montrée sur la page de demande et dans la liste des salles)</small></span><div class="r-logo">${apercuPhoto || st.photo ? `<img src="${esc(apercuPhoto || st.photo)}" alt="Photo de la salle" style="max-height:110px;max-width:200px;border-radius:8px;object-fit:cover">` : `<span class="petit">Aucune photo.</span>`}`
          + `<label class="btn">📷 ${st.photo ? "Changer la photo" : "Importer une photo"}<input type="file" id="s-fic" accept="image/*" hidden></label>${st.photo ? `<button type="button" class="lien" data-a="sansphoto">Retirer</button>` : ""}</div>`
          + `<details style="margin-top:4px"><summary class="petit">ou adresse https:// d'une image déjà en ligne</summary><input type="url" id="s-photo" maxlength="400" value="${esc(st.photo)}" placeholder="https://…"></details></div>`
        + `<div class="champ"><span>Couleur au planning</span><div class="coul-l">${COULEURS.map(c => `<button type="button" data-c="${c}" class="${st.couleur === c ? "on" : ""}" style="background:${c}" aria-label="Couleur ${c}"></button>`).join("")}</div></div>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">Annuler</button>${s ? `<button type="button" class="btn dang" data-a="sup">${confirmer ? "Oui, supprimer" : "Supprimer"}</button>` : ""}<button type="button" class="btn prim" data-a="ok">${s ? "Enregistrer" : "Ajouter la salle"}</button></div>`;
      box.querySelectorAll("[data-c]").forEach(b => b.onclick = () => { lireS(); st.couleur = b.dataset.c; dessiner(); });
      // Photo importée : réduite (1600 px, JPEG), publiée sur le site public de l'appli, puis son adresse est gardée dans la fiche
      const fic = q("#s-fic"); if (fic) fic.onchange = async () => {
        const fl = fic.files[0]; fic.value = ""; if (!fl) return; lireS();
        try {
          dessiner("Envoi de la photo…");
          const d = await new Promise((ok, ko) => { const u = URL.createObjectURL(fl), im = new Image(); im.onload = () => { const k = Math.min(1, 1600 / Math.max(im.width, im.height)), c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
            const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); ok(c.toDataURL("image/jpeg", .82)); }; im.onerror = () => { URL.revokeObjectURL(u); ko(new Error("Image illisible.")); }; im.src = u; });
          const j = await api("photo-salle-deposer", { salle: st.nom || st.id, type: "image/jpeg", contenu64: d.split(",")[1] });
          const p = j.pj || {}; if (!p.chemin) throw new Error("Le serveur n'est pas encore à jour : réessayez un peu plus tard.");
          st.photo = p.url || new URL(p.chemin, location.href).href; apercuPhoto = d;
          dessiner("✅ Photo importée : enregistrez la salle pour la garder (en ligne dans une minute environ).", "ok");
        } catch (e) { dessiner(e.message, "err"); }
      };
      const sph = q('[data-a="sansphoto"]'); if (sph) sph.onclick = () => { lireS(); st.photo = ""; apercuPhoto = ""; dessiner("Photo retirée : enregistrez la salle pour confirmer."); };
      q('[data-a="opt"]').onclick = () => { lireS(); opts.push({ id: "", nom: "", prix: "" }); dessiner(); const l = box.querySelectorAll("[data-on]"); l[l.length - 1].focus(); };
      box.querySelectorAll("[data-ox]").forEach(b => b.onclick = () => { lireS(); opts.splice(+b.dataset.ox, 1); dessiner(); });
      q('[data-a="x"]').onclick = f.fermer;
      q('[data-a="ok"]').onclick = async () => {
        lireS(); if (!st.nom) return dessiner("Donnez un nom à la salle.", "err");
        try {
          const j = await api("salle", { salle: st }); const i = DATA.salles.findIndex(x => x.id === j.salle.id); if (i >= 0) DATA.salles[i] = j.salle; else DATA.salles.push(j.salle);
          const ol = opts.filter(o => o.nom);
          if (JSON.stringify(ol) !== opts0) {
            const jo = await api("reglages-dossier", { options: { salle: j.salle.id, liste: ol } });
            DATA.reglages = Object.assign({}, DATA.reglages, { options: jo.options });
          }
          f.fermer();
          if (j.figees) { toast(j.figees + " réservation" + (j.figees > 1 ? "s gardent" : " garde") + " l'ancien prix."); TOUT_T = 0; await charger(true); chargerTout().catch(() => {}); } else rendre();
          if (apres) apres();
        }
        catch (e) { dessiner(e.message, "err"); }
      };
      const sp = q('[data-a="sup"]');
      if (sp) sp.onclick = async () => {
        lireS(); if (!confirmer) { confirmer = true; return dessiner("Touchez « Oui, supprimer » pour confirmer. Les réservations passées restent dans l'historique.", "err"); }
        try { await api("salle", { salle: { id: st.id, supprimer: true } }); DATA.salles = DATA.salles.filter(x => x.id !== st.id); f.fermer(); rendre(); if (apres) apres(); }
        catch (e) { confirmer = false; dessiner(e.message, "err"); }
      };
    }
    function lireS() { lireO(); st.tarif_heure = q("#s-th").value.trim().replace(",", "."); st.tarif_journee = q("#s-tj").value.trim().replace(",", "."); st.nom = q("#s-nom").value.trim(); st.lieu = q("#s-lieu").value.trim(); st.louable = q("#s-louable").value || "non"; st.capacite = q("#s-cap").value.trim(); st.equipements = q("#s-eq").value.trim(); st.description = q("#s-desc").value.trim(); st.photo = q("#s-photo").value.trim(); }
    dessiner();
  }

  /* ── Menu ── */
  function menu() {
    const f = fenetre(`<h2>👤 Mon compte</h2><p class="sous">${esc($("t-qui").textContent)} · ${esc(document.title)}</p>`
      + `<div class="actions" style="flex-direction:column"><button type="button" class="btn" data-m="moncode">Mon code d'accès et mon QR code</button>`
      + `<div class="theme-ch" role="group" aria-label="Apparence"><span>Apparence</span>${[["auto", "Automatique"], ["clair", "Fond blanc"], ["sombre", "Fond noir"]].map(x => `<button type="button" class="btn${(lire("pav-salles-theme") || "auto") === x[0] ? " on" : ""}" data-theme="${x[0]}">${x[1]}</button>`).join("")}</div>`
      + (gestion() ? `<button type="button" class="btn" data-m="param">⚙️ Paramètres</button>` : "")
      + `<button type="button" class="btn" data-m="installer">Installer l'appli sur ce téléphone ou cet ordinateur</button>`
      + `<button type="button" class="btn dang" data-m="sortir">Se déconnecter de ce navigateur</button>`
      + `<button type="button" class="btn" data-m="fermer">Fermer</button></div><div class="msg" aria-live="polite"></div>`
      + `<p class="par-detail" style="text-align:center">Version ${esc(VERSION || "—")} · <a href="#" data-m="verif" style="color:inherit">vérifier les mises à jour</a></p>`);
    const box = f.querySelector(".fen"), dire = (t, c) => { const m = box.querySelector(".msg"); m.textContent = t; m.className = "msg " + (c || ""); };
    box.querySelector('[data-m="fermer"]').onclick = f.fermer;
    box.querySelectorAll("[data-theme]").forEach(b => b.onclick = () => {
      const t = b.dataset.theme; ecrire("pav-salles-theme", t);
      if (t === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", t);
      box.querySelectorAll("[data-theme]").forEach(x => x.classList.toggle("on", x === b));
    });
    box.querySelectorAll("[data-mode]").forEach(b => b.onclick = () => {
      MODE = b.dataset.mode; ecrire("salles-mode", MODE);
      box.querySelectorAll("[data-mode]").forEach(x => x.classList.toggle("on", x === b)); rendre();
    });
    box.querySelector('[data-m="verif"]').onclick = async ev => {
      ev.preventDefault(); dire("Vérification…");
      const v = await fetch("version.json?t=" + Date.now(), { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && j.version).catch(() => null);
      if (!v) return dire("Vérification impossible pour le moment.", "err");
      if (v === VERSION) return dire("L'appli est à jour.", "bon");
      dire("Nouvelle version : mise à jour…");
      await Promise.all(["index.html", "salles.js", "mock.js"].map(x => fetch(x, { cache: "reload" }).catch(() => null)));
      location.replace(location.pathname + "?maj=" + Date.now() + location.hash);
    };
    box.querySelector('[data-m="moncode"]').onclick = () => { f.fermer(); monCode(); };
    box.querySelector('[data-m="installer"]').onclick = () => { f.fermer(); INSTALL.ouvrir(true); };
    const bp = box.querySelector('[data-m="param"]'); if (bp) bp.onclick = () => { f.fermer(); parametres(); };
    box.querySelector('[data-m="sortir"]').onclick = () => { try { SECOURS_LOCAL.effacer(); } catch {} ecrire("pav-salles-code", null); oublierTampon(); CODE = ""; SESSION = null; f.fermer(); ecranCode("Déconnecté. Saisissez un code d'accès pour revenir."); };
  }
  function monCode() {
    const f = fenetre(""), box = f.querySelector(".fen");
    const lien = location.origin + location.pathname + "#code=" + encodeURIComponent(CODE);
    let voir = false;
    function dessiner(msg, cl) {
      box.innerHTML = `<h2>Mon code d'accès</h2><p class="sous">${esc(SESSION && SESSION.nom ? SESSION.nom + " — " : "")}le code remis par la mairie.</p>`
        + `<div class="etq" style="justify-content:space-between"><b style="font:600 1.15rem var(--font-mono);letter-spacing:.06em">${esc(voir ? CODE : "••••••" + CODE.slice(-2))}</b><button type="button" class="btn" data-c="voir">${voir ? "Masquer" : "Afficher"}</button></div>`
        + `<div style="text-align:center;margin:12px 0 4px"><svg id="c-qr" role="img" aria-label="QR code personnel" style="width:200px;height:200px;background:#fff;border-radius:12px;padding:8px;border:1px solid var(--line)"></svg></div>`
        + `<p class="sous" style="text-align:center">À scanner avec un autre appareil : l'appli s'y ouvre déjà connectée. Ce QR vaut accès : gardez-le pour vous.</p>`
        + `<label class="champ"><span>Changer de code</span><input type="text" id="c-nouveau" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>`
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${esc(msg || "")}</div>`
        + `<div class="actions"><button type="button" class="btn" data-c="copier">Copier mon lien</button><button type="button" class="btn prim" data-c="changer">Changer de code</button><button type="button" class="btn" data-c="fermer">Fermer</button></div>`;
      import("./qr.js").then(m => { if (!m.dessiner(box.querySelector("#c-qr"), lien)) throw 0; })
        .catch(() => { const s = box.querySelector("#c-qr"); if (s) s.replaceWith(Object.assign(document.createElement("p"), { className: "vide", textContent: "QR indisponible : utilisez « Copier mon lien »." })); });
      box.querySelector('[data-c="voir"]').onclick = () => { voir = !voir; dessiner(); };
      box.querySelector('[data-c="fermer"]').onclick = f.fermer;
      box.querySelector('[data-c="copier"]').onclick = async () => { try { await navigator.clipboard.writeText(lien); dessiner("Lien copié : il contient votre code.", "bon"); } catch { dessiner("Copie impossible : " + lien); } };
      box.querySelector('[data-c="changer"]').onclick = () => { const n = box.querySelector("#c-nouveau").value.trim().toUpperCase(); if (!n) return dessiner("Saisissez le nouveau code.", "err"); f.fermer(); entrer(n); };
    }
    dessiner();
  }

  /* ── Mini-calendrier du mois (titre de la période) : aller d'un clic à un jour ── */
  let MOIS = null;
  function miniCal() {
    const m = $("mcal"), a = MOIS.getFullYear(), mo = MOIS.getMonth(), aujI = iso(new Date()), sel = iso(REF);
    const debut = lundi(new Date(a, mo, 1, 12)), lun = iso(lundi(REF)), dim = iso(ajJ(lundi(REF), 6));
    let h = `<div class="mcal-t"><button type="button" data-mm="-1" aria-label="Mois précédent">‹</button><button type="button" class="mcal-m" data-mvue="1" title="Voir tout le mois dans le planning">${esc(maj(fr(new Date(a, mo, 1, 12), { month: "long", year: "numeric" })))}</button><button type="button" data-mm="1" aria-label="Mois suivant">›</button></div><div class="mcal-g">`
      + ["L", "M", "M", "J", "V", "S", "D"].map(j => `<span class="js">${j}</span>`).join("");
    for (let i = 0; i < 42; i++) {
      const d = ajJ(debut, i), di = iso(d);
      if (i === 35 && d.getMonth() !== mo) break;
      const occ = di >= CHARGE.du && di <= CHARGE.au && DATA.reservations.some(r => !MASQUE.has(r.salle) && aLieu(r, d));
      const cl = [d.getMonth() !== mo ? "hors" : "", di === aujI ? "auj" : "", VUE === "jour" ? (di === sel ? "sel" : "") : (di >= lun && di <= dim ? "sem" : ""), occ ? "occ" : ""].filter(Boolean).join(" ");
      h += `<button type="button" class="${cl}" data-md="${di}" aria-label="${esc(fr(d, { weekday: "long", day: "numeric", month: "long" }))}">${d.getDate()}</button>`;
    }
    m.innerHTML = h + `</div><div class="mcal-p"><button type="button" data-md="${aujI}">Aujourd'hui</button></div><p class="mcal-aide">‹ › change de mois · touche un jour pour y aller · touche le mois pour le voir en entier</p>`;
  }
  function ouvrirMini(ouvrir) {
    const m = $("mcal"), b = $("b-periode");
    if (ouvrir === undefined) ouvrir = m.hidden;
    m.hidden = !ouvrir; b.setAttribute("aria-expanded", String(ouvrir));
    if (ouvrir) {
      MOIS = new Date(REF.getFullYear(), REF.getMonth(), 1, 12); miniCal();
      const nav = b.parentNode, x = Math.min(b.offsetLeft, Math.max(14, nav.clientWidth - m.offsetWidth - 14));   // sous le titre, sans déborder
      m.style.left = x + "px"; m.style.top = (b.offsetTop + b.offsetHeight) + "px";
    }
  }
  $("b-periode").onclick = e => { e.stopPropagation(); ouvrirMini(); };
  $("mcal").addEventListener("click", e => {
    e.stopPropagation();
    const mm = e.target.closest("[data-mm]"), md = e.target.closest("[data-md]");
    /* ‹ › : le planning suit tout de suite (même jour du mois, ramené au dernier jour s'il n'existe pas) ; le mini-calendrier reste ouvert. */
    if (mm) {
      MOIS = new Date(MOIS.getFullYear(), MOIS.getMonth() + Number(mm.dataset.mm), 1, 12);
      const dernier = new Date(MOIS.getFullYear(), MOIS.getMonth() + 1, 0).getDate();
      REF = VUE === "mois" ? new Date(MOIS) : new Date(MOIS.getFullYear(), MOIS.getMonth(), Math.min(REF.getDate(), dernier), 12);
      miniCal();
      charger(false).then(() => { if (!$("mcal").hidden) miniCal(); });
      return;
    }
    if (e.target.closest("[data-mvue]")) { VUE = "mois"; VUE_CHOISIE = true; REF = new Date(MOIS); ouvrirMini(false); charger(false); return; }
    if (md) { REF = deIso(md.dataset.md); ouvrirMini(false); charger(false); }
  });
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-gsend]"); if (!b) return;
    const [rid, pid] = b.dataset.gsend.split("|"), res = (TOUT || []).concat(DATA.reservations).find(x => x.id === rid), p = res && pjListe(res).find(x => x.id === pid);
    if (!p) return toast("Document introuvable.");
    const fi = ficheDe(res), dos = lireDossier(res), sn = ["entree", "sortie"].find(k => ((dos.edl || {})[k] || {}).pj === pid);
    envoyerDocument({ resId: rid, pj: p, a: (fi && fi.email) || "", vars: varsCourriel(res, p, sn) });
  });
  // Documents des pièces (Gantt, fiche du demandeur) : ouverture de la pièce jointe enregistrée.
  document.addEventListener("click", async e => {
    const b = e.target.closest("[data-gpj]"); if (!b) return;
    const [rid, pid] = b.dataset.gpj.split("|"), res = (TOUT || []).concat(DATA.reservations).find(x => x.id === rid), p = res && pjListe(res).find(x => x.id === pid);
    if (!p) return toast("Enregistrez d'abord la réservation pour voir ce document.");
    b.disabled = true; try { await ouvrirPj(res, p); } catch (er) { toast(er.message); } b.disabled = false;
  });
  document.addEventListener("click", e => { if (!$("mcal").hidden && !e.target.closest("#mcal")) ouvrirMini(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("mcal").hidden) ouvrirMini(false); });

  /* ── Événements ── */
  $("b-menu").onclick = menu;
  $("b-param").onclick = () => parametres();
  $("b-cherche").onclick = () => chercher();
  /* 🔍 Recherche d'une réservation (21/12) : par nom du demandeur, manifestation, salle ou note ; à venir d'abord (prochaine date), puis passées.
     Toutes les réservations sont lues une fois (comme pour les bilans), sinon celles déjà chargées. Un appui ouvre la réservation à sa date. */
  let CHERCHE = "";
  function chercher() {
    const f = fenetre(""), box = f.querySelector(".fen"), q = x => box.querySelector(x); let liste = (TOUT || DATA.reservations || []).slice();
    box.innerHTML = `<h2>🔍 Rechercher une réservation</h2><input type="search" id="ch-q" placeholder="Nom, association, manifestation, salle…" value="${esc(CHERCHE)}" autocomplete="off" enterkeyhint="search">`
      + `<p class="petit" id="ch-n"></p><div class="ch-l" id="ch-l"></div><div class="actions"><button type="button" class="btn" data-a="x">Fermer</button></div>`;
    const auj = iso(new Date()), inp = q("#ch-q");
    const marque = (t, mots) => { let h = esc(t); mots.forEach(m => { if (!m) return; const k = nomCle(t).indexOf(m); if (k >= 0 && nomCle(t).length === t.length) { const a = esc(t.slice(0, k)), b = esc(t.slice(k, k + m.length)), c = esc(t.slice(k + m.length)); h = a + "<mark>" + b + "</mark>" + c; } }); return h; };
    function dessiner() {
      const mots = nomCle(inp.value).split(" ").filter(Boolean); CHERCHE = inp.value;
      if (!mots.length) { q("#ch-n").textContent = "Tapez quelques lettres : le nom du demandeur, la manifestation (loto, mariage…) ou la salle."; q("#ch-l").innerHTML = ""; return; }
      const res = liste.filter(r => r.supprime !== "oui" && !bloque(r)).map(r => {
        const txt = nomCle([r.qui, r.objet, r.note, salle(r.salle).nom].join(" ")); if (!mots.every(m => txt.includes(m))) return null;
        const proch = annulee(r) ? "" : (seances(r, auj, "2100-12-31")[0] || ""); return { r, d: proch || r.date, avenir: !!proch };
      }).filter(Boolean).sort((a, b) => (b.avenir - a.avenir) || (a.avenir ? a.d.localeCompare(b.d) : b.d.localeCompare(a.d)));
      const av = res.filter(x => x.avenir), pa = res.filter(x => !x.avenir), ligne = x => { const r = x.r, sa = salle(r.salle);
        return `<button type="button" class="ch-r${x.avenir ? "" : " passe"}" data-chr="${esc(r.id)}" data-chd="${esc(x.d)}"><i style="background:${esc(sa.couleur || "#888")}"></i><b>${marque(r.qui || "Sans nom", mots)}${r.objet ? " · " + marque(r.objet, mots) : ""}</b>`
          + `<small>${esc(fr(deIso(x.d), { weekday: "short", day: "numeric", month: "short", year: "numeric" }))} · ${esc(r.debut)}–${esc(r.fin)} · ${esc(sa.nom)}${r.repetition && r.repetition !== "aucune" ? " · 🔁 répétée" : ""}${annulee(r) ? " · annulée" : ""}</small></button>`; };
      q("#ch-n").textContent = res.length ? res.length + " réservation" + (res.length > 1 ? "s" : "") + (res.length > 60 ? " (les 60 premières)" : "") : "Aucune réservation ne correspond.";
      q("#ch-l").innerHTML = (av.length ? `<p class="ch-t">À venir</p>` + av.slice(0, 60).map(ligne).join("") : "") + (pa.length && av.length < 60 ? `<p class="ch-t">Passées</p>` + pa.slice(0, 60 - av.length).map(ligne).join("") : "");
    }
    let tm = 0; inp.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(dessiner, 150); });
    q("#ch-l").onclick = e => { const b = e.target.closest("[data-chr]"); if (!b) return; const r = liste.find(x => x.id === b.dataset.chr); if (!r) return; f.fermer(); fiche(r, { date: b.dataset.chd }); };
    q('[data-a="x"]').onclick = f.fermer;
    dessiner(); setTimeout(() => { inp.focus(); inp.select(); }, 50);
    if (!TOUT) { q("#ch-n").textContent = "⏳ Chargement de toutes les réservations…"; toutes().then(l => { if (l && l.length) liste = l.slice(); dessiner(); }).catch(() => dessiner()); }
  }
  $("b-demandes").onclick = () => listeDemandes();
  $("alerte-dem").onclick = () => listeDemandes();
  $("b-auj").onclick = () => { REF = new Date(); REF.setHours(12, 0, 0, 0); charger(false); };
  const avancer = n => { if (VUE === "mois") { REF = new Date(REF.getFullYear(), REF.getMonth() + n, 1, 12); } else REF = ajJ(REF, (VUE === "jour" ? 1 : 7) * n); charger(false); };
  $("b-prec").onclick = () => avancer(-1);
  $("b-suiv").onclick = () => avancer(1);
  document.querySelectorAll("[data-vue]").forEach(b => b.onclick = () => { VUE = b.dataset.vue; VUE_CHOISIE = true; rendre(); });
  document.querySelectorAll("[data-ong]").forEach(b => b.onclick = () => { ONG = b.dataset.ong; rendre(); });
  $("puces").addEventListener("click", e => {
    const b = e.target.closest("[data-masque]"); if (!b) return; const id = b.dataset.masque;
    if (MASQUE.has(id)) MASQUE.delete(id); else if (DATA.salles.length - MASQUE.size > 1) MASQUE.add(id);
    ecrire("salles-masquees", JSON.stringify([...MASQUE])); rendre();
  });
  // Bouton « Créer » (en bas à droite) : un contact dans l'onglet Contacts, une réservation partout ailleurs.
  $("b-creer").onclick = () => { if (!gestion()) return; if (ONG === "demandeurs") return ficheDemandeur(null); fiche(null, VUE === "jour" ? { date: iso(REF) } : {}); };
  $("vue").addEventListener("click", e => {
    const rb = e.target.closest("[data-r]"), col = e.target.closest(".col"), nv = e.target.closest("[data-nouv]");
    if (rb) { const r = DATA.reservations.find(x => x.id === rb.dataset.r); if (r) fiche(r, { date: rb.dataset.d || (col && col.dataset.d) }); return; }
    if (nv && gestion()) { fiche(null, { salle: nv.dataset.s || undefined, date: nv.dataset.d }); return; }
    const mj = e.target.closest("[data-mj]");
    if (mj) { REF = deIso(mj.dataset.mj); VUE = "jour"; VUE_CHOISIE = true; charger(false); return; }
    if (col && gestion()) {
      const hh = parseFloat(getComputedStyle(col).getPropertyValue("--heure")) || 52, y = e.clientY - col.getBoundingClientRect().top;
      const m = Math.min(Math.round(y / hh * 2) * 30 + H0 * 60, 23 * 60);
      fiche(null, { salle: col.dataset.s || undefined, date: col.dataset.d, debut: p2(Math.floor(m / 60)) + ":" + p2(m % 60) });
    }
  });
  $("liste-dem").addEventListener("click", e => {
    const b = e.target.closest("[data-dem]"); if (b) return ficheDemandeur(DATA.demandeurs.find(d => d.id === b.dataset.dem) || null);
    const n = e.target.closest("[data-demnom]"); if (n) ficheDemandeur({ nom: n.dataset.demnom, type: "association" });
  });
  $("liste-salles").addEventListener("click", e => { const b = e.target.closest("[data-sedit]"); if (b && gestion()) ficheSalle(DATA.salles.find(s => s.id === b.dataset.sedit) || null); });
  $("code-ok").onclick = () => entrer($("code-in").value);
  $("code-in").addEventListener("keydown", e => { if (e.key === "Enter") entrer($("code-in").value); });
  addEventListener("hashchange", () => { const avant = lire("pav-salles-code"); lireCodeAdresse(); const ap = lire("pav-salles-code"); if (ap && ap !== avant) entrer(ap); else if (VOIR && SESSION) ouvrirVoir(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && SESSION) charger(true); });
  ETROIT.addEventListener("change", () => { if (SESSION) rendre(); });   // téléphone tourné : liste en portrait, grille au-delà

  /* ── Démarrage : réglages de la commune (couleur principale, couleur du pourtour), comme l'agenda ── */
  (async function demarrer() {
    lireCodeAdresse();
    if (window.PAV_SALLES_CONF) CONF = window.PAV_SALLES_CONF;
    else try { CONF = await fetch("config.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : {}); } catch { CONF = {}; }
    DEMO = /[?&#]demo\b/.test(location.href) || CONF.demo === true || (!endpoint() && typeof window.PAV_SALLES_DEMO === "function");
    if (DEMO && !CONF.commune && window.PAV_SALLES_DEMO_CONF) CONF = window.PAV_SALLES_DEMO_CONF;
    if (DEMO) { $("demo").hidden = false; if (!lire("pav-salles-code")) ecrire("pav-salles-code", "DEMO-GESTION"); }
    const nom = (CONF.commune && CONF.commune.nom) || "";
    const titre = (CONF.salles && CONF.salles.titre) || (nom ? "Salles — " + nom : "Salles de la commune");
    $("t-commune").textContent = titre; document.title = titre;
    if (/^#[0-9a-f]{6}$/i.test(P("couleur") || "")) {
      document.documentElement.style.setProperty("--brand", P("couleur"));
      const h = P("couleur").slice(1), lum = [0, 2, 4].map(i => parseInt(h.substr(i, 2), 16) / 255).map(c => c <= .03928 ? c / 12.92 : Math.pow((c + .055) / 1.055, 2.4));
      document.documentElement.style.setProperty("--brand-ink", (.2126 * lum[0] + .7152 * lum[1] + .0722 * lum[2]) > .4 ? "#14201A" : "#FFFFFF");
    }
    { const m = document.querySelector('meta[name="theme-color"]'), cadre = P("couleur_cadre"); if (m) m.content = /^#[0-9a-f]{6}$/i.test(cadre || "") ? cadre : "#E8B000"; }
    if (P("logo")) { const i = document.createElement("img"); i.src = P("logo"); i.alt = ""; i.className = "logo"; i.onerror = () => i.remove(); $("t-commune").parentNode.before(i); }
    /* Réglages de la commune (console → Salles → Réglages) : vue et affichage à l'ouverture, tant que la personne n'a pas choisi sur cet appareil. */
    { let g = null; try { g = JSON.parse(lire("pav-salles-donnees") || "null"); } catch {} VUE = (g && g.data && g.data.reglages && g.data.reglages.defauts && g.data.reglages.defauts.vue) || "mois"; }
    if (!lire("salles-mode") && P("affichage") === "chevauchement") MODE = "chevauchement";
    if (VUE !== "jour" && VUE !== "semaine" && VUE !== "mois") VUE = "jour";
    const c = lire("pav-salles-code");
    if (c) entrer(c); else ecranCode();
    surveillerVersion();
    if ("serviceWorker" in navigator && !DEMO) navigator.serviceWorker.register("sw.js").catch(() => {});
    /* INSTALL est défini plus bas : on attend la fin du chargement du script (sinon « Cannot access INSTALL before initialization » quand la config arrive vite). */
    Promise.resolve().then(() => INSTALL.demarrer());
  })();

  /* ── Installation (téléphone, ordinateur) ── */
  const INSTALL = (() => {
    const b = $("inst"), txt = $("inst-txt"), ok = $("inst-ok"), non = $("inst-non");
    const installe = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const mobile = matchMedia("(max-width: 640px)").matches || /android|iphone|ipad/i.test(navigator.userAgent);
    let invite = null;
    const B = s => `<b style="display:inline">${s}</b>`;
    function preparer(manuel) {
      non.textContent = manuel ? "Fermer" : "Plus tard";
      if (installe) { txt.innerHTML = "L'appli est déjà installée sur cet appareil : ouvrez-la depuis son icône."; ok.textContent = "J'ai compris"; }
      else if (invite) { txt.textContent = mobile ? "Une icône sur l'écran d'accueil : l'appli s'ouvre en plein écran." : "Une icône sur le bureau : l'appli s'ouvre dans sa propre fenêtre."; ok.textContent = "Installer"; }
      else if (ios) { txt.innerHTML = "Touchez " + B("Partager") + " (le carré avec une flèche ⬆️) en bas de Safari, puis " + B("« Sur l'écran d'accueil »") + "."; ok.textContent = "J'ai compris"; }
      else { txt.innerHTML = mobile ? "Menu du navigateur (" + B("⋮") + ") puis " + B("« Ajouter à l'écran d'accueil »") + "." : "Dans Chrome ou Edge : l'icône " + B("Installer") + " à droite de la barre d'adresse."; ok.textContent = "J'ai compris"; }
    }
    function ouvrir(manuel) { preparer(manuel); b.hidden = false; }
    function demarrer() {
      if (DEMO) return;
      addEventListener("beforeinstallprompt", e => {
        e.preventDefault(); invite = e;
        if (!b.hidden) preparer(non.textContent === "Fermer");
        else if (!installe && Date.now() - (Number(lire("salles-install-plus-tard")) || 0) > 3 * 864e5) setTimeout(() => { if (SESSION) ouvrir(false); }, 3000);
      });
      addEventListener("appinstalled", () => { b.hidden = true; invite = null; });
      ok.onclick = () => {
        if (!invite || installe) { b.hidden = true; return; }
        invite.prompt();
        (invite.userChoice || Promise.resolve({})).then(c => { b.hidden = true; invite = null; if (!c || c.outcome !== "accepted") ecrire("salles-install-plus-tard", String(Date.now())); });
      };
      non.onclick = () => { b.hidden = true; if (non.textContent !== "Fermer") ecrire("salles-install-plus-tard", String(Date.now())); };
    }
    return { ouvrir, demarrer };
  })();

  /* ── Nouvelle version (version.json, écrit à chaque diffusion) : bandeau « Mettre à jour ». ── */
  function surveillerVersion() {
    let vue = null, affiche = false;
    const lireV = () => fetch("version.json?t=" + Date.now(), { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(j => j && j.version ? String(j.version) : null).catch(() => null);
    const verifier = async () => {
      if (affiche || document.hidden) return;
      const v = await lireV(); if (!v) return;
      if (vue === null) { vue = window.__vCharge || v; VERSION = vue; if (v === vue) return; }   // ouvert avec la version gardée : le bandeau propose la nouvelle
      if (v === vue) return;
      affiche = true;
      const b = document.createElement("div"); b.className = "maj"; b.setAttribute("role", "alert");
      b.innerHTML = `🆕 Nouvelle version de l'appli disponible.<button type="button">Mettre à jour maintenant</button>`;
      b.querySelector("button").onclick = async () => {
        b.querySelector("button").disabled = true;
        await Promise.all(["index.html", "salles.js", "mock.js", "manifest.webmanifest"].map(f => fetch(f, { cache: "reload" }).catch(() => null)));
        location.replace(location.pathname + "?maj=" + Date.now() + location.hash);
      };
      document.body.appendChild(b);
    };
    verifier(); setInterval(verifier, 60 * 1000);
    document.addEventListener("visibilitychange", verifier); addEventListener("focus", verifier);
  }
})();
