/*
 * Avis de SasPay (« webhook »), envoyé quand un paiement change d'état : https://www.360immo.ci/api/paiements/saspay,
 * à déclarer dans le tableau de bord de SasPay (DEPANNAGE.md). La signature est vérifiée sur le corps brut
 * (SASPAY_WEBHOOK_SECRET), puis le paiement est relu chez SasPay avant d'être confirmé (lib/saspay.ts).
 * Une erreur (500) fait renvoyer l'avis par SasPay : 5 essais en 2 heures ; le relevé du matin rattrape le reste.
 * SasPay contrôle cette adresse avant de l'enregistrer : elle répond 200 à un simple contrôle (accueilAvis).
 */
import { after } from "next/server";
import { fournisseurRegle, rpcServeur } from "@/lib/paiements-serveur";
import { accueilAvis, traiterAvis } from "@/lib/saspay";
import { ADRESSE_SITE } from "@/lib/site";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Contrôle de l'adresse (ou visite dans un navigateur) */
export function GET() {
  return Response.json({ message: "Adresse des avis de SasPay." });
}

export async function POST(requete: Request) {
  const brut = await requete.text();
  const accueil = accueilAvis(brut, requete.headers.get("x-webhook-signature"), requete.headers.get("x-webhook-timestamp"), process.env.SASPAY_WEBHOOK_SECRET?.trim());
  if (accueil === "ignorer") return Response.json({ recu: true });
  if (accueil === "refuser") return Response.json({ message: "Signature refusée." }, { status: 403 });
  const fournisseur = fournisseurRegle();
  const rpc = rpcServeur();
  if (accueil === "plus_tard" || fournisseur.nom !== "saspay" || !rpc) return Response.json({ message: "Avis non réglés." }, { status: 503 });

  let avis: unknown;
  try {
    avis = JSON.parse(brut);
  } catch {
    return Response.json({ message: "Avis illisible." }, { status: 400 });
  }
  try {
    const { payes } = await traiterAvis(fournisseur.saspay, avis, rpc);
    // le reçu part tout de suite par e-mail (sinon : l'envoi du matin)
    if (payes) after(() => fetch(`${ADRESSE_SITE}/api/notifications`, { method: "POST" }).then(() => {}, () => {}));
    return Response.json({ recu: true });
  } catch (e) {
    console.error("Avis de SasPay :", e instanceof Error ? e.message : e);
    return Response.json({ message: "À renvoyer." }, { status: 500 });
  }
}
