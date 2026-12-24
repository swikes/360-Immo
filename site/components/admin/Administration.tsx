"use client";

/*
 * Espace Administration (/admin), réservé à l'équipe 360Immo.ci (compte « admin ») :
 *   Tableau de bord   annonces à vérifier, signalées, en ligne… ; comptes ; activité des 7 derniers jours
 *   Audience          fréquentation, origine des visiteurs, gestes, classements, recherches, demande et offre (Audience.tsx)
 *   À vérifier        chaque annonce envoyée (photos, détails, contact, compte de l'auteur) : Publier, ou Refuser
 *                     avec un motif que l'annonceur lit (AVerifier.tsx)
 *   Signalements      annonces signalées par les visiteurs : retirer avec un motif, ou classer (Signalements.tsx)
 *   Documents         demandes de vérification (identité, agence, bien) : ouvrir les documents, valider (badge) ou refuser
 *                     avec un motif ; les documents sont ensuite supprimés (Documents.tsx)
 *   Agences           demandes d'agence (valider, refuser), agences (modifier, badge « Vérifiée ») (Agences.tsx)
 *   Comptes           chercher un compte ; suspendre avec un motif, réactiver (Comptes.tsx)
 *   Équipe            les administrateurs ; donner ou retirer l'accès (jamais le sien) (Equipe.tsx)
 *   Contact           messages du formulaire Contact : répondre, marquer comme traités (Contacts.tsx)
 *   Blog              les articles du Guide & Blog : écrire, prévisualiser, publier, retirer (Blog.tsx)
 *   Pages du site     à propos, aide, devenir partenaire, pages légales : écrire, publier (PagesSite.tsx)
 *   Paiements         offres payantes (si le paiement est ouvert) : encaissé, paiements, remboursements notés (Paiements.tsx)
 *   Biens visités     visites « Bien visité » payées : rendez-vous, photos de l'agent, badge (BiensVisites.tsx)
 *   Journal           les dernières décisions et actions de l'équipe
 * L'onglet ouvert peut venir de l'adresse (/admin?section=contact : lien des e-mails de l'équipe), ou de la cloche de la
 * barre du haut (AlertesEquipe.tsx) ; les nombres des onglets suivent la cloche, sans recharger la page.
 * Sans compte : connexion, puis retour ici. Un autre compte voit « Espace réservé à l'équipe ».
 * La base vérifie elle-même chaque action (supabase/migrations/…_moderation.sql).
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useState } from "react";
import Icone, { type NomIcone } from "@/components/Icone";
import { ecouterSection, useAlertesEquipe } from "@/lib/alertes-equipe";
import { DECISIONS, journalAdmin, tableauAdmin, type LigneJournal, type Tableau } from "@/lib/admin";
import { lireProfil, messageErreur, useCompte } from "@/lib/compte";
import { formaterPrix } from "@/lib/format";
import { rafraichirNonLus } from "@/lib/messages";
import Agences from "./Agences";
import AVerifier from "./AVerifier";
import Audience from "./Audience";
import BiensVisites from "./BiensVisites";
import Blog from "./Blog";
import Comptes from "./Comptes";
import Contacts from "./Contacts";
import Documents from "./Documents";
import DoubleAuthentification from "./DoubleAuthentification";
import Equipe from "./Equipe";
import { dateHeure } from "./outils";
import PagesSite from "./PagesSite";
import Paiements from "./Paiements";
import { PAIEMENTS_OUVERTS } from "@/lib/offres";
import Signalements from "./Signalements";
import s from "./Admin.module.css";

const SECTIONS = ["tableau", "audience", "verifier", "signalements", "documents", "contact", "agences", "comptes", "equipe", "blog", "pages",
  "paiements", "biens_visites", "journal"] as const;
type Section = (typeof SECTIONS)[number];

const sectionConnue = (x: string | null) => SECTIONS.find((y) => y === x);

/** Onglet demandé dans l'adresse (?section=…), sinon « À vérifier » ; l'espace ne s'affiche que dans le navigateur */
function sectionDeDepart(): Section {
  return sectionConnue(new URLSearchParams(window.location.search).get("section")) ?? "verifier";
}

