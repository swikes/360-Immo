/*
 * Paiement des offres (étape 8a), côté serveur du site : quel « fournisseur » encaisse, et ce qu'il faut pour payer.
 *
 * Réglage dans Vercel : NEXT_PUBLIC_PAIEMENTS = « saspay » (lib/saspay.ts), avec ses clés SASPAY_API_KEY et
 * SASPAY_WEBHOOK_SECRET (DEPANNAGE.md). Sans réglage, les offres ne s'affichent pas sur le site.
 * « simulation » : paiement imité pour les essais (tests automatiques, ordinateur) ; jamais sur Vercel, où un
 * paiement simulé donnerait une offre gratuite sur la vraie base.
 */

import { createClient } from "@supabase/supabase-js";
import { mettreAJour, ouvrirPage, reglagesSasPay, type ReglagesSasPay, type Rpc, type Statut } from "./saspay";

export type Fournisseur = "simulation" | "saspay";
type Reglage = { nom: "simulation" } | { nom: "saspay"; saspay: ReglagesSasPay } | { nom: null; raison: string };

// (NEXT_PUBLIC_… est écrit dans le site au moment de sa fabrication : il faut le nommer tel quel ; VERCEL est lu au
// moment de l'appel)
const REGLAGES = () => ({
  NEXT_PUBLIC_PAIEMENTS: process.env.NEXT_PUBLIC_PAIEMENTS, VERCEL: process.env.VERCEL,
  SASPAY_API_KEY: process.env.SASPAY_API_KEY, SASPAY_API_URL: process.env.SASPAY_API_URL,
});

/** Le fournisseur réglé, ou la raison pour laquelle le paiement n'est pas possible ici */
export function fournisseurRegle(env: Record<string, string | undefined> = REGLAGES()): Reglage {
  const nom = env.NEXT_PUBLIC_PAIEMENTS?.trim();
  if (!nom) return { nom: null, raison: "Les offres payantes ne sont pas encore ouvertes." };
  if (nom === "simulation") {
    // Vercel pose VERCEL=1 sur ses serveurs (production et aperçus) : la simulation n'y est jamais permise
    if (env.VERCEL) return { nom: null, raison: "Paiement simulé refusé en ligne : réglez l'agrégateur de paiement (DEPANNAGE.md)." };
    return { nom: "simulation" };
  }
  if (nom === "saspay") {
    const saspay = reglagesSasPay(env);
    return saspay.cle === null ? { nom: null, raison: saspay.raison } : { nom: "saspay", saspay };
  }
  return { nom: null, raison: `Agrégateur de paiement « ${nom} » pas encore branché.` };
}

/** Ce qui manque dans les réglages quand les paiements sont ouverts (adresse de contrôle : app/api/sante) */
export function reglagesManquants(env: Record<string, string | undefined>): string[] {
  if (env.NEXT_PUBLIC_PAIEMENTS?.trim() !== "saspay") return [];
  const f = fournisseurRegle(env);
  return [
    ...(f.nom ? [] : [f.raison]),
    ...(env.SASPAY_WEBHOOK_SECRET?.trim() ? [] : ["Secret des avis de SasPay absent dans Vercel (SASPAY_WEBHOOK_SECRET) : les paiements sont confirmés en retard."]),
  ];
}

/** Un paiement tel que la base le présente au serveur (paiement_a_payer) */
export type PaiementAPayer = {
  id: string; reference: string; statut: Statut; montant: number; offre: string;
  nom: string; annonce: { reference?: string; titre?: string }; email: string | null; prenom: string | null; nom_famille: string | null;
  /** page de paiement déjà ouverte chez l'agrégateur, et son adresse */
  session: string | null; session_adresse: string | null; cree_le: string;
};

/** Page de retour après le paiement (réussi, refusé ou abandonné) : Mon Espace → Paiements */
export const adresseRetour = (paiement: string) => `/mon-espace?section=paiements&paiement=${encodeURIComponent(paiement)}`;

/** La base, avec la clé secrète (serveur seulement) ; null si elle n'est pas réglée */
export function rpcServeur(): Rpc | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, cle = process.env.SUPABASE_SECRET_KEY;
  if (!url || !cle) return null;
  const sb = createClient(url, cle, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  return async <T>(fonction: string, args?: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(fonction, args);
    if (error) throw new Error(`${fonction} : ${error.message}`);
    return data as T;
  };
}

/**
 * Adresse où l'annonceur paie. SasPay : toujours la même page pour un même achat (double clic, page rechargée).
 * Simulation : une page du site qui imite celle de l'agrégateur.
 */
export async function adressePaiement(f: Exclude<Reglage, { nom: null }>, p: PaiementAPayer, rpc: Rpc, site: string): Promise<string> {
  if (f.nom === "simulation") return `/paiement/simulation?paiement=${encodeURIComponent(p.id)}`;
  if (p.session_adresse) return p.session_adresse;
  const page = await ouvrirPage(f.saspay, p, site + adresseRetour(p.id));
  return (await rpc<string | null>("noter_session_paiement", { paiement: p.id, session: page.session, adresse: page.adresse })) ?? adresseRetour(p.id);
}

/** Le statut d'un achat, relu chez l'agrégateur s'il n'est pas encore réglé */
export async function statutActuel(f: Exclude<Reglage, { nom: null }>, p: PaiementAPayer, rpc: Rpc): Promise<Statut> {
  if (f.nom !== "saspay" || !p.session || (p.statut !== "en_attente" && p.statut !== "echouee")) return p.statut;
  return (await mettreAJour(f.saspay, p, rpc)).statut;
}
