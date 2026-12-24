"use client";

/*
 * Mon Espace → Paiements (offres payantes, lib/offres.ts) : le résultat d'un paiement au retour de la page de
 * paiement (/mon-espace?section=paiements&paiement=…, revérifié auprès de l'agrégateur toutes les 4 secondes pendant
 * une minute s'il est encore en attente), ce qui est payé d'avance (remontées, jours Premium gardés)
 * et l'historique des paiements (reçu de chacun envoyé par e-mail).
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import Icone from "@/components/Icone";
import { messageErreur } from "@/lib/compte";
import { dateComplete, formaterPrix } from "@/lib/format";
import { STATUTS_PAIEMENT, mesOffres, monPaiement, verifierPaiement, type MesOffres, type Paiement } from "@/lib/offres";
import { relancerEmails } from "@/lib/relance-emails";
import f from "./Formulaire.module.css";
import s from "./MesPaiements.module.css";

/** Au retour de la page de paiement : vérifications avant de laisser faire l'avis de l'agrégateur */
const ESSAIS = 15, PAUSE = 4_000;

export default function MesPaiements({ paiement }: { paiement: string | null }) {
  const [offres, setOffres] = useState<MesOffres | null>(null);
  const [retour, setRetour] = useState<Paiement | null>(null);
  const [erreur, setErreur] = useState("");

  const lire = useCallback(() => Promise.all([mesOffres(), paiement ? monPaiement(paiement) : null]), [paiement]);
  const afficher = ([o, p]: [MesOffres, Paiement | null]) => {
    setOffres(o);
    setRetour(p);
  };
  const charger = () => (paiement ? verifierPaiement(paiement) : Promise.resolve()).then(lire).then(afficher, (e) => setErreur(messageErreur(e)));
  useEffect(() => {
    let actif = true;
    lire().then((x) => actif && afficher(x), (e) => actif && setErreur(messageErreur(e)));
    return () => {
      actif = false;
    };
  }, [lire]);
  // Encore en attente au retour : le serveur le relit chez l'agrégateur jusqu'à sa réponse
  const attente = retour?.statut === "en_attente" ? retour.id : null;
  useEffect(() => {
    if (!attente) return;
    let actif = true, essais = 0, minuterie: ReturnType<typeof setTimeout>;
    const verifier = async () => {
      await verifierPaiement(attente);
      const p = await monPaiement(attente).catch(() => null);
      if (!actif) return;
      if (p && p.statut !== "en_attente") lire().then((x) => actif && afficher(x), () => {});
      else if (++essais < ESSAIS) minuterie = setTimeout(verifier, PAUSE);
    };
    void verifier();
    return () => {
      actif = false;
      clearTimeout(minuterie);
    };
  }, [attente, lire]);
  // Paiement reçu : le reçu part tout de suite par e-mail
  useEffect(() => {
    if (retour?.statut === "payee") relancerEmails();
  }, [retour?.statut]);

  if (erreur) return <p className={`${f.message} ${f.messageErreur}`} role="alert">{erreur}</p>;
  if (!offres) return <p className={s.attente}>Chargement de vos paiements…</p>;

  return (
    <div className={s.liste}>
      {retour && <Resultat p={retour} relire={charger} />}

      <section className={s.carte} aria-labelledby="titre-avance">
        <h2 id="titre-avance" className={s.carteTitre}>Payé d&apos;avance</h2>
        {offres.remontees === 0 && offres.jours_premium === 0 && !offres.abonnement?.en_cours ? (
          <p className={s.texte}>Rien pour l&apos;instant. Un pack de remontées ou des jours Premium gardés apparaîtront ici.</p>
        ) : (
          <ul className={s.avance}>
            {offres.abonnement?.en_cours && (
              <li>
                <Icone nom="etoile" taille={16} />
                <span>
                  <strong>Abonnement agence</strong> ({offres.abonnement.en_cours.nom}) jusqu&apos;au {dateComplete(offres.abonnement.en_cours.fin)} :{" "}
                  {offres.abonnement.en_cours.incluses - offres.abonnement.en_cours.utilisees} remontée(s) incluse(s) à utiliser
                </span>
              </li>
            )}
            {offres.remontees > 0 && (
              <li>
                <Icone nom="monter" taille={16} />
                <span>
                  <strong>{offres.remontees} remontée{offres.remontees > 1 ? "s" : ""}</strong> à utiliser
                  {offres.remontees_fin ? ` avant le ${dateComplete(offres.remontees_fin)}` : ""} (Mes annonces → « Faire voir mon annonce »)
                </span>
              </li>
            )}
            {offres.jours_premium > 0 && (
              <li>
                <Icone nom="etoile" taille={16} />
                <span>
                  <strong>{offres.jours_premium} jour{offres.jours_premium > 1 ? "s" : ""} Premium</strong> gardés, à mettre sur une
                  autre de vos annonces en ligne
                </span>
              </li>
            )}
          </ul>
        )}
        <Link href="/mon-espace?section=annonces" className={s.lien} onClick={() => window.scrollTo(0, 0)}>Voir mes annonces</Link>
      </section>

      <section className={s.carte} aria-labelledby="titre-historique">
        <h2 id="titre-historique" className={s.carteTitre}>Historique</h2>
        {offres.paiements.length === 0 ? (
          <p className={s.texte}>
            Aucun paiement. Découvrez <Link href="/offres" className={s.lien}>nos offres</Link> pour faire voir vos annonces.
          </p>
        ) : (
          <ul className={s.paiements}>
            {offres.paiements.map((p) => (
              <li key={p.id} className={s.paiement}>
                <div className={s.paiementHaut}>
                  <span className={s.nom}>{p.nom}</span>
                  <span className={s.montant}>{formaterPrix(p.montant)} FCFA</span>
                </div>
                <div className={s.meta}>
                  <span className={`${s.statut} ${s[`statut_${p.statut}`]}`}>{STATUTS_PAIEMENT[p.statut]}</span>
                  <span>{dateComplete(p.payee_le ?? p.cree_le)}</span>
                  {p.annonce?.titre && <span>· {p.annonce.titre}</span>}
                  <span className={s.reference}>· {p.reference}</span>
                </div>
                {p.statut === "payee" && p.resultat && <p className={s.resultat}>{p.resultat}</p>}
                {p.statut === "echouee" && p.erreur && <p className={s.resultat}>{p.erreur}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Ce qui s'est passé pour le paiement d'où l'on revient */
function Resultat({ p, relire }: { p: Paiement; relire: () => void }) {
  if (p.statut === "payee" || p.statut === "remboursee") {
    return (
      <p className={`${f.message} ${f.messageSucces}`} role="status">
        <Icone nom="valide" taille={16} />
        <span>
          <strong>Paiement reçu : {formaterPrix(p.montant)} FCFA</strong> ({p.nom}). {p.resultat} Le reçu vous est envoyé par e-mail.
        </span>
      </p>
    );
  }
  if (p.statut === "echouee") {
    return (
      <p className={`${f.message} ${f.messageErreur}`} role="alert">
        <Icone nom="cadenas" taille={16} />
        <span>
          <strong>Le paiement n&apos;a pas abouti</strong>{p.erreur ? ` (${p.erreur})` : ""} : rien n&apos;a été débité ni changé.
          Vous pouvez réessayer depuis Mes annonces.
        </span>
      </p>
    );
  }
  return (
    <p className={`${f.message} ${f.messageInfo}`} role="status">
      <Icone nom="horloge" taille={16} />
      <span>
        Paiement en attente de confirmation par l&apos;opérateur. Validez-le sur votre téléphone si ce n&apos;est pas fait.{" "}
        <button type="button" className={s.lienBouton} onClick={relire}>Actualiser</button>
      </span>
    </p>
  );
}
