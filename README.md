# 360-Immo.ci

Maquette du site d'annonces immobilières **360-Immo.ci** (location et vente en Côte d'Ivoire).

Site en ligne : https://swikes.github.io/360-Immo/

> **Nouveau site en construction** dans le dossier [`site/`](site/README.md) (Next.js) : il reprend la maquette
> page par page et y ajoutera base de données, comptes, photos et paiements. La maquette ci-dessous reste en
> ligne et inchangée pendant ce temps.

## Contenu

| Fichier | Rôle |
|---|---|
| `index.html` | Point d'entrée : redirige vers l'accueil |
| `360-immo-*.html` | Les 10 pages du site (accueil, résultats, fiche du bien, publication, estimation, connexion, Mon Espace, documents, carte des prix, blog) |
| `css/commun.css` | Styles communs à toutes les pages : couleurs, ombres, arrondis, barre du haut, petits messages. Pour changer une couleur ou la hauteur de la barre du haut partout, c'est ici |
| `js/commun.js` | Ce qui est commun à toutes les pages : **la liste des liens du menu** (`MENU_SITE`, à modifier ici pour tout le site), le menu ☰ sur téléphone, le petit message en bas de l'écran (`showToast`) |
| `js/regles-biens.js` | **La liste des types de bien** (la même pour la publication, la recherche et les filtres) et **ce qui a du sens pour chaque type** : terrain sans pièces ni « meublé », villa jamais « dans un immeuble », vente sans prix par jour ou par mois, commodités de chaque type… Utilisé par la publication, les filtres des résultats, la recherche de l'accueil et l'estimation : une règle se change ici pour tout le site |
| `js/aide-surface.js` | Fenêtre « Comment calculer la surface ? » (logement, bureau, commerce ou terrain), ouverte depuis le champ Surface de la publication et de l'estimation |
| `js/villes-communes.js` | Liste des villes, communes et quartiers (un seul endroit à modifier) |
| `js/choix-lieu.js` | Liste déroulante avec recherche pour choisir une ville, une commune ou un quartier (la recherche de biens propose aussi les quartiers) ; sur téléphone, la liste s'ouvre toujours sous le champ |
| `js/verif-formulaire.js` | Vérification des formulaires (champs obligatoires, email, téléphone…) |
| `js/telephone.js` | Indicatif téléphonique de tous les pays devant chaque champ téléphone (Côte d'Ivoire par défaut, recherche par pays ou indicatif) et vérification du numéro selon le pays choisi |
| `tests/` | Tests automatiques |
| `site/` | Nouveau site (Next.js), avec ses propres tests : voir [site/README.md](site/README.md) ; en cas d'erreur sur Vercel ou Supabase : [site/DEPANNAGE.md](site/DEPANNAGE.md) |
| `video/` | **Vidéos de présentation** (motion design) pour les annonceurs et pour ceux qui cherchent un bien, faites à partir des écrans du site : voir [video/README.md](video/README.md) |

## Tests automatiques

À chaque envoi sur GitHub, les pages sont ouvertes dans un navigateur, **sur ordinateur et sur
téléphone**, et vérifiées :

- **Pages** (`tests/pages.spec.js`) : chargement sans erreur ; barre du haut identique sur toutes les pages,
  sur une ligne à toutes les largeurs (de 320 à 1366 px) ; même menu partout ; menu ☰ sur téléphone ;
  petits messages.
- **Liens** (`tests/liens.spec.js`) : aucun lien vers une page ou un script qui n'existe pas.
- **Largeur sur téléphone** (`tests/largeur-mobile.spec.js`) : aucune page (ni étape, fenêtre ou section)
  plus large que l'écran, à 320 et 390 px.
- **Parcours** (`tests/parcours.spec.js`) : recherche, filtres, visite, publication, estimation,
  connexion, inscription, documents, menu et favoris de Mon Espace, messages.
- **Formulaires** (`tests/formulaires.spec.js`) : un envoi incomplet ou invalide est refusé avec un message.
- **Villes et communes** (`tests/villes-communes.spec.js`) : recherche tolérante, champs liés, recherche par
  quartier de l'accueil aux résultats (annonces filtrées par ville, commune ou quartier).
- **Logique des biens** (`tests/regles-biens.spec.js`) : chaque page ne propose que les critères qui ont un sens
  pour le type de bien et la transaction ; publication, recherche et filtres proposent les mêmes types de bien ;
  Acheter / Louer / Publier mènent au bon endroit ; le résumé de la publication suit le formulaire.
- **Affichage** (`tests/affichage.spec.js`) : aide au calcul de la surface, prix de même style sur toutes les
  annonces, montants jamais pris pour des numéros de téléphone sur iPhone, page de connexion sans chevauchement,
  liste des lieux toujours sous le champ sur téléphone (même clavier ouvert).
- **Téléphone** (`tests/telephone.spec.js`) : choix du pays, numéro vérifié selon le pays, indicatif détecté
  dans un numéro collé, numéro obligatoire à l'inscription.

### Voir les résultats sur GitHub

- Sur une pull request ou un commit : ✅ tous les tests passent, ❌ au moins un échoue. La ligne **« Pages, boutons et
  formulaires »** résume tout : GitHub refuse la fusion tant qu'elle n'est pas verte (règle « Test before merge » ; ne
  pas renommer cette ligne dans `.github/workflows/tests.yml`).
- Seul l'utile est joué (`.github/tri-essais.sh`) : rien pour un guide (`.md`), une vidéo ou une méthode ; les tests du
  site, sur 3 machines (environ 4 minutes), quand `site/` change ; tout quand l'ancienne maquette ou un réglage change. « Skipped » : rien
  à vérifier. Tout rejouer : onglet **Actions** → « Tests automatiques » → **Run workflow**.
- Détail : onglet **Actions** → dernier passage de « Tests automatiques ». En bas de la page, les **rapports**
  (`rapport-tests`, et `rapport-nouveau-site-1` à `-3`) se téléchargent ; ils contiennent, pour chaque échec, une
  capture d'écran.

### Lancer les tests sur un ordinateur

Il faut [Node.js](https://nodejs.org) (version 18 ou plus) et Python 3.

```bash
npm install
npx playwright install chromium
npm test                   # tous les tests (ordinateur + téléphone)
npm run test:telephone     # seulement la version téléphone
npm run rapport            # ouvrir le rapport détaillé
```
