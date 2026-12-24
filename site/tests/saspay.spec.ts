// Paiement par SasPay (lib/saspay.ts, lib/paiements-serveur.ts), face à une fausse API qui répond comme la vraie
// (tests/faux-saspay.ts). Les règles de la base (une seule confirmation, une seule page) : tests/base.spec.ts.
import { expect, test } from "@playwright/test";
import { adressePaiement, fournisseurRegle, reglagesManquants, statutActuel, type PaiementAPayer } from "../lib/paiements-serveur";
import {
  accueilAvis, avisAuthentique, mettreAJour, ouvrirPage, reglagesSasPay, releverPaiements, traiterAvis, verifierPaiement, type PaiementAVerifier, type Rpc,
} from "../lib/saspay";
import { avisSigne, CLE_ESSAI, fauxSasPay } from "./faux-saspay";

const ACHAT = { id: "11111111-1111-4111-8111-111111111111", reference: "PAY-2026-00012", montant: 5000, nom: "Premium 30 jours",
  email: "awa@exemple.ci", prenom: "Awa", nom_famille: "Koné" };

let api: Awaited<ReturnType<typeof fauxSasPay>>;
test.beforeEach(async () => { api = await fauxSasPay(); });
test.afterEach(async () => { await api.fermer(); });
const r = () => ({ cle: CLE_ESSAI, base: api.base });

/** Petite base en mémoire : les fonctions appelées par le serveur, et ce qu'elles notent */
function base(...liste: PaiementAVerifier[]) {
  const appels: { fonction: string; args: Record<string, unknown> }[] = [];
  const rpc: Rpc = async <T>(fonction: string, args: Record<string, unknown> = {}) => {
    appels.push({ fonction, args });
    const p = liste.find((x) => x.id === args.paiement);
    if (fonction === "paiements_a_verifier") {
      return liste.filter((x) => x.statut !== "payee" && (args.montant == null || x.montant === args.montant)).map((x) => ({ ...x })) as T;
    }
    if (fonction === "confirmer_paiement") p!.statut = "payee";
    if (fonction === "echec_paiement" && p!.statut === "en_attente") p!.statut = "echouee";
    if (fonction === "noter_session_paiement") return args.adresse as T;
    return { statut: p!.statut } as T;
  };
  return { rpc, appels, de: (f: string) => appels.filter((a) => a.fonction === f).map((a) => a.args) };
}
/** Un achat dont la page de paiement est ouverte chez SasPay */
async function achat(id: string, montant = 5000, cree_le = new Date().toISOString()): Promise<PaiementAVerifier & { session: string }> {
  const { session } = await ouvrirPage(r(), { ...ACHAT, id, montant }, "https://www.360immo.ci/retour");
  return { id, reference: `PAY-${id}`, statut: "en_attente", montant, session, cree_le };
}

test("Réglages : l'adresse vient de la clé ; clé d'essai jamais en ligne ; ce qui manque est signalé", () => {
  const live = { NEXT_PUBLIC_PAIEMENTS: "saspay", SASPAY_API_KEY: " sk_live_abc ", VERCEL: "1" };
  expect(fournisseurRegle(live)).toEqual({ nom: "saspay", saspay: { cle: "sk_live_abc", base: "https://api.saspay.me/api/v1" } });
  // une clé d'essai envoyée à l'adresse de production débiterait pour de vrai
  expect(reglagesSasPay({ SASPAY_API_KEY: "sk_test_abc" })).toEqual({ cle: "sk_test_abc", base: "https://sandbox-api.saspay.me/api/v1" });
  expect(reglagesSasPay({ SASPAY_API_KEY: "sk_test_abc", VERCEL: "1" }).cle).toBeNull();
  // la fausse API des essais ne reçoit jamais une vraie clé, et ne sert jamais en ligne
  expect(reglagesSasPay({ SASPAY_API_KEY: "sk_test_abc", SASPAY_API_URL: "http://127.0.0.1:1/" })).toEqual({ cle: "sk_test_abc", base: "http://127.0.0.1:1" });
  expect(reglagesSasPay({ ...live, SASPAY_API_URL: "http://ailleurs" })).toMatchObject({ base: "https://api.saspay.me/api/v1" });
  expect(reglagesSasPay({ SASPAY_API_KEY: "sk_live_abc", SASPAY_API_URL: "http://ailleurs" })).toMatchObject({ base: "https://api.saspay.me/api/v1" });
  for (const cle of [undefined, "", "abc", "sk_live_", "sk_live_a b"]) expect(fournisseurRegle({ ...live, SASPAY_API_KEY: cle }).nom).toBeNull();

  expect(reglagesManquants({})).toEqual([]);
  expect(reglagesManquants({ ...live, SASPAY_WEBHOOK_SECRET: "x" })).toEqual([]);
  expect(reglagesManquants({ NEXT_PUBLIC_PAIEMENTS: "saspay" })).toEqual([expect.stringContaining("SASPAY_API_KEY"), expect.stringContaining("SASPAY_WEBHOOK_SECRET")]);
});