export default function Administration() {
  const { etat, utilisateur } = useCompte();
  const router = useRouter();
  const [role, setRole] = useState<string | null>(null);
  const [erreur, setErreur] = useState("");

  useEffect(() => {
    if (etat === "anonyme") router.replace("/connexion?suite=/admin");
  }, [etat, router]);

  const id = utilisateur?.id;
  useEffect(() => {
    if (!id) return;
    let actif = true;
    lireProfil(id).then((p) => actif && setRole(p.role), (e) => actif && setErreur(messageErreur(e)));
    return () => {
      actif = false;
    };
  }, [id]);

  if (erreur) {
    return <Cadre><p className={s.erreur} role="alert">Votre compte n&apos;a pas pu être vérifié : {erreur}</p></Cadre>;
  }
  if (etat !== "connecte" || !role) return <Cadre><p className={s.attente}>Chargement…</p></Cadre>;
  if (role !== "admin") {
    return (
      <Cadre>
        <div className={s.refuse}>
          <Icone nom="cadenas" taille={30} />
          <h1 className={s.titre}>Espace réservé à l&apos;équipe 360Immo.ci</h1>
          <p>Cette page sert à vérifier les annonces avant leur publication. Votre compte n&apos;y a pas accès.</p>
          <Link href="/mon-espace" className={s.boutonPlein}>Retour à mon espace</Link>
        </div>
      </Cadre>
    );
  }
  // la base ne donne les droits de l'équipe qu'avec le code du téléphone (double authentification)
  return <DoubleAuthentification><Espace /></DoubleAuthentification>;
}

function Cadre({ children }: { children: React.ReactNode }) {
  return <div className={s.page}><div className={s.contenu}>{children}</div></div>;
}

function Espace() {
  const [section, setSection] = useState<Section>(sectionDeDepart);
  const [tableau, setTableau] = useState<Tableau | null>(null);
  const [erreur, setErreur] = useState("");

  const relire = useCallback(() => {
    tableauAdmin().then((t) => {
      setTableau(t);
      setErreur("");
    }, (e) => setErreur(messageErreur(e)));
    rafraichirNonLus();
  }, []);
  // Les nombres des onglets : à l'ouverture, puis à chaque demande arrivée ou traitée (relevé de la cloche)
  const { equipe } = useAlertesEquipe();
  const attente = JSON.stringify(equipe);
  useEffect(() => {
    let actif = true;
    tableauAdmin().then((t) => actif && setTableau(t), (e) => actif && setErreur(messageErreur(e)));
    return () => {
      actif = false;
    };
  }, [attente]);

  // Le code vient peut-être d'être saisi : la cloche apparaît tout de suite
  useEffect(() => rafraichirNonLus(), []);

  // La cloche ouvre un onglet, et relit sa liste s'il est déjà ouvert
  const [lecture, setLecture] = useState(0);
  useEffect(() => ecouterSection((x) => {
    const demandee = sectionConnue(x);
    if (!demandee) return;
    setSection(demandee);
    setLecture((n) => n + 1);
  }), []);

  const onglet = (x: Section, texte: string, icone: NomIcone, nombre?: number) => (
    <button type="button" className={`${s.onglet} ${section === x ? s.ongletActif : ""}`} aria-current={section === x ? "page" : undefined}
      onClick={() => setSection(x)}>
      <Icone nom={icone} taille={16} /> {texte}
      {nombre ? <span className={s.pastille}>{nombre}</span> : null}
    </button>
  );

  return (
    <div className={s.page}>
      <div className={s.contenu}>
        <div className={s.entete}>
          <span className={s.surtitre}>Équipe 360Immo.ci</span>
          <h1 className={s.titre}>Administration</h1>
          <p className={s.sousTitre}>Vérifiez les annonces et les documents, traitez les signalements et les messages, validez les agences, gérez les comptes et l&apos;équipe, écrivez les articles et les pages du site.</p>
        </div>
        <nav className={s.onglets} aria-label="Administration">
          {onglet("verifier", "À vérifier", "document", tableau?.a_verifier)}
          {onglet("signalements", "Signalements", "bouclier", tableau?.signalees)}
          {onglet("documents", "Documents", "valide", tableau?.documents)}
          {onglet("contact", "Contact", "message", tableau?.contacts)}
          {onglet("agences", "Agences", "maison", tableau?.demandes_agence)}
          {onglet("comptes", "Comptes", "personne")}
          {onglet("equipe", "Équipe", "cadenas")}
          {onglet("blog", "Blog", "grille")}
          {onglet("pages", "Pages du site", "document")}
          {PAIEMENTS_OUVERTS && onglet("paiements", "Paiements", "argent")}
          {PAIEMENTS_OUVERTS && onglet("biens_visites", "Biens visités", "bouclier", tableau?.biens_a_visiter)}
          {onglet("tableau", "Tableau de bord", "statistiques")}
          {onglet("audience", "Audience", "voir")}
          {onglet("journal", "Journal", "horloge")}
        </nav>
        {erreur && <p className={s.erreur} role="alert">{erreur}</p>}
        <Fragment key={lecture}>
        {section === "tableau" && (tableau ? <TableauDeBord t={tableau} aller={setSection} /> : <p className={s.attente}>Chargement…</p>)}
        {section === "verifier" && <AVerifier relire={relire} />}
        {section === "signalements" && <Signalements relire={relire} />}
        {section === "documents" && <Documents relire={relire} />}
        {section === "agences" && <Agences relire={relire} />}
        {section === "comptes" && <Comptes relire={relire} />}
        {section === "equipe" && <Equipe />}
        {section === "blog" && <Blog />}
        {section === "contact" && <Contacts relire={relire} />}
        {section === "pages" && <PagesSite />}
        {section === "audience" && <Audience />}
        {section === "paiements" && <Paiements />}
        {section === "biens_visites" && <BiensVisites relire={relire} />}
        {section === "journal" && <Journal />}
        </Fragment>
      </div>
    </div>
  );
}

