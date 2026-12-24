// Base de données (supabase/migrations) : données, règles des biens, droits d'accès.
// Les tests tournent sur une vraie base PostgreSQL (PGlite), sans Supabase ni Docker.
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { expect, test } from "@playwright/test";
import { FICHIER_REFERENCES, sqlReferences } from "../supabase/references";
import { annonceType, creerAnnonce, en, inscrire, lieu, nouvelleBase } from "./base/outils-base";

test.describe.configure({ mode: "serial" });
test.beforeEach(() => test.skip(test.info().project.name !== "ordinateur", "une seule fois"));

let db: PGlite;
let awa: string, koffi: string, admin: string;

test.beforeAll(async () => {
  if (test.info().project.name !== "ordinateur") return; // une seule fois
  test.setTimeout(120_000);
  db = await nouvelleBase();
  awa = await inscrire(db, { prenom: "Awa", nom: "Koné", telephone: "+225 07 48 32 11 90" });
  koffi = await inscrire(db, { prenom: "Koffi", nom: "Yao" });
  admin = await inscrire(db, { prenom: "Équipe", nom: "360Immo.ci" }, "admin");
});
test.afterAll(async () => {
  await db?.close();
});

const lignes = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  (await db.query<T>(sql, params)).rows;

/**
 * « Afficher le numéro » pour un visiteur sans compte, comme le serveur du site (clé secrète, app/api/numero).
 * Une connexion nouvelle à chaque appel, sauf si on la donne (limites : test « Afficher le numéro »).
 */
async function numeroVisiteur<T = Record<string, unknown> | null>(annonce: unknown, connexion = `essai-${crypto.randomUUID()}`): Promise<T> {
  await db.exec("set role service_role");
  try {
    return (await lignes<{ c: T }>("select public.afficher_numero($1, $2) as c", [annonce, connexion]))[0].c;
  } finally {
    await db.exec("reset role");
  }
}

test("Toutes les tables sont protégées (règles d'accès actives)", async () => {
  const ouvertes = await lignes<{ tablename: string }>(
    "select tablename from pg_tables where schemaname = 'public' and not rowsecurity",
  );
  expect(ouvertes).toEqual([]);
});

test("Fonctions à pleins droits (security definer) : seules celles prévues sont appelables depuis le site", async () => {
  // Supabase donne d'office le droit d'appeler une nouvelle fonction aux visiteurs et aux comptes : chaque ajout se décide ici
  const appelables = async (role: string) => (await lignes<{ f: string }>(
    `select p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
        and has_function_privilege($1, p.oid, 'execute') order by 1`, [role])).map((x) => x.f);
  // pour tous (visiteurs compris) ; les fonctions de l'équipe vérifient elles-mêmes le compte (exiger_admin)
  const publiques = ["admin_a_verifier", "admin_agences", "admin_chercher_comptes", "admin_demandes_agence", "admin_equipe",
    "admin_journal", "admin_signalements", "admin_tableau", "admin_verifications", "agences_partenaires", "alerte_par_jeton",
    "annonceur_public", "arreter_alerte", "blog_article", "blog_articles", "cartes_annonces", "changer_acces_admin", "communes_avec_prix", "compte_admin",
    "compte_suspendu", "compter_vue", "creneaux_pris", "demander_verification", "estimer_bien", "exiger_admin", "groupe_annonceur", "inscription_possible", "logo_annonceur",
    "mes_verifications", "moderer_annonce", "modifier_agence", "nom_agence_annonce", "noter_action", "noter_introuvable", "noter_page", "noter_recherche",
    "page_site", "pages_publiees", "prix_commune", "prix_communes",
    "reactiver_compte", "refuser_agence", "signaler_annonce", "statistiques_annonceur", "suspendre_compte", "traiter_signalements",
    "valider_agence", "vitrine"];
  const comptes = ["admin_articles", "admin_audience", "admin_biens_visites", "afficher_numero", "admin_contacts", "admin_numeros_partages", "admin_pages", "admin_paiements", "admin_pieces_conservees", "annonces_semblables",
    "commencer_paiement", "compteurs", "consulter_pieces", "document_dans_une_demande",
    "document_ouvert_a_l_equipe", "enregistrer_article", "enregistrer_page", "liberer_numero", "marquer_avis_vus", "mes_annonces", "mes_conversations", "mes_offres", "mes_rappels", "mes_visites", "mon_paiement", "noter_visite_agent", "piece_a_conserver", "planifier_visite_agent",
    "programmer_remontees", "publier_article", "publier_page", "rembourser_paiement", "renouveler_annonce", "repondre_contact", "repondre_visite", "statistiques_detaillees", "suivi_contacts", "supprimer_article", "traiter_contact", "traiter_rappel", "traiter_verification",
    "utiliser_jours_premium", "utiliser_remontee"];
  expect(await appelables("anon")).toEqual(publiques);
  expect(await appelables("authenticated")).toEqual([...publiques, ...comptes].sort());
  // jamais depuis le site : e-mails, journal, fiche d'un compte, envoi des e-mails et ménage du matin, formulaire Contact
  // (après le contrôle anti-robot du serveur, app/api/contact) : clé secrète
  for (const interne of ["envoyer_contact", "contact_annonce", "prevenir_compte", "prevenir_equipe", "demandes_equipe", "avis_compte", "noter_action_equipe", "fiche_compte", "notifications_a_envoyer", "documents_a_supprimer",
    "semblables", "photos_ailleurs", "annonces_marche", "relever_prix", "effacer_vieux_emails", "noter_tache", "etat_surveillance",
    // offres payantes : seul le serveur du site confirme un paiement (après l'agrégateur) ; tâche du matin
    "paiement_a_payer", "confirmer_paiement", "echec_paiement", "appliquer_offre", "faire_remontee", "ajouter_premium",
    "prendre_credit_remontee", "taches_offres", "noter_session_paiement", "paiements_a_verifier",
    // abonnements et Bien visité (étape 8b) : règles internes
    "prendre_remontee", "compte_abonne", "abonnement_agence", "annonces_en_ligne_agence"]) {
    expect(await appelables("authenticated")).not.toContain(interne);
  }
});

test("Données de référence : identiques aux listes du site", async () => {
  expect(readFileSync(FICHIER_REFERENCES, "utf8"), "fichier à regénérer : npm run base:references").toBe(sqlReferences());
  const [n] = await lignes<Record<string, number>>(`select
    (select count(*)::int from public.types_bien) as types,
    (select count(*)::int from public.villes) as villes,
    (select count(*)::int from public.communes c join public.villes v on v.id = c.ville_id where v.nom = 'Abidjan') as abidjan,
    (select count(*)::int from public.quartiers) as quartiers`);
  expect(n).toEqual({ types: 9, villes: 188, abidjan: 13, quartiers: 119 });
  expect((await lieu(db, "Abidjan", "Marcory", "Remblais")).quartier_id).not.toBeNull();
  expect(await lignes("select cle from public.types_bien order by ordre")).toEqual(
    ["appartement", "maison", "villa", "terrain", "bureau", "commerce", "immeuble", "hotel", "autres"].map((cle) => ({ cle })),
  );
});

test("Inscription : le profil est créé avec le prénom, le nom et le téléphone", async () => {
  const [p] = await lignes("select prenom, nom, telephone, role from public.profils where id = $1", [awa]);
  expect(p).toEqual({ prenom: "Awa", nom: "Koné", telephone: "+225 07 48 32 11 90", role: "particulier" });
});

test("Inscription complète : WhatsApp, second numéro, demande d'agence (qui ne donne pas le rôle d'agence)", async () => {
  const aya = await inscrire(db, {
    prenom: " Aya ", nom: "Bamba", telephone: "+225 05 11 22 33 44", whatsapp: false,
    telephone2: "+225 27 22 44 55 66", whatsapp2: true, telephone2_type: "bureau", agence: " Kamika Immobilier ",
  });
  const profil = async (id: string) => (await lignes<Record<string, unknown>>(
    `select prenom, role, telephone_whatsapp, telephone2, telephone2_whatsapp, telephone2_type, demande_agence,
            demande_agence_le is not null as date_demande from public.profils where id = $1`, [id]))[0];
  expect(await profil(aya)).toEqual({
    prenom: "Aya", role: "particulier", telephone_whatsapp: false, telephone2: "+225 27 22 44 55 66",
    telephone2_whatsapp: true, telephone2_type: "bureau", demande_agence: "Kamika Immobilier", date_demande: true,
  });
  // Par défaut : numéro principal sur WhatsApp, pas de second numéro, pas de demande d'agence
  expect(await profil(awa)).toMatchObject({ telephone_whatsapp: true, telephone2: null, demande_agence: null, date_demande: false });

  // La personne peut retirer ou refaire sa demande, mais pas se donner le rôle d'agence ni changer la date
  await en(db, aya, () => db.query("update public.profils set demande_agence = null, role = 'agence' where id = $1", [aya]));
  expect(await profil(aya)).toMatchObject({ role: "particulier", demande_agence: null, date_demande: false });
  await en(db, aya, () => db.query("update public.profils set demande_agence = 'Aya Immo' where id = $1", [aya]));
  await en(db, aya, () => db.query("update public.profils set demande_agence_le = '2020-01-01' where id = $1", [aya]));
  const [d] = await lignes<{ an: number }>("select extract(year from demande_agence_le)::int as an from public.profils where id = $1", [aya]);
  expect(d.an).toBe(new Date().getFullYear());

  // Numéro enregistré sans son indicatif : refusé
  await expect(en(db, aya, () => db.query("update public.profils set telephone = '0511223344' where id = $1", [aya])))
    .rejects.toThrow(/telephone_format/);
});

test("Annonce : enregistrée en brouillon, avec sa référence ; un appartement est toujours dans un immeuble", async () => {
  const a = await en(db, awa, async () => creerAnnonce(db, await annonceType(db)));
  expect(a).toMatchObject({ statut: "brouillon", auteur_id: awa, dans_immeuble: true, premium: false });
  expect(a.reference).toMatch(new RegExp(`^IMM-${new Date().getFullYear()}-\\d{5}$`));
  // Chambre d'hôtel : toujours meublée, à la nuit
  const h = await en(db, awa, async () =>
    creerAnnonce(db, await annonceType(db, {
      type_bien: "hotel", titre: "Chambre double au Plateau", prix: 35000, loyer_par: "nuit", caution_mois: null,
      pieces: null, chambres: null, meuble: false, etage: null, commodites: ["Air conditionné"],
    })));
  expect(h).toMatchObject({ meuble: true, loyer_par: "nuit" });
});

test("Règles des biens : une annonce incohérente est refusée, avec un message clair", async () => {
  const cas: [string, Record<string, unknown>, RegExp][] = [
    ["terrain meublé", { type_bien: "terrain", pieces: null, chambres: null, sanitaires: null, etage: null, commodites: [], meuble: true }, /Terrain.*déjà meublé/],
    ["terrain avec des pièces", { type_bien: "terrain", chambres: null, sanitaires: null, etage: null, commodites: [], meuble: false }, /Pas de nombre de pièces pour « Terrain »/],
    ["chambre d'hôtel à vendre", { type_bien: "hotel", transaction: "vente", loyer_par: null, caution_mois: null, pieces: null, chambres: null, etage: null, commodites: [] }, /ne se vend pas/],
    ["vente avec un loyer par mois", { transaction: "vente", caution_mois: null }, /loyer_selon_transaction/],
    ["location sans unité de loyer", { loyer_par: null }, /loyer_selon_transaction/],
    ["terrain loué à la journée", { type_bien: "terrain", loyer_par: "jour", pieces: null, chambres: null, sanitaires: null, etage: null, commodites: [], meuble: false }, /ne se loue pas à la journée/],
    ["3 pièces et 3 chambres", { chambres: 3 }, /chambres_selon_pieces/],
    ["villa à un étage d'immeuble", { type_bien: "villa", etage: 2 }, /Villa.*jamais dans un immeuble/],
    ["piscine sur un terrain", { type_bien: "terrain", pieces: null, chambres: null, sanitaires: null, etage: null, meuble: false, commodites: ["Piscine", "Titre foncier (ACD)"] }, /Commodités sans objet pour « Terrain » : Piscine/],
    ["studio pour une maison", { type_bien: "maison", pieces: 1, chambres: 0, studio: true, etage: null }, /Studio.*appartements/],
    ["caution sur une vente", { transaction: "vente", loyer_par: null }, /caution_en_location/],
  ];
  for (const [nom, changements, message] of cas) {
    const champs = await annonceType(db, changements);
    await expect(en(db, awa, () => creerAnnonce(db, champs)), nom).rejects.toThrow(message);
  }
  // Le lieu : quartier d'une autre commune, commune d'une autre ville
  const marcory = await lieu(db, "Abidjan", "Marcory", "Biétry");
  await expect(en(db, awa, async () => creerAnnonce(db, await annonceType(db, { quartier_id: marcory.quartier_id }))))
    .rejects.toThrow(/quartier n'est pas dans cette commune/);
  const bouake = await lieu(db, "Bouaké", "Bouaké");
  await expect(en(db, awa, async () => creerAnnonce(db, await annonceType(db, { ville_id: bouake.ville_id, quartier_id: null }))))
    .rejects.toThrow(/commune n'est pas dans cette ville/);
});

test("Droits : un visiteur ne voit que les annonces publiées ; l'auteur voit ses brouillons ; personne d'autre ne les modifie", async () => {
  const brouillon = await en(db, awa, async () => creerAnnonce(db, await annonceType(db, { titre: "Brouillon d'Awa à Cocody" })));
  const publiee = await en(db, awa, async () => creerAnnonce(db, await annonceType(db, { titre: "Annonce publiée d'Awa", statut: "en_attente" })));
  await db.query("update public.annonces set statut = 'publiee' where id = $1", [publiee.id]); // par 360Immo.ci

  const titres = async (compte: string | null) =>
    en(db, compte, async () => (await lignes<{ titre: string }>("select titre from public.annonces where id in ($1, $2) order by titre", [brouillon.id, publiee.id])).map((r) => r.titre));
  expect(await titres(null)).toEqual(["Annonce publiée d'Awa"]);
  expect(await titres(koffi)).toEqual(["Annonce publiée d'Awa"]);
  expect(await titres(awa)).toEqual(["Annonce publiée d'Awa", "Brouillon d'Awa à Cocody"]);

  // Koffi ne modifie ni ne supprime l'annonce d'Awa (aucune ligne touchée)
  const touchees = await en(db, koffi, async () => (await db.query("update public.annonces set prix = 1 where id = $1", [publiee.id])).affectedRows);
  expect(touchees).toBe(0);
  const supprimees = await en(db, koffi, async () => (await db.query("delete from public.annonces where id = $1", [publiee.id])).affectedRows);
  expect(supprimees).toBe(0);
  // Un visiteur sans compte ne publie rien
  await expect(en(db, null, async () => creerAnnonce(db, await annonceType(db)))).rejects.toThrow(/row-level security|permission denied/);
  // Personne ne publie une annonce au nom d'un autre
  await expect(en(db, koffi, async () => creerAnnonce(db, await annonceType(db, { auteur_id: awa })))).rejects.toThrow(/row-level security/);
});

test("Publication : réservée à 360Immo.ci ; Premium, vérification et vues ne se modifient pas soi-même", async () => {
  const a = await en(db, awa, async () => creerAnnonce(db, await annonceType(db, { titre: "Appartement à faire vérifier", statut: "en_attente" })));
  await expect(en(db, awa, () => db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id])))
    .rejects.toThrow(/vérifiée par 360Immo.ci avant d'être publiée/);
  await expect(en(db, awa, async () => creerAnnonce(db, await annonceType(db, { statut: "publiee" }))))
    .rejects.toThrow(/vérifiée par 360Immo.ci/);
  // Premium, vérification, vues : ignorés quand l'auteur les change
  await en(db, awa, () => db.query("update public.annonces set premium = true, verifiee = true, vues = 999, prix = 160000 where id = $1", [a.id]));
  const [apres] = await lignes("select premium, verifiee, vues, prix from public.annonces where id = $1", [a.id]);
  expect(apres).toEqual({ premium: false, verifiee: false, vues: 0, prix: 160000 });
  // Un administrateur publie : date de publication notée ; les vues se comptent
  await en(db, admin, () => db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]));
  await en(db, null, () => db.query("select public.compter_vue($1)", [a.id]));
  const [publiee] = await lignes<{ statut: string; publiee_le: Date | null; vues: number }>(
    "select statut, publiee_le, vues from public.annonces where id = $1", [a.id]);
  expect(publiee.statut).toBe("publiee");
  expect(publiee.publiee_le).not.toBeNull();
  expect(publiee.vues).toBe(1);
  // L'auteur peut encore archiver son annonce
  await en(db, awa, () => db.query("update public.annonces set statut = 'archivee' where id = $1", [a.id]));
  expect((await lignes("select statut from public.annonces where id = $1", [a.id]))[0]).toEqual({ statut: "archivee" });
});

test("Validité : publiée pour 90 jours, cachée des visiteurs une fois expirée, renouvelée par son auteur", async () => {
  const a = await en(db, awa, async () => creerAnnonce(db, await annonceType(db, { titre: "Appartement valable 90 jours", statut: "en_attente" })));
  await en(db, admin, () => db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]));
  const jours = async () => (await lignes<{ j: number }>(
    "select round(extract(epoch from expire_le - now()) / 86400)::int as j from public.annonces where id = $1", [a.id]))[0].j;
  expect(await jours()).toBe(90);
  const visible = (compte: string | null) => en(db, compte, async () => (await lignes("select id from public.annonces where id = $1", [a.id])).length === 1);
  expect(await visible(null)).toBe(true);
  // Trop tôt pour renouveler
  await expect(en(db, awa, () => db.query("select public.renouveler_annonce($1)", [a.id]))).rejects.toThrow(/15 derniers jours/);
  // Expirée : plus visible des visiteurs ni des autres comptes, toujours visible de son auteur
  await db.query("update public.annonces set expire_le = now() - interval '1 day' where id = $1", [a.id]);
  expect([await visible(null), await visible(koffi), await visible(awa)]).toEqual([false, false, true]);
  // Seul l'auteur la renouvelle (pour 90 jours) ; l'auteur ne change pas la date lui-même
  await expect(en(db, koffi, () => db.query("select public.renouveler_annonce($1)", [a.id]))).rejects.toThrow(/renouvelée/);
  await en(db, awa, () => db.query("update public.annonces set expire_le = now() + interval '5 years' where id = $1", [a.id]));
  expect(await jours()).toBeLessThan(0);
  await en(db, awa, () => db.query("select public.renouveler_annonce($1)", [a.id]));
  expect(await jours()).toBe(90);
  expect(await visible(null)).toBe(true);
  await expect(en(db, null, () => db.query("select public.renouveler_annonce($1)", [a.id]))).rejects.toThrow(/permission denied/);
});

test("Annonce publiée retouchée : petits changements en ligne ; gros changements ou nouvelle photo → nouvelle vérification", async () => {
  const a = await en(db, awa, async () => creerAnnonce(db, await annonceType(db, { titre: "Appartement à retoucher", statut: "en_attente", prix: 100000 })));
  const publier = () => en(db, admin, () => db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]));
  const statut = async () => (await lignes<{ statut: string }>("select statut from public.annonces where id = $1", [a.id]))[0].statut;
  const modifier = (sql: string) => en(db, awa, () => db.query(`update public.annonces set ${sql} where id = $1`, [a.id]));
  await publier();
  await modifier("description = 'Cuisine refaite, très lumineux', commodites = '{Parking}', prix = 110000"); // +10 %
  expect(await statut()).toBe("publiee");
  await modifier("prix = 140000"); // +27 %
  expect(await statut()).toBe("en_attente");
  await publier();
  const l = await lieu(db, "Abidjan", "Cocody", "Angré");
  await modifier(`quartier_id = ${l.quartier_id}`);
  expect(await statut()).toBe("en_attente");
  await publier();
  await en(db, awa, () => db.query("insert into public.photos_annonce (annonce_id, chemin, ordre) values ($1, $2, 1)", [a.id, `${a.id}/salon.webp`]));
  expect(await statut()).toBe("en_attente");
  // 20 photos au plus
  for (let i = 2; i <= 20; i++) {
    await en(db, awa, () => db.query("insert into public.photos_annonce (annonce_id, chemin, ordre) values ($1, $2, $3)", [a.id, `${a.id}/p${i}.webp`, i]));
  }
  await expect(en(db, awa, () => db.query("insert into public.photos_annonce (annonce_id, chemin, ordre) values ($1, $2, 21)", [a.id, `${a.id}/p21.webp`])))
    .rejects.toThrow(/20 photos au plus/);
});

test("Contact de l'annonce : particulier ou agence, e-mail et numéros au bon format, quartier écrit à la main", async () => {
  const a = await en(db, awa, async () => creerAnnonce(db, await annonceType(db, {
    titre: "Maison à Bouaké, quartier Air France", type_vendeur: "agence", contact_email: "contact@kamika.ci",
    contact_whatsapp: false, contact_telephone2: "+33 6 12 34 56 78", contact_telephone2_whatsapp: true,
    type_bien: "maison", etage: null, ...(await lieu(db, "Bouaké", "Bouaké")), quartier_texte: "Air France 2",
  })));
  // (Awa n'est pas une agence : « Agence » ramené à « Particulier », voir le test « Agence » sur une annonce)
  expect(a).toMatchObject({ type_vendeur: "particulier", contact_whatsapp: false, contact_telephone2_whatsapp: true, quartier_texte: "Air France 2", expire_le: null });
  for (const [champ, valeur, erreur] of [
    ["contact_email", "kamika.ci", /contact_email_format/], ["contact_telephone", "0748321190", /contact_telephone_format/],
    ["type_vendeur", "promoteur", /type_vendeur_connu/],
  ] as const) {
    await expect(en(db, awa, () => db.query(`update public.annonces set ${champ} = $2 where id = $1`, [a.id, valeur]))).rejects.toThrow(erreur);
  }
});

test("Profils : chacun ne voit que le sien et ne se donne pas le rôle d'administrateur", async () => {
  const vus = await en(db, koffi, async () => lignes<{ prenom: string }>("select prenom from public.profils"));
  expect(vus).toEqual([{ prenom: "Koffi" }]);
  expect(await en(db, null, () => lignes("select * from public.profils"))).toEqual([]);
  await en(db, koffi, () => db.query("update public.profils set role = 'admin', telephone = '+225 01 02 03 04 05' where id = $1", [koffi]));
  expect((await lignes("select role, telephone from public.profils where id = $1", [koffi]))[0])
    .toEqual({ role: "particulier", telephone: "+225 01 02 03 04 05" });
});

test("Favoris et alertes : privés", async () => {
  const [a] = await lignes<{ id: string }>("select id from public.annonces where statut = 'publiee' limit 1");
  await en(db, koffi, async () => {
    await db.query("insert into public.favoris (annonce_id) values ($1)", [a.id]);
    await db.query("insert into public.alertes (nom, criteres) values ('Appartements à Cocody', $1)", [JSON.stringify({ tx: "location", type: "appartement", q: "Cocody" })]);
  });
  expect(await en(db, koffi, () => lignes("select annonce_id from public.favoris"))).toEqual([{ annonce_id: a.id }]);
  expect(await en(db, awa, () => lignes("select * from public.favoris"))).toEqual([]);
  expect(await en(db, awa, () => lignes("select * from public.alertes"))).toEqual([]);
  expect(await en(db, koffi, () => lignes("select nom from public.alertes"))).toEqual([{ nom: "Appartements à Cocody" }]);
});

test("Messages : seulement entre la personne intéressée et l'annonceur ; un message envoyé ne change plus", async () => {
  const [a] = await lignes<{ id: string }>("select id from public.annonces where statut = 'publiee' and auteur_id = $1 limit 1", [awa]);
  const conversation = await en(db, koffi, async () => {
    const [c] = (await db.query<{ id: string; annonceur_id: string }>(
      "insert into public.conversations (annonce_id) values ($1) returning id, annonceur_id", [a.id])).rows;
    await db.query("insert into public.messages (conversation_id, contenu) values ($1, 'Bonjour, est-il toujours disponible ?')", [c.id]);
    return c;
  });
  expect(conversation.annonceur_id).toBe(awa);
  // Awa (l'annonceuse) lit et répond ; un troisième compte ne voit rien
  const intrus = await inscrire(db, { prenom: "Intrus", nom: "Curieux" });
  expect(await en(db, intrus, () => lignes("select * from public.messages"))).toEqual([]);
  await en(db, awa, async () => {
    await db.query("update public.messages set lu_le = now(), contenu = 'modifié' where conversation_id = $1", [conversation.id]);
    await db.query("insert into public.messages (conversation_id, contenu) values ($1, 'Oui, visite possible samedi.')", [conversation.id]);
  });
  const fil = await en(db, koffi, () => lignes<{ contenu: string; lu: boolean }>(
    "select contenu, lu_le is not null as lu from public.messages where conversation_id = $1 order by cree_le, contenu", [conversation.id]));
  expect(fil).toEqual([
    { contenu: "Bonjour, est-il toujours disponible ?", lu: true },
    { contenu: "Oui, visite possible samedi.", lu: false },
  ]);
  // On n'écrit pas dans la conversation des autres
  await expect(en(db, intrus, () => db.query("insert into public.messages (conversation_id, contenu) values ($1, 'spam')", [conversation.id])))
    .rejects.toThrow(/row-level security/);
});