test("Page de paiement : montant décimal, prix exact pour le client, retour sur le site ; la même page si on recommence", async () => {
  const p: PaiementAPayer = { ...ACHAT, statut: "en_attente", offre: "premium_30", annonce: {}, session: null, session_adresse: null, cree_le: new Date().toISOString() };
  const b = base();
  const f = { nom: "saspay" as const, saspay: r() };
  const adresse = await adressePaiement(f, p, b.rpc, "https://www.360immo.ci");
  const [s] = [...api.sessions.values()];
  expect(adresse).toBe(`${api.base}/checkout/${s.id}`);
  expect(s.corps).toMatchObject({
    amount: "5000.00", currency: "XOF", country: "CI", customer_email: "awa@exemple.ci", customer_name: "Awa Koné", fee_charge_mode: "DEDUCTED",
    description: "Premium 30 jours (PAY-2026-00012)", return_url: `https://www.360immo.ci/mon-espace?section=paiements&paiement=${ACHAT.id}`,
    metadata: { paiement: ACHAT.id, reference: "PAY-2026-00012" },
  });
  const heures = (Date.parse(String(s.corps.expires_at)) - Date.now()) / 3_600_000;
  expect(heures).toBeGreaterThan(23);
  expect(heures).toBeLessThan(25);
  expect(b.de("noter_session_paiement")).toEqual([{ paiement: ACHAT.id, session: s.id, adresse }]);
  // page déjà ouverte : rien de nouveau chez SasPay
  expect(await adressePaiement(f, { ...p, session: s.id, session_adresse: adresse }, b.rpc, "https://www.360immo.ci")).toBe(adresse);
  expect(api.sessions.size).toBe(1);
  // refus de SasPay : l'erreur dit pourquoi, sans la clé ; un envoi n'est jamais recommencé tout seul
  const avant = api.appels.length;
  const erreur = await ouvrirPage({ ...r(), cle: "sk_test_fausse" }, ACHAT, "https://x").then(() => null, (e: Error) => e.message);
  expect(erreur).toBe("SasPay 401 (invalid_api_key) : Clé API invalide.");
  api.pannes.push([503, {}]);
  await expect(ouvrirPage(r(), ACHAT, "https://x")).rejects.toThrow(/SasPay 503/);
  await expect(ouvrirPage(r(), { ...ACHAT, email: null }, "https://x")).rejects.toThrow(/customer_email/);
  expect(api.appels.length - avant).toBe(3);
});

test("Vérification : seul SUCCESS relu chez SasPay donne l'offre ; montant différent, refus, attente, page expirée", async () => {
  const p = await achat("a");
  const etat = () => verifierPaiement(r(), p);
  expect(await etat()).toEqual({ etat: "en_attente", transaction: null });
  const attente = api.payer(p.session, "PENDING");
  expect(await etat()).toEqual({ etat: "en_attente", transaction: attente.id });
  // la page se dit payée, mais la transaction n'est pas confirmée : rien n'est donné
  api.sessions.get(p.session)!.status = "PAID";
  expect((await etat()).etat).toBe("en_attente");
  api.payer(p.session, "FAILED");
  expect(await etat()).toMatchObject({ etat: "echouee", raison: "Paiement refusé par l'opérateur" });
  api.payer(p.session, "SUCCESS", { requested_amount: "50.00" });
  expect((await etat()).etat).toBe("en_attente");
  const t = api.payer(p.session);
  expect(await etat()).toEqual({ etat: "payee", transaction: t.id, reference: t.reference, moyen: "Orange Money" });
  // une lecture est retentée une fois après une panne
  api.pannes.push([502, {}]);
  expect((await etat()).etat).toBe("payee");

  const q = await achat("b");
  api.sessions.get(q.session)!.status = "EXPIRED";
  expect(await verifierPaiement(r(), q)).toMatchObject({ etat: "echouee", raison: expect.stringContaining("expiré") });
  // page inconnue de SasPay : pas une panne (les avis suivants passent), l'achat reste en attente puis est clos
  expect(await verifierPaiement(r(), { ...q, session: "inconnue" })).toEqual({ etat: "en_attente", transaction: null });
});

