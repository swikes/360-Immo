/*
 * SasPay, l'agrégateur de paiement (Mobile Money et carte), côté serveur du site seulement.
 * Documentation : https://docs.saspay.me (llms.txt, api-reference/openapi.json) ; règles : AGENTS.md à la racine.
 *
 *   1. ouvrirPage       une page de paiement chez SasPay : l'annonceur y choisit son opérateur et valide ;
 *   2. verifierPaiement l'état réel, relu chez SasPay : la seule preuve d'un paiement (ni le retour sur le site, ni un avis) ;
 *   3. mettreAJour      l'état relu va dans la base, qui applique l'offre une seule fois (confirmer_paiement) ;
 *      appelée au retour de l'annonceur (app/api/paiements/verifier), à chaque avis de SasPay (app/api/paiements/saspay)
 *      et chaque matin pour ce qui est resté en attente (app/api/notifications).
 *
 * Attention : chez SasPay, c'est l'ADRESSE appelée qui sépare les essais du vrai argent, pas le nom de la clé : une clé
 * « sk_test_ » envoyée à l'adresse de production débite pour de vrai. L'adresse est donc toujours déduite de la clé, et
 * les essais sont refusés sur Vercel (un paiement d'essai donnerait une vraie offre).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

const ADRESSES = { test: "https://sandbox-api.saspay.me/api/v1", live: "https://api.saspay.me/api/v1" };
/** Une page de paiement reste ouverte 24 heures */
const DUREE_PAGE = 24 * 3_600_000;
/** Un paiement resté en attente plus de 3 jours est clos (s'il finissait par aboutir, il serait encore appliqué) */
const ATTENTE_MAX = 3 * 24 * 3_600_000;
/** Âge maximal d'un avis de SasPay, en secondes : un vieil avis intercepté ne peut pas être renvoyé */
const TOLERANCE_AVIS = 300;

export type ReglagesSasPay = { cle: string; base: string };

/** Clé et adresse de SasPay, ou la raison pour laquelle le paiement n'est pas possible ici */
export function reglagesSasPay(env: Record<string, string | undefined>): ReglagesSasPay | { cle: null; raison: string } {
  const cle = env.SASPAY_API_KEY?.trim();
  const genre = cle?.match(/^sk_(test|live)_\S+$/)?.[1] as "test" | "live" | undefined;
  if (!cle || !genre) return { cle: null, raison: "Clé de SasPay absente ou mal copiée (SASPAY_API_KEY, DEPANNAGE.md)." };
  if (genre === "test" && env.VERCEL) {
    return { cle: null, raison: "Clé d'essai de SasPay refusée en ligne : réglez la clé de production sk_live_ (DEPANNAGE.md)." };
  }
  // SASPAY_API_URL : fausse API des essais sur ordinateur, jamais en ligne ni avec une vraie clé
  const essai = genre === "test" && !env.VERCEL ? env.SASPAY_API_URL?.trim().replace(/\/$/, "") : undefined;
  return { cle, base: essai || ADRESSES[genre] };
}

/** Refus ou panne de SasPay ; statut 0 : pas de réponse (réseau, délai dépassé) */
export class ErreurSasPay extends Error {
  constructor(readonly statut: number, readonly code: string, message: string) {
    super(`SasPay ${statut || "injoignable"}${code ? ` (${code})` : ""} : ${message}`);
    this.name = "ErreurSasPay";
  }
}

const attendre = (ms: number) => new Promise((fin) => setTimeout(fin, ms));

