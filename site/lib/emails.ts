/*
 * Les e-mails de 360Immo.ci, écrits à partir de la file de la base (supabase/migrations/…_alertes_emails.sql) :
 *   message       nouveau message (à l'annonceur ou à la personne intéressée)
 *   visite        demande de visite et réponses (demandée, confirmée, autre créneau proposé, acceptée, refusée, annulée)
 *   rappel        demande « Être rappelé » (à l'annonceur)
 *   alerte        nouvelles annonces d'une alerte, avec le lien « Arrêter cette alerte »
 *   fin_annonce   annonce qui expire dans les 3 jours
 *   moderation    décision de l'équipe : annonce en ligne, refusée ou retirée (avec le motif)
 *   compte        compte agence validé ou refusé, compte suspendu ou réactivé, accès à l'espace Administration,
 *                 vérification (identité, agence, bien) validée ou refusée, numéro de téléphone libéré
 *   equipe        nouvelle demande à traiter (à chaque membre de l'équipe) : annonce à vérifier, documents à vérifier,
 *                 compte agence demandé, annonce signalée (supabase/migrations/…_alertes_equipe.sql)
 *   contact       nouvelle demande du formulaire Contact (à chaque membre de l'équipe, qui répond depuis l'Administration)
 *   reponse_contact  réponse de l'équipe à un message du formulaire Contact, au nom de 360Immo.ci (à l'adresse laissée
 *                 dans le formulaire ; « Répondre » écrit à l'adresse d'envoi du site, contact@360immo.ci)
 *   offre         reçu d'un paiement (remontée, pack, Premium, abonnement agence, Bien visité), rappel 3 jours avant la
 *                 fin du Premium ou de l'abonnement agence ; Bien visité : nouvelle demande (à l'équipe), rendez-vous
 *                 fixé, bien visité (badge), visite impossible
 * Chaque e-mail existe en HTML (mise en page simple, lisible par toutes les messageries) et en texte seul.
 * Envoi : lib/envoi-notifications.ts.
 */
import { lienAnnonce, lieuAnnonce, uniteLoyer, urlVignettePublique, type CarteAnnonce } from "./annonces-en-ligne";
import { texteCreneau, texteDate, texteMoment, type MomentRappel } from "./creneaux";