test("Dans la base : confirmé avec la référence de SasPay ; refusé puis payé ; en attente depuis plus de 3 jours : clos", async () => {
  const p = await achat("a");
  const b = base(p);
  api.payer(p.session, "FAILED");
  expect((await mettreAJour(r(), { ...p }, b.rpc)).statut).toBe("echouee");
  // le client a réessayé sur la même page : l'agrégateur fait foi
  const t = api.payer(p.session);
  expect((await mettreAJour(r(), { ...p }, b.rpc)).statut).toBe("payee");
  expect(b.de("confirmer_paiement")).toEqual([{ paiement: "a", transaction: t.reference, moyen: "Orange Money" }]);

  const vieux = await achat("b", 1000, new Date(Date.now() - 4 * 86_400_000).toISOString());
  const recent = await achat("c", 1000);
  const c = base(vieux, recent);
  expect((await mettreAJour(r(), { ...vieux }, c.rpc)).statut).toBe("echouee");
  expect((await mettreAJour(r(), { ...recent }, c.rpc)).statut).toBe("en_attente");
  expect(c.de("echec_paiement")).toEqual([{ paiement: "b", erreur: "Paiement non terminé" }]);

  // au retour sur le site : un paiement déjà réglé n'est pas redemandé à SasPay
  const avant = api.appels.length;
  const f = { nom: "saspay" as const, saspay: r() };
  expect(await statutActuel(f, { ...ACHAT, ...p, statut: "payee", offre: "", annonce: {}, session_adresse: null }, b.rpc)).toBe("payee");
  expect(await statutActuel({ nom: "simulation" }, { ...ACHAT, ...recent, offre: "", annonce: {}, session_adresse: null }, b.rpc)).toBe("en_attente");
  expect(api.appels.length).toBe(avant);
});

test("Avis de SasPay : signature et âge vérifiés sur le corps brut", () => {
  const secret = "whsec_essai", maintenant = 1_800_000_000_000;
  const { brut, entetes } = avisSigne(secret, "transaction.success", { id: "t" }, maintenant / 1000);
  const verifier = (corps = brut, s: string | null = entetes["X-Webhook-Signature"], h: string | null = entetes["X-Webhook-Timestamp"], cle = secret, quand = maintenant) =>
    avisAuthentique(corps, s, h, cle, quand);
  expect(verifier()).toBe(true);
  expect(verifier(brut, undefined, undefined, secret, maintenant + 299_000)).toBe(true);
  expect(verifier(brut, undefined, undefined, secret, maintenant + 301_000)).toBe(false);
  expect(verifier(brut, undefined, undefined, secret, maintenant - 301_000)).toBe(false);
  expect(verifier(brut.replace("success", "failed"))).toBe(false);
  expect(verifier(`${brut} `)).toBe(false);
  expect(verifier(brut, entetes["X-Webhook-Signature"], String(maintenant / 1000 + 1))).toBe(false); // horodatage rajeuni
  expect(verifier(brut, undefined, undefined, "autre")).toBe(false);
  expect(verifier(brut, undefined, undefined, "")).toBe(false);
  for (const faux of [null, "", "00"]) expect(verifier(brut, faux)).toBe(false);
  for (const faux of [null, "", "abc", "1e9"]) expect(verifier(brut, undefined, faux)).toBe(false);
});

