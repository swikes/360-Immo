// Cloche de l'annonceur (components/compte/AvisCompte.tsx) : les réponses de l'équipe arrivent toutes seules sur le site,
// et l'e-mail part dès la décision. Les règles de la base (à qui, quoi, « vu ») : tests/base.spec.ts ; le texte des
// e-mails : tests/emails.spec.ts.
import type { Page } from "@playwright/test";
import { fauxSupabase, type FauxSupabase } from "./faux-supabase";
import { appuyer, defautsBarreDuHaut, expect, test } from "./outils";

async function seConnecter(page: Page, email: string, suite: string) {
  await page.goto(`/connexion?suite=${encodeURIComponent(suite)}`);
  await page.locator("#panneau-connexion").getByRole("textbox", { name: "E-mail", exact: true }).fill(email);
  await page.locator("#panneau-connexion input[type=password]").fill("Abidjan2026!");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
}

function donnees(f: FauxSupabase) {
  const awa = f.inscrit("awa@exemple.ci", "Abidjan2026!", { prenom: "Awa", nom: "Koné", telephone: "+225 07 48 32 11 90" });
  const villa = f.annonce(awa, { statut: "en_attente", titre: "Villa 4 pièces à louer — Angré" });
  return { awa, villa };
}

/** L'équipe décide, comme depuis l'Administration sur un autre ordinateur */
function decider(f: FauxSupabase, a: Record<string, unknown>, decision: "publiee" | "refusee", motif: string | null = null) {
  Object.assign(a, { statut: decision, motif_refus: motif, ...(decision === "publiee" ? { expire_le: new Date(Date.now() + 90 * 86_400_000).toISOString() } : {}) });
  f.moderations.push({ annonce_id: a.id, reference: a.reference, titre: a.titre, decision, motif, auteur_id: a.auteur_id, le: new Date().toISOString() });
}

/** Retour sur la page : relevé immédiat (sinon : toutes les minutes) */
const relever = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
const cloche = (page: Page) => page.getByRole("button", { name: /^Notifications/ });
const avis = (page: Page) => page.getByRole("status").filter({ hasText: /Votre annonce|nouvelles réponses/ });
const releves = (f: FauxSupabase) => f.demandes.filter((d) => d.chemin.endsWith("/rpc/compteurs")).length;

test("Annonce refusée puis publiée : l'annonceur le voit arriver, lit le motif et ouvre la bonne page ; « vu » est retenu", async ({ page }) => {
  const f = await fauxSupabase(page);
  const { villa } = donnees(f);
  await seConnecter(page, "awa@exemple.ci", "/mon-espace?section=annonces");
  await expect(page.getByText("En vérification").first()).toBeVisible();
  await expect.poll(() => releves(f)).toBeGreaterThan(0);
  await expect(cloche(page)).toHaveCount(0); // aucune réponse : pas de cloche

  decider(f, villa, "refusee", "Ajoutez une photo de la façade.");
  await relever(page);
  await expect(avis(page)).toContainText("Votre annonce est à corriger");
  await expect(avis(page)).toContainText("Villa 4 pièces à louer — Angré");
  await expect(cloche(page)).toHaveAccessibleName("Notifications : 1 nouvelle");
  await expect(page.getByText("Motif du refus : Ajoutez une photo de la façade.")).toBeVisible(); // la liste s'est mise à jour

  // Ouverte : le motif ; l'avis et le nombre s'en vont, et ne reviennent pas après rechargement
  await appuyer(cloche(page));
  const panneau = page.getByRole("region", { name: "Notifications" });
  await expect(panneau.getByRole("link")).toHaveText([/Votre annonce est à corriger.*Villa 4 pièces.*Motif : Ajoutez une photo de la façade\./]);
  await expect(panneau.getByRole("link")).toHaveAttribute("href", `/publier?annonce=${villa.id}`);
  await page.keyboard.press("Escape");
  await expect(panneau).toHaveCount(0);
  await expect(cloche(page)).toHaveAccessibleName("Notifications : aucune nouvelle");
  await expect(avis(page)).toHaveCount(0);
  await page.reload();
  await expect(cloche(page)).toHaveAccessibleName("Notifications : aucune nouvelle");
  await expect(avis(page)).toHaveCount(0);

  // Publiée : « Voir » mène à la fiche en ligne
  decider(f, villa, "publiee");
  await relever(page);
  await expect(avis(page)).toContainText("Votre annonce est en ligne");
  await expect(avis(page).getByRole("link", { name: "Voir" })).toHaveAttribute("href",
    `/annonces/villa-4-pieces-a-louer-angre-${String(villa.reference).toLowerCase()}`);
  await appuyer(avis(page).getByRole("button", { name: "Fermer l'avis" }));
  await expect(avis(page)).toHaveCount(0);
  await expect(cloche(page)).toHaveAccessibleName("Notifications : aucune nouvelle");
});

