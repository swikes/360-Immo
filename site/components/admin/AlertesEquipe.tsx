"use client";

/*
 * Cloche de l'équipe dans la barre du haut (toutes les pages), seulement pour un compte de l'équipe qui a donné son code :
 *   - le nombre de demandes à traiter, tenu à jour tout seul (relevé toutes les 10 secondes, lib/alertes-equipe.ts) ;
 *   - à chaque nouvelle demande : un avis à l'écran (il reste tant qu'on ne l'a pas fermé) et un son ;
 *   - ouverte : ce qui attend, par genre, et les 10 dernières demandes ; chaque ligne mène au bon onglet de l'Administration.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Icone from "@/components/Icone";
import {
  GENRES, LISTE_GENRES, cleDemande, nouvellesVues, ouvrirSection, preparerSon, reglerSon, totalEquipe, useAlertesEquipe,
  type DemandeEquipe,
} from "@/lib/alertes-equipe";
import { SUJETS_CONTACT, estSujet } from "@/lib/contact";
import { quand } from "@/lib/messages";
import s from "./AlertesEquipe.module.css";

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
  const [ouvert, setOuvert] = useState(false);
  const bloc = useRef<HTMLDivElement>(null);
  const cloche = useRef<HTMLButtonElement>(null);

  // Les navigateurs n'autorisent le son qu'après un clic ou une touche dans la page
  useEffect(() => {
    document.addEventListener("pointerdown", preparerSon);
    document.addEventListener("keydown", preparerSon);
    return () => {
      document.removeEventListener("pointerdown", preparerSon);
      document.removeEventListener("keydown", preparerSon);
    };
  }, []);

  // Ouverte : un clic ailleurs ou Échap la referme
  useEffect(() => {
    if (!ouvert) return;
    const ailleurs = (e: PointerEvent) => !bloc.current?.contains(e.target as Node) && setOuvert(false);
    const touche = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOuvert(false);
      cloche.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", ailleurs);
    document.addEventListener("keydown", touche);
    return () => {
      document.removeEventListener("pointerdown", ailleurs);
      document.removeEventListener("keydown", touche);
    };
  }, [ouvert]);

  if (!equipe) return null;
  const total = totalEquipe(equipe);
  const ouvrir = () => {
    nouvellesVues();
    setOuvert(true);
  };
  /** Lien vers l'onglet de l'Administration (elle est peut-être déjà à l'écran : lib/alertes-equipe.ts) */
  const versSection = (section: string) => ({
    href: `/admin?section=${section}`,
    onClick: () => {
      nouvellesVues();
      setOuvert(false);
      ouvrirSection(section);
    },
  });
  const memeGenre = nouvelles.length > 0 && nouvelles.every((d) => d.genre === nouvelles[0].genre);

  return (
    <div ref={bloc} className={s.alertes}>
      <button ref={cloche} type="button" className={s.cloche} aria-expanded={ouvert} aria-controls="demandesEquipe"
        aria-label={`Demandes à traiter : ${total || "aucune"}`} onClick={() => (ouvert ? setOuvert(false) : ouvrir())}>
        <Icone nom="cloche" taille={18} />
        {total > 0 && <span className={s.pastille} aria-hidden="true">{total > 99 ? "99+" : total}</span>}
      </button>

      {ouvert && (
        <section id="demandesEquipe" className={s.panneau} aria-label="Demandes à traiter">
          <h2 className={s.titre}>Demandes à traiter</h2>
          {total === 0 && <p className={s.vide}>Rien à traiter pour l&apos;instant. Vous serez prévenu ici dès qu&apos;une demande arrive.</p>}
          {total > 0 && (
            <ul className={s.genres} aria-label="Par genre">
              {LISTE_GENRES.filter((g) => equipe[GENRES[g].nombre] > 0).map((g) => {
                const n = equipe[GENRES[g].nombre];
                return (
                  <li key={g}>
                    <Link className={s.genre} {...versSection(GENRES[g].section)}>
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
                    <Link className={s.demande} {...versSection(GENRES[d.genre].section)}>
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
        </section>
      )}

      {!ouvert && nouvelles.length > 0 && (
        <div className={s.avis} role="alert">
          <span className={s.avisIcone}><Icone nom="cloche" taille={18} /></span>
          <p className={s.avisTexte}>
            <strong>{nouvelles.length === 1 ? `Nouvelle demande : ${GENRES[nouvelles[0].genre].une}`
              : `${nouvelles.length} nouvelles demandes${memeGenre ? ` : ${GENRES[nouvelles[0].genre].plusieurs}` : ""}`}</strong>
            <span>{nouvelles[0].titre}{nouvelles.length > 1 && "…"}</span>
          </p>
          {memeGenre
            ? <Link className={s.avisVoir} {...versSection(GENRES[nouvelles[0].genre].section)}>Voir</Link>
            : <button type="button" className={s.avisVoir} onClick={ouvrir}>Voir</button>}
          <button type="button" className={s.avisFermer} aria-label="Fermer l'avis" onClick={() => nouvellesVues()}>
            <Icone nom="fermer" taille={14} />
          </button>
        </div>
      )}
    </div>
  );
}