/** « 2031-05-01 » → « 1 mai 2031 » (date de fin d'une pièce d'identité : l'année compte) */
const dateComplete = (jour: string) =>
  new Date(`${jour.slice(0, 10)}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
import { SUJETS_CONTACT, type SujetContact } from "./contact";
import { formaterPrix } from "./format";
import { MOTIFS_SIGNALEMENT, type MotifSignalement } from "./signalement";

export type NotificationAEnvoyer = {
  id: string;
  modele: "message" | "visite" | "rappel" | "alerte" | "fin_annonce" | "moderation" | "compte" | "contact" | "offre" | "reponse_contact" | "equipe";
  /** adresse du destinataire (compte, ou adresse laissée sans compte) */
  email: string | null;
  prenom: string | null;
  donnees: Record<string, unknown>;
};

export type EmailPret = {
  a: string;
  nom: string | null;
  sujet: string;
  html: string;
  texte: string;
  /** lien « Arrêter cette alerte » (en-tête List-Unsubscribe) */
  desabonnement: string | null;
  /** type d'e-mail (statistiques de Brevo) */
  etiquette: string;
  /** adresse utilisée par « Répondre », si ce n'est pas l'adresse d'envoi du site */
  repondreA?: { email: string; nom: string } | null;
};

type Annonce = { titre: string; reference: string };
type Souhaits = { ok: string[]; manque: string[] };

const VERT = "#1E5E3F", ENCRE = "#1C1C1E", GRIS = "#6B6B6B", FOND = "#F5F5F2", BORD = "#E8E8E3";
const POLICE = "font-family:Arial,Helvetica,sans-serif;";

export const echapper = (t: unknown) =>
  String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Contenu d'un e-mail, écrit en HTML et en texte en même temps */
class Corps {
  html: string[] = [];
  texte: string[] = [];
  constructor(private site: string) {}
  lien = (chemin: string) => (/^https?:/.test(chemin) ? chemin : `${this.site}${chemin}`);
  /** paragraphe ; **gras** (texte déjà échappé par cette méthode) */
  p(t: string) {
    this.html.push(`<p style="margin:0 0 14px;">${echapper(t).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")}</p>`);
    this.texte.push(t.replace(/\*\*/g, ""));
    return this;
  }
  /** texte écrit par l'équipe, tel quel (retours à la ligne gardés, rien d'interprété) */
  libre(t: string) {
    this.html.push(`<p style="margin:0 0 14px;white-space:pre-wrap;">${echapper(t)}</p>`);
    this.texte.push(t);
    return this;
  }
  citation(t: string) {
    this.html.push(`<p style="margin:0 0 16px;padding:12px 16px;background:${FOND};border-left:3px solid ${VERT};border-radius:6px;white-space:pre-wrap;">${echapper(t)}</p>`);
    this.texte.push(t.split("\n").map((l) => `> ${l}`).join("\n"));
    return this;
  }
  /** lignes « libellé : valeur » */
  infos(lignes: [string, string | null | undefined][]) {
    const l = lignes.filter((x): x is [string, string] => !!x[1]);
    if (!l.length) return this;
    this.html.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px;width:100%;background:${FOND};border-radius:8px;">${
      l.map(([k, v]) => `<tr><td style="padding:8px 14px;color:${GRIS};font-size:13px;white-space:nowrap;vertical-align:top;">${echapper(k)}</td><td style="padding:8px 14px 8px 0;font-weight:bold;">${echapper(v)}</td></tr>`).join("")
    }</table>`);
    this.texte.push(l.map(([k, v]) => `${k} : ${v}`).join("\n"));
    return this;
  }
  bouton(texte: string, chemin: string) {
    const url = this.lien(chemin);
    this.html.push(`<p style="margin:22px 0 8px;"><a href="${echapper(url)}" style="display:inline-block;padding:13px 24px;background:${VERT};color:#ffffff;border-radius:8px;font-weight:bold;text-decoration:none;">${echapper(texte)}</a></p>`);
    this.texte.push(`${texte} : ${url}`);
    return this;
  }
  /** cartes d'annonces ; alerte réglée dans la fenêtre : ses souhaits présents (✓) et absents (✗) */
  annonces(cartes: (CarteAnnonce & { souhaits?: Souhaits })[]) {
    for (const c of cartes) {
      const url = this.lien(lienAnnonce(c));
      const prix = `${formaterPrix(c.prix)} FCFA${c.loyer_par ? ` / ${uniteLoyer(c.loyer_par)}` : ""}`;
      const details = [lieuAnnonce(c), c.studio ? "Studio" : c.pieces ? `${c.pieces} pièce${c.pieces > 1 ? "s" : ""}` : null,
        c.surface ? `${formaterPrix(Number(c.surface))} m²` : null].filter(Boolean).join(" · ");
      const ok = c.souhaits?.ok ?? [], manque = c.souhaits?.manque ?? [];
      const souhaits = ok.length + manque.length
        ? `<div style="margin-top:6px;font-size:12.5px;line-height:1.7;">${[
          ...ok.map((x) => `<span style="color:${VERT};white-space:nowrap;">✓ ${echapper(x)}</span>`),
          ...manque.map((x) => `<span style="color:${GRIS};white-space:nowrap;text-decoration:line-through;">✗ ${echapper(x)}</span>`),
        ].join(" &nbsp;")}</div>`
        : "";
      const photo = c.photo
        ? `<td width="120" style="padding:0 14px 0 0;vertical-align:top;"><a href="${echapper(url)}"><img src="${echapper(urlVignettePublique(c.photo))}" width="120" height="90" alt="" style="display:block;width:120px;height:90px;object-fit:cover;border-radius:6px;border:0;"></a></td>`
        : "";
      this.html.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 12px;border:1px solid ${BORD};border-radius:10px;"><tr><td style="padding:12px;"><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;"><tr>${photo}<td style="vertical-align:top;">`
        + `<a href="${echapper(url)}" style="color:${ENCRE};font-weight:bold;text-decoration:none;">${echapper(c.titre)}</a>`
        + `<div style="margin-top:4px;color:${VERT};font-weight:bold;">${echapper(prix)}</div>`
        + `<div style="margin-top:2px;color:${GRIS};font-size:13px;">${echapper(details)}</div>${souhaits}</td></tr></table></td></tr></table>`);
      const texteSouhaits = ok.length + manque.length ? `\n  ${[...ok.map((x) => `✓ ${x}`), ...manque.map((x) => `✗ ${x}`)].join(" · ")}` : "";
      this.texte.push(`- ${c.titre}\n  ${prix} · ${details}${texteSouhaits}\n  ${url}`);
    }
    return this;
  }
}

