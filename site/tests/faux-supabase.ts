// Fausse base Supabase pour les tests des comptes : le navigateur croit parler à Supabase, mais chaque
// demande (inscription, connexion, profil…) reçoit ici une réponse, sans internet ni vraie base.
// Le site des tests est construit avec l'adresse de la fausse base tests/base/serveur.mjs (voir .github/workflows) :
// ce qui n'est pas simulé ici (annonces d'exemple, numéro sur demande, vues) lui est transmis.
// Le profil créé à l'inscription suit les mêmes règles que la base (supabase/migrations : creer_profil).
// Annonces, photos et lieux : petite imitation de la base (droits de l'auteur, 20 photos, nouvelle vérification
// d'une annonce en ligne qui change beaucoup, renouvellement) ; fichiers des photos : stockage imité.
// Favoris, conversations et messages : imités ici aussi (mêmes règles que supabase/migrations/…_favoris_messages.sql) ;
// les cartes des annonces d'exemple (favoris, conversations) viennent de la fausse base des annonces.
// Demandes de visite : imitées ici (mêmes règles que supabase/migrations/…_visites.sql), avec ou sans compte.
// Alertes de recherche : imitées ici (10 par compte, pas deux fois la même, lien « Arrêter cette alerte » par jeton).
// « Être rappelé » : imité ici (mêmes règles que supabase/migrations/…_rappels.sql), avec ou sans compte.
// Statistiques de l'annonceur : réponse choisie par chaque test (f.statistiques) ; les gestes notés sur la fiche
// (noter_action, compter_vue) vont à la fausse base des annonces.
// Espace Administration : imité ici pour les comptes « admin » (file à vérifier, décisions, signalements, journal) ;
// « Signaler cette annonce » sur une annonce d'exemple va à la fausse base des annonces.
// Vérification (documents) : dossiers « documents » (privé, liens temporaires) et « logos » (public) imités, demandes
// et décisions de l'équipe, pièces conservées (plaintes) (mêmes règles que supabase/migrations/…_documents.sql et
// …_identite_comptes.sql). Un compte par e-mail et par numéro : vérifié à l'inscription ; numéros partagés, libérer.
// Doublons : annonces semblables d'un auteur, empreintes des photos, traces des annonces supprimées, refus pour
// doublon comptés (mêmes règles que supabase/migrations/…_doublons.sql).
// Blog : articles de l'équipe (écrire, publier, retirer, supprimer, un seul à la une) et dossier public « blog » des
// photos de couverture (mêmes règles que supabase/migrations/…_blog.sql) ; les pages publiques lisent la fausse base.
// Pages du site (écrire, publier sans « [à compléter] », retirer) et formulaire Contact (demandes, 5 par jour, traitées) :
// mêmes règles que supabase/migrations/…_pages_contact.sql ; le Contact passe par le serveur du site (app/api/contact).
// Contrôle anti-robot (lib/anti-robot.ts) : inscription, connexion, mot de passe oublié, nouveau lien et Contact exigent
// chacun un jeton neuf, comme Supabase et le serveur du site une fois le contrôle réglé.
// Offres payantes (remonter, pack, Premium : supabase/migrations/…_offres.sql), avec les routes du serveur du site pour
// le paiement simulé (app/api/paiements/…).
import type { Page } from "@playwright/test";
import { QUARTIERS, VILLES_COMMUNES } from "../lib/lieux";
import { SCRIPT_ANTI_ROBOT } from "./outils";

const BASE_ANNONCES = "http://127.0.0.1:54329";

type Ligne = Record<string, unknown>;

/** Villes, communes et quartiers du site, numérotés dans l'ordre (comme les données de référence) */
function lieux() {
  const villes: Ligne[] = [], communes: Ligne[] = [], quartiers: Ligne[] = [];
  const idVille = new Map<string, number>();
  for (const [v, c] of VILLES_COMMUNES) {
    if (!idVille.has(v)) {
      idVille.set(v, idVille.size + 1);
      villes.push({ id: idVille.get(v), nom: v });
    }
    communes.push({ id: communes.length + 1, ville_id: idVille.get(v), nom: c });
  }
  for (const [v, parCommune] of Object.entries(QUARTIERS)) {
    for (const [c, liste] of Object.entries(parCommune)) {
      const commune = communes.find((x) => x.nom === c && x.ville_id === idVille.get(v));
      for (const q of commune ? liste : []) quartiers.push({ id: quartiers.length + 1, commune_id: commune!.id, nom: q });
    }
  }
  return { villes, communes, quartiers };
}

/** Filtres de l'adresse (?id=eq.…, ?id=in.(…), ?order=…) comme PostgREST */
function filtrer(lignes: Ligne[], params: URLSearchParams): Ligne[] {
  let r = lignes;
  for (const [cle, val] of params) {
    const m = val.match(/^(eq|neq|in|is)\.(.*)$/);
    if (!m || ["select", "order", "limit", "offset", "columns"].includes(cle)) continue;
    const [, op, v] = m;
    if (op === "eq") r = r.filter((l) => String(l[cle]) === v);
    else if (op === "neq") r = r.filter((l) => String(l[cle]) !== v);
    else if (op === "is") r = r.filter((l) => (v === "null" ? l[cle] == null : String(l[cle]) === v));
    else {
      const liste = v.replace(/^\(|\)$/g, "").split(",").map((x) => x.replace(/^"|"$/g, ""));
      r = r.filter((l) => liste.includes(String(l[cle])));
    }
  }
  const ordre = params.get("order");
  if (ordre) {
    const [col, sens] = ordre.split(".");
    r = [...r].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (sens === "desc" ? -1 : 1));
  }
  return r;
}

/** Le fichier d'un envoi « multipart » (comme le fait supabase-js pour une photo) */
function fichierEnvoye(corps: Buffer, entete: string): { type: string; contenu: Buffer } {
  const limite = entete.match(/boundary=(.+)$/)?.[1];
  if (!limite) return { type: entete, contenu: corps };
  for (const partie of corps.toString("latin1").split(`--${limite}`)) {
    const type = partie.match(/Content-Type: (image\/[\w.+-]+|application\/pdf)/i)?.[1];
    const debut = partie.indexOf("\r\n\r\n");
    if (type && debut >= 0) return { type, contenu: Buffer.from(partie.slice(debut + 4, partie.lastIndexOf("\r\n")), "latin1") };
  }
  return { type: "application/octet-stream", contenu: Buffer.alloc(0) };
}

// Image renvoyée pour une photo absente du stockage imité (1 × 1 pixel)
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC", "base64");

/** Code de l'application d'authentification (double authentification de l'équipe) */
type Facteur = { id: string; verifie: boolean; cree_le: string };
export type Compte = {
  id: string; email: string; motDePasse: string; metadonnees: Record<string, unknown>;
  facteurs?: Facteur[];
  /** code déjà donné sur cet appareil : la connexion par mot de passe arrive confirmée (« aal2 ») */
  codeSaisi?: boolean;
  /** inscrit mais n'a pas encore ouvert le lien de confirmation reçu par e-mail : la connexion est refusée */
  emailAConfirmer?: boolean;
};

/** Le seul code accepté par la double authentification imitée (une vraie application en change toutes les 30 s) */
export const CODE_APPLICATION = "123456";

export type FauxSupabase = {
  comptes: Compte[];
  /** réglage Supabase « Confirm email » activé : une inscription attend l'ouverture du lien reçu par e-mail */
  confirmationEmail: boolean;
  profils: Map<string, Record<string, unknown>>;
  /** toutes les demandes reçues (chemin, méthode, contenu), pour vérifier ce que le site envoie */
  demandes: { chemin: string; methode: string; corps: Record<string, unknown> | null; adresse: string }[];
  /** ajoute un compte déjà inscrit ; renvoie son identifiant */
  inscrit: (email: string, motDePasse: string, metadonnees?: Record<string, unknown>) => string;
  /**
   * Double authentification déjà faite : le compte a son code activé et l'a donné sur cet appareil ; ses connexions
   * arrivent confirmées (« aal2 »), comme pour une personne de l'équipe qui a déjà tapé son code
   */
  codeValide: (compte: string) => void;
  /**
   * Ouvre le lien de confirmation reçu par e-mail (« Confirm email ») : le compte est confirmé et, comme Supabase,
   * renvoie la fin de l'adresse de retour qui connecte la personne (#access_token=…&type=signup)
   */
  lienConfirmation: (email: string) => string;
  /**
   * Ouvre le lien « mot de passe oublié » reçu par e-mail : comme Supabase, renvoie la fin de l'adresse de retour
   * (#access_token=…&type=recovery), dont la session porte la méthode « recovery » (et non « password »)
   */
  lienRecuperation: (email: string) => string;
  annonces: Ligne[];
  photos: Ligne[];
  /** fichiers envoyés dans le stockage des photos (chemin → image et son type) */
  fichiers: Map<string, { type: string; contenu: Buffer }>;
  lieux: ReturnType<typeof lieux>;
  /** ajoute une annonce (d'un compte déjà inscrit) ; renvoie la ligne */
  annonce: (auteur: string, champs?: Ligne) => Ligne;
  favoris: { profil_id: string; annonce_id: string; cree_le: string }[];
  conversations: Ligne[];
  messages: Ligne[];
  /** ouvre une conversation (sans passer par le site) : annonce, client, annonceur ; renvoie la ligne */
  conversation: (annonce: string, client: string, annonceur: string) => Ligne;
  /** ajoute un message à une conversation ; renvoie la ligne */
  message: (conversation: string, auteur: string, contenu: string, champs?: Ligne) => Ligne;
  visites: Ligne[];
  /** ajoute une demande de visite (sans passer par le site) ; renvoie la ligne */
  visite: (annonce: string, champs?: Ligne) => Ligne;
  alertes: Ligne[];
  /** ajoute une alerte à un compte (sans passer par le site) ; renvoie la ligne */
  alerte: (profil: string, champs?: Ligne) => Ligne;
  rappels: Ligne[];
  /** ajoute une demande de rappel (sans passer par le site) ; renvoie la ligne */
  rappel: (annonce: string, champs?: Ligne) => Ligne;
  /** réponse de statistiques_annonceur (Mon Espace → Statistiques), selon la période ; null : aucune annonce publiée */
  statistiques: ((jours: number) => Ligne) | null;
  /** réponse de admin_audience (Administration → Audience), selon la période ; null : aucune donnée encore */
  audience: ((jours: number) => Ligne) | null;
  /** signalements d'annonces (espace Administration) ; signalement() en ajoute un sans passer par le site */
  signalements: Ligne[];
  signalement: (annonce: string, champs?: Ligne) => Ligne;
  /** journal des décisions de l'équipe */
  moderations: Ligne[];
  /** agences (espace Administration → Agences) */
  agences: Ligne[];
  /** demandes de vérification ; fichiers des dossiers « documents » et « logos » (« dossier/chemin » → contenu) */
  verifications: Ligne[];
  documents: Map<string, { type: string; contenu: Buffer }>;
  /** annonces supprimées par leur auteur (trace de 30 jours, pour repérer un bien republié) */
  effacees: Ligne[];
  /** articles du blog (Administration → Blog) ; article() en ajoute un (brouillon d'office) */
  articles: Ligne[];
  article: (champs?: Ligne) => Ligne;
  /** pages du pied de page (les 7, en brouillon d'office) ; page() en modifie une sans passer par le site */
  pages: Ligne[];
  page: (slug: string, champs?: Ligne) => Ligne;
  /** demandes du formulaire Contact */
  contacts: Ligne[];
  /** jetons anti-robot reçus (inscription, connexion, mot de passe oublié, nouveau lien, contact), dans l'ordre */
  jetonsAntiRobot: string[];
  /** offres payantes (supabase/migrations/…_offres.sql) : paiements, remontées payées d'avance, jours Premium gardés,
   *  remontées automatiques */
  paiements: Ligne[];
  remonteesAvance: { profil_id: string; restantes: number; expire_le: string }[];
  joursPremium: { profil_id: string; jours: number }[];
  programmees: { annonce: string; profil_id: string; prochaine: string; tous_les: number }[];
  /** abonnements des agences (…_abonnements_bien_visite.sql) : un mois par paiement */
  abonnements: { agence_id: string; offre: string; debut: string; fin: string; annonces_max: number; incluses: number; utilisees: number }[];
  /** visites « Bien visité » demandées */
  visitesAgent: Ligne[];
  /** réponses de statistiques_detaillees et suivi_contacts (agences abonnées) ; null : vides */
  sourcesVues: Ligne | null;
  suiviContacts: Ligne | null;
};

// Pages du site et Contact (mêmes règles que supabase/migrations/…_pages_contact.sql)
const PAGES_DU_SITE: [string, string][] = [["a-propos", "À propos de 360Immo.ci"], ["aide", "Aide & questions fréquentes"],
  ["devenir-partenaire", "Devenir partenaire"], ["mentions-legales", "Mentions légales"], ["cgu", "Conditions générales d'utilisation"],
  ["confidentialite", "Politique de confidentialité"], ["cookies", "Cookies et stockage sur votre appareil"]];
const resteACompleter = (t: unknown) => /\[\s*(à|a) compl[éeè]ter/i.test(String(t ?? ""));
const SUJETS = ["question", "annonce", "arnaque", "compte", "partenariat", "donnees", "presse", "autre"];

// Blog (mêmes règles que supabase/migrations/…_blog.sql)
const CATEGORIES_BLOG = ["acheteur", "locataire", "marche", "juridique", "vendeur", "quartiers"];
const adresseDe = (t: string) =>
  t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[œŒ]/g, "oe").replace(/[æÆ]/g, "ae").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80).replace(/-+$/, "");

// ── Doublons (mêmes règles que supabase/migrations/…_doublons.sql) ──
const bitsDifferents = (a: string, b: string) => {
  let n = 0;
  for (let i = 0; i < 16; i += 8) {
    let x = (parseInt(a.slice(i, i + 8), 16) ^ parseInt(b.slice(i, i + 8), 16)) >>> 0;
    for (; x; x >>>= 1) n += x & 1;
  }
  return n;
};
const empreinte = (e: unknown): e is string => typeof e === "string" && /^[0-9a-f]{16}$/.test(e);
export const empreintesProches = (a: unknown, b: unknown) => {
  if (!empreinte(a) || !empreinte(b)) return false;
  const uns = bitsDifferents(a, "0000000000000000");
  return uns >= 8 && uns <= 56 && bitsDifferents(a, b) <= 6;
};
const nombre = (v: unknown) => (v == null ? null : Number(v));
const biensSemblables = (a: Ligne, b: Ligne) =>
  a.type_bien === b.type_bien && a.transaction === b.transaction && nombre(a.commune_id) === nombre(b.commune_id)
  && (a.quartier_id == null || b.quartier_id == null || nombre(a.quartier_id) === nombre(b.quartier_id))
  && (a.loyer_par ?? null) === (b.loyer_par ?? null)
  && Math.abs(Number(a.prix) - Number(b.prix)) * 10 <= Math.max(Number(a.prix), Number(b.prix))
  && nombre(a.pieces) === nombre(b.pieces)
  && (a.surface == null || b.surface == null || Math.abs(Number(a.surface) - Number(b.surface)) * 100 <= 15 * Math.max(Number(a.surface), Number(b.surface)))
  && (a.etage == null || b.etage == null || nombre(a.etage) === nombre(b.etage));

const base64url = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

// Un compte par contact (mêmes règles que supabase/migrations/…_identite_comptes.sql)
const numeroCompare = (t: unknown) => String(t ?? "").replace(/\D/g, "") || null;
const emailCompare = (e: string) => {
  const [local, domaine] = e.toLowerCase().trim().split("@");
  const sansPlus = local.split("+")[0];
  return ["gmail.com", "googlemail.com"].includes(domaine) ? `${sansPlus.replace(/\./g, "")}@gmail.com` : `${sansPlus}@${domaine}`;
};
const JETABLES = ["yopmail.com", "yopmail.fr", "mailinator.com", "guerrillamail.com", "10minutemail.com", "temp-mail.org", "trashmail.com", "jetable.org"];
const identiteValide = (p: Ligne) => !!p.identite_verifiee_le && (!p.identite_expire_le || String(p.identite_expire_le) >= new Date().toISOString().slice(0, 10));

