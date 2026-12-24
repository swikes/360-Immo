// E-mails (lib/emails.ts) et leur envoi par Brevo (lib/envoi-notifications.ts, app/api/notifications), sans internet :
// Brevo et la file de la base sont imités ici. Les règles de la file elle-même : tests/base.spec.ts.
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { menageDocuments } from "../lib/menage-documents";
import { composerEmail, type NotificationAEnvoyer } from "../lib/emails";
import { ErreurGlobale, configEnvoi, envoyerParBrevo, viderFile, type Config } from "../lib/envoi-notifications";

test.beforeEach(() => test.skip(test.info().project.name !== "ordinateur", "une seule fois"));

const SITE = "https://360-immo.vercel.app";
const annonce = { titre: "Appartement 2 pièces à louer — Niangon", reference: "IMM-2026-01006" };
const notif = (modele: NotificationAEnvoyer["modele"], donnees: Record<string, unknown>, autres: Partial<NotificationAEnvoyer> = {}): NotificationAEnvoyer =>
  ({ id: "n1", modele, email: "awa@exemple.ci", prenom: "Awa", donnees, ...autres });
const visite = (evenement: string, pour: string, autres: Record<string, unknown> = {}) => notif("visite", {
  visite: "v1", evenement, pour, annonce, creneau: "2026-10-10T09:00:00+00:00", creneau_propose: null, reponse: null,
  avec_compte: true, ...autres,
});

test("En-tête : le logo en image PNG venant du site, lien vers le site ; son nom en vert si les images sont bloquées", () => {
  const e = composerEmail(notif("message", { conversation: "c1", de: "Jean K.", pour: "annonceur", annonce, extrait: "Bonjour" }), SITE);
  const logo = e.html.match(/<a href="([^"]+)"[^>]*><img src="([^"]+)" width="(\d+)" height="(\d+)" alt="([^"]+)" style="([^"]+)"><\/a>/);
  expect(logo?.slice(1, 6)).toEqual([SITE, `${SITE}/logo/360-immo-logo-email.png`, "220", "42", "360Immo.ci"]);
  expect(logo?.[6]).toContain("font-family:Georgia");
  // l'image existe (public/logo, faite par marque/generer.mjs), deux fois plus grande qu'affichée : nette sur les écrans fins
  const png = readFileSync("public/logo/360-immo-logo-email.png");
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  // mêmes proportions que le logo (public/logo/360-immo-logo.svg) : rien de coupé, rien d'écrasé
  const [, , l, h] = readFileSync("public/logo/360-immo-logo.svg", "utf8").match(/viewBox="([\d.\s-]+)"/)![1].split(/\s+/).map(Number);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([440, Math.round((440 * h) / l)]);
  expect(Math.round((220 * h) / l)).toBe(42);
});

