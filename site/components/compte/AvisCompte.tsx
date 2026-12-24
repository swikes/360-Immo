"use client";

/*
 * Cloche de l'annonceur dans la barre du haut (toutes les pages), dès que l'équipe lui a répondu une fois : annonce en
 * ligne, à corriger ou retirée, documents, compte agence… Une nouvelle réponse s'affiche aussi à l'écran, jusqu'à ce qu'il
 * la ferme ou l'ouvre. Les données et les liens : lib/avis-compte.ts.
 */
import Link from "next/link";
import Cloche from "@/components/Cloche";
import s from "@/components/Cloche.module.css";
import { TEXTES_AVIS, avisVus, ouvrirRubrique, suiteAvis, useAvisCompte, type Avis } from "@/lib/avis-compte";
import { quand } from "@/lib/messages";

/** Une réponse de l'équipe avec un motif à lire (refus, retrait, suspension…) */
const AVEC_MOTIF: Avis["genre"][] = ["annonce_refusee", "annonce_retiree", "verification_refusee", "compte_suspendu"];

const lien = (a: Avis, fermer?: () => void) => {
  const { href, section } = suiteAvis(a);
  return {
    href,
    onClick: () => {
      fermer?.();
      if (section) ouvrirRubrique(section);
    },
  };
};

export default function AvisCompte() {
  const { avis, nouveaux } = useAvisCompte();
  if (!avis.length) return null;
  const n = nouveaux.length;
  const ecran = n === 0 ? null
    : n === 1 ? { titre: TEXTES_AVIS[nouveaux[0].genre], texte: nouveaux[0].titre ?? nouveaux[0].detail, voir: lien(nouveaux[0]) }
      : { titre: `${n} nouvelles réponses de l'équipe`, texte: `${TEXTES_AVIS[nouveaux[0].genre]}…` };

  return (
    <Cloche id="avisCompte" titre="Notifications" etiquette={`Notifications : ${n ? `${n} nouvelle${n > 1 ? "s" : ""}` : "aucune nouvelle"}`}
      nombre={n} avis={ecran} vu={avisVus}>
      {(fermer) => (
        <ul className={s.dernieres} aria-label="Réponses de l'équipe 360Immo.ci">
          {avis.map((a) => (
            <li key={`${a.genre}|${a.le}`}>
              <Link className={`${s.demande} ${a.nouveau ? s.nouvelle : ""}`} {...lien(a, fermer)}>
                <span className={s.demandeTitre}>{TEXTES_AVIS[a.genre]}</span>
                {(a.titre || !AVEC_MOTIF.includes(a.genre)) && <span className={s.demandeDetail}>{a.titre ?? a.detail}</span>}
                {a.detail && AVEC_MOTIF.includes(a.genre) && <span className={s.demandeMotif}>Motif : {a.detail}</span>}
                <span className={s.demandeQuand}>{quand(a.le)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Cloche>
  );
}
