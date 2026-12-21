/* Modèles de documents des salles (21/12), tirés des documents papier d'une commune (salle des fêtes et petite salle) :
 * états des lieux par pièce, conventions par type de demandeur, pièces à fournir et bordereau d'envoi.
 * Chargé seulement depuis ⚙️ Paramètres ; la commune adapte ensuite chaque texte et chaque liste.
 *
 * Écriture des états des lieux (une ligne par point) :
 *   ## Pièce                      → rubrique (pièce ou partie de la salle)
 *   Nom du point                  → point vérifié
 *   Nom | nombre prévu            → point compté (tables, chaises…)
 *   Nom | nombre | défaut connu   → défaut déjà noté avant la location (« Une table rayée »)
 */
export const EDL_MODELES = [
  { id: "grande", nom: "Salle des fêtes (entrée, sanitaires, salle, régie, cuisine, hall, bar, sécurité, matériel)", texte: `## Entrée principale
Volet roulant droit
Volet roulant gauche
Porte d'entrée
## Couloir d'entrée
Murs
Sol
Plafond
Éclairage
Interrupteurs
Portes
Radiateurs
Tableau d'affichage
Bouton carillon
Tapis
Plan d'évacuation
Défibrillateur
## Sanitaires hommes
Murs
Sol
Plafond
Éclairage
Interrupteurs
Portes
Radiateurs
Cuvettes WC
Urinoirs
Lavabos
Robinetterie
Accessoires (distributeurs, miroirs)
Faïence
## Sanitaires dames
Murs
Sol
Plafond
Éclairage
Interrupteurs
Portes
Radiateurs
Cuvettes WC
Lavabos
Robinetterie
Accessoires (distributeurs, miroirs)
Faïence
## Sanitaires personnes handicapées
Murs
Sol
Plafond
Éclairage
Interrupteurs
Porte
Cuvette WC
Lavabo
Robinetterie
Accessoires (barres d'appui, distributeurs)
Faïence
## Salle des fêtes
Murs
Sol
Plafond
Éclairage
Porte coulissante
Interrupteurs
Portes
Rideaux
Baie vitrée
Tableaux électriques
Écran
Vidéoprojecteur
Haut-parleurs
Rampe d'éclairage
Bloc de puissance
Câble de décoration
Panneau d'information
Prise PC
## Régie
Porte et sol
Matériel de sonorisation
Tableaux électriques
Interrupteurs
## Cuisine
Murs
Sol
Plafond
Éclairage
Interrupteurs
Radiateur
Robinetterie
Chambre froide
Table de cuisson
Hotte
Lave-vaisselle
Desserte
Faïence
Placards
Éviers
## Hall ascenseur
Murs
Sol
Plafond
Éclairage
Interrupteurs
Vitrage
Portes
Ascenseur
Rideau métallique
Volet roulant / vestiaire
## Bar
Murs
Sol
Plafond
Éclairage
Interrupteurs
Porte extérieure et vitrage
Porte coulissante
Radiateurs
Bar (comptoir)
Robinetterie
Machine à glaçons
Tireuse
Bloc frigo
Chauffe-eau
Accessoires
Rideaux
Haut-parleurs
Porte séparatrice
Congélateur
Évier
Faïence du bac d'évier
Téléphone
## Sécurité (vérification des dispositifs)
Alarmes incendie (couloir, ascenseur, bar, salle)
Exutoires de fumées
Extincteurs
Sorties de secours (couloir, ascenseur, bar, salle)
## Matériel à disposition
Tables 1,20 m | 10
Tables 1,70 m | 45
Tables rondes | 10
Chaises | 399
Tables podium | 50
Matériel de sonorisation | 1
Machines à café | 2
Écran | 1
Vidéoprojecteur | 1
Télécommande | 1
Rallonges | 2
Balais larges | 5
Chariot de nettoyage complet | 1
Matériel de nettoyage | 1
Boulier et pions | 1
Trousseau de clés | 1` },
  { id: "petite", nom: "Petite salle (SAS, hall, sanitaires, salle intermédiaire, salle)", texte: `## Entrée principale (SAS)
Porte
Hall
## Hall d'entrée
Murs
Sol
Plafond
Éclairage
Interrupteur
Portes
Détecteur d'alarme
Digicode
## Sanitaires
Murs
Sol
Plafond
Éclairage
Interrupteurs
Portes
Radiateurs
Cuvette WC
Urinoirs
Lavabo
Robinetterie
Accessoires
Faïence
## Salle intermédiaire
Murs
Sol
Plafond
Éclairage
Interrupteurs et prises
Portes
Escalier
Détecteur d'alarme
Sirène incendie
## Salle
Murs
Sol
Plafond
Éclairage
Interrupteurs et prises
Portes
Détecteur d'alarme
Sirène incendie
Boîtier incendie
Vitrage
Placards
Armoire métallique
Tables |
Chaises |
## Clés
Trousseau de clés | 1` },
];