test("Nouveau message : expéditeur, extrait (protégé), lien vers la conversation, version texte", () => {
  const e = composerEmail(notif("message", {
    conversation: "c1", de: "Jean K.", pour: "annonceur", annonce, extrait: "Bonjour <script>alert(1)</script>, est-ce libre ?",
  }), SITE);
  expect(e).toMatchObject({ a: "awa@exemple.ci", nom: "Awa", etiquette: "message", desabonnement: null });
  expect(e.sujet).toBe("Nouveau message de Jean K. — Appartement 2 pièces à louer — Niangon");
  expect(e.html).toContain("Bonjour Awa,");
  expect(e.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  expect(e.html).not.toContain("<script>");
  expect(e.html).toContain(`href="${SITE}/mon-espace?section=messages&amp;conversation=c1"`);
  expect(e.texte).toContain("Jean K. vous a écrit à propos de votre annonce « Appartement 2 pièces à louer — Niangon » (réf. IMM-2026-01006) :");
  expect(e.texte).toContain("> Bonjour <script>alert(1)</script>, est-ce libre ?");
  expect(e.texte).toContain(`Lire et répondre : ${SITE}/mon-espace?section=messages&conversation=c1`);
  expect(e.texte).toContain(`Choisir les e-mails que je reçois : ${SITE}/mon-espace?section=parametres`);
  // Réponse de l'annonceur à la personne intéressée
  expect(composerEmail(notif("message", { conversation: "c1", de: "Awa K.", pour: "client", annonce, extrait: "Oui !" }), SITE).texte)
    .toContain("Awa K. vous a répondu à propos de l'annonce");
});

test("Visites : demande reçue (sans compte : appeler), confirmée, autre créneau, refusée, annulée", () => {
  const demande = composerEmail(visite("demandee", "annonceur", { nom: "Paul Kra", telephone: "+225 02 02 02 02 02", message: "Après 17 h", avec_compte: false }), SITE);
  expect(demande.sujet).toBe("Demande de visite le samedi 10 octobre à 09:00 — Appartement 2 pièces à louer — Niangon");
  expect(demande.texte).toContain("Paul Kra souhaite visiter votre bien");
  expect(demande.texte).toContain("Téléphone : +225 02 02 02 02 02");
  expect(demande.texte).toContain("Message : Après 17 h");
  expect(demande.texte).toContain("Paul Kra n'a pas de compte : appelez ou écrivez sur WhatsApp au +225 02 02 02 02 02");
  expect(demande.texte).toContain(`Répondre à la demande : ${SITE}/mon-espace?section=visites`);

  // Visiteur sans compte (adresse laissée) : lien vers l'annonce, pied de page adapté
  const confirmee = composerEmail({
    ...visite("confirmee", "demandeur", { annonceur: "Awa K.", reponse: "À demain !", avec_compte: false, nom: "Paul Kra" }),
    email: "paul@exemple.ci", prenom: null,
  }, SITE);
  expect(confirmee).toMatchObject({ a: "paul@exemple.ci", nom: null });
  expect(confirmee.texte).toMatch(/^Bonjour,/);
  expect(confirmee.sujet).toBe("Visite confirmée le samedi 10 octobre à 09:00 — Appartement 2 pièces à louer — Niangon");
  expect(confirmee.texte).toContain("Awa K. a confirmé votre visite");
  expect(confirmee.texte).toContain("> À demain !");
  expect(confirmee.texte).toContain(`Revoir l'annonce : ${SITE}/annonces/appartement-2-pieces-a-louer-niangon-imm-2026-01006`);
  expect(confirmee.texte).toContain("vous avez demandé une visite sur 360Immo.ci en laissant cette adresse");

  const proposee = composerEmail(visite("proposee", "demandeur", { annonceur: "Awa K.", creneau_propose: "2026-10-11T16:00:00+00:00" }), SITE);
  expect(proposee.texte).toContain("vous propose de visiter le bien « Appartement 2 pièces à louer — Niangon » (réf. IMM-2026-01006) le dimanche 11 octobre à 16:00");
  expect(proposee.texte).toContain(`Accepter ou annuler : ${SITE}/mon-espace?section=visites`);
  expect(composerEmail(visite("refusee", "demandeur", { annonceur: "Awa K.", reponse: "Déjà loué" }), SITE).sujet)
    .toBe("Demande de visite refusée — Appartement 2 pièces à louer — Niangon");
  expect(composerEmail(visite("annulee", "annonceur", { nom: "Jean Kouassi", reponse: "Un empêchement" }), SITE).texte)
    .toContain("Jean Kouassi a annulé sa visite du samedi 10 octobre à 09:00");
  expect(composerEmail(visite("acceptee", "annonceur", { nom: "Jean Kouassi", telephone: "+225 05 11 22 33 44" }), SITE).texte)
    .toContain("Jean Kouassi a accepté le créneau que vous avez proposé");
});

test("Alerte : nombre d'annonces, cartes (photo, prix, lieu), toutes les annonces, « Arrêter cette alerte »", () => {
  const carte = (n: number) => ({
    id: `a${n}`, reference: `IMM-2026-0100${n}`, titre: `Appartement ${n} pièces à louer — Riviera`, transaction: "location", prix: 150000 * n,
    loyer_par: "mois", quartier: "Riviera 2", commune: "Cocody", pieces: n, studio: false, surface: 80, photo: n === 1 ? "a1/salon.webp" : null,
  });
  const e = composerEmail(notif("alerte", {
    alerte: { id: "al1", nom: "Appartements à louer à Cocody", adresse: "/annonces?tx=location&type=appartement&q=Cocody", jeton: "j1", frequence: "quotidienne" },
    total: 8, annonces: [1, 2, 3].map(carte),
  }, { prenom: "Ama" }), SITE);
  expect(e.sujet).toBe("8 nouvelles annonces : Appartements à louer à Cocody");
  expect(e.desabonnement).toBe(`${SITE}/alertes/arreter?jeton=j1`);
  expect(e.html).toContain("photos-annonces/a1/salon.webp");
  expect(e.texte.replace(/[\u202f\u00a0]/g, " ")).toContain("- Appartement 2 pièces à louer — Riviera\n  300 000 FCFA / mois · Riviera 2, Cocody · 2 pièces · 80 m²");
  expect(e.texte).toContain("… et 5 autres.");
  expect(e.texte).toContain(`Voir toutes les annonces : ${SITE}/annonces?tx=location&type=appartement&q=Cocody`);
  expect(e.texte).toContain("Vous recevez cet e-mail chaque jour, quand il y a de nouvelles annonces");
  expect(e.texte).toContain(`Arrêter cette alerte : ${SITE}/alertes/arreter?jeton=j1`);
  const une = composerEmail(notif("alerte", { alerte: { nom: "Terrains à Bingerville", adresse: "/annonces?q=Bingerville", jeton: "j2", frequence: "hebdomadaire" }, total: 1, annonces: [carte(1)] }), SITE);
  expect(une.sujet).toBe("Nouvelle annonce : Terrains à Bingerville");
  expect(une.texte).toContain("chaque semaine");
  expect(e.texte).not.toContain("souhaits");

  // Alerte réglée dans la fenêtre : souhaits présents (✓) et absents (✗), les mieux pourvues en premier
  const souhaits = composerEmail(notif("alerte", {
    alerte: { id: "al3", nom: "Appartements à louer à Cocody", adresse: "/annonces?tx=location&q=Cocody&pmin=3", jeton: "j3", frequence: "quotidienne" },
    total: 2, annonces: [
      { ...carte(3), souhaits: { ok: ["Meublé", "Parking"], manque: [] } },
      { ...carte(4), souhaits: { ok: ["Parking"], manque: ["Meublé"] } },
    ],
  }), SITE);
  expect(souhaits.texte).toContain("Elles ont tout l'essentiel ; celles qui ont le plus de vos souhaits sont en premier.");
  expect(souhaits.texte.replace(/[\u202f\u00a0]/g, " ")).toContain("- Appartement 4 pièces à louer — Riviera\n  600 000 FCFA / mois · Riviera 2, Cocody · 4 pièces · 80 m²\n  ✓ Parking · ✗ Meublé\n");
  expect(souhaits.html).toContain("✓ Meublé</span>");
  expect(souhaits.html).toContain("text-decoration:line-through;\">✗ Meublé</span>");
});

test("Modération : annonce en ligne (ou de nouveau en ligne), refusée ou retirée avec le motif, lien pour corriger", () => {
  const a = { ...annonce, id: "a1" };
  const enLigne = composerEmail(notif("moderation", { decision: "publiee", motif: null, reverification: false, annonce: a }), SITE);
  expect(enLigne).toMatchObject({ sujet: "Votre annonce est en ligne : Appartement 2 pièces à louer — Niangon", etiquette: "moderation" });
  expect(enLigne.texte).toContain("Bonne nouvelle : votre annonce « Appartement 2 pièces à louer — Niangon » (réf. IMM-2026-01006) a été vérifiée");
  expect(enLigne.texte).toContain(`Voir mon annonce : ${SITE}/annonces/`);
  expect(enLigne.texte).toContain("Choisir les e-mails que je reçois");
  const revue = composerEmail(notif("moderation", { decision: "publiee", motif: null, reverification: true, annonce: a }), SITE);
  expect(revue.texte).toContain("Vos changements sur l'annonce « Appartement 2 pièces à louer — Niangon » (réf. IMM-2026-01006) ont été vérifiés");
  const refusee = composerEmail(notif("moderation", { decision: "refusee", motif: "Photos floues <b>", reverification: false, annonce: a }), SITE);
  expect(refusee.sujet).toBe("Votre annonce n'a pas été publiée : Appartement 2 pièces à louer — Niangon");
  expect(refusee.texte).toContain("> Photos floues <b>");
  expect(refusee.html).toContain("Photos floues &lt;b&gt;");
  expect(refusee.texte).toContain(`Corriger mon annonce : ${SITE}/publier?annonce=a1`);
  const retiree = composerEmail(notif("moderation", { decision: "retiree", motif: "Arnaque signalée", reverification: false, annonce: a }), SITE);
  expect(retiree.sujet).toBe("Votre annonce a été retirée : Appartement 2 pièces à louer — Niangon");
  expect(retiree.texte).toContain("l'équipe 360Immo.ci a retiré votre annonce");

  // Annonce en double : un bien = une seule annonce ; pas de « Corriger » ; avertissement au 2e, puis menace de suspension
  const doublon = (n: number) => composerEmail(notif("moderation", {
    decision: "refusee", motif: "Annonce en double : ce bien est déjà publié.", reverification: false, doublon: true, doublons: n, annonce: a,
  }), SITE).texte;
  expect(doublon(1)).toContain("Sur 360Immo.ci, un bien = une seule annonce. Pour plus de visibilité, modifiez ou renouvelez l'annonce que vous avez déjà publiée pour ce bien");
  expect(doublon(1)).toContain(`Voir mes annonces : ${SITE}/mon-espace?section=annonces`);
  expect(doublon(1)).not.toContain("Corriger mon annonce");
  expect(doublon(1)).not.toContain("Attention");
  expect(doublon(2)).toContain("Attention : c'est la 2e annonce en double refusée sur votre compte. À la prochaine, votre compte sera suspendu.");
  expect(doublon(3)).toContain("Attention : c'est la 3e annonce en double refusée sur votre compte : il peut être suspendu.");
});

test("Compte : agence validée ou refusée, compte suspendu ou réactivé, accès à l'Administration", () => {
  const compte = (evenement: string, autres: Record<string, unknown> = {}) => composerEmail(notif("compte", { evenement, ...autres }), SITE);
  const validee = compte("agence_validee", { agence: "Soleil Immobilier" });
  expect(validee).toMatchObject({ sujet: "Votre compte agence est validé : Soleil Immobilier", etiquette: "compte" });
  expect(validee.texte).toContain("l'équipe 360Immo.ci a validé votre compte agence « Soleil Immobilier »");
  const refusee = compte("agence_refusee", { agence: "Agence Fantôme", motif: "RCCM introuvable" });
  expect(refusee.sujet).toBe("Votre demande de compte agence n'a pas été acceptée");
  expect(refusee.texte).toContain("> RCCM introuvable");
  expect(refusee.texte).toContain(`Ouvrir mon profil : ${SITE}/mon-espace?section=profil`);
  const suspendu = compte("suspendu", { motif: "Arnaques répétées" });
  expect(suspendu.sujet).toBe("Votre compte 360Immo.ci est suspendu");
  expect(suspendu.texte).toContain("> Arnaques répétées");
  expect(suspendu.texte).not.toContain("Choisir les e-mails");   // e-mail indispensable : pas de réglage
  expect(compte("reactive").texte).toContain(`Voir mes annonces : ${SITE}/mon-espace?section=annonces`);
  expect(compte("admin_donne").texte).toContain(`Ouvrir l'espace Administration : ${SITE}/admin`);
  expect(validee.texte).toContain(`Faire vérifier mon agence : ${SITE}/mon-espace?section=verification`);
});

test("Vérification : identité, agence ou bien vérifiés (badge, documents supprimés), ou refusés avec le motif", () => {
  const verif = (evenement: string, autres: Record<string, unknown>) => composerEmail(notif("compte", { evenement, ...autres }), SITE);
  const identite = verif("verification_validee", { type: "identite", quoi: "votre identité", expire_le: "2031-05-01" });
  expect(identite).toMatchObject({ sujet: "Votre identité est vérifiée", etiquette: "compte" });
  expect(identite.texte).toContain("l'équipe 360Immo.ci a vérifié votre identité.");
  expect(identite.texte).toContain("Le badge « Identité vérifiée » s'affiche sur vos annonces et votre vitrine, jusqu'au 1 mai 2031 (fin de validité de votre pièce)");
  expect(identite.texte).toContain("ouvert seulement par l'équipe en cas de plainte ; elle est supprimée un an après la fermeture de votre compte");
  expect(identite.texte).toContain(`Voir mes vérifications : ${SITE}/mon-espace?section=verification`);
  const agence = verif("verification_validee", { type: "agence", quoi: "votre agence « Soleil Immobilier »" });
  expect(agence.sujet).toBe("Votre agence est vérifiée");
  expect(agence.texte).toContain("Vos documents ont été supprimés de nos serveurs");
  expect(agence.texte).toContain("Le badge « Agence vérifiée » et votre logo s'affichent");
  const bien = verif("verification_validee", { type: "bien", quoi: "votre bien « Villa 4 pièces — Songon »" });
  expect(bien.sujet).toBe("Votre bien est vérifié");
  expect(bien.texte).toContain("l'équipe 360Immo.ci a vérifié votre bien « Villa 4 pièces — Songon ».");
  const refus = verif("verification_refusee", { type: "bien", quoi: "votre bien « Villa 4 pièces — Songon »", motif: "Titre illisible" });
  expect(refus.sujet).toBe("Vérification : des documents à renvoyer");
  expect(refus.texte).toContain("n'a pas pu vérifier votre bien « Villa 4 pièces — Songon » avec les documents envoyés");
  expect(refus.texte).toContain("> Titre illisible");
  expect(refus.texte).toContain(`Renvoyer mes documents : ${SITE}/mon-espace?section=verification`);
  const libere = verif("numero_libere", { telephone: "+225 05 31 31 31 31", motif: "Numéro réclamé par sa propriétaire." });
  expect(libere.sujet).toBe("Votre numéro de téléphone a été retiré de votre compte");
  expect(libere.texte).toContain("a retiré le numéro +225 05 31 31 31 31 de votre compte");
  expect(libere.texte).toContain("> Numéro réclamé par sa propriétaire.");
  expect(libere.texte).toContain(`Ajouter mon numéro : ${SITE}/mon-espace?section=profil`);
});

test("Être rappelé : nom, numéro, moment, message, lien vers Mon Espace → Rappels", () => {
  const e = composerEmail(notif("rappel", {
    rappel: "r1", annonce, nom: "Paul Kra", telephone: "+225 02 02 02 02 02", moment: "soir", message: "Je travaille en journée.", avec_compte: false,
  }), SITE);
  expect(e.sujet).toBe("À rappeler : Paul Kra — Appartement 2 pièces à louer — Niangon");
  expect(e.texte).toContain("Paul Kra attend votre appel au sujet de votre bien « Appartement 2 pièces à louer — Niangon » (réf. IMM-2026-01006) :");
  expect(e.texte).toContain("Téléphone : +225 02 02 02 02 02");
  expect(e.texte).toContain("Quand : En fin de journée (17 h – 20 h)");
  expect(e.texte).toContain("Message : Je travaille en journée.");
  expect(e.texte).toContain(`Voir la demande : ${SITE}/mon-espace?section=rappels`);
});

test("Nouvelle demande, à l'équipe : annonce (nouvelle ou modifiée), documents, compte agence, signalement ; bouton vers le bon onglet", () => {
  const equipe = (donnees: Record<string, unknown>) => composerEmail(notif("equipe", donnees, { email: "equipe@360immo.ci", prenom: "Fanta" }), SITE);
  const pied = "Vous recevez cet e-mail parce que vous faites partie de l'équipe 360Immo.ci.";
  const nouvelle = { evenement: "annonce", id: "a1", annonce, prix: 450000, loyer_par: "mois", commune: "Cocody", annonceur: "Awa <Koné>", agence: null, reverification: false };
  let e = equipe(nouvelle);
  expect(e.sujet).toBe(`Annonce à vérifier — ${annonce.titre}`);
  expect(e.a).toBe("equipe@360immo.ci");
  expect(e.texte).toContain("Bonjour Fanta,");
  expect(e.texte).toContain("Awa <Koné> a envoyé une annonce : elle attend votre accord pour être publiée.");
  expect(e.html).toContain("Awa &lt;Koné&gt;");
  expect(e.texte).toMatch(/Prix : 450\s000 FCFA \/ mois/);
  expect(e.texte).toContain("Commune : Cocody");
  expect(e.texte).not.toContain("Agence :");
  expect(e.texte).toContain(`Vérifier l'annonce : ${SITE}/admin?section=verifier`);
  expect(e.texte).toContain(pied);
  expect(e.repondreA).toBeNull();
  e = equipe({ ...nouvelle, loyer_par: null, reverification: true });
  expect(e.sujet).toBe(`Annonce modifiée à vérifier — ${annonce.titre}`);
  expect(e.texte).toContain("déjà en ligne");
  expect(e.texte).not.toContain("FCFA /");

  e = equipe({ evenement: "document", id: "v1", type: "identite", nom: "Koffi Yao", agence: null, annonce: null });
  expect(e.sujet).toBe("Documents à vérifier (identité) — Koffi Yao");
  expect(e.texte).toContain(`${SITE}/admin?section=documents`);
  expect(e.texte).not.toContain("Annonce :");

  e = equipe({ evenement: "agence", id: "p1", agence: "Sanogo Immobilier", nom: "Bintou Sanogo", telephone: "+225 05 11 22 33 44" });
  expect(e.sujet).toBe("Demande de compte agence — Sanogo Immobilier");
  expect(e.texte).toContain("Téléphone : +225 05 11 22 33 44");
  expect(e.texte).toContain(`${SITE}/admin?section=agences`);

  e = equipe({ evenement: "signalement", id: "a1", motif: "arnaque", message: "Il demande de payer.", annonce });
  expect(e.sujet).toBe(`Annonce signalée — ${annonce.titre}`);
  expect(e.texte).toContain("Raison : Arnaque ou demande d'argent suspecte");
  expect(e.texte).toContain("Il demande de payer.");
  expect(e.texte).toContain(`${SITE}/admin?section=signalements`);
  expect(e.etiquette).toBe("equipe");
});

test("Contact : à l'équipe, sujet, coordonnées, message protégé ; réponse depuis l'Administration, jamais vers la personne depuis une boîte de l'équipe ; sans e-mail : la rappeler", async () => {
  const e = composerEmail(notif("contact", {
    demande: "d1", nom: "Aya Touré", email: "aya@exemple.ci", telephone: null, sujet: "arnaque", reference: "IMM-2026-01006",
    message: "On m'a demandé <b>50 000</b> avant la visite.",
  }, { email: "equipe@360immo.ci", prenom: "Fanta" }), SITE);
  expect(e.sujet).toBe("Contact : Signaler une arnaque — Aya Touré");
  expect(e.texte).toContain("Aya Touré a écrit à 360Immo.ci depuis le formulaire Contact :");
  expect(e.texte).toContain("E-mail : aya@exemple.ci");
  expect(e.texte).toContain("Annonce : réf. IMM-2026-01006");
  expect(e.texte).not.toContain("Téléphone :");
  expect(e.html).toContain("On m&#39;a demandé &lt;b&gt;50 000&lt;/b&gt; avant la visite.");
  expect(e.texte).toContain("la réponse part au nom de 360Immo.ci, jamais de votre adresse personnelle");
  expect(e.texte).toContain(`Répondre depuis l'Administration : ${SITE}/admin?section=contact`);
  expect(e.texte).toContain("Vous recevez cet e-mail parce que vous faites partie de l'équipe 360Immo.ci.");
  // « Répondre » dans la messagerie de l'équipe n'écrit plus à la personne (adresse personnelle) : à l'adresse du site
  expect(e.repondreA).toBeNull();
  const appels: RequestInit[] = [];
  const faux = (async (_: string, init: RequestInit) => {
    appels.push(init);
    return new Response("{}", { status: 201 });
  }) as unknown as typeof fetch;
  await envoyerParBrevo({ brevoCle: "c", expediteur: "contact@exemple.ci", nomExpediteur: "360Immo.ci", site: SITE }, e, faux);
  const envoi = JSON.parse(String(appels[0].body));
  expect(envoi).toMatchObject({ to: [{ email: "equipe@360immo.ci" }], sender: { email: "contact@exemple.ci", name: "360Immo.ci" } });
  expect(envoi.replyTo).toBeUndefined();
  const parTelephone = composerEmail(notif("contact", { demande: "d2", nom: "Koffi", email: null, telephone: "+225 07 01 02 03 04", sujet: "question", message: "Bonjour" }), SITE);
  expect(parTelephone.texte).toContain("Téléphone : +225 07 01 02 03 04");
  expect(parTelephone.texte).toContain("Rappelez cette personne, puis marquez la demande comme traitée.");
  expect(parTelephone.texte).toContain(`Voir les demandes de contact : ${SITE}/admin?section=contact`);
  expect(parTelephone.repondreA).toBeNull();
});

test("Réponse de l'équipe au formulaire Contact : au nom de 360Immo.ci, à l'adresse du formulaire, texte tel quel, message d'origine cité", async () => {
  const e = composerEmail(notif("reponse_contact", {
    demande: "d1", nom: "Aya Touré", sujet: "arnaque", message: "On m'a demandé 50 000 avant la visite.",
    recue_le: "2026-11-17T09:30:00+00:00",
    reponse: "Merci de nous avoir prévenus.\nNe versez jamais d'argent avant la visite : nous retirons l'annonce. <script>x</script> **pas du gras**",
  }, { email: "aya@exemple.ci", prenom: null }), SITE);
  expect(e.a).toBe("aya@exemple.ci");
  expect(e.nom).toBe("Aya Touré");
  expect(e.sujet).toBe("Re : Signaler une arnaque — 360Immo.ci");
  expect(e.texte).toContain("Bonjour Aya Touré,");
  expect(e.texte).toContain("Merci de nous avoir prévenus.\nNe versez jamais d'argent avant la visite : nous retirons l'annonce.");
  expect(e.texte).toContain("L'équipe 360Immo.ci");
  expect(e.texte).toContain("Votre message du mardi 17 novembre :");
  expect(e.texte).toContain("> On m'a demandé 50 000 avant la visite.");
  expect(e.texte).toContain("Pour nous répondre, répondez simplement à cet e-mail.");
  // le texte de l'équipe est protégé, et rien n'y est interprété (retours à la ligne gardés)
  expect(e.html).toContain("&lt;script&gt;x&lt;/script&gt; **pas du gras**");
  expect(e.html).toContain("white-space:pre-wrap;\">Merci de nous avoir prévenus.\nNe versez");
  // aucun nom ni adresse d'un membre de l'équipe ; « Répondre » écrit à l'adresse d'envoi du site
  expect(e.repondreA).toBeNull();
  expect(e.etiquette).toBe("reponse_contact");
  const appels: RequestInit[] = [];
  const faux = (async (_: string, init: RequestInit) => {
    appels.push(init);
    return new Response("{}", { status: 201 });
  }) as unknown as typeof fetch;
  await envoyerParBrevo({ brevoCle: "c", expediteur: "contact@360immo.ci", nomExpediteur: "360Immo.ci", site: SITE }, e, faux);
  const envoi = JSON.parse(String(appels[0].body));
  expect(envoi).toMatchObject({ sender: { email: "contact@360immo.ci", name: "360Immo.ci" }, to: [{ email: "aya@exemple.ci", name: "Aya Touré" }] });
  expect(envoi.replyTo).toBeUndefined();
});

test("Fin d'annonce : date de fin et lien pour renouveler", () => {
  const e = composerEmail(notif("fin_annonce", { annonce, expire_le: "2026-10-12T10:00:00+00:00" }), SITE);
  expect(e.sujet).toBe("Votre annonce expire le lundi 12 octobre : renouvelez-la");
  expect(e.texte).toContain(`Renouveler mon annonce : ${SITE}/mon-espace?section=annonces`);
});

test("Brevo : expéditeur, destinataire, « List-Unsubscribe » ; clé refusée = erreur globale", async () => {
  const config: Config = { brevoCle: "cle-test", expediteur: "contact@exemple.ci", nomExpediteur: "360Immo.ci", site: SITE };
  const appels: { url: string; init: RequestInit }[] = [];
  const faux = (statut: number, corps = "") => (async (url: string, init: RequestInit) => {
    appels.push({ url, init });
    return new Response(corps, { status: statut });
  }) as unknown as typeof fetch;
  const email = composerEmail(notif("alerte", { alerte: { nom: "X", adresse: "/annonces", jeton: "j", frequence: "quotidienne" }, total: 1, annonces: [] }), SITE);
  await envoyerParBrevo(config, email, faux(201, '{"messageId":"1"}'));
  expect(appels[0].url).toBe("https://api.brevo.com/v3/smtp/email");
  expect((appels[0].init.headers as Record<string, string>)["api-key"]).toBe("cle-test");
  expect(JSON.parse(String(appels[0].init.body))).toMatchObject({
    sender: { name: "360Immo.ci", email: "contact@exemple.ci" }, to: [{ email: "awa@exemple.ci", name: "Awa" }],
    subject: "Nouvelle annonce : X", tags: ["alerte"], headers: { "List-Unsubscribe": `<${SITE}/alertes/arreter?jeton=j>` },
  });
  await expect(envoyerParBrevo(config, email, faux(401, '{"code":"unauthorized"}'))).rejects.toBeInstanceOf(ErreurGlobale);
  await expect(envoyerParBrevo(config, email, faux(400, '{"message":"sender is not valid"}'))).rejects.toBeInstanceOf(ErreurGlobale);
  const ordinaire = envoyerParBrevo(config, email, faux(400, '{"message":"email is not valid"}'));
  await expect(ordinaire).rejects.toThrow(/Brevo 400/);
  await expect(ordinaire).rejects.not.toBeInstanceOf(ErreurGlobale);
});

test("File : envoi par lots ; une erreur n'arrête pas les autres ; clé refusée : tout s'arrête", async () => {
  const file = (n: number) => {
    const restants = Array.from({ length: n }, (_, i) => notif("fin_annonce", { annonce, expire_le: "2026-10-12T10:00:00Z" }, { id: `n${i}` }));
    const marques: [string, string | null][] = [];
    return {
      marques,
      prendre: async (nombre: number) => restants.splice(0, nombre),
      marquer: async (id: string, probleme: string | null) => void marques.push([id, probleme]),
    };
  };
  const f1 = file(7);
  const bilan = await viderFile(f1, async (e) => {
    if (e.a === "awa@exemple.ci" && f1.marques.length === 2) throw new Error("Brevo 400 : email is not valid");
  }, SITE, { parLot: 3, enParallele: 1 });
  expect(bilan).toEqual({ envoyes: 6, echecs: 1, arret: null });
  expect(f1.marques.filter(([, p]) => p)).toEqual([["n2", "Brevo 400 : email is not valid"]]);

  const f2 = file(5);
  const arret = await viderFile(f2, async () => {
    throw new ErreurGlobale("Brevo 401 : unauthorized");
  }, SITE, { parLot: 5, enParallele: 1 });
  expect(arret).toMatchObject({ envoyes: 0, arret: "Brevo 401 : unauthorized" });
  expect(f2.marques.map(([, p]) => p)).toEqual(["Brevo 401 : unauthorized", ...Array(4).fill("Non envoyé : Brevo 401 : unauthorized")]);
  // Sans adresse (compte supprimé entre-temps) : marqué en erreur, sans rien envoyer
  const f3 = file(1);
  const sansAdresse = { ...f3, prendre: async (n: number) => (await f3.prendre(n)).map((x) => ({ ...x, email: null })) };
  expect(await viderFile(sansAdresse, async () => { throw new Error("ne doit pas partir"); }, SITE)).toEqual({ envoyes: 0, echecs: 1, arret: null });
  expect(f3.marques).toEqual([["n0", "Pas d'adresse e-mail"]]);
});

test("Réglages : ce qui manque dans Vercel ; le site répond sans rien envoyer tant que ce n'est pas réglé", async ({ request }) => {
  expect(configEnvoi({}, SITE).manque).toEqual(["BREVO_API_KEY", "EMAIL_EXPEDITEUR", "SUPABASE_SECRET_KEY", "NEXT_PUBLIC_SUPABASE_URL"]);
  const { config } = configEnvoi({ BREVO_API_KEY: " k ", EMAIL_EXPEDITEUR: "a@b.ci", SUPABASE_SECRET_KEY: "s", NEXT_PUBLIC_SUPABASE_URL: "u" }, SITE);
  expect(config).toMatchObject({ brevoCle: "k", expediteur: "a@b.ci", nomExpediteur: "360Immo.ci", site: SITE });
  // Le site des tests n'a pas ces réglages (seulement la clé secrète de la fausse base) : la relance répond « pas réglé »
  const r = await request.post("/api/notifications");
  expect(r.status()).toBe(200);
  expect(await r.json()).toMatchObject({ regle: false, manque: ["BREVO_API_KEY", "EMAIL_EXPEDITEUR"] });
});

test("Ménage du matin : documents qui ont fait leur temps supprimés et notés ; un échec revient le lendemain", async () => {
  const supprimes: string[] = [];
  let notes: string[] = [];
  const bilan = await menageDocuments({
    aSupprimer: async () => [
      { id: "v1", fichiers: [{ dossier: "documents", chemin: "a/cni.webp" }, { dossier: "documents", chemin: "a/selfie.webp" }] },
      { id: "v2", fichiers: [{ dossier: "documents", chemin: "b/rccm.pdf" }, { dossier: "logos", chemin: "b/logo.webp" }] },
      { id: "v3", fichiers: [{ dossier: "documents", chemin: "c/titre.pdf" }] },
    ],
    supprimer: async (dossier, chemins) => {
      if (chemins.includes("c/titre.pdf")) throw new Error("Stockage indisponible");
      supprimes.push(...chemins.map((c) => `${dossier}/${c}`));
    },
    noter: async (ids) => {
      notes = ids;
      return ids.length;
    },
  });
  expect(bilan).toEqual({ demandes: 2, fichiers: 4, echecs: 1 });
  expect(supprimes).toEqual(["documents/a/cni.webp", "documents/a/selfie.webp", "documents/b/rccm.pdf", "logos/b/logo.webp"]);
  expect(notes).toEqual(["v1", "v2"]);   // v3 : pas notée, elle revient demain
});

test("Offres payantes : reçu de paiement (offre, annonce, montant, opérateur, référence) ; rappel avant la fin du Premium ; « À la une » des alertes", () => {
  const recu = composerEmail(notif("offre", {
    evenement: "recu", paiement: "PAY-2026-00012", offre: "Premium 30 jours", montant: 5000, moyen: "Wave", annonce,
    resultat: "Annonce Premium jusqu'au 19/11/2026.", payee_le: "2026-10-20T10:00:00+00:00",
  }), SITE);
  expect(recu.sujet).toBe("Reçu de paiement PAY-2026-00012 — Premium 30 jours");
  const texte = recu.texte.replace(/[\u202f\u00a0]/g, " ");
  for (const ligne of ["Offre : Premium 30 jours", `Annonce : ${annonce.titre} (réf. ${annonce.reference})`, "Montant : 5 000 FCFA",
    "Payé par : Wave", "Référence du paiement : PAY-2026-00012", "Annonce Premium jusqu'au 19/11/2026.", `Voir mes paiements : ${SITE}/mon-espace?section=paiements`]) {
    expect(texte).toContain(ligne);
  }
  const fin = composerEmail(notif("offre", { evenement: "premium_fin", annonce: { ...annonce, id: "a1" }, fin: "2026-11-19T10:00:00+00:00" }), SITE);
  expect(fin.sujet).toMatch(/^Votre Premium se termine le .*19 novembre.* : Appartement 2 pièces/);
  expect(fin.texte).toContain(`Prolonger le Premium : ${SITE}/mon-espace?section=annonces`);
  // Alerte : les annonces Premium qui ont tout l'essentiel, après les nouvelles
  const carte = { id: "p1", reference: "IMM-2026-00777", titre: "Villa Premium à Cocody", transaction: "location", prix: 900000, loyer_par: "mois",
    quartier: "Riviera 3", commune: "Cocody", pieces: 5, studio: false, surface: 300, photo: null, premium: true };
  const alerte = composerEmail(notif("alerte", { alerte: { nom: "Cocody", adresse: "/annonces?q=Cocody", jeton: "j", frequence: "quotidienne" },
    total: 1, annonces: [{ ...carte, id: "n1", titre: "Appartement neuf", premium: false }], a_la_une: [carte] }), SITE);
  expect(alerte.texte.indexOf("À la une")).toBeGreaterThan(alerte.texte.indexOf("Appartement neuf"));
  expect(alerte.texte).toContain("- Villa Premium à Cocody");
});

test("Étape 8b : fin d'abonnement agence ; Bien visité (nouvelle demande à l'équipe, rendez-vous, badge posé, visite impossible)", () => {
  const sans = (t: string) => t.replace(/[  ]/g, " ");
  const fin = composerEmail(notif("offre", {
    evenement: "abonnement_fin", agence: "Lagune Immobilier", offre: "Abonnement agence (20 annonces)", prix: 15000,
    fin: "2026-11-20T10:00:00+00:00", restantes: 4, annonces_en_ligne: 12,
  }), SITE);
  expect(fin.sujet).toMatch(/^Votre abonnement agence se termine le .*20 novembre/);
  expect(sans(fin.texte)).toContain("15 000 FCFA, ou une autre formule selon vos 12 annonces en ligne");
  expect(fin.texte).toContain("4 remontées incluses");
  expect(fin.texte).toContain("vos annonces restent en ligne normalement");
  expect(fin.texte).toContain(`Renouveler mon abonnement : ${SITE}/mon-espace?section=abonnement`);

  const equipe = composerEmail(notif("offre", {
    evenement: "visite_demandee", annonce, offre: "Bien visité", montant: 10000, commune: "Cocody", annonceur: "Jean Kouassi", telephone: "+225 05 11 22 33 44",
  }), SITE);
  expect(equipe.sujet).toBe(`Bien visité : nouvelle demande — ${annonce.titre}`);
  for (const ligne of ["Annonceur : Jean Kouassi", "Téléphone : +225 05 11 22 33 44", "Commune : Cocody", `Ouvrir les biens à visiter : ${SITE}/admin?section=biens_visites`]) {
    expect(equipe.texte).toContain(ligne);
  }
  expect(equipe.texte).toContain("vous faites partie de l'équipe 360Immo.ci");

  const rdv = composerEmail(notif("offre", { evenement: "visite_planifiee", annonce, rendez_vous: "2026-10-25T10:00:00+00:00", agent: "Yves Agent" }), SITE);
  expect(rdv.sujet).toMatch(/^Visite « Bien visité » : rendez-vous le dimanche 25 octobre à 10:00$/);
  expect(rdv.texte).toContain("L'agent Yves Agent de 360Immo.ci visitera");
  expect(rdv.texte).toContain("Préparez l'original des papiers du bien");

  const faite = composerEmail(notif("offre", { evenement: "visite_faite", annonce, papiers: ["ACD (arrêté de concession définitive)"], compte_rendu: "Conforme." }), SITE);
  expect(faite.sujet).toBe(`Votre bien a le badge « Bien visité » : ${annonce.titre}`);
  expect(faite.texte).toContain("Originaux vus par l'agent : ACD (arrêté de concession définitive)");
  expect(faite.texte).toContain("si vous supprimez une photo de l'agent, il est retiré");

  const impossible = composerEmail(notif("offre", { evenement: "visite_impossible", annonce, compte_rendu: "Propriétaire injoignable." }), SITE);
  expect(impossible.sujet).toBe(`La visite de votre bien n'a pas pu se faire : ${annonce.titre}`);
  expect(impossible.texte).toContain("Propriétaire injoignable.");
  expect(impossible.texte).toContain("demander le remboursement");
});
