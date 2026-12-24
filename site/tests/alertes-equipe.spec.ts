// Cloche de l'équipe (components/admin/AlertesEquipe.tsx) : demandes à traiter tenues à jour toutes seules, avis à
// l'écran et son à chaque nouvelle demande ; envoi immédiat des e-mails quand une demande part. Les règles de la base
// (qui est prévenu, pas de rafale) : tests/base.spec.ts ; le texte des e-mails : tests/emails.spec.ts.
import type { Page } from "@playwright/test";
import { CODE_APPLICATION, fauxSupabase, type FauxSupabase } from "./faux-supabase";
import { appuyer, defautsBarreDuHaut, expect, test } from "./outils";

const FICHE_AWA = "/annonces/imm-2026-01006"; // Appartement 2 pièces à louer — Niangon (Yopougon)
const HEURE = 3_600_000;
const date = (decalage: number) => new Date(Date.now() + decalage).toISOString();

async function seConnecter(page: Page, email: string, suite: string) {
  await page.goto(`/connexion?suite=${encodeURIComponent(suite)}`);
  await page.locator("#panneau-connexion").getByRole("textbox", { name: "E-mail", exact: true }).fill(email);
  await page.locator("#panneau-connexion input[type=password]").fill("Abidjan2026!");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
}

function donnees(f: FauxSupabase) {
  const equipe = f.inscrit("equipe@360immo.ci", "Abidjan2026!", { prenom: "Équipe", nom: "360" });
  f.profils.get(equipe)!.role = "admin";
  f.codeValide(equipe);
  const awa = f.inscrit("awa@exemple.ci", "Abidjan2026!", { prenom: "Awa", nom: "Koné", telephone: "+225 07 48 32 11 90" });
  const villa = f.annonce(awa, { statut: "en_attente", titre: "Villa 4 pièces à louer — Angré", modifie_le: date(-2 * HEURE) });
  return { equipe, awa, villa };
}

/** Retour sur la page : relevé immédiat (sinon : toutes les 10 secondes) */
const relever = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
const cloche = (page: Page) => page.getByRole("button", { name: /^Demandes à traiter/ });
const avis = (page: Page) => page.getByRole("alert").filter({ hasText: /Nouvelle demande|nouvelles demandes/ });

test("Cloche : le nombre et les dernières demandes ; une nouvelle arrive toute seule (avis, son) et s'ouvre dans l'Administration", async ({ page }) => {
  // compte les notes jouées (le son lui-même ne s'entend pas dans un essai)
  await page.addInitScript(() => {
    const w = window as unknown as { notes: number };
    w.notes = 0;
    const creer = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function (this: AudioContext) {
      w.notes++;
      return creer.call(this);
    };
  });
  const notes = () => page.evaluate(() => (window as unknown as { notes: number }).notes);
  const f = await fauxSupabase(page);
  const { awa, villa } = donnees(f);
  await seConnecter(page, "equipe@360immo.ci", "/mon-espace");
  await expect(cloche(page)).toHaveAccessibleName("Demandes à traiter : 1");
  await expect(avis(page)).toHaveCount(0); // ce qui attendait déjà ne sonne pas

  await appuyer(cloche(page));
  const panneau = page.getByRole("region", { name: "Demandes à traiter" });
  await expect(panneau.getByRole("list", { name: "Par genre" }).getByRole("link")).toHaveText([/1 annonce à vérifier/]);
  await expect(panneau.getByRole("list", { name: "Les dernières arrivées" }).getByRole("link")).toHaveText([/Villa 4 pièces à louer — Angré.*Annonce à vérifier/]);
  await page.keyboard.press("Escape");
  await expect(panneau).toHaveCount(0);

  // Une annonce arrive : sans rien toucher, en une dizaine de secondes
  f.annonce(awa, { statut: "en_attente", titre: "Studio meublé — Riviera", modifie_le: date(0) });
  await expect(avis(page)).toContainText("Nouvelle demande : annonce à vérifier", { timeout: 20_000 });
  await expect(avis(page)).toContainText("Studio meublé — Riviera");
  await expect(cloche(page)).toHaveAccessibleName("Demandes à traiter : 2");
  expect(await notes()).toBe(2);
  // pas une deuxième fois pour la même demande
  await relever(page);
  await expect(avis(page)).toHaveCount(1);
  expect(await notes()).toBe(2);

  await appuyer(avis(page).getByRole("link", { name: "Voir" }));
  await expect(page).toHaveURL(/\/admin\?section=verifier$/);
  await expect(page.getByRole("heading", { level: 2, name: "Studio meublé — Riviera" })).toBeVisible();
  await expect(avis(page)).toHaveCount(0);

  // Déjà dans l'Administration : les nombres des onglets suivent, l'avis change d'onglet
  f.verifications.push({ id: crypto.randomUUID(), profil_id: awa, type: "identite", statut: "soumise", fichiers: [], note: null, annonce_id: null, agence_id: null, cree_le: date(1000) });
  await relever(page);
  await expect(avis(page)).toContainText("Nouvelle demande : demande de vérification");
  await expect(page.getByRole("button", { name: /^Documents/ })).toContainText("1");
  await appuyer(avis(page).getByRole("link", { name: "Voir" }));
  await expect(page.getByRole("button", { name: /^Documents/ })).toHaveAttribute("aria-current", "page");

  // Plusieurs genres à la fois : l'avis ouvre la cloche ; son coupé
  await appuyer(cloche(page));
  await panneau.getByRole("checkbox", { name: "Jouer un son à chaque nouvelle demande" }).uncheck();
  await page.keyboard.press("Escape");
  const avant = await notes();
  f.signalement(String(villa.id), { cree_le: date(2000) });
  f.annonce(awa, { statut: "en_attente", titre: "Terrain — Bingerville", modifie_le: date(3000) });
  await relever(page);
  await expect(avis(page)).toContainText("2 nouvelles demandes");
  expect(await notes()).toBe(avant);
  await appuyer(avis(page).getByRole("button", { name: "Voir" }));
  await expect(panneau.getByRole("list", { name: "Par genre" }).getByRole("listitem")).toHaveCount(3);
  await appuyer(panneau.getByRole("link", { name: /annonce signalée$/ }));
  await expect(page.getByRole("button", { name: /^Signalements/ })).toHaveAttribute("aria-current", "page");
});