// Textes de l'état des lieux, repris du document papier (signé par les deux parties, avec remise des clés).
export const EDL_TEXTES_MODELE = {
  intro: "État des lieux établi contradictoirement entre la commune et le preneur, avec remise des clés.",
  mention: "Le preneur reconnaît avoir reçu les clés et trouvé la salle et le matériel dans l'état décrit ci-dessus. Il s'engage à les rendre dans le même état, rangés et nettoyés. Toute copie des clés est interdite.",
  mention_sortie: "Les deux parties reconnaissent l'état de la salle et du matériel au retour des clés tel que décrit ci-dessus. Les dégâts constatés font l'objet d'un constat de détérioration.",
};

// Lecture et écriture du texte ci-dessus ↔ liste de points de l'appli.
const ident = (t, i) => "e" + i.toString(36) + "-" + String(t).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "").slice(0, 16);
export function texteVersPoints(t) {
  const out = []; String(t || "").split("\n").forEach(l => { l = l.trim(); if (!l) return;
    if (/^#+\s*/.test(l)) { const nom = l.replace(/^#+\s*/, "").slice(0, 80); if (nom) out.push({ id: ident(nom, out.length), nom, rub: true }); return; }
    const [nom, prevu, avant] = l.split("|").map(x => (x || "").trim()); if (!nom) return;
    const p = { id: ident(nom, out.length), nom: nom.slice(0, 80), compte: l.includes("|"), photo: true };
    if (prevu) p.prevu = prevu.slice(0, 10); if (avant) p.avant = avant.slice(0, 120); out.push(p); });
  return out.slice(0, 220);
}
export const pointsVersTexte = l => (l || []).map(p => p.rub ? "## " + p.nom : p.nom + (p.compte || p.prevu || p.avant ? " | " + (p.prevu || "") + (p.avant ? " | " + p.avant : "") : "")).join("\n");

/* Conventions par type (les mêmes que les modèles papier) : un seul modèle, des articles réservés à certains types.
 * cas : asso-gratuit, asso-payant, asso-ext, part-hab, part-ext, autre. petite : article propre à la petite salle
 * (rattaché à la salle dont le nom contient « petite » ou « arthaud » ; sinon à choisir dans l'éditeur). */
const PAYANT = ["asso-payant", "asso-ext", "part-hab", "part-ext", "autre"], GRANDE = "grande", PETITE = "petite";
export const CONV_MODELE = {
  titre: "Convention de location de la salle « {salle} » {cas}",
  parties: "Entre la commune de {commune}, représentée par son maire ou son représentant, ci-après « la commune »,\net {demandeur}, représenté(e) par {contact}, domicilié(e) {adresse}, téléphone {telephone}, ci-après « le preneur »,\nil est convenu ce qui suit.",
  articles: [
    { titre: "Objet", texte: "La commune met à la disposition du preneur la salle « {salle} » le {date}, de {debut} à {fin}, pour la manifestation suivante : {objet}.\nRéservation : {options}.", sauf: PETITE },
    { titre: "Usage réservé", texte: "Pour les particuliers domiciliés dans la commune, la salle est louée uniquement pour une fête de famille. La sous-location ou le prêt à un tiers sont interdits.", cas: ["part-hab"], sauf: PETITE },
    { titre: "Usage réservé", texte: "Pour les demandeurs extérieurs à la commune, la réservation est faite au plus tôt trois mois à l'avance et reste soumise à l'avis de la commission. La sous-location ou le prêt à un tiers sont interdits.", cas: ["asso-ext", "part-ext"] },
    { titre: "Mise à disposition gratuite", texte: "La salle est mise à disposition à titre gratuit, selon le calendrier des associations de la commune. Les frais de nettoyage supplémentaire et les dégâts restent à la charge du preneur.", cas: ["asso-gratuit"] },
    { titre: "Conditions financières", texte: "Le coût de la location est de {tarif}, selon les tarifs en vigueur votés par le conseil municipal.\nUn acompte de 30 % ({acompte}) est versé à la signature de la convention ; il n'est pas remboursé en cas d'annulation moins de deux mois avant la date. Le solde ({solde}) est réglé à la remise des clés.", cas: PAYANT, salle: GRANDE },
    { titre: "Titre du document", texte: "Convention de location de la salle « {salle} » par un particulier de la commune (max 50 personnes)", salle: PETITE },
    { titre: "Coût de la location", texte: "À verser le jour de la remise des clés avec la caution de {caution} : {tarif}, tarif d'après le tableau joint (annexe 1).", salle: PETITE },
    { titre: "Caution", texte: "Une caution de {caution} est versée lors de l'état des lieux d'entrée. Si l'état des lieux de sortie ne signale aucune anomalie, le chèque de caution est renvoyé dans un délai de huit jours ; sinon il est rendu déduction faite des dégâts, du nettoyage supplémentaire ou des pénalités prévus au règlement.", sauf: PETITE },
    { titre: "Repas", texte: "Un repas sera servi : ☐ oui  ☐ non. Coordonnées du traiteur : ……………………………………………\nLe traiteur doit être agréé pour l'utilisation de la cuisine (cuisine relais).", salle: GRANDE },
    { titre: "Capacité", texte: "Le preneur s'engage à ne pas dépasser la capacité de la salle ({capacite}).", salle: GRANDE },
    { titre: "Cuisine et traiteur", texte: "Attention : aucune possibilité de cuisiner à l'intérieur.\nIl est possible d'employer un traiteur qui devra impérativement s'installer à l'extérieur.", salle: PETITE },
    { titre: "États des lieux et clés", texte: "Un état des lieux avant la manifestation est établi avec la remise des clés, et un état des lieux après la manifestation au retour des clés, sur rendez-vous avec le responsable des salles. La salle est libérée au plus tard à 16 h le lendemain de la manifestation. Toute copie des clés est interdite.", sauf: PETITE },
    { titre: "État des lieux et contrôle", texte: "Rendez-vous avec le gestionnaire pour :\n- état des lieux avant manifestation – date : {champ:Date de l'état des lieux avant}, heure : {champ:Heure de l'état des lieux avant}\n- état des lieux après manifestation – date : {champ:Date de l'état des lieux après}, heure : {champ:Heure de l'état des lieux après}\nAprès vérification, rangement des tables et des chaises.\nSi l'état des lieux ne signale aucune anomalie, le chèque de caution sera renvoyé à l'utilisateur dans un délai de 8 jours.", salle: PETITE },
    { titre: "Consignes particulières", texte: "- À la fin de la manifestation, balayage de l'ensemble des locaux (ne pas laver les sols de la salle), nettoyage des sanitaires et de la cuisine. Les tables et chaises seront laissées en place jusqu'au rendu des clés.\n- Suivi de l'environnement extérieur à la salle : ramasser les bouteilles, papiers, etc.\n- Tri sélectif des déchets.\n- Nettoyage à effectuer avant le rendu des clés.\nHORAIRES D'ARRÊT IMPÉRATIF DE TOUTE MANIFESTATION À 02 H 00.\nRAPPEL : INTERDICTION STRICTE DE FUMER À L'INTÉRIEUR.", salle: PETITE },
    { titre: "Assurance", texte: "Le preneur fournit une attestation d'assurance responsabilité civile couvrant la manifestation, au plus tard le jour de l'état des lieux d'entrée.", sauf: PETITE },
    { titre: "Consignes particulières", texte: "Arrêt de la musique et de la manifestation à 2 h 00. Interdiction de fumer et de vapoter dans tous les locaux, ainsi que d'utiliser des pétards ou feux d'artifice. Les enfants restent sous la surveillance de leurs parents. Le preneur veille à la tranquillité du voisinage et au stationnement des véhicules aux emplacements prévus.", sauf: PETITE },
    { titre: "Débit de boissons", texte: "Toute buvette ouverte au public fait l'objet d'une autorisation de débit de boissons temporaire demandée en mairie.", cas: ["asso-gratuit", "asso-payant", "asso-ext"] },
    { titre: "Règlement intérieur", texte: "Le preneur déclare avoir pris connaissance du {reglement}, l'avoir signé et s'engage à le respecter et à le faire respecter par ses invités et partenaires. Tout manquement constaté peut entraîner une pénalité retenue sur la caution.", sauf: PETITE },
  ],
  final: "Fait en deux exemplaires à {commune}, le {aujourdhui}.",
  bordereau: { service: "Responsable des salles — mairie de {commune}", signataire: "Le responsable des salles",
    note: "L'attestation d'assurance responsabilité civile est obligatoire. Elle est à fournir au plus tard le jour de l'état des lieux." },
};
export const rattacherSalles = (articles, salles) => articles.map(a => { const b = Object.assign({}, a); delete b.salle; delete b.sauf;
  // Article commun que la petite salle n'a pas (sa convention papier ne garde que ses propres rubriques) : toutes les autres salles.
  if (a.sauf === PETITE) { const p = salles.filter(s => /arthaud/i.test(s.nom)).map(s => s.id); if (p.length) b.salles = salles.map(s => s.id).filter(id => !p.includes(id)); }
  if (a.salle === PETITE || a.salle === GRANDE) { const re = a.salle === PETITE ? /arthaud/i : /fêtes|fetes|polyvalente|grande|mend[eè]s/i; let ids = salles.filter(s => re.test(s.nom)).map(s => s.id); if (!ids.length && a.salle === PETITE) ids = salles.filter(s => /petite/i.test(s.nom)).map(s => s.id); if (ids.length) b.salles = ids; else if (a.salle === PETITE) return null; }
  return b; }).filter(Boolean);

// Pièces à fournir (bordereau papier) : convention signée, acompte, assurance, attestation du règlement, caution.
export const PIECES_MODELE = [
  { id: "convention", nom: "Convention signée (un exemplaire)", types: ["association", "particulier", "entreprise", "ecole", "autre"], delai: 30 },
  { id: "acompte", nom: "Chèque d'acompte (30 %)", types: ["particulier", "entreprise", "autre"], delai: 30 },
  { id: "reglement", nom: "Attestation sur l'honneur (règlement lu et signé)", types: ["association", "particulier", "entreprise", "ecole", "autre"], delai: 30 },
  { id: "assurance", nom: "Attestation d'assurance responsabilité civile", types: ["association", "particulier", "entreprise", "ecole", "autre"], delai: 0 },
  { id: "caution", nom: "Chèque de caution", types: ["association", "particulier", "entreprise", "ecole", "autre"], delai: 0 },
];