function TableauDeBord({ t, aller }: { t: Tableau; aller: (s: Section) => void }) {
  const n = formaterPrix;
  const tuile = (titre: string, valeur: number, detail?: string, vers?: Section) => (
    <li className={`${s.tuile} ${vers && valeur ? s.tuileAction : ""}`}>
      <span className={s.tuileTitre}>{titre}</span>
      <span className={s.tuileValeur}>{n(valeur)}</span>
      {detail && <span className={s.tuileDetail}>{detail}</span>}
      {vers && valeur > 0 && <button type="button" className={s.lien} onClick={() => aller(vers)}>Traiter <Icone nom="fleche" taille={13} /></button>}
    </li>
  );
  return (
    <div className={s.tableau}>
      <section aria-labelledby="t-annonces">
        <h2 id="t-annonces" className={s.groupeTitre}>Annonces</h2>
        <ul className={s.tuiles}>
          {tuile("À vérifier", t.a_verifier, t.a_reverifier ? `dont ${t.a_reverifier} déjà publiée${t.a_reverifier > 1 ? "s" : ""}, modifiée${t.a_reverifier > 1 ? "s" : ""}` : undefined, "verifier")}
          {tuile("Signalées", t.signalees, "annonces avec des signalements en attente", "signalements")}
          {tuile("En ligne", t.en_ligne)}
          {tuile("Expirées", t.expirees, "pas renouvelées par leur auteur")}
          {tuile("Refusées ou retirées", t.refusees)}
          {tuile("Brouillons", t.brouillons, "pas encore envoyées")}
          {tuile("Biens vérifiés", t.biens_verifies, "en ligne, avec le badge « Bien vérifié »")}
        </ul>
      </section>
      <section aria-labelledby="t-comptes">
        <h2 id="t-comptes" className={s.groupeTitre}>Comptes</h2>
        <ul className={s.tuiles}>
          {tuile("Documents à vérifier", t.documents, "identité, agence ou bien", "documents")}
          {tuile("Demandes de contact", t.contacts, "messages du formulaire Contact", "contact")}
          {tuile("Comptes", t.comptes, t.suspendus ? `dont ${t.suspendus} suspendu${t.suspendus > 1 ? "s" : ""}` : undefined, "comptes")}
          {tuile("Identités vérifiées", t.identites_verifiees)}
          {tuile("Agences", t.agences, `dont ${t.agences_verifiees} vérifiée${t.agences_verifiees > 1 ? "s" : ""}`)}
          {tuile("Demandes d'agence", t.demandes_agence, "à valider", "agences")}
          {tuile("Membres de l'équipe", t.administrateurs, undefined, "equipe")}
        </ul>
      </section>
      <section aria-labelledby="t-semaine">
        <h2 id="t-semaine" className={s.groupeTitre}>Les 7 derniers jours</h2>
        <ul className={s.tuiles}>
          {tuile("Inscriptions", t.semaine.inscriptions)}
          {tuile("Annonces envoyées", t.semaine.annonces)}
          {tuile("Publiées", t.semaine.publiees)}
          {tuile("Refusées ou retirées", t.semaine.refusees)}
          {tuile("Signalements reçus", t.semaine.signalements)}
        </ul>
      </section>
    </div>
  );
}

function Journal() {
  const [lignes, setLignes] = useState<LigneJournal[] | null>(null);
  const [erreur, setErreur] = useState("");
  useEffect(() => {
    let actif = true;
    journalAdmin().then((l) => actif && setLignes(l), (e) => actif && setErreur(messageErreur(e)));
    return () => {
      actif = false;
    };
  }, []);
  if (erreur) return <p className={s.erreur} role="alert">{erreur}</p>;
  if (!lignes) return <p className={s.attente}>Chargement…</p>;
  if (!lignes.length) return <p className={s.vide}>Aucune décision pour l&apos;instant.</p>;
  return (
    <ul className={s.journal} aria-label="Dernières décisions">
      {lignes.map((l, i) => (
        <li key={`${l.le}-${i}`} className={s.ligneJournal}>
          <span className={`${s.decision} ${s[`decision_${l.decision}`]}`}>{DECISIONS[l.decision]}</span>
          <span className={s.journalTexte}>
            <strong>{l.titre}</strong> {l.reference && <span className={s.ref}>réf. {l.reference}</span>}
            {l.motif && <span className={s.motif}>« {l.motif} »</span>}
          </span>
          <span className={s.journalQuand}>{dateHeure(l.le)}{l.par ? ` · ${l.par}` : ""}</span>
        </li>
      ))}
    </ul>
  );
}
