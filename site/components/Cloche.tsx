"use client";

/*
 * Cloche de la barre du haut : bouton avec un nombre, panneau qui s'ouvre dessous, et avis à l'écran d'une nouveauté (il
 * reste tant qu'on ne l'a pas fermé). Deux usages : les demandes à traiter, pour l'équipe (components/admin/
 * AlertesEquipe.tsx), et les réponses de l'équipe, pour un annonceur (components/compte/AvisCompte.tsx).
 */
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Icone from "./Icone";
import s from "./Cloche.module.css";

export type AvisEcran = {
  titre: string; texte: string | null;
  /** « Voir » mène à cette page ; sans elle, il ouvre la cloche */
  voir?: { href: string; onClick?: () => void };
};

export default function Cloche({ id, titre, etiquette, nombre, avis, urgent = false, vu, children }: {
  id: string; titre: string;
  /** nom du bouton pour les lecteurs d'écran, nombre compris */
  etiquette: string;
  nombre: number;
  avis: AvisEcran | null;
  /** l'avis est annoncé tout de suite par les lecteurs d'écran (sinon : quand ils ont fini leur phrase) */
  urgent?: boolean;
  /** la cloche a été ouverte, ou l'avis fermé ou suivi */
  vu: () => void;
  /** le contenu du panneau ; fermer : à appeler quand un de ses liens est suivi */
  children: (fermer: () => void) => ReactNode;
}) {
  const [ouvert, setOuvert] = useState(false);
  const bloc = useRef<HTMLDivElement>(null);
  const bouton = useRef<HTMLButtonElement>(null);

  // Ouverte : un clic ailleurs ou Échap la referme
  useEffect(() => {
    if (!ouvert) return;
    const ailleurs = (e: PointerEvent) => !bloc.current?.contains(e.target as Node) && setOuvert(false);
    const touche = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOuvert(false);
      bouton.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", ailleurs);
    document.addEventListener("keydown", touche);
    return () => {
      document.removeEventListener("pointerdown", ailleurs);
      document.removeEventListener("keydown", touche);
    };
  }, [ouvert]);

  const ouvrir = () => {
    vu();
    setOuvert(true);
  };

  return (
    <div ref={bloc} className={s.bloc}>
      <button ref={bouton} type="button" className={s.cloche} aria-expanded={ouvert} aria-controls={id}
        aria-label={etiquette} onClick={() => (ouvert ? setOuvert(false) : ouvrir())}>
        <Icone nom="cloche" taille={18} />
        {nombre > 0 && <span className={s.pastille} aria-hidden="true">{nombre > 99 ? "99+" : nombre}</span>}
      </button>

      {ouvert && (
        <section id={id} className={s.panneau} aria-label={titre}>
          <h2 className={s.titre}>{titre}</h2>
          {children(() => setOuvert(false))}
        </section>
      )}

      {!ouvert && avis && (
        <div className={s.avis} role={urgent ? "alert" : "status"}>
          <span className={s.avisIcone}><Icone nom="cloche" taille={18} /></span>
          <p className={s.avisTexte}>
            <strong>{avis.titre}</strong>
            {avis.texte && <span>{avis.texte}</span>}
          </p>
          {avis.voir
            ? (
              <Link className={s.avisVoir} href={avis.voir.href} onClick={() => {
                vu();
                avis.voir?.onClick?.();
              }}>Voir</Link>
            )
            : <button type="button" className={s.avisVoir} onClick={ouvrir}>Voir</button>}
          <button type="button" className={s.avisFermer} aria-label="Fermer l'avis" onClick={vu}>
            <Icone nom="fermer" taille={14} />
          </button>
        </div>
      )}
    </div>
  );
}