/** Mise en page commune : nom du site, carte blanche, pied de page (pourquoi cet e-mail, liens) */
function page(sujet: string, apercu: string, corps: Corps, pied: string[], site: string): { html: string; texte: string } {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${echapper(sujet)}</title></head>`
    + `<body style="margin:0;padding:0;background:${FOND};">`
    + `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${echapper(apercu)}</div>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${FOND};"><tr><td align="center" style="padding:24px 12px;">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">`
    // logo en PNG (les messageries n'affichent pas le SVG : marque/generer.mjs) ; si les images sont bloquées, « 360Immo.ci » en vert
    + `<tr><td style="padding:0 4px 16px;">`
    + `<a href="${echapper(site)}" style="color:${VERT};text-decoration:none;"><img src="${echapper(site)}/logo/360-immo-logo-email.png" width="220" height="42" alt="360Immo.ci" `
    + `style="display:block;width:220px;height:auto;border:0;font-family:Georgia,'Times New Roman',serif;font-size:24px;font-weight:bold;color:${VERT};"></a></td></tr>`
    + `<tr><td style="background:#ffffff;border-radius:14px;padding:28px 24px;${POLICE}font-size:15px;line-height:1.6;color:${ENCRE};">${corps.html.join("")}</td></tr>`
    + `<tr><td style="padding:16px 8px;${POLICE}font-size:12px;line-height:1.6;color:${GRIS};">${pied.map((l) => `<p style="margin:0 0 6px;">${l}</p>`).join("")}</td></tr>`
    + `</table></td></tr></table></body></html>`;
  const texte = [...corps.texte, "—", ...pied.map((l) => l.replace(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g, "$2 : $1").replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"'))].join("\n\n");
  return { html, texte };
}

const lienPied = (texte: string, url: string) => `<a href="${echapper(url)}" style="color:${GRIS};">${echapper(texte)}</a>`;
const bonjour = (prenom: string | null) => `Bonjour${prenom?.trim() ? ` ${prenom.trim()}` : ""},`;
const s = (n: number) => (n > 1 ? "s" : "");

/** L'e-mail d'une notification de la file (site : adresse publique du site, sans « / » final) */
export function composerEmail(n: NotificationAEnvoyer, site: string): EmailPret {
  const d = n.donnees;
  const corps = new Corps(site);
  const parametres = `${site}/mon-espace?section=parametres`;
  const piedCompte = [
    "Vous recevez cet e-mail parce que vous avez un compte sur 360Immo.ci.",
    `${lienPied("Choisir les e-mails que je reçois", parametres)}`,
  ];
  let sujet: string, apercu: string, pied = piedCompte, desabonnement: string | null = null;
  // (aucun e-mail ne répond ailleurs qu'à l'adresse d'envoi du site pour l'instant)
  const repondreA: EmailPret["repondreA"] = null;
  // réponse à un message du formulaire Contact : le nom donné dans le formulaire (souvent sans compte)
  const destinataire = n.modele === "reponse_contact" ? String(d.nom ?? "").trim() || null : n.prenom?.trim() || null;
  corps.p(bonjour(destinataire));

  if (n.modele === "message") {
    const annonce = d.annonce as Annonce;
    const deLAnnonceur = d.pour === "client";
    sujet = `Nouveau message de ${d.de} — ${annonce.titre}`;
    apercu = String(d.extrait ?? "").slice(0, 120);
    corps.p(deLAnnonceur
      ? `**${d.de}** vous a répondu à propos de l'annonce « ${annonce.titre} » (réf. ${annonce.reference}) :`
      : `**${d.de}** vous a écrit à propos de votre annonce « ${annonce.titre} » (réf. ${annonce.reference}) :`)
      .citation(String(d.extrait ?? ""))
      .bouton("Lire et répondre", `/mon-espace?section=messages&conversation=${d.conversation}`);
  } else if (n.modele === "visite") {
    ({ sujet, apercu, pied } = visite(n, corps, piedCompte, site));
  } else if (n.modele === "rappel") {
    const annonce = d.annonce as Annonce;
    const nom = String(d.nom ?? "Une personne");
    sujet = `À rappeler : ${nom} — ${annonce.titre}`;
    apercu = `${nom} attend votre appel (${texteMoment(d.moment as MomentRappel).toLowerCase()}).`;
    corps.p(`**${nom}** attend votre appel au sujet de votre bien « ${annonce.titre} » (réf. ${annonce.reference}) :`)
      .infos([["Téléphone", String(d.telephone ?? "")], ["Quand", texteMoment(d.moment as MomentRappel)], ["Message", d.message ? String(d.message) : null]])
      .p("Appelez ou écrivez sur WhatsApp, puis indiquez « Rappelé » dans votre espace.")
      .bouton("Voir la demande", "/mon-espace?section=rappels");
  } else if (n.modele === "contact") {
    const sujetDemande = SUJETS_CONTACT[d.sujet as SujetContact] ?? SUJETS_CONTACT.autre;
    const nom = String(d.nom ?? "Une personne");
    sujet = `Contact : ${sujetDemande} — ${nom}`;
    apercu = String(d.message ?? "").slice(0, 120);
    corps.p(`**${nom}** a écrit à 360Immo.ci depuis le formulaire Contact :`)
      .infos([["Sujet", sujetDemande], ["E-mail", d.email as string | null], ["Téléphone", d.telephone as string | null],
        ["Annonce", d.reference ? `réf. ${d.reference}` : null]])
      .citation(String(d.message ?? ""))
      .p(d.email ? "Répondez-lui depuis l'Administration (bouton « Répondre ») : la réponse part au nom de 360Immo.ci, jamais de votre adresse personnelle."
        : "Rappelez cette personne, puis marquez la demande comme traitée.")
      .bouton(d.email ? "Répondre depuis l'Administration" : "Voir les demandes de contact", "/admin?section=contact");
    pied = ["Vous recevez cet e-mail parce que vous faites partie de l'équipe 360Immo.ci."];
  } else if (n.modele === "equipe") {
    ({ sujet, apercu } = demandeEquipe(d, corps));
    pied = ["Vous recevez cet e-mail parce que vous faites partie de l'équipe 360Immo.ci."];
  } else if (n.modele === "reponse_contact") {
    const sujetDemande = SUJETS_CONTACT[d.sujet as SujetContact] ?? SUJETS_CONTACT.autre;
    sujet = `Re : ${sujetDemande} — 360Immo.ci`;
    apercu = String(d.reponse ?? "").slice(0, 120);
    corps.libre(String(d.reponse ?? ""))
      .p("L'équipe 360Immo.ci")
      .p(d.recue_le ? `Votre message du ${texteDate(String(d.recue_le))} :` : "Votre message :")
      .citation(String(d.message ?? ""));
    pied = [
      "Vous recevez cet e-mail en réponse au message que vous avez envoyé depuis la page Contact de 360Immo.ci. Pour nous répondre, répondez simplement à cet e-mail.",
      `${lienPied("360Immo.ci", site)}`,
    ];
  } else if (n.modele === "alerte") {
    const alerte = d.alerte as { nom: string; adresse: string; jeton: string; frequence: string };
    const total = Number(d.total);
    const cartes = (d.annonces as (CarteAnnonce & { souhaits?: Souhaits })[]) ?? [];
    sujet = total > 1 ? `${total} nouvelles annonces : ${alerte.nom}` : `Nouvelle annonce : ${alerte.nom}`;
    apercu = cartes.map((c) => c.titre).join(" · ").slice(0, 140);
    corps.p(`${total} nouvelle${s(total)} annonce${s(total)} pour votre alerte **« ${alerte.nom} »** :`);
    // Alerte avec des souhaits : les annonces qui en ont le plus sont en premier
    if (cartes.length > 1 && cartes.some((c) => (c.souhaits?.ok.length ?? 0) + (c.souhaits?.manque.length ?? 0) > 0)) {
      corps.p("Elles ont tout l'essentiel ; celles qui ont le plus de vos souhaits sont en premier.");
    }
    corps.annonces(cartes);
    if (total > cartes.length) corps.p(`… et ${total - cartes.length} autre${s(total - cartes.length)}.`);
    // Annonces Premium qui ont tout l'essentiel de l'alerte (supabase/migrations/…_offres.sql)
    const une = (d.a_la_une as CarteAnnonce[] | undefined) ?? [];
    if (une.length) corps.p("**À la une** — elles aussi ont tout l'essentiel de votre recherche :").annonces(une);
    corps.bouton(total > 1 ? "Voir toutes les annonces" : "Voir les annonces de cette recherche", alerte.adresse);
    desabonnement = `${site}/alertes/arreter?jeton=${alerte.jeton}`;
    pied = [
      `Vous recevez cet e-mail ${alerte.frequence === "hebdomadaire" ? "chaque semaine" : "chaque jour"}, quand il y a de nouvelles annonces, parce que vous avez créé cette alerte sur 360Immo.ci.`,
      `${lienPied("Gérer mes alertes", `${site}/mon-espace?section=alertes`)} · ${lienPied("Arrêter cette alerte", desabonnement)}`,
    ];
  } else if (n.modele === "moderation") {
    const annonce = d.annonce as Annonce & { id: string };
    const bien = `« ${annonce.titre} » (réf. ${annonce.reference})`;
    const corriger = `/publier?annonce=${annonce.id}`;
    if (d.decision === "publiee") {
      sujet = `Votre annonce est en ligne : ${annonce.titre}`;
      apercu = d.reverification ? "Vos changements ont été vérifiés : elle est de nouveau visible." : "Vérifiée par l'équipe, elle est visible pour 90 jours.";
      corps.p(d.reverification
        ? `Vos changements sur l'annonce **${bien}** ont été vérifiés par l'équipe 360Immo.ci : elle est de nouveau en ligne, jusqu'à sa date de fin habituelle.`
        : `Bonne nouvelle : votre annonce **${bien}** a été vérifiée par l'équipe 360Immo.ci. Elle est en ligne pour 90 jours.`)
        .p("Pour plus de visites, partagez-la sur WhatsApp et Facebook depuis Mon Espace → Mes annonces. Vous suivez ses vues et ses contacts dans Mon Espace → Statistiques.")
        .bouton("Voir mon annonce", lienAnnonce(annonce));
    } else {
      const retiree = d.decision === "retiree";
      sujet = retiree ? `Votre annonce a été retirée : ${annonce.titre}` : `Votre annonce n'a pas été publiée : ${annonce.titre}`;
      apercu = String(d.motif ?? "").slice(0, 120);
      corps.p(retiree
        ? `Après vérification, l'équipe 360Immo.ci a retiré votre annonce **${bien}** du site, pour la raison suivante :`
        : `L'équipe 360Immo.ci a vérifié votre annonce **${bien}**, mais ne peut pas la publier en l'état :`)
        .citation(String(d.motif ?? ""));
      if (d.doublon) {
        // Annonce en double : un bien = une seule annonce ; avertissement au 2e refus, suspension ensuite
        const n = Number(d.doublons ?? 1);
        corps.p("Sur 360Immo.ci, **un bien = une seule annonce**. Pour plus de visibilité, modifiez ou renouvelez l'annonce que vous avez déjà publiée pour ce bien, plutôt que d'en créer une nouvelle. Plusieurs logements identiques ? Une seule annonce suffit : indiquez combien sont disponibles (« identiques disponibles », dans les caractéristiques de l'annonce).");
        if (n === 2) corps.p("**Attention :** c'est la 2e annonce en double refusée sur votre compte. À la prochaine, votre compte sera suspendu.");
        else if (n > 2) corps.p(`**Attention :** c'est la ${n}e annonce en double refusée sur votre compte : il peut être suspendu.`);
        corps.bouton("Voir mes annonces", "/mon-espace?section=annonces");
      } else {
        corps.p("Corrigez-la depuis Mon Espace → Mes annonces (bouton « Corriger ») : elle sera vérifiée de nouveau, en général dans la journée.")
          .bouton("Corriger mon annonce", corriger);
      }
    }
  } else if (n.modele === "compte") {
    switch (d.evenement) {
      case "agence_validee":
        sujet = `Votre compte agence est validé : ${d.agence}`;
        apercu = "Vos annonces et votre vitrine portent désormais le nom de l'agence.";
        corps.p(`Bonne nouvelle : l'équipe 360Immo.ci a validé votre compte agence **« ${d.agence} »**.`)
          .p("Vos annonces et votre vitrine portent désormais le nom de l'agence. Pour obtenir le badge « Agence vérifiée » et afficher votre logo, envoyez le RCCM de l'agence depuis Mon Espace → Vérification.")
          .bouton("Faire vérifier mon agence", "/mon-espace?section=verification");
        break;
      case "agence_refusee":
        sujet = "Votre demande de compte agence n'a pas été acceptée";
        apercu = String(d.motif ?? "").slice(0, 120);
        corps.p(`L'équipe 360Immo.ci n'a pas pu valider votre demande de compte agence pour **« ${d.agence} »** :`)
          .citation(String(d.motif ?? ""))
          .p("Vous pouvez la renouveler depuis Mon Espace → Mon profil, avec les informations demandées. Vos annonces restent publiées comme particulier.")
          .bouton("Ouvrir mon profil", "/mon-espace?section=profil");
        break;
      case "suspendu":
        sujet = "Votre compte 360Immo.ci est suspendu";
        apercu = String(d.motif ?? "").slice(0, 120);
        corps.p("L'équipe 360Immo.ci a suspendu votre compte, pour la raison suivante :")
          .citation(String(d.motif ?? ""))
          .p("Vos annonces ne sont plus visibles, et vous ne pouvez plus en publier, écrire aux annonceurs ni demander de visite. Si vous pensez qu'il s'agit d'une erreur, répondez à cet e-mail.");
        break;
      case "reactive":
        sujet = "Votre compte 360Immo.ci est réactivé";
        apercu = "Vous pouvez de nouveau publier et contacter les annonceurs.";
        corps.p("L'équipe 360Immo.ci a réactivé votre compte : vous pouvez de nouveau publier et contacter les annonceurs.")
          .p("Vos annonces retirées restent dans Mon Espace → Mes annonces : corrigez-les si besoin, puis renvoyez-les pour vérification.")
          .bouton("Voir mes annonces", "/mon-espace?section=annonces");
        break;
      case "verification_validee": {
        const quoi = String(d.quoi ?? "");
        sujet = d.type === "identite" ? "Votre identité est vérifiée" : d.type === "agence" ? "Votre agence est vérifiée" : "Votre bien est vérifié";
        apercu = d.type === "bien" ? "Votre annonce affiche le badge « Bien vérifié »." : "Le badge s'affiche sur vos annonces et votre vitrine.";
        corps.p(`Bonne nouvelle : l'équipe 360Immo.ci a vérifié **${quoi}**.`)
          .p(d.type === "identite"
            ? `Le badge « Identité vérifiée » s'affiche sur vos annonces et votre vitrine${d.expire_le ? `, jusqu'au ${dateComplete(String(d.expire_le))} (fin de validité de votre pièce)` : ""} : les visiteurs vous font plus facilement confiance. Si vous changez de nom dans votre profil, il faudra renvoyer votre pièce.`
            : d.type === "agence"
              ? "Le badge « Agence vérifiée » et votre logo s'affichent sur vos annonces, votre vitrine et la page d'accueil, parmi les agences partenaires."
              : "Votre annonce affiche le badge « Bien vérifié », et apparaît quand les visiteurs choisissent « Biens vérifiés » dans la recherche.")
          .p(d.type === "identite"
            ? "Votre pièce reste dans un dossier privé, ouvert seulement par l'équipe en cas de plainte ; elle est supprimée un an après la fermeture de votre compte."
            : "Vos documents ont été supprimés de nos serveurs : ils ne servaient qu'à la vérification.")
          .bouton("Voir mes vérifications", "/mon-espace?section=verification");
        break;
      }
      case "verification_refusee":
        sujet = "Vérification : des documents à renvoyer";
        apercu = String(d.motif ?? "").slice(0, 120);
        corps.p(`L'équipe 360Immo.ci n'a pas pu vérifier **${String(d.quoi ?? "")}** avec les documents envoyés :`)
          .citation(String(d.motif ?? ""))
          .p("Ces documents ont été supprimés de nos serveurs. Vous pouvez en envoyer de nouveaux depuis Mon Espace → Vérification.")
          .bouton("Renvoyer mes documents", "/mon-espace?section=verification");
        break;
      case "numero_libere":
        sujet = "Votre numéro de téléphone a été retiré de votre compte";
        apercu = String(d.motif ?? "").slice(0, 120);
        corps.p(`L'équipe 360Immo.ci a retiré le numéro **${d.telephone}** de votre compte : un numéro ne sert qu'à un seul compte, et il a été réclamé.`)
          .citation(String(d.motif ?? ""))
          .p("Ajoutez votre propre numéro dans Mon Espace → Mon profil : les visiteurs en ont besoin pour vous contacter. Si c'est une erreur, répondez à cet e-mail.")
          .bouton("Ajouter mon numéro", "/mon-espace?section=profil");
        break;
      default:
        sujet = "Vous faites partie de l'équipe 360Immo.ci";
        apercu = "Vous avez maintenant accès à l'espace Administration.";
        corps.p("Vous avez maintenant accès à l'espace **Administration** de 360Immo.ci : vérifier les annonces avant leur publication, traiter les signalements, valider les agences et gérer les comptes.")
          .bouton("Ouvrir l'espace Administration", "/admin");
    }
    pied = ["Vous recevez cet e-mail parce que vous avez un compte sur 360Immo.ci."];
  } else if (n.modele === "offre") {
    const annonce = d.annonce as Partial<Annonce> | undefined;
    const bien = annonce?.titre ? `**« ${annonce.titre} »** (réf. ${annonce.reference})` : "votre bien";
    if (d.evenement === "premium_fin") {
      const fin = texteDate(String(d.fin));
      sujet = `Votre Premium se termine le ${fin} : ${annonce?.titre}`;
      apercu = "Prolongez-le pour rester au-dessus des annonces ordinaires.";
      corps.p(`Le Premium de votre annonce **« ${annonce?.titre} »** (réf. ${annonce?.reference}) se termine le **${fin}**. Elle redeviendra ensuite une annonce ordinaire, sans badge, avec 20 photos au plus.`)
        .p("Pour la garder au-dessus des annonces ordinaires, prolongez le Premium de 30 jours depuis votre espace (bouton « Faire voir mon annonce »).")
        .bouton("Prolonger le Premium", "/mon-espace?section=annonces");
    } else if (d.evenement === "abonnement_fin") {
      const fin = texteDate(String(d.fin));
      const restantes = Number(d.restantes ?? 0);
      sujet = `Votre abonnement agence se termine le ${fin}`;
      apercu = "Renouvelez-le pour garder vos remontées incluses, vos statistiques détaillées et le suivi des contacts.";
      corps.p(`L'abonnement de **${d.agence}** (${d.offre}) se termine le **${fin}**. Il n'est jamais prélevé automatiquement : pour le garder, renouvelez-le pour un mois depuis votre espace (${formaterPrix(Number(d.prix))} FCFA, ou une autre formule selon vos ${d.annonces_en_ligne} annonces en ligne).`);
      if (restantes > 0) corps.p(`Il vous reste **${restantes} remontée${restantes > 1 ? "s" : ""} incluse${restantes > 1 ? "s" : ""}** à utiliser d'ici là : elles ne se reportent pas sur le mois suivant.`);
      corps.p("Sans renouvellement, vos annonces restent en ligne normalement, avec votre badge, votre logo et votre vitrine ; seuls les remontées incluses, les statistiques détaillées et le suivi des contacts s'arrêtent.")
        .bouton("Renouveler mon abonnement", "/mon-espace?section=abonnement");
    } else if (d.evenement === "visite_demandee") {
      // (à l'équipe)
      sujet = `Bien visité : nouvelle demande — ${annonce?.titre ?? "annonce"}`;
      apercu = `${d.annonceur ?? "Un annonceur"} a payé une visite de son bien : appelez-le pour fixer le rendez-vous.`;
      corps.p(`Un annonceur a payé une visite **« Bien visité »** (${formaterPrix(Number(d.montant))} FCFA). Appelez-le pour fixer le rendez-vous avec un agent, puis notez-le dans l'espace Administration.`)
        .infos([["Annonce", annonce?.titre ? `${annonce.titre} (réf. ${annonce.reference})` : null], ["Commune", d.commune ? String(d.commune) : null],
          ["Annonceur", d.annonceur ? String(d.annonceur) : null], ["Téléphone", d.telephone ? String(d.telephone) : null]])
        .bouton("Ouvrir les biens à visiter", "/admin?section=biens_visites");
    } else if (d.evenement === "visite_planifiee") {
      const quand = texteCreneau(String(d.rendez_vous));
      sujet = `Visite « Bien visité » : rendez-vous le ${quand}`;
      apercu = `L'agent ${d.agent} de 360Immo.ci visitera votre bien.`;
      corps.p(`L'agent **${d.agent}** de 360Immo.ci visitera ${bien} le **${quand}**.`)
        .p("Préparez l'original des papiers du bien (ACD, lettre d'attribution, titre foncier…) et la pièce d'identité du propriétaire ; si vous n'êtes pas le propriétaire, le mandat. L'agent prendra de vraies photos : elles seront ajoutées à votre annonce.")
        .p("Un empêchement ? Répondez à cet e-mail pour changer le rendez-vous.")
        .bouton("Voir mes annonces", "/mon-espace?section=annonces");
    } else if (d.evenement === "visite_faite") {
      const papiers = (d.papiers as string[] | undefined) ?? [];
      sujet = `Votre bien a le badge « Bien visité » : ${annonce?.titre ?? ""}`.trim();
      apercu = "Votre annonce affiche le badge « Bien visité », avec la date de la visite.";
      corps.p(`L'agent de 360Immo.ci a visité ${bien} : votre annonce affiche maintenant le badge **« Bien visité »**, avec la date de la visite. Ses photos ont été ajoutées à votre annonce.`);
      if (papiers.length) corps.infos([["Originaux vus par l'agent", papiers.join(", ")]]);
      if (d.compte_rendu) corps.citation(String(d.compte_rendu));
      corps.p("Le badge reste tant que le bien ne change pas : si vous modifiez son type, son lieu, son adresse ou sa surface, ou si vous supprimez une photo de l'agent, il est retiré.")
        .bouton("Voir mes annonces", "/mon-espace?section=annonces");
    } else if (d.evenement === "visite_impossible") {
      sujet = `La visite de votre bien n'a pas pu se faire : ${annonce?.titre ?? ""}`.trim();
      apercu = String(d.compte_rendu ?? "").slice(0, 120);
      corps.p(`La visite « Bien visité » de ${bien} n'a pas pu se faire, pour la raison suivante :`)
        .citation(String(d.compte_rendu ?? ""))
        .p("Répondez à cet e-mail pour fixer un nouveau rendez-vous, ou pour demander le remboursement.")
        .bouton("Voir mes paiements", "/mon-espace?section=paiements");
    } else {
      const montant = `${formaterPrix(Number(d.montant))} FCFA`;
      sujet = `Reçu de paiement ${d.paiement} — ${d.offre}`;
      apercu = String(d.resultat ?? "").slice(0, 120);
      corps.p(`Merci : votre paiement de **${montant}** a bien été reçu.`)
        .infos([["Offre", String(d.offre)], ["Annonce", annonce?.titre ? `${annonce.titre} (réf. ${annonce.reference})` : null],
          ["Montant", montant], ["Payé par", d.moyen ? String(d.moyen) : null],
          ["Date", d.payee_le ? texteDate(String(d.payee_le)) : null], ["Référence du paiement", String(d.paiement)]])
        .p(String(d.resultat ?? ""))
        .p("Gardez cet e-mail : c'est votre reçu. Une question ? Répondez à cet e-mail en donnant la référence du paiement.")
        .bouton("Voir mes paiements", "/mon-espace?section=paiements");
    }
    pied = [d.evenement === "visite_demandee"
      ? "Vous recevez cet e-mail parce que vous faites partie de l'équipe 360Immo.ci."
      : "Vous recevez cet e-mail parce que vous avez acheté une offre sur 360Immo.ci."];
  } else {
    const annonce = d.annonce as Annonce;
    const fin = texteDate(String(d.expire_le));
    sujet = `Votre annonce expire le ${fin} : renouvelez-la`;
    apercu = `« ${annonce.titre} » ne sera plus visible après le ${fin}.`;
    corps.p(`Votre annonce **« ${annonce.titre} »** (réf. ${annonce.reference}) ne sera plus visible sur 360Immo.ci après le **${fin}**.`)
      .p("Si le bien est toujours disponible, renouvelez-la pour 90 jours en un clic depuis votre espace. S'il est vendu ou loué, indiquez-le : les visiteurs ne vous appelleront plus pour rien.")
      .bouton("Renouveler mon annonce", "/mon-espace?section=annonces");
  }

  const { html, texte } = page(sujet, apercu, corps, pied, site);
  return { a: String(n.email), nom: destinataire, sujet, html, texte, desabonnement, etiquette: n.modele, repondreA };
}

