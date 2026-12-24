// Fausse API de SasPay pour les tests (lib/saspay.ts) : mêmes routes et mêmes réponses que sa documentation
// (https://docs.saspay.me/api-reference/openapi.json), une page de paiement, et l'envoi d'avis signés.
import { createHmac, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export const CLE_ESSAI = "sk_test_faux";
type Session = { id: string; corps: Record<string, unknown>; status: string; transaction: string | null };
type Transaction = { id: string; reference: string; status: string; requested_amount: string; currency: string; network: string };

export async function fauxSasPay(port = 0) {
  const sessions = new Map<string, Session>(), transactions = new Map<string, Transaction>();
  const appels: { methode: string; chemin: string; cle: string | undefined }[] = [];
  /** prochaines réponses imposées (pannes) : [statut, corps], dans l'ordre */
  const pannes: [number, unknown][] = [];
  const serveur = createServer(async (req, res) => {
    let texte = "";
    for await (const morceau of req) texte += morceau;
    const chemin = new URL(req.url!, "http://x").pathname;
    const repondre = (code: number, corps: unknown) => {
      res.writeHead(code, { "Content-Type": "application/json" });
      res.end(JSON.stringify(corps));
    };
    const ok = (data: unknown, code = 200) => repondre(code, { success: true, data, code });
    const refus = (code: number, message: string, nom: string) => repondre(code, { success: false, error: { message, code: nom }, code });
    // La page où le client paie (pour l'essai de bout en bout dans un navigateur)
    const page = chemin.match(/^\/checkout\/([^/]+)(\/payer|\/refuser)?$/);
    if (page) {
      const s = sessions.get(page[1]);
      if (!s) return refus(404, "Introuvable", "not_found");
      if (!page[2]) {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(`<h1>Faux SasPay</h1><p>${s.corps.description} : ${s.corps.amount} ${s.corps.currency}</p>
          <a href="/checkout/${s.id}/payer">Payer</a> <a href="/checkout/${s.id}/refuser">Refuser</a>`);
      }
      payer(s.id, page[2] === "/payer" ? "SUCCESS" : "FAILED");
      res.writeHead(302, { Location: page[2] === "/payer" ? String(s.corps.return_url) : `/checkout/${s.id}` });
      return res.end();
    }
    appels.push({ methode: req.method!, chemin, cle: req.headers.authorization });
    if (pannes.length) return repondre(...pannes.shift()!);
    if (req.headers.authorization !== `Bearer ${CLE_ESSAI}`) return refus(401, "Clé API invalide.", "invalid_api_key");
    if (req.method === "POST" && chemin === "/checkout-sessions/") {
      const corps = JSON.parse(texte) as Record<string, unknown>;
      const manquants = ["amount", "currency", "customer_email", "customer_name"].filter((c) => !corps[c]);
      if (manquants.length) return repondre(400, { success: false, error: Object.fromEntries(manquants.map((c) => [c, ["Ce champ est obligatoire."]])), code: 400 });
      const s: Session = { id: randomUUID(), corps, status: "PENDING", transaction: null };
      sessions.set(s.id, s);
      return ok({ id: s.id, slug: s.id, checkout_url: `${origine}/checkout/${s.id}`, status: "PENDING", ...corps }, 201);
    }
    const statut = chemin.match(/^\/checkout-sessions\/([^/]+)\/status\/$/);
    if (statut) {
      const s = sessions.get(statut[1]);
      const t = s?.transaction ? transactions.get(s.transaction) : null;
      return s ? ok({ id: s.id, slug: s.id, status: s.status, transaction_id: s.transaction, transaction_status: t?.status ?? null, transaction_reference: t?.reference ?? null })
        : refus(404, "Session introuvable.", "not_found");
    }
    const verif = chemin.match(/^\/payments\/([^/]+)\/verify\/$/);
    if (verif) {
      const t = transactions.get(verif[1]);
      return t ? ok({ message: "Payment transaction fetched successfully", ...t }) : refus(404, "Transaction introuvable.", "not_found");
    }
    if (chemin.startsWith("/networks/")) return ok({ id: chemin.split("/")[2], code: "orange_ci", name: "Orange Money CI", is_active: true });
    return refus(404, "Route inconnue.", "not_found");
  });
  await new Promise<void>((pret) => serveur.listen(port, "127.0.0.1", pret));
  const origine = `http://127.0.0.1:${(serveur.address() as AddressInfo).port}`;

  /** Le client paie (ou échoue) sur la page ; renvoie la transaction */
  function payer(session: string, status = "SUCCESS", autre: Partial<Transaction> = {}): Transaction {
    const s = sessions.get(session)!;
    const t: Transaction = { id: randomUUID(), reference: `TXN-${transactions.size + 1}`, status, requested_amount: String(s.corps.amount), currency: "XOF", network: "reseau-orange", ...autre };
    transactions.set(t.id, t);
    s.transaction = t.id;
    if (status === "SUCCESS") s.status = "PAID";
    return t;
  }
  return { base: origine, sessions, transactions, appels, pannes, payer, fermer: () => new Promise((fin) => serveur.close(fin)) };
}

/** Un avis comme ceux de SasPay : corps brut et en-têtes signés */
export function avisSigne(secret: string, event: string, data: unknown, secondes = Math.floor(Date.now() / 1000)) {
  const brut = JSON.stringify({ event, data });
  return {
    brut,
    entetes: {
      "Content-Type": "application/json", "X-Webhook-Event": event, "X-Webhook-Timestamp": String(secondes),
      "X-Webhook-Signature": createHmac("sha256", secret).update(`${secondes}.${brut}`).digest("hex"),
    },
  };
}
