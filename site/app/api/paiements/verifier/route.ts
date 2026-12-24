/*
 * Au retour de la page de paiement (Mon Espace → Paiements) : le paiement est relu chez l'agrégateur, sans attendre
 * son avis. Renvoie seulement le statut ; c'est l'état relu qui compte, jamais ce que dit le navigateur.
 */
import { fournisseurRegle, rpcServeur, statutActuel, type PaiementAPayer } from "@/lib/paiements-serveur";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const INDISPONIBLE = { message: "Le paiement ne peut pas être vérifié pour l'instant." };
/** Dernière vérification de chaque paiement : une toutes les 2 secondes au plus (l'agrégateur limite les appels) */
const dernieres = new Map<string, number>();

export async function POST(requete: Request) {
  const fournisseur = fournisseurRegle();
  const rpc = rpcServeur();
  if (!fournisseur.nom || !rpc) return Response.json(INDISPONIBLE, { status: 503 });
  const corps = (await requete.json().catch(() => null)) as { paiement?: unknown } | null;
  const id = corps?.paiement;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ message: "Paiement inconnu." }, { status: 400 });

  const maintenant = Date.now();
  if (maintenant - (dernieres.get(id) ?? 0) < 2_000) return Response.json({ message: "Vérification déjà en cours." }, { status: 429 });
  if (dernieres.size > 1_000) dernieres.clear();
  dernieres.set(id, maintenant);

  try {
    const p = await rpc<PaiementAPayer | null>("paiement_a_payer", { paiement: id, fournisseur: fournisseur.nom });
    if (!p) return Response.json({ message: "Paiement inconnu." }, { status: 404 });
    return Response.json({ statut: await statutActuel(fournisseur, p, rpc) });
  } catch (e) {
    console.error("Vérification du paiement :", e instanceof Error ? e.message : e);
    return Response.json(INDISPONIBLE, { status: 502 });
  }
}
