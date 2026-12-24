/*
 * Payer une offre (lib/offres.ts) : le navigateur a commencé le paiement dans la base (commencer_paiement) ; le
 * serveur le présente à l'agrégateur (lib/paiements-serveur.ts) et renvoie l'adresse où payer. Un paiement déjà
 * traité renvoie directement à Mon Espace → Paiements.
 */
import { adressePaiement, adresseRetour, fournisseurRegle, rpcServeur, type PaiementAPayer } from "@/lib/paiements-serveur";
import { ADRESSE_SITE } from "@/lib/site";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const INDISPONIBLE = "Le paiement ne peut pas commencer pour l'instant. Réessayez dans un moment.";

export async function POST(requete: Request) {
  const fournisseur = fournisseurRegle();
  if (!fournisseur.nom) {
    console.error("Paiement :", fournisseur.raison);
    return Response.json({ message: INDISPONIBLE }, { status: 503 });
  }
  const rpc = rpcServeur();
  if (!rpc) return Response.json({ message: INDISPONIBLE }, { status: 503 });
  const corps = (await requete.json().catch(() => null)) as { paiement?: unknown } | null;
  const id = corps?.paiement;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ message: "Paiement inconnu." }, { status: 400 });

  try {
    const p = await rpc<PaiementAPayer | null>("paiement_a_payer", { paiement: id, fournisseur: fournisseur.nom });
    if (!p) return Response.json({ message: "Paiement inconnu." }, { status: 404 });
    if (p.statut !== "en_attente") return Response.json({ url: adresseRetour(p.id) });
    return Response.json({ url: await adressePaiement(fournisseur, p, rpc, ADRESSE_SITE) });
  } catch (e) {
    console.error("Paiement :", e instanceof Error ? e.message : e);
    return Response.json({ message: INDISPONIBLE }, { status: 502 });
  }
}
