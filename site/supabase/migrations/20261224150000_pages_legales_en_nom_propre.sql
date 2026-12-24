-- =====================================================================================================================
--  360Immo.ci — Pages légales publiables avant la création de l'entreprise (site édité par une personne, en son nom)
-- =====================================================================================================================
--  La loi n° 2013-546 du 30 juillet 2013 (article 5) prévoit le cas d'une personne physique : nom et prénoms, adresse
--  complète, e-mail et téléphone ; le RCCM et le numéro fiscal seulement si elle y est soumise. Donc :
--   - mentions légales : trois « [à compléter] » restent (nom et prénoms, adresse, téléphone), à remplir dans
--     Administration → Pages du site. JAMAIS ici : ce dépôt est public ;
--   - CGU, confidentialité : elles renvoient aux mentions légales, plus rien à compléter ;
--   - prestataires à jour : Cloudflare (contrôle anti-robot), SasPay (paiement des offres), adresses de Supabase et Brevo ;
--   - aucune déclaration à l'ARTCI n'est annoncée tant qu'elle n'est pas obtenue : rappel dans les notes.
--  Seuls les passages d'origine sont remplacés : ce que l'équipe a déjà modifié dans l'Administration est gardé.
--  Rien n'est publié ici. Le jour où l'entreprise existe : mettre son nom, son RCCM et son siège dans les mentions légales.
-- =====================================================================================================================

update public.pages_site set
  contenu = replace(replace(replace(replace(replace(contenu,
    $a$Le site 360Immo.ci ([à compléter : adresse définitive du site, par exemple https://360immo.ci]) est édité par :

- **[à compléter : nom de la société]**, [à compléter : forme juridique] au capital de [à compléter] FCFA ;
- siège social : [à compléter : adresse complète], Côte d'Ivoire ;
- registre du commerce et du crédit mobilier (RCCM) : [à compléter] ;
- numéro de compte contribuable : [à compléter] ;
- téléphone : [à compléter] ; e-mail : [à compléter].

**Directeur de la publication** : [à compléter : nom et fonction].$a$,
    $b$Le site 360Immo.ci (https://www.360immo.ci) est édité par une personne physique, en son nom propre :

- **[à compléter : vos nom et prénoms]** ;
- adresse : [à compléter : adresse complète (ville, commune, quartier, rue ou repère)], Côte d'Ivoire ;
- téléphone : [à compléter : numéro de téléphone] ;
- e-mail : contact@360immo.ci.

L'éditeur est aussi le directeur de la publication.$b$),
    $a$sont hébergées par Supabase Inc. ([à compléter : adresse de Supabase Inc.]), sur des serveurs$a$,
    $b$sont hébergées par Supabase Pte. Ltd., 65 Chulia Street #38-02/03, OCBC Centre, Singapour 049513 (supabase.com), sur des serveurs$b$),
    $a$Brevo (Sendinblue SAS), 106 boulevard Haussmann, 75008 Paris, France (brevo.com)$a$,
    $b$Brevo, 9-17 rue Salneuve, 75017 Paris, France (brevo.com)$b$),
    $a$

Déclaration auprès de l'Autorité de Régulation des Télécommunications/TIC de Côte d'Ivoire (ARTCI) : [à compléter : référence de la déclaration ou de l'autorisation].$a$, ''),
    $a$ses outils appartiennent à [à compléter : nom de la société].$a$,
    $b$ses outils appartiennent à l'éditeur du site.$b$),
  notes = 'Version « personne physique », publiable avant la création de l''entreprise.
Avant de publier : remplacer les 3 « [à compléter] » (nom et prénoms, adresse, téléphone). Ces informations seront publiques.
À faire vérifier par un juriste :
- Liste des mentions obligatoires (loi n° 2013-546 du 30 juillet 2013, article 5).
À ajouter ensuite :
- Dès que l''entreprise est immatriculée : son nom, sa forme, son capital s''il y en a un, son siège, son RCCM ; le numéro de compte contribuable si elle est assujettie à la TVA.
- Dès que l''ARTCI a répondu : la référence de la déclaration ou de l''autorisation.'
where slug = 'mentions-legales' and contenu like '%[à compléter : nom de la société]%';

update public.pages_site set
  contenu = replace(contenu,
    $a$édité par [à compléter : nom de la société] (« 360Immo.ci », « nous »)$a$,
    $b$édité par la personne indiquée dans les [mentions légales](/mentions-legales) (« 360Immo.ci », « nous »)$b$),
  notes = replace(notes, $a$- Remplacer les « [à compléter] » (nom de la société).
$a$, '')
where slug = 'cgu';

update public.pages_site set
  contenu = replace(replace(replace(replace(contenu,
    $a$Le responsable du traitement est [à compléter : nom de la société, adresse du siège]. Pour$a$,
    $b$Le responsable du traitement est l'éditeur du site, dont le nom et l'adresse figurent dans les [mentions légales](/mentions-legales). Pour$b$),
    $a$### Les documents de vérification$a$,
    $b$### Vos achats

Si vous achetez une offre payante pour une annonce : l'offre, le montant, la date et l'état du paiement. Le paiement se fait sur la page de notre prestataire : nous ne recevons ni votre code secret, ni les identifiants de votre compte Mobile Money.

### Les documents de vérification$b$),
    $a$Brevo (envoi des e-mails, en France).$a$,
    $b$Brevo (envoi des e-mails, en France), Cloudflare (contrôle anti-robot de l'inscription, de la connexion et du formulaire de contact : votre adresse IP et des informations techniques de votre navigateur) et, seulement si vous achetez une offre, SasPay (paiement Mobile Money : votre nom, votre e-mail, l'offre et son montant).$b$),
    $a$ Ce transfert hors de Côte d'Ivoire fait l'objet de [à compléter : référence de la déclaration ou de l'autorisation de l'ARTCI].$a$,
    $b$ Les prestataires cités plus haut peuvent traiter certaines données techniques dans d'autres pays.$b$),
  notes = replace(notes,
    $a$- Remplacer les « [à compléter] » : société responsable du traitement, adresse, référence ARTCI du transfert des données hors de Côte d'Ivoire.
$a$,
    $b$- ARTCI : la déclaration et la demande de transfert hors de la CEDEAO (hébergement à Paris) sont à déposer ; ajouter leur référence dans « Où sont vos données ? » une fois obtenues.
- Paiements : durée de conservation des achats à fixer (règles comptables), à ajouter dans « Combien de temps nous les gardons ».
- Cloudflare et SasPay : pays où ils traitent les données, à vérifier dans leurs conditions.
$b$)
where slug = 'confidentialite';

update public.pages_site set
  contenu = replace(contenu,
    $a$- Les liens WhatsApp, Google Maps ou e-mail ouvrent ces services$a$,
    $b$- Un contrôle anti-robot de Cloudflare (Turnstile) protège l'inscription, la connexion, le mot de passe oublié et le formulaire de contact : votre navigateur le charge depuis les serveurs de Cloudflare.
- Les liens WhatsApp, Google Maps ou e-mail ouvrent ces services$b$)
where slug = 'cookies' and contenu not like '%Turnstile%';