test("Plusieurs réponses à la fois : la cloche les montre et ouvre la bonne rubrique de Mon Espace ; barre du haut en ordre", async ({ page }) => {
  const f = await fauxSupabase(page);
  const { awa, villa } = donnees(f);
  await seConnecter(page, "awa@exemple.ci", "/mon-espace");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Bonjour");
  await expect.poll(() => releves(f)).toBeGreaterThan(0);
  decider(f, villa, "publiee");
  f.verifications.push({ id: crypto.randomUUID(), profil_id: awa, type: "identite", statut: "refusee", motif: "La photo est floue.", fichiers: [],
    note: null, annonce_id: null, agence_id: null, cree_le: new Date().toISOString(), traitee_le: new Date(Date.now() + 1000).toISOString() });
  await relever(page);
  await expect(avis(page)).toContainText("2 nouvelles réponses de l'équipe");
  await appuyer(avis(page).getByRole("button", { name: "Voir" }));
  const panneau = page.getByRole("region", { name: "Notifications" });
  await expect(panneau.getByRole("listitem")).toHaveCount(2);
  // sur un petit téléphone : dans l'écran, sans faire défiler la page de côté
  const taille = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 640 });
  const cadre = (await panneau.boundingBox())!;
  expect(cadre.x).toBeGreaterThanOrEqual(0);
  expect(cadre.x + cadre.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize(taille);
  // Mon Espace est déjà ouvert : la rubrique change quand même
  await appuyer(panneau.getByRole("link", { name: /Des documents sont à renvoyer.*La photo est floue/ }));
  await expect(page.getByRole("heading", { level: 1, name: "Vérification" })).toBeVisible();
  await expect(panneau).toHaveCount(0);
  await expect(cloche(page)).toBeVisible();
  expect(await defautsBarreDuHaut(page)).toEqual([]);
});

test("L'équipe décide : l'e-mail à l'annonceur part tout de suite, et sa cloche le lui dit", async ({ page }) => {
  const f = await fauxSupabase(page);
  const { villa } = donnees(f);
  const equipe = f.inscrit("equipe@360immo.ci", "Abidjan2026!", { prenom: "Équipe", nom: "360" });
  f.profils.get(equipe)!.role = "admin";
  f.codeValide(equipe);
  let envois = 0;
  await page.route("**/api/notifications", (r) => {
    envois++;
    return r.fulfill({ json: { regle: true } });
  });
  await seConnecter(page, "equipe@360immo.ci", "/admin?section=verifier");
  const carte = page.getByRole("listitem", { name: "Villa 4 pièces à louer — Angré" });
  await appuyer(carte.getByRole("button", { name: "Publier", exact: true }));
  await expect.poll(() => villa.statut).toBe("publiee");
  await expect.poll(() => envois).toBe(1);

  await page.context().clearCookies();
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await seConnecter(page, "awa@exemple.ci", "/mon-espace");
  await expect(avis(page)).toContainText("Votre annonce est en ligne");
});
