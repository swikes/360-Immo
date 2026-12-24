"use client";

/*
 * Réponses de l'équipe 360Immo.ci au compte connecté, sur le site : annonce mise en ligne, refusée ou retirée, documents
 * vérifiés ou à renvoyer, compte agence, suspension, numéro retiré (avis_compte : supabase/migrations/…_avis_compte.sql).
 * Relevées avec les autres compteurs de la barre du haut (lib/messages.ts), affichées par la cloche de l'annonceur
 * (components/compte/AvisCompte.tsx). « Vu » est retenu par la base : le même sur le téléphone et sur l'ordinateur.
 * L'e-mail part de son côté.
 */
import { useSyncExternalStore } from "react";
import { lienAnnonce } from "./annonces-en-ligne";
import { supabase } from "./supabase";

export type GenreAvis = "annonce_publiee" | "annonce_refusee" | "annonce_retiree" | "verification_validee" | "verification_refusee"
  | "agence_validee" | "agence_refusee" | "compte_suspendu" | "compte_reactive" | "numero_libere";
export type Avis = {
  genre: GenreAvis;
  /** l'annonce, l'agence ou l'identité concernée */
  titre: string | null;
  /** le motif, ou une précision */
  detail: string | null;
  /** null si l'annonce a été supprimée depuis */
  annonce: { id: string; titre: string; reference: string; en_ligne: boolean; a_corriger: boolean } | null;
  le: string;
  nouveau: boolean;
};

export const TEXTES_AVIS: Record<GenreAvis, string> = {
  annonce_publiee: "Votre annonce est en ligne",
  annonce_refusee: "Votre annonce est à corriger",
  annonce_retiree: "Votre annonce a été retirée",
  verification_validee: "Vérification réussie",
  verification_refusee: "Des documents sont à renvoyer",
  agence_validee: "Votre compte agence est validé",
  agence_refusee: "Votre demande de compte agence est refusée",
  compte_suspendu: "Votre compte est suspendu",
  compte_reactive: "Votre compte est réactivé",
  numero_libere: "Votre numéro a été retiré de votre compte",
};

/** Où mène une réponse : la fiche en ligne, la correction de l'annonce, ou une rubrique de Mon Espace (section) */
export function suiteAvis(a: Avis): { href: string; section?: string } {
  if (a.genre === "annonce_publiee" && a.annonce?.en_ligne) return { href: lienAnnonce(a.annonce) };
  if (a.genre !== "annonce_publiee" && a.annonce?.a_corriger) return { href: `/publier?annonce=${a.annonce.id}` };
  const section = a.genre.startsWith("verification_") || a.genre === "agence_validee" ? "verification"
    : a.genre === "agence_refusee" || a.genre === "numero_libere" ? "profil" : "annonces";
  return { href: `/mon-espace?section=${section}`, section };
}

// ── État partagé ──
type Etat = { avis: Avis[]; nouveaux: Avis[] };
const DEPART: Etat = { avis: [], nouveaux: [] };
let etat: Etat = DEPART;
/** date de la réponse la plus récente au dernier relevé (null : pas encore de relevé pour ce compte) */
let connue: string | null = null;
/** déjà vu dans cet onglet jusqu'à cette date : un relevé parti juste avant ne fait pas revenir l'avis */
let vuJusque = 0;
const abonnes = new Set<() => void>();
const publier = (suite: Etat) => {
  etat = suite;
  abonnes.forEach((f) => f());
};

const ARRIVEE = "360immo:avis", RUBRIQUE = "360immo:mon-espace";

/** Un relevé vient d'arriver (null : personne n'est connecté) */
export function recevoirAvis(avis: Avis[] | null) {
  if (!avis) {
    connue = null;
    vuJusque = 0;
    if (etat !== DEPART) publier(DEPART);
    return;
  }
  const derniere = avis.at(0)?.le ?? "";
  const arrivee = connue !== null && derniere !== "" && derniere !== connue;
  connue = derniere;
  publier({ avis, nouveaux: avis.filter((a) => a.nouveau && Date.parse(a.le) > vuJusque) });
  if (arrivee) window.dispatchEvent(new Event(ARRIVEE));
}

/** Cloche ouverte, avis fermé ou suivi : la base le retient, jusqu'à la réponse la plus récente affichée */
export function avisVus() {
  const derniere = etat.nouveaux.at(0)?.le;
  if (!derniere) return;
  vuJusque = Date.parse(derniere);
  publier({ ...etat, nouveaux: [] });
  // sans réponse (réseau coupé), l'avis reviendra à la prochaine visite : rien n'est perdu
  void supabase()?.rpc("marquer_avis_vus", { jusqu_au: derniere }).then(() => undefined, () => undefined);
}

export function useAvisCompte(): Etat {
  return useSyncExternalStore(
    (f) => {
      abonnes.add(f);
      return () => {
        abonnes.delete(f);
      };
    },
    () => etat,
    () => DEPART,
  );
}

const ecouter = (nom: string, f: (detail: string) => void) => {
  const recu = (e: Event) => f(String((e as CustomEvent).detail ?? ""));
  window.addEventListener(nom, recu);
  return () => window.removeEventListener(nom, recu);
};
/** Une réponse arrive pendant que la page est ouverte : Mes annonces et Vérification se remettent à jour */
export const ecouterAvis = (f: () => void) => ecouter(ARRIVEE, () => f());
/** Rubrique de Mon Espace à ouvrir quand il est déjà à l'écran (sinon : ?section=… dans l'adresse) */
export const ouvrirRubrique = (section: string) => window.dispatchEvent(new CustomEvent(RUBRIQUE, { detail: section }));
export const ecouterRubrique = (f: (section: string) => void) => ecouter(RUBRIQUE, f);