export async function fauxSupabase(page: Page): Promise<FauxSupabase> {
  let numero = 0;
  const f: FauxSupabase = {
    comptes: [],
    confirmationEmail: false,
    profils: new Map(),
    demandes: [],
    annonces: [],
    photos: [],
    fichiers: new Map(),
    lieux: lieux(),
    favoris: [],
    conversations: [],
    messages: [],
    visites: [],
    alertes: [],
    rappels: [],
    statistiques: null,
    audience: null,
    signalements: [],
    moderations: [],
    agences: [],
    verifications: [],
    documents: new Map(),
    effacees: [],
    articles: [],
    pages: PAGES_DU_SITE.map(([slug, titre]) => ({
      slug, titre, resume: "", contenu: "", notes: null, statut: "brouillon", publie_le: null, modifie_le: new Date().toISOString(), modifie_par: null,
    })),
    page(slug, champs = {}) {
      const p = f.pages.find((x) => x.slug === slug)!;
      return Object.assign(p, champs);
    },
    contacts: [],
    jetonsAntiRobot: [],
    paiements: [],
    remonteesAvance: [],
    joursPremium: [],
    programmees: [],
    abonnements: [],
    visitesAgent: [],
    sourcesVues: null,
    suiviContacts: null,
    article(champs = {}) {
      const maintenant = new Date().toISOString();
      const a: Ligne = {
        id: crypto.randomUUID(), slug: `article-${f.articles.length + 1}`, titre: "Un article du blog", resume: "Son résumé.", categorie: "acheteur",
        contenu: "Son texte.", couverture: null, auteur_nom: "L'équipe 360Immo.ci", auteur_fonction: null, a_la_une: false, notes: null,
        statut: "brouillon", publie_le: null, cree_le: maintenant, modifie_le: maintenant, modifie_par: null, ...champs,
      };
      f.articles.push(a);
      return a;
    },
    signalement(annonce, champs = {}) {
      const g: Ligne = { id: crypto.randomUUID(), annonce_id: annonce, auteur_id: null, motif: "arnaque", message: null, statut: "a_traiter",
        cree_le: new Date().toISOString(), ...champs };
      f.signalements.push(g);
      return g;
    },
    rappel(annonce, champs = {}) {
      const r: Ligne = {
        id: crypto.randomUUID(), annonce_id: annonce, demandeur_id: null, nom: "Visiteur", telephone: "+225 01 02 03 04 05",
        moment: "vite", message: null, statut: "a_rappeler", cree_le: new Date().toISOString(), traite_le: null, ...champs,
      };
      f.rappels.push(r);
      return r;
    },
    alerte(profil, champs = {}) {
      const a: Ligne = {
        id: crypto.randomUUID(), profil_id: profil, nom: "Appartements à louer à Cocody", adresse: "/annonces?tx=location&type=appartement&q=Cocody",
        criteres: { tx: "location", types: ["appartement"], ville: "Abidjan", commune: "Cocody" }, frequence: "quotidienne", active: true,
        jeton: crypto.randomUUID(), cree_le: new Date().toISOString(), verifiee_le: new Date().toISOString(), dernier_envoi: null, ...champs,
      };
      f.alertes.push(a);
      return a;
    },
    visite(annonce, champs = {}) {
      const apresDemain = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
      const v: Ligne = {
        id: crypto.randomUUID(), annonce_id: annonce, demandeur_id: null, nom: "Visiteur", telephone: "+225 01 02 03 04 05",
        email: null, message: null, creneau: `${apresDemain}T09:00:00.000Z`, creneau_propose: null, statut: "demandee",
        reponse: null, annulee_par: null, cree_le: new Date().toISOString(), modifie_le: new Date().toISOString(), ...champs,
      };
      f.visites.push(v);
      return v;
    },
    conversation(annonce, client, annonceur) {
      const c: Ligne = { id: crypto.randomUUID(), annonce_id: annonce, client_id: client, annonceur_id: annonceur, cree_le: new Date().toISOString(), dernier_message_le: null };
      f.conversations.push(c);
      return c;
    },
    message(conversation, auteur, contenu, champs = {}) {
      const m: Ligne = { id: crypto.randomUUID(), conversation_id: conversation, auteur_id: auteur, contenu, lu_le: null, cree_le: new Date().toISOString(), ...champs };
      f.messages.push(m);
      const c = f.conversations.find((x) => x.id === conversation);
      if (c) c.dernier_message_le = m.cree_le;
      return m;
    },
    annonce(auteur, champs = {}) {
      const maintenant = new Date().toISOString();
      const ligne: Ligne = {
        id: crypto.randomUUID(), reference: `IMM-2026-${String(++numero).padStart(5, "0")}`, auteur_id: auteur,
        statut: "brouillon", motif_refus: null, transaction: "location", type_bien: "appartement", titre: "Appartement à louer",
        description: "", prix: 100000, loyer_par: "mois", caution_mois: 2, ville_id: 2, commune_id: 2, quartier_id: null,
        quartier_texte: null, adresse: null, surface: null, pieces: null, studio: false, chambres: null, sanitaires: null,
        meuble: false, dans_immeuble: true, etage: null, commodites: [], disponibles: 1, type_vendeur: "particulier", contact_nom: null,
        contact_telephone: null, contact_telephone2: null, contact_whatsapp: true, contact_telephone2_whatsapp: false,
        contact_email: null, vues: 0, publiee_le: null, expire_le: null, cree_le: maintenant, modifie_le: maintenant,
        premium: false, premium_jusquau: null, remontee_le: null, bien_visite_le: null,
        ...champs,
      };
      f.annonces.push(ligne);
      return ligne;
    },
    inscrit(email, motDePasse, metadonnees = {}) {
      const id = `00000000-0000-4000-8000-${String(f.comptes.length + 1).padStart(12, "0")}`;
      f.comptes.push({ id, email, motDePasse, metadonnees });
      const m = metadonnees as Record<string, string | boolean | undefined>;
      const agence = typeof m.agence === "string" && m.agence.trim() ? m.agence.trim() : null;
      f.profils.set(id, {
        id, prenom: m.prenom ?? "", nom: m.nom ?? "", telephone: m.telephone ?? null, telephone2: m.telephone2 ?? null,
        telephone_whatsapp: m.whatsapp ?? true, telephone2_whatsapp: m.whatsapp2 ?? false,
        telephone2_type: m.telephone2_type ?? "mobile", role: "particulier", agence_id: null,
        demande_agence: agence, demande_agence_le: agence ? new Date().toISOString() : null,
        code_vitrine: `c${id.slice(-5)}`, cree_le: new Date().toISOString(), modifie_le: new Date().toISOString(),
        emails_messages: true, emails_visites: true, emails_annonces: true, suspendu_le: null, suspension_motif: null,
        avis_vus_le: new Date().toISOString(),
      });
      return id;
    },
    codeValide(compte) {
      const c = f.comptes.find((x) => x.id === compte)!;
      c.facteurs = [{ id: `facteur-${c.id.slice(-4)}`, verifie: true, cree_le: new Date().toISOString() }];
      c.codeSaisi = true;
    },
    lienConfirmation(email) {
      const c = f.comptes.find((x) => x.email === email)!;
      c.emailAConfirmer = false;
      const { access_token, refresh_token, expires_in, expires_at, token_type } = session(c);
      return `#${new URLSearchParams({ access_token, refresh_token, expires_in: String(expires_in), expires_at: String(expires_at), token_type, type: "signup" })}`;
    },
    lienRecuperation(email) {
      const c = f.comptes.find((x) => x.email === email)!;
      const { access_token, refresh_token, expires_in, expires_at, token_type } = session(c, "aal1", true);
      return `#${new URLSearchParams({ access_token, refresh_token, expires_in: String(expires_in), expires_at: String(expires_at), token_type, type: "recovery" })}`;
    },
  };

  const utilisateur = (c: Compte) => ({
    id: c.id, aud: "authenticated", role: "authenticated", email: c.email, phone: "",
    email_confirmed_at: "2026-01-01T00:00:00Z", confirmed_at: "2026-01-01T00:00:00Z",
    last_sign_in_at: new Date().toISOString(), app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: c.metadonnees, identities: [], created_at: "2026-01-01T00:00:00Z",
    updated_at: new Date().toISOString(), is_anonymous: false,
    factors: (c.facteurs ?? []).map((x) => ({
      id: x.id, friendly_name: "360Immo.ci", factor_type: "totp", status: x.verifie ? "verified" : "unverified",
      created_at: x.cree_le, updated_at: x.cree_le,
    })),
  });
  // niveau « aal2 » : connexion confirmée par le code de l'application (double authentification)
  // lien : session ouverte par le lien « mot de passe oublié » (méthode « recovery » au lieu de « password »)
  const session = (c: Compte, niveau: "aal1" | "aal2" = c.codeSaisi ? "aal2" : "aal1", lien = false) => {
    const maintenant = Math.floor(Date.now() / 1000);
    const methodes = [{ method: lien ? "recovery" : "password", timestamp: maintenant }, ...(niveau === "aal2" ? [{ method: "totp", timestamp: maintenant }] : [])];
    const jeton = [
      base64url({ alg: "HS256", typ: "JWT" }),
      base64url({ sub: c.id, email: c.email, role: "authenticated", aud: "authenticated", iat: maintenant, exp: maintenant + 3600, aal: niveau, amr: methodes }),
      // (une vraie signature n'est pas vérifiée ici, mais doit être écrite en base64url : le site lit le niveau du jeton)
      Buffer.from("signature").toString("base64url"),
    ].join(".");
    return {
      access_token: jeton, token_type: "bearer", expires_in: 3600, expires_at: maintenant + 3600,
      refresh_token: `rafraichir-${c.id}-${niveau}${lien ? "-lien" : ""}`, user: utilisateur(c),
    };
  };
  const contenuJeton = (entete: string | undefined): { sub?: string; aal?: string; amr?: { method: string }[] } => {
    const jeton = entete?.replace(/^Bearer /, "") ?? "";
    try {
      return JSON.parse(Buffer.from(jeton.split(".")[1], "base64url").toString());
    } catch {
      return {};
    }
  };
  const compteDuJeton = (entete: string | undefined) => {
    const sub = contenuJeton(entete).sub;
    return sub ? f.comptes.find((c) => c.id === sub) : undefined;
  };
  const erreur = (statut: number, code: string, msg: string) => ({
    status: statut, contentType: "application/json", body: JSON.stringify({ code: statut, error_code: code, msg }),
  });

  // Annonce avec ses photos et les noms de son lieu (comme select=*, photos_annonce(…), villes(nom)…)
  const enrichir = (a: Ligne) => ({
    ...a,
    photos_annonce: f.photos.filter((p) => p.annonce_id === a.id)
      .map(({ id, chemin, ordre, empreinte, par_agent }) => ({ id, chemin, ordre, empreinte: empreinte ?? null, par_agent: !!par_agent })),
    villes: f.lieux.villes.find((v) => v.id === a.ville_id) ?? null,
    communes: f.lieux.communes.find((c) => c.id === a.commune_id) ?? null,
    quartiers: f.lieux.quartiers.find((q) => q.id === a.quartier_id) ?? null,
  });

  // Ses annonces (et celles supprimées depuis moins de 30 jours) qui ressemblent au bien, 5 au plus
  const semblables = (auteur: unknown, bien: Ligne, empreintes: string[], sauf: unknown) => {
    const mois = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const photosDe = (id: unknown) => f.photos.filter((p) => p.annonce_id === id).sort((x, y) => Number(x.ordre) - Number(y.ordre));
    const nomLieu = (id: unknown, liste: Ligne[]) => liste.find((x) => x.id === nombre(id))?.nom ?? null;
    const siennes = [
      ...f.annonces.filter((a) => a.auteur_id === auteur && a.id !== sauf
        && (["en_attente", "publiee"].includes(String(a.statut)) || (["refusee", "archivee"].includes(String(a.statut)) && String(a.modifie_le) > mois)))
        .map((a) => ({ a, b: a, e: photosDe(a.id).map((p) => p.empreinte), photo: photosDe(a.id)[0]?.chemin ?? null, effacee: null as Ligne | null })),
      ...f.effacees.filter((t) => t.auteur_id === auteur && t.id !== sauf && String(t.efface_le) > mois)
        .map((t) => ({ a: t, b: t.bien as Ligne, e: t.empreintes as unknown[], photo: null, effacee: t })),
    ];
    return siennes.map(({ a, b, e, photo, effacee }) => ({
      id: effacee ? null : a.id, reference: a.reference, titre: a.titre, statut: effacee ? "effacee" : a.statut,
      expiree: !effacee && a.statut === "publiee" && !!a.expire_le && String(a.expire_le) <= new Date().toISOString(),
      prix: nombre(b.prix), loyer_par: b.loyer_par ?? null, type_bien: b.type_bien, transaction: b.transaction,
      commune: nomLieu(b.commune_id, f.lieux.communes), quartier: nomLieu(b.quartier_id, f.lieux.quartiers) ?? b.quartier_texte ?? null,
      pieces: nombre(b.pieces), surface: nombre(b.surface), etage: nombre(b.etage), photo,
      cree_le: effacee ? null : a.cree_le, publiee_le: effacee ? null : a.publiee_le ?? null, efface_le: effacee ? effacee.efface_le : null,
      caracteristiques: biensSemblables(b, bien), photos: empreintes.filter((x) => e.some((y) => empreintesProches(x, y))).length,
    })).filter((x) => x.caracteristiques || x.photos > 0)
      .sort((x, y) => y.photos - x.photos || (String(x.cree_le ?? x.efface_le) < String(y.cree_le ?? y.efface_le) ? 1 : -1))
      .slice(0, 5);
  };

  // Contrôle anti-robot (lib/anti-robot.ts), comme Supabase et le serveur du site une fois réglé : jeton présent, venu du
  // contrôle (tests/outils.ts), jamais utilisé deux fois. Site construit sans clé (le script n'est jamais demandé) : rien.
  let controleCharge = false;
  page.on("request", (r) => {
    if (r.url().startsWith(SCRIPT_ANTI_ROBOT)) controleCharge = true;
  });
  const jetonRefuse = (jeton: unknown) => {
    if (jeton === undefined && !controleCharge) return false;
    if (typeof jeton !== "string" || !jeton.startsWith("jeton-anti-robot-") || f.jetonsAntiRobot.includes(jeton)) return true;
    f.jetonsAntiRobot.push(jeton);
    return false;
  };
  const jetonDe = (corps: Record<string, unknown> | null) => (corps?.gotrue_meta_security as { captcha_token?: string } | undefined)?.captcha_token;
  const refusAntiRobot = () => erreur(400, "captcha_failed", "captcha protection: request disallowed (invalid-input-response)");

  // ── Offres payantes (mêmes règles que supabase/migrations/…_offres.sql), paiement simulé ──
  const TARIFS_FAUX: Record<string, { nom: string; prix: number; remontees?: number; annonces_max?: number }> = {
    remontee: { nom: "Remonter mon annonce", prix: 1000 }, remontees_3: { nom: "Pack de 3 remontées", prix: 2000 },
    premium_30: { nom: "Premium 30 jours", prix: 5000 }, remontee_sup: { nom: "Remontée supplémentaire (abonnés)", prix: 500 },
    agence_20: { nom: "Abonnement agence (20 annonces)", prix: 15000, remontees: 20, annonces_max: 20 },
    agence_60: { nom: "Abonnement agence (60 annonces)", prix: 35000, remontees: 60, annonces_max: 60 },
    agence_200: { nom: "Abonnement agence (200 annonces)", prix: 75000, remontees: 200, annonces_max: 200 },
    bien_visite: { nom: "Bien visité", prix: 10000 },
    bien_visite_plus: { nom: "Bien visité (terrain, villa, immeuble ou hors d'Abidjan)", prix: 25000 },
  };
  // Abonnement agence (…_abonnements_bien_visite.sql) : l'agence du compte, son mois en cours, ses annonces en ligne
  const agenceDe = (profil: string) => (f.profils.get(profil)?.agence_id as string | null | undefined) ?? null;
  const abonnementDe = (profil: string) => {
    const ag = agenceDe(profil);
    const t = new Date().toISOString();
    return ag ? f.abonnements.find((x) => x.agence_id === ag && x.debut <= t && x.fin > t) ?? null : null;
  };
  const enLigneAgence = (ag: string) => f.annonces.filter((a) => agenceDe(String(a.auteur_id)) === ag && enLigneFaux(a)).length;
  const offreVisiteFaux = (a: Ligne) =>
    ["terrain", "villa", "immeuble"].includes(String(a.type_bien)) || f.lieux.villes.find((v) => v.id === a.ville_id)?.nom !== "Abidjan"
      ? "bien_visite_plus" : "bien_visite";
  const visiteEnCoursFaux = (a: Ligne) => f.visitesAgent.some((v) => v.annonce_id === a.id && ["a_planifier", "planifiee"].includes(String(v.statut)));
  const JOUR = 86_400_000;
  const enLigneFaux = (a: Ligne | undefined) => !!a && a.statut === "publiee" && (!a.expire_le || new Date(String(a.expire_le)).getTime() > Date.now());
  const attendre24h = (a: Ligne) => !!a.remontee_le && new Date(String(a.remontee_le)).getTime() > Date.now() - JOUR;
  const avance = (profil: string) => f.remonteesAvance.filter((c) => c.profil_id === profil && c.restantes > 0 && c.expire_le > new Date().toISOString());
  const prendreAvance = (profil: string) => {
    const c = avance(profil).sort((x, y) => x.expire_le.localeCompare(y.expire_le))[0];
    if (!c) return false;
    c.restantes -= 1;
    return true;
  };
  const premiumEnCours = (a: Ligne) => !!a.premium && (!a.premium_jusquau || new Date(String(a.premium_jusquau)).getTime() > Date.now());
  const ajouterPremiumFaux = (a: Ligne, jours: number) => {
    const depart = premiumEnCours(a) && a.premium_jusquau ? new Date(String(a.premium_jusquau)).getTime() : Date.now();
    Object.assign(a, { premium: true, premium_jusquau: new Date(depart + jours * JOUR).toISOString() });
  };
  const appliquerFaux = (p: Ligne) => {
    const a = f.annonces.find((x) => x.id === p.annonce_id);
    const profil = String(p.profil_id);
    const dans30 = new Date(Date.now() + 30 * JOUR).toISOString();
    if (String(p.offre).startsWith("agence_")) {
      const o = TARIFS_FAUX[String(p.offre)];
      const ag = agenceDe(profil)!;
      const derniere = f.abonnements.filter((x) => x.agence_id === ag).map((x) => x.fin).sort().at(-1);
      const debut = derniere && derniere > new Date().toISOString() ? new Date(derniere) : new Date();
      const fin = new Date(debut);
      fin.setMonth(fin.getMonth() + 1);
      f.abonnements.push({ agence_id: ag, offre: String(p.offre), debut: debut.toISOString(), fin: fin.toISOString(),
        annonces_max: o.annonces_max!, incluses: o.remontees!, utilisees: 0 });
      const jour = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
      return debut.getTime() > Date.now() + 60_000
        ? `Mois suivant payé : du ${jour(debut)} au ${jour(fin)}, ${o.remontees} remontées incluses.`
        : `Abonnement actif jusqu'au ${jour(fin)} : ${o.remontees} remontées incluses ce mois-ci.`;
    }
    if (String(p.offre).startsWith("bien_visite")) {
      f.visitesAgent.push({ id: crypto.randomUUID(), annonce_id: a?.id ?? null, annonce: p.annonce, profil_id: profil, paiement_id: p.id,
        offre: p.offre, montant: p.montant, statut: "a_planifier", rendez_vous: null, agent: null, papiers: [], compte_rendu: null,
        visitee_le: null, badge_retire_le: null, badge_retire_raison: null, cree_le: new Date().toISOString(), modifie_le: new Date().toISOString() });
      return "Demande de visite reçue : l'équipe 360Immo.ci vous appelle pour fixer le rendez-vous avec l'agent.";
    }
    if (p.offre === "remontee" || p.offre === "remontee_sup") {
      if (enLigneFaux(a) && !attendre24h(a!)) {
        a!.remontee_le = new Date().toISOString();
        return "Annonce remontée en tête de la liste.";
      }
      f.remonteesAvance.push({ profil_id: profil, restantes: 1, expire_le: dans30 });
      return "La remontée n'a pas pu s'appliquer : elle vous est créditée, à utiliser dans les 30 jours.";
    }
    if (p.offre === "remontees_3") {
      f.remonteesAvance.push({ profil_id: profil, restantes: 3, expire_le: dans30 });
      if (a && enLigneFaux(a) && !attendre24h(a) && prendreAvance(profil)) {
        a.remontee_le = new Date().toISOString();
        if (p.automatique) {
          f.programmees = f.programmees.filter((x) => x.annonce !== a.id);
          f.programmees.push({ annonce: String(a.id), profil_id: profil, prochaine: new Date(Date.now() + 3 * JOUR).toISOString(), tous_les: 3 });
          return "Annonce remontée ; les 2 remontées suivantes se feront automatiquement tous les 3 jours.";
        }
        return "Annonce remontée ; il vous reste 2 remontées, à utiliser dans les 30 jours.";
      }
      return "3 remontées créditées, à utiliser dans les 30 jours sur l'annonce de votre choix.";
    }
    if (a && enLigneFaux(a)) {
      ajouterPremiumFaux(a, 30);
      const fin = new Date(String(a.premium_jusquau));
      return `Annonce Premium jusqu'au ${String(fin.getUTCDate()).padStart(2, "0")}/${String(fin.getUTCMonth() + 1).padStart(2, "0")}/${fin.getUTCFullYear()}.`;
    }
    f.joursPremium.push({ profil_id: profil, jours: 30 });
    return "L'annonce n'est plus en ligne : vos 30 jours Premium sont gardés, à utiliser sur une autre de vos annonces.";
  };
  // Le serveur du site : présenter le paiement (page simulée), puis la réponse de l'« agrégateur » ; « verifier » :
  // relit le paiement chez l'agrégateur, qui répond « p.agregateur » (rien : toujours en attente)
  await page.route(/\/api\/paiements\/(payer|simulation|verifier)$/, async (route) => {
    const req = route.request();
    const corps = JSON.parse(req.postData() ?? "{}") as { paiement?: string; issue?: string; moyen?: string };
    f.demandes.push({ chemin: new URL(req.url()).pathname, methode: req.method(), corps, adresse: req.url() });
    const json = (donnees: unknown, statut = 200) =>
      route.fulfill({ status: statut, contentType: "application/json", body: JSON.stringify(donnees) });
    const p = f.paiements.find((x) => x.id === corps.paiement);
    if (!p) return json({ message: "Paiement inconnu." }, 404);
    if (req.url().endsWith("/payer")) {
      return json({ url: p.statut === "en_attente" ? `/paiement/simulation?paiement=${p.id}` : `/mon-espace?section=paiements&paiement=${p.id}` });
    }
    if (req.url().endsWith("/verifier")) {
      if (p.statut === "en_attente" && p.agregateur === "payee") {
        Object.assign(p, { statut: "payee", payee_le: new Date().toISOString(), moyen: "Wave" });
        p.resultat = appliquerFaux(p);
      }
      return json({ statut: p.statut });
    }
    if (corps.issue === "payee") {
      if (p.statut !== "payee") {
        Object.assign(p, { statut: "payee", payee_le: new Date().toISOString(), moyen: corps.moyen ?? null, erreur: null });
        p.resultat = appliquerFaux(p);
      }
      return json({ statut: "payee", resultat: p.resultat });
    }
    if (p.statut === "en_attente") Object.assign(p, { statut: "echouee", erreur: "Paiement refusé (simulation)" });
    return json({ statut: p.statut });
  });

  // ── Formulaire Contact, par le serveur du site (mêmes règles que app/api/contact et supabase/migrations) ──
  await page.route(/\/api\/contact$/, async (route) => {
    const req = route.request();
    const corps = JSON.parse(req.postData() ?? "{}") as { demande?: Ligne; jeton?: unknown };
    f.demandes.push({ chemin: "/api/contact", methode: req.method(), corps, adresse: req.url() });
    const json = (donnees: unknown, statut = 200) =>
      route.fulfill({ status: statut, contentType: "application/json", body: JSON.stringify(donnees) });
    if (jetonRefuse(corps.jeton)) return json({ code: "captcha_failed", message: "La vérification anti-robot a échoué." }, 403);
    const moi = compteDuJeton(req.headers()["authorization"]);
    const d = corps.demande ?? {};
    const refus = (message: string) => json({ code: "P0001", message }, 400);
    const nom = String(d.nom ?? "").trim(), email = String(d.email ?? "").trim().toLowerCase() || null;
    const telephone = String(d.telephone ?? "").trim() || null, message = String(d.message ?? "").trim(), sujet = String(d.sujet ?? "question");
    if (nom.length < 2) return refus("Indiquez votre nom.");
    if (!email && !telephone) return refus("Indiquez une adresse e-mail ou un numéro de téléphone pour que nous puissions vous répondre.");
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return refus("L'adresse e-mail n'est pas valide.");
    if (!SUJETS.includes(sujet)) return refus("Choisissez le sujet de votre message.");
    if (message.length < 10) return refus("Écrivez votre message (10 caractères au moins).");
    const hier = new Date(Date.now() - 86_400_000).toISOString();
    if (f.contacts.filter((c) => String(c.cree_le) > hier && ((email && c.email === email) || (telephone && c.telephone === telephone))).length >= 5) {
      return refus("Vous nous avez déjà écrit plusieurs fois aujourd'hui : notre équipe vous répond au plus vite.");
    }
    const c: Ligne = {
      id: crypto.randomUUID(), profil_id: moi?.id ?? null, nom, email, telephone, sujet, reference: String(d.reference ?? "").trim().toUpperCase() || null,
      message, statut: "nouvelle", cree_le: new Date().toISOString(), traitee_le: null, traitee_par: null,
    };
    f.contacts.push(c);
    return json({ id: c.id });
  });

  await page.route(/\/(auth|rest|storage)\/v1\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    let corps: Record<string, unknown> | null = null;
    try {
      corps = req.postData() ? (JSON.parse(req.postData()!) as Record<string, unknown>) : null;
    } catch {
      corps = null; // envoi de fichier (photo)
    }
    f.demandes.push({ chemin: url.pathname, methode: req.method(), corps, adresse: req.url() });
    const json = (donnees: unknown, statut = 200) =>
      route.fulfill({ status: statut, contentType: "application/json", body: JSON.stringify(donnees) });
    const moi = compteDuJeton(req.headers()["authorization"]);
    // droits de l'équipe : compte « admin » dont la connexion a été confirmée par le code (comme compte_admin())
    const equipeConfirmee = !!moi && f.profils.get(moi.id)?.role === "admin" && contenuJeton(req.headers()["authorization"]).aal === "aal2";

    // ── Double authentification : activer un code, le demander, le vérifier, l'effacer ──
    const codeMfa = url.pathname.match(/^\/auth\/v1\/factors(?:\/([^/]+))?(?:\/(challenge|verify))?$/);
    if (codeMfa) {
      if (!moi) return route.fulfill(erreur(401, "no_authorization", "Unauthorized"));
      const [, idFacteur, action] = codeMfa;
      const facteur = moi.facteurs?.find((x) => x.id === idFacteur);
      if (req.method() === "POST" && !idFacteur) {
        const nouveau = { id: `facteur-${crypto.randomUUID().slice(0, 8)}`, verifie: false, cree_le: new Date().toISOString() };
        moi.facteurs = [...(moi.facteurs ?? []), nouveau];
        return json({
          id: nouveau.id, type: "totp", friendly_name: "360Immo.ci",
          totp: {
            qr_code: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#fff"/><rect x="1" y="1" width="3" height="3"/><rect x="6" y="1" width="3" height="3"/><rect x="1" y="6" width="3" height="3"/></svg>',
            secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/360Immo.ci:test?secret=JBSWY3DPEHPK3PXP&issuer=360Immo.ci",
          },
        });
      }
      if (!facteur) return route.fulfill(erreur(404, "mfa_factor_not_found", "Factor not found"));
      if (req.method() === "POST" && action === "challenge") {
        return json({ id: `defi-${crypto.randomUUID().slice(0, 8)}`, type: "totp", expires_at: Math.floor(Date.now() / 1000) + 300 });
      }
      if (req.method() === "POST" && action === "verify") {
        if (corps?.code !== CODE_APPLICATION) return route.fulfill(erreur(422, "mfa_verification_failed", "Invalid TOTP code entered"));
        facteur.verifie = true;
        // (comme Supabase : la session garde sa façon d'avoir été ouverte, le code s'y ajoute)
        const parLien = !!contenuJeton(req.headers()["authorization"]).amr?.some((x) => x.method === "recovery");
        return json(session(moi, "aal2", parLien));
      }
      if (req.method() === "DELETE" && !action) {
        moi.facteurs = moi.facteurs?.filter((x) => x !== facteur);
        return json({ id: facteur.id });
      }
    }

    switch (`${req.method()} ${url.pathname}`) {
      case "POST /auth/v1/signup": {
        if (jetonRefuse(jetonDe(corps))) return route.fulfill(refusAntiRobot());
        const email = String(corps!.email).toLowerCase();
        if (f.comptes.some((c) => c.email === email)) return route.fulfill(erreur(422, "user_already_exists", "User already registered"));
        // Comme creer_profil : e-mail (autrement écrit) ou numéro déjà utilisé, adresse jetable → refus de la base
        const tel = numeroCompare((corps!.data as Record<string, unknown> | undefined)?.telephone);
        if (f.comptes.some((c) => emailCompare(c.email) === emailCompare(email)) || JETABLES.includes(email.split("@")[1])
          || (tel && [...f.profils.values()].some((p) => numeroCompare(p.telephone) === tel))) {
          return route.fulfill(erreur(500, "unexpected_failure", "Database error saving new user"));
        }
        const id = f.inscrit(email, String(corps!.password), (corps!.data as Record<string, unknown>) ?? {});
        const nouveau = f.comptes.find((c) => c.id === id)!;
        // « Confirm email » activé : Supabase renvoie le compte sans connexion et envoie le lien par e-mail
        if (f.confirmationEmail) {
          nouveau.emailAConfirmer = true;
          return json({ ...utilisateur(nouveau), email_confirmed_at: null, confirmed_at: null, confirmation_sent_at: new Date().toISOString() });
        }
        return json(session(nouveau));
      }
      case "POST /auth/v1/token": {
        if (url.searchParams.get("grant_type") === "refresh_token") {
          const [, id, niveau, lien] = String(corps!.refresh_token).match(/^rafraichir-(.+)-(aal[12])(-lien)?$/) ?? [];
          const c = f.comptes.find((x) => x.id === id);
          return c ? json(session(c, niveau as "aal1" | "aal2", !!lien)) : route.fulfill(erreur(400, "refresh_token_not_found", "Invalid Refresh Token"));
        }
        if (jetonRefuse(jetonDe(corps))) return route.fulfill(refusAntiRobot());
        const c = f.comptes.find((x) => x.email === String(corps!.email).toLowerCase() && x.motDePasse === corps!.password);
        if (c?.emailAConfirmer) return route.fulfill(erreur(400, "email_not_confirmed", "Email not confirmed"));
        return c ? json(session(c)) : route.fulfill(erreur(400, "invalid_credentials", "Invalid login credentials"));
      }
      case "GET /auth/v1/user":
        return moi ? json(utilisateur(moi)) : route.fulfill(erreur(401, "no_authorization", "Unauthorized"));
      case "PUT /auth/v1/user":
        if (!moi) return route.fulfill(erreur(401, "no_authorization", "Unauthorized"));
        // comme Supabase : avec la double authentification, pas de nouveau mot de passe sans le code (connexion « aal2 »)
        if (corps?.password && moi.facteurs?.some((x) => x.verifie) && contenuJeton(req.headers()["authorization"]).aal !== "aal2") {
          return route.fulfill(erreur(401, "insufficient_aal", "AAL2 session is required to update email or password when MFA is enabled."));
        }
        if (corps?.password) moi.motDePasse = String(corps.password);
        return json(utilisateur(moi));
      case "POST /auth/v1/logout":
        return route.fulfill({ status: 204 });
      case "POST /auth/v1/recover":
      case "POST /auth/v1/resend":
        return jetonRefuse(jetonDe(corps)) ? route.fulfill(refusAntiRobot()) : json({});
      case "GET /rest/v1/profils":
      case "PATCH /rest/v1/profils": {
        const id = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
        const p = moi && moi.id === id ? f.profils.get(id) : undefined; // chacun ne voit que son profil
        if (p && req.method() === "PATCH") {
          Object.assign(p, corps);
          if (corps && "demande_agence" in corps) p.demande_agence_le = corps.demande_agence ? new Date().toISOString() : null;
        }
        const seul = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
        if (seul && !p) return json({ code: "PGRST116", message: "Cannot coerce the result to a single JSON object" }, 406);
        return json(seul ? p : p ? [p] : []);
      }
    }

    // ── Stockage des photos ──
    const fichier = url.pathname.match(/^\/storage\/v1\/object\/(public\/)?photos-annonces\/?(.*)$/);
    if (fichier) {
      const [, public_, chemin] = fichier;
      if (req.method() === "GET" && public_) {
        const envoye = f.fichiers.get(chemin);
        // photo d'une annonce d'exemple : celle de la fausse base (tests/base/serveur.mjs)
        if (!envoye && !f.annonces.some((a) => a.id === chemin.split("/")[0])) return route.fallback();
        return route.fulfill({ status: 200, contentType: envoye?.type ?? "image/png", body: envoye?.contenu ?? PIXEL });
      }
      if (req.method() === "POST" && chemin) {
        if (!moi || !f.annonces.some((a) => a.id === chemin.split("/")[0] && (a.auteur_id === moi.id || equipeConfirmee))) {
          return json({ statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" }, 403);
        }
        f.fichiers.set(chemin, fichierEnvoye(req.postDataBuffer() ?? Buffer.alloc(0), req.headers()["content-type"] ?? ""));
        return json({ Key: `photos-annonces/${chemin}`, Id: crypto.randomUUID() });
      }
      if (req.method() === "DELETE") {
        const chemins = (corps?.prefixes as string[]) ?? [];
        chemins.forEach((c) => f.fichiers.delete(c));
        return json(chemins.map((name) => ({ name })));
      }
    }

    // ── Photos de couverture du blog : dossier public « blog », ajoutées et supprimées par l'équipe seulement ──
    const couverture = url.pathname.match(/^\/storage\/v1\/object\/(public\/)?blog\/?(.*)$/);
    if (couverture) {
      const [, public_, chemin] = couverture;
      const equipe = equipeConfirmee;
      if (req.method() === "GET" && public_) {
        const envoye = f.fichiers.get(`blog/${chemin}`);
        if (!envoye) return json({ statusCode: "404", error: "not_found", message: "Object not found" }, 404);
        return route.fulfill({ status: 200, contentType: envoye.type, body: envoye.contenu });
      }
      if (req.method() === "POST" && chemin && !public_) {
        if (!equipe) return json({ statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" }, 403);
        f.fichiers.set(`blog/${chemin}`, fichierEnvoye(req.postDataBuffer() ?? Buffer.alloc(0), req.headers()["content-type"] ?? ""));
        return json({ Key: `blog/${chemin}`, Id: crypto.randomUUID() });
      }
      if (req.method() === "DELETE" && !chemin) {
        const chemins = equipe ? ((corps?.prefixes as string[]) ?? []) : [];
        chemins.forEach((c) => f.fichiers.delete(`blog/${c}`));
        return json(chemins.map((name) => ({ name })));
      }
    }

    // ── Dossiers des vérifications : « documents » (privé : son dossier, et l'équipe) et « logos » (public) ──
    const estAdmin = equipeConfirmee;
    const signe = url.pathname.match(/^\/storage\/v1\/object\/sign\/documents\/?(.*)$/);
    if (signe) {
      const [, chemin] = signe;
      if (req.method() === "POST" && !chemin) {
        const chemins = (corps?.paths as string[]) ?? [];
        return json(chemins.map((c) => {
          const permis = !!moi && (estAdmin || c.startsWith(`${moi.id}/`)) && f.documents.has(`documents/${c}`);
          return { path: c, error: permis ? null : "Object not found", signedURL: permis ? `/object/sign/documents/${c}?token=jeton-${c.length}` : null };
        }));
      }
      if (req.method() === "GET") {
        const envoye = f.documents.get(`documents/${decodeURIComponent(chemin)}`);
        if (!envoye || !url.searchParams.get("token")) return json({ statusCode: "400", error: "InvalidJWT", message: "invalid signature" }, 400);
        return route.fulfill({ status: 200, contentType: envoye.type, body: envoye.contenu });
      }
    }
    const document = url.pathname.match(/^\/storage\/v1\/object\/(public\/)?(documents|logos)\/?(.*)$/);
    if (document) {
      const [, public_, dossier, chemin] = document;
      if (req.method() === "GET" && public_ && dossier === "logos") {
        const envoye = f.documents.get(`logos/${chemin}`);
        if (!envoye) return route.fallback();   // logo d'une agence d'exemple : celui de la fausse base
        return route.fulfill({ status: 200, contentType: envoye.type, body: envoye.contenu });
      }
      if (req.method() === "POST" && chemin && !public_) {
        if (!moi || !chemin.startsWith(`${moi.id}/`)) {
          return json({ statusCode: "403", error: "Unauthorized", message: "new row violates row-level security policy" }, 403);
        }
        const envoye = fichierEnvoye(req.postDataBuffer() ?? Buffer.alloc(0), req.headers()["content-type"] ?? "");
        const formats = dossier === "logos" ? ["image/jpeg", "image/png", "image/webp"] : ["image/jpeg", "image/png", "image/webp", "application/pdf"];
        if (!formats.includes(envoye.type)) return json({ statusCode: "415", error: "invalid_mime_type", message: `mime type ${envoye.type} is not supported` }, 415);
        f.documents.set(`${dossier}/${chemin}`, envoye);
        return json({ Key: `${dossier}/${chemin}`, Id: crypto.randomUUID() });
      }
      if (req.method() === "DELETE" && !chemin) {
        const chemins = ((corps?.prefixes as string[]) ?? []).filter((c) => !!moi && (estAdmin || c.startsWith(`${moi.id}/`)));
        chemins.forEach((c) => f.documents.delete(`${dossier}/${c}`));
        return json(chemins.map((name) => ({ name })));
      }
    }

    // ── Vérification : ses demandes (Mon Espace → Vérification) ──
    const derniere = (filtre: (v: Ligne) => boolean) => {
      const v = f.verifications.filter(filtre).sort((x, y) => String(y.cree_le).localeCompare(String(x.cree_le)))[0];
      return v ? { statut: v.statut, motif: v.motif ?? null, le: v.traitee_le ?? v.cree_le } : null;
    };
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/mes_verifications") {
      if (!moi) return json({ code: "42501", message: "Connectez-vous pour voir vos vérifications." }, 401);
      const p = f.profils.get(moi.id)!;
      const ag = f.agences.find((x) => x.id === p.agence_id);
      return json({
        identite: { verifiee_le: p.identite_verifiee_le ?? null, expire_le: p.identite_expire_le ?? null, valide: identiteValide(p),
          demande: derniere((v) => v.profil_id === moi.id && v.type === "identite") },
        agence: ag ? { nom: ag.nom, verifiee: !!ag.verifiee, logo: ag.logo ?? null, demande: derniere((v) => v.profil_id === moi.id && v.type === "agence") } : null,
        biens: f.annonces.filter((a) => a.auteur_id === moi.id && ["publiee", "en_attente"].includes(String(a.statut))).map((a) => ({
          id: a.id, titre: a.titre, reference: a.reference, statut: a.statut, verifiee: !!a.verifiee,
          demande: derniere((v) => v.annonce_id === a.id),
        })),
      });
    }
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/demander_verification") {
      const refus = (message: string) => json({ code: "P0001", message }, 400);
      if (!moi) return json({ code: "42501", message: "Connectez-vous pour demander une vérification." }, 401);
      const p = f.profils.get(moi.id)!;
      const type = String(corps?.type);
      const fichiers = (corps?.fichiers as Ligne[]) ?? [];
      const pieces: Record<string, [string[], string[]]> = {
        identite: [["selfie"], ["piece_recto", "piece_verso", "passeport"]], agence: [["rccm"], ["logo"]], bien: [["titre"], ["autre"]],
      };
      if (!pieces[type]) return json({ code: "22023", message: `Vérification inconnue : ${type}` }, 400);
      if (type === "identite" && identiteValide(p)
        && (!p.identite_expire_le || Date.parse(String(p.identite_expire_le)) > Date.now() + 30 * 86_400_000)) {
        return refus("Votre identité est déjà vérifiée.");
      }
      if (type === "agence" && !p.agence_id) return refus("Réservé aux comptes agence : demandez d'abord un compte agence (Mon Espace → Mon profil).");
      const a = f.annonces.find((x) => x.id === corps?.annonce);
      if (type === "bien" && (!a || a.auteur_id !== moi.id || !["publiee", "en_attente"].includes(String(a.statut)))) {
        return refus("Choisissez une de vos annonces en ligne ou en vérification.");
      }
      if (f.verifications.some((v) => v.profil_id === moi.id && v.type === type && (v.annonce_id ?? null) === (corps?.annonce ?? null) && v.statut === "soumise")) {
        return refus("Une demande est déjà en cours de vérification : l'équipe vous répond bientôt.");
      }
      if (!fichiers.length || fichiers.length > 6) return refus("Ajoutez les documents demandés (6 fichiers au plus).");
      for (const x of fichiers) {
        if (![...pieces[type][0], ...pieces[type][1]].includes(String(x.piece))) return refus(`Document inattendu : ${x.piece}`);
        if (!String(x.chemin).startsWith(`${moi.id}/`) || !f.documents.has(`${x.dossier}/${x.chemin}`)) {
          return refus("Un document n'a pas été envoyé correctement : ajoutez-le de nouveau.");
        }
      }
      const a_ = (piece: string) => fichiers.some((y) => y.piece === piece);
      if (type === "identite") {
        if ((a_("piece_recto") || a_("piece_verso")) && a_("passeport")) return refus("Choisissez soit la CNI (recto et verso), soit le passeport : pas les deux.");
        if (!(a_("piece_recto") && a_("piece_verso")) && !a_("passeport")) {
          return refus(`Document manquant : ${a_("piece_recto") ? "le verso de la CNI" : a_("piece_verso") ? "le recto de la CNI" : "la CNI (recto et verso) ou la page photo du passeport"}`);
        }
      }
      const manque = pieces[type][0].find((x) => !fichiers.some((y) => y.piece === x));
      if (manque) return refus(`Document manquant : ${manque}`);
      const v = { id: crypto.randomUUID(), profil_id: moi.id, type, annonce_id: corps?.annonce ?? null, agence_id: type === "agence" ? p.agence_id : null,
        fichiers, note: corps?.note ?? null, statut: "soumise", motif: null, cree_le: new Date().toISOString(), traitee_le: null,
        type_piece: type !== "identite" ? null : a_("passeport") ? "passeport" : "cni" };
      f.verifications.push(v);
      return json(v.id);
    }

    // ── Inscription : e-mail et numéro libres ? (comme inscription_possible) ──
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/inscription_possible") {
      const adresse = String(corps?.adresse ?? "").toLowerCase();
      const tel = numeroCompare(corps?.numero);
      return json({
        email: JETABLES.includes(adresse.split("@")[1] ?? "") ? "jetable" : f.comptes.some((c) => emailCompare(c.email) === emailCompare(adresse)) ? "deja" : null,
        telephone: tel && [...f.profils.values()].some((p) => numeroCompare(p.telephone) === tel) ? "deja" : null,
      });
    }

    // ── Favoris : chacun les siens ──
    if (url.pathname === "/rest/v1/favoris") {
      if (!moi) return json({ code: "42501", message: "permission denied for table favoris" }, 401);
      const miens = () => f.favoris.filter((x) => x.profil_id === moi.id);
      if (req.method() === "GET") return json([...miens()].sort((a, b) => (a.cree_le < b.cree_le ? 1 : -1)).map(({ annonce_id }) => ({ annonce_id })));
      if (req.method() === "POST") {
        const annonce = String(corps?.annonce_id);
        if (miens().some((x) => x.annonce_id === annonce)) return json({ code: "23505", message: "duplicate key value violates unique constraint \"favoris_pkey\"" }, 409);
        f.favoris.push({ profil_id: moi.id, annonce_id: annonce, cree_le: new Date().toISOString() });
        return route.fulfill({ status: 201 });
      }
      if (req.method() === "DELETE") {
        const annonce = url.searchParams.get("annonce_id")?.replace(/^eq\./, "");
        f.favoris.splice(0, f.favoris.length, ...f.favoris.filter((x) => !(x.profil_id === moi.id && x.annonce_id === annonce)));
        return route.fulfill({ status: 204 });
      }
    }

    // Nom discret d'un compte (« Jean K. ») ; cartes des annonces d'exemple (fausse base des annonces)
    const nomDe = (compte: unknown) => {
      const p = f.profils.get(String(compte));
      return p ? `${p.prenom} ${String(p.nom).charAt(0).toUpperCase()}.` : null;
    };
    const cartesExternes = async (ids: string[]): Promise<Ligne[]> => {
      const externes = [...new Set(ids)].filter((id) => !f.annonces.some((a) => a.id === id));
      const lues: unknown = externes.length
        ? await (await fetch(`${BASE_ANNONCES}/rest/v1/rpc/cartes_annonces`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: externes }) })).json()
        : [];
      return Array.isArray(lues) ? lues : [];
    };
    const photoDe = (annonce: unknown) => f.photos.filter((p) => p.annonce_id === annonce).sort((a, b) => Number(a.ordre) - Number(b.ordre))[0]?.chemin ?? null;

    // ── Conversations et messages : seulement leurs deux participants ──
    const participe = (c: Ligne | undefined) => !!c && !!moi && (c.client_id === moi.id || c.annonceur_id === moi.id);
    const conversationDe = (id: unknown) => f.conversations.find((c) => c.id === id);
    const contenuValide = (t: unknown) => typeof t === "string" && t.trim().length >= 1 && t.trim().length <= 2000;
    const refusContenu = () => json({ code: "23514", message: "new row for relation \"messages\" violates check constraint \"messages_contenu_check\"" }, 400);
    if (url.pathname.startsWith("/rest/v1/rpc/") && ["ecrire_annonceur", "mes_conversations", "marquer_lus"].includes(url.pathname.slice(13))) {
      if (!moi) return json({ code: "42501", message: "permission denied for function" }, 401);
      const fonction = url.pathname.slice(13);
      if (fonction === "ecrire_annonceur") {
        const annonce = String(corps?.annonce);
        const locale = f.annonces.find((a) => a.id === annonce);
        if (locale?.auteur_id === moi.id) return json({ code: "P0001", message: "C'est votre annonce : vous ne pouvez pas vous écrire." }, 400);
        if (!contenuValide(corps?.contenu)) return refusContenu();
        const c = f.conversations.find((x) => x.annonce_id === annonce && x.client_id === moi.id)
          ?? f.conversation(annonce, moi.id, String(locale?.auteur_id ?? "annonceur-externe"));
        f.message(String(c.id), moi.id, String(corps!.contenu).trim());
        return json(c.id);
      }
      if (fonction === "marquer_lus") {
        const c = conversationDe(corps?.conversation);
        const lus = participe(c) ? f.messages.filter((m) => m.conversation_id === c!.id && m.auteur_id !== moi.id && !m.lu_le) : [];
        lus.forEach((m) => (m.lu_le = new Date().toISOString()));
        return json(lus.length);
      }
      // mes_conversations : comme la base (nom discret de l'autre, dernier message, non lus), la plus récente d'abord
      const miennes = f.conversations.filter(participe);
      const cartes = await cartesExternes(miennes.map((c) => String(c.annonce_id)));
      const liste = miennes.map((c) => {
        const locale = f.annonces.find((a) => a.id === c.annonce_id);
        const carte = cartes.find((x) => x.id === c.annonce_id);
        const photo = locale ? photoDe(locale.id) : (carte?.photo ?? null);
        const annonce = locale
          ? { id: locale.id, reference: locale.reference, titre: locale.titre, photo, en_ligne: locale.statut === "publiee" }
          : { id: c.annonce_id, reference: carte?.reference, titre: carte?.titre, photo, en_ligne: carte?.en_ligne === true };
        const client = c.client_id === moi.id;
        const fil = f.messages.filter((m) => m.conversation_id === c.id).sort((a, b) => (a.cree_le! < b.cree_le! ? -1 : 1));
        const dernier = fil.at(-1);
        return { quand: String(c.dernier_message_le ?? c.cree_le), ligne: {
          id: c.id, role: client ? "client" : "annonceur", annonce,
          autre: nomDe(client ? c.annonceur_id : c.client_id) ?? (carte?.contact_nom as string | undefined) ?? "Annonceur",
          dernier: dernier ? { contenu: String(dernier.contenu).slice(0, 140), cree_le: dernier.cree_le, de_moi: dernier.auteur_id === moi.id } : null,
          non_lus: fil.filter((m) => m.auteur_id !== moi.id && !m.lu_le).length,
        } };
      });
      return json(liste.sort((a, b) => (a.quand < b.quand ? 1 : -1)).map((x) => x.ligne));
    }
    if (url.pathname === "/rest/v1/messages") {
      if (!moi) return json({ code: "42501", message: "permission denied for table messages" }, 401);
      if (req.method() === "GET") {
        const c = conversationDe(url.searchParams.get("conversation_id")?.replace(/^eq\./, ""));
        const fil = participe(c) ? f.messages.filter((m) => m.conversation_id === c!.id) : [];
        return json([...fil].sort((a, b) => (a.cree_le! < b.cree_le! ? -1 : 1)).map(({ id, auteur_id, contenu, lu_le, cree_le }) => ({ id, auteur_id, contenu, lu_le, cree_le })));
      }
      if (req.method() === "POST") {
        const c = conversationDe(corps?.conversation_id);
        if (!participe(c)) return json({ code: "42501", message: "new row violates row-level security policy for table \"messages\"" }, 403);
        if (!contenuValide(corps?.contenu)) return refusContenu();
        f.message(String(c!.id), moi.id, String(corps!.contenu).trim());
        return route.fulfill({ status: 201 });
      }
    }

    // ── Demandes de visite : avec ou sans compte ; réponses par repondre_visite ──
    const auteurDe = (v: Ligne) => f.annonces.find((a) => a.id === v.annonce_id)?.auteur_id;
    const aVenir = (v: Ligne) => new Date(String(v.creneau)).getTime() > Date.now();
    const dansLesTemps = (iso: unknown) => {
      const t = new Date(String(iso)).getTime();
      return t >= Date.now() + 3_600_000 && t <= Date.now() + 60 * 86_400_000;
    };
    const refusVisite = (message: string) => json({ code: "P0001", message }, 400);
    const contrainteVisite = (nom: string) => json({ code: "23514", message: `new row for relation "visites" violates check constraint "${nom}"` }, 400);
    if (url.pathname === "/rest/v1/visites" && req.method() === "POST") {
      const d = corps ?? {};
      const annonce = String(d.annonce_id);
      const locale = f.annonces.find((a) => a.id === annonce);
      if (locale && locale.statut !== "publiee") return refusVisite("Cette annonce n'est plus en ligne.");
      if (locale && moi && locale.auteur_id === moi.id) return refusVisite("C'est votre annonce : vous ne pouvez pas demander à la visiter.");
      if (!dansLesTemps(d.creneau)) return refusVisite("Choisissez un créneau à venir, dans les 60 prochains jours.");
      const nom = String(d.nom ?? "").trim();
      if (nom.length < 2 || nom.length > 80) return contrainteVisite("visites_nom_check");
      if (!/^\+[0-9]{1,4} [0-9][0-9 ]{3,22}$/.test(String(d.telephone))) return contrainteVisite("visites_telephone_format");
      if (d.email != null && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(d.email))) return contrainteVisite("visites_email_format");
      const memeNumero = f.visites.filter((v) => v.telephone === d.telephone);
      if (memeNumero.filter((v) => Date.now() - new Date(String(v.cree_le)).getTime() < 86_400_000).length >= 5) {
        return refusVisite("Vous avez déjà demandé beaucoup de visites aujourd'hui : réessayez demain.");
      }
      if (memeNumero.some((v) => v.annonce_id === annonce && ["demandee", "confirmee"].includes(String(v.statut)) && aVenir(v))) {
        return refusVisite("Vous avez déjà une demande de visite en cours pour ce bien.");
      }
      f.visite(annonce, {
        demandeur_id: moi?.id ?? null, nom, telephone: d.telephone, email: String(d.email ?? "").trim() || null,
        message: String(d.message ?? "").trim() || null, creneau: new Date(String(d.creneau)).toISOString(),
      });
      return route.fulfill({ status: 201 });
    }
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/creneaux_pris") {
      const pris = f.visites.filter((v) => v.annonce_id === corps?.annonce && v.statut === "confirmee" && aVenir(v));
      return json(pris.map((v) => String(v.creneau).replace(".000Z", "+00:00")).sort()); // écrit comme par la base
    }
    if (req.method() === "POST" && ["/rest/v1/rpc/mes_visites", "/rest/v1/rpc/repondre_visite", "/rest/v1/rpc/compteurs",
      "/rest/v1/rpc/marquer_avis_vus"].includes(url.pathname)) {
      if (!moi) return json({ code: "42501", message: "permission denied for function" }, 401);
      const fonction = url.pathname.slice(13);
      const monProfil = f.profils.get(moi.id);
      if (fonction === "marquer_avis_vus") {
        const jusque = String(corps?.jusqu_au);
        if (monProfil && jusque > String(monProfil.avis_vus_le ?? "")) monProfil.avis_vus_le = jusque;
        return route.fulfill({ status: 204 });
      }
      if (fonction === "compteurs") {
        // la cloche de l'annonceur (mêmes règles que avis_compte : supabase/migrations/…_avis_compte.sql)
        const REPONSES = ["agence_validee", "agence_refusee", "compte_suspendu", "compte_reactive", "numero_libere"];
        const avis = [
          ...f.moderations.filter((m) => m.auteur_id === moi.id && ["publiee", "refusee", "retiree"].includes(String(m.decision))).map((m) => {
            const a = f.annonces.find((x) => x.id === m.annonce_id);
            return { genre: `annonce_${m.decision}`, titre: m.titre, detail: m.motif, le: m.le, annonce: a ? { id: a.id, titre: a.titre,
              reference: a.reference, en_ligne: a.statut === "publiee" && (!a.expire_le || String(a.expire_le) > new Date().toISOString()),
              a_corriger: a.statut === "refusee" } : null };
          }),
          ...f.verifications.filter((v) => v.profil_id === moi.id && v.traitee_le && v.statut !== "soumise").map((v) => ({
            genre: `verification_${v.statut}`, detail: v.motif ?? null, le: v.traitee_le, annonce: null,
            titre: v.type === "identite" ? "Votre identité" : v.type === "agence" ? f.agences.find((x) => x.id === v.agence_id)?.nom ?? null
              : f.annonces.find((x) => x.id === v.annonce_id)?.titre ?? null })),
          ...f.moderations.filter((m) => m.compte_id === moi.id && REPONSES.includes(String(m.decision)))
            .map((m) => ({ genre: m.decision, titre: null, detail: m.motif, le: m.le, annonce: null })),
        ].sort((x, y) => (String(x.le) < String(y.le) ? 1 : -1)).slice(0, 10)
          .map((x) => ({ ...x, nouveau: String(x.le) > String(monProfil?.avis_vus_le ?? "") }));
        const messages = f.messages.filter((m) => {
          const c = f.conversations.find((x) => x.id === m.conversation_id);
          return !!c && (c.client_id === moi.id || c.annonceur_id === moi.id) && m.auteur_id !== moi.id && !m.lu_le;
        }).length;
        const visites = f.visites.filter((v) => v.statut === "demandee" && aVenir(v) &&
          ((auteurDe(v) === moi.id && !v.creneau_propose) || (v.demandeur_id === moi.id && !!v.creneau_propose))).length;
        const rappels = f.rappels.filter((r) => r.statut === "a_rappeler" && auteurDe(r) === moi.id).length;
        const moderation = equipeConfirmee
          ? f.annonces.filter((a) => a.statut === "en_attente").length
            + new Set(f.signalements.filter((g) => g.statut === "a_traiter").map((g) => g.annonce_id)).size
            + [...f.profils.values()].filter((p) => p.demande_agence && p.role === "particulier").length
            + f.verifications.filter((v) => v.statut === "soumise").length
          : 0;
        // la cloche de l'équipe (mêmes règles que demandes_equipe : supabase/migrations/…_alertes_equipe.sql)
        const nomComplet = (id: unknown) => { const p = f.profils.get(String(id)); return [p?.prenom, p?.nom].filter(Boolean).join(" ") || "Sans nom"; };
        const signalees = [...new Set(f.signalements.filter((g) => g.statut === "a_traiter").map((g) => String(g.annonce_id)))];
        const enAttente = f.annonces.filter((a) => a.statut === "en_attente");
        const agences = [...f.profils.values()].filter((p) => p.demande_agence && p.role === "particulier");
        const aVerifier = f.verifications.filter((v) => v.statut === "soumise");
        const aLire = f.contacts.filter((c) => c.statut === "nouvelle");
        const aVisiter = f.visitesAgent.filter((v) => v.statut === "a_planifier");
        const equipe = equipeConfirmee ? {
          a_verifier: enAttente.length, signalees: signalees.length, documents: aVerifier.length, contacts: aLire.length,
          demandes_agence: agences.length, biens_a_visiter: aVisiter.length,
          dernieres: [
            ...enAttente.map((a) => ({ genre: "annonce", titre: a.titre, detail: f.lieux.communes.find((c) => c.id === a.commune_id)?.nom ?? null, le: a.envoyee_le ?? a.modifie_le ?? a.cree_le })),
            ...signalees.map((id) => { const a = f.annonces.find((x) => x.id === id); return { genre: "signalement", titre: a?.titre, detail: a?.reference,
              le: f.signalements.filter((g) => g.annonce_id === id).map((g) => String(g.cree_le)).sort().at(-1) }; }),
            ...aVerifier.map((v) => ({ genre: "document", titre: nomComplet(v.profil_id), detail: v.type, le: v.cree_le })),
            ...aLire.map((c) => ({ genre: "contact", titre: c.nom, detail: c.sujet, le: c.cree_le })),
            ...agences.map((p) => ({ genre: "agence", titre: p.demande_agence, detail: nomComplet(p.id), le: p.demande_agence_le })),
            ...aVisiter.map((v) => ({ genre: "visite", titre: (v.annonce as Ligne | null)?.titre, detail: (v.annonce as Ligne | null)?.reference, le: v.cree_le })),
          ].sort((x, y) => (String(x.le) < String(y.le) ? 1 : -1)).slice(0, 10),
        } : null;
        return json({ messages, visites, rappels, moderation, equipe, avis });
      }
      if (fonction === "repondre_visite") {
        const v = f.visites.find((x) => x.id === corps?.visite);
        if (!v) return refusVisite("Demande de visite introuvable.");
        const annonceur = auteurDe(v) === moi.id;
        const demandeur = v.demandeur_id === moi.id;
        if (!annonceur && !demandeur) return json({ code: "42501", message: "Action non autorisée pour ce compte." }, 403);
        const le = corps?.le_creneau ? new Date(String(corps.le_creneau)).toISOString() : null;
        const mot = String(corps?.la_reponse ?? "").trim() || null;
        if (mot && mot.length > 500) return refusVisite("Votre réponse fait 500 caractères au plus.");
        if (le && !dansLesTemps(le)) return refusVisite("Choisissez un créneau à venir, dans les 60 prochains jours.");
        const modifie_le = new Date().toISOString();
        const action = corps?.action;
        if (action === "confirmer" && annonceur && v.statut === "demandee") {
          Object.assign(v, { statut: "confirmee", creneau: le ?? v.creneau, creneau_propose: null, reponse: mot ?? v.reponse, modifie_le });
        } else if (action === "proposer" && annonceur && v.statut === "demandee" && le) {
          Object.assign(v, { creneau_propose: le, reponse: mot, modifie_le });
        } else if (action === "refuser" && annonceur && v.statut === "demandee") {
          Object.assign(v, { statut: "annulee", annulee_par: "annonceur", reponse: mot, modifie_le });
        } else if (action === "accepter" && demandeur && v.statut === "demandee" && v.creneau_propose) {
          Object.assign(v, { statut: "confirmee", creneau: v.creneau_propose, creneau_propose: null, modifie_le });
        } else if (action === "annuler" && ["demandee", "confirmee"].includes(String(v.statut))) {
          Object.assign(v, { statut: "annulee", annulee_par: annonceur ? "annonceur" : "demandeur", reponse: mot ?? v.reponse, modifie_le });
        } else {
          return refusVisite("Cette action n'est plus possible pour cette demande.");
        }
        return route.fulfill({ status: 204 });
      }
      // mes_visites : reçues (coordonnées du visiteur) et envoyées (nom discret de l'annonceur), par créneau
      const miennes = f.visites.filter((v) => auteurDe(v) === moi.id || v.demandeur_id === moi.id);
      const cartes = await cartesExternes(miennes.map((v) => String(v.annonce_id)));
      const liste = miennes.map((v) => {
        const locale = f.annonces.find((a) => a.id === v.annonce_id);
        const carte = cartes.find((x) => x.id === v.annonce_id);
        const annonceur = locale?.auteur_id === moi.id;
        return {
          id: v.id, role: annonceur ? "annonceur" : "demandeur",
          annonce: locale
            ? { id: locale.id, reference: locale.reference, titre: locale.titre, photo: photoDe(locale.id), en_ligne: locale.statut === "publiee" }
            : { id: v.annonce_id, reference: carte?.reference, titre: carte?.titre, photo: carte?.photo ?? null, en_ligne: carte?.en_ligne === true },
          creneau: v.creneau, creneau_propose: v.creneau_propose, statut: v.statut, annulee_par: v.annulee_par,
          message: v.message, reponse: v.reponse, cree_le: v.cree_le, modifie_le: v.modifie_le,
          nom: annonceur ? v.nom : null, telephone: annonceur ? v.telephone : null, email: annonceur ? v.email : null,
          avec_compte: v.demandeur_id != null,
          annonceur: annonceur ? null : (locale ? nomDe(locale.auteur_id) : (carte?.contact_nom as string | undefined) ?? null),
        };
      });
      return json(liste.sort((a, b) => (String(a.creneau) < String(b.creneau) ? -1 : 1)));
    }

    // ── Être rappelé : avec ou sans compte ; l'annonceur traite, le demandeur annule ──
    if (url.pathname === "/rest/v1/rappels" && req.method() === "POST") {
      const d = corps ?? {};
      const annonce = String(d.annonce_id);
      const locale = f.annonces.find((a) => a.id === annonce);
      if (locale && locale.statut !== "publiee") return refusVisite("Cette annonce n'est plus en ligne.");
      if (locale && moi && locale.auteur_id === moi.id) return refusVisite("C'est votre annonce : vous ne pouvez pas demander à être rappelé.");
      const nom = String(d.nom ?? "").trim();
      const contrainte = (c: string) => json({ code: "23514", message: `new row for relation "rappels" violates check constraint "${c}"` }, 400);
      if (nom.length < 2 || nom.length > 80) return contrainte("rappels_nom_check");
      if (!/^\+[0-9]{1,4} [0-9][0-9 ]{3,22}$/.test(String(d.telephone))) return contrainte("rappels_telephone_format");
      if (!["vite", "matin", "apres_midi", "soir"].includes(String(d.moment))) return contrainte("rappels_moment_check");
      const memeNumero = f.rappels.filter((r) => r.telephone === d.telephone);
      if (memeNumero.filter((r) => Date.now() - new Date(String(r.cree_le)).getTime() < 86_400_000).length >= 5) {
        return refusVisite("Vous avez déjà demandé beaucoup de rappels aujourd'hui : réessayez demain.");
      }
      if (memeNumero.some((r) => r.annonce_id === annonce && r.statut === "a_rappeler")) {
        return refusVisite("Vous avez déjà demandé à être rappelé pour ce bien : l'annonceur va vous appeler.");
      }
      f.rappel(annonce, { demandeur_id: moi?.id ?? null, nom, telephone: d.telephone, moment: d.moment, message: String(d.message ?? "").trim() || null });
      return route.fulfill({ status: 201 });
    }
    if (req.method() === "POST" && ["/rest/v1/rpc/mes_rappels", "/rest/v1/rpc/traiter_rappel"].includes(url.pathname)) {
      if (!moi) return json({ code: "42501", message: "permission denied for function" }, 401);
      if (url.pathname.endsWith("traiter_rappel")) {
        const r = f.rappels.find((x) => x.id === corps?.rappel);
        if (!r) return refusVisite("Demande de rappel introuvable.");
        const annonceur = auteurDe(r) === moi.id;
        if (!annonceur && r.demandeur_id !== moi.id) return json({ code: "42501", message: "Action non autorisée pour ce compte." }, 403);
        const action = corps?.action;
        if (action === "fait" && annonceur && r.statut === "a_rappeler") Object.assign(r, { statut: "rappele", traite_le: new Date().toISOString() });
        else if (action === "a_faire" && annonceur && r.statut === "rappele") Object.assign(r, { statut: "a_rappeler", traite_le: null });
        else if (action === "annuler" && !annonceur && r.statut === "a_rappeler") Object.assign(r, { statut: "annule", traite_le: new Date().toISOString() });
        else return refusVisite("Cette action n'est plus possible pour cette demande.");
        return route.fulfill({ status: 204 });
      }
      const miens = f.rappels.filter((r) => auteurDe(r) === moi.id || r.demandeur_id === moi.id);
      const cartes = await cartesExternes(miens.map((r) => String(r.annonce_id)));
      return json(miens.map((r) => {
        const locale = f.annonces.find((a) => a.id === r.annonce_id);
        const carte = cartes.find((x) => x.id === r.annonce_id);
        const annonceur = locale?.auteur_id === moi.id;
        return {
          id: r.id, role: annonceur ? "annonceur" : "demandeur",
          annonce: locale
            ? { id: locale.id, reference: locale.reference, titre: locale.titre, en_ligne: locale.statut === "publiee" }
            : { id: r.annonce_id, reference: carte?.reference, titre: carte?.titre, en_ligne: carte?.en_ligne === true },
          nom: r.nom, telephone: annonceur ? r.telephone : null, moment: r.moment, message: r.message, statut: r.statut,
          cree_le: r.cree_le, traite_le: r.traite_le, avec_compte: r.demandeur_id != null,
          annonceur: annonceur ? null : (locale ? nomDe(locale.auteur_id) : (carte?.contact_nom as string | undefined) ?? null),
        };
      }).sort((a, b) => (String(a.cree_le) < String(b.cree_le) ? 1 : -1)));
    }

    // ── Alertes : chacun les siennes ; lien des e-mails par jeton, sans connexion ──
    if (url.pathname === "/rest/v1/alertes") {
      if (!moi) return json({ code: "42501", message: "permission denied for table alertes" }, 401);
      const miennes = () => f.alertes.filter((a) => a.profil_id === moi.id);
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      const colonnes = (url.searchParams.get("select") ?? "*").split(",");
      const lire = (a: Ligne) => (colonnes[0] === "*" ? a : Object.fromEntries(colonnes.map((c) => [c, a[c]])));
      if (req.method() === "GET") return json(filtrer(miennes(), url.searchParams).map(lire));
      if (req.method() === "POST") {
        if (miennes().some((a) => a.adresse === corps?.adresse)) {
          return json({ code: "23505", message: "duplicate key value violates unique constraint \"alertes_une_fois\"" }, 409);
        }
        if (miennes().length >= 10) return json({ code: "P0001", message: "Vous avez déjà 10 alertes : supprimez-en une pour en créer une autre." }, 400);
        f.alerte(moi.id, { nom: String(corps?.nom ?? "").trim(), adresse: corps?.adresse, criteres: corps?.criteres, frequence: corps?.frequence ?? "quotidienne" });
        return route.fulfill({ status: 201 });
      }
      const a = miennes().find((x) => x.id === id);
      if (req.method() === "PATCH") {
        if (a && corps?.adresse && miennes().some((x) => x !== a && x.adresse === corps.adresse)) {
          return json({ code: "23505", message: "duplicate key value violates unique constraint \"alertes_une_fois\"" }, 409);
        }
        if (a) {
          for (const cle of ["nom", "adresse", "criteres", "frequence", "active"]) if (corps && cle in corps) a[cle] = corps[cle];
        }
        return route.fulfill({ status: 204 });
      }
      if (req.method() === "DELETE") {
        f.alertes.splice(0, f.alertes.length, ...f.alertes.filter((x) => x !== a));
        return route.fulfill({ status: 204 });
      }
    }
    // ── Espace Administration (mêmes règles que supabase/migrations/…_moderation.sql) ──
    const ADMIN = ["admin_tableau", "admin_a_verifier", "admin_signalements", "admin_journal", "moderer_annonce", "traiter_signalements",
      "admin_chercher_comptes", "suspendre_compte", "reactiver_compte", "admin_equipe", "changer_acces_admin", "admin_demandes_agence",
      "valider_agence", "refuser_agence", "admin_agences", "modifier_agence", "admin_verifications", "traiter_verification",
      "admin_pieces_conservees", "consulter_pieces", "admin_numeros_partages", "liberer_numero", "admin_articles", "enregistrer_article",
      "publier_article", "supprimer_article", "admin_pages", "enregistrer_page", "publier_page", "admin_contacts", "traiter_contact",
      "repondre_contact", "admin_audience"];
    const fonctionAdmin = url.pathname.startsWith("/rest/v1/rpc/") ? url.pathname.slice(13) : "";
    if (req.method() === "POST" && ADMIN.includes(fonctionAdmin)) {
      const refus = (message: string, code = "P0001") => json({ code, message }, 400);
      if (!moi || !equipeConfirmee) return json({ code: "42501", message: "Réservé à l'équipe 360Immo.ci." }, 403);
      const nom = (id: number, liste: Ligne[]) => liste.find((x) => x.id === id)?.nom ?? null;
      const enLigne = (a: Ligne) => a.statut === "publiee" && (!a.expire_le || String(a.expire_le) > new Date().toISOString());
      const photos = (a: Ligne) => f.photos.filter((p) => p.annonce_id === a.id).sort((x, y) => Number(x.ordre) - Number(y.ordre)).map((p) => p.chemin);
      const journal = (a: Ligne, decision: string, motif: string | null, doublon = false) =>
        f.moderations.push({ annonce_id: a.id, reference: a.reference, titre: a.titre, decision, motif, le: new Date().toISOString(),
          par: [f.profils.get(moi.id)?.prenom, f.profils.get(moi.id)?.nom].filter(Boolean).join(" ") || null,
          auteur_id: a.auteur_id, doublon });
      const nomDe = (p: Ligne) => [p.prenom, p.nom].filter(Boolean).join(" ") || "Sans nom";
      const action = (decision: string, cible: string, motif: string | null, compte: unknown = null) =>
        f.moderations.push({ annonce_id: null, reference: null, titre: cible, decision, motif, le: new Date().toISOString(),
          par: nomDe(f.profils.get(moi.id) ?? {}), compte_id: compte });
      const fiche = (p: Ligne) => ({
        id: p.id, prenom: p.prenom, nom: p.nom, email: f.comptes.find((c) => c.id === p.id)?.email ?? null, telephone: p.telephone ?? null,
        role: p.role, agence: f.agences.find((x) => x.id === p.agence_id)?.nom ?? null, demande_agence: p.demande_agence ?? null,
        suspendu_le: p.suspendu_le ?? null, suspension_motif: p.suspension_motif ?? null, inscrit_le: p.cree_le, moi: p.id === moi.id,
        annonces_en_ligne: f.annonces.filter((o) => o.auteur_id === p.id && enLigne(o)).length,
        annonces: f.annonces.filter((o) => o.auteur_id === p.id && o.statut !== "brouillon").length, refus: 0,
        signalements: f.signalements.filter((g) => f.annonces.find((o) => o.id === g.annonce_id)?.auteur_id === p.id).length,
        identite_verifiee: identiteValide(p), identite_expire_le: p.identite_expire_le ?? null,
        meme_numero: [...f.profils.values()].filter((x) => x.id !== p.id && numeroCompare(p.telephone) && numeroCompare(x.telephone) === numeroCompare(p.telephone)).length,
      });
      const cible = f.profils.get(String(corps?.compte ?? ""));
      const enAttente = () => f.signalements.filter((g) => g.statut === "a_traiter");
      const motif = typeof corps?.motif === "string" ? corps.motif.trim() : "";
      const a = f.annonces.find((x) => x.id === corps?.annonce);
      const moderer = (decision: string) => {
        if (!a) return refus("Annonce introuvable.");
        if (decision === "publier") {
          if (a.statut !== "en_attente") return refus("Cette annonce n'est plus en attente de vérification.");
          const maintenant = new Date();
          if (!(a.publiee_le && a.expire_le && String(a.expire_le) > maintenant.toISOString())) {
            Object.assign(a, { publiee_le: maintenant.toISOString(), expire_le: new Date(+maintenant + 90 * 86_400_000).toISOString() });
          }
          Object.assign(a, { statut: "publiee", motif_refus: null });
          journal(a, "publiee", null);
          return route.fulfill({ status: 204 });
        }
        if (motif.length < 5) return refus("Écrivez le motif : l'annonceur le lira pour corriger son annonce.");
        if (decision === "refuser" && a.statut !== "en_attente") return refus("Cette annonce n'est plus en attente de vérification.");
        if (decision === "retirer" && a.statut !== "publiee") return refus("Cette annonce n'est pas en ligne.");
        Object.assign(a, { statut: "refusee", motif_refus: motif });
        for (const g of enAttente().filter((x) => x.annonce_id === a.id)) g.statut = "retiree";
        journal(a, decision === "refuser" ? "refusee" : "retiree", motif, corps?.doublon === true);
        return route.fulfill({ status: 204 });
      };
      const articleAdmin = (x: Ligne) => ({
        ...x, minutes: Math.max(1, Math.round(String(x.contenu).trim().split(/\s+/).filter(Boolean).length / 200)),
        modifie_par: x.modifie_par ? nomDe(f.profils.get(String(x.modifie_par)) ?? {}) : null,
      });
      const article = f.articles.find((x) => x.id === corps?.article);
      const pageAdmin = (p: Ligne) => ({
        ...p, a_completer: [p.titre, p.resume, p.contenu].some(resteACompleter),
        modifie_par: p.modifie_par ? nomDe(f.profils.get(String(p.modifie_par)) ?? {}) : null,
      });
      const pageVisee = f.pages.find((x) => x.slug === (corps?.adresse ?? (corps?.page as Ligne | undefined)?.slug));
      const contact = f.contacts.find((x) => x.id === corps?.demande);
      switch (fonctionAdmin) {
        case "admin_pages":
          return json(f.pages.map(pageAdmin));
        case "enregistrer_page": {
          const d = (corps?.page ?? {}) as Ligne;
          if (!pageVisee) return refus("Page introuvable.");
          const titre = String(d.titre ?? "").trim(), resume = String(d.resume ?? "").trim(), contenu = String(d.contenu ?? "").trim();
          if (titre.length < 3) return refus("Donnez un titre à la page.");
          if (pageVisee.statut === "publie" && (!resume || !contenu)) {
            return refus("Une page publiée garde un résumé et un texte. Retirez-la d'abord du site pour la vider.");
          }
          if (pageVisee.statut === "publie" && [titre, resume, contenu].some(resteACompleter)) {
            return refus("Cette page est en ligne : elle ne peut pas contenir « [à compléter] ». Remplacez ce passage, ou retirez d'abord la page du site.");
          }
          Object.assign(pageVisee, { titre, resume, contenu, notes: String(d.notes ?? "").trim() || null, modifie_le: new Date().toISOString(), modifie_par: moi.id });
          return json(pageAdmin(pageVisee));
        }
        case "publier_page":
          if (!pageVisee) return refus("Page introuvable.");
          if (corps?.publier === true) {
            if (!String(pageVisee.resume).trim() || !String(pageVisee.contenu).trim()) return refus("Ajoutez un résumé et le texte de la page avant de la publier.");
            if ([pageVisee.titre, pageVisee.resume, pageVisee.contenu].some(resteACompleter)) {
              return refus("Remplacez d'abord chaque « [à compléter] » de la page (nom de la société, adresse…).");
            }
            if (pageVisee.statut !== "publie") action("page_publiee", String(pageVisee.titre), null);
            Object.assign(pageVisee, { statut: "publie", publie_le: pageVisee.publie_le ?? new Date().toISOString(), modifie_par: moi.id });
          } else {
            if (pageVisee.statut === "publie") action("page_retiree", String(pageVisee.titre), null);
            Object.assign(pageVisee, { statut: "brouillon", modifie_par: moi.id });
          }
          return json(pageAdmin(pageVisee));
        case "admin_contacts":
          return json([...f.contacts].sort((x, y) => Number(x.statut === "traitee") - Number(y.statut === "traitee")
            || (String(x.cree_le) < String(y.cree_le) ? 1 : -1)).map((c) => ({
            ...c, avec_compte: !!c.profil_id, traitee_par: c.traitee_par ? nomDe(f.profils.get(String(c.traitee_par)) ?? {}) : null,
            reponses: ((c.reponses as Ligne[] | undefined) ?? []).map((r) => ({
              message: r.message, cree_le: r.cree_le, par: nomDe(f.profils.get(String(r.auteur)) ?? {}) || null,
            })),
          })));
        case "repondre_contact": {
          // comme repondre_contact (supabase/migrations/…_reponses_contact.sql) : e-mail au nom du site, demande traitée
          if (!contact) return refus("Demande introuvable.");
          if (!contact.email) return refus(`Cette personne n'a pas laissé d'adresse e-mail : rappelez-la au ${contact.telephone}.`);
          const texte = String(corps?.reponse ?? "").trim();
          if (texte.length < 2) return refus("Écrivez votre réponse.");
          if (texte.length > 5000) return refus("Votre réponse est trop longue (5 000 caractères au plus).");
          const id = crypto.randomUUID();
          contact.reponses = [...((contact.reponses as Ligne[] | undefined) ?? []), { id, message: texte, cree_le: new Date().toISOString(), auteur: moi.id }];
          Object.assign(contact, { statut: "traitee", traitee_le: new Date().toISOString(), traitee_par: moi.id });
          return json(id);
        }
        case "traiter_contact":
          if (!contact) return refus("Demande introuvable.");
          Object.assign(contact, corps?.traitee === true
            ? { statut: "traitee", traitee_le: new Date().toISOString(), traitee_par: moi.id }
            : { statut: "nouvelle", traitee_le: null, traitee_par: null });
          return route.fulfill({ status: 204 });
        case "admin_articles":
          return json([...f.articles].sort((x, y) => Number(x.statut === "publie") - Number(y.statut === "publie")
            || (String(x.modifie_le) < String(y.modifie_le) ? 1 : -1)).map(articleAdmin));
        case "enregistrer_article": {
          const d = (corps?.article ?? {}) as Ligne;
          const existant = d.id ? f.articles.find((x) => x.id === d.id) : undefined;
          if (d.id && !existant) return refus("Article introuvable : il a peut-être été supprimé.");
          const titre = String(d.titre ?? "").trim(), resume = String(d.resume ?? "").trim(), contenu = String(d.contenu ?? "").trim();
          if (titre.length < 5) return refus("Donnez un titre à l'article (5 caractères au moins).");
          if (!CATEGORIES_BLOG.includes(String(d.categorie))) return refus("Choisissez la catégorie de l'article.");
          if (existant?.statut === "publie" && (!resume || !contenu)) {
            return refus("Un article publié garde un résumé et un texte. Retirez-le d'abord du blog pour le vider.");
          }
          const voulu = adresseDe(String(d.slug ?? ""));
          let slug = existant ? String(existant.slug) : "";
          if (!existant || (voulu && voulu !== existant.slug)) {
            if (existant?.publie_le) return refus("L'adresse d'un article déjà publié ne change plus : les liens déjà partagés ne marcheraient plus.");
            const base = voulu || adresseDe(titre) || "article";
            slug = base;
            for (let n = 2; f.articles.some((x) => x.slug === slug && x !== existant); n++) slug = `${base.slice(0, 76)}-${n}`;
          }
          if (d.a_la_une === true) for (const x of f.articles) if (x !== existant) x.a_la_une = false;
          const champs = {
            slug, titre, resume, categorie: d.categorie, contenu, couverture: d.couverture || null,
            auteur_nom: String(d.auteur_nom ?? "").trim() || "L'équipe 360Immo.ci", auteur_fonction: String(d.auteur_fonction ?? "").trim() || null,
            a_la_une: d.a_la_une === true, notes: String(d.notes ?? "").trim() || null, modifie_le: new Date().toISOString(), modifie_par: moi.id,
          };
          return json(articleAdmin(existant ? Object.assign(existant, champs) : f.article(champs)));
        }
        case "publier_article":
          if (!article) return refus("Article introuvable : il a peut-être été supprimé.");
          if (corps?.publier === true) {
            if (!String(article.resume).trim() || !String(article.contenu).trim()) return refus("Ajoutez un résumé et le texte de l'article avant de le publier.");
            if (article.statut !== "publie") action("article_publie", String(article.titre), null);
            Object.assign(article, { statut: "publie", publie_le: article.publie_le ?? new Date().toISOString(), modifie_par: moi.id });
          } else {
            if (article.statut === "publie") action("article_retire", String(article.titre), null);
            Object.assign(article, { statut: "brouillon", modifie_par: moi.id });
          }
          return json(articleAdmin(article));
        case "supprimer_article":
          if (!article) return refus("Article introuvable : il a peut-être déjà été supprimé.");
          f.articles.splice(f.articles.indexOf(article), 1);
          action("article_supprime", String(article.titre), article.statut === "publie" ? "Était publié sur le blog" : "Brouillon");
          return json(article.couverture ?? null);
        case "admin_audience": {
          // les chiffres eux-mêmes : tests/base.spec.ts ; ici, une réponse vide d'office, ou celle du test
          const jours = [7, 30, 90, 365].includes(Number(corps?.jours)) ? Number(corps?.jours) : 30;
          const fin = new Date().toISOString().slice(0, 10);
          const jour = (i: number) => new Date(Date.parse(fin) - (jours - 1 - i) * 86_400_000).toISOString().slice(0, 10);
          const zero = { vues: 0, visites: 0 };
          return json(f.audience?.(jours) ?? {
            jours, du: jour(0), au: fin,
            totaux: { vues: 0, visites: 0, vues_avant: 0, visites_avant: 0, vues_aujourdhui: 0, visites_aujourdhui: 0 },
            par_jour: Array.from({ length: jours }, (_, i) => ({ jour: jour(i), ...zero })),
            par_heure: Array.from({ length: 24 }, (_, heure) => ({ heure, ...zero })),
            par_jour_semaine: Array.from({ length: 7 }, (_, i) => ({ jour: i + 1, ...zero })),
            par_mois: Array.from({ length: 12 }, (_, i) => ({ mois: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 11 + i, 15)).toISOString().slice(0, 7), ...zero })),
            pages: [], sources: [], appareils: [], campagnes: [],
            parcours: Object.fromEntries(["visites", "recherches", "fiches", "numeros", "appels", "whatsapp", "emails", "partages", "messages",
              "visites_demandees", "rappels", "favoris", "alertes", "inscriptions", "annonces_envoyees", "annonces_publiees"].map((k) => [k, 0])),
            favoris: [], annonceurs: [],
            recherches: { total: 0, sans_resultat: 0, lieux: [], types: [], transactions: [], budgets: [], combinaisons: [], sans_resultat_detail: [] },
            demande_offre: [], prix_en_ligne: [],
            verification: { publiees: 0, refusees: 0, retirees: 0, delai_median_heures: null, en_attente: 0, plus_ancienne_heures: null, motifs: [] },
            sans_contact: { nombre: 0, en_ligne: 0, annonces: [] },
            reactivite: { messages: 0, messages_repondus: 0, premiere_reponse_heures: null, visites: 0, visites_traitees: 0, rappels: 0, rappels_faits: 0 },
            comptes: { total: f.profils.size, inscriptions: 0, inscriptions_avant: 0, actifs_7: 0, actifs_30: 0 },
            introuvables: [],
          });
        }
        case "admin_tableau": {
          const semaine = new Date(Date.now() - 7 * 86_400_000).toISOString();
          return json({
            a_verifier: f.annonces.filter((x) => x.statut === "en_attente").length,
            a_reverifier: f.annonces.filter((x) => x.statut === "en_attente" && x.publiee_le).length,
            signalees: new Set(enAttente().map((g) => g.annonce_id)).size,
            documents: f.verifications.filter((v) => v.statut === "soumise").length,
            contacts: f.contacts.filter((c) => c.statut === "nouvelle").length,
            biens_verifies: f.annonces.filter((x) => x.verifiee && x.statut === "publiee").length,
            identites_verifiees: [...f.profils.values()].filter((p) => p.identite_verifiee_le).length,
            en_ligne: f.annonces.filter(enLigne).length,
            expirees: f.annonces.filter((x) => x.statut === "publiee" && !enLigne(x)).length,
            refusees: f.annonces.filter((x) => x.statut === "refusee").length,
            brouillons: f.annonces.filter((x) => x.statut === "brouillon").length,
            comptes: f.profils.size,
            agences: f.agences.length,
            agences_verifiees: f.agences.filter((x) => x.verifiee).length,
            demandes_agence: [...f.profils.values()].filter((p) => p.demande_agence && p.role === "particulier").length,
            suspendus: [...f.profils.values()].filter((p) => p.suspendu_le).length,
            administrateurs: [...f.profils.values()].filter((p) => p.role === "admin").length,
            semaine: {
              inscriptions: [...f.profils.values()].filter((p) => String(p.cree_le) > semaine).length,
              annonces: f.annonces.filter((x) => x.statut !== "brouillon" && String(x.cree_le) > semaine).length,
              publiees: f.moderations.filter((m) => m.decision === "publiee").length,
              refusees: f.moderations.filter((m) => m.decision === "refusee" || m.decision === "retiree").length,
              signalements: f.signalements.filter((g) => String(g.cree_le) > semaine).length,
            },
          });
        }
        case "admin_a_verifier":
          return json(f.annonces.filter((x) => x.statut === "en_attente")
            .sort((x, y) => (String(x.modifie_le) < String(y.modifie_le) ? -1 : 1))
            .map((x) => {
              const p = f.profils.get(String(x.auteur_id)) ?? {};
              const derniere = [...f.moderations].reverse().find((m) => m.annonce_id === x.id);
              return {
                ...x, type_nom: "Appartement", ville: nom(Number(x.ville_id), f.lieux.villes), commune: nom(Number(x.commune_id), f.lieux.communes),
                quartier: nom(Number(x.quartier_id), f.lieux.quartiers) ?? x.quartier_texte, quartier_hors_liste: !!x.quartier_texte,
                photos: photos(x), signalements: enAttente().filter((g) => g.annonce_id === x.id).length,
                derniere_decision: derniere ? { decision: derniere.decision, motif: derniere.motif, le: derniere.le } : null,
                doublons: {
                  semblables: semblables(x.auteur_id, x, f.photos.filter((ph) => ph.annonce_id === x.id).map((ph) => ph.empreinte).filter(empreinte), x.id),
                  photos_ailleurs: f.annonces.filter((o) => o.auteur_id !== x.auteur_id && o.statut !== "brouillon").map((o) => {
                    const paires = f.photos.filter((m) => m.annonce_id === x.id).flatMap((m) => f.photos
                      .filter((ph) => ph.annonce_id === o.id && empreintesProches(m.empreinte, ph.empreinte))
                      .map((ph) => ({ ma_photo: m.chemin, sa_photo: ph.chemin })));
                    const q = f.profils.get(String(o.auteur_id)) ?? {};
                    return { id: o.id, reference: o.reference, titre: o.titre, statut: o.statut, auteur: nomDe(q), paires };
                  }).filter((o) => o.paires.length),
                },
                auteur: {
                  id: x.auteur_id, doublons_refuses: f.moderations.filter((m) => m.auteur_id === x.auteur_id && m.doublon).length,
                  prenom: p.prenom, nom: p.nom, email: f.comptes.find((c) => c.id === x.auteur_id)?.email ?? null, telephone: p.telephone ?? null,
                  role: p.role, agence: null, inscrit_le: p.cree_le,
                  en_ligne: f.annonces.filter((o) => o.auteur_id === x.auteur_id && enLigne(o)).length,
                  refusees: f.moderations.filter((m) => m.decision !== "publiee" && m.decision !== "classee" &&
                    f.annonces.find((o) => o.id === m.annonce_id)?.auteur_id === x.auteur_id).length,
                },
              };
            }));
        case "admin_signalements": {
          const parAnnonce = new Map<unknown, Ligne[]>();
          for (const g of enAttente()) parAnnonce.set(g.annonce_id, [...(parAnnonce.get(g.annonce_id) ?? []), g]);
          return json([...parAnnonce.entries()].map(([id, liste]) => {
            const x = f.annonces.find((o) => o.id === id)!;
            const p = f.profils.get(String(x.auteur_id)) ?? {};
            return {
              annonce: { id: x.id, reference: x.reference, titre: x.titre, statut: x.statut, en_ligne: enLigne(x), prix: x.prix, loyer_par: x.loyer_par,
                commune: nom(Number(x.commune_id), f.lieux.communes), photo: photos(x)[0] ?? null,
                annonceur: `${p.prenom} ${String(p.nom ?? "").slice(0, 1)}.`, contact_telephone: x.contact_telephone },
              nombre: liste.length,
              signalements: liste.map((g) => ({ motif: g.motif, message: g.message, le: g.cree_le, avec_compte: !!g.auteur_id })),
            };
          }).sort((x, y) => y.nombre - x.nombre));
        }
        case "admin_journal":
          return json([...f.moderations].reverse());
        case "moderer_annonce":
          return moderer(String(corps?.decision));
        case "admin_chercher_comptes": {
          const t = String(corps?.texte ?? "").toLowerCase();
          return json([...f.profils.values()].filter((p) => !t || `${nomDe(p)} ${f.comptes.find((c) => c.id === p.id)?.email}`.toLowerCase().includes(t))
            .sort((x, y) => (String(x.cree_le) < String(y.cree_le) ? 1 : -1)).slice(0, 20).map(fiche));
        }
        case "suspendre_compte":
          if (!cible) return refus("Compte introuvable.");
          if (cible.id === moi.id) return refus("Vous ne pouvez pas suspendre votre propre compte.");
          if (cible.role === "admin") return refus("Retirez d'abord son accès administrateur (onglet Équipe).");
          if (motif.length < 5) return refus("Écrivez le motif : la personne le recevra par e-mail.");
          Object.assign(cible, { suspendu_le: new Date().toISOString(), suspension_motif: motif });
          for (const o of f.annonces.filter((x) => x.auteur_id === cible.id && (x.statut === "publiee" || x.statut === "en_attente"))) {
            Object.assign(o, { statut: "refusee", motif_refus: `Compte suspendu : ${motif}` });
          }
          action("compte_suspendu", nomDe(cible), motif, cible.id);
          return route.fulfill({ status: 204 });
        case "reactiver_compte":
          if (!cible?.suspendu_le) return refus("Ce compte n'est pas suspendu.");
          Object.assign(cible, { suspendu_le: null, suspension_motif: null });
          action("compte_reactive", nomDe(cible), null, cible.id);
          return route.fulfill({ status: 204 });
        case "admin_equipe":
          return json([...f.profils.values()].filter((p) => p.role === "admin").map((p) => ({ ...fiche(p), depuis: null }))
            .sort((x, y) => Number(y.moi) - Number(x.moi)));
        case "changer_acces_admin":
          if (!cible) return refus("Compte introuvable.");
          if (cible.id === moi.id) return refus("Vous ne pouvez pas changer votre propre accès : demandez à un autre membre de l'équipe.");
          if (corps?.donner) {
            if (cible.role === "admin") return refus("Ce compte est déjà administrateur.");
            cible.role = "admin";
            action("admin_donne", nomDe(cible), null);
          } else {
            if (cible.role !== "admin") return refus("Ce compte n'est pas administrateur.");
            cible.role = cible.agence_id ? "agence" : "particulier";
            action("admin_retire", nomDe(cible), null);
          }
          return route.fulfill({ status: 204 });
        case "admin_demandes_agence":
          return json([...f.profils.values()].filter((p) => p.demande_agence && p.role === "particulier").map((p) => ({
            ...fiche(p), demande_le: p.demande_agence_le,
            semblables: f.agences.filter((x) => String(x.nom).toLowerCase().includes(String(p.demande_agence).toLowerCase())
              || String(p.demande_agence).toLowerCase().includes(String(x.nom).toLowerCase())).map((x) => ({ id: x.id, nom: x.nom })),
          })));
        case "valider_agence": {
          if (!cible) return refus("Compte introuvable.");
          let ag = f.agences.find((x) => x.id === corps?.agence);
          if (!ag) {
            const nomAgence = String(corps?.nom ?? cible.demande_agence ?? "").trim();
            if (nomAgence.length < 2) return refus("Indiquez le nom de l'agence (2 à 120 caractères).");
            ag = { id: crypto.randomUUID(), nom: nomAgence, slug: nomAgence.toLowerCase().replace(/[^a-z0-9]+/g, "-"), telephone: cible.telephone ?? null,
              email: f.comptes.find((c) => c.id === cible.id)?.email ?? null, verifiee: false, cree_le: new Date().toISOString() };
            f.agences.push(ag);
          }
          Object.assign(cible, { role: cible.role === "admin" ? "admin" : "agence", agence_id: ag.id, demande_agence: null, demande_agence_le: null });
          action("agence_validee", nomDe(cible), String(ag.nom), cible.id);
          return json(ag.id);
        }
        case "refuser_agence":
          if (!cible?.demande_agence) return refus("Plus de demande d'agence pour ce compte.");
          if (motif.length < 5) return refus("Écrivez le motif : la personne le recevra par e-mail.");
          action("agence_refusee", nomDe(cible), `${cible.demande_agence} : ${motif}`, cible.id);
          Object.assign(cible, { demande_agence: null, demande_agence_le: null });
          return route.fulfill({ status: 204 });
        case "admin_agences":
          return json(f.agences.map((ag) => {
            const comptes = [...f.profils.values()].filter((p) => p.agence_id === ag.id);
            return { ...ag, comptes: comptes.map((p) => ({ id: p.id, nom: nomDe(p), email: f.comptes.find((c) => c.id === p.id)?.email ?? null })),
              annonces_en_ligne: f.annonces.filter((o) => comptes.some((p) => p.id === o.auteur_id) && enLigne(o)).length,
              vitrine: comptes[0] ? { code: comptes[0].code_vitrine, nom: ag.nom } : null };
          }));
        case "modifier_agence": {
          const ag = f.agences.find((x) => x.id === corps?.agence);
          if (!ag) return refus("Agence introuvable.");
          const tel = typeof corps?.telephone === "string" ? corps.telephone : null;
          if (tel && !/^\+[0-9]{1,4} [0-9][0-9 ]{3,22}$/.test(tel)) return refus("Téléphone avec l'indicatif, par exemple : +225 07 48 32 11 90.");
          const avant = !!ag.verifiee;
          Object.assign(ag, { nom: corps?.nom, telephone: tel, email: corps?.email ?? null, verifiee: !!corps?.verifiee });
          action("agence_modifiee", String(ag.nom), avant !== !!ag.verifiee ? (ag.verifiee ? "badge « vérifiée » donné" : "badge « vérifiée » retiré") : "modifiée");
          return route.fulfill({ status: 204 });
        }
        case "admin_verifications":
          return json(f.verifications.filter((v) => v.statut === "soumise").map((v) => {
            const o = f.annonces.find((x) => x.id === v.annonce_id);
            return {
              id: v.id, type: v.type, type_piece: v.type_piece ?? null, fichiers: v.fichiers, note: v.note, cree_le: v.cree_le,
              compte: fiche(f.profils.get(String(v.profil_id))!),
              annonce: o ? { id: o.id, titre: o.titre, reference: o.reference, statut: o.statut, en_ligne: enLigne(o),
                commune: nom(Number(o.commune_id), f.lieux.communes), type_bien: o.type_bien } : null,
              agence: f.agences.find((x) => x.id === v.agence_id)?.nom ?? null,
            };
          }));
        case "traiter_verification": {
          const v = f.verifications.find((x) => x.id === corps?.verification);
          if (!v || v.statut !== "soumise") return refus("Cette demande a déjà été traitée.");
          const p = f.profils.get(String(v.profil_id))!;
          const ag = f.agences.find((x) => x.id === v.agence_id);
          const o = f.annonces.find((x) => x.id === v.annonce_id);
          const quoi = v.type === "identite" ? "Votre identité" : v.type === "agence" ? `Votre agence « ${ag?.nom ?? ""} »` : `Votre bien « ${o?.titre ?? ""} »`;
          const fichiers = v.fichiers as Ligne[];
          let garder = false;
          if (corps?.decision === "valider") {
            const num = String(corps?.numero ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
            const fin = String(corps?.expire_le ?? "");
            if (v.type === "identite") {
              if (num.length < 5 || num.length > 20) return refus("Notez le numéro de la pièce (5 à 20 lettres ou chiffres) : il sert en cas de plainte.");
              if (!fin || fin <= new Date().toISOString().slice(0, 10)) return refus("Notez la date de fin de validité de la pièce : une pièce expirée se refuse.");
              const autre = f.verifications.find((x) => x.type === "identite" && x.statut === "validee" && x.numero_piece === num
                && x.type_piece === v.type_piece && x.profil_id !== v.profil_id && !f.profils.get(String(x.profil_id))?.suspendu_le);
              if (autre) return refus(`Cette pièce a déjà servi à vérifier le compte de ${nomDe(f.profils.get(String(autre.profil_id)) ?? {})} : refusez la demande, ou suspendez d'abord l'autre compte.`);
              Object.assign(p, { identite_verifiee_le: new Date().toISOString(), identite_expire_le: fin });
              Object.assign(v, { numero_piece: num, piece_expire_le: fin, titulaire: { prenom: p.prenom, nom: p.nom,
                email: f.comptes.find((c) => c.id === p.id)?.email ?? null, telephone: p.telephone ?? null } });
              garder = true;
            }
            else if (v.type === "agence" && ag) Object.assign(ag, { verifiee: true, logo: fichiers.find((x) => x.piece === "logo")?.chemin ?? ag.logo ?? null });
            else if (o) o.verifiee = true;
            Object.assign(v, { statut: "validee", traitee_le: new Date().toISOString() });
            action("verification_validee", nomDe(p), garder ? `${quoi} : ${String(v.type_piece).toUpperCase()} n° ${v.numero_piece}` : quoi);
          } else {
            if (motif.length < 5) return refus("Écrivez le motif : la personne le recevra par e-mail.");
            Object.assign(v, { statut: "refusee", motif, traitee_le: new Date().toISOString() });
            action("verification_refusee", nomDe(p), `${quoi} : ${motif}`);
          }
          return json(garder ? [] : fichiers.filter((x) => x.dossier === "documents").map((x) => x.chemin));
        }
        case "admin_pieces_conservees": {
          const t = String(corps?.texte ?? "").toLowerCase();
          return json(f.verifications.filter((v) => v.type === "identite" && v.statut === "validee").filter((v) => {
            const ti = (v.titulaire ?? {}) as Ligne;
            return !t || `${ti.prenom} ${ti.nom} ${ti.email} ${ti.telephone} ${v.numero_piece}`.toLowerCase().includes(t);
          }).map((v) => {
            const p = f.profils.get(String(v.profil_id));
            return { id: v.id, compte: p ? p.id : null, compte_supprime: !p, titulaire: v.titulaire ?? null, nom_actuel: p ? nomDe(p) : null,
              type_piece: v.type_piece, numero_piece: v.numero_piece ?? null, piece_expire_le: v.piece_expire_le ?? null, validee_le: v.traitee_le,
              conserver_jusqu_au: null, badge: !!p && identiteValide(p), consultations: f.moderations.filter((m) => m.decision === "piece_consultee" && m.verification === v.id).length };
          }));
        }
        case "consulter_pieces": {
          const v = f.verifications.find((x) => x.id === corps?.verification && x.type === "identite" && x.statut === "validee");
          if (!v) return refus("Pièce introuvable, ou déjà supprimée.");
          if (motif.length < 5) return refus("Écrivez le motif (la plainte reçue) : il est noté au journal.");
          const ti = (v.titulaire ?? {}) as Ligne;
          action("piece_consultee", nomDe(ti), motif);
          f.moderations[f.moderations.length - 1].verification = v.id;
          return json((v.fichiers as Ligne[]).filter((x) => x.dossier === "documents"));
        }
        case "admin_numeros_partages": {
          const groupes = new Map<string, Ligne[]>();
          for (const p of f.profils.values()) {
            const n = numeroCompare(p.telephone);
            if (n) groupes.set(n, [...(groupes.get(n) ?? []), p]);
          }
          return json([...groupes.values()].filter((g) => g.length > 1).map((g) => ({ numero: g[0].telephone, comptes: g.map(fiche) })));
        }
        case "liberer_numero":
          if (!cible) return refus("Compte introuvable.");
          if (!cible.telephone) return refus("Ce compte n'a pas de numéro.");
          if (motif.length < 5) return refus("Écrivez le motif : la personne le recevra par e-mail.");
          action("numero_libere", nomDe(cible), `${cible.telephone} : ${motif}`, cible.id);
          cible.telephone = null;
          return route.fulfill({ status: 204 });
        case "traiter_signalements":
          if (corps?.decision === "retirer") return moderer("retirer");
          if (!a || !enAttente().some((g) => g.annonce_id === a.id)) return refus("Plus de signalement en attente pour cette annonce.");
          for (const g of enAttente().filter((x) => x.annonce_id === a.id)) g.statut = "classe";
          journal(a, "classee", motif || null);
          return route.fulfill({ status: 204 });
      }
    }

    // ── Mesure d'audience (pages vues, recherches, pages introuvables) : la demande est notée dans f.demandes ──
    if (req.method() === "POST" && ["/rest/v1/rpc/noter_page", "/rest/v1/rpc/noter_recherche", "/rest/v1/rpc/noter_introuvable"].includes(url.pathname)) {
      return route.fulfill({ status: 204 });
    }

    // ── Statistiques de l'annonceur (les chiffres eux-mêmes : tests/base.spec.ts) ──
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/statistiques_annonceur") {
      if (!moi) return json({ code: "42501", message: "Connectez-vous pour voir vos statistiques." }, 401);
      const jours = Number(corps?.jours ?? 30);
      const fin = new Date().toISOString().slice(0, 10);
      const jour = (i: number) => new Date(Date.parse(fin) - (jours - 1 - i) * 86_400_000).toISOString().slice(0, 10);
      const zero = { vues: 0, numeros: 0, appels: 0, whatsapp: 0, emails: 0, partages: 0, messages: 0, visites: 0, rappels: 0, favoris: 0, alertes: 0 };
      return json(f.statistiques?.(jours) ?? {
        jours, du: jour(0), au: fin, totaux: zero, avant: zero,
        par_jour: Array.from({ length: jours }, (_, i) => ({ jour: jour(i), vues: 0, contacts: 0 })), annonces: [],
      });
    }
    if (req.method() === "POST" && ["/rest/v1/rpc/alerte_par_jeton", "/rest/v1/rpc/arreter_alerte"].includes(url.pathname)) {
      const jeton = String(corps?.jeton ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(jeton)) return json({ code: "22P02", message: `invalid input syntax for type uuid: "${jeton}"` }, 400);
      const a = f.alertes.find((x) => x.jeton === jeton);
      if (url.pathname.endsWith("alerte_par_jeton")) return json(a ? { nom: a.nom, active: a.active, adresse: a.adresse } : null);
      if (a) a.active = false;
      return json(!!a);
    }

    // ── Tables : annonces, photos, lieux ──
    const table = url.pathname.match(/^\/rest\/v1\/(annonces|photos_annonce|villes|communes|quartiers|agences)$/)?.[1];
    const unSeul = (req.headers()["accept"] ?? "").includes("vnd.pgrst.object");
    const repondre = (lignes: Ligne[], statut = 200) => {
      const sortie = table === "annonces" ? lignes.map(enrichir) : lignes;
      if (unSeul && sortie.length !== 1) return json({ code: "PGRST116", message: "Cannot coerce the result to a single JSON object" }, 406);
      return json(unSeul ? sortie[0] : sortie, statut);
    };
    const visible = (a: Ligne) => a.auteur_id === moi?.id || a.statut === "publiee";
    // Comme PostgREST : sans « return=representation », une écriture ne renvoie rien
    const representation = (req.headers()["prefer"] ?? "").includes("return=representation");
    const ecrit = (lignes: Ligne[], statut: number) => (representation ? repondre(lignes, statut) : route.fulfill({ status: statut === 200 ? 204 : statut }));
    const annonceDe = (p: Ligne) => f.annonces.find((a) => a.id === p.annonce_id);
    const aMoi = (a: Ligne | undefined) => !!a && !!moi && a.auteur_id === moi.id;
    const maintenant = () => new Date().toISOString();
    if (table === "villes" || table === "communes" || table === "quartiers") return repondre(filtrer(f.lieux[table], url.searchParams));
    if (table === "agences") return repondre(filtrer(f.agences, url.searchParams));
    if (table === "annonces") {
      if (req.method() === "GET") {
        // Comme la vraie base : ni coordonnées ni position exacte lisibles dans la table (pas de « * ») ;
        // ses annonces complètes se lisent par la fonction mes_annonces
        const colonnes = url.searchParams.get("select") ?? "*";
        if (/(^|,)\*|contact_(nom|telephone|email)|latitude|longitude/.test(colonnes)) {
          return json({ code: "42501", message: "permission denied for table annonces" }, 403);
        }
        return repondre(filtrer(f.annonces.filter(visible), url.searchParams));
      }
      if (!moi) return route.fulfill(erreur(401, "no_authorization", "Unauthorized"));
      if (req.method() === "POST") return ecrit([f.annonce(moi.id, { ...corps, auteur_id: moi.id })], 201);
      const lignes = filtrer(f.annonces.filter(aMoi), url.searchParams);
      if (req.method() === "PATCH") {
        for (const a of lignes) {
          const avant = { ...a };
          Object.assign(a, corps, { modifie_le: maintenant() });
          // Annonce en ligne qui change beaucoup : nouvelle vérification (comme annonces_controler)
          const gros = ["transaction", "type_bien", "commune_id", "quartier_id", "quartier_texte"].some((k) => a[k] !== avant[k]) ||
            Math.abs(Number(a.prix) - Number(avant.prix)) * 5 > Number(avant.prix);
          if (avant.statut === "publiee" && a.statut === "publiee" && gros) a.statut = "en_attente";
        }
        return ecrit(lignes, 200);
      }
      if (req.method() === "DELETE") {
        const ids = new Set(lignes.map((a) => a.id));
        // trace de 30 jours (sauf brouillons) : supprimer puis republier le même bien se voit
        for (const a of lignes.filter((x) => x.statut !== "brouillon")) {
          f.effacees.push({ id: a.id, auteur_id: a.auteur_id, reference: a.reference, titre: a.titre, statut: a.statut, efface_le: maintenant(),
            bien: Object.fromEntries(["type_bien", "transaction", "commune_id", "quartier_id", "quartier_texte", "prix", "loyer_par", "pieces", "surface", "etage"]
              .map((k) => [k, a[k] ?? null])),
            empreintes: f.photos.filter((p) => p.annonce_id === a.id && p.empreinte).map((p) => p.empreinte) });
        }
        f.annonces.splice(0, f.annonces.length, ...f.annonces.filter((a) => !ids.has(a.id)));
        f.photos.splice(0, f.photos.length, ...f.photos.filter((p) => !ids.has(p.annonce_id)));
        return ecrit(lignes, 200);
      }
    }
    if (table === "photos_annonce") {
      if (req.method() === "GET") return repondre(filtrer(f.photos.filter((p) => { const a = annonceDe(p); return !!a && visible(a); }), url.searchParams));
      if (req.method() === "POST") {
        const a = f.annonces.find((x) => x.id === corps?.annonce_id);
        // l'équipe ajoute les photos de l'agent (« Bien visité ») ; elles viennent en plus des 20
        const parAgent = equipeConfirmee && !!corps?.par_agent;
        if (!aMoi(a) && !(equipeConfirmee && a)) return json({ code: "42501", message: "new row violates row-level security policy for table \"photos_annonce\"" }, 403);
        if (!parAgent && f.photos.filter((p) => p.annonce_id === a!.id && !p.par_agent).length >= 20) return json({ code: "23514", message: "20 photos au plus par annonce." }, 400);
        const p = { id: crypto.randomUUID(), cree_le: maintenant(), ...corps, par_agent: parAgent };
        f.photos.push(p);
        if (a!.statut === "publiee" && !equipeConfirmee) a!.statut = "en_attente";
        return repondre([p], 201);
      }
      const lignes = filtrer(f.photos.filter((p) => aMoi(annonceDe(p))), url.searchParams);
      if (req.method() === "PATCH") {
        lignes.forEach((p) => Object.assign(p, corps));
        return repondre(lignes);
      }
      if (req.method() === "DELETE") {
        const ids = new Set(lignes.map((p) => p.id));
        // une photo de l'agent supprimée par l'annonceur : le badge « Bien visité » tombe
        for (const ph of lignes.filter((x) => x.par_agent)) {
          const a = annonceDe(ph);
          if (a) a.bien_visite_le = null;
        }
        f.photos.splice(0, f.photos.length, ...f.photos.filter((p) => !ids.has(p.id)));
        return repondre(lignes);
      }
    }
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/renouveler_annonce") {
      const a = f.annonces.find((x) => x.id === corps?.annonce);
      const bientot = a?.expire_le && new Date(a.expire_le as string).getTime() < Date.now() + 15 * 86_400_000;
      if (!aMoi(a) || a!.statut !== "publiee" || !bientot) {
        return json({ code: "23514", message: "Cette annonce ne peut pas encore être renouvelée : c'est possible dans ses 15 derniers jours, ou une fois expirée." }, 400);
      }
      a!.expire_le = new Date(Date.now() + 90 * 86_400_000).toISOString();
      return json(a!.expire_le);
    }
    // Avant l'envoi d'une annonce : ses annonces semblables (jamais celles des autres)
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/annonces_semblables") {
      if (!moi) return json({ code: "42501", message: "Connectez-vous pour publier une annonce." }, 401);
      const empreintes = (Array.isArray(corps?.empreintes) ? corps!.empreintes as unknown[] : []).filter(empreinte).slice(0, 20);
      return json(semblables(moi.id, (corps?.bien ?? {}) as Ligne, empreintes, corps?.sauf ?? null));
    }
    // ── Offres payantes (supabase/migrations/…_offres.sql) ──
    const offreRpc = url.pathname.match(/^\/rest\/v1\/rpc\/(commencer_paiement|mon_paiement|mes_offres|utiliser_remontee|programmer_remontees|utiliser_jours_premium|admin_paiements|rembourser_paiement|statistiques_detaillees|suivi_contacts|admin_biens_visites|planifier_visite_agent|noter_visite_agent)$/)?.[1];
    if (req.method() === "POST" && offreRpc) {
      const refus = (message: string) => json({ code: "P0001", message }, 400);
      if (!moi) return json({ code: "42501", message: `permission denied for function ${offreRpc}` }, 401);
      const a = f.annonces.find((x) => x.id === corps?.annonce && x.auteur_id === moi.id);
      const pasEnLigne = "Cette annonce n'est pas en ligne : seules les annonces en ligne peuvent être remontées, passer en Premium ou être visitées.";
      const ab = abonnementDe(moi.id);
      const deja24h = "Cette annonce a déjà été remontée il y a moins de 24 heures.";
      const vue = (p: Ligne) => ({ ...p, nom: TARIFS_FAUX[String(p.offre)].nom });
      switch (offreRpc) {
        case "commencer_paiement": {
          const o = TARIFS_FAUX[String(corps?.offre)];
          const cle = String(corps?.offre);
          if (!o) return refus("Offre inconnue.");
          if (ab && (cle === "remontee" || cle === "remontees_3")) {
            return refus("Votre abonnement agence inclut des remontées : utilisez-les d'abord ; au-delà, la remontée supplémentaire coûte 500 FCFA.");
          }
          if (!ab && cle === "remontee_sup") return refus("La remontée à 500 FCFA est réservée aux agences abonnées.");
          if (cle.startsWith("agence_")) {
            const ag = agenceDe(moi.id);
            if (!ag) return refus("L'abonnement est réservé aux agences (compte rattaché à une agence par l'équipe 360Immo.ci).");
            const n = enLigneAgence(ag);
            if (n > o.annonces_max! && cle !== "agence_200") return refus(`Votre agence a ${n} annonces en ligne : choisissez une formule plus grande.`);
            if (f.abonnements.some((x) => x.agence_id === ag && x.debut > new Date().toISOString())) return refus("Le mois suivant est déjà payé.");
          } else {
            if (corps?.annonce && !a) return refus("Annonce introuvable.");
            if (!a && cle !== "remontees_3") return refus("Choisissez l'annonce.");
            if (a && !enLigneFaux(a)) return refus(pasEnLigne);
            if (a && (cle === "remontee" || cle === "remontee_sup") && attendre24h(a)) return refus(deja24h);
            if (a && cle.startsWith("bien_visite")) {
              if (a.bien_visite_le) return refus("Ce bien a déjà le badge « Bien visité ».");
              if (visiteEnCoursFaux(a)) return refus("Une visite est déjà demandée pour ce bien : l'équipe 360Immo.ci vous appelle pour fixer le rendez-vous.");
              if (offreVisiteFaux(a) !== cle) return refus(`Pour ce bien, la visite coûte ${TARIFS_FAUX[offreVisiteFaux(a)].prix} FCFA : rechargez la page.`);
            }
          }
          const p: Ligne = {
            id: crypto.randomUUID(), reference: `PAY-2026-${String(f.paiements.length + 1).padStart(5, "0")}`, profil_id: moi.id,
            offre: corps!.offre, annonce_id: a?.id ?? null, annonce: a ? { reference: a.reference, titre: a.titre } : {},
            montant: o.prix, automatique: !!corps?.automatique && corps?.offre === "remontees_3" && !!a, statut: "en_attente",
            resultat: null, erreur: null, moyen: null, cree_le: new Date().toISOString(), payee_le: null, remboursee_le: null,
          };
          f.paiements.push(p);
          return json({ id: p.id, reference: p.reference, offre: p.offre, nom: o.nom, montant: p.montant });
        }
        case "mon_paiement": {
          const p = f.paiements.find((x) => x.id === corps?.paiement && x.profil_id === moi.id);
          return json(p ? vue(p) : null);
        }
        case "mes_offres": {
          const av = avance(moi.id);
          const ag = agenceDe(moi.id);
          const t = new Date().toISOString();
          const vueAb = (x: (typeof f.abonnements)[number] | undefined) => x && ({ offre: x.offre, nom: TARIFS_FAUX[x.offre].nom, debut: x.debut,
            fin: x.fin, annonces_max: x.annonces_max, incluses: x.incluses, utilisees: x.utilisees });
          return json({
            tarifs: Object.entries(TARIFS_FAUX).map(([cle, o], i) => ({ cle, nom: o.nom, prix: o.prix, ordre: i + 1,
              remontees: o.remontees ?? (cle === "remontees_3" ? 3 : cle.startsWith("remontee") ? 1 : 0), jours_premium: cle === "premium_30" ? 30 : 0,
              annonces_max: o.annonces_max ?? null })),
            abonnement: ag ? {
              agence: f.agences.find((x) => x.id === ag)?.nom ?? "Agence", annonces_en_ligne: enLigneAgence(ag),
              en_cours: vueAb(f.abonnements.find((x) => x.agence_id === ag && x.debut <= t && x.fin > t)) ?? null,
              suivant: vueAb(f.abonnements.find((x) => x.agence_id === ag && x.debut > t)) ?? null,
              termine_le: f.abonnements.filter((x) => x.agence_id === ag && x.fin <= t).map((x) => x.fin).sort().at(-1) ?? null,
            } : null,
            visites: f.visitesAgent.filter((v) => v.profil_id === moi.id).reverse(),
            remontees: av.reduce((n, c) => n + c.restantes, 0),
            remontees_fin: av.map((c) => c.expire_le).sort()[0] ?? null,
            jours_premium: f.joursPremium.filter((c) => c.profil_id === moi.id).reduce((n, c) => n + c.jours, 0),
            programmees: f.programmees.filter((x) => x.profil_id === moi.id).map(({ annonce, prochaine, tous_les }) => ({ annonce, prochaine, tous_les })),
            paiements: f.paiements.filter((p) => p.profil_id === moi.id).reverse().map(vue),
          });
        }
        case "utiliser_remontee": {
          if (!a) return refus("Annonce introuvable.");
          if (!enLigneFaux(a)) return refus(pasEnLigne);
          if (attendre24h(a)) return refus(deja24h);
          // celles de l'abonnement d'abord, puis celles payées d'avance
          if (ab && ab.utilisees < ab.incluses) ab.utilisees += 1;
          else if (!prendreAvance(moi.id)) {
            return refus(ab ? "Les remontées incluses dans votre abonnement sont toutes utilisées ce mois-ci : la remontée supplémentaire coûte 500 FCFA."
              : "Vous n'avez plus de remontée d'avance : achetez une remontée ou un pack.");
          }
          a.remontee_le = new Date().toISOString();
          return json({ restantes: avance(moi.id).reduce((n, c) => n + c.restantes, 0), incluses: ab ? ab.incluses - ab.utilisees : null });
        }
        case "programmer_remontees": {
          if (!a) return refus("Annonce introuvable.");
          const jours = ab ? Math.min(30, Math.max(1, Number(corps?.tous_les ?? 3))) : 3;
          f.programmees = f.programmees.filter((x) => x.annonce !== a.id);
          if (corps?.actif) f.programmees.push({ annonce: String(a.id), profil_id: moi.id, prochaine: new Date(Date.now() + jours * JOUR).toISOString(), tous_les: jours });
          return json(null);
        }
        case "statistiques_detaillees":
        case "suivi_contacts": {
          if (!ab) return refus(offreRpc === "suivi_contacts" ? "Le suivi des contacts vient avec l'abonnement agence." : "Les statistiques détaillées viennent avec l'abonnement agence.");
          return json(offreRpc === "suivi_contacts"
            ? f.suiviContacts ?? { jours: Number(corps?.jours ?? 30), contacts: [], gestes: [] }
            : f.sourcesVues ?? { jours: Number(corps?.jours ?? 30), du: "2026-10-01", au: "2026-10-20", sources: [], annonces: {} });
        }
        case "admin_biens_visites": {
          if (!equipeConfirmee) return json({ code: "P0001", message: "Réservé à l'équipe 360Immo.ci." }, 400);
          return json({
            a_planifier: f.visitesAgent.filter((v) => v.statut === "a_planifier").length,
            planifiees: f.visitesAgent.filter((v) => v.statut === "planifiee").length,
            badges: f.annonces.filter((x) => x.bien_visite_le && enLigneFaux(x)).length,
            visites: f.visitesAgent.map((v) => {
              const an = f.annonces.find((x) => x.id === v.annonce_id);
              const pr = f.profils.get(String(v.profil_id));
              const pa = f.paiements.find((x) => x.id === v.paiement_id);
              return { ...v, nom: TARIFS_FAUX[String(v.offre)].nom,
                paiement: pa ? { id: pa.id, reference: pa.reference, statut: pa.statut } : null,
                annonce: an ? { id: an.id, reference: an.reference, titre: an.titre, type_nom: "Appartement", ville: "Abidjan", commune: "Cocody",
                  quartier: an.quartier_texte ?? null, adresse: an.adresse ?? null, surface: an.surface ?? null, statut: an.statut, en_ligne: enLigneFaux(an),
                  bien_visite_le: an.bien_visite_le ?? null, photo: null,
                  photos: f.photos.filter((ph) => ph.annonce_id === an.id && !ph.par_agent).length,
                  photos_agent: f.photos.filter((ph) => ph.annonce_id === an.id && ph.par_agent).length } : v.annonce,
                compte: pr ? { id: pr.id, nom: `${pr.prenom} ${pr.nom}`.trim(), telephone: pr.telephone ?? null,
                  email: f.comptes.find((c) => c.id === pr.id)?.email ?? null } : null };
            }),
          });
        }
        case "planifier_visite_agent": {
          if (!equipeConfirmee) return json({ code: "P0001", message: "Réservé à l'équipe 360Immo.ci." }, 400);
          if (!corps?.rendez_vous) return refus("Choisissez la date et l'heure du rendez-vous.");
          if (!String(corps?.agent ?? "").trim()) return refus("Indiquez le nom de l'agent qui fera la visite.");
          const v = f.visitesAgent.find((x) => x.id === corps?.visite && ["a_planifier", "planifiee"].includes(String(x.statut)));
          if (!v) return refus("Cette visite n'est plus à planifier.");
          Object.assign(v, { statut: "planifiee", rendez_vous: corps.rendez_vous, agent: String(corps.agent).trim(), modifie_le: new Date().toISOString() });
          return json(null);
        }
        case "noter_visite_agent": {
          if (!equipeConfirmee) return json({ code: "P0001", message: "Réservé à l'équipe 360Immo.ci." }, 400);
          const v = f.visitesAgent.find((x) => x.id === corps?.visite);
          if (!v || !["a_planifier", "planifiee"].includes(String(v.statut))) return refus("Cette visite est déjà notée (ou annulée).");
          const texte = String(corps?.compte_rendu ?? "").trim();
          if (corps?.resultat === "visitee") {
            const papiers = (corps?.papiers as string[] | undefined) ?? [];
            if (!papiers.length) return refus("Cochez les papiers dont l'agent a vu l'original.");
            if (!f.photos.some((ph) => ph.annonce_id === v.annonce_id && ph.par_agent)) return refus("Ajoutez d'abord les photos prises par l'agent.");
            Object.assign(v, { statut: "visitee", visitee_le: new Date().toISOString(), papiers, compte_rendu: texte || null, modifie_le: new Date().toISOString() });
            const an = f.annonces.find((x) => x.id === v.annonce_id);
            if (an) an.bien_visite_le = new Date().toISOString();
            return json(null);
          }
          if (texte.length < 5) return refus("Écrivez pourquoi la visite n'a pas pu se faire.");
          Object.assign(v, { statut: "impossible", compte_rendu: texte, modifie_le: new Date().toISOString() });
          return json(null);
        }
        case "utiliser_jours_premium": {
          if (!a) return refus("Annonce introuvable.");
          if (!enLigneFaux(a)) return refus(pasEnLigne);
          const jours = f.joursPremium.filter((c) => c.profil_id === moi.id).reduce((n, c) => n + c.jours, 0);
          if (!jours) return refus("Vous n'avez pas de jours Premium gardés.");
          f.joursPremium = f.joursPremium.filter((c) => c.profil_id !== moi.id);
          ajouterPremiumFaux(a, jours);
          return json(a.premium_jusquau);
        }
        case "admin_paiements": {
          if (!equipeConfirmee) return json({ code: "P0001", message: "Réservé à l'équipe 360Immo.ci." }, 400);
          const payes = f.paiements.filter((p) => p.statut === "payee");
          const parOffre: Record<string, { nombre: number; montant: number }> = {};
          for (const p of payes) {
            const x = (parOffre[String(p.offre)] ??= { nombre: 0, montant: 0 });
            x.nombre += 1;
            x.montant += Number(p.montant);
          }
          return json({
            jours: Number(corps?.jours ?? 30), encaisse: payes.reduce((n, p) => n + Number(p.montant), 0), nombre: payes.length,
            rembourse: f.paiements.filter((p) => p.statut === "remboursee").reduce((n, p) => n + Number(p.montant), 0),
            echoues: f.paiements.filter((p) => p.statut === "echouee").length,
            en_attente: f.paiements.filter((p) => p.statut === "en_attente").length, par_offre: parOffre,
            paiements: f.paiements.filter((p) => p.statut !== "en_attente").reverse().map((p) => {
              const pr = f.profils.get(String(p.profil_id));
              return { ...vue(p), fournisseur: "simulation", transaction: "SIMULATION-1", motif_remboursement: p.motif_remboursement ?? null,
                compte: pr ? { id: pr.id, nom: `${pr.prenom} ${pr.nom}`.trim(), telephone: pr.telephone ?? null,
                  email: f.comptes.find((c) => c.id === pr.id)?.email ?? null } : null };
            }),
          });
        }
        case "rembourser_paiement": {
          if (!equipeConfirmee) return json({ code: "P0001", message: "Réservé à l'équipe 360Immo.ci." }, 400);
          if (String(corps?.motif ?? "").trim().length < 5) return refus("Indiquez le motif du remboursement.");
          const p = f.paiements.find((x) => x.id === corps?.paiement);
          if (!p || p.statut !== "payee") return refus("Seul un paiement reçu peut être remboursé.");
          Object.assign(p, { statut: "remboursee", remboursee_le: new Date().toISOString(), motif_remboursement: String(corps!.motif).trim() });
          return json(null);
        }
      }
    }
    // Ses annonces, complètes (coordonnées comprises) : seulement les siennes
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/mes_annonces") {
      if (!moi) return json({ code: "42501", message: "permission denied for function mes_annonces" }, 401);
      return json(filtrer(f.annonces.filter(aMoi), url.searchParams).map(enrichir));
    }
    // Vitrine d'un compte de ce test (les autres : la fausse base avec les annonces d'exemple)
    if (req.method() === "POST" && url.pathname === "/rest/v1/rpc/vitrine") {
      const p = [...f.profils.values()].find((x) => x.code_vitrine === corps?.code);
      if (p) {
        const prenom = String(p.prenom ?? "").trim();
        const initiale = String(p.nom ?? "").trim().charAt(0).toUpperCase();
        const enLigne = f.annonces.filter((a) => a.auteur_id === p.id && a.statut === "publiee" &&
          (!a.expire_le || new Date(a.expire_le as string).getTime() > Date.now()));
        return json({
          code: p.code_vitrine, nom: prenom ? (initiale ? `${prenom} ${initiale}.` : prenom) : "Annonceur",
          agence: false, verifiee: identiteValide(p), membre_depuis: p.cree_le, total: enLigne.length,
        });
      }
    }
    // « Afficher le numéro » d'un compte connecté : la vraie base compte pour le compte ; ici, la fausse base le reçoit
    // comme le serveur du site (clé secrète des tests, comme app/api/numero), le compte tenant lieu de connexion
    if (url.pathname === "/rest/v1/rpc/afficher_numero") {
      return route.continue({
        headers: { ...req.headers(), apikey: "sb_secret_tests", authorization: "Bearer sb_secret_tests" },
        postData: JSON.stringify({ ...(corps ?? {}), adresse: `compte-${moi?.id ?? "inconnu"}` }),
      });
    }
    // Autres fonctions (vues…) : la fausse base avec les annonces d'exemple
    if (url.pathname.startsWith("/rest/v1/rpc/")) return route.fallback();
    return route.fulfill(erreur(404, "not_found", `Pas prévu dans la fausse base : ${req.method()} ${url.pathname}`));
  });
  return f;
}
