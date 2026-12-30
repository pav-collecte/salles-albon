/* Démonstration : simule le serveur pav-salles dans le navigateur (aucune donnée envoyée).
   Codes : DEMO-GESTION (gestionnaire des salles), DEMO-LECTURE (consultation). */
(function () {
  "use strict";
  const PH = "https://www.mairie-albon.fr/wp-content/uploads/";
  const SALLES = [
    { id: "sdf", nom: "Salle des fêtes", lieu: "Espace Pierre Mendès France", couleur: "#2F55C4", louable: "oui", capacite: "280 pers. (spectacle) · 200 assises", equipements: "Cuisine équipée; Chambre froide; Parking 130 places", description: "Grande salle pour fêtes familiales, spectacles et manifestations.", photo: PH + "Pierre-Mendes-France-opt.jpg" },
    { id: "fa", nom: "Salle Florence Arthaud", lieu: "Attenante à la mairie", couleur: "#D9467A", louable: "oui", capacite: "Associations en semaine, habitants le week-end", equipements: "Tables et chaises; Cour fermée; Préau", description: "", photo: PH + "Florence-Arthaud-opt.jpg" },
    { id: "sv", nom: "Salle Simone Veil", lieu: "", couleur: "#E07A2E", louable: "oui", capacite: "", equipements: "", description: "", photo: "" },
    { id: "reu", nom: "Petite salle de réunion", lieu: "1er étage de la salle des fêtes", couleur: "#2E9E86", louable: "non", capacite: "Réunions des associations", equipements: "", description: "", photo: "" },
    { id: "pv", nom: "Local associatif Pierre Vallier", lieu: "30 route de Fay-le-Clos, St-Martin-des-Rosiers", couleur: "#B88A00", louable: "non", capacite: "Réunions et activités des associations", equipements: "", description: "", photo: PH + "Pierre-Vallier2-opt.jpg" },
    { id: "cons", nom: "Salle du conseil", lieu: "Mairie", couleur: "#6B5BA8", louable: "non", capacite: "Conseil municipal, commissions", equipements: "", description: "", photo: "" },
  ];
  const p2 = n => String(n).padStart(2, "0");
  const iso = d => d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate());
  const deIso = s => { const [a, m, j] = s.split("-").map(Number); return new Date(a, m - 1, j, 12); };
  const auj = new Date(); auj.setHours(12, 0, 0, 0);
  const L = new Date(auj); L.setDate(L.getDate() - ((L.getDay() + 6) % 7));
  const j = n => { const d = new Date(L); d.setDate(d.getDate() + n); return iso(d); };
  const BASE = [
    ["fa", 0, "09:30", "12:30", "ADMR", "Permanence", "hebdo"],
    ["reu", 0, "19:30", "21:30", "Théâtre impro", "Répétition", "hebdo"],
    ["reu", 1, "17:00", "21:00", "Pôle danse", "Cours", "hebdo"],
    ["sdf", 1, "18:00", "19:30", "Gym volontaire", "Cours", "hebdo"],
    ["sdf", 2, "18:00", "20:00", "Yoga", "Cours", "hebdo"],
    ["reu", 2, "18:30", "20:30", "Gym volontaire", "Cours", "hebdo"],
    ["fa", 3, "10:00", "12:00", "Club botanique", "Atelier", "aucune"],
    ["fa", 3, "14:00", "15:00", "Arc en ciel", "Rencontre", "hebdo"],
    ["sdf", 3, "17:30", "20:00", "Gym volontaire", "Cours", "hebdo"],
    ["cons", 3, "20:00", "22:30", "Conseil municipal", "Séance du conseil", "aucune"],
    ["reu", 4, "16:00", "21:30", "Pôle danse", "Cours", "hebdo"],
    ["sdf", 5, "00:00", "24:00", "Téléthon", "Téléthon", "aucune"],
    ["sdf", 6, "00:00", "24:00", "Téléthon", "Téléthon", "aucune"],
    ["fa", 5, "08:00", "20:00", "Téléthon", "Téléthon", "aucune"],
    ["pv", 3, "00:00", "24:00", "Bourse aux jouets", "Installation et vente", "aucune"],
    ["sv", 5, "08:00", "20:00", "Téléthon", "Téléthon", "aucune"],
    ["sdf", 12, "14:00", "23:59", "Famille Martin", "Mariage", "aucune", "oui"],
  ];
  let RES = BASE.map((b, i) => ({ id: "d" + i, salle: b[0], date: b[6] === "hebdo" ? j(b[1] - 70) : j(b[1]), debut: b[2], fin: b[3], qui: b[4], objet: b[5], repetition: b[6], repetition_fin: b[6] === "aucune" ? "" : "2027-06-30", exceptions: "", option: b[7] || "non", note: "", supprime: "" }));
  const TARIFS = { sdf: ["30", "250"], fa: ["15", "100"], sv: ["15", "100"], reu: ["8", "50"], pv: ["8", "50"], cons: ["", ""] };
  RES.forEach(r => {
    if (r.qui === "Famille Martin") { r.cree_le = j(-20) + "T10:00"; r.demandeur = "dem-martin"; r.dossier = JSON.stringify({ pieces: { convention: { recu: j(-3) }, assurance: { par: "demandeur", depose: j(0) } }, caution: { montant: "500" } }); }
    if (r.qui === "Gym volontaire") r.cree_le = j(-80) + "T10:00";
  });
  let SAL = SALLES.map(s => Object.assign({}, s, { tarif_heure: TARIFS[s.id][0], tarif_journee: TARIFS[s.id][1] })), n = 100;
  // Une demande reçue en ligne (page demande.html), en attente de réponse
  RES.push({ id: "dem1", conflit: { qui: "Comité des fêtes", debut: "18:00", fin: "23:30", statut: "confirmee" }, salle: "sdf", date: j(16), debut: "09:00", fin: "12:00", qui: "Club de danse", objet: "Gala de fin d'année", repetition: "aucune", repetition_fin: "", exceptions: "", option: "non", note: "", supprime: "", statut: "demande",
    dossier: JSON.stringify({ demande: { nom: "Marie Dupont", organisme: "Club de danse", email: "marie@exemple.fr", telephone: "06 12 34 56 78", personnes: "120", message: "Nous aurions besoin de la sono.", recu: new Date().toISOString() } }) });
  let REG_DEM = { actif: true, console: { calendrier: { valeur: "oui", origine: "defaut" }, delai: { valeur: "7", origine: "commun" }, horizon: { valeur: "12", origine: "defaut" }, association: { valeur: "oui", origine: "defaut" }, personnes: { valeur: "oui", origine: "defaut" }, reglement: { valeur: "https://mairie.fr/reglement.pdf", origine: "commune" }, accueil: { valeur: "", origine: "defaut" } }, _defauts: { accuse: { objet: "Votre demande de réservation — {salle} le {date}", texte: "Bonjour {nom},\n\nNous avons bien reçu votre demande." }, accepte: { objet: "Réservation acceptée — {salle} le {date}", texte: "Bonjour {nom},\n\nVotre demande de réservation de la salle « {salle} » le {date}, de {debut} à {fin}, est acceptée.\n\n{message}\n\nCordialement,\nMairie de {commune}" }, refuse: { objet: "Votre demande de réservation — {salle} le {date}", texte: "Bonjour {nom},\n\nVotre demande de la salle « {salle} » le {date} ne peut pas être acceptée.\n\n{message}\n\nCordialement,\nMairie de {commune}" } } };
  let REG_REGL = {}, REG = null, REG_EDL = null, REG_COUR = null, REG_DEF = null, REG_CONV = null, REG_AL = null, REG_DRIVE = null, REG_OPT = { "sdf": [{ id: "menage", nom: "Ménage", prix: "60" }, { id: "vaisselle", nom: "Vaisselle", prix: "40" }, { id: "sono", nom: "Sono", prix: "" }] };
  let DEM = [
    { id: "dem-gym", nom: "Gym volontaire", type: "association", contact: "Mme Durand (présidente)", telephone: "06 11 22 33 44", email: "gym@exemple.fr", adresse: "", rna: "W261000123", assurance_fin: j(20), notes: "" },
    { id: "dem-danse", nom: "Pôle danse", type: "association", contact: "M. Roux", telephone: "", email: "", adresse: "", rna: "", assurance_fin: "", notes: "" },
    { id: "dem-martin", nom: "Famille Martin", type: "particulier", contact: "Paul Martin", telephone: "06 99 88 77 66", email: "", adresse: "12 rue des Lilas", rna: "", assurance_fin: "", notes: "" },
  ];
  const min = h => { const m = /^(\d{1,2}):(\d{2})/.exec(h || ""); return m ? +m[1] * 60 + +m[2] : 0; };
  function aLieu(r, d) {
    if (r.supprime === "oui" || String(r.exceptions).split(",").includes(d)) return false;
    if (r.repetition === "aucune") return r.date === d;
    if (d < r.date || (r.repetition_fin && d > r.repetition_fin)) return false;
    return Math.round((deIso(d) - deIso(r.date)) / 864e5) % (r.repetition === "bihebdo" ? 14 : 7) === 0;
  }
  function occurrences(r) {
    if (r.repetition === "aucune") return [r.date];
    const out = [], pas = r.repetition === "bihebdo" ? 14 : 7, fin = r.repetition_fin || iso(new Date(deIso(r.date).getTime() + 730 * 864e5));
    for (let d = deIso(r.date); iso(d) <= fin && out.length < 120; d.setDate(d.getDate() + pas)) out.push(iso(d));
    return out;
  }
  const att = () => new Promise(r => setTimeout(r, 150));
  window.PAV_SALLES_DEMO_CONF = { demo: true, commune: { id: "albon", nom: "Albon" }, salles: { couleur: "#1F6B3A", couleur_cadre: "#E8B000" } };
  window.PAV_SALLES_DEMO = async function (q) {
    await att();
    const gestion = q.code === "DEMO-GESTION";
    if (q.code !== "DEMO-GESTION" && q.code !== "DEMO-LECTURE") return { ok: false, motif: "Code inconnu. En démonstration : DEMO-GESTION ou DEMO-LECTURE." };
    if (q.action === "session") return { ok: true, id: q.code, nom: gestion ? "Gestionnaire des salles" : "Élu (consultation)", gestion };
    // 🛡️ Secours (24/12)
    window.__sec = window.__sec || { urgence: false, sauvegardes: [], papiers: [], fichiers: {} };
    const SEC = window.__sec;
    if (q.action === "urgence") { SEC.urgence = q.actif === true; return { ok: true, urgence: SEC.urgence }; }
    if (SEC.urgence && !["session", "lister", "pj-lire", "urgence", "secours-liste", "secours-lire", "secours-nuit", "secours-papier", "secours-noter", "secours-restaurer"].includes(q.action)) return { ok: false, urgence: true, motif: "🚨 Mode urgence : l'appli des salles est en lecture seule pour le moment." };
    if (q.action === "secours-nuit" || q.action === "secours-papier") { const id = "drv" + Math.random().toString(36).slice(2, 12) + "xx", pdf = q.action === "secours-papier";
      SEC.fichiers[id] = pdf ? btoa("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 842 595]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF")
        : btoa(unescape(encodeURIComponent(JSON.stringify({ v: 1, onglets: { Salles_Reservations: [["id"]].concat(RES.map(r => [r.id])) } }))));
      return { ok: true, nb: RES.length, pj: { id: "sec", nom: (pdf ? "Planning salles.pdf" : "Sauvegarde salles.json"), drive: id, sorte: pdf ? "papier" : "sauvegarde", taille: 1000 } }; }
    if (q.action === "secours-noter") { const l = q.sorte === "papier" ? SEC.papiers : SEC.sauvegardes; l.unshift({ le: new Date().toISOString(), nom: q.nom, drive: q.drive, nb: q.sorte === "papier" ? undefined : { reservations: RES.length, demandeurs: DEM.length, salles: SAL.length } }); return { ok: true, jeter: [], envoye: q.sorte === "papier" ? "mairie@albon.fr" : "" }; }
    if (q.action === "secours-liste") return { ok: true, urgence: SEC.urgence, sauvegardes: SEC.sauvegardes, papiers: SEC.papiers };
    if (q.action === "secours-lire") return { ok: true, nom: "f", type: "application/json", contenu64: SEC.fichiers[q.drive] };
    if (q.action === "secours-restaurer") return { ok: true, bilan: { Salles_Reservations: ((q.cliche || {}).onglets || {}).Salles_Reservations.length - 1 } };
    if (q.action === "lister") return { ok: true, urgence: SEC.urgence, admin: true, gestion, salles: SAL, demandeurs: gestion ? DEM : [], reglages: gestion ? { reglement: Object.assign({ depotSite: true }, REG_REGL, REG_REGL.chemin ? { lien: "data:application/pdf;base64," + ((window.__pjDemo || {})[REG_REGL.chemin] || ""), source: "pdf" } : {}), reglementTexte: window.__reglTx || null, documents: window.__docs || [], pieces: REG, edl: REG_EDL, courriel: REG_COUR, convention: REG_CONV, alertes: REG_AL, options: REG_OPT, drive: Object.assign({ nom: "PAV Salles — Démo", dossier: "demo-dossier" }, REG_DRIVE || {}), defauts: REG_DEF, demandes: REG_DEM } : { defauts: REG_DEF }, demandes: gestion ? RES.filter(r => r.statut === "demande" && r.supprime !== "oui") : [], reservations: RES.filter(r => r.supprime !== "oui"), qui: [...new Set(RES.map(r => r.qui))].sort() };
    if (!gestion) return { ok: false, motif: "Votre accès aux salles est en consultation seulement." };
    if (q.action === "depot-lien") {
      const r = RES.find(x => x.id === q.reservation); if (!r) return { ok: false, motif: "Réservation introuvable." };
      let d = {}; try { d = typeof r.dossier === "object" ? r.dossier || {} : JSON.parse(r.dossier || "{}"); } catch {}
      if (!d.depot || q.nouveau) d.depot = { jeton: Math.random().toString(36).slice(2, 16) + Math.random().toString(36).slice(2, 16), cree: new Date().toISOString().slice(0, 10) };
      r.dossier = JSON.stringify(d); r.modifie_le = new Date().toISOString(); return { ok: true, jeton: d.depot.jeton, reservation: Object.assign({}, r) };
    }
    if (q.action === "reserver") {
      const r = Object.assign({}, q.reservation);
      if (r.dossier && typeof r.dossier === "object") r.dossier = JSON.stringify(r.dossier);
      if (!Array.isArray(r.pj)) delete r.pj;   // comme le serveur : seule une liste est prise en compte
      if (Array.isArray(r.pj)) r.pj = r.pj.length ? JSON.stringify(r.pj.map(({ id, nom, type, taille, sha, depot, le }) => Object.assign({ id, nom, type, taille, sha }, depot ? { depot, le } : {}))) : "";
      if (!r.qui || !SAL.some(s => s.id === r.salle) || min(r.fin) <= min(r.debut)) return { ok: false, motif: "Réservation incomplète." };
      for (const d of (r.statut === "annulee" ? [] : occurrences(r))) for (const o of RES)
        if (o.id !== r.id && o.statut !== "annulee" && o.salle === r.salle && aLieu(o, d) && min(o.debut) < min(r.fin) && min(o.fin) > min(r.debut))
          return { ok: false, motif: `Salle déjà occupée le ${deIso(d).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" })} par ${o.qui} (${o.debut}–${o.fin}).`, conflit: { id: o.id, date: d } };
      if (!r.id) { r.id = "d" + (n++); RES.push(r); } else RES = RES.map(x => x.id === r.id ? Object.assign({}, x, r) : x);
      return { ok: true, reservation: RES.find(x => x.id === r.id) };
    }
    if (q.action === "photo-salle-deposer") { if (!gestion) return { ok: false, motif: "Réservé au gestionnaire." }; return { ok: true, stockage: "github", pj: { id: "photo", chemin: "photos/demo.jpg", url: "data:image/jpeg;base64," + q.contenu64 } }; }
    if (q.action === "reglement-deposer") {   // démo : pas de site public, le PDF reste dans ce navigateur
      if (!gestion) return { ok: false, motif: "Réservé au gestionnaire." };
      if (!/\.pdf$/i.test(q.nom || "")) return { ok: false, motif: "Le règlement doit être un fichier PDF." };
      const sha = Array.from({ length: 40 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join(""), ch = "reglement/reglement-" + new Date().toISOString().slice(0, 10).replace(/-/g, "") + "-demo" + (n++ % 10) + "x.pdf";
      (window.__pjDemo = window.__pjDemo || {})[ch] = q.contenu64;
      return { ok: true, stockage: "github", pj: { id: "reglement", nom: q.nom, type: "application/pdf", taille: Math.floor(String(q.contenu64 || "").length * 3 / 4), chemin: ch, sha } };
    }
    if (q.action === "pj-ajouter") {
      const sha = Array.from({ length: 40 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
      (window.__pjDemo = window.__pjDemo || {})[sha] = q.contenu64;
      return { ok: true, pj: { id: "pj-" + (n++), nom: q.nom, type: q.type || "", taille: Math.floor(String(q.contenu64 || "").length * 3 / 4), sha } };
    }
    if (q.action === "envoyer-doc") {
      if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(q.a || "")) return { ok: false, motif: "Adresse e-mail invalide." };
      { const ex = RES.find(x => x.id === q.reservation), l = (() => { try { return JSON.parse((ex && ex.pj) || "[]"); } catch { return []; } })(), ids = q.sansPj ? [] : Array.isArray(q.pjs) ? q.pjs : [q.pj];
        if (!ex) return { ok: false, motif: "Réservation introuvable : enregistrez-la d'abord." };
        if (ids.some(id => !l.some(x => x && x.id === id))) return { ok: false, motif: "Document introuvable : enregistrez d'abord la réservation." }; }
      (window.__envois = window.__envois || []).push({ a: q.a, objet: q.objet, pj: q.pj, pjs: q.pjs });
      return { ok: true, envoye: q.a };
    }
    if (q.action === "pj-lire") {
      const r = RES.find(x => x.id === q.reservation); let l = []; try { l = JSON.parse((r && r.pj) || "[]"); } catch {}
      const p = l.find(x => x.id === q.pj), c = p && (window.__pjDemo || {})[p.sha];
      if (!c) return { ok: false, motif: "Pièce jointe introuvable (en démonstration, les fichiers ne sont pas gardés après rechargement)." };
      return { ok: true, nom: p.nom, type: p.type, contenu64: c };
    }
    if (q.action === "supprimer") {
      const r = RES.find(x => x.id === q.id); if (!r) return { ok: false, motif: "Réservation introuvable." };
      if (q.date) r.exceptions = [r.exceptions, q.date].filter(Boolean).join(","); else r.supprime = "oui";
      return { ok: true };
    }
    // 📷 Lecture d'un document papier : en démonstration, une proposition fixe (le vrai serveur l'envoie à Claude).
    if (q.action === "tampon-deposer") { window.__tamponImg = q.contenu64; return { ok: true, pj: { chemin: "tampon/tampon-20261222-demo01.png", sha: Array.from({ length: 40 }, () => Math.floor(Math.random() * 16).toString(16)).join("") } }; }
    if (q.action === "tampon-lire") return window.__tamponImg ? { ok: true, type: "image/png", contenu64: window.__tamponImg } : { ok: false, motif: "Aucun tampon enregistré." };
    if (q.action === "document-lire") { if (q.sorte !== "refonte" && !(q.fichiers || []).length) return { ok: false, motif: "Joignez une ou plusieurs photos (JPEG, PNG) ou un PDF du document." };
      const P = { convention: { titre: "Convention de location de la salle « {salle} » par un particulier de la commune (max 50 personnes)", parties: "", salle: "Salle Florence Arthaud", cas: "part-hab", final: "", remarques: "",
          articles: [{ titre: "Coût de la location", texte: "À verser le jour de la remise des clés avec la caution de {caution} : tarif d'après le tableau joint (annexe 1)." }, { titre: "Consignes particulières", texte: "Horaires d'arrêt impératif de toute manifestation à 02 h 00." }, { titre: "État des lieux", texte: "État des lieux avant : {champ:Date de l'état des lieux avant} à {champ:Heure de l'état des lieux avant}. Clés remises par ……………" }] },
        edl: { salle: "Salle Florence Arthaud", texte: "## Hall d'entrée\nMurs\nSol\n## Salle\nTables | 12\nChaises | 50 | Deux chaises tachées", remarques: "" },
        refonte: { pages: ["<h1 style=\"text-align:center\">Bordereau d'envoi</h1><p>Documents à renvoyer au <b>responsable des salles</b>.</p><table><tr><th style=\"border:1px solid #000\">Pièce</th><th style=\"border:1px solid #000\">Jointe</th></tr><tr><td style=\"border:1px solid #000\">Convention signée</td><td style=\"border:1px solid #000\"><span data-case=\"Convention\">☐</span></td></tr></table><p>Je soussigné(e) <span data-ch=\"Nom et prénom\">……………</span>, demeurant <span data-ch=\"Adresse\">……………</span></p><p>À Albon, le <span data-ch=\"Date\">……</span></p><p>Signature :<br><span data-sig=\"utilisateur\"></span></p>"], changements: ["Titre centré et hiérarchisé", "Tableau des pièces aligné", "Orthographe corrigée"], alertes: ["Tarif 2024-2025 indiqué : à mettre à jour"] },
        fidele: { nom: "Bordereau d'envoi", signer: true, salle: "", remarques: "", pages: ["<p style=\"text-align:right\"><span data-logo></span></p><h2 style=\"text-align:center\"><u>BORDEREAU D'ENVOI</u></h2><p>Documents à renvoyer à l'attention de :<br><b>Responsable location de salles</b></p><table><tr><td style=\"border:1px solid #000\">Convention signée</td><td style=\"border:1px solid #000;width:20%\"><span data-case=\"Convention\">☐</span></td></tr><tr><td style=\"border:1px solid #000\">Chèque de caution</td><td style=\"border:1px solid #000\"><span data-case=\"Caution\">☐</span></td></tr></table><p>Je soussigné, <span data-ch=\"Nom et prénom\">……………………………</span></p><p>Demeurant à <span data-ch=\"Adresse\">……………………………</span></p><p>A Albon le <span data-ch=\"Date\">…../…../…..</span></p><p>Signature :<br><span data-sig=\"utilisateur\"></span></p>"] },
        reglement: { titre: "Règlement intérieur de la salle Florence Arthaud", salle: "Salle Florence Arthaud", remarques: "", articles: [{ titre: "Capacité", texte: "50 personnes au plus." }, { titre: "Bruit", texte: "Fenêtres fermées après 22 h." }] },
        pieces: { salle: "Salle Florence Arthaud", pieces: [{ nom: "Chèque de caution 500 €", delai: 0, types: [] }, { nom: "Attestation d'assurance RC", delai: 0, types: [] }], bordereau: { adresse: "255 rue du Bancel", ordre: "Régie salle des fêtes gymnase" } } };
      return { ok: true, sorte: q.sorte, proposition: P[q.sorte] || P.convention }; }
    if (q.action === "drive-partager") return /@/.test(q.email || "") ? { ok: true, email: String(q.email).toLowerCase() } : { ok: false, motif: "Adresse e-mail invalide." };
    if (q.action === "demande-repondre") { const r = RES.find(x => x.id === q.id); if (!r || r.statut !== "demande") return { ok: false, motif: "Cette demande a déjà reçu une réponse : actualisez." };
      r.statut = q.decision === "accepter" ? (q.statut === "confirmee" ? "confirmee" : "option") : "annulee"; r.option = r.statut === "option" ? "oui" : "non"; return { ok: true, reservation: Object.assign({}, r), prevenu: q.prevenir ? "marie@exemple.fr" : "" }; }
    if (q.action === "reglages-dossier" && q.document) { window.__docs = window.__docs || []; const g = q.document, id = g.id || "d" + Date.now().toString(36);
      if (g.retirer) { window.__docs = window.__docs.filter(x => x.id !== id); return { ok: true, document: null, retire: id }; }
      const d = Object.assign({}, g, { id, le: new Date().toISOString().slice(0, 10) }); window.__docs = window.__docs.filter(x => x.id !== id).concat(d); return { ok: true, document: d }; }
    if (q.action === "reglages-dossier" && q.reglementTexte) { window.__reglTx = JSON.parse(JSON.stringify(q.reglementTexte)); return { ok: true, reglementTexte: window.__reglTx }; }
    if (q.action === "reglages-dossier" && q.reglement) { const sid = q.reglement.salle, sx = Object.assign({}, REG_REGL.salles || {}), doc = q.reglement.retirer ? null : Object.assign({}, q.reglement, { le: new Date().toISOString().slice(0, 10), par: "Démo" }); if (doc) delete doc.salle;
      if (sid) { if (doc) sx[sid] = doc; else delete sx[sid]; const c = Object.assign({}, REG_REGL); delete c.salles; REG_REGL = Object.assign(c, Object.keys(sx).length ? { salles: sx } : {}); }
      else REG_REGL = Object.assign({}, doc || {}, Object.keys(sx).length ? { salles: sx } : {}); return { ok: true, reglement: Object.assign({}, REG_REGL, REG_REGL.chemin ? { lien: "data:application/pdf;base64," + ((window.__pjDemo || {})[REG_REGL.chemin] || ""), source: "pdf" } : {}) }; }
    if (q.action === "reglages-dossier" && q.tampon) { window.__tampon = Object.assign({}, window.__tampon, q.tampon); if (!window.__tampon.representant) delete window.__tampon.representant; return { ok: true, tampon: window.__tampon }; }
    if (q.action === "reglages-dossier" && q.postit) { window.__postits = window.__postits || {}; if (q.postit.texte) window.__postits[q.postit.date] = { texte: q.postit.texte, salle: q.postit.salle || "", par: "Démo", le: new Date().toISOString().slice(0, 10) }; else delete window.__postits[q.postit.date]; return { ok: true, postits: Object.assign({}, window.__postits) }; }
    if (q.action === "reglages-dossier") { if (q.demandes) { REG_DEM = Object.assign({}, q.demandes, { _defauts: REG_DEM._defauts, console: REG_DEM.console }); return { ok: true, demandes: q.demandes }; } if (q.options) { const l = (q.options.liste || []).map((o, i) => Object.assign({}, o, { id: o.id || "o" + Date.now().toString(36) + i })); if (l.length) REG_OPT[q.options.salle] = l; else delete REG_OPT[q.options.salle]; return { ok: true, options: REG_OPT }; } if (q.drive) { REG_DRIVE = q.drive; return { ok: true, drive: q.drive }; } if (q.alertes) { REG_AL = q.alertes; return { ok: true, alertes: q.alertes }; } if (q.convention) { REG_CONV = q.convention; return { ok: true, convention: q.convention }; } if (q.defauts) { REG_DEF = q.defauts; return { ok: true, defauts: q.defauts }; } if (q.courriel) { REG_COUR = q.courriel; return { ok: true, courriel: q.courriel }; } if (q.edl) { REG_EDL = Array.isArray(q.edl) ? { points: q.edl } : q.edl; return { ok: true, edl: REG_EDL }; } REG = q.pieces; return { ok: true, pieces: REG }; }
    if (q.action === "rgpd") {
      if (q.codeConfirmation !== "DEMO-GESTION") return { ok: false, motif: "Code de gestionnaire incorrect (démonstration : DEMO-GESTION)." };
      if (q.confirmation !== "SUPPRIMER") return { ok: false, motif: "Tapez SUPPRIMER en majuscules pour confirmer." };
      const d = DEM.find(x => x.id === q.demandeur); if (!d) return { ok: false, motif: "Contact introuvable." };
      const anon = "Anonyme " + Math.random().toString(36).slice(2, 6).toUpperCase(), l = RES.filter(r => r.demandeur === d.id || r.qui === d.nom);
      if (q.niveau === "tout") { RES = RES.filter(r => !l.includes(r)); DEM = DEM.filter(x => x !== d); }
      else { l.forEach(r => { r.qui = anon; r.note = ""; r.pj = ""; r.dossier = ""; }); Object.assign(d, { nom: anon, contact: "", telephone: "", email: "", adresse: "", notes: "" }); }
      return { ok: true, niveau: q.niveau, reservations: l.length, nom: q.niveau === "tout" ? "" : anon };
    }
    if (q.action === "demandeur") {
      const d = q.demandeur || {};
      if (d.supprimer) { DEM = DEM.filter(x => x.id !== d.id); return { ok: true }; }
      if (!d.nom) return { ok: false, motif: "Nom manquant." };
      if (DEM.some(x => x.id !== d.id && x.nom.toLowerCase() === d.nom.toLowerCase())) return { ok: false, motif: "Une fiche porte déjà ce nom." };
      if (!d.id) d.id = "dem-" + (n++);
      const i = DEM.findIndex(x => x.id === d.id); if (i >= 0) DEM[i] = Object.assign({}, DEM[i], d); else DEM.push(d);
      return { ok: true, demandeur: DEM.find(x => x.id === d.id) };
    }
    if (q.action === "salle") {
      const s = q.salle;
      if (s.supprimer) { SAL = SAL.filter(x => x.id !== s.id); return { ok: true }; }
      if (!s.id) s.id = "s" + (n++);
      const i = SAL.findIndex(x => x.id === s.id); let figees = 0;
      if (i >= 0) {
        const th = +SAL[i].tarif_heure || 0, tj = +SAL[i].tarif_journee || 0;
        if ((th || tj) && (String(SAL[i].tarif_heure || "") !== String(s.tarif_heure || "") || String(SAL[i].tarif_journee || "") !== String(s.tarif_journee || "")))
          RES.forEach(r => { if (r.salle !== s.id || r.valeur) return; const d = min(r.debut), f = min(r.fin), j = d === 0 && (f === 0 || f >= 1439);
            const v = j ? (tj || th * 8) : (th ? (tj ? Math.min(th * (f - d) / 60, tj) : th * (f - d) / 60) : tj); if (v) { r.valeur = String(Math.round(v * 100) / 100); figees++; } });
        SAL[i] = Object.assign({}, SAL[i], s);
      } else SAL.push(s);
      return { ok: true, salle: SAL.find(x => x.id === s.id), figees };
    }
    return { ok: false, motif: "Action inconnue." };
  };
})();
