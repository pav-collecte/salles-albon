/* 🧹 Ménage des essais — commun aux applis Salles et Agenda (fichier identique dans salles-moteur et agenda-moteur).
   Réservé à l'administrateur (Salles : code administrateur ; Agenda : administrateur de l'agenda ou code administrateur).
   Liste ce qui a été créé depuis une date (jamais la reprise Teamup), rien n'est coché par défaut ;
   après confirmation : éléments supprimés, pièces jointes à la corbeille du Drive (ou effacées du dépôt privé).
   Utilisation : PavMenage.ouvrir({ type: "salles" | "agenda", api, ouvrirFen, esc, apres }) */
(function () {
  "use strict";
  const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const court = s => { const d = new Date(String(s).length <= 10 ? s + "T12:00:00" : s); return isNaN(d) ? String(s || "") : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }); };
  const heureDe = s => (String(s).match(/T(\d{2}:\d{2})/) || [])[1] || "";

  // Styles propres à l'écran (les deux applis n'ont pas toutes les mêmes classes)
  function styles() {
    if (document.getElementById("men-css")) return;
    const st = document.createElement("style"); st.id = "men-css";
    st.textContent = ".men-b{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin:8px 0}.men-b .champ{margin:0}.men-b input[type=search]{flex:1;min-width:160px;padding:8px 10px;border:1px solid var(--line,#ccc);border-radius:8px;font:inherit}"
      + ".men-liste{max-height:48vh;overflow:auto;border:1px solid var(--line,#ddd);border-radius:10px;padding:4px 8px;margin:6px 0}"
      + ".men-l{display:flex;gap:10px;align-items:flex-start;padding:7px 2px;border-bottom:1px solid var(--line,#eee);cursor:pointer}.men-l:last-child{border-bottom:0}"
      + ".men-l input{width:20px;height:20px;margin-top:2px;flex:none}.men-l small{display:block;opacity:.75;font-size:.85rem}"
      + ".explic{background:#EEF4FB;border-left:4px solid #2F6DB5;border-radius:8px;padding:10px 12px;margin:10px 0;font-size:.92rem;color:#1A1F1C}.explic p{margin:4px 0}"
      + "h3.sec{font-size:1rem;margin:16px 0 4px}.men-p .petit{font-size:.88rem;opacity:.8}.msg.ok{color:#2E7D4F}.explic p b,.explic p b:first-child{display:inline}.explic b.men-t{display:block}";
    document.head.appendChild(st);
  }
  function ouvrir(o) {
    styles();
    const { f, box } = o.ouvrirFen(), esc = o.esc, salles = o.type === "salles"; box.classList.add("men-p");
    const MOT = salles ? { un: "réservation", des: "réservations", s1: "supprimée", sN: "supprimées", cr: "créées" } : { un: "événement", des: "événements", s1: "supprimé", sN: "supprimés", cr: "créés" };
    const q = s => box.querySelector(s);
    let depuis = iso(new Date(Date.now() - 14 * 864e5)), liste = null, fiches = [], coche = new Set(), cocheF = new Set(), filtre = "", attente = false, confirmer = false, msg = "", cl = "", critere = "creation", avecTeamup = false, exclues = null;

    const elements = () => (liste || []).filter(x => !filtre || JSON.stringify(x).toLowerCase().includes(filtre));
    const nbPj = () => (liste || []).filter(x => coche.has(x.id)).reduce((a, x) => a + (x.pj || 0), 0);
    const ligne = x => {
      const tu = x.teamup ? ` <span style="color:#B3382C;font-weight:700">⚠️ reprise Teamup</span>` : "";
      const titre = salles ? x.qui : x.titre, ou = salles ? x.salle : x.lieu;
      const quand = salles ? court(x.date) + (x.debut ? " · " + x.debut + "–" + (x.fin === "24:00" ? "minuit" : x.fin) : "") : court(String(x.debut).slice(0, 10)) + (x.journee === "oui" ? " · journée" : heureDe(x.debut) ? " · " + heureDe(x.debut) : "");
      return `<label class="men-l"><input type="checkbox" data-id="${esc(x.id)}"${coche.has(x.id) ? " checked" : ""}><span><b>${esc(titre || "(sans nom)")}</b>${ou ? " — " + esc(ou) : ""}${tu}`
        + `<small>${esc(quand)}${x.repetition && x.repetition !== "aucune" && x.repetition !== "" ? " · répété" : ""}${salles && x.statut === "demande" ? " · demande en ligne" : ""}`
        + ` · ${salles ? "créée" : "créé"} le ${esc(court(x.cree_le))} ${x.auteur === "Demande en ligne" ? "par la page de demande" : "par " + esc(x.auteur || "—")}${x.pj ? ` · 📎 ${x.pj}` : ""}</small></span></label>`;
    };

    function dessiner() {
      const l = elements(), n = coche.size, np = nbPj();
      box.innerHTML = `<h2>🧹 Ménage des essais</h2>`
        + `<div class="explic"><b class="men-t">À quoi ça sert</b><p>Supprimer d'un coup les ${MOT.des} ${MOT.cr} pour essayer l'appli, avec leurs pièces jointes. Choisissez une date : sont proposé${salles ? "e" : ""}s les ${MOT.des} <b>${MOT.cr} depuis</b> ce jour, ou <b>ayant lieu à partir de</b> ce jour (au choix)${salles ? ", hors reprise de Teamup sauf si vous cochez la case" : ""}. <b>Rien n'est coché</b> : cochez ${salles ? "celles" : "ceux"} à supprimer.</p>`
        + `<p>Les pièces jointes partent à la <b>corbeille du Drive</b> (récupérables 30 jours). Les ${MOT.des} ${MOT.sN} disparaissent de l'appli.</p></div>`
        + `<div class="men-b"><label class="champ"><span>Chercher</span><select id="men-c"><option value="creation"${critere === "creation" ? " selected" : ""}>${salles ? "créées" : "créés"} depuis le</option><option value="reservation"${critere === "reservation" ? " selected" : ""}>${salles ? "ayant lieu à partir du" : "ayant lieu à partir du"}</option></select></label>`
        + `<label class="champ"><span>Date</span><input type="date" id="men-d" value="${esc(depuis)}"></label>`
        + `<button type="button" class="btn" data-a="voir" title="Afficher les ${MOT.des} correspondants">Afficher</button></div>`
        + (salles ? `<label class="men-l" style="border:0"><input type="checkbox" id="men-t"${avecTeamup ? " checked" : ""}><span>Inclure aussi les réservations reprises de Teamup<small>À utiliser avec prudence : ce sont en principe de vraies réservations.</small></span></label>` : "")
        + (exclues && (exclues.teamup || exclues.avant) ? `<p class="petit">Non proposé${salles ? "e" : ""}s : ${[exclues.teamup ? exclues.teamup + " reprise" + (exclues.teamup > 1 ? "s" : "") + " de Teamup (cochez la case ci-dessus pour les voir)" : "", exclues.avant ? exclues.avant + " " + (critere === "creation" ? (salles ? "créée" : "créé") + (exclues.avant > 1 ? "s" : "") + " avant cette date" : "ayant lieu avant cette date") : ""].filter(Boolean).join(" ; ")}. Une ${MOT.un === "événement" ? "date" : "date"} plus ancienne ou l'autre critère les fera apparaître.</p>` : "")
        + (liste === null ? `<p class="petit">${attente ? "Chargement…" : "Choisissez la date, puis « Afficher »."}</p>`
          : !liste.length ? `<p class="vide">${salles ? "Aucune" : "Aucun"} ${MOT.un} ${critere === "creation" ? (salles ? "créée" : "créé") + " depuis le" : "à partir du"} ${esc(court(depuis))}.</p>`
          : `<div class="men-b"><input type="search" id="men-f" placeholder="${salles ? "Filtrer (nom, salle, date…)" : "Filtrer (titre, lieu, date…)"}" value="${esc(filtre)}" aria-label="Filtrer la liste">`
            + `<button type="button" class="btn" data-a="tout" title="Cocher tous les ${MOT.des} affiché${salles ? "e" : ""}s">Tout cocher</button><button type="button" class="btn" data-a="rien" title="Tout décocher">Tout décocher</button></div>`
            + `<p class="petit">${liste.length} ${liste.length > 1 ? MOT.des : MOT.un} ${critere === "creation" ? (salles ? "créée" : "créé") + (liste.length > 1 ? "s" : "") + " depuis le" : "à partir du"} ${esc(court(depuis))}${filtre ? ` · ${l.length} affiché${l.length > 1 ? "s" : ""}` : ""}.</p>`
            + `<div class="men-liste">${l.map(ligne).join("")}</div>`
            + (salles && fiches.length ? `<h3 class="sec">Fiches contact créées depuis cette date</h3><p class="petit">Cochez celles des essais. Une fiche reliée à une autre réservation, non supprimée, est toujours gardée.</p>`
              + `<div class="men-liste">${fiches.map(d => `<label class="men-l"><input type="checkbox" data-fiche="${esc(d.id)}"${cocheF.has(d.id) ? " checked" : ""}${d.autres.some(id => !coche.has(id)) ? " disabled" : ""}><span><b>${esc(d.nom)}</b>${d.email ? " — " + esc(d.email) : ""}<small>créée le ${esc(court(d.cree_le))}${d.autres.some(id => !coche.has(id)) ? " · gardée : reliée à une autre réservation" : ""}</small></span></label>`).join("")}</div>` : ""))
        + (confirmer ? `<div class="msg err"><b>Confirmer la suppression ?</b><br>${n} ${n > 1 ? MOT.des : MOT.un}${np ? ` et ${np} pièce${np > 1 ? "s" : ""} jointe${np > 1 ? "s" : ""}` : ""}${cocheF.size ? ` et ${cocheF.size} fiche${cocheF.size > 1 ? "s" : ""} contact` : ""} vont être supprimé${salles && !np && !cocheF.size ? "e" : ""}s. Les pièces jointes restent 30 jours dans la corbeille du Drive.</div>` : "")
        + `<div class="msg${cl ? " " + cl : ""}" aria-live="polite">${msg}</div>`
        + `<div class="actions"><button type="button" class="btn" data-a="x">${confirmer ? "Annuler" : "Fermer"}</button>`
        + (liste && liste.length ? `<button type="button" class="btn ${confirmer ? "dang" : "prim"}" data-a="sup"${n || cocheF.size ? "" : " disabled"} title="Supprimer les ${MOT.des} coché${salles ? "e" : ""}s et leurs pièces jointes">${confirmer ? "Oui, supprimer définitivement" : `🧹 Supprimer la sélection (${n})`}</button>` : "")
        + `</div>`;
      brancher();
    }
    function brancher() {
      q('[data-a="x"]').onclick = () => { if (confirmer) { confirmer = false; dessiner(); } else f.fermer(); };
      q('[data-a="voir"]').onclick = charger;
      q("#men-d").onchange = e => { depuis = e.target.value || depuis; };
      q("#men-c").onchange = e => { critere = e.target.value; };
      const tt = q("#men-t"); if (tt) tt.onchange = e => { avecTeamup = e.target.checked; charger(); };
      const fi = q("#men-f"); if (fi) fi.oninput = e => { filtre = e.target.value.trim().toLowerCase(); const pos = e.target.selectionStart; dessiner(); const n = q("#men-f"); n.focus(); try { n.setSelectionRange(pos, pos); } catch (er) {} };
      box.querySelectorAll("[data-id]").forEach(c => c.onchange = () => { if (c.checked) coche.add(c.dataset.id); else coche.delete(c.dataset.id); confirmer = false; msg = ""; dessiner(); });
      box.querySelectorAll("[data-fiche]").forEach(c => c.onchange = () => { if (c.checked) cocheF.add(c.dataset.fiche); else cocheF.delete(c.dataset.fiche); confirmer = false; dessiner(); });
      const t = q('[data-a="tout"]'); if (t) t.onclick = () => { elements().forEach(x => coche.add(x.id)); confirmer = false; dessiner(); };
      const r = q('[data-a="rien"]'); if (r) r.onclick = () => { coche.clear(); cocheF.clear(); confirmer = false; dessiner(); };
      const s = q('[data-a="sup"]'); if (s) s.onclick = supprimer;
    }
    async function charger() {
      depuis = (q("#men-d") || {}).value || depuis; attente = true; liste = null; coche.clear(); cocheF.clear(); confirmer = false; msg = ""; dessiner();
      critere = (q("#men-c") || {}).value || critere;
      try { const j = await o.api("menage-lister", { depuis, critere, teamup: avecTeamup }); liste = (salles ? j.reservations : j.evenements) || []; fiches = j.fiches || []; exclues = j.exclues || null; }
      catch (e) { liste = null; msg = esc(e.message); cl = "err"; }
      attente = false; dessiner();
    }
    async function supprimer() {
      if (!confirmer) { confirmer = true; msg = ""; dessiner(); return; }
      const b = q('[data-a="sup"]'); b.disabled = true; b.textContent = "Suppression…";
      try {
        const j = await o.api("menage-supprimer", { depuis, critere, teamup: avecTeamup, ids: [...coche], fiches: [...cocheF] });
        msg = `✅ ${j.supprimees} ${j.supprimees > 1 ? MOT.des + " " + MOT.sN : MOT.un + " " + MOT.s1}${j.fichiers ? `, ${j.fichiers} pièce${j.fichiers > 1 ? "s" : ""} jointe${j.fichiers > 1 ? "s" : ""} à la corbeille` : ""}${j.fiches ? `, ${j.fiches} fiche${j.fiches > 1 ? "s" : ""} contact supprimée${j.fiches > 1 ? "s" : ""}` : ""}.`; cl = "ok";
        confirmer = false; const m = msg; await charger(); msg = m; cl = "ok"; dessiner();
        if (o.apres) o.apres();
      } catch (e) { confirmer = false; msg = esc(e.message); cl = "err"; dessiner(); }
    }
    dessiner();
  }
  window.PavMenage = { ouvrir };
})();