test("Adresse des avis : répond au contrôle de SasPay avant tout réglage, sans jamais accepter un avis non signé", async ({ request }) => {
  const secret = "whsec_essai";
  const { brut, entetes } = avisSigne(secret, "transaction.success", { id: "t" });
  const essai = avisSigne(secret, "webhook.test", {});
  const accueil = (corps: string, e: Partial<typeof entetes> = {}, cle: string | undefined = secret) =>
    accueilAvis(corps, e["X-Webhook-Signature"] ?? null, e["X-Webhook-Timestamp"] ?? null, cle);
  expect(accueil(brut, entetes)).toBe("traiter");
  expect(accueil(essai.brut, essai.entetes)).toBe("traiter");
  // avis de paiement sans signature ou mal signé, avis d'essai signé avec un autre secret (mauvaise copie) : refusés
  expect(accueil(brut)).toBe("refuser");
  expect(accueil(brut, entetes, "autre")).toBe("refuser");
  expect(accueil(essai.brut, essai.entetes, "autre")).toBe("refuser");
  // simple contrôle de l'adresse
  for (const corps of ["", "{}", "null", "ping", JSON.stringify({ event: "webhook.test" })]) expect(accueil(corps)).toBe("ignorer");
  // secret pas encore réglé : le contrôle passe, un avis de paiement sera renvoyé plus tard
  expect(accueilAvis(essai.brut, "x", "1", undefined)).toBe("ignorer");
  expect(accueilAvis(brut, entetes["X-Webhook-Signature"], entetes["X-Webhook-Timestamp"], undefined)).toBe("plus_tard");
  expect(accueilAvis(brut, entetes["X-Webhook-Signature"], entetes["X-Webhook-Timestamp"], "")).toBe("plus_tard");

  // le vrai serveur du site, sans secret réglé (comme au moment d'enregistrer l'adresse chez SasPay)
  const adresse = "/api/paiements/saspay";
  expect((await request.get(adresse)).status()).toBe(200);
  expect((await request.head(adresse)).status()).toBe(200);
  expect((await request.post(adresse)).status()).toBe(200);
  expect((await request.post(adresse, { data: essai.brut, headers: essai.entetes })).status()).toBe(200);
  expect((await request.post(adresse, { data: brut, headers: entetes })).status()).toBe(503);
});

test("Avis de SasPay : retrouve l'achat, relit avant de confirmer ; renvoyé en cas de panne ; les autres avis sont ignorés", async () => {
  const [a, b1, c1] = [await achat("a", 5000), await achat("b", 5000), await achat("c", 1000)];
  const b = base(a, b1, c1);
  const t = api.payer(b1.session);
  const data = { id: t.id, reference: t.reference, type: "PAIEMENT", status: "SUCCESS", amount: "5000.00", currency: "XOF", network: "orange_ci" };
  expect(await traiterAvis(r(), { event: "transaction.success", data }, b.rpc)).toEqual({ utile: true, trouve: true, payes: 1 });
  expect(b.de("paiements_a_verifier")).toEqual([{ fournisseur: "saspay", montant: 5000, nombre: 40, transaction: t.reference }]);
  expect(b.de("confirmer_paiement").map((x) => x.paiement)).toEqual(["b"]);
  expect([a.statut, b1.statut, c1.statut]).toEqual(["en_attente", "payee", "en_attente"]);
  // reçu deux fois : rien de plus
  expect((await traiterAvis(r(), { event: "transaction.success", data }, b.rpc)).payes).toBe(0);
  // un avis qui ment (« payé » alors que SasPay dit le contraire) ne donne rien
  const faux = api.payer(a.session, "PENDING");
  await traiterAvis(r(), { event: "transaction.success", data: { ...data, id: faux.id } }, b.rpc);
  expect(a.statut).toBe("en_attente");

  const avant = b.appels.length;
  for (const avis of [{ event: "webhook.test", data: {} }, { event: "transaction.created", data }, { event: "settlement.success", data }, null, {}, { event: "transaction.success" }]) {
    expect((await traiterAvis(r(), avis, b.rpc)).utile).toBe(false);
  }
  expect(b.appels.length).toBe(avant);

  // panne de SasPay (la lecture et sa reprise) : l'avis doit être renvoyé plus tard
  api.pannes.push([500, {}], [500, {}]);
  await expect(traiterAvis(r(), { event: "transaction.success", data: { ...data, id: "x", amount: "1000.00" } }, b.rpc)).rejects.toThrow(/à renvoyer/);
});

test("Relevé du matin : ce qui est resté en attente est relu ; arrêt si SasPay refuse la clé", async () => {
  const liste = [];
  for (let i = 0; i < 7; i++) liste.push(await achat(`p${i}`));
  api.payer(liste[0].session);
  api.payer(liste[6].session);
  api.payer(liste[3].session, "FAILED");
  const b = base(...liste);
  expect(await releverPaiements(r(), b.rpc)).toEqual({ payes: 2, echecs: 1, erreurs: 0, trouve: false });
  expect(liste.map((p) => p.statut)).toEqual(["payee", "en_attente", "en_attente", "echouee", "en_attente", "en_attente", "payee"]);

  const avant = api.appels.length;
  expect((await releverPaiements({ ...r(), cle: "sk_test_fausse" }, base(...liste.map((p) => ({ ...p, statut: "en_attente" as const }))).rpc)).erreurs).toBe(5);
  expect(api.appels.length - avant).toBe(5); // le premier lot seulement
});
