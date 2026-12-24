"use client";

/*
 * Alertes de l'équipe 360Immo.ci sur le site : ce qui attend (annonces et documents à vérifier, signalements, messages,
 * comptes agence, visites « Bien visité ») et les dernières demandes, donnés par la base à un compte de l'équipe qui a
 * saisi son code (compteurs() : supabase/migrations/…_alertes_equipe.sql). Relevé toutes les 10 secondes par la barre du
 * haut (lib/messages.ts), affiché par la cloche (components/admin/AlertesEquipe.tsx). L'e-mail part de son côté.
 */
import { useSyncExternalStore } from "react";
import type { NomIcone } from "@/components/Icone";

export type GenreDemande = "annonce" | "signalement" | "document" | "contact" | "agence" | "visite";
export type DemandeEquipe = { genre: GenreDemande; titre: string; detail: string | null; le: string };
type Nombres = { a_verifier: number; signalees: number; documents: number; contacts: number; demandes_agence: number; biens_a_visiter: number };
export type Equipe = Nombres & { dernieres: DemandeEquipe[] };

/** Chaque genre de demande : son nombre, l'onglet de l'Administration où la traiter, son nom */
export const GENRES: Record<GenreDemande, { nombre: keyof Nombres; section: string; icone: NomIcone; une: string; plusieurs: string }> = {
  annonce: { nombre: "a_verifier", section: "verifier", icone: "maison", une: "annonce à vérifier", plusieurs: "annonces à vérifier" },
  document: { nombre: "documents", section: "documents", icone: "document", une: "demande de vérification", plusieurs: "demandes de vérification" },
  agence: { nombre: "demandes_agence", section: "agences", icone: "personne", une: "demande de compte agence", plusieurs: "demandes de compte agence" },
  signalement: { nombre: "signalees", section: "signalements", icone: "bouclier", une: "annonce signalée", plusieurs: "annonces signalées" },
  contact: { nombre: "contacts", section: "contact", icone: "message", une: "message reçu", plusieurs: "messages reçus" },
  visite: { nombre: "biens_a_visiter", section: "biens_visites", icone: "calendrier", une: "bien à visiter", plusieurs: "biens à visiter" },
};
export const LISTE_GENRES = Object.keys(GENRES) as GenreDemande[];
export const totalEquipe = (e: Equipe) => LISTE_GENRES.reduce((n, g) => n + e[GENRES[g].nombre], 0);
export const cleDemande = (d: DemandeEquipe) => `${d.genre}|${d.le}|${d.titre}`;

// ── État partagé ──
/** equipe : null si le compte n'est pas de l'équipe ; nouvelles : arrivées depuis le dernier relevé, pas encore vues */
type Etat = { equipe: Equipe | null; nouvelles: DemandeEquipe[]; son: boolean };
const DERNIERE = "360-immo-equipe-derniere", SON = "360-immo-equipe-son";
const DEPART: Etat = { equipe: null, nouvelles: [], son: true };
let etat: Etat = DEPART;
/** date de la demande la plus récente déjà annoncée dans cet onglet (null : pas encore de relevé) */
let connue: number | null = null;
const abonnes = new Set<() => void>();
const publier = (suite: Partial<Etat>) => {
  etat = { ...etat, ...suite };
  abonnes.forEach((f) => f());
};

const lire = (cle: string): string | null => {
  try {
    return localStorage.getItem(cle);
  } catch {
    return null; // navigation privée
  }
};
const garder = (cle: string, valeur: string) => {
  try {
    localStorage.setItem(cle, valeur);
  } catch {
    // navigation privée : rien à retenir
  }
};

export const equipeSuivie = () => etat.equipe !== null;

/** Un relevé vient d'arriver : repère les nouvelles demandes, et sonne (un seul onglet à la fois) */
export function recevoirEquipe(equipe: Equipe | null) {
  if (!equipe) {
    connue = null;
    if (etat.equipe) publier({ equipe: null, nouvelles: [] });
    return;
  }
  const quand = (d: DemandeEquipe) => Date.parse(d.le) || 0;
  const derniere = Math.max(0, ...equipe.dernieres.map(quand));
  const gardee = lire(DERNIERE);
  // Première fois sur cet appareil : ce qui attend déjà est dans la cloche, sans avis à l'écran
  connue ??= gardee === null ? derniere : Number(gardee) || 0;
  const seuil = connue;
  const arrivees = equipe.dernieres.filter((d) => quand(d) > seuil);
  const presentes = new Set(equipe.dernieres.map(cleDemande));
  const nouvelles = [...arrivees, ...etat.nouvelles.filter((d) => presentes.has(cleDemande(d)))]; // déjà traitées : retirées
  if (arrivees.length && derniere > (Number(gardee) || 0)) sonner();
  connue = Math.max(connue, derniere);
  if (gardee === null || derniere > (Number(gardee) || 0)) garder(DERNIERE, String(derniere));
  publier({ equipe, nouvelles, son: lire(SON) !== "non" });
}

/** L'avis à l'écran a été fermé, ou la cloche ouverte */
export const nouvellesVues = () => {
  if (etat.nouvelles.length) publier({ nouvelles: [] });
};

export function useAlertesEquipe(): Etat {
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

// ── Onglet de l'Administration à ouvrir quand elle est déjà à l'écran (sinon : ?section=… dans l'adresse) ──
const OUVRIR = "360immo:administration";
export const ouvrirSection = (section: string) => window.dispatchEvent(new CustomEvent(OUVRIR, { detail: section }));
export function ecouterSection(f: (section: string) => void): () => void {
  const recu = (e: Event) => f(String((e as CustomEvent).detail));
  window.addEventListener(OUVRIR, recu);
  return () => window.removeEventListener(OUVRIR, recu);
}

// ── Son : deux notes, fabriquées par le navigateur (aucun fichier) ──
let audio: AudioContext | null = null;

/** Les navigateurs n'autorisent le son qu'après un premier clic (ou une touche) dans la page : à appeler à ce moment-là */
export function preparerSon() {
  try {
    audio ??= new AudioContext();
    if (audio.state !== "running") void audio.resume().catch(() => undefined);
  } catch {
    // navigateur sans son : la cloche et l'avis à l'écran suffisent
  }
}

export function reglerSon(son: boolean) {
  garder(SON, son ? "oui" : "non");
  publier({ son });
  if (son) sonner();
}

function sonner() {
  // pas encore de clic dans la page : le son serait joué plus tard, hors de propos
  if (lire(SON) === "non" || audio?.state !== "running") return;
  const debut = audio.currentTime;
  for (const [note, apres] of [[880, 0], [1174.66, 0.18]]) {
    const source = audio.createOscillator(), volume = audio.createGain();
    source.frequency.value = note;
    volume.gain.setValueAtTime(0.0001, debut + apres);
    volume.gain.exponentialRampToValueAtTime(0.25, debut + apres + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, debut + apres + 0.5);
    source.connect(volume).connect(audio.destination);
    source.start(debut + apres);
    source.stop(debut + apres + 0.55);
  }
}