/** Un appel à SasPay ; une lecture est retentée une fois (réseau, panne, trop d'appels), un envoi jamais */
async function appeler<T>(r: ReglagesSasPay, chemin: string, corps?: unknown, essai = 1): Promise<T> {
  const lecture = corps === undefined;
  let reponse: Response;
  try {
    reponse = await fetch(`${r.base}${chemin}`, {
      method: lecture ? "GET" : "POST",
      headers: { Authorization: `Bearer ${r.cle}`, Accept: "application/json", ...(lecture ? {} : { "Content-Type": "application/json" }) },
      body: lecture ? undefined : JSON.stringify(corps),
      cache: "no-store",
      signal: AbortSignal.timeout(lecture ? 6_000 : 12_000),
    });
  } catch (e) {
    if (lecture && essai < 2) return appeler(r, chemin, corps, essai + 1);
    throw new ErreurSasPay(0, "", e instanceof Error ? e.name : "réseau");
  }
  if (lecture && essai < 2 && (reponse.status === 429 || reponse.status >= 500)) {
    const pause = Number(reponse.headers.get("retry-after"));
    await attendre(Math.min(3, pause > 0 ? pause : 1) * 1000);
    return appeler(r, chemin, corps, essai + 1);
  }
  // Toutes les réponses : { success, data, code } ou { success: false, error: { message, code } | { champ: [...] }, code }
  const json = (await reponse.json().catch(() => null)) as { success?: boolean; data?: T; error?: Record<string, unknown> } | null;
  if (!reponse.ok || !json || json.success === false || json.data === undefined || json.data === null) {
    const { code, message } = (json?.error ?? {}) as { code?: unknown; message?: unknown };
    throw new ErreurSasPay(reponse.status, typeof code === "string" ? code : "",
      typeof message === "string" ? message : JSON.stringify(json?.error ?? "réponse illisible").slice(0, 300));
  }
  return json.data;
}

/** Ce qu'il faut pour ouvrir la page de paiement d'un achat (paiement_a_payer) */
export type Achat = { id: string; reference: string; montant: number; nom: string; email: string | null; prenom: string | null; nom_famille: string | null };

