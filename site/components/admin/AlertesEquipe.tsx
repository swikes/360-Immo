"use client";

/*
 * Cloche de l'équipe dans la barre du haut (toutes les pages), seulement pour un compte de l'équipe qui a donné son code :
 *   - le nombre de demandes à traiter, tenu à jour tout seul (relevé toutes les 10 secondes, lib/alertes-equipe.ts) ;
 *   - à chaque nouvelle demande : un avis à l'écran (il reste tant qu'on ne l'a pas fermé) et un son ;
 *   - ouverte : ce qui attend, par genre, et les 10 dernières demandes ; chaque ligne mène au bon onglet de l'Administration.
 */
import Link from "next/link";
import { useEffect } from "react";
import Cloche from "@/components/Cloche";
import s from "@/components/Cloche.module.css";
import Icone from "@/components/Icone";
import {
  GENRES, LISTE_GENRES, cleDemande, nouvellesVues, ouvrirSection, preparerSon, reglerSon, totalEquipe, useAlertesEquipe,
  type DemandeEquipe,
} from "@/lib/alertes-equipe";
import { SUJETS_CONTACT, estSujet } from "@/lib/contact";
import { quand } from "@/lib/messages";

const majuscule = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** « Identité », « Une question sur le site », « réf. IMM-… » : la précision d'une demande, en clair */
function precision(d: DemandeEquipe): string | null {
  if (!d.detail) return null;
  if (d.genre === "document") return { identite: "identité", agence: "agence", bien: "bien" }[d.detail] ?? d.detail;
  if (d.genre === "contact") return estSujet(d.detail) ? SUJETS_CONTACT[d.detail] : d.detail;
  if (d.genre === "signalement" || d.genre === "visite") return `réf. ${d.detail}`;
  return d.detail;
}

export default function AlertesEquipe() {
  const { equipe, nouvelles, son } = useAlertesEquipe();

  // Les navigateurs n'autorisent le son qu'après un clic ou une touche dans la page
  useEffect(() => {
    document.addEventListener("pointerdown", preparerSon);
    document.addEventListener("keydown", preparerSon);
    return () => {
      document.removeEventListener("pointerdown", preparerSon);
      document.removeEventListener("keydown", preparerSon);
    };
  }, []);

  if (!equipe) return null;
  const total = totalEquipe(equipe);
  /** Lien vers l'onglet de l'Administration (elle est peut-être déjà à l'écran : lib/alertes-equipe.ts) */
  const versSection = (section: string, fermer?: () => void) => ({
    href: `/admin?section=${section}`,
    onClick: () => {
      fermer?.();
      ouvrirSection(section);
    },
  });
  const premiere = nouvelles.at(0);
  const memeGenre = nouvelles.every((d) => d.genre === premiere?.genre);
  const avis = premiere ? {
    titre: nouvelles.length === 1 ? `Nouvelle demande : ${GENRES[premiere.genre].une}`
      : `${nouvelles.length} nouvelles demandes${memeGenre ? ` : ${GENRES[premiere.genre].plusieurs}` : ""}`,
    texte: premiere.titre + (nouvelles.length > 1 ? "…" : ""),
    voir: memeGenre ? versSection(GENRES[premiere.genre].section) : undefined,
  } : null;

  return (
    <Cloche id="demandesEquipe" titre="Demandes à traiter" etiquette={`Demandes à traiter : ${total || "aucune"}`} nombre={total}
      avis={avis} urgent vu={nouvellesVues}>
      {(fermer) => (
        <>
          {total === 0 && <p className={s.vide}>Rien à traiter pour l&apos;instant. Vous serez prévenu ici dès qu&apos;une demande arrive.</p>}
          {total > 0 && (
            <ul className={s.genres} aria-label="Par genre">
              {LISTE_GENRES.filter((g) => equipe[GENRES[g].nombre] > 0).map((g) => {
                const n = equipe[GENRES[g].nombre];
                return (
                  <li key={g}>
                    <Link className={s.genre} {...versSection(GENRES[g].section, fermer)}>
                      <Icone nom={GENRES[g].icone} taille={14} /> <strong>{n}</strong> {n > 1 ? GENRES[g].plusieurs : GENRES[g].une}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
          {equipe.dernieres.length > 0 && (
            <>
              <h3 className={s.sousTitre}>Les dernières arrivées</h3>
              <ul className={s.dernieres} aria-label="Les dernières arrivées">
                {equipe.dernieres.map((d) => (
                  <li key={cleDemande(d)}>
                    <Link className={s.demande} {...versSection(GENRES[d.genre].section, fermer)}>
                      <span className={s.demandeTitre}>{d.titre}</span>
                      <span className={s.demandeDetail}>{[majuscule(GENRES[d.genre].une), precision(d)].filter(Boolean).join(" · ")}</span>
                      <span className={s.demandeQuand}>{quand(d.le)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          <label className={s.son}>
            <input type="checkbox" checked={son} onChange={(e) => reglerSon(e.target.checked)} />
            Jouer un son à chaque nouvelle demande
          </label>
        </>
      )}
    </Cloche>
  );
}