/** Une demande vient d'arriver : à l'équipe, avec un bouton vers l'onglet de l'Administration où la traiter */
function demandeEquipe(d: Record<string, unknown>, corps: Corps): { sujet: string; apercu: string } {
  const annonce = d.annonce as Annonce | null | undefined;
  const bien = annonce ? `${annonce.titre} (réf. ${annonce.reference})` : null;
  const texte = (x: unknown) => (x ? String(x) : null);
  if (d.evenement === "document") {
    const quoi = d.type === "agence" ? "agence" : d.type === "bien" ? "bien" : "identité";
    corps.p(`**${d.nom}** a envoyé des documents à vérifier.`)
      .infos([["Vérification", quoi], ["Agence", texte(d.agence)], ["Annonce", bien]])
      .p("Ouvrez-les depuis l'Administration, puis validez (badge) ou refusez avec un motif : la personne est prévenue par e-mail.")
      .bouton("Voir les documents", "/admin?section=documents");
    return { sujet: `Documents à vérifier (${quoi}) — ${d.nom}`, apercu: `${d.nom} attend votre réponse.` };
  }
  if (d.evenement === "agence") {
    corps.p(`**${d.nom}** demande un compte agence.`)
      .infos([["Agence", texte(d.agence)], ["Téléphone", texte(d.telephone)]])
      .bouton("Voir la demande", "/admin?section=agences");
    return { sujet: `Demande de compte agence — ${d.agence}`, apercu: `${d.nom} attend votre réponse.` };
  }
  if (d.evenement === "signalement") {
    const motif = (MOTIFS_SIGNALEMENT[d.motif as MotifSignalement] ?? MOTIFS_SIGNALEMENT.autre).texte;
    corps.p("Un visiteur a signalé une annonce en ligne :").infos([["Annonce", bien], ["Raison", motif]]);
    if (d.message) corps.citation(String(d.message));
    corps.bouton("Voir le signalement", "/admin?section=signalements");
    return { sujet: `Annonce signalée — ${annonce?.titre ?? ""}`, apercu: motif };
  }
  const unite = uniteLoyer(d.loyer_par as Parameters<typeof uniteLoyer>[0]);
  const changee = d.reverification === true;
  corps.p(changee
    ? `**${d.annonceur}** a beaucoup modifié une annonce déjà en ligne : elle attend votre accord pour y revenir.`
    : `**${d.annonceur}** a envoyé une annonce : elle attend votre accord pour être publiée.`)
    .infos([["Annonce", bien], ["Commune", texte(d.commune)], ["Prix", `${formaterPrix(Number(d.prix))} FCFA${unite ? ` / ${unite}` : ""}`],
      ["Agence", texte(d.agence)]])
    .bouton("Vérifier l'annonce", "/admin?section=verifier");
  return {
    sujet: `${changee ? "Annonce modifiée à vérifier" : "Annonce à vérifier"} — ${annonce?.titre ?? ""}`,
    apercu: `${d.annonceur} attend votre réponse.`,
  };
}