test("Cloche : absente pour les autres comptes et sans le code ; la barre du haut reste en ordre à toutes les largeurs", async ({ page }) => {
  const f = await fauxSupabase(page);
  const { equipe } = donnees(f);
  await seConnecter(page, "awa@exemple.ci", "/mon-espace");
  await expect(page.getByRole("button", { name: "Mes annonces" }).first()).toBeVisible();
  await expect.poll(() => f.demandes.filter((d) => d.chemin.endsWith("/rpc/compteurs")).length).toBeGreaterThan(0);
  await expect(cloche(page)).toHaveCount(0);

  // L'équipe, code pas encore donné : la base ne dit rien ; une fois donné, la cloche arrive
  await page.context().clearCookies();
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  f.comptes.find((c) => c.id === equipe)!.codeSaisi = false;
  await seConnecter(page, "equipe@360immo.ci", "/admin");
  await expect(page.getByLabel("Code à 6 chiffres")).toBeVisible();
  await expect(cloche(page)).toHaveCount(0);
  await page.getByLabel("Code à 6 chiffres").fill(CODE_APPLICATION);
  await page.getByRole("button", { name: "Valider" }).click();
  await expect(page.locator("h1")).toHaveText("Administration");
  await expect(cloche(page)).toHaveAccessibleName("Demandes à traiter : 1");
  expect(await defautsBarreDuHaut(page)).toEqual([]);
  // ouverte sur un petit téléphone : dans l'écran, sans faire défiler la page de côté
  await page.setViewportSize({ width: 320, height: 640 });
  await cloche(page).click();
  const cadre = (await page.getByRole("region", { name: "Demandes à traiter" }).boundingBox())!;
  expect(cadre.x).toBeGreaterThanOrEqual(0);
  expect(cadre.x + cadre.width).toBeLessThanOrEqual(320);
  expect(cadre.y + cadre.height).toBeLessThanOrEqual(640);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test("Une demande part : le site demande tout de suite l'envoi de l'e-mail à l'équipe (annonce signalée, compte agence)", async ({ page }) => {
  const f = await fauxSupabase(page);
  donnees(f);
  let envois = 0;
  await page.route("**/api/notifications", (r) => {
    envois++;
    return r.fulfill({ json: { regle: true } });
  });
  await page.goto(FICHE_AWA);
  await appuyer(page.getByRole("button", { name: "Signaler cette annonce" }));
  const fenetre = page.getByRole("dialog", { name: "Signaler cette annonce" });
  await fenetre.getByRole("radio", { name: /Arnaque ou demande d'argent suspecte/ }).check();
  await appuyer(fenetre.getByRole("button", { name: "Envoyer le signalement" }));
  await expect.poll(() => envois).toBe(1);

  await seConnecter(page, "awa@exemple.ci", "/mon-espace?section=profil");
  await page.getByRole("textbox", { name: "Nom de l'agence" }).fill("Koné Immobilier");
  await appuyer(page.getByRole("button", { name: "Demander un compte agence" }));
  await expect.poll(() => envois).toBe(2);
});
