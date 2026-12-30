/* Pictogrammes des équipements d'une salle (page de demande et fiche salle de l'appli).
   Reconnus par mots-clés dans chaque équipement saisi dans l'appli (séparés par ;), pour toutes les communes ;
   un équipement non reconnu garde une coche. La capacité devient la première pastille. */
(function () {
  "use strict";
  const PICTOS = [
    [/gymnase|sport/i, '<path d="M6.5 6.5h11M6.5 17.5h11M6 20v-4M6 8V4M18 20v-4M18 8V4M3 10v4M21 10v4M3 12h18"/>'],
    [/association/i, '<path d="M11 17l2 2a1 1 0 1 0 3-3"/><path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.9-3.9a3 3 0 0 0-4.2 0l-.9.9a1 1 0 1 1-3-3l2.8-2.8a5.8 5.8 0 0 1 7 .9l.2.2"/><path d="m21 3 1 11h-2M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3M3 4h8"/>'],
    [/week-?end|semaine|samedi|dimanche/i, '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>'],
    [/personne|pers\.|capacit/i, '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M16 3.1a4 4 0 0 1 0 7.8M21 21v-2a4 4 0 0 0-3-3.9"/>'],
    [/cuisin|four|plaque/i, '<path d="M6 13.9A4 4 0 0 1 7.4 6a5 5 0 0 1 9.2 0A4 4 0 0 1 18 13.9V21H6z"/><path d="M6 17h12"/>'],
    [/couvert|repas|vaisselle/i, '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7"/>'],
    [/froid|frigo|r[ée]frig|cong[ée]l/i, '<path d="M12 2v20M2 12h20M4.9 4.9l14.2 14.2M19.1 4.9 4.9 19.1"/>'],
    [/vid[ée]o|projecteur|[ée]cran|conf[ée]rence|tableau/i, '<path d="M2 3h20M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3M7 21l5-5 5 5"/>'],
    [/parking|stationnement/i, '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/>'],
    [/table|chaise/i, '<path d="M3 8h18M5 8v12M19 8v12M8 8v5h8V8"/>'],
    [/cour|jardin|ext[ée]rieur|terrasse/i, '<path d="M12 3v2M12 19v2M5 12H3M21 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/><circle cx="12" cy="12" r="4"/>'],
    [/pr[ée]au|abri|auvent/i, '<path d="M2 10 12 3l10 7M5 9v12M19 9v12"/>'],
    [/r[ée]union/i, '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'],
    [/[ée]tage|escalier/i, '<path d="M3 21h5v-5h5v-5h5V6h3"/>'],
    [/sono|micro|enceinte|son\b/i, '<rect x="5" y="2" width="14" height="20" rx="2"/><circle cx="12" cy="14" r="4"/><path d="M12 6h.01"/>'],
    [/wi-?fi|internet/i, '<path d="M5 12.6a10 10 0 0 1 14 0M8.5 16.1a5 5 0 0 1 7 0M2 8.8a15 15 0 0 1 20 0M12 20h.01"/>'],
    [/rangement|placard|armoire|stockage/i, '<rect x="3" y="3" width="18" height="5" rx="1"/><path d="M5 8v11a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4"/>'],
    [/pmr|handicap|accessib/i, '<circle cx="12" cy="4" r="2"/><path d="M19 13v-2a9 9 0 0 1-7-2M12 9v6h5l2 5M8 13a5 5 0 1 0 5.8 6.6"/>'],
    [/bar\b|buvette|comptoir/i, '<path d="M8 22h8M12 11v11M5 3h14l-7 8z"/>'],
    [/sc[èe]ne|spectacle|th[ée][âa]tre/i, '<path d="M2 21h20M4 21V7l8-4 8 4v14M9 21v-6h6v6"/>'],
    [/chauffage|climatisation/i, '<path d="M14 4v10.5a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0z"/>'],
    [/toilette|wc|sanitaire|vestiaire|douche/i, '<path d="M4 12h16a1 1 0 0 1 1 1v1a7 7 0 0 1-14 0h0M6 12V5a2 2 0 0 1 2-2h1M7 21l1-3M17 21l-1-3"/>']
  ];
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const picto = t => { const p = PICTOS.find(x => x[0].test(t)); return `<svg viewBox="0 0 24 24" aria-hidden="true">${p ? p[1] : '<path d="M20 6 9 17l-5-5"/>'}</svg>`; };
  const liste = (capacite, equipements) => {
    const cap = capacite ? capacite + (/\d$/.test(capacite) ? " personnes" : "") : "";
    return [cap].concat(String(equipements || "").split(/\s*[;\n]\s*/)).map(x => String(x).trim()).filter(Boolean);
  };
  const pastilles = (capacite, equipements) => { const l = liste(capacite, equipements); return l.length ? `<ul class="equip">${l.map(x => `<li>${picto(x)}${esc(x)}</li>`).join("")}</ul>` : ""; };
  if (!document.getElementById("pav-pictos-css")) {
    const st = document.createElement("style"); st.id = "pav-pictos-css";
    st.textContent = `.equip { display: flex; flex-wrap: wrap; gap: 6px 8px; margin: 8px 0 8px; padding: 0; list-style: none; white-space: normal; } .equip li { display: inline-flex; align-items: center; gap: 6px; background: var(--surface); border: 1px solid var(--line); border-radius: 999px; padding: 4px 11px 4px 8px; font-size: .88rem; } .equip svg { width: 17px; height: 17px; flex: none; color: var(--brand); fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }`;
    document.head.appendChild(st);
  }
  window.PAV_PICTOS = { picto, liste, pastilles };
})();