/** Demande de visite et réponses : à l'annonceur, ou au visiteur (avec ou sans compte) */
function visite(n: NotificationAEnvoyer, corps: Corps, piedCompte: string[], site: string) {
  const d = n.donnees;
  const annonce = d.annonce as Annonce;
  const creneau = texteCreneau(String(d.creneau));
  const propose = d.creneau_propose ? texteCreneau(String(d.creneau_propose)) : null;
  const avecCompte = d.avec_compte === true;
  const bien = `« ${annonce.titre} » (réf. ${annonce.reference})`;
  const reponse = (qui: string) => {
    if (d.reponse) corps.p(`${qui} :`).citation(String(d.reponse));
  };
  const visites = "/mon-espace?section=visites";
  let sujet: string, apercu: string, pied = piedCompte;

  if (d.pour === "annonceur") {
    const nom = String(d.nom ?? "Un visiteur");
    switch (d.evenement) {
      case "demandee":
        sujet = `Demande de visite le ${creneau} — ${annonce.titre}`;
        apercu = `${nom} souhaite visiter votre bien.`;
        corps.p(`**${nom}** souhaite visiter votre bien ${bien} :`)
          .infos([["Quand", creneau], ["Téléphone", String(d.telephone ?? "")], ["Message", d.message ? String(d.message) : null]])
          .p(avecCompte
            ? "Confirmez, proposez un autre créneau ou refusez depuis votre espace : la réponse lui arrivera aussitôt."
            : `${nom} n'a pas de compte : appelez ou écrivez sur WhatsApp au ${d.telephone} pour lui répondre, puis notez votre réponse dans votre espace.`)
          .bouton("Répondre à la demande", visites);
        break;
      case "acceptee":
        sujet = `Visite confirmée le ${creneau} — ${annonce.titre}`;
        apercu = `${nom} a accepté le créneau que vous avez proposé.`;
        corps.p(`**${nom}** a accepté le créneau que vous avez proposé : la visite de votre bien ${bien} est confirmée le **${creneau}**.`)
          .infos([["Téléphone", String(d.telephone ?? "")]])
          .bouton("Voir mes visites", visites);
        break;
      default: // annulee
        sujet = `Visite annulée — ${annonce.titre}`;
        apercu = `${nom} a annulé sa visite du ${creneau}.`;
        corps.p(`**${nom}** a annulé sa visite du **${creneau}** pour votre bien ${bien}.`);
        reponse("Son explication");
        corps.bouton("Voir mes visites", visites);
    }
  } else {
    const annonceur = String(d.annonceur ?? "L'annonceur");
    const suite = avecCompte ? visites : lienAnnonce(annonce);
    const texteSuite = avecCompte ? "Voir ma demande" : "Revoir l'annonce";
    switch (d.evenement) {
      case "confirmee":
        sujet = `Visite confirmée le ${creneau} — ${annonce.titre}`;
        apercu = `${annonceur} vous attend le ${creneau}.`;
        corps.p(`Bonne nouvelle : **${annonceur}** a confirmé votre visite du bien ${bien} le **${creneau}**.`);
        reponse("Son message");
        corps.p("Ne versez jamais d'argent avant d'avoir visité le bien et vérifié les documents.").bouton(texteSuite, suite);
        break;
      case "proposee":
        sujet = `Autre créneau proposé pour votre visite — ${annonce.titre}`;
        apercu = `${annonceur} vous propose le ${propose}.`;
        corps.p(`**${annonceur}** ne peut pas vous recevoir le ${creneau} et vous propose de visiter le bien ${bien} le **${propose}**.`);
        reponse("Son message");
        if (avecCompte) corps.bouton("Accepter ou annuler", visites);
        else corps.p("Répondez-lui par téléphone ou sur WhatsApp, depuis l'annonce.").bouton("Revoir l'annonce", suite);
        break;
      case "refusee":
        sujet = `Demande de visite refusée — ${annonce.titre}`;
        apercu = `${annonceur} ne peut pas vous recevoir.`;
        corps.p(`**${annonceur}** ne peut pas vous recevoir pour visiter le bien ${bien}.`);
        reponse("Son explication");
        corps.p("D'autres biens vous attendent peut-être :").bouton("Voir les annonces", "/annonces");
        break;
      default: // annulee par l'annonceur
        sujet = `Visite annulée — ${annonce.titre}`;
        apercu = `${annonceur} a annulé la visite du ${creneau}.`;
        corps.p(`**${annonceur}** a annulé la visite du **${creneau}** pour le bien ${bien}.`);
        reponse("Son explication");
        corps.bouton(texteSuite, suite);
    }
    if (!avecCompte) {
      pied = [
        "Vous recevez cet e-mail parce que vous avez demandé une visite sur 360Immo.ci en laissant cette adresse.",
        `${lienPied("360Immo.ci", site)}`,
      ];
    }
  }
  return { sujet, apercu, pied };
}