/** Ouvre la page de paiement de SasPay. Rien n'est débité tant que l'annonceur n'y a pas payé. */
export async function ouvrirPage(r: ReglagesSasPay, a: Achat, retour: string, maintenant = Date.now()): Promise<{ session: string; adresse: string }> {
  const page = await appeler<{ id?: string; checkout_url?: string }>(r, "/checkout-sessions/", {
    amount: `${a.montant}.00`, // toujours une chaîne décimale
    currency: "XOF",
    country: "CI",
    description: `${a.nom} (${a.reference})`,
    customer_email: a.email,
    customer_name: [a.prenom, a.nom_famille].filter(Boolean).join(" ").trim() || "Annonceur",
    return_url: retour,
    metadata: { paiement: a.id, reference: a.reference },
    // l'annonceur paie exactement le prix affiché ; les frais sont pris sur ce que reçoit 360Immo.ci
    // (il faut l'autoriser dans SasPay : Paramètres → Frais, voir DEPANNAGE.md)
    fee_charge_mode: "DEDUCTED",
    expires_at: new Date(maintenant + DUREE_PAGE).toISOString(),
  });
  if (!page.id || !/^https?:\/\//.test(page.checkout_url ?? "")) throw new ErreurSasPay(201, "", "page de paiement sans adresse");
  return { session: page.id, adresse: page.checkout_url! };
}

export type Statut = "en_attente" | "payee" | "echouee" | "remboursee";
export type PaiementAVerifier = { id: string; reference: string; statut: Statut; montant: number; session: string | null; cree_le: string };
export type Verdict =
  | { etat: "payee"; transaction: string; reference: string; moyen: string | null }
  | { etat: "echouee"; transaction: string | null; raison: string }
  | { etat: "en_attente"; transaction: string | null };

const MOYENS: Record<string, string> = { orange_ci: "Orange Money", mtn_ci: "MTN MoMo", moov_ci: "Moov Money", wave_ci: "Wave" };

/** Le nom de l'opérateur, pour le reçu (facultatif : sans réponse, le reçu part sans) */
async function moyenUtilise(r: ReglagesSasPay, reseau: string | null | undefined): Promise<string | null> {
  if (!reseau) return null;
  try {
    const n = await appeler<{ code?: string; name?: string }>(r, `/networks/${encodeURIComponent(reseau)}/`);
    return MOYENS[n.code ?? ""] ?? n.name ?? null;
  } catch {
    return null;
  }
}

/** L'état réel d'un paiement, relu chez SasPay : payé seulement si la vérification de la transaction dit SUCCESS */
export async function verifierPaiement(r: ReglagesSasPay, p: Pick<PaiementAVerifier, "reference" | "montant" | "session">): Promise<Verdict> {
  if (!p.session) return { etat: "en_attente", transaction: null };
  const page = await appeler<{ status?: string; transaction_id?: string | null }>(r, `/checkout-sessions/${encodeURIComponent(p.session)}/status/`)
    .catch((e) => {
      // page inconnue de SasPay (autre compte, essai) : rien à attendre d'un nouvel appel, l'achat sera clos après 3 jours
      if (e instanceof ErreurSasPay && e.statut === 404) return { status: "INCONNUE", transaction_id: null };
      throw e;
    });
  const transaction = page.transaction_id ?? null;
  if (!transaction) {
    return page.status === "EXPIRED" || page.status === "CANCELLED"
      ? { etat: "echouee", transaction, raison: "Paiement non terminé : la page de paiement a expiré" }
      : { etat: "en_attente", transaction };
  }
  const t = await appeler<{ id?: string; reference?: string; status?: string; currency?: string; requested_amount?: string; network?: string | null }>(
    r, `/payments/${encodeURIComponent(transaction)}/verify/`);
  if (t.status === "FAILED" || t.status === "CANCELLED") return { etat: "echouee", transaction, raison: "Paiement refusé par l'opérateur" };
  if (t.status !== "SUCCESS") return { etat: "en_attente", transaction };
  // Le montant vient de la page ouverte par ce serveur : une différence n'est pas normale, une personne doit regarder
  if (t.currency === "XOF" && Number(t.requested_amount) !== p.montant) {
    console.error(`SasPay : ${p.reference} payé ${t.requested_amount} XOF au lieu de ${p.montant} : offre non donnée, à vérifier.`);
    return { etat: "en_attente", transaction };
  }
  return { etat: "payee", transaction, reference: t.reference ?? transaction, moyen: await moyenUtilise(r, t.network) };
}

/** Une fonction de la base, appelée avec la clé secrète */
export type Rpc = <T>(fonction: string, args?: Record<string, unknown>) => Promise<T>;

/** Relit un paiement chez SasPay et le note dans la base ; renvoie son statut et sa transaction chez SasPay */
export async function mettreAJour(r: ReglagesSasPay, p: PaiementAVerifier, rpc: Rpc, maintenant = Date.now()): Promise<{ statut: Statut; transaction: string | null }> {
  const v = await verifierPaiement(r, p);
  if (v.etat === "payee") {
    const { statut } = await rpc<{ statut: Statut }>("confirmer_paiement", { paiement: p.id, transaction: v.reference, moyen: v.moyen });
    return { statut, transaction: v.transaction };
  }
  const trop = v.etat === "en_attente" && maintenant - Date.parse(p.cree_le) > ATTENTE_MAX;
  if (p.statut === "en_attente" && (v.etat === "echouee" || trop)) {
    const { statut } = await rpc<{ statut: Statut }>("echec_paiement", { paiement: p.id, erreur: v.etat === "echouee" ? v.raison : "Paiement non terminé" });
    return { statut, transaction: v.transaction };
  }
  return { statut: p.statut, transaction: v.transaction };
}

/** Plusieurs paiements, 5 à la fois ; s'arrête quand « assez » le dit, ou si SasPay refuse la clé ou trop d'appels */
async function mettreAJourTous(r: ReglagesSasPay, liste: PaiementAVerifier[], rpc: Rpc, assez: (transaction: string | null) => boolean) {
  const bilan = { payes: 0, echecs: 0, erreurs: 0, trouve: false };
  for (let i = 0; i < liste.length && !bilan.trouve; i += 5) {
    const lot = liste.slice(i, i + 5);
    const resultats = await Promise.allSettled(lot.map((p) => mettreAJour(r, p, rpc)));
    let arret = false;
    resultats.forEach((x, j) => {
      if (x.status === "rejected") {
        bilan.erreurs++;
        console.error(`SasPay, ${lot[j].reference} :`, x.reason instanceof Error ? x.reason.message : x.reason);
        if (x.reason instanceof ErreurSasPay && [401, 403, 429].includes(x.reason.statut)) arret = true;
        return;
      }
      if (x.value.statut === "payee" && lot[j].statut !== "payee") bilan.payes++;
      if (x.value.statut === "echouee" && lot[j].statut !== "echouee") bilan.echecs++;
      if (assez(x.value.transaction)) bilan.trouve = true;
    });
    if (arret) break;
  }
  return bilan;
}

/** Chaque matin : tout ce qui est resté en attente est relu chez SasPay, rien ne reste à moitié */
export async function releverPaiements(r: ReglagesSasPay, rpc: Rpc) {
  const liste = await rpc<PaiementAVerifier[]>("paiements_a_verifier", { fournisseur: "saspay", nombre: 100 });
  return mettreAJourTous(r, liste, rpc, () => false);
}

const AVIS_UTILES = ["transaction.success", "transaction.failed", "transaction.cancelled"];

/**
 * L'avis vient-il bien de SasPay ? Âge de 5 minutes au plus, puis signature (HMAC SHA-256 de « horodatage.corps »)
 * calculée sur le corps brut reçu, comparée en temps constant.
 */
export function avisAuthentique(brut: string, signature: string | null, horodatage: string | null, secret: string, maintenant = Date.now()): boolean {
  if (!secret || !signature || !horodatage || !/^\d{1,12}$/.test(horodatage)) return false;
  if (Math.abs(maintenant / 1000 - Number(horodatage)) > TOLERANCE_AVIS) return false;
  const attendue = Buffer.from(createHmac("sha256", secret).update(`${horodatage}.${brut}`).digest("hex"));
  const recue = Buffer.from(signature);
  return attendue.length === recue.length && timingSafeEqual(attendue, recue);
}

/**
 * Que faire d'un appel reçu à l'adresse des avis ?
 *   traiter     signé par SasPay ;
 *   ignorer     (répondre 200, sans rien faire) un simple contrôle de l'adresse : SasPay la vérifie avant de
 *               l'enregistrer, donc avant que son secret puisse être réglé ici ;
 *   plus_tard   un avis de paiement alors que le secret n'est pas encore réglé : SasPay le renverra ;
 *   refuser     un avis de paiement sans signature, ou n'importe quel avis mal signé (secret différent).
 */
export function accueilAvis(brut: string, signature: string | null, horodatage: string | null, secret: string | undefined, maintenant = Date.now()): "traiter" | "ignorer" | "plus_tard" | "refuser" {
  if (secret && avisAuthentique(brut, signature, horodatage, secret, maintenant)) return "traiter";
  let paiement = false;
  try {
    paiement = AVIS_UTILES.includes(String((JSON.parse(brut) as { event?: unknown } | null)?.event));
  } catch {
    // corps vide ou illisible : un contrôle
  }
  if (!secret) return paiement ? "plus_tard" : "ignorer";
  return paiement || signature ? "refuser" : "ignorer";
}

/**
 * Un avis de SasPay (signature déjà vérifiée). Il dit seulement qu'une transaction a changé, sans dire pour quel achat :
 * on relit chez SasPay les achats en attente du même montant, jusqu'à trouver cette transaction. Une erreur
 * (rejetée) fait renvoyer l'avis par SasPay plus tard ; reçu deux fois, il ne compte qu'une fois.
 */
export async function traiterAvis(r: ReglagesSasPay, avis: unknown, rpc: Rpc): Promise<{ utile: boolean; trouve: boolean; payes: number }> {
  const { event, data } = (avis ?? {}) as { event?: unknown; data?: { id?: unknown; reference?: unknown; amount?: unknown; currency?: unknown } | null };
  if (!AVIS_UTILES.includes(String(event)) || typeof data?.id !== "string") return { utile: false, trouve: false, payes: 0 };
  const montant = data.currency === "XOF" && Number.isInteger(Number(data.amount)) && Number(data.amount) > 0 ? Number(data.amount) : null;
  const liste = await rpc<PaiementAVerifier[]>("paiements_a_verifier", {
    fournisseur: "saspay", montant, nombre: 40, transaction: typeof data.reference === "string" ? data.reference : null,
  });
  const bilan = await mettreAJourTous(r, liste, rpc, (transaction) => transaction === data.id);
  if (!bilan.trouve && bilan.erreurs) throw new Error("Avis de SasPay : vérification impossible, à renvoyer.");
  return { utile: true, trouve: bilan.trouve, payes: bilan.payes };
}