test("Visites : demandées même sans compte pour une annonce publiée ; vues par l'annonceur seulement", async () => {
  const [a] = await lignes<{ id: string }>("select id from public.annonces where statut = 'publiee' and auteur_id = $1 limit 1", [awa]);
  await en(db, null, () => db.query(
    "insert into public.visites (annonce_id, nom, telephone, creneau) values ($1, 'Awa Traoré', '+225 05 11 22 33 44', now() + interval '2 days')", [a.id]));
  expect(await en(db, awa, () => lignes("select nom from public.visites where annonce_id = $1", [a.id]))).toEqual([{ nom: "Awa Traoré" }]);
  expect(await en(db, koffi, () => lignes("select * from public.visites where annonce_id = $1", [a.id]))).toEqual([]);
  // Pas de visite pour un brouillon
  const [b] = await lignes<{ id: string }>("select id from public.annonces where statut = 'brouillon' limit 1");
  await expect(en(db, null, () => db.query(
    "insert into public.visites (annonce_id, nom, telephone, creneau) values ($1, 'Test', '+225 01 02 03 04 05', now() + interval '1 day')", [b.id])))
    .rejects.toThrow(/n'est plus en ligne|row-level security/);
});

test("Photos : rangées sous l'annonce, ajoutées seulement par son auteur", async () => {
  const [a] = await lignes<{ id: string }>("select id from public.annonces where auteur_id = $1 limit 1", [awa]);
  const ajouter = (compte: string) => en(db, compte, () => db.query(
    "insert into storage.objects (bucket_id, name) values ('photos-annonces', $1)", [`${a.id}/${compte}.webp`]));
  await ajouter(awa);
  await expect(ajouter(koffi)).rejects.toThrow(/row-level security/);
  const [dossier] = await lignes("select public, file_size_limit from storage.buckets where id = 'photos-annonces'");
  expect(dossier).toEqual({ public: true, file_size_limit: 5242880 });
  // Retrait du fichier : par l'auteur seulement (il doit pouvoir le « voir » pour le supprimer)
  const retirer = (compte: string) => en(db, compte, () => db.query(
    "delete from storage.objects where bucket_id = 'photos-annonces' and name = $1", [`${a.id}/${awa}.webp`]));
  expect((await retirer(koffi)).affectedRows).toBe(0);
  expect(await en(db, koffi, () => lignes("select name from storage.objects where name like $1", [`${a.id}/%`]))).toEqual([]);
  expect((await retirer(awa)).affectedRows).toBe(1);
});

// ══ Étape 5 : recherche des annonces en ligne, fiche d'un bien, contact sur demande ══
type Carte = { id: string; reference: string; titre: string; photo: string | null; nb_photos: number; [cle: string]: unknown };
type Resultat = { total: number; annonces: Carte[]; par_transaction: Record<string, number>; par_type: Record<string, number> };
const R5: Record<string, Carte & Record<string, unknown>> = {};

/** Recherche comme un visiteur sans compte ; titres des annonces de ces tests (« R5 … ») */
async function chercher(criteres: Record<string, unknown>) {
  const [{ r }] = await en(db, null, () => lignes<{ r: Resultat }>("select public.rechercher_annonces($1) as r", [criteres]));
  return { ...r, titres: r.annonces.map((a) => a.titre).filter((t) => t.startsWith("R5 ")).sort() };
}
const titres = (...cles: string[]) => cles.map((k) => R5[k].titre).sort();

test("Recherche : annonces en ligne seulement, critères de la maquette, tri, pages, nombres par onglet et par type", async () => {
  const marcory = (quartier?: string) => lieu(db, "Abidjan", "Marcory", quartier);
  const texte = async (q: string) => ({ ...(await marcory()), quartier_id: null, quartier_texte: q });
  const nouvelles: [string, Record<string, unknown>, "publier" | "brouillon" | "attente" | "expiree"][] = [
    ["A1", { titre: "R5 Appartement 3 pièces Zone 4", transaction: "location", type_bien: "appartement", prix: 300000, loyer_par: "mois",
      caution_mois: 2, ...(await marcory("Zone 4")), pieces: 3, chambres: 2, sanitaires: 2, meuble: true, etage: 2, surface: 90,
      commodites: ["Piscine", "Parking"] }, "publier"],
    ["A2", { titre: "R5 Studio meublé Biétry", transaction: "location", type_bien: "appartement", prix: 25000, loyer_par: "jour",
      caution_mois: null, ...(await marcory("Biétry")), pieces: 1, studio: true, chambres: 0, sanitaires: 1, meuble: true, etage: 0,
      surface: 30, commodites: [] }, "publier"],
    ["A3", { titre: "R5 Villa 6 pièces Marcory", transaction: "vente", type_bien: "villa", prix: 250000000, loyer_par: null,
      caution_mois: null, ...(await texte("Cité Sainte-Thérèse")), pieces: 6, chambres: 5, sanitaires: 4, meuble: false,
      etage: null, surface: 400, commodites: ["Piscine", "Jardin"] }, "publier"],
    ["A4", { titre: "R5 Terrain 500 m² Marcory", transaction: "vente", type_bien: "terrain", prix: 40000000, loyer_par: null,
      caution_mois: null, ...(await marcory()), pieces: null, chambres: null, sanitaires: null, meuble: false, etage: null,
      surface: 500, commodites: ["Titre foncier (ACD)"] }, "publier"],
    ["A5", { titre: "R5 Bureau Zone 4", transaction: "location", type_bien: "bureau", prix: 12000000, loyer_par: "annee",
      caution_mois: null, ...(await marcory("Zone 4")), pieces: 4, chambres: null, sanitaires: 2, meuble: false,
      dans_immeuble: true, etage: 5, surface: 120, commodites: [] }, "publier"],
    ["A6", { titre: "R5 Chambre d'hôtel Biétry", transaction: "location", type_bien: "hotel", prix: 40000, loyer_par: "nuit",
      caution_mois: null, ...(await marcory("Biétry")), pieces: null, chambres: null, sanitaires: 1, etage: null, surface: null,
      commodites: [] }, "publier"],
    ["A7", { titre: "R5 Maison 4 pièces Korhogo", transaction: "location", type_bien: "maison", prix: 80000, loyer_par: "mois",
      ...(await lieu(db, "Korhogo", "Korhogo")), quartier_texte: "Petit-Paris", pieces: 4, chambres: 3, sanitaires: 1,
      meuble: false, etage: null, surface: 150, commodites: [] }, "publier"],
    ["A8", { titre: "R5 Brouillon à Marcory" }, "brouillon"],
    ["A9", { titre: "R5 Expirée à Marcory" }, "expiree"],
    ["A10", { titre: "R5 En vérification à Marcory" }, "attente"],
  ];
  for (const [cle, champs, suite] of nouvelles) {
    const base = await annonceType(db, { ...(await marcory("Zone 4")), contact_telephone: "+225 07 48 32 11 90" });
    const a = await en(db, awa, async () => creerAnnonce(db, { ...base, ...champs, statut: suite === "brouillon" ? "brouillon" : "en_attente" }));
    if (cle === "A1") {
      // photos ajoutées par l'équipe (une photo ajoutée par l'auteur renverrait l'annonce en vérification)
      await db.query("insert into public.photos_annonce (annonce_id, chemin, ordre) values ($1, $2, 1), ($1, $3, 0)",
        [a.id, `${a.id}/salon.webp`, `${a.id}/facade.webp`]);
    }
    if (suite === "publier" || suite === "expiree") await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    if (suite === "expiree") await db.query("update public.annonces set expire_le = now() - interval '1 day' where id = $1", [a.id]);
    R5[cle] = a as Carte & Record<string, unknown>;
  }
  // Villa publiée il y a 30 jours, terrain en Premium, appartement vérifié par un agent
  await db.query("update public.annonces set publiee_le = now() - interval '30 days' where id = $1", [R5.A3.id]);
  await db.query("update public.annonces set premium = true where id = $1", [R5.A4.id]);
  await db.query("update public.annonces set verifiee = true where id = $1", [R5.A1.id]);

  const aMarcory = { ville: "Abidjan", commune: "Marcory" };
  // En ligne seulement : ni brouillon, ni en vérification, ni expirée
  const toutes = await chercher(aMarcory);
  expect(toutes.titres).toEqual(titres("A1", "A2", "A3", "A4", "A5", "A6"));
  expect(toutes.total).toBe(6);
  // Transaction, types ; nombres des onglets (sans tenir compte de la transaction) et des types
  const achat = await chercher({ ...aMarcory, tx: "achat" });
  expect(achat.titres).toEqual(titres("A3", "A4"));
  expect(achat.par_transaction).toEqual({ vente: 2, location: 4 });
  expect(achat.par_type).toEqual({ villa: 1, terrain: 1 });
  expect((await chercher({ ...aMarcory, tx: "location" })).titres).toEqual(titres("A1", "A2", "A5", "A6"));
  expect((await chercher({ ...aMarcory, types: ["appartement"] })).titres).toEqual(titres("A1", "A2"));
  // Lieu : quartier de la liste (sans accents ni majuscules), quartier écrit à la main, recherche libre, autre ville
  expect((await chercher({ ...aMarcory, quartier: "zone 4" })).titres).toEqual(titres("A1", "A5"));
  expect((await chercher({ ...aMarcory, quartier: "Bietry" })).titres).toEqual(titres("A2", "A6"));
  expect((await chercher({ ...aMarcory, quartier: "cite sainte therese" })).titres).toEqual(titres("A3"));
  expect((await chercher({ texte: "sainte-thérèse" })).titres).toEqual(titres("A3"));
  expect((await chercher({ ville: "Korhogo", quartier: "petit paris" })).titres).toEqual(titres("A7"));
  // Location à la journée (ou à la nuit) ou au mois (ou à l'année)
  expect((await chercher({ ...aMarcory, tx: "location", duree: "jour" })).titres).toEqual(titres("A2", "A6"));
  expect((await chercher({ ...aMarcory, tx: "location", duree: "mois" })).titres).toEqual(titres("A1", "A5"));
  // Budget : loyer ramené au mois (12 000 000 par an = 1 000 000 par mois) ou à la journée
  expect((await chercher({ ...aMarcory, tx: "location", duree: "mois", max: 500000 })).titres).toEqual(titres("A1"));
  expect((await chercher({ ...aMarcory, tx: "location", duree: "mois", min: 900000 })).titres).toEqual(titres("A5"));
  expect((await chercher({ ...aMarcory, tx: "location", duree: "jour", max: 30000 })).titres).toEqual(titres("A2"));
  expect((await chercher({ ...aMarcory, tx: "achat", max: 50000000 })).titres).toEqual(titres("A4"));
  // Budget sans transaction : ignoré (un loyer et un prix de vente ne se comparent pas)
  expect((await chercher({ ...aMarcory, max: 1 })).total).toBe(6);
  // Pièces, chambres : « 5+ » = 5 ou plus ; un terrain n'a pas de pièces, sauf s'il est coché, il est écarté
  expect((await chercher({ ...aMarcory, pieces: ["studio"] })).titres).toEqual(titres("A2"));
  expect((await chercher({ ...aMarcory, pieces: ["3"] })).titres).toEqual(titres("A1"));
  expect((await chercher({ ...aMarcory, pieces: ["2", "5+"] })).titres).toEqual(titres("A3"));
  expect((await chercher({ ...aMarcory, types: ["appartement", "terrain"], pieces: ["3"] })).titres).toEqual(titres("A1", "A4"));
  expect((await chercher({ ...aMarcory, chambres: ["5+"] })).titres).toEqual(titres("A3"));
  // Salles de bain au moins ; caution au plus ; surface
  expect((await chercher({ ...aMarcory, sdb: "2" })).titres).toEqual(titres("A1", "A3", "A5"));
  expect((await chercher({ ...aMarcory, tx: "location", duree: "mois", caution: "1" })).titres).toEqual(titres("A5"));
  expect((await chercher({ ...aMarcory, smin: 100 })).titres).toEqual(titres("A3", "A4", "A5"));
  expect((await chercher({ ...aMarcory, smax: 50 })).titres).toEqual(titres("A2"));
  // Meublé (une chambre d'hôtel l'est toujours), dans un immeuble, étage
  expect((await chercher({ ...aMarcory, meuble: true })).titres).toEqual(titres("A1", "A2", "A6"));
  expect((await chercher({ ...aMarcory, immeuble: true })).titres).toEqual(titres("A1", "A2", "A5"));
  expect((await chercher({ ...aMarcory, etage: "rdc" })).titres).toEqual(titres("A2"));
  expect((await chercher({ ...aMarcory, etage: "5+" })).titres).toEqual(titres("A5"));
  // Commodités ; avec photos, récentes (7 jours), vérifiées
  expect((await chercher({ ...aMarcory, com: ["Piscine"] })).titres).toEqual(titres("A1", "A3"));
  expect((await chercher({ ...aMarcory, com: ["Titre foncier (ACD)"] })).titres).toEqual(titres("A4"));
  expect((await chercher({ ...aMarcory, photos: true })).titres).toEqual(titres("A1"));
  expect((await chercher({ ...aMarcory, recentes: true })).titres).toEqual(titres("A1", "A2", "A4", "A5", "A6"));
  expect((await chercher({ ...aMarcory, verifiees: true })).titres).toEqual(titres("A1"));
  // Tri : Premium en tête puis les plus récentes ; prix (loyer ramené au mois) ; pages
  const recentes = await chercher(aMarcory);
  expect(recentes.annonces[0].titre).toBe(R5.A4.titre);
  expect(recentes.annonces.at(-1)!.titre).toBe(R5.A3.titre);
  const parPrix = async (tri: string) => (await chercher({ ...aMarcory, tx: "location", duree: "mois", tri })).annonces.map((a) => a.titre);
  expect(await parPrix("prix_asc")).toEqual([R5.A1.titre, R5.A5.titre]);
  expect(await parPrix("prix_desc")).toEqual([R5.A5.titre, R5.A1.titre]);
  const page2 = await chercher({ ...aMarcory, par_page: 4, page: 2 });
  expect(page2.total).toBe(6);
  expect(page2.annonces).toHaveLength(2);
  // Carte d'une annonce : photo principale et nombre de photos ; ni description ni contact
  const a1 = (await chercher({ ...aMarcory, photos: true })).annonces[0];
  expect(a1).toMatchObject({ photo: `${R5.A1.id}/facade.webp`, nb_photos: 2, commune: "Marcory", quartier: "Zone 4", type_nom: "Appartement" });
  expect(Object.keys(a1)).not.toContain("description");
  expect(JSON.stringify(a1)).not.toContain("07 48 32");
});

test("Fiche d'un bien : en ligne seulement, similaires, contact sur demande, numéros cachés aux visiteurs, vues", async () => {
  const fiche = async (numero: string) =>
    (await en(db, null, () => lignes<{ f: Record<string, unknown> | null }>("select public.annonce_publique($1) as f", [numero])))[0].f;
  const a1 = (await fiche(String(R5.A1.reference).toLowerCase()))!;
  expect(a1).toMatchObject({
    titre: R5.A1.titre, type_nom: "Appartement", ville: "Abidjan", commune: "Marcory", quartier: "Zone 4",
    photos: [`${R5.A1.id}/facade.webp`, `${R5.A1.id}/salon.webp`], sanitaires_nom: "Salles de bain", surface_nom: "Surface",
    contact_nom: "Awa K.", contact_whatsapp: true, // particulier : le nom discret de sa vitrine
  });
  expect(JSON.stringify(a1)).not.toContain("07 48 32");
  for (const cle of ["A8", "A9", "A10"]) expect(await fiche(String(R5[cle].reference))).toBeNull();

  // Numéros : jamais lisibles directement par un visiteur sans compte ; donnés sur demande pour une annonce en ligne
  for (const colonne of ["contact_telephone", "contact_nom"]) {
    await expect(en(db, null, () => lignes(`select ${colonne} from public.annonces where id = $1`, [R5.A1.id])))
      .rejects.toThrow(/permission denied/);
  }
  expect(await en(db, null, () => lignes("select titre from public.annonces where id = $1", [R5.A1.id]))).toEqual([{ titre: R5.A1.titre }]);
  const contact = (cle: string) => numeroVisiteur(R5[cle].id);
  expect(await contact("A1")).toMatchObject({ nom: "Awa Koné", telephone: "+225 07 48 32 11 90", whatsapp: true, telephone2: null });
  expect(await contact("A8")).toBeNull();
  expect(await contact("A9")).toBeNull();
  // Un autre compte non plus ; l'auteur lit tout de ses annonces par mes_annonces (Mes annonces, modification)
  await expect(en(db, koffi, () => lignes("select contact_telephone from public.annonces where id = $1", [R5.A1.id])))
    .rejects.toThrow(/permission denied/);
  expect(await en(db, awa, () => lignes("select contact_telephone from public.mes_annonces() where id = $1", [R5.A1.id])))
    .toEqual([{ contact_telephone: "+225 07 48 32 11 90" }]);

  // Biens similaires : même transaction ; même type et même commune d'abord, puis le prix le plus proche
  // (les annonces des tests précédents comptent aussi : on ne regarde que celles de ce test)
  const similaires = async (nombre: number) => (await en(db, null, () =>
    lignes<{ s: Carte[] }>("select public.annonces_similaires($1, $2) as s", [R5.A1.id, nombre])))[0].s.map((a) => a.titre);
  expect((await similaires(12)).filter((t) => t.startsWith("R5 "))).toEqual([R5.A2.titre, R5.A5.titre, R5.A6.titre]);
  expect(await similaires(1)).toEqual([R5.A2.titre]);

  // Une vue de plus : compte, sans changer la date de modification ; rien sur une annonce expirée
  const etat = async (cle: string) =>
    (await lignes<{ vues: number; modifie_le: Date }>("select vues, modifie_le from public.annonces where id = $1", [R5[cle].id]))[0];
  const avant = await etat("A1");
  await en(db, null, () => db.query("select public.compter_vue($1)", [R5.A1.id]));
  const apres = await etat("A1");
  expect(apres.vues).toBe(avant.vues + 1);
  expect(apres.modifie_le).toEqual(avant.modifie_le);
  await en(db, null, () => db.query("select public.compter_vue($1)", [R5.A9.id]));
  expect((await etat("A9")).vues).toBe(0);

  // Accueil et plan du site
  const [{ c }] = await en(db, null, () => lignes<{ c: { total: number; par_ville: Record<string, number> } }>("select public.chiffres_annonces() as c"));
  expect(c.par_ville.Korhogo).toBe(1);
  expect(c.total).toBeGreaterThanOrEqual(7);
  const [{ p }] = await en(db, null, () => lignes<{ p: { reference: string }[] }>("select public.plan_du_site() as p"));
  expect(p.map((x) => x.reference)).toContain(R5.A1.reference);
  expect(p.map((x) => x.reference)).not.toContain(R5.A8.reference);
});

// ══ Vitrine de chaque annonceur ══
test("Vitrine : code propre à chaque compte, nom discret (« Awa K. ») ou nom de l'agence, filtre de la recherche", async () => {
  const code = async (compte: string) => (await lignes<{ c: string }>("select code_vitrine as c from public.profils where id = $1", [compte]))[0].c;
  const [cAwa, cKoffi] = [await code(awa), await code(koffi)];
  expect(cAwa).toMatch(/^[a-z0-9]{6}$/);
  expect(cAwa).not.toBe(cKoffi);
  // Le code ne se change pas soi-même
  await en(db, awa, () => db.query("update public.profils set code_vitrine = 'abcdef', prenom = 'Awa' where id = $1", [awa]));
  expect(await code(awa)).toBe(cAwa);

  // Les annonces en ligne disent qui les publie, sans révéler le compte
  const vue = async (id: string) => (await en(db, null, () => lignes<Record<string, unknown>>(
    "select annonceur, annonceur_nom, annonceur_agence from public.annonces_en_ligne where id = $1", [id])))[0];
  expect(await vue(String(R5.A1.id))).toEqual({ annonceur: cAwa, annonceur_nom: "Awa K.", annonceur_agence: false });

  // Recherche dans la vitrine : seulement les annonces de ce compte
  const koffiA = await en(db, koffi, async () => creerAnnonce(db, await annonceType(db, { titre: "R5 Annonce de Koffi à Riviera 2", statut: "en_attente" })));
  await db.query("update public.annonces set statut = 'publiee' where id = $1", [koffiA.id]);
  const deKoffi = await chercher({ annonceur: cKoffi });
  expect(deKoffi.annonces.map((a) => a.titre)).toEqual(["R5 Annonce de Koffi à Riviera 2"]);
  expect((await chercher({ annonceur: cAwa, ville: "Abidjan", commune: "Marcory" })).titres).toEqual(titres("A1", "A2", "A3", "A4", "A5", "A6"));

  // En-tête de la vitrine ; code inconnu : rien
  const vitrine = async (c: string) => (await en(db, null, () => lignes<{ v: Record<string, unknown> | null }>("select public.vitrine($1) as v", [c])))[0].v;
  expect(await vitrine(cKoffi.toUpperCase())).toMatchObject({ code: cKoffi, nom: "Koffi Y.", agence: false, total: 1 });
  expect(await vitrine("zzzzzz")).toBeNull();

  // Compte rattaché à une agence par 360Immo.ci : le nom de l'agence
  const [ag] = await lignes<{ id: string }>(
    "insert into public.agences (nom, slug, verifiee) values ('Yao Immobilier', 'yao-immobilier', true) returning id");
  await db.query("update public.profils set role = 'agence', agence_id = $2 where id = $1", [koffi, ag.id]);
  expect(await vitrine(cKoffi)).toMatchObject({ nom: "Yao Immobilier", agence: true, verifiee: true });
  expect(await vue(String(koffiA.id))).toMatchObject({ annonceur_nom: "Yao Immobilier", annonceur_agence: true });
  // Les profils restent privés
  expect(await en(db, null, () => lignes("select * from public.profils"))).toEqual([]);
});

test("Nom du contact : discret pour un particulier (« Awa K. »), celui de l'annonce pour une agence, complet sur demande", async () => {
  const publier = async (champs: Record<string, unknown>, auteur = awa) => {
    const a = await en(db, auteur, async () => creerAnnonce(db, await annonceType(db, { statut: "en_attente", ...champs })));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    return String(a.id);
  };
  const particulier = await publier({ titre: "R6 Studio d'Awa", contact_nom: "Autre nom" });
  // Annonce d'une agence (Koffi, rattaché à « Yao Immobilier » plus haut) : au nom de l'agence, quoi qu'on écrive
  const agence = await publier({ titre: "R6 Villa de l'agence", type_vendeur: "particulier", contact_nom: "Autre nom" }, koffi);
  const nom = async (id: string) => (await en(db, null, () => lignes<{ n: string | null }>(
    "select contact_nom as n from public.annonces_en_ligne where id = $1", [id])))[0].n;
  expect(await nom(particulier)).toBe("Awa K.");
  expect(await nom(agence)).toBe("Yao Immobilier");
  // Recherche et fiche : jamais le nom complet d'un particulier
  const cartes = (await chercher({})).annonces.filter((x) => x.titre.startsWith("R6 ")); // les plus récentes
  expect(cartes.map((x) => [x.titre, x.contact_nom])).toEqual([
    ["R6 Villa de l'agence", "Yao Immobilier"], ["R6 Studio d'Awa", "Awa K."],
  ]);
  const [{ f }] = await en(db, null, () => lignes<{ f: Record<string, unknown> }>(
    "select public.annonce_publique((select reference from public.annonces where id = $1)) as f", [particulier]));
  expect(f.contact_nom).toBe("Awa K.");
  expect(JSON.stringify(f)).not.toContain("Koné");
  // « Afficher le numéro » : le nom complet avec les numéros
  const c = await numeroVisiteur<Record<string, unknown>>(particulier);
  expect(c).toMatchObject({ nom: "Awa Koné", telephone: expect.any(String) });
});

test("Coordonnées d'une annonce : réservées à son auteur, même pour un compte connecté ; le reste reste lisible", async () => {
  const a = await en(db, awa, async () => creerAnnonce(db, await annonceType(db, {
    titre: "R7 Appartement d'Awa", statut: "en_attente", contact_nom: "Awa Koné", contact_email: "awa@exemple.ci",
    contact_telephone2: "+225 27 22 44 55 66", latitude: 5.36, longitude: -3.98,
  })));
  await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
  // Un autre compte : ce que montre la page publique, mais ni nom complet, ni numéros, ni e-mail, ni position exacte
  expect(await en(db, koffi, () => lignes("select titre, prix, type_vendeur from public.annonces where id = $1", [a.id])))
    .toEqual([{ titre: "R7 Appartement d'Awa", prix: 150000, type_vendeur: "particulier" }]);
  for (const colonne of ["contact_nom", "contact_telephone", "contact_telephone2", "contact_email", "latitude", "longitude", "*"]) {
    await expect(en(db, koffi, () => lignes(`select ${colonne} from public.annonces where id = $1`, [a.id])), colonne)
      .rejects.toThrow(/permission denied/);
  }
  // mes_annonces : seulement les siennes, complètes
  expect(await en(db, koffi, () => lignes("select id from public.mes_annonces() where id = $1", [a.id]))).toEqual([]);
  expect(await en(db, awa, () => lignes("select contact_nom, contact_email, latitude from public.mes_annonces() where id = $1", [a.id])))
    .toEqual([{ contact_nom: "Awa Koné", contact_email: "awa@exemple.ci", latitude: 5.36 }]);
  await expect(en(db, null, () => lignes("select id from public.mes_annonces()"))).rejects.toThrow(/permission denied/);
  // L'auteur modifie toujours ses coordonnées ; un autre compte ne touche à rien
  await en(db, awa, () => db.query("update public.annonces set contact_email = 'contact@awa.ci' where id = $1", [a.id]));
  expect((await lignes<{ e: string }>("select contact_email as e from public.annonces where id = $1", [a.id]))[0].e).toBe("contact@awa.ci");
  expect(await en(db, koffi, async () => (await db.query("update public.annonces set contact_email = 'x@y.ci' where id = $1", [a.id])).affectedRows)).toBe(0);
  // « Afficher le numéro » : le nom complet et les numéros d'une annonce en ligne, pour tout le monde
  const [{ c }] = await en(db, koffi, () => lignes<{ c: Record<string, unknown> }>("select public.afficher_numero($1) as c", [a.id]));
  expect(c).toMatchObject({ nom: "Awa Koné", telephone: "+225 07 48 32 11 90", telephone2: "+225 27 22 44 55 66", email: "contact@awa.ci" });
});

// ══ Étape 6 : favoris et messages ══

test("Favoris : cartes des annonces demandées, dans l'ordre ; annonce expirée avec son titre ; brouillon jamais", async () => {
  const cartes = async (ids: unknown[]) => (await en(db, null, () => lignes<{ c: Record<string, unknown>[] }>(
    "select public.cartes_annonces($1::uuid[]) as c", [ids])))[0].c;
  const c = await cartes([R5.A3.id, R5.A9.id, R5.A8.id, R5.A1.id, "00000000-0000-4000-8000-00000000dead"]);
  expect(c.map((x) => [x.titre, x.en_ligne])).toEqual([
    [R5.A3.titre, true], [R5.A9.titre, false], [R5.A1.titre, true],
  ]);
  expect(c[0]).toMatchObject({ prix: 250000000, commune: "Marcory", type_nom: "Villa" });
  expect(Object.keys(c[1]).sort()).toEqual(["en_ligne", "id", "reference", "titre"]);
  expect(JSON.stringify(c)).not.toContain("07 48 32");
  expect(await cartes([])).toEqual([]);
});

test("Messages : écrire à l'annonceur, conversations (nom discret, non lus), lecture, limite contre le démarchage", async () => {
  const jean = await inscrire(db, { prenom: "Jean", nom: "Kouassi" });
  const ecrire = (compte: string, annonce: unknown, texte: string) =>
    en(db, compte, async () => (await lignes<{ c: string }>("select public.ecrire_annonceur($1, $2) as c", [annonce, texte]))[0].c);
  const conversations = (compte: string) =>
    en(db, compte, async () => (await lignes<{ l: Record<string, unknown>[] }>("select public.mes_conversations() as l"))[0].l);
  const nonLus = (compte: string) =>
    en(db, compte, async () => (await lignes<{ n: number }>("select public.messages_non_lus() as n"))[0].n);

  // Premier message : la conversation s'ouvre ; le deuxième va dans la même
  const c1 = await ecrire(jean, R5.A1.id, "Bonjour, l'appartement est-il toujours disponible ?");
  expect(await ecrire(jean, R5.A1.id, "Je peux visiter samedi.")).toBe(c1);
  // Côté annonceuse (Awa) : le client sous un nom discret, 2 non lus
  const [chezAwa] = (await conversations(awa)).filter((x) => x.id === c1);
  expect(chezAwa).toMatchObject({
    role: "annonceur", autre: "Jean K.", non_lus: 2,
    annonce: { id: R5.A1.id, titre: R5.A1.titre, photo: `${R5.A1.id}/facade.webp`, en_ligne: true },
    dernier: { contenu: "Je peux visiter samedi.", de_moi: false },
  });
  expect(await nonLus(awa)).toBeGreaterThanOrEqual(2);
  const avant = await nonLus(awa);
  // Awa lit : plus de non lus dans cette conversation ; elle répond
  expect(await en(db, awa, async () => (await lignes<{ n: number }>("select public.marquer_lus($1) as n", [c1]))[0].n)).toBe(2);
  expect(await nonLus(awa)).toBe(avant - 2);
  await en(db, awa, () => db.query("insert into public.messages (conversation_id, contenu) values ($1, 'Oui, samedi 10 h ?')", [c1]));
  // Côté client (Jean) : l'annonceuse sous son nom de vitrine, 1 non lu
  expect(await conversations(jean)).toEqual([expect.objectContaining({
    id: c1, role: "client", autre: "Awa K.", non_lus: 1, dernier: expect.objectContaining({ contenu: "Oui, samedi 10 h ?", de_moi: false }),
  })]);
  expect(await nonLus(jean)).toBe(1);
  // Un troisième compte ne voit ni la conversation ni les messages, et ne peut pas les marquer lus
  expect(await conversations(koffi)).not.toContainEqual(expect.objectContaining({ id: c1 }));
  expect(await en(db, koffi, async () => (await lignes<{ n: number }>("select public.marquer_lus($1) as n", [c1]))[0].n)).toBe(0);
  expect(await nonLus(jean)).toBe(1);

  // Refus : sa propre annonce, une annonce plus en ligne, un message vide, sans compte
  await expect(ecrire(awa, R5.A1.id, "Moi-même")).rejects.toThrow(/C'est votre annonce/);
  await expect(ecrire(jean, R5.A9.id, "Encore là ?")).rejects.toThrow(/n'est plus en ligne/);
  await expect(ecrire(jean, R5.A8.id, "Brouillon ?")).rejects.toThrow(/n'est plus en ligne/);
  await expect(ecrire(jean, R5.A2.id, "   ")).rejects.toThrow(/messages_contenu_check/);
  await expect(en(db, null, () => lignes("select public.ecrire_annonceur($1, 'Bonjour')", [R5.A2.id]))).rejects.toThrow(/permission denied/);
  await expect(en(db, null, () => lignes("select public.mes_conversations()"))).rejects.toThrow(/permission denied/);

  // Démarchage : 20 nouvelles conversations par jour au plus
  const demarcheur = await inscrire(db, { prenom: "Marc", nom: "Démarcheur" });
  const annonces = await en(db, awa, async () => {
    const ids: string[] = [];
    for (let i = 0; i < 21; i++) ids.push(String((await creerAnnonce(db, await annonceType(db, { titre: `R6 Démarchage ${i}`, statut: "en_attente" }))).id));
    return ids;
  });
  await db.query("update public.annonces set statut = 'publiee' where id = any($1::uuid[])", [annonces]);
  for (const a of annonces.slice(0, 20)) await ecrire(demarcheur, a, "Vendez-vous ?");
  await expect(ecrire(demarcheur, annonces[20], "Vendez-vous ?")).rejects.toThrow(/beaucoup d'annonceurs aujourd'hui/);
  // … mais on peut toujours répondre dans une conversation déjà ouverte
  await ecrire(demarcheur, annonces[0], "Merci de votre réponse.");
});

test("Visites : demande sans compte, contrôles, réponses de l'annonceur, accord du demandeur, compteurs", async () => {
  const jean = await inscrire(db, { prenom: "Jean", nom: "Kouassi" });
  const demain = (heures: number) => `now() + interval '1 day' + interval '${heures} hours'`;
  const demander = (compte: string | null, annonce: unknown, telephone: string, quand = demain(2), email: string | null = null) =>
    en(db, compte, () => db.query(
      `insert into public.visites (annonce_id, nom, telephone, email, message, creneau) values ($1, ' Mariam Traoré ', $2, $3, 'Après 17 h si possible', ${quand})`,
      [annonce, telephone, email]));
  const visites = (compte: string) =>
    en(db, compte, async () => (await lignes<{ l: Record<string, unknown>[] }>("select public.mes_visites() as l"))[0].l);
  const repondre = (compte: string, visite: unknown, action: string, creneau: string | null = null, reponse: string | null = null) =>
    en(db, compte, () => db.query("select public.repondre_visite($1, $2, $3::timestamptz, $4)", [visite, action, creneau, reponse]));
  const compteurs = (compte: string) =>
    en(db, compte, async () => (await lignes<{ c: { messages: number; visites: number } }>("select public.compteurs() as c"))[0].c);

  // Sans compte : demande enregistrée ; l'annonceuse (Awa) la voit avec les coordonnées, à traiter
  await demander(null, R5.A2.id, "+225 05 44 33 22 11", demain(2), "mariam@exemple.ci");
  const avant = (await compteurs(awa)).visites;
  const recue = (await visites(awa)).find((v) => (v.annonce as { id: string }).id === R5.A2.id)!;
  expect(recue).toMatchObject({
    role: "annonceur", nom: "Mariam Traoré", telephone: "+225 05 44 33 22 11", email: "mariam@exemple.ci",
    message: "Après 17 h si possible", statut: "demandee", creneau_propose: null, avec_compte: false,
    annonce: { titre: R5.A2.titre, en_ligne: true },
  });
  expect(avant).toBeGreaterThanOrEqual(1);
  // Personne d'autre ne la voit ; sans compte, on ne relit pas les demandes
  expect(await visites(koffi)).toEqual([]);
  expect(await en(db, null, () => lignes("select * from public.visites"))).toEqual([]);

  // Contrôles : même numéro, même bien ; créneau passé ; annonce plus en ligne ; numéro mal écrit ; sa propre annonce
  await expect(demander(null, R5.A2.id, "+225 05 44 33 22 11", demain(5))).rejects.toThrow(/déjà une demande de visite en cours/);
  await expect(demander(null, R5.A3.id, "+225 05 44 33 22 12", "now() - interval '1 day'")).rejects.toThrow(/créneau à venir/);
  await expect(demander(null, R5.A9.id, "+225 05 44 33 22 13")).rejects.toThrow(/n'est plus en ligne/);
  await expect(demander(null, R5.A3.id, "0544332211")).rejects.toThrow(/visites_telephone_format/);
  await expect(demander(awa, R5.A3.id, "+225 07 48 32 11 90")).rejects.toThrow(/C'est votre annonce/);
  // 5 demandes par jour et par numéro au plus
  for (const cle of ["A1", "A3", "A4", "A5"]) await demander(null, R5[cle].id, "+225 01 01 01 01 01");
  await demander(null, R5.A6.id, "+225 01 01 01 01 01");
  await expect(demander(null, R5.A7.id, "+225 01 01 01 01 01")).rejects.toThrow(/beaucoup de visites aujourd'hui/);

  // Annonceuse : propose un autre créneau à un demandeur avec compte (Jean), qui l'accepte
  await demander(jean, R5.A7.id, "+225 05 11 22 33 44");
  const deJean = (await visites(awa)).find((v) => (v.annonce as { id: string }).id === R5.A7.id && v.avec_compte)!;
  await repondre(awa, deJean.id, "proposer", new Date(Date.now() + 3 * 86_400_000).toISOString(), "Plutôt mercredi matin ?");
  expect((await compteurs(jean)).visites).toBe(1);   // un créneau proposé attend son accord
  const chezJean = (await visites(jean)).find((v) => v.id === deJean.id)!;
  expect(chezJean).toMatchObject({ role: "demandeur", annonceur: "Awa K.", reponse: "Plutôt mercredi matin ?", nom: null, telephone: null });
  expect(chezJean.creneau_propose).not.toBeNull();
  await expect(repondre(jean, deJean.id, "confirmer")).rejects.toThrow(/n'est plus possible/);   // pas son rôle
  await repondre(jean, deJean.id, "accepter");
  const acceptee = (await visites(jean)).find((v) => v.id === deJean.id)!;
  expect(acceptee).toMatchObject({ statut: "confirmee", creneau_propose: null });
  expect(acceptee.creneau).toBe(chezJean.creneau_propose);
  expect((await compteurs(jean)).visites).toBe(0);
  // Créneau confirmé : grisé pour les visiteurs (sans rien sur les personnes)
  const [{ p }] = await en(db, null, () => lignes<{ p: string[] }>("select public.creneaux_pris($1) as p", [R5.A7.id]));
  expect(p).toEqual([acceptee.creneau]);

  // Confirmer, refuser, annuler ; un autre compte ne touche à rien ; plus de modification directe
  await repondre(awa, recue.id, "confirmer", null, "À demain !");
  expect((await visites(awa)).find((v) => v.id === recue.id)).toMatchObject({ statut: "confirmee", reponse: "À demain !" });
  await expect(repondre(koffi, recue.id, "annuler")).rejects.toThrow(/non autorisée/);
  await expect(en(db, awa, () => db.query("update public.visites set statut = 'demandee' where id = $1", [recue.id]))).rejects.toThrow(/permission denied/);
  await repondre(jean, deJean.id, "annuler");
  expect((await visites(awa)).find((v) => v.id === deJean.id)).toMatchObject({ statut: "annulee", annulee_par: "demandeur" });
  const autre = (await visites(awa)).find((v) => v.statut === "demandee")!;
  await repondre(awa, autre.id, "refuser", null, "Déjà loué, désolée.");
  expect((await visites(awa)).find((v) => v.id === autre.id)).toMatchObject({ statut: "annulee", annulee_par: "annonceur" });
  await expect(repondre(awa, autre.id, "confirmer")).rejects.toThrow(/n'est plus possible/);
  expect((await compteurs(awa)).visites).toBe(avant - 1 + 4);  // reçues sans réponse : celles des 5 demandes moins la refusée
});


test("Alertes et e-mails : file des e-mails (messages, visites), alertes, rappels de fin, envoi réservé à la clé secrète", async () => {
  type Notification = { id: string; modele: string; profil_id: string | null; email: string | null; statut: string; donnees: Record<string, unknown> };
  const file = () => lignes<Notification>("select id, modele, profil_id, email, statut, donnees from public.notifications order by cree_le, id");
  const service = async <T>(sql: string, params: unknown[] = []) => {
    await db.exec("set role service_role");
    try {
      return await lignes<T>(sql, params);
    } finally {
      await db.exec("reset role");
    }
  };
  await db.query("delete from public.notifications");
  const ama = await inscrire(db, { prenom: "Ama", nom: "Bamba" });

  // Personne d'autre que le programme d'envoi (clé secrète) ne lit la file ni ne l'utilise
  for (const compte of [null, ama]) {
    await expect(en(db, compte, () => lignes("select * from public.notifications"))).rejects.toThrow(/permission denied/);
    await expect(en(db, compte, () => lignes("select public.notifications_a_envoyer(10)"))).rejects.toThrow(/permission denied/);
    await expect(en(db, compte, () => lignes("select public.preparer_alertes()"))).rejects.toThrow(/permission denied/);
  }

  // Messages : un e-mail au destinataire, un par conversation et par heure au plus ; pas s'il n'en veut pas
  const ecrire = (compte: string, annonce: unknown, texte: string) =>
    en(db, compte, () => lignes<{ c: string }>("select public.ecrire_annonceur($1, $2) as c", [annonce, texte]));
  const [{ c: conversation }] = await ecrire(ama, R5.A1.id, "Bonjour, l'appartement est-il libre ?");
  await ecrire(ama, R5.A1.id, "Je peux visiter demain.");
  let n = await file();
  expect(n).toHaveLength(1);
  expect(n[0]).toMatchObject({ modele: "message", profil_id: awa, statut: "a_envoyer", donnees: {
    conversation, de: "Ama B.", pour: "annonceur", extrait: "Bonjour, l'appartement est-il libre ?",
    annonce: { titre: R5.A1.titre, reference: R5.A1.reference } } });
  await en(db, awa, () => db.query("update public.profils set emails_messages = false where id = $1", [awa]));
  await ecrire(ama, R5.A3.id, "La villa est-elle toujours à vendre ?");
  expect(await file()).toHaveLength(1);
  await en(db, awa, () => db.query("update public.profils set emails_messages = true where id = $1", [awa]));

  // Visites : demande sans compte → l'annonceuse ; sa confirmation → l'adresse laissée par le visiteur
  const demain = "now() + interval '1 day' + interval '3 hours'";
  await en(db, null, () => db.query(
    `insert into public.visites (annonce_id, nom, telephone, email, creneau) values ($1, 'Paul Kra', '+225 02 02 02 02 02', 'paul@exemple.ci', ${demain})`,
    [R5.A4.id]));
  const [{ id: visitePaul }] = await lignes<{ id: string }>("select id from public.visites where telephone = '+225 02 02 02 02 02'");
  await en(db, awa, () => db.query("select public.repondre_visite($1, 'confirmer', null, 'À demain')", [visitePaul]));
  // Avec un compte : créneau proposé à Ama, qui l'accepte → l'annonceuse est prévenue
  await en(db, ama, () => db.query(
    `insert into public.visites (annonce_id, nom, telephone, creneau) values ($1, 'Ama Bamba', '+225 03 03 03 03 03', ${demain})`, [R5.A5.id]));
  const [{ id: visiteAma }] = await lignes<{ id: string }>("select id from public.visites where telephone = '+225 03 03 03 03 03'");
  const apresDemain = new Date(Date.now() + 2 * 86_400_000).toISOString();
  await en(db, awa, () => db.query("select public.repondre_visite($1, 'proposer', $2::timestamptz)", [visiteAma, apresDemain]));
  await en(db, ama, () => db.query("select public.repondre_visite($1, 'accepter')", [visiteAma]));
  n = (await file()).filter((x) => x.modele === "visite");
  expect(n.map((x) => [x.donnees.evenement, x.donnees.pour, x.profil_id ?? x.email])).toEqual([
    ["demandee", "annonceur", awa], ["confirmee", "demandeur", "paul@exemple.ci"],
    ["demandee", "annonceur", awa], ["proposee", "demandeur", ama], ["acceptee", "annonceur", awa],
  ]);
  expect(n[0].donnees).toMatchObject({ nom: "Paul Kra", telephone: "+225 02 02 02 02 02", avec_compte: false, annonce: { titre: R5.A4.titre } });
  expect(n[1].donnees).toMatchObject({ annonceur: "Awa K.", nom: "Paul Kra", reponse: "À demain" });
  expect(n[1].donnees).not.toHaveProperty("telephone");

  // Envoi (clé secrète) : adresse et prénom du destinataire ; un message lu entre-temps n'est plus envoyé
  await en(db, awa, () => db.query("select public.marquer_lus($1)", [conversation]));
  const [{ l: aEnvoyer }] = await service<{ l: { id: string; modele: string; email: string; prenom: string | null; donnees: Record<string, unknown> }[] }>(
    "select public.notifications_a_envoyer(50) as l");
  expect(aEnvoyer.map((x) => x.modele)).toEqual(["visite", "visite", "visite", "visite", "visite"]);
  expect(aEnvoyer[0]).toMatchObject({ prenom: "Awa", email: expect.stringMatching(/@exemple\.ci$/) });
  expect(aEnvoyer[1]).toMatchObject({ email: "paul@exemple.ci", prenom: null });
  expect((await file()).find((x) => x.modele === "message")!.statut).toBe("inutile");
  // Déjà pris : pas redonnés à un second envoi simultané
  expect((await service<{ l: unknown[] }>("select public.notifications_a_envoyer(50) as l"))[0].l).toEqual([]);
  await service("select public.notification_envoyee($1)", [aEnvoyer[0].id]);
  await service("select public.notification_envoyee($1, 'Brevo : 503')", [aEnvoyer[1].id]);
  const apres = await lignes<{ id: string; statut: string; essais: number; erreur: string | null; envoyee_le: string | null }>(
    "select id, statut, essais, erreur, envoyee_le from public.notifications where id = any($1)", [[aEnvoyer[0].id, aEnvoyer[1].id]]);
  expect(apres.find((x) => x.id === aEnvoyer[0].id)).toMatchObject({ statut: "envoyee", erreur: null });
  expect(apres.find((x) => x.id === aEnvoyer[1].id)).toMatchObject({ statut: "a_envoyer", essais: 1, erreur: "Brevo : 503", envoyee_le: null });
  expect((await service<{ l: { id: string }[] }>("select public.notifications_a_envoyer(50) as l"))[0].l.map((x) => x.id)).toEqual([aEnvoyer[1].id]);

  // Alertes : créées par le compte (jeton et dates fixés par la base), pas deux fois la même, 10 au plus
  const treichville = { tx: "location", types: ["appartement"], ville: "Abidjan", commune: "Treichville" };
  const creer = (adresse: string, criteres: Record<string, unknown>, frequence = "quotidienne") =>
    en(db, ama, () => db.query(
      "insert into public.alertes (nom, adresse, criteres, frequence, verifiee_le) values ('  Appartements à louer à Treichville ', $1, $2, $3, '2000-01-01')",
      [adresse, JSON.stringify(criteres), frequence]));
  await creer("/annonces?tx=location&duree=mois&type=appartement&q=Treichville", treichville);
  const [alerte] = await en(db, ama, () => lignes<{ id: string; nom: string; jeton: string; verifiee_le: string }>("select * from public.alertes"));
  expect(alerte.nom).toBe("Appartements à louer à Treichville");
  expect(new Date(alerte.verifiee_le).getTime()).toBeGreaterThan(Date.now() - 60_000);
  await expect(creer("/annonces?tx=location&duree=mois&type=appartement&q=Treichville", treichville)).rejects.toThrow(/alertes_une_fois/);
  await expect(creer("/ailleurs", treichville)).rejects.toThrow(/alertes_adresse_format/);
  await creer("/annonces?tx=achat&q=Treichville", { tx: "achat", ville: "Abidjan", commune: "Treichville" }, "hebdomadaire");
  await creer("/annonces?tx=location&min=abc", { tx: "location", min: "abc" });   // recherche illisible : ne bloque rien
  for (let i = 0; i < 7; i++) await creer(`/annonces?q=Zone${i}`, { texte: `Zone${i}` });
  await expect(creer("/annonces?q=Zone99", { texte: "Zone99" })).rejects.toThrow(/déjà 10 alertes/);
  // Le compte ne change pas ses dates ; réactivée : nouvelles annonces à partir de maintenant
  await en(db, ama, () => db.query("update public.alertes set verifiee_le = '2000-01-01', jeton = gen_random_uuid() where id = $1", [alerte.id]));
  expect((await lignes<{ jeton: string }>("select jeton from public.alertes where id = $1", [alerte.id]))[0].jeton).toBe(alerte.jeton);

  // Chaque matin : seulement les alertes dont c'est le moment, avec les annonces publiées depuis
  expect((await service<{ n: number }>("select public.preparer_alertes() as n"))[0].n).toBe(0);
  await db.query("update public.alertes set verifiee_le = now() - interval '21 hours' where profil_id = $1", [ama]);
  const t = await lieu(db, "Abidjan", "Treichville");
  for (const [titre, transaction] of [["Appartement neuf à Treichville", "location"], ["Villa à vendre à Treichville", "vente"]] as const) {
    const base = await annonceType(db, { ...t, quartier_id: null, titre, transaction, type_bien: transaction === "vente" ? "villa" : "appartement",
      loyer_par: transaction === "vente" ? null : "mois", caution_mois: transaction === "vente" ? null : 2, etage: transaction === "vente" ? null : 2 });
    const a = await en(db, awa, () => creerAnnonce(db, { ...base, statut: "en_attente" }));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
  }
  expect((await service<{ n: number }>("select public.preparer_alertes() as n"))[0].n).toBe(1);   // l'hebdomadaire attend
  const alertes = (await file()).filter((x) => x.modele === "alerte");
  expect(alertes).toHaveLength(1);
  expect(alertes[0]).toMatchObject({ profil_id: ama, donnees: { total: 1, alerte: { nom: "Appartements à louer à Treichville", jeton: alerte.jeton } } });
  expect((alertes[0].donnees.annonces as { titre: string }[]).map((x) => x.titre)).toEqual(["Appartement neuf à Treichville"]);
  expect((await service<{ n: number }>("select public.preparer_alertes() as n"))[0].n).toBe(0);   // déjà passé aujourd'hui
  await db.query("update public.alertes set verifiee_le = now() - interval '7 days' where profil_id = $1 and frequence = 'hebdomadaire'", [ama]);
  expect((await service<{ n: number }>("select public.preparer_alertes() as n"))[0].n).toBe(1);   // la villa, pour l'hebdomadaire

  // Lien « Arrêter cette alerte » : sans connexion, avec le jeton seulement
  expect((await en(db, null, () => lignes<{ a: unknown }>("select public.alerte_par_jeton($1) as a", [alerte.jeton])))[0].a)
    .toMatchObject({ nom: "Appartements à louer à Treichville", active: true });
  expect((await en(db, null, () => lignes<{ ok: boolean }>("select public.arreter_alerte($1) as ok", [alerte.jeton])))[0].ok).toBe(true);
  expect((await en(db, null, () => lignes<{ ok: boolean }>("select public.arreter_alerte(gen_random_uuid()) as ok")))[0].ok).toBe(false);
  expect((await lignes<{ active: boolean }>("select active from public.alertes where id = $1", [alerte.id]))[0].active).toBe(false);
  await en(db, ama, () => db.query("update public.alertes set active = true where id = $1", [alerte.id]));
  expect(new Date((await lignes<{ v: string }>("select verifiee_le as v from public.alertes where id = $1", [alerte.id]))[0].v).getTime())
    .toBeGreaterThan(Date.now() - 60_000);

  // Rappels : annonces qui expirent dans les 3 jours, une fois par date de fin ; pas si l'annonceur n'en veut pas
  await db.query("update public.annonces set expire_le = now() + interval '2 days' where id = $1", [R5.A1.id]);
  expect((await service<{ n: number }>("select public.preparer_rappels() as n"))[0].n).toBe(1);
  expect((await service<{ n: number }>("select public.preparer_rappels() as n"))[0].n).toBe(0);
  expect((await file()).find((x) => x.modele === "fin_annonce")).toMatchObject({ profil_id: awa, donnees: { annonce: { titre: R5.A1.titre } } });
  await db.query("update public.profils set emails_annonces = false where id = $1", [awa]);
  await db.query("update public.annonces set expire_le = now() + interval '1 day' where id = $1", [R5.A4.id]);
  expect((await service<{ n: number }>("select public.preparer_rappels() as n"))[0].n).toBe(0);
});

test("Être rappelé : demande sans compte, contrôles, rappel fait par l'annonceur, annulation, compteurs, e-mail", async () => {
  const fanta = await inscrire(db, { prenom: "Fanta", nom: "Diaby" });
  const demander = (compte: string | null, annonce: unknown, telephone: string, champs: Record<string, unknown> = {}) =>
    en(db, compte, () => db.query(
      "insert into public.rappels (annonce_id, nom, telephone, moment, message, demandeur_id) values ($1, $2, $3, $4, $5, $6)",
      [annonce, champs.nom ?? " Paul Kra ", telephone, champs.moment ?? "matin", "message" in champs ? champs.message : " Après 18 h ",
        champs.demandeur_id ?? compte]));
  const rappels = (compte: string) =>
    en(db, compte, async () => (await lignes<{ l: Record<string, unknown>[] }>("select public.mes_rappels() as l"))[0].l);
  const traiter = (compte: string | null, rappel: unknown, action: string) =>
    en(db, compte, () => db.query("select public.traiter_rappel($1, $2)", [rappel, action]));
  const aFaire = async (compte: string) =>
    (await en(db, compte, async () => (await lignes<{ c: { rappels: number } }>("select public.compteurs() as c"))[0].c)).rappels;
  await db.query("delete from public.notifications");

  // Sans compte : enregistrée ; l'annonceuse la voit avec le numéro ; un visiteur ne relit rien
  const avant = await aFaire(awa);
  await demander(null, R5.A2.id, "+225 04 04 04 04 04");
  const recue = (await rappels(awa)).find((r) => r.telephone === "+225 04 04 04 04 04")!;
  expect(recue).toMatchObject({
    role: "annonceur", nom: "Paul Kra", moment: "matin", message: "Après 18 h", statut: "a_rappeler", avec_compte: false,
    annonce: { titre: R5.A2.titre, en_ligne: true }, annonceur: null,
  });
  expect(await aFaire(awa)).toBe(avant + 1);
  expect(await en(db, null, () => lignes("select * from public.rappels"))).toEqual([]);
  expect(await rappels(koffi)).toEqual([]);
  // E-mail à l'annonceuse
  const [n] = await lignes<{ modele: string; profil_id: string; donnees: Record<string, unknown> }>("select modele, profil_id, donnees from public.notifications");
  expect(n).toMatchObject({ modele: "rappel", profil_id: awa, donnees: { nom: "Paul Kra", telephone: "+225 04 04 04 04 04", moment: "matin", annonce: { titre: R5.A2.titre } } });

  // Contrôles : déjà en attente, sa propre annonce, plus en ligne, numéro mal écrit, moment inconnu, au nom d'un autre
  await expect(demander(null, R5.A2.id, "+225 04 04 04 04 04")).rejects.toThrow(/déjà demandé à être rappelé pour ce bien/);
  await expect(demander(awa, R5.A3.id, "+225 07 48 32 11 90")).rejects.toThrow(/C'est votre annonce/);
  await expect(demander(null, R5.A9.id, "+225 04 04 04 04 05")).rejects.toThrow(/n'est plus en ligne/);
  await expect(demander(null, R5.A3.id, "0404040405")).rejects.toThrow(/rappels_telephone_format/);
  await expect(demander(null, R5.A3.id, "+225 04 04 04 04 05", { moment: "minuit" })).rejects.toThrow(/rappels_moment_check/);
  await expect(demander(fanta, R5.A3.id, "+225 05 05 05 05 06", { demandeur_id: koffi })).rejects.toThrow(/row-level security/);
  // 5 demandes par jour et par numéro au plus
  for (const cle of ["A1", "A3", "A4", "A5", "A6"]) await demander(null, R5[cle].id, "+225 06 06 06 06 06");
  await expect(demander(null, R5.A7.id, "+225 06 06 06 06 06")).rejects.toThrow(/beaucoup de rappels aujourd'hui/);

  // Avec un compte : la demandeuse suit sa demande (l'annonceuse sous son nom discret, sans numéro) et peut l'annuler
  await demander(fanta, R5.A3.id, "+225 05 05 05 05 06", { nom: "Fanta Diaby", moment: "vite", message: null });
  const deFanta = (await rappels(fanta))[0];
  expect(deFanta).toMatchObject({ role: "demandeur", annonceur: "Awa K.", telephone: null, statut: "a_rappeler", avec_compte: true, message: null });
  await expect(traiter(fanta, deFanta.id, "fait")).rejects.toThrow(/n'est plus possible/);   // pas son rôle
  await expect(traiter(koffi, deFanta.id, "annuler")).rejects.toThrow(/non autorisée/);
  await expect(traiter(null, recue.id, "annuler")).rejects.toThrow(/permission denied|non autorisée/);
  await traiter(fanta, deFanta.id, "annuler");
  expect((await rappels(awa)).find((r) => r.id === deFanta.id)).toMatchObject({ statut: "annule" });

  // L'annonceuse : rappelé, puis de nouveau à rappeler ; pas de modification directe
  const enAttente = await aFaire(awa);
  await traiter(awa, recue.id, "fait");
  expect((await rappels(awa)).find((r) => r.id === recue.id)).toMatchObject({ statut: "rappele" });
  expect((await rappels(awa)).find((r) => r.id === recue.id)!.traite_le).not.toBeNull();
  expect(await aFaire(awa)).toBe(enAttente - 1);
  await expect(traiter(awa, recue.id, "fait")).rejects.toThrow(/n'est plus possible/);
  await traiter(awa, recue.id, "a_faire");
  expect(await aFaire(awa)).toBe(enAttente);
  await expect(en(db, awa, () => db.query("update public.rappels set statut = 'rappele' where id = $1", [recue.id]))).rejects.toThrow(/permission denied/);

  // Pas d'e-mail si l'annonceuse n'en veut pas
  await db.query("delete from public.notifications");
  await db.query("update public.profils set emails_visites = false where id = $1", [awa]);
  await demander(null, R5.A4.id, "+225 08 08 08 08 08");
  expect(await lignes("select * from public.notifications")).toEqual([]);
  await db.query("update public.profils set emails_visites = true where id = $1", [awa]);
});

test("Alertes v2 : essentiels bloquants (budget plafond, pièces au moins, surface, ACD), souhaits non bloquants et classement", async () => {
  const koumassi = await lieu(db, "Abidjan", "Koumassi");
  const publier = async (titre: string, champs: Record<string, unknown>) => {
    const base = await annonceType(db, { ...koumassi, quartier_id: null, titre, ...champs });
    const a = await en(db, awa, () => creerAnnonce(db, { ...base, statut: "en_attente" }));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    return String(a.id);
  };
  const villa = { type_bien: "villa", etage: null, dans_immeuble: false };
  const terrain = { type_bien: "terrain", transaction: "vente", loyer_par: null, caution_mois: null, pieces: null, chambres: null,
    sanitaires: null, meuble: false, etage: null, dans_immeuble: false };
  const k1 = await publier("Koumassi 3 pièces 120 000", { pieces: 3, chambres: 2, prix: 120000, meuble: false, commodites: ["Parking"] });
  const k2 = await publier("Koumassi 4 pièces 140 000", { pieces: 4, chambres: 3, prix: 140000, meuble: true, commodites: ["Parking", "Piscine"] });
  const k3 = await publier("Koumassi 2 pièces 100 000", { pieces: 2, chambres: 1, prix: 100000 });
  const k4 = await publier("Koumassi 3 pièces 160 000", { pieces: 3, chambres: 2, prix: 160000 });
  const k5 = await publier("Koumassi villa 3 pièces 120 000", { ...villa, pieces: 3, chambres: 2, prix: 120000 });
  const t1 = await publier("Koumassi terrain 500 m² ACD", { ...terrain, prix: 30000000, surface: 500, commodites: ["Titre foncier (ACD)", "Viabilisé (eau, électricité)"] });
  const t2 = await publier("Koumassi terrain 500 m² sans ACD", { ...terrain, prix: 30000000, surface: 500, commodites: ["Viabilisé (eau, électricité)"] });
  const t3 = await publier("Koumassi terrain 300 m² ACD", { ...terrain, prix: 20000000, surface: 300, commodites: ["Titre foncier (ACD)"] });

  const appart = {
    v: 2, tx: "location", duree: "mois", types: ["appartement"], ville: "Abidjan", commune: "Koumassi", max: 150000, pieces_min: 3,
    souhaits: { meuble: true, chambres: 3, com: ["Parking", "Piscine"] },
  };
  const correspond = async (id: string, c: unknown) =>
    (await lignes<{ ok: boolean }>("select public.alerte_correspond(v, $2) as ok from public.annonces_en_ligne v where v.id = $1", [id, JSON.stringify(c)]))[0].ok;
  const souhaits = async (id: string, c: unknown) =>
    (await lignes<{ s: unknown }>("select public.alerte_souhaits(v, $2) as s from public.annonces_en_ligne v where v.id = $1", [id, JSON.stringify(c)]))[0].s;
  // Budget plafond (120 000 et 140 000 pour 150 000), pièces au moins (3 et 4), souhaits sans effet sur le choix
  expect([await correspond(k1, appart), await correspond(k2, appart)]).toEqual([true, true]);
  expect(await correspond(k3, appart)).toBe(false);   // 2 pièces
  expect(await correspond(k4, appart)).toBe(false);   // au-dessus du budget
  expect(await correspond(k5, appart)).toBe(false);   // une villa
  // Minimum seulement s'il est donné
  expect(await correspond(k1, { ...appart, min: 130000 })).toBe(false);
  expect(await correspond(k2, { ...appart, min: 130000 })).toBe(true);
  // Souhaits : présents et absents, en clair
  expect(await souhaits(k2, appart)).toEqual({ ok: ["Meublé", "3 chambres et +", "Parking", "Piscine"], manque: [] });
  expect(await souhaits(k1, appart)).toEqual({ ok: ["Parking"], manque: ["Meublé", "3 chambres et +", "Piscine"] });
  // Terrain : superficie au moins et titre foncier exigé
  const terrains = { v: 2, tx: "achat", types: ["terrain"], ville: "Abidjan", commune: "Koumassi", max: 40000000, surface_min: 400, acd: true,
    souhaits: { com: ["Viabilisé (eau, électricité)"] } };
  expect([await correspond(t1, terrains), await correspond(t2, terrains), await correspond(t3, terrains)]).toEqual([true, false, false]);
  expect(await correspond(t2, { ...terrains, acd: false })).toBe(true);
  expect(await correspond(k1, { ...appart, types: ["appartement", "terrain"], acd: true })).toBe(true);   // ACD : terrains seulement

  // Chaque matin : les annonces qui ont le plus de souhaits en premier, avec leurs souhaits ; les anciennes alertes inchangées
  await db.query("delete from public.notifications");
  const fanta = await inscrire(db, { prenom: "Fanta", nom: "Koné" });
  await en(db, fanta, () => db.query("insert into public.alertes (nom, adresse, criteres) values ('Appartements à Koumassi', '/annonces?q=Koumassi&pmin=3', $1)",
    [JSON.stringify(appart)]));
  await db.query("update public.alertes set verifiee_le = now() - interval '21 hours' where profil_id = $1", [fanta]);
  await db.query("update public.annonces set publiee_le = now() - interval '1 hour' where id = any($1)", [[k1, k2, k3, k4, k5]]);
  await db.exec("set role service_role");
  try {
    await db.query("select public.preparer_alertes()");
  } finally {
    await db.exec("reset role");
  }
  const [n] = await lignes<{ donnees: { total: number; annonces: { titre: string; souhaits: { ok: string[]; manque: string[] } }[] } }>(
    "select donnees from public.notifications where profil_id = $1", [fanta]);
  expect(n.donnees.total).toBe(2);
  expect(n.donnees.annonces.map((a) => a.titre)).toEqual(["Koumassi 4 pièces 140 000", "Koumassi 3 pièces 120 000"]);
  expect(n.donnees.annonces[1].souhaits).toEqual({ ok: ["Parking"], manque: ["Meublé", "3 chambres et +", "Piscine"] });
});

test("Statistiques de l'annonceur : vues et gestes par jour, contacts, favoris, alertes, période d'avant, prix des annonces semblables", async () => {
  type Stats = { totaux: Record<string, number>; avant: Record<string, number>; par_jour: { jour: string; vues: number; contacts: number }[];
    annonces: Record<string, unknown>[] };
  const anyama = await lieu(db, "Abidjan", "Anyama");
  const zeina = await inscrire(db, { prenom: "Zeina", nom: "Bamba" });
  const ali = await inscrire(db, { prenom: "Ali", nom: "Traoré" });
  const publier = async (auteur: string, titre: string, prix: number, champs: Record<string, unknown> = {}) => {
    const base = await annonceType(db, { ...anyama, quartier_id: null, titre, prix, ...champs });
    const a = await en(db, auteur, () => creerAnnonce(db, { ...base, statut: "en_attente" }));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    return String(a.id);
  };
  const z1 = await publier(zeina, "Anyama 3 pièces à 200 000", 200000);
  const z2 = await publier(zeina, "Anyama 3 pièces à 150 000", 150000);
  // Annonces semblables d'autres annonceurs (3 pièces à louer au mois à Anyama) ; un 4 pièces ne compte pas
  for (const prix of [140000, 150000, 160000]) await publier(ali, `Anyama 3 pièces chez Ali à ${prix}`, prix);
  await publier(ali, "Anyama 4 pièces chez Ali", 400000, { pieces: 4, chambres: 3 });

  const vue = (compte: string | null, id: string) => en(db, compte, () => db.query("select public.compter_vue($1)", [id]));
  const geste = (compte: string | null, id: string, action: string) =>
    en(db, compte, () => db.query("select public.noter_action($1, $2)", [id, action]));
  for (let i = 0; i < 5; i++) await vue(null, z1);
  await vue(ali, z1);
  await vue(zeina, z1);   // l'auteur ne compte pas
  await vue(null, z2);
  for (const action of ["numero", "numero", "whatsapp", "appel", "email"]) await geste(null, z1, action);
  await geste(ali, z1, "partage");
  await geste(zeina, z1, "numero");   // l'auteur ne compte pas
  await expect(geste(null, z1, "pirater")).rejects.toThrow(/Action inconnue/);
  // Les relevés ne se lisent ni ne s'écrivent directement
  await expect(en(db, zeina, () => lignes("select * from public.statistiques"))).rejects.toThrow(/permission denied/);
  await expect(en(db, null, () => db.query("insert into public.statistiques (annonce_id, jour, vues) values ($1, current_date, 99)", [z2])))
    .rejects.toThrow(/permission denied/);

  // Contacts venus d'ailleurs : une conversation, une visite, un rappel ; un favori ; deux envois par une alerte
  await db.query("insert into public.conversations (annonce_id, client_id, annonceur_id) values ($1, $2, $3)", [z1, ali, zeina]);
  await db.query(`insert into public.visites (annonce_id, nom, telephone, creneau) values ($1, 'Paul Kra', '+225 01 11 11 11 11',
    ((public.jour_abidjan(now()) + 1)::timestamp + interval '9 hours') at time zone 'Africa/Abidjan')`, [z1]);
  await db.query("insert into public.rappels (annonce_id, nom, telephone) values ($1, 'Paul Kra', '+225 01 11 11 11 11')", [z1]);
  await db.query("insert into public.favoris (profil_id, annonce_id) values ($1, $2)", [ali, z1]);
  await db.query("insert into public.notifications (modele, profil_id, cle, donnees, statut) values ('alerte', $1, 'alerte:stats', $2, 'envoyee')",
    [ali, JSON.stringify({ annonces: [{ id: z1 }, { id: z2 }] })]);
  // Relevé d'il y a 10 jours : dans la période d'avant sur 7 jours, dans la période sur 30 jours
  await db.query("insert into public.statistiques (annonce_id, jour, vues, numeros) values ($1, public.jour_abidjan(now()) - 10, 4, 1)", [z1]);

  const stats = (compte: string | null, jours: number) =>
    en(db, compte, async () => (await lignes<{ s: Stats }>("select public.statistiques_annonceur($1) as s", [jours]))[0].s);
  const s7 = await stats(zeina, 7);
  expect(s7.totaux).toMatchObject({
    vues: 7, numeros: 2, whatsapp: 1, appels: 1, emails: 1, partages: 1, messages: 1, visites: 1, rappels: 1, favoris: 1, alertes: 2,
  });
  expect(s7.avant).toMatchObject({ vues: 4, numeros: 1, messages: 0 });
  expect(s7.par_jour).toHaveLength(7);
  expect(s7.par_jour[6]).toMatchObject({ vues: 7, contacts: 5 });   // 2 numéros affichés, 1 message, 1 visite, 1 rappel
  expect(s7.par_jour[0]).toMatchObject({ vues: 0, contacts: 0 });
  expect(s7.annonces.map((a) => a.id)).toEqual([z1, z2]);
  expect(s7.annonces[0]).toMatchObject({
    titre: "Anyama 3 pièces à 200 000", en_ligne: true, type_nom: "Appartement", commune: "Anyama", vues_total: 6, vues: 6,
    numeros: 2, messages: 1, visites: 1, rappels: 1, favoris: 1, favoris_total: 1, alertes: 1, photos: 0,
    // prix médian des 4 autres 3 pièces à louer au mois à Anyama (150 000, 140 000, 150 000, 160 000)
    prix_compare: 200000, comparables: 4, mediane: 150000,
  });
  expect(s7.annonces[1]).toMatchObject({ vues: 1, alertes: 1, comparables: 4, mediane: 155000 });
  expect((await stats(zeina, 30)).totaux).toMatchObject({ vues: 11, numeros: 3 });
  // Chacun ses statistiques ; sans compte : non
  expect((await stats(ali, 30)).annonces.map((a) => a.id)).not.toContain(z1);
  await expect(stats(null, 7)).rejects.toThrow(/Connectez-vous/);
  // Une annonce plus en ligne ne compte plus de vues
  await db.query("update public.annonces set expire_le = now() - interval '1 day' where id = $1", [z2]);
  await vue(null, z2);
  expect((await stats(zeina, 7)).annonces[1]).toMatchObject({ vues: 1, en_ligne: false, mediane: null });
});

test("Modération : réservée à l'équipe, file à vérifier, publier, refuser, revérifier, signaler, classer, retirer, journal, e-mails", async () => {
  type Ligne = Record<string, unknown> & { auteur?: Record<string, unknown> };
  const songon = await lieu(db, "Abidjan", "Songon");
  const mariam = await inscrire(db, { prenom: "Mariam", nom: "Diallo", telephone: "+225 07 07 07 07 07" });
  const yves = await inscrire(db, { prenom: "Yves", nom: "Gnagne" });
  const creer = async (titre: string) => {
    const base = await annonceType(db, { ...songon, quartier_id: null, titre });
    return String((await en(db, mariam, () => creerAnnonce(db, { ...base, statut: "en_attente" }))).id);
  };
  const a1 = await creer("Songon villa à vérifier");
  const a2 = await creer("Songon appartement à refuser");
  const appel = async <T,>(compte: string | null, sql: string, params: unknown[] = []) =>
    en(db, compte, async () => (await lignes<{ r: T }>(sql, params))[0]?.r);
  const moderer = (compte: string, id: string, decision: string, motif: string | null = null) =>
    en(db, compte, () => db.query("select public.moderer_annonce($1, $2, $3)", [id, decision, motif]));
  const etat = async (id: string) =>
    (await lignes<{ statut: string; motif_refus: string | null; publiee_le: Date | null; expire_le: Date | null }>(
      "select statut, motif_refus, publiee_le, expire_le from public.annonces where id = $1", [id]))[0];

  // Réservé à l'équipe : sans compte, un visiteur, l'annonceur
  for (const compte of [null, yves, mariam]) {
    await expect(en(db, compte, () => db.query("select public.admin_a_verifier()"))).rejects.toThrow(/Réservé à l'équipe|permission denied/);
    await expect(en(db, compte, () => db.query("select public.admin_tableau()"))).rejects.toThrow(/Réservé à l'équipe|permission denied/);
  }
  await expect(moderer(mariam, a1, "publier")).rejects.toThrow(/Réservé à l'équipe/);
  await expect(en(db, yves, () => lignes("select * from public.moderations"))).rejects.toThrow(/permission denied/);

  // La file à vérifier : l'annonce, son contact et son auteur
  const file = await appel<Ligne[]>(admin, "select public.admin_a_verifier() as r");
  expect(file.find((x) => x.id === a1)).toMatchObject({
    titre: "Songon villa à vérifier", commune: "Songon", type_nom: "Appartement", contact_telephone: "+225 07 48 32 11 90",
    publiee_le: null, signalements: 0, derniere_decision: null, photos: [],
    auteur: { prenom: "Mariam", nom: "Diallo", telephone: "+225 07 07 07 07 07", role: "particulier", en_ligne: 0, refusees: 0 },
  });
  expect(String(file.find((x) => x.id === a1)!.auteur!.email)).toMatch(/@exemple\.ci$/);
  const compteurs = (compte: string) => appel<Record<string, number>>(compte, "select public.compteurs() as r");
  expect((await compteurs(admin)).moderation).toBeGreaterThanOrEqual(2);
  expect((await compteurs(mariam)).moderation).toBe(0);

  // Publier, refuser (motif obligatoire)
  await db.query("delete from public.notifications");
  await expect(moderer(admin, a2, "refuser", " ")).rejects.toThrow(/Écrivez le motif/);
  await moderer(admin, a1, "publier");
  await moderer(admin, a2, "refuser", "Photos floues : ajoutez des photos nettes du salon.");
  await expect(moderer(admin, a1, "publier")).rejects.toThrow(/plus en attente/);
  await expect(moderer(admin, a2, "retirer", "Doublon d'une autre annonce")).rejects.toThrow(/pas en ligne/);
  expect(await etat(a1)).toMatchObject({ statut: "publiee", motif_refus: null });
  expect((await etat(a1)).expire_le).not.toBeNull();
  expect(await etat(a2)).toMatchObject({ statut: "refusee", motif_refus: "Photos floues : ajoutez des photos nettes du salon." });
  const emails = async () => (await lignes<{ d: { decision: string; motif: string | null; reverification: boolean; annonce: { titre: string } } }>(
    "select donnees as d from public.notifications where modele = 'moderation' and profil_id = $1 order by cree_le", [mariam]))
    .map(({ d }) => [d.decision, d.annonce.titre, d.motif, d.reverification]);
  expect(await emails()).toEqual([
    ["publiee", "Songon villa à vérifier", null, false],
    ["refusee", "Songon appartement à refuser", "Photos floues : ajoutez des photos nettes du salon.", false],
  ]);

  // Revérification : une annonce en ligne qui change beaucoup repasse en attente, puis garde ses dates
  await db.query("update public.annonces set publiee_le = now() - interval '10 days', expire_le = now() + interval '80 days' where id = $1", [a1]);
  const dates = await etat(a1);
  await en(db, mariam, () => db.query("update public.annonces set prix = prix * 2 where id = $1", [a1]));
  expect((await etat(a1)).statut).toBe("en_attente");
  expect((await appel<Ligne[]>(admin, "select public.admin_a_verifier() as r")).find((x) => x.id === a1)!.publiee_le).not.toBeNull();
  await moderer(admin, a1, "publier");
  const apres = await etat(a1);
  expect(apres.statut).toBe("publiee");
  expect([apres.publiee_le!.getTime(), apres.expire_le!.getTime()]).toEqual([dates.publiee_le!.getTime(), dates.expire_le!.getTime()]);
  expect((await emails())[2]).toEqual(["publiee", "Songon villa à vérifier", null, true]);

  // Signaler : sans compte, avec un compte (une fois), pas sa propre annonce, raison, annonce en ligne seulement
  const signaler = (compte: string | null, id: string, motif: string, message: string | null = null) =>
    en(db, compte, () => db.query("select public.signaler_annonce($1, $2, $3)", [id, motif, message]));
  await signaler(null, a1, "arnaque", "On me demande une avance avant la visite.");
  await signaler(yves, a1, "indisponible");
  await expect(signaler(yves, a1, "photos")).rejects.toThrow(/déjà signalé/);
  await expect(signaler(mariam, a1, "prix")).rejects.toThrow(/C'est votre annonce/);
  await expect(signaler(null, a1, "autre", "bof")).rejects.toThrow(/quelques mots/);
  await expect(signaler(null, a1, "n'importe quoi")).rejects.toThrow(/raison/);
  await expect(signaler(null, a2, "arnaque")).rejects.toThrow(/plus en ligne/);
  await expect(en(db, yves, () => lignes("select * from public.signalements"))).rejects.toThrow(/permission denied/);
  const signalees = () => appel<{ nombre: number; annonce: Ligne; signalements: Ligne[] }[]>(admin, "select public.admin_signalements() as r");
  const [s1] = await signalees();
  expect(s1).toMatchObject({ nombre: 2, annonce: { id: a1, en_ligne: true, annonceur: "Mariam D.", commune: "Songon" } });
  expect(s1.signalements.map((s) => [s.motif, s.message, s.avec_compte])).toEqual([
    ["arnaque", "On me demande une avance avant la visite.", false], ["indisponible", null, true],
  ]);
  expect((await appel<Record<string, number>>(admin, "select public.admin_tableau() as r")).signalees).toBe(1);

  // Classer (rien à reprocher), puis retirer après un nouveau signalement
  const traiter = (decision: string, motif: string | null) =>
    en(db, admin, () => db.query("select public.traiter_signalements($1, $2, $3)", [a1, decision, motif]));
  await traiter("classer", "Vérifiée par téléphone avec l'annonceur");
  expect(await signalees()).toEqual([]);
  await expect(traiter("classer", null)).rejects.toThrow(/Plus de signalement/);
  await signaler(null, a1, "arnaque", "Encore une demande d'avance.");
  await expect(traiter("retirer", null)).rejects.toThrow(/Écrivez le motif/);
  await traiter("retirer", "Arnaque confirmée : argent demandé avant la visite.");
  expect(await etat(a1)).toMatchObject({ statut: "refusee", motif_refus: "Arnaque confirmée : argent demandé avant la visite." });
  expect(await lignes("select statut from public.signalements where annonce_id = $1 order by cree_le", [a1]))
    .toEqual([{ statut: "classe" }, { statut: "classe" }, { statut: "retiree" }]);
  expect((await emails())[3]).toEqual(["retiree", "Songon villa à vérifier", "Arnaque confirmée : argent demandé avant la visite.", false]);

  // Journal de l'équipe et tableau de bord
  const journal = await appel<Ligne[]>(admin, "select public.admin_journal(10) as r");
  expect(journal.slice(0, 5).map((j) => j.decision)).toEqual(["retiree", "classee", "publiee", "refusee", "publiee"]);
  expect(journal[0]).toMatchObject({ titre: "Songon villa à vérifier", motif: "Arnaque confirmée : argent demandé avant la visite.", par: "Équipe 360Immo.ci" });
  const tableau = await appel<Record<string, number> & { semaine: Record<string, number> }>(admin, "select public.admin_tableau() as r");
  expect(tableau.signalees).toBe(0);
  expect(tableau.semaine.signalements).toBeGreaterThanOrEqual(3);
  expect(tableau.semaine.refusees).toBeGreaterThanOrEqual(2);
  // Sans e-mail pour qui n'en veut pas
  await db.query("update public.profils set emails_annonces = false where id = $1", [mariam]);
  const a3 = await creer("Songon troisième annonce");
  await moderer(admin, a3, "publier");
  expect(await emails()).toHaveLength(4);
});

test("Équipe, comptes et agences : accès administrateur, recherche, suspension, demandes d'agence, agences, accueil, journal", async () => {
  type Fiche = Record<string, unknown>;
  const portBouet = await lieu(db, "Abidjan", "Port-Bouët");
  const kone = await inscrire(db, { prenom: "Ibrahim", nom: "Koné", telephone: "+225 05 55 55 55 55", agence: "Soleil Immobilier" });
  const fraude = await inscrire(db, { prenom: "Faux", nom: "Proprio", telephone: "+225 01 99 99 99 99" });
  const nadia = await inscrire(db, { prenom: "Nadia", nom: "Touré" });
  const [{ email: emailFraude }] = await lignes<{ email: string }>("select email from auth.users where id = $1", [fraude]);
  const appel = async <T,>(compte: string | null, sql: string, params: unknown[] = []) =>
    en(db, compte, async () => (await lignes<{ r: T }>(sql, params))[0]?.r);
  const faire = (compte: string | null, sql: string, params: unknown[] = []) => en(db, compte, () => db.query(sql, params));
  const publier = async (auteur: string, titre: string) => {
    const base = await annonceType(db, { ...portBouet, quartier_id: null, titre });
    const a = String((await en(db, auteur, () => creerAnnonce(db, { ...base, statut: "en_attente" }))).id);
    await faire(admin, "select public.moderer_annonce($1, 'publier')", [a]);
    return a;
  };
  const role = async (id: string) => (await lignes<{ role: string; suspendu_le: Date | null; agence_id: string | null }>(
    "select role, suspendu_le, agence_id from public.profils where id = $1", [id]))[0];
  const prevenu = async (id: string) => (await lignes<{ e: string }>(
    "select donnees ->> 'evenement' as e from public.notifications where modele = 'compte' and profil_id = $1 order by cree_le", [id])).map((x) => x.e);

  // Réservé à l'équipe
  for (const sql of ["select public.admin_chercher_comptes('')", "select public.admin_equipe()", "select public.admin_agences()",
    "select public.admin_demandes_agence()"]) {
    await expect(faire(koffi, sql)).rejects.toThrow(/Réservé à l'équipe/);
  }
  await expect(faire(koffi, "select public.changer_acces_admin($1, true)", [koffi])).rejects.toThrow(/Réservé à l'équipe/);

  // Chercher un compte : e-mail, nom (sans accents), téléphone
  const chercher = (texte: string) => appel<Fiche[]>(admin, "select public.admin_chercher_comptes($1) as r", [texte]);
  for (const texte of [emailFraude.toUpperCase(), "proprio", "99 99 99"]) {
    expect((await chercher(texte)).map((c) => c.id)).toContain(fraude);
  }
  expect((await chercher("toure"))[0]).toMatchObject({ id: nadia, prenom: "Nadia", role: "particulier", annonces: 0, suspendu_le: null, moi: false });
  expect((await chercher("koné")).find((c) => c.id === kone)).toMatchObject({ demande_agence: "Soleil Immobilier", telephone: "+225 05 55 55 55 55" });

  // Équipe : donner puis retirer l'accès ; jamais le sien
  await expect(faire(admin, "select public.changer_acces_admin($1, false)", [admin])).rejects.toThrow(/propre accès/);
  await faire(admin, "select public.changer_acces_admin($1, true)", [nadia]);
  expect((await role(nadia)).role).toBe("admin");
  await expect(faire(admin, "select public.changer_acces_admin($1, true)", [nadia])).rejects.toThrow(/déjà administrateur/);
  const equipe = await appel<Fiche[]>(nadia, "select public.admin_equipe() as r");
  expect(equipe.map((c) => c.id)).toEqual(expect.arrayContaining([admin, nadia]));
  expect(equipe[0]).toMatchObject({ id: nadia, moi: true });
  expect(equipe.find((c) => c.id === nadia)!.depuis).not.toBeNull();
  await faire(admin, "select public.changer_acces_admin($1, false)", [nadia]);
  expect((await role(nadia)).role).toBe("particulier");
  await expect(faire(nadia, "select public.admin_equipe()")).rejects.toThrow(/Réservé à l'équipe/);
  expect(await prevenu(nadia)).toEqual(["admin_donne"]);

  // Suspendre : motif, pas soi-même ni un administrateur ; annonces retirées, plus rien de nouveau
  const enLigne = await publier(fraude, "Port-Bouët faux appartement");
  const chezKoffi = await publier(koffi, "Port-Bouët appartement de Koffi");
  const base = await annonceType(db, { ...portBouet, quartier_id: null, titre: "Port-Bouët faux studio" });
  const attente = String((await en(db, fraude, () => creerAnnonce(db, { ...base, statut: "en_attente" }))).id);
  await faire(null, "select public.signaler_annonce($1, 'arnaque', 'Avance demandée')", [enLigne]);
  await expect(faire(admin, "select public.suspendre_compte($1, '')", [fraude])).rejects.toThrow(/Écrivez le motif/);
  await expect(faire(admin, "select public.suspendre_compte($1, 'Essai motif')", [admin])).rejects.toThrow(/propre compte/);
  const motif = "Arnaques répétées : avances demandées avant les visites.";
  await faire(admin, "select public.suspendre_compte($1, $2)", [fraude, motif]);
  await expect(faire(admin, "select public.suspendre_compte($1, $2)", [fraude, motif])).rejects.toThrow(/déjà suspendu/);
  expect((await role(fraude)).suspendu_le).not.toBeNull();
  expect(await lignes("select statut, motif_refus from public.annonces where id = any($1) order by titre", [[enLigne, attente]])).toEqual([
    { statut: "refusee", motif_refus: `Compte suspendu : ${motif}` }, { statut: "refusee", motif_refus: `Compte suspendu : ${motif}` },
  ]);
  expect(await lignes("select statut from public.signalements where annonce_id = $1", [enLigne])).toEqual([{ statut: "retiree" }]);
  const bloque = /Votre compte est suspendu/;
  await expect(en(db, fraude, () => creerAnnonce(db, { ...base, titre: "Port-Bouët encore", statut: "brouillon" }))).rejects.toThrow(bloque);
  await expect(faire(fraude, "update public.annonces set statut = 'en_attente' where id = $1", [attente])).rejects.toThrow(bloque);
  await expect(faire(fraude, "select public.ecrire_annonceur($1, 'Bonjour, est-ce disponible ?')", [chezKoffi])).rejects.toThrow(bloque);
  await expect(faire(fraude, "insert into public.alertes (nom, adresse, criteres) values ('Tout', '/annonces?q=Cocody', '{}')")).rejects.toThrow(bloque);
  await expect(faire(fraude, `insert into public.rappels (annonce_id, nom, telephone) values ($1, 'Faux Proprio', '+225 01 99 99 99 99')`, [chezKoffi]))
    .rejects.toThrow(bloque);
  await faire(fraude, "update public.profils set suspendu_le = null, suspension_motif = null where id = $1", [fraude]);
  expect((await role(fraude)).suspendu_le).not.toBeNull();   // pas soi-même
  expect((await lignes<{ motif: string }>("select suspension_motif as motif from public.profils where id = $1", [fraude]))[0].motif).toBe(motif);
  await faire(admin, "select public.reactiver_compte($1)", [fraude]);
  expect((await role(fraude)).suspendu_le).toBeNull();
  await en(db, fraude, () => creerAnnonce(db, { ...base, titre: "Port-Bouët de retour", statut: "brouillon" }));
  expect(await prevenu(fraude)).toEqual(["suspendu", "reactive"]);

  // Demandes d'agence : nouvelle agence, rattachement à une agence existante, refus
  await db.query("insert into public.agences (nom, slug) values ('Soleil Immo', 'soleil-immo')");
  const compteurs = async () => (await appel<Record<string, number>>(admin, "select public.compteurs() as r")).moderation;
  const avant = await compteurs();
  await faire(nadia, "update public.profils set demande_agence = 'Soleil Immo' where id = $1", [nadia]);
  await faire(fraude, "update public.profils set demande_agence = 'Agence Fantôme' where id = $1", [fraude]);
  expect(await compteurs()).toBe(avant + 2);
  const demandes = await appel<(Fiche & { semblables: { nom: string }[] })[]>(admin, "select public.admin_demandes_agence() as r");
  expect(demandes.find((d) => d.id === kone)).toMatchObject({ demande_agence: "Soleil Immobilier", semblables: [{ nom: "Soleil Immo" }] });
  const agenceKone = await appel<string>(admin, "select public.valider_agence($1) as r", [kone]);
  expect(await role(kone)).toMatchObject({ role: "agence", agence_id: agenceKone });
  expect(await lignes("select nom, slug, telephone, verifiee from public.agences where id = $1", [agenceKone]))
    .toEqual([{ nom: "Soleil Immobilier", slug: "soleil-immobilier", telephone: "+225 05 55 55 55 55", verifiee: false }]);
  expect((await lignes<{ s: string }>("select public.slug_agence('Soleil Immobilier !') as s"))[0].s).toBe("soleil-immobilier-2");
  const [{ id: soleilImmo }] = await lignes<{ id: string }>("select id from public.agences where slug = 'soleil-immo'");
  await faire(admin, "select public.valider_agence($1, null, $2)", [nadia, soleilImmo]);
  expect(await role(nadia)).toMatchObject({ role: "agence", agence_id: soleilImmo });
  await expect(faire(admin, "select public.refuser_agence($1, '')", [fraude])).rejects.toThrow(/Écrivez le motif/);
  await faire(admin, "select public.refuser_agence($1, 'RCCM introuvable : envoyez-le à l''équipe.')", [fraude]);
  expect((await lignes<{ d: string | null }>("select demande_agence as d from public.profils where id = $1", [fraude]))[0].d).toBeNull();
  expect(await compteurs()).toBe(avant - 1);   // les 3 demandes traitées (dont celle d'Ibrahim, comptée avant)
  expect(await prevenu(kone)).toEqual(["agence_validee"]);
  expect((await prevenu(fraude)).at(-1)).toBe("agence_refusee");

  // Agences : modifier, badge « vérifiée » ; accueil : les agences vérifiées avec des annonces en ligne
  await expect(faire(admin, "select public.modifier_agence($1, 'Soleil Immobilier', '0555', null, true)", [agenceKone])).rejects.toThrow(/indicatif/);
  await faire(admin, "select public.modifier_agence($1, 'Soleil Immobilier CI', '+225 05 55 55 55 55', 'contact@soleil.ci', true)", [agenceKone]);
  const agences = await appel<Fiche[]>(admin, "select public.admin_agences() as r");
  expect(agences.find((x) => x.id === agenceKone)).toMatchObject({
    nom: "Soleil Immobilier CI", email: "contact@soleil.ci", verifiee: true, annonces_en_ligne: 0, comptes: [{ id: kone, nom: "Ibrahim Koné" }],
  });
  const partenaires = () => appel<{ nom: string; annonces: number; vitrine: { code: string } }[]>(null, "select public.agences_partenaires() as r");
  expect((await partenaires()).map((x) => x.nom)).not.toContain("Soleil Immobilier CI");   // pas encore d'annonce en ligne
  await publier(kone, "Port-Bouët villa de Soleil");
  const soleil = (await partenaires()).find((x) => x.nom === "Soleil Immobilier CI")!;
  expect(soleil.annonces).toBe(1);
  expect(soleil.vitrine.code).toMatch(/^[a-z0-9]{6}$/);
  expect((await partenaires()).map((x) => x.nom)).not.toContain("Soleil Immo");   // pas vérifiée

  // Journal : annonces, comptes et agences ensemble
  const journal = await appel<Fiche[]>(admin, "select public.admin_journal(30) as r");
  const actions = journal.map((j) => j.decision);
  for (const a of ["admin_donne", "admin_retire", "compte_suspendu", "compte_reactive", "agence_validee", "agence_refusee", "agence_modifiee"]) {
    expect(actions).toContain(a);
  }
  expect(journal.find((j) => j.decision === "agence_modifiee")).toMatchObject({
    titre: "Soleil Immobilier CI", reference: null, par: "Équipe 360Immo.ci",
    motif: "nom : Soleil Immobilier → Soleil Immobilier CI ; e-mail : contact@soleil.ci ; badge « vérifiée » donné",   // même téléphone
  });
  expect(journal.find((j) => j.decision === "compte_suspendu")).toMatchObject({ titre: "Faux Proprio", motif });
  const tableau = await appel<Record<string, number>>(admin, "select public.admin_tableau() as r");
  expect(tableau.suspendus).toBe(0);
  expect(tableau.administrateurs).toBeGreaterThanOrEqual(1);
  expect(tableau.agences_verifiees).toBeGreaterThanOrEqual(1);
});

test("Documents et vérifications : dossier privé, demandes (identité, bien, agence), décisions de l'équipe, badges, logo, e-mails", async () => {
  type Ligne = Record<string, unknown>;
  const treichville = await lieu(db, "Abidjan", "Treichville");
  const mamadou = await inscrire(db, { prenom: "Mamadou", nom: "Cissé", telephone: "+225 07 12 12 12 12" });
  const curieux = await inscrire(db, { prenom: "Curieux", nom: "Voisin" });
  const appel = async <T,>(compte: string | null, sql: string, params: unknown[] = []) =>
    en(db, compte, async () => (await lignes<{ r: T }>(sql, params))[0]?.r);
  const faire = (compte: string | null, sql: string, params: unknown[] = []) => en(db, compte, () => db.query(sql, params));
  const envoyer = (compte: string, dossier: string, chemin: string) =>
    faire(compte, "insert into storage.objects (bucket_id, name) values ($1, $2)", [dossier, chemin]);
  const fichier = (piece: string, chemin: string, type = "image/jpeg", dossier = "documents") =>
    ({ piece, dossier, chemin, nom: chemin.split("/")[1], type, taille: 250000 });
  const demander = (type: string, annonce: string | null, fichiers: unknown[], note: string | null = null) =>
    appel<string>(mamadou, "select public.demander_verification($1, $2, $3, $4) as r", [type, annonce, JSON.stringify(fichiers), note]);
  const traiter = (id: string, decision: string, motif: string | null = null, numero: string | null = null, fin: string | null = null) =>
    appel<string[]>(admin, "select public.traiter_verification($1, $2, $3, $4, $5) as r", [id, decision, motif, numero, fin]);
  const prevenu = async () => (await lignes<{ e: string }>(
    "select donnees ->> 'evenement' as e from public.notifications where modele = 'compte' and profil_id = $1 order by cree_le", [mamadou])).map((x) => x.e);

  // Dossier privé : chacun le sien, l'équipe lit tout, personne d'autre
  const [dossier] = await lignes("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'documents'");
  expect(dossier).toEqual({ public: false, file_size_limit: 10485760, allowed_mime_types: ["image/jpeg", "image/png", "image/webp", "application/pdf"] });
  const recto = `${mamadou}/recto.jpg`, verso = `${mamadou}/verso.jpg`, selfie = `${mamadou}/selfie.jpg`, titre = `${mamadou}/titre.pdf`;
  for (const chemin of [recto, verso, selfie, titre]) await envoyer(mamadou, "documents", chemin);
  await expect(envoyer(curieux, "documents", `${mamadou}/faux.jpg`)).rejects.toThrow(/row-level security/);
  expect(await en(db, curieux, () => lignes("select name from storage.objects where bucket_id = 'documents' and name like $1", [`${mamadou}/%`]))).toEqual([]);
  // l'équipe : seulement les documents d'une demande (aucune pour l'instant)
  expect(await en(db, admin, () => lignes("select name from storage.objects where bucket_id = 'documents' and name like $1 order by name", [`${mamadou}/%`])))
    .toEqual([]);

  // Identité : pièces obligatoires, fichiers envoyés dans son dossier, une demande à la fois
  await expect(demander("identite", null, [fichier("piece_recto", recto), fichier("piece_verso", verso)])).rejects.toThrow(/photo de vous tenant la pièce/);
  await expect(demander("identite", null, [fichier("piece_recto", `${mamadou}/absent.jpg`), fichier("selfie", selfie)])).rejects.toThrow(/pas été envoyé/);
  await expect(demander("identite", null, [fichier("piece_recto", recto), fichier("rccm", selfie)])).rejects.toThrow(/Document inattendu/);
  await expect(demander("identite", null, [fichier("piece_recto", recto, "text/html"), fichier("selfie", selfie)])).rejects.toThrow(/Format non accepté/);
  const identite = await demander("identite", null, [fichier("piece_recto", recto), fichier("piece_verso", verso), fichier("selfie", selfie)], "Carte nationale d'identité");
  await expect(demander("identite", null, [fichier("piece_recto", recto), fichier("piece_verso", verso), fichier("selfie", selfie)])).rejects.toThrow(/déjà en cours/);
  expect(await en(db, admin, () => lignes("select name from storage.objects where bucket_id = 'documents' and name like $1 order by name", [`${mamadou}/%`])))
    .toEqual([{ name: recto }, { name: selfie }, { name: verso }]);
  await expect(demander("agence", null, [fichier("rccm", titre, "application/pdf")])).rejects.toThrow(/Réservé aux comptes agence/);
  await expect(en(db, mamadou, () => lignes("select * from public.verifications"))).rejects.toThrow(/permission denied/);

  // Bien : une de ses annonces
  const base = await annonceType(db, { ...treichville, quartier_id: null, titre: "Treichville appartement de Mamadou" });
  const annonce = String((await en(db, mamadou, () => creerAnnonce(db, { ...base, statut: "en_attente" }))).id);
  await faire(admin, "select public.moderer_annonce($1, 'publier')", [annonce]);
  await expect(demander("bien", crypto.randomUUID(), [fichier("titre", titre, "application/pdf")])).rejects.toThrow(/une de vos annonces/);
  const bien = await demander("bien", annonce, [fichier("titre", titre, "application/pdf")]);
  const mes = await appel<{ identite: Ligne; agence: Ligne | null; biens: Ligne[] }>(mamadou, "select public.mes_verifications() as r");
  expect(mes.identite).toMatchObject({ verifiee_le: null, demande: { statut: "soumise", motif: null } });
  expect(mes.agence).toBeNull();
  expect(mes.biens.find((b) => b.id === annonce)).toMatchObject({ verifiee: false, demande: { statut: "soumise" } });

  // L'équipe : liste, décisions ; réservé à l'équipe
  await expect(faire(mamadou, "select public.admin_verifications()")).rejects.toThrow(/Réservé à l'équipe/);
  await expect(faire(mamadou, "select public.traiter_verification($1, 'valider')", [identite])).rejects.toThrow(/Réservé à l'équipe/);
  const liste = await appel<Ligne[]>(admin, "select public.admin_verifications() as r");
  expect(liste.find((x) => x.id === identite)).toMatchObject({
    type: "identite", note: "Carte nationale d'identité", annonce: null, compte: { prenom: "Mamadou", telephone: "+225 07 12 12 12 12" },
  });
  expect(liste.find((x) => x.id === bien)).toMatchObject({ type: "bien", annonce: { id: annonce, en_ligne: true, commune: "Treichville" } });
  await expect(traiter(identite, "valider")).rejects.toThrow(/numéro de la pièce/);
  expect(await traiter(identite, "valider", null, "CI 0012 3456", "2031-05-01")).toEqual([]);   // pièce gardée (plainte)
  await expect(traiter(identite, "valider", null, "CI 0012 3456", "2031-05-01")).rejects.toThrow(/déjà été traitée/);
  expect((await lignes<{ le: Date | null }>("select identite_verifiee_le as le from public.profils where id = $1", [mamadou]))[0].le).not.toBeNull();
  expect((await lignes<{ verifiee: boolean }>("select verifiee from public.annonceur_public($1)", [annonce]))[0].verifiee).toBe(true);
  await faire(mamadou, "update public.profils set identite_verifiee_le = null where id = $1", [mamadou]);
  expect((await lignes<{ le: Date | null }>("select identite_verifiee_le as le from public.profils where id = $1", [mamadou]))[0].le).not.toBeNull();
  await expect(demander("identite", null, [fichier("piece_recto", recto), fichier("selfie", selfie)])).rejects.toThrow(/déjà vérifiée/);

  // Bien : refusé (motif), puis nouvelle demande validée → « Bien vérifié »
  await expect(traiter(bien, "refuser", "")).rejects.toThrow(/Écrivez le motif/);
  await traiter(bien, "refuser", "Le titre ne correspond pas au bien de l'annonce.");
  expect((await appel<{ biens: Ligne[] }>(mamadou, "select public.mes_verifications() as r")).biens.find((b) => b.id === annonce))
    .toMatchObject({ verifiee: false, demande: { statut: "refusee", motif: "Le titre ne correspond pas au bien de l'annonce." } });
  const bien2 = await demander("bien", annonce, [fichier("titre", titre, "application/pdf")], "Voici le bon titre foncier.");
  expect(await traiter(bien2, "valider")).toEqual([titre]);
  expect((await lignes<{ verifiee: boolean }>("select verifiee from public.annonces_en_ligne where id = $1", [annonce]))[0].verifiee).toBe(true);
  await expect(demander("bien", annonce, [fichier("titre", titre, "application/pdf")])).rejects.toThrow(/déjà vérifié/);

  // Agence : RCCM (dossier privé) et logo (dossier public) ; validée → agence vérifiée, logo sur la vitrine, la fiche et l'accueil
  await faire(mamadou, "update public.profils set demande_agence = 'Cissé Immobilier' where id = $1", [mamadou]);
  await faire(admin, "select public.valider_agence($1)", [mamadou]);
  expect((await lignes<{ verifiee: boolean }>("select verifiee from public.annonceur_public($1)", [annonce]))[0].verifiee).toBe(false);   // l'agence d'abord
  const rccm = `${mamadou}/rccm.pdf`, logo = `${mamadou}/logo.png`;
  await envoyer(mamadou, "documents", rccm);
  await envoyer(mamadou, "logos", logo);
  await expect(demander("agence", null, [fichier("rccm", rccm, "application/pdf"), fichier("logo", logo, "image/png")])).rejects.toThrow(/pas été envoyé/);
  const agence = await demander("agence", null, [fichier("rccm", rccm, "application/pdf"), fichier("logo", logo, "image/png", "logos")]);
  expect((await appel<{ agence: Ligne }>(mamadou, "select public.mes_verifications() as r")).agence)
    .toMatchObject({ nom: "Cissé Immobilier", verifiee: false, logo: null, demande: { statut: "soumise" } });
  expect(await traiter(agence, "valider")).toEqual([rccm]);   // pas le logo
  expect(await lignes("select verifiee, logo from public.agences where nom = 'Cissé Immobilier'")).toEqual([{ verifiee: true, logo }]);
  const [{ code }] = await lignes<{ code: string }>("select code_vitrine as code from public.profils where id = $1", [mamadou]);
  expect(await appel(null, "select public.vitrine($1) as r", [code])).toMatchObject({ nom: "Cissé Immobilier", agence: true, verifiee: true, logo });
  expect(await appel(null, "select public.logo_annonceur($1) as r", [annonce])).toBe(logo);
  expect((await appel<Ligne[]>(null, "select public.agences_partenaires() as r")).find((x) => x.nom === "Cissé Immobilier")).toMatchObject({ logo, annonces: 1 });

  // E-mails et journal
  expect(await prevenu()).toEqual(["verification_validee", "verification_refusee", "verification_validee", "agence_validee", "verification_validee"]);
  const journal = await appel<Ligne[]>(admin, "select public.admin_journal(10) as r");
  expect(journal[0]).toMatchObject({ decision: "verification_validee", titre: "Mamadou Cissé", motif: "Votre agence « Cissé Immobilier »" });
  expect(journal.find((j) => j.decision === "verification_refusee")).toMatchObject({
    motif: "Votre bien « Treichville appartement de Mamadou » : Le titre ne correspond pas au bien de l'annonce.",
  });
  expect((await appel<Record<string, number>>(admin, "select public.admin_tableau() as r")).documents).toBe(0);
});

test("Identité (plaintes) : CNI recto et verso ou passeport, numéro et date de fin, une pièce par compte, conservation, consultation avec motif, nom changé, compte supprimé", async () => {
  type Ligne = Record<string, unknown>;
  const fatou = await inscrire(db, { prenom: "Fatou", nom: "Bamba", telephone: "+225 07 21 21 21 21" });
  const clone = await inscrire(db, { prenom: "Fatou", nom: "Bamba", telephone: "+225 07 22 22 22 22" });
  const appel = async <T,>(compte: string | null, sql: string, params: unknown[] = []) =>
    en(db, compte, async () => (await lignes<{ r: T }>(sql, params))[0]?.r);
  const faire = (compte: string | null, sql: string, params: unknown[] = []) => en(db, compte, () => db.query(sql, params));
  const envoyer = async (compte: string, nom: string) => {
    await faire(compte, "insert into storage.objects (bucket_id, name) values ('documents', $1)", [`${compte}/${nom}`]);
    return `${compte}/${nom}`;
  };
  const fichier = (piece: string, chemin: string) => ({ piece, dossier: "documents", chemin, nom: chemin.split("/")[1], type: "image/jpeg", taille: 250000 });
  const demander = (compte: string, fichiers: unknown[]) =>
    appel<string>(compte, "select public.demander_verification('identite', null, $1) as r", [JSON.stringify(fichiers)]);
  const traiter = (id: string, decision: string, motif: string | null, numero: string | null = null, fin: string | null = null) =>
    appel<string[]>(admin, "select public.traiter_verification($1, $2, $3, $4, $5) as r", [id, decision, motif, numero, fin]);
  const visibles = (compte: string, qui: string) =>
    en(db, compte, async () => (await lignes<{ name: string }>("select name from storage.objects where bucket_id = 'documents' and name like $1 order by name", [`${qui}/%`])).map((x) => x.name));
  const [{ code }] = await lignes<{ code: string }>("select code_vitrine as code from public.profils where id = $1", [fatou]);
  const badge = async () => (await appel<{ verifiee: boolean }>(null, "select public.vitrine($1) as r", [code])).verifiee;

  // Pièces : CNI recto ET verso, ou passeport ; jamais les deux ; toujours la photo de soi tenant la pièce
  const recto = await envoyer(fatou, "recto.jpg"), verso = await envoyer(fatou, "verso.jpg");
  const passeport = await envoyer(fatou, "passeport.jpg"), selfie = await envoyer(fatou, "selfie.jpg");
  await expect(demander(fatou, [fichier("piece_recto", recto), fichier("selfie", selfie)])).rejects.toThrow(/Document manquant : le verso de la CNI/);
  await expect(demander(fatou, [fichier("piece_verso", verso), fichier("selfie", selfie)])).rejects.toThrow(/le recto de la CNI/);
  await expect(demander(fatou, [fichier("selfie", selfie)])).rejects.toThrow(/la CNI \(recto et verso\) ou la page photo du passeport/);
  await expect(demander(fatou, [fichier("passeport", passeport)])).rejects.toThrow(/photo de vous tenant la pièce/);
  await expect(demander(fatou, [fichier("piece_recto", recto), fichier("passeport", passeport), fichier("selfie", selfie)])).rejects.toThrow(/pas les deux/);
  await expect(demander(fatou, [fichier("passeport", passeport), fichier("passeport", recto), fichier("selfie", selfie)])).rejects.toThrow(/Un seul fichier par document/);
  const demande = await demander(fatou, [fichier("passeport", passeport), fichier("selfie", selfie)]);
  expect((await appel<Ligne[]>(admin, "select public.admin_verifications() as r")).find((x) => x.id === demande)).toMatchObject({ type_piece: "passeport" });
  expect(await visibles(admin, fatou)).toEqual([passeport, selfie]);   // l'équipe : les documents de la demande seulement

  // Validation : numéro et date de fin notés par l'équipe ; pièce gardée
  await expect(traiter(demande, "valider", null)).rejects.toThrow(/Notez le numéro de la pièce/);
  await expect(traiter(demande, "valider", null, "AB 123 456", "2020-01-01")).rejects.toThrow(/date de fin de validité/);
  expect(await traiter(demande, "valider", null, "ab-123 456", "2030-12-31")).toEqual([]);
  expect(await lignes("select identite_expire_le::text as fin from public.profils where id = $1", [fatou])).toEqual([{ fin: "2030-12-31" }]);
  expect(await lignes("select type_piece, numero_piece, piece_expire_le::text as fin, titulaire, conserver_jusqu_au from public.verifications where id = $1", [demande]))
    .toEqual([{ type_piece: "passeport", numero_piece: "AB123456", fin: "2030-12-31", conserver_jusqu_au: null,
      titulaire: { prenom: "Fatou", nom: "Bamba", email: expect.stringMatching(/@exemple\.ci$/), telephone: "+225 07 21 21 21 21" } }]);
  expect(await badge()).toBe(true);
  expect(await appel<Ligne>(fatou, "select public.mes_verifications() as r")).toMatchObject({ identite: { expire_le: "2030-12-31", valide: true } });
  const journal = await appel<Ligne[]>(admin, "select public.admin_journal(5) as r");
  expect(journal[0]).toMatchObject({ decision: "verification_validee", titre: "Fatou Bamba", motif: "Votre identité : PASSEPORT n° AB123456, jusqu'au 31/12/2030" });
  expect((await lignes<{ d: Ligne }>("select donnees as d from public.notifications where profil_id = $1 and modele = 'compte' order by cree_le desc limit 1", [fatou]))[0].d)
    .toMatchObject({ evenement: "verification_validee", type: "identite", expire_le: "2030-12-31" });

  // Pièce conservée : fermée à l'équipe (sauf plainte), ni l'équipe ni la personne ne la suppriment
  expect(await visibles(admin, fatou)).toEqual([]);
  await faire(admin, "delete from storage.objects where name = $1", [passeport]);
  await faire(fatou, "delete from storage.objects where name = $1", [passeport]);
  await faire(fatou, "delete from storage.objects where name = $1", [recto]);   // resté hors d'une demande : oui
  expect((await lignes<{ name: string }>("select name from storage.objects where name like $1 order by name", [`${fatou}/%`])).map((x) => x.name))
    .toEqual([passeport, selfie, verso]);
  await expect(faire(fatou, "update public.profils set identite_expire_le = '2040-01-01' where id = $1", [fatou]).then(() =>
    lignes("select identite_expire_le::text as fin from public.profils where id = $1", [fatou]))).resolves.toEqual([{ fin: "2030-12-31" }]);

  // Une pièce ne vérifie qu'un compte
  const passeport2 = await envoyer(clone, "passeport.jpg"), selfie2 = await envoyer(clone, "selfie.jpg");
  const double = await demander(clone, [fichier("passeport", passeport2), fichier("selfie", selfie2)]);
  await expect(traiter(double, "valider", null, "AB123456", "2030-12-31")).rejects.toThrow(/déjà servi à vérifier le compte de Fatou Bamba/);
  expect(await traiter(double, "refuser", "Pièce déjà utilisée par un autre compte.")).toEqual([passeport2, selfie2]);

  // Plainte : retrouver la pièce, l'ouvrir avec un motif (noté au journal), pendant une heure
  const trouvees = await appel<Ligne[]>(admin, "select public.admin_pieces_conservees('bamba') as r");
  expect(trouvees).toEqual([expect.objectContaining({ id: demande, compte: fatou, compte_supprime: false, type_piece: "passeport",
    numero_piece: "AB123456", piece_expire_le: "2030-12-31", badge: true, consultations: 0 })]);
  expect((await appel<Ligne[]>(admin, "select public.admin_pieces_conservees('AB 1234') as r")).map((x) => x.id)).toEqual([demande]);
  expect((await appel<Ligne[]>(admin, "select public.admin_pieces_conservees('07 21 21') as r")).map((x) => x.id)).toEqual([demande]);
  await expect(faire(fatou, "select public.admin_pieces_conservees()")).rejects.toThrow(/Réservé à l'équipe/);
  await expect(faire(fatou, "select public.consulter_pieces($1, 'curiosité')", [demande])).rejects.toThrow(/Réservé à l'équipe/);
  await expect(faire(admin, "select public.consulter_pieces($1, '')", [demande])).rejects.toThrow(/Écrivez le motif/);
  const ouverts = await appel<Ligne[]>(admin, "select public.consulter_pieces($1, 'Plainte de M. Traoré du 12 octobre') as r", [demande]);
  expect(ouverts.map((x) => x.chemin)).toEqual([passeport, selfie]);
  expect(await visibles(admin, fatou)).toEqual([passeport, selfie]);
  expect((await appel<Ligne[]>(admin, "select public.admin_journal(1) as r"))[0])
    .toMatchObject({ decision: "piece_consultee", titre: "Fatou Bamba", motif: "Plainte de M. Traoré du 12 octobre" });
  await db.query("update public.consultations_pieces set cree_le = now() - interval '2 hours'");
  expect(await visibles(admin, fatou)).toEqual([]);   // une heure seulement

  // Nom changé (pas la simple casse) : badge retiré, il faut renvoyer sa pièce ; l'ancienne reste conservée
  await faire(fatou, "update public.profils set prenom = 'FATOU ' where id = $1", [fatou]);
  expect(await badge()).toBe(true);
  await faire(fatou, "update public.profils set nom = 'Diallo' where id = $1", [fatou]);
  expect(await badge()).toBe(false);
  const recto2 = await envoyer(fatou, "recto2.jpg"), verso2 = await envoyer(fatou, "verso2.jpg"), selfie3 = await envoyer(fatou, "selfie3.jpg");
  const nouvelle = await demander(fatou, [fichier("piece_recto", recto2), fichier("piece_verso", verso2), fichier("selfie", selfie3)]);
  expect(await traiter(nouvelle, "valider", null, "C 0099 8877 66", "2033-06-30")).toEqual([]);
  expect(await badge()).toBe(true);
  const [ancienne] = await lignes<{ garde: boolean }>("select conserver_jusqu_au between now() + interval '364 days' and now() + interval '366 days' as garde from public.verifications where id = $1", [demande]);
  expect(ancienne.garde).toBe(true);   // remplacée : gardée encore 1 an

  // Pièce expirée : plus de badge ; une nouvelle demande est possible
  await db.query("update public.profils set identite_expire_le = current_date - 1 where id = $1", [fatou]);
  expect(await badge()).toBe(false);
  expect(await appel<Ligne>(fatou, "select public.mes_verifications() as r")).toMatchObject({ identite: { valide: false } });
  await db.query("update public.profils set identite_expire_le = '2033-06-30' where id = $1", [fatou]);

  // Compte supprimé : la pièce reste 1 an, retrouvable ; la tâche du matin supprime ce qui a fait son temps
  await db.query("delete from auth.users where id = $1", [fatou]);
  const apres = await appel<Ligne[]>(admin, "select public.admin_pieces_conservees('diallo') as r");
  expect(apres).toEqual([expect.objectContaining({ id: nouvelle, compte: null, compte_supprime: true, numero_piece: "C0099887766", badge: false })]);
  await expect(faire(admin, "select public.documents_a_supprimer()")).rejects.toThrow(/permission denied/);
  const aSupprimer = async () => {
    await db.exec("set role service_role");
    try {
      return (await lignes<{ r: { id: string; fichiers: { dossier: string; chemin: string }[] }[] }>("select public.documents_a_supprimer() as r"))[0].r;
    } finally {
      await db.exec("reset role");
    }
  };
  const maintenant = await aSupprimer();
  expect(maintenant.find((x) => x.id === double)?.fichiers).toEqual([{ dossier: "documents", chemin: passeport2 }, { dossier: "documents", chemin: selfie2 }]);
  expect(maintenant.some((x) => x.id === demande || x.id === nouvelle)).toBe(false);   // encore gardées
  await db.exec("set role service_role");
  expect((await lignes<{ n: number }>("select public.documents_supprimes($1) as n", [maintenant.map((x) => x.id)]))[0].n).toBe(maintenant.length);
  await db.exec("reset role");
  expect((await aSupprimer()).some((x) => x.id === double)).toBe(false);
  await db.query("update public.verifications set conserver_jusqu_au = now() - interval '1 day' where id in ($1, $2)", [demande, nouvelle]);
  expect((await aSupprimer()).map((x) => x.id).sort()).toEqual([demande, nouvelle].sort());
});

test("Un compte par numéro et par e-mail : numéro principal, Gmail sans points ni « +… », adresses jetables, numéros partagés, libérer un numéro", async () => {
  type Ligne = Record<string, unknown>;
  const creer = (email: string, infos: Record<string, unknown>) =>
    lignes<{ id: string }>("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, JSON.stringify(infos)]);
  const possible = (email: string, numero: string | null = null) =>
    en(db, null, async () => (await lignes<{ r: Ligne }>("select public.inscription_possible($1, $2) as r", [email, numero]))[0].r);

  // E-mail : comparé sans les points de Gmail ni « +… » ; adresses jetables refusées
  const [{ id: aya }] = await creer("Aya.Kouame@gmail.com", { prenom: "Aya", nom: "Kouamé", telephone: "+225 05 31 31 31 31" });
  expect(await possible("ayakouame+immo@gmail.com")).toEqual({ email: "deja", telephone: null });
  expect(await possible("aya.kouame@googlemail.com")).toEqual({ email: "deja", telephone: null });
  expect(await possible("aya.kouame@yahoo.fr")).toEqual({ email: null, telephone: null });
  expect(await possible("test@yopmail.com")).toEqual({ email: "jetable", telephone: null });
  await expect(creer("a.y.a.kouame+2@gmail.com", { prenom: "Aya", nom: "Bis" })).rejects.toThrow(/Cet e-mail est déjà utilisé/);
  await expect(creer("fraude@yopmail.com", { prenom: "X", nom: "Y" })).rejects.toThrow(/Adresse e-mail jetable/);

  // Numéro principal : pas deux comptes (quelle que soit l'écriture) ; le second numéro reste libre
  expect(await possible("autre@exemple.ci", "+225 0531313131")).toEqual({ email: null, telephone: "deja" });
  await expect(creer("double@exemple.ci", { prenom: "Double", nom: "Compte", telephone: "+225 05 31 31 31 31" })).rejects.toThrow(/Ce numéro est déjà utilisé/);
  const [{ id: yao }] = await creer("yao@exemple.ci", { prenom: "Yao", nom: "N'Guessan", telephone: "+225 05 32 32 32 32", telephone2: "+225 05 31 31 31 31" });
  await expect(en(db, yao, () => db.query("update public.profils set telephone = '+225 05 31 31 31 31' where id = $1", [yao])))
    .rejects.toThrow(/déjà utilisé par un autre compte.*l'équipe 360Immo\.ci : elle peut le libérer/);
  await en(db, yao, () => db.query("update public.profils set prenom = 'Yao Jean' where id = $1", [yao]));   // le reste du profil se modifie

  // Comptes d'avant la règle qui partagent un numéro : signalés à l'équipe, qui libère le numéro
  await db.query("alter table public.profils disable trigger profils_numero_unique");
  await db.query("update public.profils set telephone = '+225 05 31 31 31 31' where id = $1", [yao]);
  await db.query("alter table public.profils enable trigger profils_numero_unique");
  await en(db, yao, () => db.query("update public.profils set nom = 'Nguessan' where id = $1", [yao]));   // pas bloqué pour autant
  await expect(en(db, yao, () => db.query("select public.admin_numeros_partages()"))).rejects.toThrow(/Réservé à l'équipe/);
  const partages = await en(db, admin, async () => (await lignes<{ r: { numero: string; comptes: Ligne[] }[] }>("select public.admin_numeros_partages() as r"))[0].r);
  expect(partages).toEqual([{ numero: "+225 05 31 31 31 31", comptes: [expect.objectContaining({ id: aya, meme_numero: 1 }), expect.objectContaining({ id: yao, meme_numero: 1 })] }]);
  await expect(en(db, admin, () => db.query("select public.liberer_numero($1, '')", [yao]))).rejects.toThrow(/Écrivez le motif/);
  await en(db, admin, () => db.query("select public.liberer_numero($1, 'Numéro réclamé par Aya Kouamé, sa propriétaire.')", [yao]));
  expect(await lignes("select telephone from public.profils where id = $1", [yao])).toEqual([{ telephone: null }]);
  expect(await en(db, admin, async () => (await lignes<{ r: unknown[] }>("select public.admin_numeros_partages() as r"))[0].r)).toEqual([]);
  expect((await lignes<{ d: Ligne }>("select donnees as d from public.notifications where profil_id = $1 and modele = 'compte' order by cree_le desc limit 1", [yao]))[0].d)
    .toMatchObject({ evenement: "numero_libere", telephone: "+225 05 31 31 31 31", motif: "Numéro réclamé par Aya Kouamé, sa propriétaire." });
  expect((await en(db, admin, async () => (await lignes<{ r: Ligne[] }>("select public.admin_journal(1) as r"))[0].r))[0])
    .toMatchObject({ decision: "numero_libere", titre: "Yao Jean Nguessan", motif: "+225 05 31 31 31 31 : Numéro réclamé par Aya Kouamé, sa propriétaire." });
});

test("Doublons : annonces semblables de l'auteur (caractéristiques, photos, annonces supprimées), jamais celles des autres ; file de l'équipe ; refus pour doublon comptés", async () => {
  type Ligne = Record<string, unknown>;
  const attecoube = await lieu(db, "Abidjan", "Attécoubé");
  const bintou = await inscrire(db, { prenom: "Bintou", nom: "Sylla" });
  const seydou = await inscrire(db, { prenom: "Seydou", nom: "Traoré" });
  const bien = (changements: Ligne = {}) =>
    annonceType(db, { ...attecoube, quartier_id: null, prix: 200000, surface: 90, etage: 1, titre: "Appartement 3 pièces à Attécoubé", ...changements });
  const creer = async (compte: string, champs: Ligne) => String((await en(db, compte, () => creerAnnonce(db, champs))).id);
  const photo = (compte: string, annonce: string, nom: string, empreinte: string | null, ordre = 0) =>
    en(db, compte, () => db.query("insert into public.photos_annonce (annonce_id, chemin, ordre, empreinte) values ($1, $2, $3, $4)",
      [annonce, `${annonce}/${nom}.webp`, ordre, empreinte]));
  const semblables = async (compte: string | null, champs: Ligne, empreintes: string[] = [], sauf: string | null = null) =>
    en(db, compte, async () => (await lignes<{ r: Ligne[] }>("select public.annonces_semblables($1::jsonb, $2::text[], $3) as r",
      [JSON.stringify(champs), empreintes, sauf]))[0].r);
  const references = (liste: Ligne[]) => liste.map((x) => x.reference);

  // Annonce en ligne de Bintou, avec une photo (empreinte : 64 bits en hexadécimal)
  const a = await creer(bintou, { ...(await bien()), statut: "en_attente" });
  await photo(bintou, a, "salon", "f0f0f0f0f0f0f0f0");
  await photo(bintou, a, "mur-blanc", "0000000000000000", 1);   // image presque unie : empreinte jamais comparée
  await expect(photo(bintou, a, "mauvaise", "pas-une-empreinte")).rejects.toThrow(/photos_annonce_empreinte/);
  await en(db, admin, () => db.query("select public.moderer_annonce($1, 'publier')", [a]));
  const [{ reference: refA }] = await lignes<{ reference: string }>("select reference from public.annonces where id = $1", [a]);

  // Même bien : prix à 10 % près, surface à 15 % près, mêmes pièces et étage
  const trouve = await semblables(bintou, await bien({ prix: 215000, surface: 100 }));
  expect(trouve).toEqual([expect.objectContaining({
    id: a, reference: refA, statut: "publiee", expiree: false, prix: 200000, loyer_par: "mois", commune: "Attécoubé", pieces: 3,
    surface: 90, etage: 1, photo: `${a}/salon.webp`, caracteristiques: true, photos: 0,
  })]);
  // Autre bien : prix trop différent, autre nombre de pièces, autre étage, autre transaction
  for (const autre of [{ prix: 260000 }, { pieces: 4, chambres: 3 }, { etage: 3 }, { transaction: "vente", loyer_par: null, caution_mois: null, prix: 25000000 }]) {
    expect(await semblables(bintou, await bien(autre))).toEqual([]);
  }
  // Mêmes photos (même légèrement différentes) : repérées, même si tout le reste change ; une image presque unie, jamais
  const terrain = { ...(await bien()), type_bien: "terrain", transaction: "vente", prix: 9000000, pieces: null, surface: 500, etage: null };
  expect(await semblables(bintou, terrain, ["f0f0f0f0f0f0f0f7", "0f0f0f0f0f0f0f0f"])).toEqual([expect.objectContaining({ id: a, caracteristiques: false, photos: 1 })]);
  expect(await semblables(bintou, terrain, ["0000000000000000"])).toEqual([]);
  // L'annonce elle-même (en cours de modification) n'est pas un doublon d'elle-même ; jamais les annonces des autres
  expect(await semblables(bintou, await bien(), [], a)).toEqual([]);
  expect(await semblables(seydou, await bien(), ["f0f0f0f0f0f0f0f0"])).toEqual([]);
  await expect(semblables(null, await bien())).rejects.toThrow(/Connectez-vous|permission denied/);

  // Supprimer puis republier : la trace de l'annonce supprimée (30 jours) se voit ; un brouillon supprimé, non
  const b = await creer(bintou, { ...(await bien({ type_bien: "maison", dans_immeuble: false, etage: null, prix: 400000 })), statut: "en_attente" });
  await photo(bintou, b, "facade", "3c3c3c3c3c3c3c3c");
  const brouillon = await creer(bintou, { ...(await bien({ type_bien: "bureau", pieces: null, chambres: null, meuble: false, etage: null, prix: 500000 })), statut: "brouillon" });
  await en(db, bintou, () => db.query("delete from public.annonces where id = any($1)", [[b, brouillon]]));
  await expect(en(db, bintou, () => lignes("select * from public.annonces_effacees"))).rejects.toThrow(/permission denied/);
  const maison = await bien({ type_bien: "maison", dans_immeuble: false, etage: null, prix: 390000 });
  expect(await semblables(bintou, maison)).toEqual([expect.objectContaining({ id: null, statut: "effacee", prix: 400000, caracteristiques: true })]);
  expect(await semblables(bintou, terrain, ["3c3c3c3c3c3c3c3d"])).toEqual([expect.objectContaining({ statut: "effacee", photos: 1 })]);
  expect(await semblables(bintou, await bien({ type_bien: "bureau", pieces: null, chambres: null, meuble: false, etage: null, prix: 500000 }))).toEqual([]);
  await db.query("update public.annonces_effacees set efface_le = now() - interval '31 days' where id = $1", [b]);
  expect(await semblables(bintou, maison)).toEqual([]);

  // La file de l'équipe : annonce semblable du même auteur, photo déjà utilisée par un autre annonceur
  const s1 = await creer(seydou, { ...(await bien({ titre: "Studio de Seydou à Attécoubé", type_bien: "appartement", pieces: 1, chambres: 0, studio: true, prix: 80000 })), statut: "en_attente" });
  await photo(seydou, s1, "piscine", "a5a5a5a5a5a5a5a5");
  const c = await creer(bintou, { ...(await bien({ prix: 205000 })), statut: "en_attente" });
  await photo(bintou, c, "salon-bis", "f0f0f0f0f0f0f0f1");
  await photo(bintou, c, "piscine-volee", "a5a5a5a5a5a5a5a4", 1);
  const file = async () => en(db, admin, async () => (await lignes<{ r: (Ligne & { doublons: Ligne; auteur: Ligne })[] }>("select public.admin_a_verifier() as r"))[0].r);
  const fiche = (await file()).find((x) => x.id === c)!;
  expect(references(fiche.doublons.semblables as Ligne[])).toEqual([refA]);
  expect((fiche.doublons.semblables as Ligne[])[0]).toMatchObject({ caracteristiques: true, photos: 1 });
  expect(fiche.doublons.photos_ailleurs).toEqual([expect.objectContaining({
    id: s1, auteur: "Seydou Traoré", paires: [{ ma_photo: `${c}/piscine-volee.webp`, sa_photo: `${s1}/piscine.webp` }],
  })]);
  expect(fiche.auteur).toMatchObject({ id: bintou, doublons_refuses: 0 });
  expect((await file()).find((x) => x.id === s1)!.doublons).toEqual({ semblables: [], photos_ailleurs: [expect.objectContaining({ id: c, auteur: "Bintou Sylla" })] });

  // Refus pour doublon : compté sur le compte ; l'e-mail le dit (avertissement au 2e)
  const refuser = (id: string, doublon: boolean) =>
    en(db, admin, () => db.query("select public.moderer_annonce($1, 'refuser', 'Annonce en double : ce bien est déjà publié.', $2)", [id, doublon]));
  const email = async (id: string) =>
    (await lignes<{ d: Ligne }>("select donnees as d from public.notifications where modele = 'moderation' and cle = $1 order by cree_le desc limit 1", [`moderation:${id}`]))[0].d;
  await refuser(c, true);
  expect(await email(c)).toMatchObject({ decision: "refusee", doublon: true, doublons: 1 });
  const d = await creer(bintou, { ...(await bien({ prix: 198000 })), statut: "en_attente" });
  expect((await file()).find((x) => x.id === d)!.auteur).toMatchObject({ doublons_refuses: 1 });
  await refuser(d, true);
  expect(await email(d)).toMatchObject({ doublon: true, doublons: 2 });
  // Un refus pour une autre raison ne compte pas ; un retrait après signalement « pour doublon » compte
  await refuser(s1, false);
  expect(await email(s1)).toMatchObject({ doublon: false, doublons: 0 });
  await en(db, null, () => db.query("select public.signaler_annonce($1, 'doublon')", [a]));
  await en(db, admin, () => db.query("select public.traiter_signalements($1, 'retirer', 'Annonce en double : ce bien est déjà publié.', true)", [a]));
  expect(await email(a)).toMatchObject({ decision: "retiree", doublon: true, doublons: 3 });
  expect(await lignes("select count(*)::int as n from public.moderations where auteur_id = $1 and doublon", [bintou])).toEqual([{ n: 3 }]);
});

test("Biens identiques disponibles : 1 d'office, de 1 à 99, jamais pour un immeuble ; lisible de tous, dans la fiche et les cartes", async () => {
  const yasmine = await inscrire(db, { prenom: "Yasmine", nom: "Ouattara" });
  const plateau = await lieu(db, "Abidjan", "Plateau");
  const champs = await annonceType(db, { ...plateau, quartier_id: null, titre: "Appartements neufs au Plateau", prix: 450000 });
  const id = String((await en(db, yasmine, () => creerAnnonce(db, { ...champs, statut: "en_attente" }))).id);
  expect(await lignes("select disponibles from public.annonces where id = $1", [id])).toEqual([{ disponibles: 1 }]);
  await en(db, yasmine, () => db.query("update public.annonces set disponibles = 6 where id = $1", [id]));
  for (const faux of [0, 100]) {
    await expect(en(db, yasmine, () => db.query("update public.annonces set disponibles = $2 where id = $1", [id, faux]))).rejects.toThrow(/annonces_disponibles/);
  }
  const immeuble = await annonceType(db, { ...plateau, quartier_id: null, type_bien: "immeuble", transaction: "vente", loyer_par: null, caution_mois: null,
    prix: 900000000, pieces: null, chambres: null, sanitaires: null, meuble: false, etage: null, commodites: [], titre: "Immeuble R+4 au Plateau", disponibles: 2 });
  await expect(en(db, yasmine, () => creerAnnonce(db, immeuble))).rejects.toThrow(/annonces_disponibles_immeuble/);
  await en(db, admin, () => db.query("select public.moderer_annonce($1, 'publier')", [id]));
  // Visiteur sans compte : la fiche et les cartes ; l'équipe : la file à vérifier
  const [{ reference }] = await lignes<{ reference: string }>("select reference from public.annonces where id = $1", [id]);
  const fiche = await en(db, null, async () => (await lignes<{ r: Record<string, unknown> }>("select public.annonce_publique($1) as r", [reference]))[0].r);
  expect(fiche).toMatchObject({ reference, disponibles: 6 });
  const cartes = await en(db, null, async () => (await lignes<{ r: { annonces: Record<string, unknown>[] } }>(
    "select public.rechercher_annonces($1::jsonb) as r", [JSON.stringify({ ville: "Abidjan", commune: "Plateau" })]))[0].r);
  expect(cartes.annonces.find((x) => x.reference === reference)).toMatchObject({ disponibles: 6 });
  await en(db, yasmine, () => db.query("update public.annonces set prix = 900000 where id = $1", [id]));   // gros changement : revérification
  const file = await en(db, admin, async () => (await lignes<{ r: Record<string, unknown>[] }>("select public.admin_a_verifier() as r"))[0].r);
  expect(file.find((x) => x.id === id)).toMatchObject({ disponibles: 6 });
});

test("Prix du marché : annonces des 6 derniers mois, prix aberrants écartés, quartier → commune → ville, carte, page d'une commune, relevé du mois", async () => {
  type Estimation = { unite: string; niveau: string | null; lieu: string | null; nombre: number; mediane: number | null; bas: number | null;
    haut: number | null; essais: { niveau: string; lieu: string; nombre: number }[]; annonces: string[] };
  const gagnoa = await lieu(db, "Gagnoa", "Gagnoa");
  const mariam = await inscrire(db, { prenom: "Mariam", nom: "Diallo" });
  type Etat = "en_ligne" | "terminee" | "ancienne" | "expiree" | "retiree" | "brouillon";
  const publier = async (titre: string, prix: number, champs: Record<string, unknown> = {}, etat: Etat = "en_ligne") => {
    const base = await annonceType(db, { ...gagnoa, quartier_id: null, titre, prix, pieces: 2, chambres: 1, meuble: false, ...champs });
    const a = await en(db, mariam, () => creerAnnonce(db, { ...base, statut: etat === "brouillon" ? "brouillon" : "en_attente" }));
    if (etat !== "brouillon") await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    const changer = {
      terminee: "statut = 'archivee', publiee_le = now() - interval '2 months'",     // louée il y a peu : compte
      ancienne: "statut = 'archivee', publiee_le = now() - interval '8 months'",     // plus de 6 mois : ne compte plus
      expiree: "publiee_le = now() - interval '100 days', expire_le = now() - interval '10 days'",   // compte, mais pas en lien
      retiree: "statut = 'refusee', motif_refus = 'Arnaque confirmée'",              // retirée par l'équipe : jamais
    }[etat as string];
    if (changer) await db.query(`update public.annonces set ${changer} where id = $1`, [a.id]);
    return String(a.id);
  };
  const estimer = async (bien: Record<string, unknown>) =>
    (await en(db, null, () => lignes<{ e: Estimation }>("select public.estimer_bien($1) as e", [bien])))[0].e;

  // Appartements 2 pièces non meublés à louer à Gagnoa : 5 en ligne, une louée il y a 2 mois, une expirée ;
  // et ce qui ne compte pas : plus de 6 mois, retirée par l'équipe, brouillon, prix aberrant, meublé, 3 pièces
  const enLigne = [];
  for (const prix of [60000, 70000, 75000, 80000, 90000]) enLigne.push(await publier(`Gagnoa 2 pièces à ${prix}`, prix));
  await publier("Gagnoa 2 pièces louée récemment", 85000, {}, "terminee");
  const expiree = await publier("Gagnoa 2 pièces expirée", 960000, { loyer_par: "annee" }, "expiree");   // 80 000 par mois
  await publier("Gagnoa 2 pièces d'il y a 8 mois", 300000, {}, "ancienne");
  await publier("Gagnoa 2 pièces retirée", 300000, {}, "retiree");
  await publier("Gagnoa 2 pièces brouillon", 300000, {}, "brouillon");
  await publier("Gagnoa 2 pièces au prix aberrant", 750000);   // 10 fois le prix du milieu : écarté
  await publier("Gagnoa 2 pièces meublé", 150000, { meuble: true });
  await publier("Gagnoa 3 pièces", 120000, { pieces: 3, chambres: 2 });

  const bien = { transaction: "location", type_bien: "appartement", ville: "Gagnoa", commune: "Gagnoa", pieces: 2, meuble: false };
  const e = await estimer(bien);
  expect(e).toMatchObject({ unite: "mois", niveau: "commune", lieu: "Gagnoa", nombre: 7, mediane: 80000, bas: 72500, haut: 82500 });
  // une seule commune à Gagnoa : pas de niveau « ville » à essayer
  expect(e.essais).toEqual([{ niveau: "commune", lieu: "Gagnoa", nombre: 7 }]);
  // les annonces en ligne les plus proches du prix du milieu (ni l'expirée, ni la louée, ni l'aberrante)
  expect(e.annonces[0]).toBe(enLigne[3]);   // 80 000 : le prix du milieu
  expect(e.annonces).not.toContain(expiree);
  expect(e.annonces.sort()).toEqual([...enLigne].sort());
  expect((await estimer({ ...bien, meuble: true })).niveau).toBeNull();          // un seul meublé
  expect(await estimer({ ...bien, pieces: 4 })).toMatchObject({ niveau: null, nombre: 0, mediane: null, annonces: [] });
  expect(await estimer({ ...bien, transaction: "achat" })).toBeNull();
  expect(await estimer({ ...bien, commune: "Cocody" })).toBeNull();               // Cocody n'est pas à Gagnoa
  expect(await estimer({ ...bien, type_bien: "hotel", transaction: "vente" })).toBeNull();   // une chambre d'hôtel ne se vend pas

  // Terrain à vendre : au m² ; court séjour : à la journée, à part
  for (const [prix, surface] of [[5000000, 500], [6000000, 500], [3000000, 300], [8000000, 800], [11000000, 1000]]) {
    await publier(`Gagnoa terrain de ${surface} m²`, prix, { transaction: "vente", type_bien: "terrain", loyer_par: null, caution_mois: null,
      surface, pieces: null, chambres: null, sanitaires: null, meuble: false, etage: null, commodites: [] });
  }
  expect(await estimer({ transaction: "vente", type_bien: "terrain", ville: "Gagnoa", commune: "Gagnoa" }))
    .toMatchObject({ unite: "m2", niveau: "commune", nombre: 5, mediane: 10000, bas: 10000, haut: 11000 });
  for (const prix of [20000, 25000, 25000, 30000, 35000]) await publier(`Gagnoa 2 pièces à la journée ${prix}`, prix, { loyer_par: "jour", caution_mois: null });
  expect(await estimer({ ...bien, unite: "jour" })).toMatchObject({ unite: "jour", niveau: "commune", nombre: 5, mediane: 25000 });
  expect((await estimer(bien)).nombre).toBe(7);   // les séjours à la journée ne changent pas le prix au mois

  // Quartier, sinon commune, sinon ville : maisons 4 pièces à vendre à Bingerville (2 à Akandjé, 3 à Eloka)
  for (const [quartier, prix] of [["Akandjé", 40000000], ["Akandjé", 45000000], ["Eloka", 35000000], ["Eloka", 38000000], ["Eloka", 50000000]] as const) {
    const l = await lieu(db, "Abidjan", "Bingerville", quartier);
    await publier(`Bingerville maison à ${quartier}`, prix, { ...l, transaction: "vente", type_bien: "maison", loyer_par: null, caution_mois: null,
      pieces: 4, chambres: 3, etage: null });
  }
  const maison = { transaction: "vente", type_bien: "maison", ville: "Abidjan", commune: "Bingerville", quartier: "Akandjé", pieces: 4 };
  const m = await estimer(maison);
  expect(m).toMatchObject({ unite: "prix", niveau: "commune", lieu: "Bingerville", nombre: 5, mediane: 40000000 });
  expect(m.essais).toEqual([{ niveau: "quartier", lieu: "Akandjé", nombre: 2 }, { niveau: "commune", lieu: "Bingerville", nombre: 5 }]);
  const anyama = await estimer({ ...maison, commune: "Anyama", quartier: null });
  expect(anyama).toMatchObject({ niveau: "ville", lieu: "Abidjan" });
  expect(anyama.nombre).toBeGreaterThanOrEqual(5);
  expect(anyama.essais[0]).toEqual({ niveau: "commune", lieu: "Anyama", nombre: 0 });

  // Carte des prix : une ligne par commune qui a des annonces ; le prix à partir de 5 annonces
  type Ligne = { ville: string; commune: string; nombre: number; mediane: number | null; bas: number | null; haut: number | null };
  const carte = async (choix: Record<string, unknown>) =>
    (await en(db, null, () => lignes<{ c: Ligne[] }>("select public.prix_communes($1) as c", [choix])))[0].c;
  const appartements = await carte({ transaction: "location", type_bien: "appartement", pieces: 2, meuble: false });
  expect(appartements.find((l) => l.commune === "Gagnoa")).toEqual({ ville: "Gagnoa", commune: "Gagnoa", nombre: 7, mediane: 80000, bas: 72500, haut: 82500 });
  const tous = await carte({ transaction: "location", type_bien: "appartement" });   // toutes tailles, meublés ou non
  expect(tous.find((l) => l.commune === "Gagnoa")?.nombre).toBe(9);
  const maisons = await carte({ transaction: "vente", type_bien: "maison", pieces: 4 });
  expect(maisons.find((l) => l.commune === "Bingerville")).toMatchObject({ nombre: 5, mediane: 40000000 });
  expect(await carte({ transaction: "achat", type_bien: "maison" })).toEqual([]);

  // Page d'une commune : tous les groupes ; le prix seulement à partir de 5 annonces
  type Page = { ville: string; commune: string; en_ligne: number; groupes: (Ligne & Record<string, unknown>)[] };
  const page = async (ville: string, commune: string) =>
    (await en(db, null, () => lignes<{ p: Page | null }>("select public.prix_commune($1, $2) as p", [ville, commune])))[0].p;
  const g = (await page("Gagnoa", "Gagnoa"))!;
  expect(g).toMatchObject({ ville: "Gagnoa", commune: "Gagnoa", en_ligne: 18 });
  expect(g.groupes.map((x) => [x.transaction, x.type_bien, x.unite, x.pieces, x.meuble, x.nombre, x.mediane])).toEqual([
    ["location", "appartement", "jour", 2, false, 5, 25000],
    ["location", "appartement", "mois", 2, false, 7, 80000],
    ["location", "appartement", "mois", 2, true, 1, null],
    ["location", "appartement", "mois", 3, false, 1, null],
    ["vente", "terrain", "m2", null, null, 5, 10000],
  ]);
  expect(await page("Gagnoa", "Nulle part")).toBeNull();
  // Plan du site : les communes qui ont au moins un prix (Gagnoa, Bingerville), pas celles qui n'en ont pas
  const avecPrix = (await en(db, null, () => lignes<{ c: { ville: string; commune: string }[] }>("select public.communes_avec_prix() as c")))[0].c;
  expect(avecPrix).toEqual(expect.arrayContaining([{ ville: "Gagnoa", commune: "Gagnoa" }, { ville: "Abidjan", commune: "Bingerville" }]));
  expect(avecPrix).not.toContainEqual({ ville: "Koro", commune: "Koro" });

  // Ce qui est interne : la liste des annonces prises en compte, le relevé du mois (clé secrète, une fois par mois)
  await expect(en(db, mariam, () => lignes("select * from public.annonces_marche()"))).rejects.toThrow(/permission denied/);
  await expect(en(db, mariam, () => lignes("select public.relever_prix()"))).rejects.toThrow(/permission denied/);
  await expect(en(db, null, () => lignes("select * from public.releves_prix"))).rejects.toThrow(/permission denied/);
  const releve = async () => (await lignes<{ n: number }>("select public.relever_prix() as n"))[0].n;
  expect(await releve()).toBeGreaterThan(0);
  expect(await releve()).toBe(0);
  expect(await lignes(`select nombre, mediane::int as mediane from public.releves_prix r join public.communes c on c.id = r.commune_id
     where c.nom = 'Gagnoa' and r.type_bien = 'appartement' and r.unite = 'mois' and r.pieces = 2 and not r.meuble`))
    .toEqual([{ nombre: 7, mediane: 80000 }]);
});

test("Blog : articles écrits par l'équipe, brouillons invisibles, publication, adresse fixe après publication, à la une, couvertures, journal", async () => {
  type Article = { id: string; slug: string; titre: string; resume: string; categorie: string; contenu?: string; statut?: string;
    a_la_une: boolean; publie_le: string | null; minutes: number; notes?: string | null; modifie_par?: string | null; couverture: string | null;
    auteur_nom: string; a_lire_aussi?: Article[] };
  const redactrice = await inscrire(db, { prenom: "Fanta", nom: "Bamba" }, "admin");
  const enregistrer = (compte: string | null, article: Record<string, unknown>) =>
    en(db, compte, async () => (await lignes<{ a: Article }>("select public.enregistrer_article($1) as a", [article]))[0].a);
  const publier = (article: string, oui: boolean) =>
    en(db, redactrice, async () => (await lignes<{ a: Article }>("select public.publier_article($1, $2) as a", [article, oui]))[0].a);
  const publics = async (categorie: string | null = null) =>
    (await en(db, null, () => lignes<{ a: Article[] }>("select public.blog_articles($1) as a", [categorie])))[0].a;
  const page = async (adresse: string) =>
    (await en(db, null, () => lignes<{ a: Article | null }>("select public.blog_article($1) as a", [adresse])))[0].a;
  const mots = (n: number) => Array.from({ length: n }, (_, i) => `mot${i}`).join(" ");

  // Premières versions (…_blog_premiers_articles.sql) : des brouillons, invisibles du public, avec les points à vérifier
  const depart = (await en(db, admin, () => lignes<{ a: Article[] }>("select public.admin_articles() as a")))[0].a;
  expect(depart.length).toBeGreaterThanOrEqual(12);
  expect(depart.every((x) => x.statut === "brouillon" && x.publie_le === null && x.notes?.startsWith("Première version, à relire"))).toBe(true);
  expect(depart.filter((x) => x.a_la_une).map((x) => x.slug)).toEqual(["acheter-un-terrain-les-verifications-avant-de-payer"]);
  expect(await page("acheter-un-terrain-les-verifications-avant-de-payer")).toBeNull();
  const avant = (await publics()).length;
  expect(avant).toBe(0);

  // Réservé à l'équipe : sans compte, un compte ordinaire ; la table n'est jamais lue directement
  for (const compte of [null, koffi]) {
    await expect(enregistrer(compte, { titre: "Un article pirate", categorie: "acheteur" })).rejects.toThrow(/Réservé à l'équipe|permission denied/);
    await expect(en(db, compte, () => lignes("select public.admin_articles()"))).rejects.toThrow(/Réservé à l'équipe|permission denied/);
    await expect(en(db, compte, () => lignes("select * from public.articles"))).rejects.toThrow(/permission denied/);
  }
  await expect(en(db, null, () => lignes("select public.adresse_de('x')"))).rejects.toThrow(/permission denied/);

  // Nouvel article : adresse tirée du titre (accents, ponctuation), auteur par défaut, brouillon invisible du public
  const terrain = await enregistrer(redactrice, {
    titre: "Acheter un terrain : les 5 vérifications à faire (édition Côte d'Ivoire)", categorie: "acheteur",
    resume: "Avant de payer quoi que ce soit.", contenu: mots(450), notes: "Faire relire par un juriste",
  });
  expect(terrain).toMatchObject({ slug: "acheter-un-terrain-les-5-verifications-a-faire-edition-cote-d-ivoire", statut: "brouillon",
    auteur_nom: "L'équipe 360Immo.ci", publie_le: null, minutes: 2, notes: "Faire relire par un juriste", modifie_par: "Fanta Bamba" });
  expect(await page(terrain.slug)).toBeNull();
  expect(await publics()).toHaveLength(avant);
  // même titre : une autre adresse
  const copie = await enregistrer(redactrice, { titre: "Acheter un terrain : les 5 vérifications à faire (édition Côte d'Ivoire)", categorie: "acheteur" });
  expect(copie.slug).toBe(`${terrain.slug}-2`);
  // contrôles : titre, catégorie, article inconnu
  await expect(enregistrer(redactrice, { titre: "Ab", categorie: "acheteur" })).rejects.toThrow(/Donnez un titre/);
  await expect(enregistrer(redactrice, { titre: "Un bon titre", categorie: "voyages" })).rejects.toThrow(/Choisissez la catégorie/);
  await expect(enregistrer(redactrice, { id: crypto.randomUUID(), titre: "Un bon titre", categorie: "acheteur" })).rejects.toThrow(/introuvable/);
  await expect(publier(copie.id, true)).rejects.toThrow(/Ajoutez un résumé et le texte/);

  // Avant publication, l'adresse se change ; publié : visible de tous, sans les notes de l'équipe
  const renomme = await enregistrer(redactrice, { ...terrain, slug: "Acheter un terrain à Abidjan" });
  expect(renomme.slug).toBe("acheter-un-terrain-a-abidjan");
  const publie = await publier(terrain.id, true);
  expect(publie.statut).toBe("publie");
  expect(publie.publie_le).not.toBeNull();
  const vu = (await page("acheter-un-terrain-a-abidjan"))!;
  expect(vu).toMatchObject({ titre: terrain.titre, categorie: "acheteur", minutes: 2, contenu: mots(450) });
  expect(vu).not.toHaveProperty("notes");
  expect(vu).not.toHaveProperty("statut");
  expect(await publics()).toHaveLength(avant + 1);
  expect((await publics("acheteur"))[0].slug).toBe("acheter-un-terrain-a-abidjan");
  expect(await publics("locataire")).toEqual(expect.not.arrayContaining([expect.objectContaining({ slug: "acheter-un-terrain-a-abidjan" })]));
  // publié : l'adresse ne change plus ; il garde un résumé et un texte
  await expect(enregistrer(redactrice, { ...renomme, slug: "autre-adresse" })).rejects.toThrow(/ne change plus/);
  await expect(enregistrer(redactrice, { ...renomme, contenu: "" })).rejects.toThrow(/garde un résumé et un texte/);
  const corrige = await enregistrer(redactrice, { ...renomme, titre: "Acheter un terrain à Abidjan : 5 vérifications", a_la_une: true });
  expect(corrige).toMatchObject({ slug: "acheter-un-terrain-a-abidjan", a_la_une: true, statut: "publie" });

  // À la une : un seul article
  const bail = await enregistrer(redactrice, { titre: "Le contrat de bail", categorie: "juridique", resume: "Ce qu'il contient.", contenu: mots(100),
    a_la_une: true, auteur_nom: "Me Kouassi", auteur_fonction: "Juriste" });
  expect((await en(db, admin, () => lignes<{ a: Article[] }>("select public.admin_articles() as a")))[0].a.filter((x) => x.a_la_une).map((x) => x.id))
    .toEqual([bail.id]);
  await publier(bail.id, true);
  // À lire aussi : les autres articles publiés, même catégorie d'abord
  expect((await page(bail.slug))!.a_lire_aussi!.map((x) => x.slug)).toContain("acheter-un-terrain-a-abidjan");
  expect((await page(bail.slug))!).toMatchObject({ auteur_nom: "Me Kouassi", minutes: 1 });

  // Retirer du blog : redevient un brouillon, introuvable du public ; republié : même date de première publication
  await publier(terrain.id, false);
  expect(await page("acheter-un-terrain-a-abidjan")).toBeNull();
  expect((await publier(terrain.id, true)).publie_le).toBe(publie.publie_le);

  // Photos de couverture : dossier public « blog », ajoutées et supprimées par l'équipe seulement
  const chemin = `${terrain.id}/couverture.webp`;
  await expect(en(db, koffi, () => lignes("insert into storage.objects (bucket_id, name) values ('blog', $1)", [chemin]))).rejects.toThrow(/row-level security/);
  await en(db, redactrice, () => lignes("insert into storage.objects (bucket_id, name) values ('blog', $1)", [chemin]));
  await enregistrer(redactrice, { ...corrige, couverture: chemin });
  expect((await page("acheter-un-terrain-a-abidjan"))!.couverture).toBe(chemin);
  await expect(enregistrer(redactrice, { ...corrige, couverture: "../autre/fichier.webp" })).rejects.toThrow(/articles_couverture_forme/);

  // Supprimer : renvoie la couverture à effacer ; journal de l'équipe
  expect((await en(db, redactrice, () => lignes<{ c: string }>("select public.supprimer_article($1) as c", [terrain.id])))[0].c).toBe(chemin);
  await en(db, redactrice, () => lignes("select public.supprimer_article($1)", [copie.id]));
  await expect(en(db, redactrice, () => lignes("select public.supprimer_article($1)", [copie.id]))).rejects.toThrow(/introuvable/);
  const journal = (await en(db, admin, () => lignes<{ j: { decision: string; titre: string; motif: string | null; par: string }[] }>(
    "select public.admin_journal(20) as j")))[0].j;
  expect(journal.filter((l) => l.decision.startsWith("article_")).map((l) => [l.decision, l.titre, l.motif, l.par])).toEqual([
    ["article_supprime", copie.titre, "Brouillon", "Fanta Bamba"],
    ["article_supprime", "Acheter un terrain à Abidjan : 5 vérifications", "Était publié sur le blog", "Fanta Bamba"],
    ["article_publie", "Acheter un terrain à Abidjan : 5 vérifications", null, "Fanta Bamba"],
    ["article_retire", "Acheter un terrain à Abidjan : 5 vérifications", null, "Fanta Bamba"],
    ["article_publie", "Le contrat de bail", null, "Fanta Bamba"],
    ["article_publie", terrain.titre, null, "Fanta Bamba"],
  ]);
  await en(db, redactrice, () => lignes("select public.supprimer_article($1)", [bail.id]));
});

test("Pages du site : écrites par l'équipe, publiées seulement sans « [à compléter] », retirées, journal ; invisibles en brouillon", async () => {
  type Page = { slug: string; titre: string; resume: string; contenu: string; statut?: string; notes?: string | null; a_completer?: boolean;
    modifie_par?: string | null; publie_le: string | null };
  const redacteur = await inscrire(db, { prenom: "Yao", nom: "Kouamé" }, "admin");
  const enregistrer = (compte: string | null, page: Record<string, unknown>) =>
    en(db, compte, async () => (await lignes<{ p: Page }>("select public.enregistrer_page($1) as p", [page]))[0].p);
  const publier = (adresse: string, oui: boolean) =>
    en(db, redacteur, async () => (await lignes<{ p: Page }>("select public.publier_page($1, $2) as p", [adresse, oui]))[0].p);
  const publique = async (adresse: string) =>
    (await en(db, null, () => lignes<{ p: Page | null }>("select public.page_site($1) as p", [adresse])))[0].p;
  const publiees = async () =>
    (await en(db, null, () => lignes<{ p: { slug: string }[] }>("select public.pages_publiees() as p")))[0].p.map((x) => x.slug);

  // Réservé à l'équipe
  for (const compte of [null, koffi]) {
    await expect(enregistrer(compte, { slug: "cgu", titre: "Piratées" })).rejects.toThrow(/Réservé à l'équipe|permission denied/);
    await expect(en(db, compte, () => lignes("select public.admin_pages()"))).rejects.toThrow(/Réservé à l'équipe|permission denied/);
    await expect(en(db, compte, () => lignes("select * from public.pages_site"))).rejects.toThrow(/permission denied/);
  }
  // Les 7 pages existent, en brouillon : invisibles du public
  const toutes = (await en(db, admin, () => lignes<{ p: Page[] }>("select public.admin_pages() as p")))[0].p;
  expect(toutes.map((x) => x.slug)).toEqual(["a-propos", "aide", "devenir-partenaire", "mentions-legales", "cgu", "confidentialite", "cookies"]);
  expect(toutes.every((x) => x.statut === "brouillon")).toBe(true);
  // premières versions (…_pages_premieres_versions.sql), puis pages légales en nom propre : notes pour le juriste ;
  // il reste à compléter l'à-propos et, dans les mentions légales, les 3 informations de l'éditeur
  expect(toutes.every((x) => x.contenu.length > 500 && /^(Première version, à relire|Version « personne physique »)/.test(x.notes ?? ""))).toBe(true);
  expect(toutes.filter((x) => x.a_completer).map((x) => x.slug)).toEqual(["a-propos", "mentions-legales"]);
  const texte = (slug: string) => toutes.find((x) => x.slug === slug)!;
  expect(texte("mentions-legales").contenu.match(/\[à compléter[^\]]*\]/g)).toEqual(["[à compléter : vos nom et prénoms]",
    "[à compléter : adresse complète (ville, commune, quartier, rue ou repère)]", "[à compléter : numéro de téléphone]"]);
  expect(texte("mentions-legales").contenu).toContain("Supabase Pte. Ltd., 65 Chulia Street");
  expect(texte("mentions-legales").contenu).toContain("Brevo, 9-17 rue Salneuve");
  expect(texte("cgu").contenu).toContain("édité par la personne indiquée dans les [mentions légales](/mentions-legales)");
  expect(texte("cgu").notes).not.toContain("à compléter");
  for (const mot of ["dont le nom et l'adresse figurent dans les [mentions légales]", "### Vos achats", "Cloudflare (contrôle anti-robot", "SasPay (paiement Mobile Money",
    "peuvent traiter certaines données techniques dans d'autres pays"]) expect(texte("confidentialite").contenu).toContain(mot);
  expect(texte("confidentialite").notes).toContain("- ARTCI : la déclaration et la demande de transfert");
  expect(texte("cookies").contenu).toContain("Turnstile");
  // aucune formalité annoncée avant d'être obtenue, et plus aucune société
  for (const p of toutes.filter((x) => ["mentions-legales", "cgu", "confidentialite"].includes(x.slug))) expect(p.contenu).not.toMatch(/fait l'objet de|nom de la société|Déclaration auprès/);
  expect(await publiees()).toEqual([]);
  expect(await publique("cgu")).toBeNull();
  await expect(enregistrer(redacteur, { slug: "inconnue", titre: "Une page" })).rejects.toThrow(/Page introuvable/);

  // Un passage à compléter : enregistrable, mais pas publiable
  const brouillon = await enregistrer(redacteur, { slug: "mentions-legales", titre: "Mentions légales", resume: "Qui édite le site.",
    contenu: "## Éditeur\n\n360Immo.ci, [À compléter : forme de la société], RCCM [à compléter]", notes: "Faire relire" });
  expect(brouillon).toMatchObject({ statut: "brouillon", a_completer: true, notes: "Faire relire", modifie_par: "Yao Kouamé" });
  await expect(publier("mentions-legales", true)).rejects.toThrow(/Remplacez d'abord chaque « \[à compléter\] »/);
  await enregistrer(redacteur, { slug: "mentions-legales", titre: "Mentions légales", resume: "", contenu: "## Éditeur\n\n360Immo.ci SARL" });
  await expect(publier("mentions-legales", true)).rejects.toThrow(/Ajoutez un résumé et le texte/);
  const complete = await enregistrer(redacteur, { slug: "mentions-legales", titre: "Mentions légales", resume: "Qui édite le site.",
    contenu: "## Éditeur\n\n360Immo.ci SARL", notes: "Relu par Me Kouassi" });
  expect(complete.a_completer).toBe(false);

  // Publiée : visible de tous, sans les notes ; en ligne, elle ne peut plus être vidée ni recevoir « [à compléter] »
  const publiee = await publier("mentions-legales", true);
  expect(publiee.statut).toBe("publie");
  const vue = (await publique("mentions-legales"))!;
  expect(vue).toMatchObject({ slug: "mentions-legales", titre: "Mentions légales", resume: "Qui édite le site.", contenu: "## Éditeur\n\n360Immo.ci SARL" });
  expect(vue).not.toHaveProperty("notes");
  expect(await publiees()).toEqual(["mentions-legales"]);
  await expect(enregistrer(redacteur, { ...complete, contenu: "" })).rejects.toThrow(/garde un résumé et un texte/);
  await expect(enregistrer(redacteur, { ...complete, contenu: "Siège : [ à completer ]" })).rejects.toThrow(/ne peut pas contenir « \[à compléter\] »/);
  await enregistrer(redacteur, { ...complete, contenu: "## Éditeur\n\n360Immo.ci SARL, Abidjan" });
  expect((await publique("mentions-legales"))!.contenu).toBe("## Éditeur\n\n360Immo.ci SARL, Abidjan");

  // Retirée : le lien affiche de nouveau « Page bientôt disponible » ; republiée : même date de première publication
  await publier("mentions-legales", false);
  expect(await publique("mentions-legales")).toBeNull();
  expect((await publier("mentions-legales", true)).publie_le).toBe(publiee.publie_le);
  const journal = (await en(db, admin, () => lignes<{ j: { decision: string; titre: string; par: string }[] }>("select public.admin_journal(10) as j")))[0].j;
  expect(journal.filter((l) => l.decision.startsWith("page_")).map((l) => [l.decision, l.titre, l.par])).toEqual([
    ["page_publiee", "Mentions légales", "Yao Kouamé"], ["page_retiree", "Mentions légales", "Yao Kouamé"], ["page_publiee", "Mentions légales", "Yao Kouamé"],
  ]);
  await publier("mentions-legales", false);
});

test("Contact : demande avec ou sans compte, contrôles, 5 par jour, e-mail à l'équipe, traitée, ménage après un an", async () => {
  type Demande = { id: string; nom: string; email: string | null; telephone: string | null; sujet: string; reference: string | null;
    message: string; statut: string; traitee_par: string | null; avec_compte: boolean };
  // Seul le serveur du site (clé secrète, app/api/contact) enregistre une demande, après le contrôle anti-robot ;
  // il donne le compte connecté
  const envoyer = async (compte: string | null, demande: Record<string, unknown>) => {
    await db.exec("set role service_role");
    try {
      return (await lignes<{ id: string }>("select public.envoyer_contact($1, $2) as id", [demande, compte]))[0].id;
    } finally {
      await db.exec("reset role");
    }
  };
  const message = "Bonjour, je voudrais savoir comment publier une annonce pour un terrain.";
  // jamais directement depuis le navigateur, avec ou sans compte (un robot passerait à côté du contrôle)
  for (const compte of [null, koffi]) {
    await expect(en(db, compte, () => lignes("select public.envoyer_contact($1, $2)", [{ nom: "Robot", email: "robot@exemple.ci", message }, compte])))
      .rejects.toThrow(/permission denied/);
  }
  await expect(envoyer(null, { nom: "Aya", message })).rejects.toThrow(/adresse e-mail ou un numéro de téléphone/);
  await expect(envoyer(null, { nom: "A", email: "aya@exemple.ci", message })).rejects.toThrow(/Indiquez votre nom/);
  await expect(envoyer(null, { nom: "Aya", email: "aya@exemple", message })).rejects.toThrow(/adresse e-mail n'est pas valide/);
  await expect(envoyer(null, { nom: "Aya", telephone: "07 12", message })).rejects.toThrow(/numéro de téléphone n'est pas complet/);
  await expect(envoyer(null, { nom: "Aya", email: "aya@exemple.ci", message: "Allô ?" })).rejects.toThrow(/10 caractères au moins/);
  await expect(envoyer(null, { nom: "Aya", email: "aya@exemple.ci", message: "x".repeat(3001) })).rejects.toThrow(/trop long/);
  await expect(envoyer(null, { nom: "Aya", email: "aya@exemple.ci", sujet: "vacances", message })).rejects.toThrow(/Choisissez le sujet/);
  // la table n'est jamais lue directement
  await expect(en(db, koffi, () => lignes("select * from public.demandes_contact"))).rejects.toThrow(/permission denied/);

  // Sans compte : enregistrée, l'équipe est prévenue par e-mail (chaque administrateur)
  const aya = await envoyer(null, { nom: " Aya Touré ", email: "Aya@Exemple.ci", sujet: "arnaque", reference: "imm-2026-01006", message });
  const equipe = (await lignes<{ n: number }>("select count(*)::int as n from public.profils where role = 'admin' and suspendu_le is null"))[0].n;
  const emails = await lignes<{ profil_id: string; donnees: Record<string, unknown> }>(
    "select profil_id, donnees from public.notifications where modele = 'contact' and cle = $1", [`contact:${aya}`]);
  expect(emails).toHaveLength(equipe);
  expect(emails[0].donnees).toMatchObject({ nom: "Aya Touré", email: "aya@exemple.ci", sujet: "arnaque", reference: "IMM-2026-01006", message });
  // Avec un compte : rattachée au compte
  const deKoffi = await envoyer(koffi, { nom: "Koffi Yao", telephone: "+225 07 01 02 03 04", sujet: "compte", message });
  // 5 par jour au plus pour une même adresse ou un même numéro
  for (let i = 0; i < 4; i++) await envoyer(null, { nom: "Aya", email: "aya@exemple.ci", message: `${message} (${i})` });
  await expect(envoyer(null, { nom: "Aya", email: "AYA@exemple.ci", message })).rejects.toThrow(/déjà écrit plusieurs fois aujourd'hui/);

  // L'équipe : nouvelles demandes d'abord, tableau de bord ; traiter, remettre parmi les nouvelles
  const liste = async () => (await en(db, admin, () => lignes<{ d: Demande[] }>("select public.admin_contacts() as d")))[0].d;
  await expect(en(db, koffi, () => lignes("select public.admin_contacts()"))).rejects.toThrow(/Réservé à l'équipe|permission denied/);
  expect((await liste()).find((d) => d.id === deKoffi)).toMatchObject({ avec_compte: true, telephone: "+225 07 01 02 03 04", email: null, statut: "nouvelle" });
  expect((await liste()).find((d) => d.id === aya)).toMatchObject({ avec_compte: false, nom: "Aya Touré" });
  const tableau = async () => (await en(db, admin, () => lignes<{ t: { contacts: number } }>("select public.admin_tableau() as t")))[0].t.contacts;
  expect(await tableau()).toBe(6);
  await en(db, admin, () => lignes("select public.traiter_contact($1, true)", [aya]));
  expect(await tableau()).toBe(5);
  const traitee = (await liste()).find((d) => d.id === aya)!;
  expect(traitee).toMatchObject({ statut: "traitee", traitee_par: "Équipe 360Immo.ci" });
  expect((await liste()).at(-1)!.id).toBe(aya);   // les traitées après les nouvelles
  await expect(en(db, admin, () => lignes("select public.traiter_contact($1, true)", [crypto.randomUUID()]))).rejects.toThrow(/Demande introuvable/);

  // Répondre depuis l'Administration : e-mail au nom du site, à l'adresse du formulaire ; historique ; demande traitée
  type Reponse = { message: string; cree_le: string; par: string | null };
  const repondre = (compte: string, demande: string, reponse: string, niveau: "aal1" | "aal2" = "aal2") =>
    en(db, compte, () => lignes<{ id: string }>("select public.repondre_contact($1, $2) as id", [demande, reponse]), niveau);
  await lignes("update public.demandes_contact set statut = 'nouvelle', traitee_le = null, traitee_par = null where id = $1", [aya]);
  await expect(repondre(koffi, aya, "Bonjour")).rejects.toThrow(/Réservé à l'équipe/);
  await expect(repondre(admin, aya, "Bonjour", "aal1")).rejects.toThrow(/Réservé à l'équipe/);   // sans le code de l'application
  await expect(repondre(admin, aya, "  ")).rejects.toThrow(/Écrivez votre réponse/);
  await expect(repondre(admin, aya, "x".repeat(5001))).rejects.toThrow(/trop longue/);
  await expect(repondre(admin, deKoffi, "Bonjour Koffi")).rejects.toThrow(/n'a pas laissé d'adresse e-mail : rappelez-la au \+225 07 01 02 03 04/);
  await expect(repondre(admin, crypto.randomUUID(), "Bonjour")).rejects.toThrow(/Demande introuvable/);
  const texte = "Merci de nous avoir prévenus.\nNous retirons cette annonce.";
  await repondre(admin, aya, `  ${texte}  `);
  const envois = await lignes<{ email: string; profil_id: string | null; donnees: Record<string, unknown> }>(
    "select email, profil_id, donnees from public.notifications where modele = 'reponse_contact'");
  expect(envois).toHaveLength(1);
  expect(envois[0]).toMatchObject({ email: "aya@exemple.ci", profil_id: null });
  expect(envois[0].donnees).toMatchObject({ demande: aya, nom: "Aya Touré", sujet: "arnaque", message, reponse: texte });
  const repondue = (await liste()).find((d) => d.id === aya)! as Demande & { reponses: Reponse[] };
  expect(repondue).toMatchObject({ statut: "traitee", traitee_par: "Équipe 360Immo.ci" });
  expect(repondue.reponses).toMatchObject([{ message: texte, par: "Équipe 360Immo.ci" }]);
  expect((await liste()).find((d) => d.id === deKoffi)).toMatchObject({ reponses: [] });
  // la table des réponses n'est jamais lue directement
  await expect(en(db, admin, () => lignes("select * from public.reponses_contact"))).rejects.toThrow(/permission denied/);

  // Ménage : une demande traitée depuis plus d'un an disparaît à la demande suivante, avec ses réponses
  await lignes("update public.demandes_contact set traitee_le = now() - interval '13 months' where id = $1", [aya]);
  await envoyer(null, { nom: "Moussa", telephone: "+225 05 06 07 08 09", sujet: "partenariat", message });
  expect((await liste()).some((d) => d.id === aya)).toBe(false);
  expect((await lignes<{ n: number }>("select count(*)::int as n from public.reponses_contact where demande_id = $1", [aya]))[0].n).toBe(0);
});

test("Surveillance : passage de la tâche du matin noté, e-mails en attente depuis plus de 26 heures comptés (clé secrète seulement)", async () => {
  type Etat = { tache_du_matin: string | null; emails_en_retard: number };
  const serveur = async <T>(sql: string, valeurs: unknown[] = []) => {
    await db.exec("set role service_role");
    try {
      return await lignes<T>(sql, valeurs);
    } finally {
      await db.exec("reset role");
    }
  };
  const etat = async () => (await serveur<{ e: Etat }>("select public.etat_surveillance() as e"))[0].e;
  // jamais depuis le site, même pour l'équipe
  for (const compte of [null, admin]) {
    await expect(en(db, compte, () => lignes("select public.etat_surveillance()"))).rejects.toThrow(/permission denied/);
    await expect(en(db, compte, () => lignes("select public.noter_tache('matin')"))).rejects.toThrow(/permission denied/);
  }
  // Point de départ posé par la migration ; chaque passage de la tâche du matin avance la date
  const depart = (await etat()).tache_du_matin!;
  expect(Date.now() - Date.parse(depart)).toBeLessThan(26 * 3_600_000);
  await lignes("update public.taches_programmees set passee_le = now() - interval '3 days' where nom = 'matin'");
  await serveur("select public.noter_tache('matin')");
  expect(Date.now() - Date.parse((await etat()).tache_du_matin!)).toBeLessThan(60_000);
  // E-mails : seuls ceux qui attendent depuis plus de 26 heures comptent (un e-mail de la matinée part au prochain envoi)
  const avant = (await etat()).emails_en_retard;
  const ids = await lignes<{ id: string }>(
    `insert into public.notifications (modele, profil_id, donnees, cree_le) values
       ('message', $1, '{}', now() - interval '27 hours'), ('message', $1, '{}', now() - interval '2 hours') returning id`, [awa]);
  expect((await etat()).emails_en_retard).toBe(avant + 1);
  await lignes("update public.notifications set statut = 'envoyee' where id = any($1)", [ids.map((x) => x.id)]);
  expect((await etat()).emails_en_retard).toBe(avant);
});

test("Audience : compteurs anonymes (pages, visites, sources, appareils, campagnes), recherches, pages introuvables ; tableau de l'équipe", async () => {
  type Audience = Record<string, unknown> & {
    totaux: Record<string, number>; par_jour: { jour: string; vues: number; visites: number }[];
    par_heure: { heure: number; vues: number; visites: number }[]; par_jour_semaine: { jour: number; visites: number }[];
    par_mois: { mois: string; vues: number }[]; pages: { page: string; vues: number }[]; sources: { source: string; visites: number }[];
    appareils: { appareil: string; visites: number }[]; campagnes: Record<string, unknown>[]; parcours: Record<string, number>;
    favoris: Record<string, unknown>[]; annonceurs: Record<string, unknown>[];
    recherches: { total: number; sans_resultat: number; lieux: Record<string, unknown>[]; budgets: Record<string, unknown>[];
      types: Record<string, unknown>[]; combinaisons: Record<string, unknown>[]; sans_resultat_detail: Record<string, unknown>[] };
    demande_offre: Record<string, unknown>[]; verification: Record<string, unknown>; sans_contact: { nombre: number; annonces: Record<string, unknown>[] };
    reactivite: Record<string, number | null>; comptes: Record<string, number>; introuvables: Record<string, unknown>[];
  };
  const audience = async (jours = 7) =>
    (await en(db, admin, () => lignes<{ a: Audience }>("select public.admin_audience($1) as a", [jours])))[0].a;
  const page = (compte: string | null, ...p: unknown[]) =>
    en(db, compte, () => db.query("select public.noter_page($1, $2, $3, $4, $5, $6)", [p[0], p[1] ?? "direct", p[2] ?? "ordinateur", p[3] ?? false, p[4] ?? null, p[5] ?? null]));
  const recherche = (criteres: unknown, resultats: number | null) =>
    en(db, null, () => db.query("select public.noter_recherche($1, $2)", [criteres, resultats]));

  // Réservé à l'équipe ; les compteurs ne se lisent ni ne s'écrivent directement
  for (const compte of [null, koffi]) {
    await expect(en(db, compte, () => db.query("select public.admin_audience(7)"))).rejects.toThrow(/Réservé à l'équipe|permission denied/);
  }
  for (const table of ["audience", "campagnes", "recherches", "introuvables"]) {
    await expect(en(db, koffi, () => lignes(`select * from public.${table}`))).rejects.toThrow(/permission denied/);
  }
  await expect(en(db, null, () => db.query("insert into public.audience (jour, heure, page, source, appareil, vues) values (current_date, 1, 'accueil', 'direct', 'telephone', 999)")))
    .rejects.toThrow(/permission denied/);

  // Une visite venue de Google sur téléphone (3 pages), une autre d'une publicité Facebook ; valeurs inconnues ramenées à « autre »
  await page(null, "accueil", "google", "telephone", true);
  await page(null, "liste", "google", "telephone");
  await page(koffi, "fiche", "google", "telephone");
  await page(null, "accueil", "facebook", "ordinateur", true, "Pub Octobre 2026 !", "Facebook");
  await page(null, "piratage", "inconnu", "frigo");

  // Recherches : deux fois la même, une sans résultat, un lieu écrit à la main, des critères illisibles
  const cocody = { tx: "location", duree: "mois", types: ["appartement"], ville: "Abidjan", commune: "Cocody", quartier: "riviera 2", max: 250000, tri: "recent", page: 1 };
  await recherche(cocody, 3);
  await recherche(cocody, 5);
  await recherche({ tx: "achat", types: ["terrain"], ville: "Abidjan", commune: "Bingerville", max: 30000000 }, 0);
  await recherche({ texte: "  Assinie Mafia ", types: ["villa", "maison"] }, 2);
  await recherche(JSON.stringify("n'importe quoi"), null);
  // un numéro ou une adresse e-mail tapés dans le champ du lieu ne sont jamais gardés
  await recherche({ texte: "07 48 32 11 90" }, 0);
  await recherche({ texte: "awa@exemple.ci" }, 0);

  // Pages introuvables : l'adresse seulement ; une adresse qui n'en est pas une est ignorée
  await en(db, null, () => db.query("select public.noter_introuvable($1)", ["/annonces/imm-2099-99999?utm_source=x#haut"]));
  await en(db, null, () => db.query("select public.noter_introuvable($1)", ["https://ailleurs.example/piege"]));

  const a = await audience(7);
  expect(a).toMatchObject({ jours: 7 });
  expect(a.totaux).toMatchObject({ vues: 5, visites: 2, vues_aujourdhui: 5, visites_aujourdhui: 2, vues_avant: 0 });
  expect(a.par_jour).toHaveLength(7);
  expect(a.par_jour.at(-1)).toMatchObject({ vues: 5, visites: 2 });
  expect(a.par_heure).toHaveLength(24);
  expect(a.par_heure.reduce((t, h) => t + h.visites, 0)).toBe(2);
  expect(a.par_jour_semaine).toHaveLength(7);
  expect(a.par_mois).toHaveLength(12);
  expect(a.par_mois.at(-1)).toMatchObject({ vues: 5 });
  expect(a.pages).toEqual(expect.arrayContaining([{ page: "accueil", vues: 2 }, { page: "liste", vues: 1 }, { page: "fiche", vues: 1 }, { page: "autre", vues: 1 }]));
  expect(a.sources).toEqual([{ source: "facebook", visites: 1 }, { source: "google", visites: 1 }]);
  expect(a.appareils).toEqual(expect.arrayContaining([{ appareil: "telephone", visites: 1 }, { appareil: "ordinateur", visites: 1 }]));
  expect(a.campagnes).toEqual([{ campagne: "pub-octobre-2026", source: "facebook", visites: 1 }]);
  expect(a.parcours).toMatchObject({ visites: 2, recherches: 7 });

  // Recherches : lieux reconnus (quartier écrit sans majuscule), lieu écrit à la main, tranches de budget, sans résultat
  expect(a.recherches).toMatchObject({ total: 7, sans_resultat: 4 });
  expect(a.recherches.lieux).toEqual([
    { lieu: "Riviera 2 (Cocody)", nombre: 2, sans_resultat: 0 },
    { lieu: "« (texte masqué) »", nombre: 2, sans_resultat: 2 },
    { lieu: "Bingerville (Abidjan)", nombre: 1, sans_resultat: 1 },
    { lieu: "« assinie mafia »", nombre: 1, sans_resultat: 0 },
  ]);
  expect(a.recherches.budgets).toEqual(expect.arrayContaining([
    { transaction: "location", duree: "mois", budget: "200 000 à 300 000 / mois", nombre: 2 },
    { transaction: "achat", duree: "", budget: "25 à 50 millions", nombre: 1 },
  ]));
  expect(a.recherches.types).toEqual(expect.arrayContaining([
    { type_bien: "appartement", nom: "Appartement", nombre: 2 }, { type_bien: "plusieurs", nom: "Plusieurs types", nombre: 1 },
    { type_bien: "", nom: "Tous les types", nombre: 3 }, { type_bien: "terrain", nom: "Terrain", nombre: 1 },
  ]));
  expect(a.recherches.combinaisons).toEqual(expect.arrayContaining([{ transaction: "location", duree: "mois", type_nom: "Appartement",
    lieu: "Riviera 2 (Cocody)", budget: "200 000 à 300 000 / mois", nombre: 2 }]));
  expect(a.recherches.sans_resultat_detail).toEqual(expect.arrayContaining([
    { transaction: "achat", duree: "", type_nom: "Terrain", lieu: "Bingerville (Abidjan)", budget: "25 à 50 millions", nombre: 1 }]));
  // Demande et offre : recherches de la période, annonces en ligne dans la commune
  const enLigne = async (commune: string) => (await lignes<{ n: number }>(
    "select count(*)::int as n from public.annonces_en_ligne where ville = 'Abidjan' and commune = $1", [commune]))[0].n;
  expect(a.demande_offre).toEqual(expect.arrayContaining([
    expect.objectContaining({ ville: "Abidjan", commune: "Cocody", recherches: 2, location: 2, achat: 0, offre: await enLigne("Cocody") }),
    expect.objectContaining({ ville: "Abidjan", commune: "Bingerville", recherches: 1, location: 0, achat: 1 }),
  ]));
  expect(a.introuvables).toEqual([expect.objectContaining({ chemin: "/annonces/imm-2099-99999", nombre: 1 })]);

  // Biens les plus aimés et meilleurs annonceurs
  const abobo = await lieu(db, "Abidjan", "Abobo");
  const fatou = await inscrire(db, { prenom: "Fatou", nom: "Sylla" });
  const publier = async (titre: string, publieeIlYa = 0) => {
    const base = await annonceType(db, { ...abobo, quartier_id: null, titre });
    const x = await en(db, fatou, () => creerAnnonce(db, { ...base, statut: "en_attente" }));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [x.id]);
    // la date de publication est mise à la publication : la reculer ensuite
    await db.query("update public.annonces set publiee_le = now() - make_interval(days => $2) where id = $1", [x.id, publieeIlYa]);
    return String(x.id);
  };
  const sansContactAvant = (await audience(30)).sans_contact.nombre;
  const aimee = await publier("Abobo appartement très aimé");
  const oubliee = await publier("Abobo appartement sans contact", 20);
  for (const compte of [koffi, awa]) await en(db, compte, () => db.query("insert into public.favoris (annonce_id) values ($1)", [aimee]));
  const b = await audience(30);
  const reference = async (id: string) => (await lignes<{ reference: string }>("select reference from public.annonces where id = $1", [id]))[0].reference;
  expect(b.favoris).toEqual(expect.arrayContaining([expect.objectContaining({ reference: await reference(aimee), favoris: 2, nouveaux: 2, commune: "Abobo", en_ligne: true })]));
  expect(b.annonceurs).toEqual(expect.arrayContaining([expect.objectContaining({ nom: "Fatou Sylla", agence: false, en_ligne: 2, annonces: 2 })]));
  // En ligne depuis 14 jours ou plus, sans aucun contact ; dès qu'une personne écrit, elle sort de la liste
  expect(b.sans_contact.nombre).toBe(sansContactAvant + 1);
  const conversation = (await lignes<{ id: string }>(
    "insert into public.conversations (annonce_id, client_id, annonceur_id) values ($1, $2, $3) returning id", [oubliee, koffi, fatou]))[0].id;
  await lignes("insert into public.messages (conversation_id, auteur_id, contenu) values ($1, $2, 'Bonjour, est-il libre ?')", [conversation, koffi]);
  const c = await audience(30);
  expect(c.sans_contact.nombre).toBe(sansContactAvant);
  // Réactivité : l'annonceur répond
  expect(c.reactivite.messages_repondus).toBe(b.reactivite.messages_repondus);
  await lignes("insert into public.messages (conversation_id, auteur_id, contenu) values ($1, $2, 'Oui, il est libre.')", [conversation, fatou]);
  const d = await audience(30);
  expect(d.reactivite.messages_repondus).toBe(Number(c.reactivite.messages_repondus) + 1);
  expect(d.reactivite.premiere_reponse_heures).not.toBeNull();

  // Délai de vérification : moment de l'envoi gardé avec l'annonce et repris dans le journal de l'équipe
  const base = await annonceType(db, { ...abobo, quartier_id: null, titre: "Abobo maison à vérifier" });
  const envoyee = String((await en(db, fatou, () => creerAnnonce(db, { ...base, statut: "en_attente" }))).id);
  const [e] = await lignes<{ envoyee: boolean }>("select envoyee_le is not null as envoyee from public.annonces where id = $1", [envoyee]);
  expect(e.envoyee).toBe(true);
  await en(db, admin, () => db.query("select public.moderer_annonce($1, 'publier', null)", [envoyee]));
  const [m] = await lignes<{ envoyee: boolean }>("select envoyee_le is not null as envoyee from public.moderations where annonce_id = $1", [envoyee]);
  expect(m.envoyee).toBe(true);
  const v = (await audience(30)).verification;
  expect(Number(v.publiees)).toBeGreaterThan(0);
  expect(v.delai_median_heures).not.toBeNull();

  // Comptes actifs : dernière connexion depuis 7 et 30 jours
  await lignes("update auth.users set last_sign_in_at = now() - interval '2 days' where id = $1", [awa]);
  await lignes("update auth.users set last_sign_in_at = now() - interval '20 days' where id = $1", [koffi]);
  expect((await audience(30)).comptes).toMatchObject({ actifs_7: 1, actifs_30: 2 });
  // Période inconnue : 30 jours
  expect((await audience(12)).jours).toBe(30);

  // Pages Cookies et Confidentialité : la mesure d'audience expliquée (anonyme, sans cookie), point ajouté aux notes du juriste
  const [cookies] = await lignes<{ resume: string; contenu: string; notes: string }>("select resume, contenu, notes from public.pages_site where slug = 'cookies'");
  expect(cookies.resume).toContain("mesure d'audience anonyme, sans cookie");
  expect(cookies.contenu).toContain("chaque page vue est comptée **de façon anonyme**");
  expect(cookies.contenu).not.toContain("Si nous ajoutons un jour");
  expect(cookies.notes).toContain("Mesure d'audience anonyme ajoutée");
  const [confidentialite] = await lignes<{ contenu: string }>("select contenu from public.pages_site where slug = 'confidentialite'");
  expect(confidentialite.contenu).toContain("Sa mesure d'audience est anonyme");
});

// ══ « Attaque de l'extérieur » : avec la clé publique, on essaie de changer chaque colonne de ses propres lignes ══
test("Attaque de l'extérieur : un compte ne change que les champs prévus de ses lignes ; un visiteur et un inconnu ne changent rien", async () => {
  test.setTimeout(120_000);
  const pirate = await inscrire(db, { prenom: "Paul", nom: "Pirate", telephone: "+225 07 99 88 77 66" });
  const curieux = await inscrire(db, { prenom: "Clara", nom: "Curieuse" });
  const [agence] = await lignes<{ id: string }>(
    "insert into public.agences (nom, slug, verifiee) values ('Agence Témoin', 'agence-temoin', true) returning id");
  const [autreAnnonce] = await lignes<{ id: string }>("select id from public.annonces where auteur_id = $1 limit 1", [awa]);

  // À l'ajout : date de création du serveur, pas d'agence étrangère, pas de date d'envoi inventée
  const champs = await annonceType(db, { titre: "Appartement de Paul", statut: "en_attente", cree_le: "2001-01-01T00:00:00Z",
    agence_id: agence.id, envoyee_le: "2001-01-01T00:00:00Z" });
  const annonce = await en(db, pirate, () => creerAnnonce(db, champs));
  const [ajout] = await lignes<{ recente: boolean; agence_id: string | null; envoyee_recente: boolean }>(
    `select cree_le > now() - interval '1 minute' as recente, agence_id, envoyee_le > now() - interval '1 minute' as envoyee_recente
       from public.annonces where id = $1`, [annonce.id]);
  expect(ajout).toEqual({ recente: true, agence_id: null, envoyee_recente: true });
  await db.query("update public.annonces set statut = 'publiee' where id = $1", [annonce.id]);
  const [photo] = await en(db, pirate, () => lignes<{ id: string }>(
    "insert into public.photos_annonce (annonce_id, chemin, ordre, cree_le) values ($1, $2, 0, '2001-01-01') returning id", [annonce.id, `${String(annonce.id)}/a.webp`]));
  const [alerte] = await en(db, pirate, () => lignes<{ id: string }>(
    "insert into public.alertes (nom, criteres) values ('Mon alerte', '{\"tx\":\"location\"}') returning id"));
  const [conversation] = await lignes<{ id: string }>(
    "insert into public.conversations (annonce_id, client_id, annonceur_id) values ($1, $2, $3) returning id", [annonce.id, curieux, pirate]);
  const [message] = await lignes<{ id: string }>(
    "insert into public.messages (conversation_id, auteur_id, contenu) values ($1, $2, 'Bonjour, est-ce libre ?') returning id", [conversation.id, curieux]);

  /** Une autre valeur plausible pour la colonne (une vraie agence, l'annonce d'un autre, un autre compte…) */
  const autreValeur = (colonne: string, type: string, actuelle: string | null) => {
    if (colonne === "role") return "admin";
    if (colonne === "statut") return "publiee";
    if (colonne === "agence_id") return agence.id;
    if (colonne === "annonce_id") return autreAnnonce.id;
    if (type === "uuid") return curieux;
    if (type === "boolean") return actuelle === "true" ? "false" : "true";
    if (type.startsWith("timestamp")) return "2099-01-01T00:00:00Z";
    if (type === "date") return "2099-01-01";
    if (["integer", "smallint", "bigint", "numeric", "double precision"].includes(type)) return 77;
    if (type === "jsonb") return '{"pirate":true}';
    if (type === "ARRAY") return "{pirate}";
    return "pirate";
  };
  /** Colonnes de la ligne que le compte a réussi à changer (chaque essai est annulé ensuite) */
  async function modifiables(table: string, id: string, compte: string) {
    const colonnes = await lignes<{ c: string; t: string }>(
      "select column_name as c, data_type as t from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position", [table]);
    const changees: string[] = [];
    for (const { c, t } of colonnes.filter((x) => x.c !== "id")) {
      const lire = async () => (await lignes<{ v: string | null }>(`select ${c}::text as v from public.${table} where id = $1`, [id]))[0].v;
      const avant = await lire();
      await db.exec("begin");
      try {
        await en(db, compte, () => db.query(`update public.${table} set ${c} = $1 where id = $2`, [autreValeur(c, t, avant), id]));
        if ((await lire()) !== avant) changees.push(c);
      } catch {
        // refusé : très bien
      } finally {
        await db.exec("rollback");
      }
    }
    return { essayees: colonnes.map((x) => x.c), changees };
  }
  const pas = (prevues: string[]) => (r: { changees: string[] }) => r.changees.filter((c) => !prevues.includes(c));

  const profil = await modifiables("profils", pirate, pirate);
  expect(pas(["prenom", "nom", "telephone", "telephone2", "telephone_whatsapp", "telephone2_whatsapp", "telephone2_type",
    "demande_agence", "emails_messages", "emails_visites", "emails_annonces", "avis_vus_le", "modifie_le"])(profil)).toEqual([]);
  expect(profil.essayees).toEqual(expect.arrayContaining(["role", "agence_id", "code_vitrine", "suspendu_le", "identite_verifiee_le", "cree_le"]));

  const ann = await modifiables("annonces", String(annonce.id), pirate);
  expect(pas(["statut", "transaction", "type_bien", "titre", "description", "prix", "loyer_par", "caution_mois", "ville_id", "commune_id",
    "quartier_id", "adresse", "latitude", "longitude", "surface", "pieces", "studio", "chambres", "sanitaires", "meuble", "dans_immeuble",
    "etage", "commodites", "contact_nom", "contact_telephone", "contact_telephone2", "type_vendeur", "contact_email", "contact_whatsapp",
    "contact_telephone2_whatsapp", "quartier_texte", "disponibles", "modifie_le"])(ann)).toEqual([]);
  expect(ann.essayees).toEqual(expect.arrayContaining(["reference", "auteur_id", "agence_id", "premium", "verifiee", "vues",
    "publiee_le", "expire_le", "cree_le", "envoyee_le"]));

  expect(pas(["chemin", "ordre", "empreinte"])(await modifiables("photos_annonce", photo.id, pirate))).toEqual([]);
  expect(pas(["nom", "criteres", "frequence", "active", "adresse"])(await modifiables("alertes", alerte.id, pirate))).toEqual([]);
  // Le destinataire d'un message le marque lu, sans rien y changer d'autre
  expect(pas(["lu_le"])(await modifiables("messages", message.id, pirate))).toEqual([]);

  // Se publier soi-même : refusé
  await db.query("update public.annonces set statut = 'en_attente' where id = $1", [annonce.id]);
  await expect(en(db, pirate, () => db.query("update public.annonces set statut = 'publiee' where id = $1", [annonce.id])))
    .rejects.toThrow(/vérifiée par 360Immo.ci avant d'être publiée/);

  // Un visiteur sans compte, puis un compte sans rien à lui : supprimer ou modifier toutes les lignes de chaque table
  const tables = (await lignes<{ t: string }>("select tablename as t from pg_tables where schemaname = 'public' order by 1")).map((x) => x.t);
  const inconnu = await inscrire(db, { prenom: "Ines", nom: "Inconnue" });
  for (const compte of [null, inconnu]) {
    const touchees: string[] = [];
    for (const t of tables) {
      const [{ c }] = await lignes<{ c: string }>(
        "select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position limit 1", [t]);
      for (const sql of [`delete from public.${t}`, `update public.${t} set ${c} = ${c}`]) {
        await db.exec("begin");
        try {
          const n = (await en(db, compte, () => db.query(sql))).affectedRows ?? 0;
          // (un compte modifie son propre profil, rien d'autre)
          if (n > (compte && t === "profils" && sql.startsWith("update") ? 1 : 0)) touchees.push(`${sql} : ${n}`);
        } catch {
          // refusé : très bien
        } finally {
          await db.exec("rollback");
        }
      }
    }
    expect(touchees, compte ? "compte sans rien à lui" : "visiteur sans compte").toEqual([]);
  }
});

test("Deux types de compte : un particulier publie à son nom (celui de sa pièce), une agence au nom enregistré par l'équipe ; badges séparés", async () => {
  const identiteVerifiee = (id: string) => db.query(
    "update public.profils set identite_verifiee_le = now(), identite_expire_le = current_date + 365 where id = $1", [id]);
  const publier = (id: unknown) => db.query("update public.annonces set statut = 'publiee' where id = $1", [id]);
  const enLigne = async (id: unknown) => (await en(db, null, () => lignes<{ type_vendeur: string; contact_nom: string; annonceur_verifie: boolean }>(
    "select type_vendeur, contact_nom, annonceur_verifie from public.annonces_en_ligne where id = $1", [id])))[0];
  const contact = (id: unknown) => numeroVisiteur<{ nom: string; type_vendeur: string }>(id);
  const soleil = { type_vendeur: "agence", contact_nom: "Soleil Immo" };

  // Particulier à l'identité vérifiée : « Agence » et nom écrit à la main ignorés ; son nom, badge « Identité vérifiée »
  const fanta = await inscrire(db, { prenom: "Fanta", nom: "Diallo" });
  await identiteVerifiee(fanta);
  const a1 = await en(db, fanta, async () => creerAnnonce(db, await annonceType(db, { titre: "Appartement de l'essai agence 1", statut: "en_attente", ...soleil })));
  await publier(a1.id);
  expect(await enLigne(a1.id)).toEqual({ type_vendeur: "particulier", contact_nom: "Fanta D.", annonceur_verifie: true });
  expect(await contact(a1.id)).toMatchObject({ nom: "Fanta Diallo", type_vendeur: "particulier" });
  await en(db, fanta, () => db.query("update public.annonces set contact_nom = 'Soleil Immo' where id = $1", [a1.id]));
  expect(await contact(a1.id)).toMatchObject({ nom: "Fanta Diallo" });
  // Nom du compte changé (le badge tombe, …_identite_comptes.sql) : ses annonces suivent
  await en(db, fanta, () => db.query("update public.profils set nom = 'Diallo Touré' where id = $1", [fanta]));
  expect(await contact(a1.id)).toMatchObject({ nom: "Fanta Diallo Touré" });
  expect(await enLigne(a1.id)).toMatchObject({ annonceur_verifie: false });

  // Demande d'agence en cours : toujours particulier (l'équipe valide l'agence en vérifiant l'annonce)
  const issa = await inscrire(db, { prenom: "Issa", nom: "Bamba", agence: "Bamba Immo" });
  await identiteVerifiee(issa);
  const a2 = await en(db, issa, async () => creerAnnonce(db, await annonceType(db, { titre: "Appartement de l'essai agence 2", statut: "en_attente", ...soleil })));
  await publier(a2.id);
  expect(await enLigne(a2.id)).toEqual({ type_vendeur: "particulier", contact_nom: "Issa B.", annonceur_verifie: true });
  // Agence validée par l'équipe : toutes ses annonces passent au nom de l'agence ; pas de badge avant le RCCM
  const [{ ag }] = await en(db, admin, () => lignes<{ ag: string }>("select public.valider_agence($1) as ag", [issa]));
  expect(await enLigne(a2.id)).toEqual({ type_vendeur: "agence", contact_nom: "Bamba Immo", annonceur_verifie: false });
  expect(await contact(a2.id)).toMatchObject({ nom: "Bamba Immo", type_vendeur: "agence" });
  // Une agence ne publie pas comme particulier ni sous un autre nom
  const a3 = await en(db, issa, async () => creerAnnonce(db, await annonceType(db, {
    titre: "Appartement de l'essai agence 3", statut: "en_attente", type_vendeur: "particulier", contact_nom: "Issa Bamba" })));
  await publier(a3.id);
  expect(await enLigne(a3.id)).toEqual({ type_vendeur: "agence", contact_nom: "Bamba Immo", annonceur_verifie: false });
  // RCCM contrôlé (badge), agence renommée par l'équipe : ses annonces suivent
  await db.query("update public.agences set verifiee = true, nom = 'Bamba Immobilier' where id = $1", [ag]);
  expect(await enLigne(a3.id)).toEqual({ type_vendeur: "agence", contact_nom: "Bamba Immobilier", annonceur_verifie: true });
  expect(await contact(a2.id)).toMatchObject({ nom: "Bamba Immobilier" });
});

test("« Afficher le numéro » : sans compte, seulement par le serveur du site ; 20 en 10 minutes et 100 par jour par connexion, 40 et 200 par compte", async () => {
  const [a] = await lignes<{ id: string }>("select id from public.annonces_en_ligne limit 1");
  // Plus de numéros demandés directement à la base par un visiteur, ni par l'ancienne fonction
  await expect(en(db, null, () => db.query("select public.afficher_numero($1, 'x')", [a.id]))).rejects.toThrow(/permission denied/);
  await expect(en(db, null, () => db.query("select public.contact_annonce($1)", [a.id]))).rejects.toThrow(/permission denied/);
  await expect(en(db, koffi, () => db.query("select public.contact_annonce($1)", [a.id]))).rejects.toThrow(/permission denied/);
  await expect(numeroVisiteur(a.id, " ")).rejects.toThrow(/Adresse du visiteur manquante/);

  // Par connexion : 20 en 10 minutes, puis un message qui propose de se connecter ; une autre connexion n'est pas gênée
  for (let i = 0; i < 20; i++) expect(await numeroVisiteur(a.id, "ip-1")).toMatchObject({ telephone: expect.any(String) });
  await expect(numeroVisiteur(a.id, "ip-1")).rejects.toThrow(/en peu de temps : réessayez dans quelques minutes, ou connectez-vous pour continuer/);
  expect(await numeroVisiteur(a.id, "ip-2")).toMatchObject({ telephone: expect.any(String) });
  // 100 dans la journée ; ceux d'hier ne comptent plus
  await db.query("insert into public.numeros_affiches values ('adresse:ip-3', now() - interval '2 hours', 100), ('adresse:ip-4', now() - interval '25 hours', 100)");
  await expect(numeroVisiteur(a.id, "ip-3")).rejects.toThrow(/aujourd'hui depuis cette connexion : connectez-vous pour continuer, ou réessayez demain/);
  expect(await numeroVisiteur(a.id, "ip-4")).toMatchObject({ telephone: expect.any(String) });

  // Compte connecté : compté pour le compte (l'adresse donnée n'y change rien) : 40 en 10 minutes, 200 par jour
  const curieux = await inscrire(db, { prenom: "Cyril", nom: "Curieux" });
  const parCompte = (compte: string) => en(db, compte, () => lignes("select public.afficher_numero($1, 'ip-1') as c", [a.id]));
  for (let i = 0; i < 40; i++) await parCompte(curieux);
  await expect(parCompte(curieux)).rejects.toThrow(/en peu de temps : réessayez dans quelques minutes\.$/);
  const assidu = await inscrire(db, { prenom: "Aline", nom: "Assidue" });
  await db.query("insert into public.numeros_affiches values ($1, now() - interval '3 hours', 200)", [`compte:${assidu}`]);
  await expect(parCompte(assidu)).rejects.toThrow(/aujourd'hui : réessayez demain/);

  // Annonce plus en ligne : rien, et rien de compté
  const [brouillon] = await lignes<{ id: string }>("select id from public.annonces where statut <> 'publiee' limit 1");
  expect(await numeroVisiteur(brouillon.id, "ip-5")).toBeNull();
  expect(await lignes("select * from public.numeros_affiches where cle = 'adresse:ip-5'")).toEqual([]);
  // Les compteurs ne se lisent pas depuis le site
  await expect(en(db, curieux, () => db.query("select * from public.numeros_affiches"))).rejects.toThrow(/permission denied/);
});

test("Index : les colonnes lues souvent (messages, visites, rappels, favoris, journal) en ont un", async () => {
  const index = (await lignes<{ t: string; c: string }>(
    `select t.relname as t, a.attname as c from pg_index i join pg_class t on t.oid = i.indrelid
       join pg_attribute a on a.attrelid = t.oid and a.attnum = i.indkey[0] join pg_namespace n on n.oid = t.relnamespace
      where n.nspname = 'public'`)).map((x) => `${x.t}.${x.c}`);
  expect(index).toEqual(expect.arrayContaining(["conversations.client_id", "conversations.annonceur_id", "visites.demandeur_id",
    "visites.telephone", "rappels.demandeur_id", "favoris.annonce_id", "messages.auteur_id", "signalements.auteur_id",
    "moderations.annonce_id", "verifications.annonce_id", "profils.agence_id", "annonces.ville_id"]));
});

test("Ménage des e-mails : ceux de plus de 6 mois sont effacés chaque matin, les récents restent ; durée dans la politique de confidentialité", async () => {
  const ajouter = async (age: string, statut: string) => (await lignes<{ id: string }>(
    `insert into public.notifications (modele, email, donnees, statut, cree_le)
     values ('visite', 'menage@exemple.ci', '{"nom": "Test ménage"}', $2, now() - $1::interval) returning id`, [age, statut]))[0].id;
  const ancien = await ajouter("7 months", "envoyee");
  const ancienEnEchec = await ajouter("200 days", "echec");
  const recent = await ajouter("5 months", "envoyee");
  const aujourdhui = await ajouter("0 days", "a_envoyer");
  // jamais depuis le site, même pour un compte de l'équipe
  await expect(en(db, admin, () => lignes("select public.effacer_vieux_emails()"))).rejects.toThrow(/permission denied/);
  await expect(en(db, null, () => lignes("select public.effacer_vieux_emails()"))).rejects.toThrow(/permission denied/);
  const effaces = (await lignes<{ n: number }>("select public.effacer_vieux_emails() as n"))[0].n;
  expect(effaces).toBeGreaterThanOrEqual(2);
  const restants = (await lignes<{ id: string }>("select id from public.notifications where id = any($1)", [[ancien, ancienEnEchec, recent, aujourdhui]]))
    .map((x) => x.id);
  expect(restants.sort()).toEqual([recent, aujourdhui].sort());
  expect((await lignes<{ n: number }>("select public.effacer_vieux_emails() as n"))[0].n).toBe(0);
  await lignes("delete from public.notifications where email = 'menage@exemple.ci'");
  // la politique de confidentialité (brouillon) annonce la durée
  const [{ contenu }] = await lignes<{ contenu: string }>("select contenu from public.pages_site where slug = 'confidentialite'");
  expect(contenu).toContain("- **E-mails envoyés par le site** (alertes, messages reçus, demandes de visite, rappels) : une copie est gardée 6 mois");
});

test("Règles d'accès : auth.uid() et est_admin() calculés une fois par requête, pas à chaque ligne", async () => {
  const regles = await lignes<{ t: string; nom: string; texte: string }>(
    `select tablename as t, policyname as nom, coalesce(qual, '') || ' ' || coalesce(with_check, '') as texte
       from pg_policies where schemaname = 'public'`);
  expect(regles.length).toBeGreaterThan(20);
  // un appel direct (non précédé de « SELECT ») serait recalculé pour chaque ligne lue
  const directes = regles.filter((r) => /(?<!SELECT )(?<!\.)(auth\.uid\(\)|(?:public\.)?est_admin\(\))/.test(r.texte));
  expect(directes.map((r) => `${r.t} : ${r.nom}`)).toEqual([]);
  // le plan de la requête le montre : un calcul à part (InitPlan), fait une seule fois
  const plan = (await en(db, awa, () => lignes<{ "QUERY PLAN": string }>("explain select * from public.favoris")))
    .map((l) => l["QUERY PLAN"]).join("\n");
  expect(plan).toContain("InitPlan");
});

test("Double authentification de l'équipe : sans le code de l'application (aal1), un compte « admin » n'a aucun droit de l'équipe", async () => {
  const estAdmin = (niveau: "aal1" | "aal2", compte = admin) =>
    en(db, compte, () => lignes<{ ok: boolean }>("select public.compte_admin() as ok"), niveau).then((r) => r[0].ok);
  const profilsVus = (niveau: "aal1" | "aal2") =>
    en(db, admin, () => lignes<{ id: string }>("select id from public.profils"), niveau).then((r) => r.map((x) => x.id));
  // avec le code (connexion « aal2 ») : les droits de l'équipe
  expect(await estAdmin("aal2")).toBe(true);
  expect((await profilsVus("aal2")).length).toBeGreaterThan(1);
  await en(db, admin, () => lignes("select public.admin_tableau()"), "aal2");
  // mot de passe seul (« aal1 ») : un compte ordinaire, qui ne voit que son profil
  expect(await estAdmin("aal1")).toBe(false);
  expect(await profilsVus("aal1")).toEqual([admin]);
  await expect(en(db, admin, () => lignes("select public.admin_tableau()"), "aal1")).rejects.toThrow(/Réservé à l'équipe/);
  // un compte qui n'est pas de l'équipe n'en a jamais les droits, même avec un code
  expect(await estAdmin("aal2", awa)).toBe(false);
});

test("Paiement par SasPay : une seule page de paiement par achat ; ce qui reste à revérifier ; réservé au serveur", async () => {
  type AVerifier = { id: string; statut: string; montant: number; session: string | null };
  const aya = await inscrire(db, { prenom: "Aya", nom: "Konan" });
  const serveur = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
    await db.exec("set role service_role");
    try {
      return await lignes<T>(sql, params);
    } finally {
      await db.exec("reset role");
    }
  };
  const annonce = await en(db, aya, async () => creerAnnonce(db, { ...(await annonceType(db)), titre: "Villa SasPay", statut: "en_attente" }));
  await db.query("update public.annonces set statut = 'publiee' where id = $1", [annonce.id]);
  const commencer = async (offre: string) =>
    (await en(db, aya, () => lignes<{ p: { id: string; montant: number } }>("select public.commencer_paiement($1, $2) as p", [offre, annonce.id])))[0].p;
  const presenter = async (id: string) =>
    (await serveur<{ p: Record<string, unknown> }>("select public.paiement_a_payer($1, 'saspay') as p", [id]))[0].p;
  const noter = async (id: string, session: string) =>
    (await serveur<{ a: string | null }>("select public.noter_session_paiement($1, $2, $3) as a", [id, session, `https://pay.exemple/${session}`]))[0].a;
  const aVerifier = async (montant: number | null = null) =>
    (await serveur<{ l: AVerifier[] }>("select public.paiements_a_verifier('saspay', $1) as l", [montant]))[0].l;

  const premium = await commencer("premium_30");
  expect(await presenter(premium.id)).toMatchObject({ prenom: "Aya", nom_famille: "Konan", statut: "en_attente", session: null, session_adresse: null });
  // pas de page ouverte : rien à revérifier avant un jour, puis à clore
  expect(await aVerifier()).toEqual([]);
  await db.query("update public.paiements set cree_le = now() - interval '25 hours' where id = $1", [premium.id]);
  expect((await aVerifier()).map((p) => [p.id, p.session])).toEqual([[premium.id, null]]);

  // Deux clics en même temps : la première page gardée sert aux deux
  expect(await noter(premium.id, "s-1")).toBe("https://pay.exemple/s-1");
  expect(await noter(premium.id, "s-2")).toBe("https://pay.exemple/s-1");
  expect(await presenter(premium.id)).toMatchObject({ session: "s-1", session_adresse: "https://pay.exemple/s-1" });

  // À revérifier : par montant (avis de SasPay), les plus récents d'abord, jamais ceux d'un autre fournisseur
  const remontee = await commencer("remontee");
  await presenter(remontee.id);
  await noter(remontee.id, "s-3");
  expect((await aVerifier()).map((p) => p.session)).toEqual(["s-3", "s-1"]);
  expect((await aVerifier(5000)).map((p) => p.session)).toEqual(["s-1"]);
  expect(await aVerifier(1234)).toEqual([]);
  expect((await serveur<{ l: AVerifier[] }>("select public.paiements_a_verifier('simulation') as l"))[0].l.some((p) => p.session)).toBe(false);

  // Refusé : encore revérifié 2 jours (le client peut réessayer sur la même page), et peut finir payé
  await serveur("select public.echec_paiement($1, 'Refusé')", [premium.id]);
  expect((await aVerifier(5000)).map((p) => p.statut)).toEqual(["echouee"]);
  await db.query("update public.paiements set echouee_le = now() - interval '3 days' where id = $1", [premium.id]);
  expect(await aVerifier(5000)).toEqual([]);
  expect((await serveur<{ r: { statut: string } }>("select public.confirmer_paiement($1, 'TXN-1', 'Wave') as r", [premium.id]))[0].r.statut).toBe("payee");
  // Avis d'une transaction qui a déjà payé un achat : rien à chercher parmi les autres
  const avis = async (transaction: string) =>
    (await serveur<{ l: AVerifier[] }>("select public.paiements_a_verifier('saspay', null, 40, $1) as l", [transaction]))[0].l.length;
  expect([await avis("TXN-1"), await avis("TXN-autre")]).toEqual([0, 1]);
  // Payé : plus de page à ouvrir, plus rien à revérifier
  expect(await noter(premium.id, "s-9")).toBeNull();
  await serveur("select public.confirmer_paiement($1, 'TXN-2', 'Wave')", [remontee.id]);
  expect(await aVerifier()).toEqual([]);

  for (const compte of [null, aya, admin]) {
    await expect(en(db, compte, () => lignes("select public.noter_session_paiement($1, 'x', 'y')", [premium.id]))).rejects.toThrow(/permission denied/);
    await expect(en(db, compte, () => lignes("select public.paiements_a_verifier('saspay')"))).rejects.toThrow(/permission denied/);
  }
});

test("Offres payantes (étape 8a) : paiement commencé par l'annonceur, confirmé par le serveur seulement ; remontée, 24 heures, reçu", async () => {
  type Carte = { id: string; premium: boolean };
  const bamba = await inscrire(db, { prenom: "Bamba", nom: "Traoré", telephone: "+225 01 98 76 54 32" });
  const serveur = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
    await db.exec("set role service_role");
    try {
      return await lignes<T>(sql, params);
    } finally {
      await db.exec("reset role");
    }
  };
  // Deux annonces en ligne de Bamba (A plus ancienne que B), et un brouillon
  const base8a = await annonceType(db);
  const creer = async (titre: string, statut = "en_attente") => en(db, bamba, () => creerAnnonce(db, { ...base8a, titre, statut }));
  const A = await creer("Appartement Lagunaire Offres A");
  const B = await creer("Appartement Lagunaire Offres B");
  const brouillon = await creer("Appartement Lagunaire Offres brouillon", "brouillon");
  await db.query("update public.annonces set statut = 'publiee' where id = any($1)", [[A.id, B.id]]);
  await db.query("update public.annonces set publiee_le = now() - interval '2 days' where id = $1", [A.id]);
  await db.query("update public.annonces set publiee_le = now() - interval '1 day' where id = $1", [B.id]);
  const ordre = async () => ((await en(db, null, () => lignes<{ r: { annonces: Carte[] } }>(
    "select public.rechercher_annonces($1) as r", [{ texte: "Lagunaire Offres", tri: "recent" }])))[0].r.annonces).map((c) => c.id);
  expect(await ordre()).toEqual([B.id, A.id]);
  const modifiee = (await lignes<{ m: string }>("select modifie_le as m from public.annonces where id = $1", [A.id]))[0].m;

  // Commencer : connecté, son annonce, en ligne ; la remontée ne se pose jamais directement
  await expect(en(db, null, () => lignes("select public.commencer_paiement('remontee', $1)", [A.id]))).rejects.toThrow(/permission denied/);
  await expect(en(db, koffi, () => lignes("select public.commencer_paiement('remontee', $1)", [A.id]))).rejects.toThrow(/Annonce introuvable/);
  await expect(en(db, bamba, () => lignes("select public.commencer_paiement('remontee', $1)", [brouillon.id]))).rejects.toThrow(/n'est pas en ligne/);
  await expect(en(db, bamba, () => lignes("select public.commencer_paiement('premium_30')"))).rejects.toThrow(/Choisissez l'annonce/);
  await expect(en(db, bamba, () => lignes("select public.commencer_paiement('cadeau', $1)", [A.id]))).rejects.toThrow(/Offre inconnue/);
  await en(db, bamba, () => db.query("update public.annonces set remontee_le = now() + interval '1 day', premium = true where id = $1", [A.id]));
  expect((await lignes<{ r: string | null; p: boolean }>("select remontee_le as r, premium as p from public.annonces where id = $1", [A.id]))[0])
    .toEqual({ r: null, p: false });
  const [{ p: paiement }] = await en(db, bamba, () => lignes<{ p: { id: string; reference: string; montant: number } }>(
    "select public.commencer_paiement('remontee', $1) as p", [A.id]));
  expect(paiement).toMatchObject({ montant: 1000, reference: expect.stringMatching(/^PAY-\d{4}-\d{5}$/) });
  // Seul le serveur du site (clé secrète) confirme ; l'annonceur ne lit pas la table des paiements
  for (const compte of [bamba, admin]) {
    await expect(en(db, compte, () => lignes("select public.confirmer_paiement($1)", [paiement.id]))).rejects.toThrow(/permission denied/);
  }
  await expect(en(db, bamba, () => lignes("select * from public.paiements"))).rejects.toThrow(/permission denied/);
  expect((await en(db, bamba, () => lignes<{ p: { statut: string } }>("select public.mon_paiement($1) as p", [paiement.id])))[0].p)
    .toMatchObject({ statut: "en_attente", montant: 1000, nom: "Remonter mon annonce" });
  expect((await en(db, koffi, () => lignes<{ p: unknown }>("select public.mon_paiement($1) as p", [paiement.id])))[0].p).toBeNull();
  expect((await serveur<{ p: { email: string; montant: number } }>("select public.paiement_a_payer($1, 'simulation') as p", [paiement.id]))[0].p)
    .toMatchObject({ montant: 1000, prenom: "Bamba", email: expect.stringMatching(/@exemple\.ci$/), annonce: { titre: "Appartement Lagunaire Offres A" } });

  const confirmer = async (id: string) =>
    (await serveur<{ r: { statut: string; resultat: string; deja: boolean } }>("select public.confirmer_paiement($1, 'TX-1', 'Wave') as r", [id]))[0].r;
  expect(await confirmer(paiement.id)).toEqual({ statut: "payee", resultat: "Annonce remontée en tête de la liste.", deja: false });
  // En tête de « Plus récentes » ; la vraie date de publication, le filtre « 7 jours » et « Modifiée le » ne changent pas
  expect(await ordre()).toEqual([A.id, B.id]);
  const apres = (await lignes<{ p: string; m: string }>("select publiee_le as p, modifie_le as m from public.annonces where id = $1", [A.id]))[0];
  expect(Date.now() - new Date(apres.p).getTime()).toBeGreaterThan(36 * 3_600_000);
  expect(apres.m).toEqual(modifiee);
  // Confirmation reçue deux fois : appliquée une fois ; un reçu par e-mail
  expect(await confirmer(paiement.id)).toMatchObject({ statut: "payee", deja: true });
  expect((await lignes<{ n: number }>("select count(*)::int as n from public.remontees where annonce_id = $1", [A.id]))[0].n).toBe(1);
  const recus = await lignes<{ donnees: Record<string, unknown> }>("select donnees from public.notifications where modele = 'offre' and profil_id = $1", [bamba]);
  expect(recus).toHaveLength(1);
  expect(recus[0].donnees).toMatchObject({ evenement: "recu", montant: 1000, moyen: "Wave", offre: "Remonter mon annonce", paiement: paiement.reference });
  // Une remontée par annonce toutes les 24 heures
  await expect(en(db, bamba, () => lignes("select public.commencer_paiement('remontee', $1)", [A.id])))
    .rejects.toThrow(/il y a moins de 24 heures : prochaine remontée possible le \d\d\/\d\d à \d\d h \d\d/);

  // Paiement échoué : rien ne change
  const [{ p: echoue }] = await en(db, bamba, () => lignes<{ p: { id: string } }>("select public.commencer_paiement('premium_30', $1) as p", [B.id]));
  await serveur("select public.echec_paiement($1, 'Solde insuffisant')", [echoue.id]);
  expect((await en(db, bamba, () => lignes<{ p: Record<string, unknown> }>("select public.mon_paiement($1) as p", [echoue.id])))[0].p)
    .toMatchObject({ statut: "echouee", erreur: "Solde insuffisant" });
  expect((await lignes<{ p: boolean }>("select premium as p from public.annonces where id = $1", [B.id]))[0].p).toBe(false);

  // Pack de 3 remontées sur B, les suivantes automatiques tous les 3 jours
  const [{ p: pack }] = await en(db, bamba, () => lignes<{ p: { id: string; montant: number } }>(
    "select public.commencer_paiement('remontees_3', $1, true) as p", [B.id]));
  expect(pack.montant).toBe(2000);
  expect((await confirmer(pack.id)).resultat).toBe("Annonce remontée ; les 2 remontées suivantes se feront automatiquement tous les 3 jours.");
  expect(await ordre()).toEqual([B.id, A.id]);
  const offres = async () => (await en(db, bamba, () => lignes<{ o: { remontees: number; jours_premium: number; programmees: { annonce: string }[];
    paiements: { statut: string; offre: string }[] } }>("select public.mes_offres() as o")))[0].o;
  expect(await offres()).toMatchObject({ remontees: 2, jours_premium: 0, programmees: [{ annonce: B.id }] });
  expect((await offres()).paiements.map((x) => `${x.offre}:${x.statut}`)).toEqual(["remontees_3:payee", "premium_30:echouee", "remontee:payee"]);
  // Chaque matin : la remontée due part (une par 24 heures, toujours)
  await db.query("update public.remontees_programmees set prochaine = now() - interval '1 minute' where annonce_id = $1", [B.id]);
  expect((await serveur<{ r: { remontees: number } }>("select public.taches_offres() as r"))[0].r.remontees).toBe(0);   // B remontée il y a moins de 24 h
  await db.query("update public.annonces set remontee_le = now() - interval '25 hours' where id = any($1)", [[A.id, B.id]]);
  await db.query("update public.remontees_programmees set prochaine = now() - interval '1 minute' where annonce_id = $1", [B.id]);
  expect((await serveur<{ r: { remontees: number } }>("select public.taches_offres() as r"))[0].r.remontees).toBe(1);
  expect((await offres()).remontees).toBe(1);
  // À la main, sur A : la dernière remontée d'avance ; ensuite, plus rien, et le programme de B s'arrête
  expect((await en(db, bamba, () => lignes<{ r: { restantes: number } }>("select public.utiliser_remontee($1) as r", [A.id])))[0].r.restantes).toBe(0);
  await expect(en(db, bamba, () => lignes("select public.utiliser_remontee($1)", [B.id]))).rejects.toThrow(/moins de 24 heures/);
  await db.query("update public.annonces set remontee_le = now() - interval '25 hours' where id = $1", [B.id]);
  await expect(en(db, bamba, () => lignes("select public.utiliser_remontee($1)", [B.id]))).rejects.toThrow(/plus de remontée d'avance/);
  await db.query("update public.remontees_programmees set prochaine = now() - interval '1 minute' where annonce_id = $1", [B.id]);
  await serveur("select public.taches_offres()");
  expect((await offres()).programmees).toEqual([]);
  await expect(en(db, bamba, () => lignes("select public.programmer_remontees($1, true)", [B.id]))).rejects.toThrow(/plus de remontée d'avance/);

  // Premium 30 jours sur A : au-dessus des annonces ordinaires, 30 photos au lieu de 20
  const [{ p: premium }] = await en(db, bamba, () => lignes<{ p: { id: string; reference: string; montant: number } }>("select public.commencer_paiement('premium_30', $1) as p", [A.id]));
  expect(premium.montant).toBe(5000);
  expect((await confirmer(premium.id)).resultat).toMatch(/^Annonce Premium jusqu'au \d\d\/\d\d\/\d{4}\.$/);
  await db.query("update public.annonces set remontee_le = now() where id = $1", [B.id]);
  expect(await ordre()).toEqual([A.id, B.id]);
  const fin = (await lignes<{ f: string }>("select premium_jusquau as f from public.annonces where id = $1", [A.id]))[0].f;
  expect(Math.round((new Date(fin).getTime() - Date.now()) / 86_400_000)).toBe(30);
  // (ajoutées par l'équipe : une photo ajoutée par l'annonceur renvoie l'annonce en vérification)
  const photo = (annonce: unknown, i: number) =>
    db.query("insert into public.photos_annonce (annonce_id, chemin, ordre) values ($1, $2, $3)", [annonce, `${annonce}/g/${i}.webp`, i]);
  for (let i = 0; i < 20; i++) { await photo(A.id, i); await photo(B.id, i); }
  await expect(photo(B.id, 20)).rejects.toThrow(/20 photos au plus par annonce \(30 avec le Premium\)/);
  for (let i = 20; i < 30; i++) await photo(A.id, i);
  await expect(photo(A.id, 30)).rejects.toThrow(/30 photos au plus par annonce\./);

  // Rappel 3 jours avant la fin, une fois
  await db.query("update public.annonces set premium_jusquau = now() + interval '2 days' where id = $1", [A.id]);
  expect((await serveur<{ r: { rappels: number } }>("select public.taches_offres() as r"))[0].r.rappels).toBe(1);
  expect((await serveur<{ r: { rappels: number } }>("select public.taches_offres() as r"))[0].r.rappels).toBe(0);
  // Bien loué avant la fin (retiré par son auteur) : les jours restants sont gardés, puis utilisés sur B
  await en(db, bamba, () => db.query("update public.annonces set statut = 'archivee' where id = $1", [A.id]));
  expect((await lignes<{ p: boolean }>("select premium as p from public.annonces where id = $1", [A.id]))[0].p).toBe(false);
  expect((await offres()).jours_premium).toBe(2);
  const finB = (await en(db, bamba, () => lignes<{ f: string }>("select public.utiliser_jours_premium($1) as f", [B.id])))[0].f;
  expect(Math.round((new Date(finB).getTime() - Date.now()) / 86_400_000)).toBe(2);
  expect((await offres()).jours_premium).toBe(0);
  await expect(en(db, bamba, () => lignes("select public.utiliser_jours_premium($1)", [B.id]))).rejects.toThrow(/pas de jours Premium/);
  // Annonce arrivée à sa fin pendant le Premium : jours gardés aussi
  await db.query("update public.annonces set expire_le = now() - interval '1 minute' where id = $1", [B.id]);
  expect((await serveur<{ r: { reports: number } }>("select public.taches_offres() as r"))[0].r.reports).toBe(1);
  expect((await offres()).jours_premium).toBe(2);

  // Administration → Paiements : encaissé, par offre ; remboursement noté avec un motif, au journal
  await expect(en(db, bamba, () => lignes("select public.admin_paiements()"))).rejects.toThrow(/Réservé à l'équipe/);
  const tableau = (await en(db, admin, () => lignes<{ t: { encaisse: number; par_offre: Record<string, { nombre: number }>;
    echoues: number; paiements: { reference: string; compte: { nom: string } }[] } }>("select public.admin_paiements(30) as t")))[0].t;
  expect(tableau.encaisse).toBeGreaterThanOrEqual(8000);
  expect(tableau.par_offre.premium_30.nombre).toBeGreaterThanOrEqual(1);
  expect(tableau.paiements.find((x) => x.reference === premium.reference || x.reference === paiement.reference)!.compte.nom).toBe("Bamba Traoré");
  await expect(en(db, admin, () => lignes("select public.rembourser_paiement($1, 'non')", [pack.id]))).rejects.toThrow(/motif/);
  await en(db, admin, () => lignes("select public.rembourser_paiement($1, 'Remontées automatiques pas souhaitées')", [pack.id]));
  await expect(en(db, admin, () => lignes("select public.rembourser_paiement($1, 'Encore une fois')", [pack.id]))).rejects.toThrow(/Seul un paiement reçu/);
  expect((await offres()).paiements.find((x) => x.offre === "remontees_3")!.statut).toBe("remboursee");
  const journal = (await en(db, admin, () => lignes<{ j: { decision: string; detail: string }[] }>("select public.admin_journal(20) as j")))[0].j;
  expect(JSON.stringify(journal)).toContain("Remontées automatiques pas souhaitées");

  // Contre les clics en rafale ; compte suspendu
  await db.query("update public.annonces set statut = 'publiee', expire_le = now() + interval '30 days' where id = $1", [B.id]);
  await db.query("update public.annonces set remontee_le = null where id = $1", [B.id]);
  await db.query("update public.paiements set cree_le = now() - interval '2 hours' where profil_id = $1", [bamba]);
  for (let i = 0; i < 10; i++) await en(db, bamba, () => lignes("select public.commencer_paiement('premium_30', $1)", [B.id]));
  await expect(en(db, bamba, () => lignes("select public.commencer_paiement('premium_30', $1)", [B.id]))).rejects.toThrow(/beaucoup de paiements/);
  await db.query("update public.profils set suspendu_le = now(), suspension_motif = 'Essai' where id = $1", [bamba]);
  await expect(en(db, bamba, () => lignes("select public.commencer_paiement('remontee', $1)", [B.id]))).rejects.toThrow(/compte est suspendu/);
  await db.query("update public.profils set suspendu_le = null, suspension_motif = null where id = $1", [bamba]);
});

test("Alertes : une annonce Premium qui a tout l'essentiel passe « À la une » de l'e-mail (pas les autres)", async () => {
  const yao = await inscrire(db, { prenom: "Yao", nom: "Kouassi" });
  const lea = await inscrire(db, { prenom: "Léa", nom: "Gnamien" });
  const base = await annonceType(db);
  const publier = async (titre: string, champs: Record<string, unknown> = {}) => {
    const a = await en(db, yao, () => creerAnnonce(db, { ...base, ...champs, titre, statut: "en_attente" }));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    return a;
  };
  const premium = await publier("Appartement Baobab Premium");
  const ordinaire = await publier("Appartement Baobab ordinaire");
  const vente = await publier("Villa Baobab Premium à vendre", { transaction: "vente", type_bien: "villa", loyer_par: null, caution_mois: null, etage: null });
  await db.query("update public.annonces set premium = true, premium_jusquau = now() + interval '10 days', publiee_le = now() - interval '3 days' where id = any($1)",
    [[premium.id, vente.id]]);
  await db.query("update public.annonces set publiee_le = now() - interval '3 days' where id = $1", [ordinaire.id]);
  await en(db, lea, () => db.query(
    "insert into public.alertes (nom, adresse, criteres, frequence, verifiee_le) values ('Baobab', '/annonces?tx=location&q=Baobab', $1, 'quotidienne', '2000-01-01')",
    [JSON.stringify({ tx: "location", texte: "Baobab" })]));
  await db.query("update public.alertes set verifiee_le = now() - interval '21 hours' where profil_id = $1", [lea]);
  const nouvelle = await publier("Appartement Baobab tout neuf");
  await db.exec("set role service_role");
  try {
    await db.query("select public.preparer_alertes()");
  } finally {
    await db.exec("reset role");
  }
  const [email] = await lignes<{ donnees: { annonces: { id: string }[]; a_la_une: { id: string; premium: boolean }[] } }>(
    "select donnees from public.notifications where modele = 'alerte' and profil_id = $1", [lea]);
  expect(email.donnees.annonces.map((x) => x.id)).toEqual([nouvelle.id]);
  // la villa à vendre est Premium mais ne correspond pas (location) ; l'ordinaire n'est pas Premium
  expect(email.donnees.a_la_une.map((x) => x.id)).toEqual([premium.id]);
  expect(email.donnees.a_la_une[0].premium).toBe(true);
});

test("Abonnements agences (étape 8b) : formule selon les annonces, remontées incluses puis à 500 FCFA, programmation, mois suivant, rappel, remboursement", async () => {
  const serveur = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
    await db.exec("set role service_role");
    try {
      return await lignes<T>(sql, params);
    } finally {
      await db.exec("reset role");
    }
  };
  const confirmer = async (id: string) =>
    (await serveur<{ r: { statut: string; resultat: string } }>("select public.confirmer_paiement($1, 'TX-8B', 'Orange Money') as r", [id]))[0].r;
  const payer = async (compte: string, offre: string, annonce: unknown = null) =>
    (await en(db, compte, () => lignes<{ p: { id: string; montant: number; reference: string } }>(
      "select public.commencer_paiement($1, $2) as p", [offre, annonce])))[0].p;
  const sali = await inscrire(db, { prenom: "Sali", nom: "Diabaté", telephone: "+225 05 31 41 59 26" });
  const base8b = await annonceType(db);
  const publier = async (compte: string, titre: string, minutes: number) => {
    const a = await en(db, compte, () => creerAnnonce(db, { ...base8b, titre, statut: "en_attente" }));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    await db.query("update public.annonces set publiee_le = now() - make_interval(mins => $2) where id = $1", [a.id, minutes]);
    return a.id as string;
  };

  // Réservé aux agences
  await expect(en(db, sali, () => lignes("select public.commencer_paiement('agence_20')"))).rejects.toThrow(/réservé aux agences/);
  await en(db, admin, () => lignes("select public.valider_agence($1, 'Lagune Immobilier Equite')", [sali]));
  const S: string[] = [];
  for (let i = 1; i <= 5; i++) S.push(await publier(sali, `Appartement Equite Lagune ${i}`, i));
  const kouame = await inscrire(db, { prenom: "Kouamé", nom: "Brou", telephone: "+225 07 27 18 28 18" });
  const K: string[] = [];
  for (let i = 1; i <= 3; i++) K.push(await publier(kouame, `Appartement Equite Kouame ${i}`, 10 + i));

  // Équité : 3 annonces au plus d'un même annonceur dans les 10 premières de « Plus récentes »
  const chercher = async (criteres: Record<string, unknown>) =>
    (await en(db, null, () => lignes<{ r: { annonces: Record<string, unknown>[] } }>("select public.rechercher_annonces($1) as r", [criteres])))[0].r.annonces;
  const recentes = await chercher({ texte: "Equite", tri: "recent" });
  expect(recentes.map((c) => c.id)).toEqual([S[0], S[1], S[2], K[0], K[1], K[2], S[3], S[4]]);
  expect(Object.keys(recentes[0])).not.toContain("groupe");
  // Vitrine de l'agence : toutes ses annonces dans l'ordre ; tri par prix : inchangé
  const [{ code }] = await lignes<{ code: string }>("select code_vitrine as code from public.profils where id = $1", [sali]);
  expect((await chercher({ annonceur: code, tri: "recent" })).map((c) => c.id)).toEqual(S);
  expect((await chercher({ texte: "Equite", tri: "prix_asc" })).map((c) => c.id)).toHaveLength(8);

  // Formule selon le nombre d'annonces en ligne (essai : formule à 3 annonces au plus)
  await db.query("update public.offres set annonces_max = 3 where cle = 'agence_20'");
  await expect(payer(sali, "agence_20")).rejects.toThrow(/Votre agence a 5 annonces en ligne : choisissez la formule pour 60 annonces ou plus/);
  await db.query("update public.offres set annonces_max = 20 where cle = 'agence_20'");
  const abonnement = await payer(sali, "agence_20");
  expect(abonnement.montant).toBe(15000);
  expect((await confirmer(abonnement.id)).resultat).toMatch(/^Abonnement actif jusqu'au \d\d\/\d\d\/\d{4} : 20 remontées incluses ce mois-ci\.$/);
  const offres = async () => (await en(db, sali, () => lignes<{ o: { abonnement: { agence: string; annonces_en_ligne: number;
    en_cours: { incluses: number; utilisees: number; annonces_max: number } | null; suivant: { debut: string } | null };
    programmees: { annonce: string; tous_les: number }[] } }>("select public.mes_offres() as o")))[0].o;
  expect((await offres()).abonnement).toMatchObject({ agence: "Lagune Immobilier Equite", annonces_en_ligne: 5,
    en_cours: { incluses: 20, utilisees: 0, annonces_max: 20 }, suivant: null });
  // Un particulier n'a pas d'abonnement ; les remontées à l'unité ne sont plus pour l'agence abonnée
  expect((await en(db, kouame, () => lignes<{ o: { abonnement: unknown } }>("select public.mes_offres() as o")))[0].o.abonnement).toBeNull();
  await expect(payer(sali, "remontee", S[4])).rejects.toThrow(/inclut des remontées.*500 FCFA/);
  await expect(payer(kouame, "remontee_sup", K[0])).rejects.toThrow(/réservée aux agences abonnées/);

  // Remontée incluse, à la main ; programmée tous les 5 jours (au choix pour une agence abonnée)
  const r1 = (await en(db, sali, () => lignes<{ r: { incluses: number } }>("select public.utiliser_remontee($1) as r", [S[4]])))[0].r;
  expect(r1.incluses).toBe(19);
  expect((await lignes<{ o: string }>("select origine as o from public.remontees where annonce_id = $1", [S[4]]))[0].o).toBe("abonnement");
  await en(db, sali, () => lignes("select public.programmer_remontees($1, true, 5)", [S[3]]));
  expect((await offres()).programmees).toEqual([expect.objectContaining({ annonce: S[3], tous_les: 5 })]);
  // Remontées du mois toutes utilisées : 500 FCFA la remontée supplémentaire
  await db.query("update public.abonnements set remontees_utilisees = remontees_incluses where agence_id = (select agence_id from public.profils where id = $1)", [sali]);
  await expect(en(db, sali, () => lignes("select public.utiliser_remontee($1)", [S[2]]))).rejects.toThrow(/toutes utilisées ce mois-ci : la remontée supplémentaire coûte 500 FCFA/);
  const sup = await payer(sali, "remontee_sup", S[2]);
  expect(sup.montant).toBe(500);
  expect((await confirmer(sup.id)).resultat).toBe("Annonce remontée en tête de la liste.");
  // La remontée programmée attend le mois suivant (réessayée chaque jour), elle n'est pas arrêtée
  await db.query("update public.remontees_programmees set prochaine = now() - interval '1 minute' where annonce_id = $1", [S[3]]);
  expect((await serveur<{ r: { remontees: number } }>("select public.taches_offres() as r"))[0].r.remontees).toBe(0);
  const [{ h }] = await lignes<{ h: number }>("select extract(epoch from prochaine - now()) / 3600 as h from public.remontees_programmees where annonce_id = $1", [S[3]]);
  expect(Math.round(h)).toBe(24);

  // Rappel 3 jours avant la fin (aux comptes de l'agence), une fois ; pas si le mois suivant est payé
  await db.query("update public.abonnements set fin = now() + interval '2 days' where paiement_id = $1", [abonnement.id]);
  expect((await serveur<{ r: { rappels_abonnement: number } }>("select public.taches_offres() as r"))[0].r.rappels_abonnement).toBe(1);
  expect((await serveur<{ r: { rappels_abonnement: number } }>("select public.taches_offres() as r"))[0].r.rappels_abonnement).toBe(0);
  const [rappel] = await lignes<{ donnees: Record<string, unknown> }>(
    "select donnees from public.notifications where profil_id = $1 and donnees ->> 'evenement' = 'abonnement_fin'", [sali]);
  expect(rappel.donnees).toMatchObject({ agence: "Lagune Immobilier Equite", offre: "Abonnement agence (20 annonces)", prix: 15000, restantes: 0 });
  // Mois suivant payé d'avance (une autre formule), à la suite du mois en cours ; un seul d'avance
  const suivant = await payer(sali, "agence_60");
  expect((await confirmer(suivant.id)).resultat).toMatch(/^Mois suivant payé : du \d\d\/\d\d\/\d{4} au \d\d\/\d\d\/\d{4}, 60 remontées incluses\.$/);
  expect((await offres()).abonnement.suivant).not.toBeNull();
  await expect(payer(sali, "agence_200")).rejects.toThrow(/Le mois suivant est déjà payé \(du \d\d\/\d\d\/\d{4} au/);

  // Remboursements : le mois pas commencé est annulé ; le mois en cours s'arrête maintenant
  await en(db, admin, () => lignes("select public.rembourser_paiement($1, 'Agence fermée pour travaux')", [suivant.id]));
  expect((await offres()).abonnement.suivant).toBeNull();
  await en(db, admin, () => lignes("select public.rembourser_paiement($1, 'Agence fermée pour travaux')", [abonnement.id]));
  expect((await offres()).abonnement.en_cours).toBeNull();
  // Plus abonnée : les remontées à l'unité reviennent ; la programmation s'arrête faute de remontée
  expect((await payer(sali, "remontee", S[0])).montant).toBe(1000);
  await db.query("update public.remontees_programmees set prochaine = now() - interval '1 minute' where annonce_id = $1", [S[3]]);
  await serveur("select public.taches_offres()");
  expect((await offres()).programmees).toEqual([]);
  // Les statistiques détaillées et le suivi des contacts viennent avec l'abonnement
  await expect(en(db, sali, () => lignes("select public.statistiques_detaillees(30)"))).rejects.toThrow(/viennent avec l'abonnement agence/);
  await expect(en(db, sali, () => lignes("select public.suivi_contacts(30)"))).rejects.toThrow(/vient avec l'abonnement agence/);
});

test("Statistiques détaillées et suivi des contacts (agences abonnées) : sources des vues de chaque annonce, messages, rappels, gestes", async () => {
  const fatou = await inscrire(db, { prenom: "Fatou", nom: "Bamba", telephone: "+225 01 16 18 03 39" });
  await en(db, admin, () => lignes("select public.valider_agence($1, 'Fatou Immo Sources')", [fatou]));
  const base = await annonceType(db);
  const publier = async (titre: string) => {
    const a = await en(db, fatou, () => creerAnnonce(db, { ...base, titre, statut: "en_attente" }));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    return a as { id: string; reference: string };
  };
  const a = await publier("Appartement Sources Fatou A");
  const b = await publier("Appartement Sources Fatou B");
  const [{ p }] = await en(db, fatou, () => lignes<{ p: { id: string } }>("select public.commencer_paiement('agence_20') as p"));
  await db.exec("set role service_role");
  try {
    await db.query("select public.confirmer_paiement($1)", [p.id]);
  } finally {
    await db.exec("reset role");
  }

  // Vues avec leur source (la page d'où l'on arrive, ou le site d'où vient la visite) ; source inconnue ou absente :
  // la vue compte, sans source ; les vues de l'annonceur ne comptent pas
  for (const source of ["google", "liste", "google", "whatsapp"]) await en(db, null, () => db.query("select public.compter_vue($1, $2)", [a.id, source]));
  await en(db, null, () => db.query("select public.compter_vue($1, 'pirate')", [b.id]));
  await en(db, null, () => db.query("select public.compter_vue($1)", [b.id]));
  await en(db, fatou, () => db.query("select public.compter_vue($1, 'google')", [a.id]));
  expect(await lignes("select vues from public.annonces where id = any($1) order by titre", [[a.id, b.id]])).toEqual([{ vues: 4 }, { vues: 2 }]);
  await expect(en(db, null, () => lignes("select * from public.statistiques_sources"))).rejects.toThrow(/permission denied/);
  const stats = (await en(db, fatou, () => lignes<{ s: { sources: unknown[]; annonces: Record<string, unknown> } }>(
    "select public.statistiques_detaillees(30) as s")))[0].s;
  expect(stats.sources).toEqual([{ source: "google", vues: 2 }, { source: "liste", vues: 1 }, { source: "whatsapp", vues: 1 }]);
  expect(stats.annonces[a.id]).toEqual({ google: 2, liste: 1, whatsapp: 1 });
  expect(stats.annonces[b.id]).toBeUndefined();

  // Contacts : un message de Koffi (compte), une demande de rappel sans compte ; un appel compté sans savoir qui
  const conversation = await en(db, koffi, async () => {
    const [c] = (await db.query<{ id: string }>("insert into public.conversations (annonce_id) values ($1) returning id", [a.id])).rows;
    await db.query("insert into public.messages (conversation_id, contenu) values ($1, 'Bonjour, est-il libre en décembre ?')", [c.id]);
    return c.id;
  });
  await en(db, null, () => db.query(
    "insert into public.rappels (annonce_id, nom, telephone, moment) values ($1, 'Paul Kra', '+225 07 00 11 22 33', 'matin')", [b.id]));
  await en(db, null, () => db.query("select public.noter_action($1, 'appel')", [a.id]));
  type Suivi = { contacts: { genre: string; annonce: { reference: string }; nom: string; telephone: string | null; statut: string }[];
    gestes: { annonce: { id: string }; appels: number }[] };
  const suivi = async () => (await en(db, fatou, () => lignes<{ s: Suivi }>("select public.suivi_contacts(30) as s")))[0].s;
  const s1 = await suivi();
  expect(s1.contacts.map((c) => `${c.genre}:${c.annonce.reference}`)).toEqual([`rappel:${b.reference}`, `message:${a.reference}`]);
  expect(s1.contacts[0]).toMatchObject({ nom: "Paul Kra", telephone: "+225 07 00 11 22 33", statut: "a_rappeler" });
  // (nom affiché comme dans Messages : « Koffi Y. », ou le nom de son agence)
  const [{ n: nomKoffi }] = await lignes<{ n: string }>(
    "select public.nom_vitrine(p.prenom, p.nom, ag.nom) as n from public.profils p left join public.agences ag on ag.id = p.agence_id where p.id = $1", [koffi]);
  expect(s1.contacts[1]).toMatchObject({ nom: nomKoffi, telephone: null, statut: "sans_reponse" });
  expect(s1.gestes).toEqual([expect.objectContaining({ annonce: expect.objectContaining({ id: a.id }), appels: 1 })]);
  // Fatou répond au message : « répondu »
  await en(db, fatou, () => db.query("insert into public.messages (conversation_id, contenu) values ($1, 'Oui, à partir du 1er.')", [conversation]));
  expect((await suivi()).contacts[1].statut).toBe("repondu");
  // Seulement ses propres annonces : Koffi n'est pas abonné
  await expect(en(db, koffi, () => lignes("select public.suivi_contacts(30)"))).rejects.toThrow(/abonnement agence/);
});

test("Bien visité (étape 8b) : prix selon le bien, demande payée, rendez-vous, visite notée (photos de l'agent, papiers), badge retiré si le bien change", async () => {
  const serveur = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
    await db.exec("set role service_role");
    try {
      return await lignes<T>(sql, params);
    } finally {
      await db.exec("reset role");
    }
  };
  const confirmer = async (id: string) =>
    (await serveur<{ r: { resultat: string } }>("select public.confirmer_paiement($1, 'TX-VIS', 'Wave') as r", [id]))[0].r.resultat;
  const payer = async (offre: string, annonce: unknown) =>
    (await en(db, mariam, () => lignes<{ p: { id: string; montant: number; reference: string } }>(
      "select public.commencer_paiement($1, $2) as p", [offre, annonce])))[0].p;
  const mariam = await inscrire(db, { prenom: "Mariam", nom: "Coulibaly", telephone: "+225 05 14 14 21 35" });
  const base = await annonceType(db);
  const publier = async (titre: string, champs: Record<string, unknown> = {}) => {
    const a = await en(db, mariam, () => creerAnnonce(db, { ...base, ...champs, titre, statut: "en_attente" }));
    await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
    return a as { id: string; reference: string };
  };
  const appart = await publier("Appartement Visite Mariam");
  const terrain = await publier("Terrain Visite Mariam",
    { type_bien: "terrain", pieces: null, chambres: null, sanitaires: null, etage: null, commodites: [], meuble: false, surface: 500 });
  const maison = await publier("Maison Visite Mariam Bouake", { type_bien: "maison", etage: null, ...(await lieu(db, "Bouaké", "Bouaké")), quartier_texte: "Air France 2" });
  const badge = async (id: string) => (await lignes<{ b: string | null }>("select bien_visite_le as b from public.annonces where id = $1", [id]))[0].b;
  type Visite = { id: string; statut: string; annonce: { reference: string; photos_agent: number }; compte: { nom: string; telephone: string } };
  const equipe = async () => (await en(db, admin, () => lignes<{ t: { a_planifier: number; planifiees: number; visites: Visite[] } }>(
    "select public.admin_biens_visites() as t")))[0].t;
  const mesVisites = async () => (await en(db, mariam, () => lignes<{ o: { visites: { statut: string; annonce_id: string; compte_rendu: string | null }[] } }>(
    "select public.mes_offres() as o")))[0].o.visites;
  await db.query("delete from public.notifications where donnees ->> 'evenement' like 'visite%'");

  // Prix choisi par la base : 10 000 FCFA (appartement à Abidjan), 25 000 FCFA (terrain, ou hors d'Abidjan)
  await expect(payer("bien_visite_plus", appart.id)).rejects.toThrow(/Pour ce bien, la visite coûte 10 000 FCFA/);
  await expect(payer("bien_visite", terrain.id)).rejects.toThrow(/Pour ce bien, la visite coûte 25 000 FCFA/);
  expect((await payer("bien_visite_plus", maison.id)).montant).toBe(25000);
  const demande = await payer("bien_visite", appart.id);
  expect(demande.montant).toBe(10000);
  expect(await confirmer(demande.id)).toBe("Demande de visite reçue : l'équipe 360Immo.ci vous appelle pour fixer le rendez-vous avec l'agent.");
  // Une visite en cours par bien ; l'équipe est prévenue par e-mail
  await expect(payer("bien_visite", appart.id)).rejects.toThrow(/Une visite est déjà demandée pour ce bien/);
  const [prevenue] = await lignes<{ donnees: Record<string, unknown> }>(
    "select donnees from public.notifications where profil_id = $1 and donnees ->> 'evenement' = 'visite_demandee'", [admin]);
  expect(prevenue.donnees).toMatchObject({ annonceur: "Mariam Coulibaly", telephone: "+225 05 14 14 21 35", montant: 10000, commune: "Cocody" });
  expect((await mesVisites())[0]).toMatchObject({ statut: "a_planifier", annonce_id: appart.id });

  // Administration → Biens visités : réservé à l'équipe
  await expect(en(db, mariam, () => lignes("select public.admin_biens_visites()"))).rejects.toThrow(/Réservé à l'équipe/);
  const t1 = await equipe();
  const v = t1.visites.find((x) => x.annonce.reference === appart.reference)!;
  expect(v).toMatchObject({ statut: "a_planifier", compte: { nom: "Mariam Coulibaly", telephone: "+225 05 14 14 21 35" } });
  await expect(en(db, admin, () => lignes("select public.planifier_visite_agent($1, now() + interval '2 days', ' ')", [v.id]))).rejects.toThrow(/nom de l'agent/);
  await en(db, admin, () => lignes("select public.planifier_visite_agent($1, now() + interval '2 days', 'Yves Agent')", [v.id]));
  expect((await mesVisites())[0].statut).toBe("planifiee");
  expect(await lignes("select donnees ->> 'agent' as agent from public.notifications where profil_id = $1 and donnees ->> 'evenement' = 'visite_planifiee'", [mariam]))
    .toEqual([{ agent: "Yves Agent" }]);

  // Noter la visite : papiers vus en original et photos de l'agent obligatoires
  await expect(en(db, admin, () => lignes("select public.noter_visite_agent($1, 'visitee', '{}')", [v.id]))).rejects.toThrow(/papiers/);
  await expect(en(db, admin, () => lignes("select public.noter_visite_agent($1, 'visitee', $2)", [v.id, ["ACD"]]))).rejects.toThrow(/photos prises par l'agent/);
  // une photo « de l'agent » ajoutée par l'annonceuse ne l'est pas ; celles de l'équipe s'ajoutent en plus des 20
  const photo = (compte: string, i: number, parAgent: boolean) => en(db, compte, () => db.query(
    "insert into public.photos_annonce (annonce_id, chemin, ordre, par_agent) values ($1, $2, $3, $4) returning id", [appart.id, `${appart.id}/g/v${i}.webp`, i, parAgent]));
  await photo(mariam, 0, true);
  expect((await lignes<{ n: number }>("select count(*)::int as n from public.photos_annonce where annonce_id = $1 and par_agent", [appart.id]))[0].n).toBe(0);
  // (sa photo a renvoyé l'annonce en vérification : l'équipe la republie)
  await db.query("update public.annonces set statut = 'publiee' where id = $1", [appart.id]);
  for (let i = 1; i < 20; i++) await db.query("insert into public.photos_annonce (annonce_id, chemin, ordre) values ($1, $2, $3)", [appart.id, `${appart.id}/g/v${i}.webp`, i]);
  const [agent1] = (await photo(admin, 20, true)).rows as { id: string }[];
  await photo(admin, 21, true);
  await en(db, admin, () => lignes("select public.noter_visite_agent($1, 'visitee', $2, 'Appartement conforme, propriétaire présent.')",
    [v.id, ["ACD", "Pièce d'identité du propriétaire"]]));
  expect(await badge(appart.id)).not.toBeNull();
  // badge lisible de tous (cartes et fiche)
  const [{ c: carte }] = await en(db, null, () => lignes<{ c: Record<string, unknown> }>(
    "select public.carte_annonce(v) as c from public.annonces_en_ligne v where v.id = $1", [appart.id]));
  expect(carte.bien_visite_le).toBeTruthy();
  expect((await mesVisites())[0]).toMatchObject({ statut: "visitee", compte_rendu: "Appartement conforme, propriétaire présent." });
  await expect(en(db, admin, () => lignes("select public.noter_visite_agent($1, 'impossible', '{}', 'Encore')", [v.id]))).rejects.toThrow(/déjà notée/);
  // L'annonceuse ne pose jamais le badge elle-même ; changer le titre le garde
  await en(db, mariam, () => db.query("update public.annonces set bien_visite_le = now() + interval '1 day', titre = 'Appartement Visite Mariam rénové' where id = $1", [appart.id]));
  expect(new Date((await badge(appart.id))!).getTime()).toBeLessThanOrEqual(Date.now());
  // Elle supprime une photo de l'agent : le badge tombe
  await en(db, mariam, () => db.query("delete from public.photos_annonce where id = $1", [agent1.id]));
  expect(await badge(appart.id)).toBeNull();
  expect(await lignes("select badge_retire_raison as r from public.visites_agent where id = $1", [v.id]))
    .toEqual([{ r: "Une photo prise par l'agent a été supprimée." }]);

  // Terrain : visite notée, puis la surface change : le badge tombe aussi
  const t = await payer("bien_visite_plus", terrain.id);
  await confirmer(t.id);
  const vt = (await equipe()).visites.find((x) => x.annonce.reference === terrain.reference)!;
  await en(db, admin, () => db.query("insert into public.photos_annonce (annonce_id, chemin, ordre, par_agent) values ($1, $2, 0, true)", [terrain.id, `${terrain.id}/g/a.webp`]));
  await en(db, admin, () => lignes("select public.noter_visite_agent($1, 'visitee', $2)", [vt.id, ["ACD"]]));
  await expect(payer("bien_visite_plus", terrain.id)).rejects.toThrow(/déjà le badge « Bien visité »/);
  await en(db, mariam, () => db.query("update public.annonces set surface = 450 where id = $1", [terrain.id]));
  expect(await badge(terrain.id)).toBeNull();

  // Visite impossible (motif obligatoire), e-mail à l'annonceuse ; la maison : demande remboursée, visite annulée
  const nouvelle = await payer("bien_visite_plus", terrain.id);
  await confirmer(nouvelle.id);
  const vi = (await equipe()).visites.find((x) => x.annonce.reference === terrain.reference && x.statut === "a_planifier")!;
  await expect(en(db, admin, () => lignes("select public.noter_visite_agent($1, 'impossible')", [vi.id]))).rejects.toThrow(/pourquoi/);
  await en(db, admin, () => lignes("select public.noter_visite_agent($1, 'impossible', '{}', 'Propriétaire injoignable trois fois.')", [vi.id]));
  expect(await lignes("select donnees ->> 'compte_rendu' as c from public.notifications where profil_id = $1 and donnees ->> 'evenement' = 'visite_impossible'", [mariam]))
    .toEqual([{ c: "Propriétaire injoignable trois fois." }]);
  const pm = (await lignes<{ id: string }>("select id from public.paiements where annonce_id = $1 and offre = 'bien_visite_plus'", [maison.id]))[0];
  await confirmer(pm.id);
  await en(db, admin, () => lignes("select public.rembourser_paiement($1, 'Annonceuse partie à l''étranger')", [pm.id]));
  expect(await lignes("select statut from public.visites_agent where paiement_id = $1", [pm.id])).toEqual([{ statut: "annulee" }]);
  // Une annonce supprimée avec les photos de l'agent part sans erreur
  await en(db, mariam, () => db.query("delete from public.annonces where id = $1", [appart.id]));
  expect(await lignes("select annonce_id from public.visites_agent where id = $1", [v.id])).toEqual([{ annonce_id: null }]);
});

test("Accueil : les vrais chiffres des annonces en ligne (annonceurs, agences vérifiées, villes), lisibles par les visiteurs", async () => {
  const [{ c }] = await en(db, null, () => lignes<{ c: { total: number; annonceurs: number; agences: number; villes: number } }>(
    "select public.chiffres_annonces() as c"));
  const [attendu] = await lignes<{ total: number; annonceurs: number; agences: number; villes: number }>(`select
    count(*)::int as total, count(distinct groupe)::int as annonceurs,
    (count(distinct groupe) filter (where type_vendeur = 'agence' and annonceur_verifie))::int as agences,
    count(distinct ville_id)::int as villes from public.annonces_en_ligne`);
  expect(c).toMatchObject(attendu);
  expect(attendu.total).toBeGreaterThan(0);
});

test("Nouveau nom « 360Immo.ci » : plus d'ancien nom dans les pages, les articles, les messages de la base ; droits gardés", async () => {
  // aucune fonction, page ni article ne garde « 360-Immo » (les noms techniques en minuscules restent : projet 360-immo)
  expect(await lignes(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosrc like '%360-Immo%'`)).toEqual([]);
  expect(await lignes("select slug from public.pages_site where concat_ws(' ', titre, resume, contenu, notes) ~* '360-immo'")).toEqual([]);
  expect(await lignes("select slug from public.articles where concat_ws(' ', titre, resume, contenu, auteur_nom, notes) ~* '360-immo'")).toEqual([]);
  expect(await lignes("select titre from public.pages_site where slug = 'a-propos'")).toEqual([{ titre: "À propos de 360Immo.ci" }]);
  expect(await lignes("select column_default as d from information_schema.columns where table_name = 'articles' and column_name = 'auteur_nom'"))
    .toEqual([{ d: "'L''équipe 360Immo.ci'::text" }]);
  // les fonctions recréées gardent leur chemin de recherche vide (les droits d'accès : test « Droits » plus haut)
  const recreees = await lignes<{ nom: string; reglages: string[] | null }>(`select p.proname as nom, p.proconfig as reglages from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosrc like '%360Immo%'`);
  expect(recreees.length).toBeGreaterThan(5);
  expect(recreees.filter((x) => !x.reglages?.includes('search_path=""'))).toEqual([]);
});

test("Alertes de l'équipe : e-mail à chaque demande (annonce, documents, agence, signalement), sans rafale ni e-mail inutile ; cloche réservée à l'équipe", async () => {
  type Alerte = { profil_id: string; cle: string; statut: string; donnees: Record<string, unknown> };
  const alertes = (evenement?: string) => lignes<Alerte>(
    "select profil_id, cle, statut, donnees from public.notifications where modele = 'equipe' and ($1::text is null or donnees ->> 'evenement' = $1) order by cree_le, id",
    [evenement ?? null]);
  const vider = () => db.query("delete from public.notifications");
  type Equipe = Record<string, number> & { dernieres: { genre: string; titre: string; detail: string | null; le: string }[] };
  const cloche = async (compte: string) =>
    (await en(db, compte, () => lignes<{ e: Equipe | null }>("select public.compteurs() -> 'equipe' as e")))[0].e;
  const prendre = async () => {
    await db.exec("set role service_role");
    try {
      return (await lignes<{ l: { modele: string; email: string; donnees: Record<string, unknown> }[] }>("select public.notifications_a_envoyer(200) as l"))[0].l;
    } finally {
      await db.exec("reset role");
    }
  };
  // Les administrateurs des essais précédents ne comptent pas ici : un seul autre, plus un suspendu
  const autres = (await lignes<{ id: string }>("select id from public.profils where role = 'admin' and id <> $1", [admin])).map((x) => x.id);
  await db.query("update public.profils set role = 'particulier' where id = any($1)", [autres]);
  const second = await inscrire(db, { prenom: "Second", nom: "Équipe" }, "admin");
  const suspendu = await inscrire(db, { prenom: "Suspendu", nom: "Équipe" }, "admin");
  await db.query("update public.profils set suspendu_le = now() where id = $1", [suspendu]);
  await vider();

  // Annonce : pas de brouillon ; envoyée → un e-mail par administrateur, avec de quoi décider s'il faut se presser
  const aya = await inscrire(db, { prenom: "Aya", nom: "Touré", telephone: "+225 07 91 82 73 64" });
  const a = await en(db, aya, async () => creerAnnonce(db, await annonceType(db, { titre: "Alerte villa", statut: "brouillon", prix: 300000 })));
  expect(await alertes()).toEqual([]);
  const statut = (s: string) => en(db, aya, () => db.query("update public.annonces set statut = $2 where id = $1", [a.id, s]));
  await statut("en_attente");
  let recues = await alertes();
  expect(recues.map((x) => x.profil_id).sort()).toEqual([admin, second].sort());
  expect(recues[0].donnees).toMatchObject({
    evenement: "annonce", id: a.id, annonce: { titre: "Alerte villa", reference: a.reference }, prix: 300000, annonceur: "Aya Touré",
    agence: null, reverification: false,
  });
  // Retirée puis renvoyée avant l'envoi : le même e-mail suffit
  await statut("brouillon");
  await statut("en_attente");
  expect(await alertes()).toHaveLength(2);
  // Déjà traitée quand l'envoi passe : plus d'e-mail
  await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
  expect((await prendre()).filter((x) => x.modele === "equipe")).toEqual([]);
  expect((await alertes()).map((x) => x.statut)).toEqual(["inutile", "inutile"]);
  // En ligne, prix très différent : revérification
  await vider();
  await en(db, aya, () => db.query("update public.annonces set prix = 900000 where id = $1", [a.id]));
  recues = await alertes("annonce");
  expect(recues).toHaveLength(2);
  expect(recues[0].donnees).toMatchObject({ reverification: true, prix: 900000 });
  expect((await prendre()).map((x) => x.modele)).toEqual(["equipe", "equipe"]);
  // Renvoyée sans cesse : 3 e-mails par heure au plus pour la même annonce
  await db.query("update public.notifications set statut = 'envoyee'");
  for (let i = 0; i < 4; i++) {
    await statut("brouillon");
    await statut("en_attente");
    await db.query("update public.notifications set statut = 'envoyee'");
  }
  expect((await alertes("annonce")).filter((x) => x.profil_id === admin)).toHaveLength(3);
  // Beaucoup d'annonces d'un coup : 10 e-mails par heure au plus et par administrateur ; un administrateur n'est pas prévenu des siennes
  await vider();
  for (let i = 0; i < 12; i++) {
    await en(db, aya, async () => creerAnnonce(db, await annonceType(db, { titre: `Alerte rafale ${i}`, statut: "en_attente" })));
  }
  expect((await alertes()).filter((x) => x.profil_id === admin)).toHaveLength(10);
  await vider();
  await en(db, second, async () => creerAnnonce(db, await annonceType(db, { titre: "Alerte de l'équipe", statut: "en_attente" })));
  expect((await alertes()).map((x) => x.profil_id)).toEqual([admin]);

  // Compte agence : à l'inscription, ou plus tard depuis Mon Espace ; rien si la demande est annulée
  await vider();
  const agence = await inscrire(db, { prenom: "Bintou", nom: "Sanogo", telephone: "+225 05 91 82 73 64", agence: "Alerte Immobilier" });
  expect((await alertes("agence")).map((x) => x.donnees.agence)).toEqual(["Alerte Immobilier", "Alerte Immobilier"]);
  expect((await alertes("agence"))[0].donnees).toMatchObject({ nom: "Bintou Sanogo", telephone: "+225 05 91 82 73 64", id: agence });
  await en(db, agence, () => db.query("update public.profils set demande_agence = null where id = $1", [agence]));
  expect((await prendre()).filter((x) => x.modele === "equipe")).toEqual([]);
  await en(db, aya, () => db.query("update public.profils set demande_agence = 'Aya Immo' where id = $1", [aya]));
  expect((await alertes("agence")).filter((x) => x.donnees.agence === "Aya Immo")).toHaveLength(2);
  await en(db, aya, () => db.query("update public.profils set prenom = 'Ayah' where id = $1", [aya]));   // autre changement : rien
  expect((await alertes("agence")).filter((x) => x.donnees.id === aya)).toHaveLength(2);

  // Signalement (visiteur sans compte) et documents
  await vider();
  await db.query("update public.annonces set statut = 'publiee' where id = $1", [a.id]);
  await en(db, null, () => db.query("select public.signaler_annonce($1, 'arnaque', 'Il demande de payer avant la visite.')", [a.id]));
  expect((await alertes("signalement"))[0].donnees).toMatchObject({
    motif: "arnaque", message: "Il demande de payer avant la visite.", annonce: { titre: "Alerte villa", reference: a.reference } });
  await db.query("insert into public.verifications (profil_id, type, fichiers) values ($1, 'identite', '[]')", [koffi]);
  expect((await alertes("document")).map((x) => [x.donnees.type, x.donnees.nom])).toEqual([["identite", "Koffi Yao"], ["identite", "Koffi Yao"]]);

  // La cloche : l'équipe seulement (avec son code) ; nombres et dernières demandes, la plus récente d'abord
  expect(await cloche(aya)).toBeNull();
  const vue = (await cloche(admin))!;
  const compte = async (sql: string) => (await lignes<{ n: number }>(`select count(*)::int as n from ${sql}`))[0].n;
  expect(vue).toMatchObject({
    a_verifier: await compte("public.annonces where statut = 'en_attente'"),
    signalees: await compte("(select distinct annonce_id from public.signalements where statut = 'a_traiter') x"),
    documents: await compte("public.verifications where statut = 'soumise'"),
    contacts: await compte("public.demandes_contact where statut = 'nouvelle'"),
    demandes_agence: await compte("public.profils where demande_agence is not null and role = 'particulier'"),
    biens_a_visiter: await compte("public.visites_agent where statut = 'a_planifier'"),
  });
  expect(vue.dernieres).toHaveLength(10);
  expect(vue.dernieres.slice(0, 3).map((d) => [d.genre, d.titre, d.detail])).toEqual([
    ["document", "Koffi Yao", "identite"], ["signalement", "Alerte villa", a.reference], ["agence", "Aya Immo", "Ayah Touré"]]);
  const dates = vue.dernieres.map((d) => Date.parse(d.le));
  expect(dates).toEqual([...dates].sort((x, y) => y - x));

  await db.query("delete from public.profils where id = any($1)", [[second, suspendu]]);
  await db.query("update public.profils set role = 'admin' where id = any($1)", [autres]);
});

test("Cloche de l'annonceur : les réponses de l'équipe à son compte seulement, « vues » jusqu'où il a lu ; ni nom de l'équipe ni numéro de pièce", async () => {
  type Avis = { genre: string; titre: string | null; detail: string | null; le: string; nouveau: boolean;
    annonce: { id: string; en_ligne: boolean; a_corriger: boolean } | null };
  const avis = async (compte: string) =>
    (await en(db, compte, () => lignes<{ a: Avis[] }>("select public.compteurs() -> 'avis' as a")))[0].a;
  const nouveaux = async (compte: string) => (await avis(compte)).filter((x) => x.nouveau).map((x) => x.genre);
  const vus = (compte: string, jusqu: string) => en(db, compte, () => db.query("select public.marquer_avis_vus($1)", [jusqu]));
  const equipe = (sql: string, valeurs: unknown[]) => en(db, admin, () => db.query(sql, valeurs));

  const ines = await inscrire(db, { prenom: "Inès", nom: "Kouamé", telephone: "+225 07 64 28 19 53", agence: "Inès Immobilier" });
  const voisin = await inscrire(db, { prenom: "Voisin", nom: "Curieux" });
  expect(await avis(ines)).toEqual([]);
  // un compte qui a coupé les e-mails sur ses annonces : pas d'e-mail, mais la cloche
  await en(db, ines, () => db.query("update public.profils set emails_annonces = false where id = $1", [ines]));
  await db.query("delete from public.notifications");
  const villa = await en(db, ines, async () => creerAnnonce(db, await annonceType(db, { titre: "Avis villa", statut: "en_attente" })));
  expect(await avis(ines)).toEqual([]); // envoyée : rien tant que l'équipe n'a pas répondu
  await equipe("select public.moderer_annonce($1, 'refuser', 'Ajoutez une photo de la façade.')", [villa.id]);
  expect(await lignes("select 1 from public.notifications where modele = 'moderation'")).toEqual([]);
  expect(await avis(ines)).toMatchObject([{ genre: "annonce_refusee", titre: "Avis villa", detail: "Ajoutez une photo de la façade.",
    nouveau: true, annonce: { id: villa.id, en_ligne: false, a_corriger: true } }]);
  expect(await avis(voisin)).toEqual([]);

  // Corrigée, puis publiée : la nouvelle réponse d'abord ; l'ancienne ne propose plus de corriger
  await en(db, ines, () => db.query("update public.annonces set statut = 'en_attente' where id = $1", [villa.id]));
  await equipe("select public.moderer_annonce($1, 'publier')", [villa.id]);
  let liste = await avis(ines);
  expect(liste.map((x) => [x.genre, x.nouveau, x.annonce?.en_ligne, x.annonce?.a_corriger])).toEqual([
    ["annonce_publiee", true, true, false], ["annonce_refusee", true, true, false]]);
  // Vu jusqu'à la première seulement, puis jusqu'à la dernière ; une date à venir ne cache pas les prochaines
  await vus(voisin, liste[0].le);
  await vus(ines, liste[1].le);
  expect(await nouveaux(ines)).toEqual(["annonce_publiee"]);
  await vus(ines, "2099-01-01T00:00:00Z");
  expect(await nouveaux(ines)).toEqual([]);
  // jamais en arrière
  await vus(ines, liste[1].le);
  expect(await nouveaux(ines)).toEqual([]);

  // Compte agence, pièce d'identité (son numéro reste au journal de l'équipe), numéro retiré, retrait
  await equipe("select public.valider_agence($1)", [ines]);
  await db.query("insert into public.verifications (profil_id, type, type_piece, fichiers) values ($1, 'identite', 'cni', '[]')", [ines]);
  const [piece] = await lignes<{ id: string }>("select id from public.verifications where profil_id = $1", [ines]);
  await equipe("select public.traiter_verification($1, 'valider', null, 'CI998877665', (current_date + 900))", [piece.id]);
  await equipe("select public.liberer_numero($1, 'Réclamé par son propriétaire.')", [ines]);
  await equipe("select public.moderer_annonce($1, 'retirer', 'Bien déjà loué.')", [villa.id]);
  liste = await avis(ines);
  expect(liste.filter((x) => x.nouveau).map((x) => [x.genre, x.titre, x.detail])).toEqual([
    ["annonce_retiree", "Avis villa", "Bien déjà loué."],
    ["numero_libere", null, "+225 07 64 28 19 53 : Réclamé par son propriétaire."],
    ["verification_validee", "Votre identité", null],
    ["agence_validee", null, "Inès Immobilier"],
  ]);
  const brut = JSON.stringify(liste);
  expect(brut).not.toContain("CI998877665");
  expect(brut).not.toContain(admin);

  // Suspension : une seule réponse, pas une par annonce ; au plus 10 en tout ; plus de 90 jours : oubliées
  await en(db, voisin, async () => creerAnnonce(db, await annonceType(db, { titre: "Avis du voisin", statut: "en_attente" })));
  await equipe("select public.suspendre_compte($1, 'Annonces trompeuses.')", [voisin]);
  expect((await avis(voisin)).map((x) => [x.genre, x.detail])).toEqual([["compte_suspendu", "Annonces trompeuses."]]);
  await db.query(`insert into public.moderations (reference, titre, decision, auteur_id, cree_le)
    select 'IMM-X', 'Ancienne ' || n, 'publiee', $1, now() - interval '1 day' * n from generate_series(80, 100) n`, [voisin]);
  expect(await avis(voisin)).toHaveLength(10);
  await db.query("delete from public.moderations where auteur_id = $1 and cree_le > now() - interval '90 days'", [voisin]);
  expect(await avis(voisin)).toHaveLength(1);

  await db.query("delete from public.moderations where reference = 'IMM-X'");
  await db.query("delete from public.profils where id = any($1)", [[ines, voisin]]);
});
