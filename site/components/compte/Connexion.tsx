"use client";

/*
 * Page « Connexion » : onglets Se connecter / S'inscrire (comme la maquette 360-immo-login.html).
 *   /connexion                     → se connecter
 *   /connexion?mode=inscription    → créer un compte
 *   Une fois connecté ou inscrit : page d'accueil (avec un message de bienvenue), pour chercher un bien.
 *   /connexion?suite=/publier      → après la connexion, retour à la page demandée (publier, Mon Espace…)
 *   /connexion?oubli=1             → fenêtre « Mot de passe oublié » ouverte
 * Connexion par e-mail et mot de passe ; Google, Facebook et WhatsApp : bientôt.
 * Contrôle anti-robot (lib/anti-robot.ts) s'il est réglé : connexion, inscription, nouveau lien de confirmation ;
 * seulement dans l'onglet ouvert (jamais de contrôle dans un panneau caché).
 */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Icone, { IconeFacebook, IconeGoogle, IconeWhatsApp } from "@/components/Icone";
import { useAntiRobot } from "@/lib/anti-robot";
import { messageErreur, useCompte } from "@/lib/compte";
import { relancerEmails } from "@/lib/relance-emails";
import { seSouvenir, supabase } from "@/lib/supabase";
import BlocTelephones, { TELEPHONES_VIDES, champsTelephones, erreurTelephones, type Telephones } from "./BlocTelephones";
import { ChampMotDePasse, ChampTexte, emailValide } from "./Champs";
import MotDePasseOublie from "./MotDePasseOublie";
import f from "./Formulaire.module.css";
import s from "./Connexion.module.css";

type Mode = "connexion" | "inscription";

export default function Connexion() {
  // Onglet et page de retour lus dans l'adresse : en attendant, la page s'affiche déjà sur « Se connecter »
  return (
    <Suspense fallback={<Page mode="connexion" suite="/" oubli={false} />}>
      <PageAvecAdresse />
    </Suspense>
  );
}

function PageAvecAdresse() {
  const p = useSearchParams();
  const suite = p.get("suite") ?? "";
  // Seulement une page du site (« /publier »), jamais une autre adresse (« //site.com », « /\site.com »…)
  const suiteSure = /^\/(?![/\\])[^\s\\]*$/.test(suite) ? suite : "/";
  return (
    <Page mode={p.get("mode") === "inscription" ? "inscription" : "connexion"} suite={suiteSure} oubli={p.get("oubli") === "1"} />
  );
}

function Page({ mode: modeInitial, suite, oubli }: { mode: Mode; suite: string; oubli: boolean }) {
  const [mode, setMode] = useState<Mode>(modeInitial);
  const { etat } = useCompte();
  const router = useRouter();
  const destination = useRef<string | null>(null);

  // Déjà connecté (ou tout juste connecté) : direction l'accueil, ou la page demandée
  useEffect(() => {
    if (etat === "connecte") router.replace(destination.current ?? suite);
  }, [etat, router, suite]);
  // Page ouverte après une connexion ou une inscription (Supabase annonce la connexion avant la fin de
  // l'envoi : la destination est choisie avant) ; null : envoi échoué, on reste ici
  const preparer = (evenement: "connexion" | "inscription" | null) => {
    destination.current = !evenement ? null : suite === "/" ? `/?bienvenue=${evenement}` : suite;
  };

  const onglet = (m: Mode, texte: string) => (
    <button
      type="button"
      role="tab"
      id={`onglet-${m}`}
      aria-selected={mode === m}
      aria-controls={`panneau-${m}`}
      className={`${s.onglet} ${mode === m ? s.ongletActif : ""}`}
      onClick={() => setMode(m)}
    >
      {texte}
    </button>
  );

  return (
    <section className={s.page}>
      <aside className={s.presentation} aria-hidden="true">
        <div className={s.decor} />
        <h2 className={s.slogan}>
          Votre prochain chez-vous commence <em>ici</em>
        </h2>
        <p className={s.texte}>
          Rejoignez les Ivoiriens qui trouvent, louent et vendent leurs biens immobiliers sur 360Immo.ci.
        </p>
        <ul className={s.atouts}>
          <li>
            <Icone nom="maison" taille={17} /> Publiez vos annonces gratuitement
          </li>
          <li>
            <IconeWhatsApp taille={16} /> Soyez contacté directement, par téléphone ou WhatsApp
          </li>
          <li>
            <Icone nom="coeur" taille={17} /> Gardez vos biens favoris et vos recherches
          </li>
          <li>
            <Icone nom="bouclier" taille={17} /> Annonces vérifiées par l&apos;équipe 360Immo.ci
          </li>
        </ul>
      </aside>

      <div className={s.colonne}>
        <div className={s.formulaires}>
          <div className={s.onglets} role="tablist" aria-label="Connexion ou inscription">
            {onglet("connexion", "Se connecter")}
            {onglet("inscription", "S'inscrire")}
          </div>

          {etat === "indisponible" && (
            <p className={`${f.message} ${f.messageInfo}`}>
              <Icone nom="horloge" taille={16} />
              Les comptes ouvrent bientôt sur le nouveau site : l&apos;inscription et la connexion ne sont pas encore
              possibles.
            </p>
          )}
          {etat === "connecte" && (
            <p className={`${f.message} ${f.messageSucces}`} role="status">
              <Icone nom="valide" taille={16} />
              Vous êtes connecté. Un instant…
            </p>
          )}

          <div id="panneau-connexion" role="tabpanel" aria-labelledby="onglet-connexion" hidden={mode !== "connexion"}>
            <FormulaireConnexion actif={mode === "connexion"} versInscription={() => setMode("inscription")} oubliOuvert={oubli} preparer={preparer} />
          </div>
          <div id="panneau-inscription" role="tabpanel" aria-labelledby="onglet-inscription" hidden={mode !== "inscription"}>
            <FormulaireInscription
              actif={mode === "inscription"}
              versConnexion={() => setMode("connexion")}
              preparer={preparer}
            />
          </div>
        </div>
      </div>
    </section>
  );
}

// ── Google, Facebook, WhatsApp : boutons prêts, masqués jusqu'à leur mise en service ──
// Un bouton « Bientôt » décevait au moment de s'inscrire (audit M5). Une fois la connexion branchée dans Supabase
// (Authentication → Providers), passer BOUTONS_SOCIAUX à true et remplacer le message « arrive bientôt ».
const BOUTONS_SOCIAUX = false;

function BoutonsSociaux({ texte }: { texte: string }) {
  const [info, setInfo] = useState("");
  const bouton = (nom: string, icone: ReactNode, couleur?: string) => (
    <button
      type="button"
      className={f.social}
      style={couleur ? { color: couleur } : undefined}
      onClick={() => setInfo(`${texte} ${nom} arrive bientôt. En attendant, utilisez votre e-mail et un mot de passe.`)}
    >
      {icone}
      {nom}
      <span className={f.bientot}>Bientôt</span>
    </button>
  );
  return (
    <>
      <div className={f.separateur}>ou continuer avec</div>
      <div className={f.sociaux}>
        {bouton("Google", <IconeGoogle />)}
        {bouton("Facebook", <IconeFacebook />, "#1565D8")}
        {bouton("WhatsApp", <IconeWhatsApp taille={16} />, "#0F7A40")}
      </div>
      {info && (
        <p className={`${f.message} ${f.messageInfo}`} role="status">
          <Icone nom="horloge" taille={16} />
          {info}
        </p>
      )}
    </>
  );
}

// Adresse du lien de confirmation envoyé par e-mail à l'inscription (Supabase → « Confirm email ») : l'accueil,
// avec le message de bienvenue
const retourInscription = () => `${window.location.origin}/?bienvenue=inscription`;

// ── Se connecter ──
type Preparer = (evenement: "connexion" | "inscription" | null) => void;
type PropsConnexion = { actif: boolean; versInscription: () => void; oubliOuvert: boolean; preparer: Preparer };

function FormulaireConnexion({ actif, versInscription, oubliOuvert, preparer }: PropsConnexion) {
  const Titre = actif ? "h1" : "h2"; // un seul titre principal : celui de l'onglet ouvert
  const [email, setEmail] = useState("");
  const [mdp, setMdp] = useState("");
  const [souvenir, setSouvenir] = useState(true);
  const [erreurs, setErreurs] = useState<{ email?: string; mdp?: string }>({});
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [oubli, setOubli] = useState(oubliOuvert);
  // E-mail pas encore confirmé : on propose d'envoyer un nouveau lien (le premier a pu expirer ou se perdre)
  const [nonConfirme, setNonConfirme] = useState("");
  const [renvoi, setRenvoi] = useState<{ etat: "envoi" | "fait" | "erreur"; texte?: string } | null>(null);
  const { actif: antiRobotActif, zone: zoneAntiRobot, jeton: jetonAntiRobot } = useAntiRobot();

  const envoyer = async (e: FormEvent) => {
    e.preventDefault();
    const err = {
      email: emailValide(email) ? undefined : "Veuillez saisir un e-mail valide.",
      mdp: mdp ? undefined : "Veuillez saisir votre mot de passe.",
    };
    setErreurs(err);
    setErreur("");
    setNonConfirme("");
    setRenvoi(null);
    if (err.email || err.mdp) return;
    const sb = supabase();
    if (!sb) return setErreur(messageErreur(new Error("indisponible")));
    setEnvoi(true);
    let captchaToken: string | undefined;
    try {
      captchaToken = await jetonAntiRobot();
    } catch (x) {
      setEnvoi(false);
      return setErreur(messageErreur(x));
    }
    seSouvenir(souvenir);
    preparer("connexion");
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password: mdp, options: { captchaToken } });
    setEnvoi(false);
    if (error) {
      preparer(null);
      setErreur(messageErreur(error));
      if (error.code === "email_not_confirmed") setNonConfirme(email.trim());
    }
  };

  const renvoyerLien = async () => {
    const sb = supabase();
    if (!sb) return;
    setRenvoi({ etat: "envoi" });
    try {
      const { error } = await sb.auth.resend({
        type: "signup", email: nonConfirme, options: { emailRedirectTo: retourInscription(), captchaToken: await jetonAntiRobot() },
      });
      setRenvoi(error ? { etat: "erreur", texte: messageErreur(error) } : { etat: "fait" });
    } catch (x) {
      setRenvoi({ etat: "erreur", texte: messageErreur(x) });
    }
  };

  return (
    <>
    <form className={f.formulaire} onSubmit={envoyer} noValidate>
      <div className={s.entete}>
        <span className={s.surtitre}>Bon retour</span>
        <Titre className={s.titre}>Connectez-vous</Titre>
        <p className={s.sousTitre}>
          Pas encore de compte ?{" "}
          <button type="button" className={f.lien} onClick={versInscription}>
            Créer un compte gratuitement
          </button>
        </p>
      </div>
      <ChampTexte
        etiquette="E-mail"
        icone="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        placeholder="votre@email.com"
        valeur={email}
        onChange={setEmail}
        erreur={erreurs.email}
      />
      <ChampMotDePasse
        etiquette="Mot de passe"
        autoComplete="current-password"
        placeholder="Votre mot de passe"
        valeur={mdp}
        onChange={setMdp}
        erreur={erreurs.mdp}
      />
      <div className={s.ligneOptions}>
        <label className={f.case}>
          <input type="checkbox" checked={souvenir} onChange={(e) => setSouvenir(e.target.checked)} />
          Se souvenir de moi
        </label>
        <button type="button" className={f.lien} onClick={() => setOubli(true)}>
          Mot de passe oublié ?
        </button>
      </div>
      {antiRobotActif && actif && <div ref={zoneAntiRobot} className={f.antiRobot} />}
      {erreur && (
        <p className={`${f.message} ${f.messageErreur}`} role="alert">
          <Icone nom="cadenas" taille={16} />
          {erreur}
        </p>
      )}
      {nonConfirme && renvoi?.etat !== "fait" && (
        <button type="button" className={f.lien} onClick={renvoyerLien} disabled={renvoi?.etat === "envoi"}>
          {renvoi?.etat === "envoi" ? "Envoi du lien…" : "Recevoir un nouveau lien de confirmation"}
        </button>
      )}
      {renvoi?.etat === "fait" && (
        <p className={`${f.message} ${f.messageSucces}`} role="status">
          <Icone nom="email" taille={16} />
          <span>
            Un nouveau lien de confirmation a été envoyé à <strong>{nonConfirme}</strong>. Ouvrez-le, puis
            connectez-vous.
          </span>
        </p>
      )}
      {renvoi?.etat === "erreur" && (
        <p className={`${f.message} ${f.messageErreur}`} role="alert">
          <Icone nom="email" taille={16} />
          {renvoi.texte}
        </p>
      )}
      <button type="submit" className={f.bouton} disabled={envoi}>
        <Icone nom="entree" taille={17} />
        {envoi ? "Connexion…" : "Se connecter"}
      </button>
      {BOUTONS_SOCIAUX && <BoutonsSociaux texte="La connexion avec" />}
    </form>
    {oubli && <MotDePasseOublie fermer={() => setOubli(false)} emailInitial={email} />}
    </>
  );
}

// ── Créer un compte ──
type PropsInscription = { actif: boolean; versConnexion: () => void; preparer: Preparer };

function FormulaireInscription({ actif, versConnexion, preparer }: PropsInscription) {
  const Titre = actif ? "h1" : "h2";
  const [agence, setAgence] = useState(false);
  const [prenom, setPrenom] = useState("");
  const [nom, setNom] = useState("");
  const [nomAgence, setNomAgence] = useState("");
  const [email, setEmail] = useState("");
  const [tels, setTels] = useState<Telephones>(TELEPHONES_VIDES);
  const [mdp, setMdp] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [conditions, setConditions] = useState(false);
  const [erreurs, setErreurs] = useState<Record<string, string | undefined>>({});
  const { actif: antiRobotActif, zone: zoneAntiRobot, jeton: jetonAntiRobot } = useAntiRobot();
  const [erreur, setErreur] = useState("");
  const [envoi, setEnvoi] = useState(false);
  const [aConfirmer, setAConfirmer] = useState("");

  // Le message d'erreur des numéros disparaît dès qu'on les corrige
  const changerTels = (t: Telephones) => {
    setTels(t);
    if (erreurs.tels) setErreurs({ ...erreurs, tels: undefined });
  };

  const envoyer = async (e: FormEvent) => {
    e.preventDefault();
    const err: Record<string, string | undefined> = {
      prenom: prenom.trim() ? undefined : "Indiquez votre prénom.",
      nom: nom.trim() ? undefined : "Indiquez votre nom.",
      agence: !agence || nomAgence.trim().length >= 2 ? undefined : "Indiquez le nom de votre agence.",
      email: emailValide(email) ? undefined : "E-mail invalide.",
      tels: erreurTelephones(tels) || undefined,
      mdp: mdp.length >= 8 ? undefined : "Au moins 8 caractères.",
      confirmation: confirmation === mdp ? undefined : "Les mots de passe ne correspondent pas.",
    };
    setErreurs(err);
    setErreur(conditions ? "" : "Veuillez accepter les conditions d'utilisation pour continuer.");
    const premiere = Object.keys(err).find((k) => err[k]);
    if (premiere || !conditions) return;

    const sb = supabase();
    if (!sb) return setErreur(messageErreur(new Error("indisponible")));
    setEnvoi(true);
    // Un compte par e-mail et par numéro : prévenu avant l'envoi (la base refuse de toute façon)
    const telephone = champsTelephonesPourInscription(tels).telephone ?? null;
    const { data: deja } = await sb.rpc("inscription_possible", { adresse: email.trim(), numero: telephone });
    const pris = deja as { email: "deja" | "jetable" | null; telephone: "deja" | null } | null;
    if (pris?.email || pris?.telephone) {
      setEnvoi(false);
      // e-mail déjà inscrit (même écrit autrement) : se connecter ; adresse jetable ou numéro pris : à corriger
      if (pris.email === "deja") setErreur(messageErreur({ code: "user_already_exists" }));
      return setErreurs({
        email: pris.email === "jetable" ? "Adresse e-mail jetable : utilisez votre adresse habituelle." : undefined,
        tels: pris.telephone ? "Ce numéro est déjà utilisé par un autre compte. S'il est à vous, contactez l'équipe 360Immo.ci : elle peut le libérer." : undefined,
      });
    }
    let captchaToken: string | undefined;
    try {
      captchaToken = await jetonAntiRobot();
    } catch (x) {
      setEnvoi(false);
      return setErreur(messageErreur(x));
    }
    seSouvenir(true);
    preparer("inscription");
    const { data, error } = await sb.auth.signUp({
      email: email.trim(),
      password: mdp,
      options: {
        // Ce que la base range dans le profil (supabase/migrations : creer_profil)
        data: {
          prenom: prenom.trim(),
          nom: nom.trim(),
          ...champsTelephonesPourInscription(tels),
          ...(agence ? { agence: nomAgence.trim() } : {}),
        },
        emailRedirectTo: retourInscription(),
        captchaToken,
      },
    });
    setEnvoi(false);
    if (!error && agence) relancerEmails(); // demande de compte agence : l'équipe est prévenue tout de suite
    if (data.session) return; // connecté tout de suite : direction l'accueil
    preparer(null);
    if (error) setErreur(messageErreur(error));
    else setAConfirmer(email.trim()); // confirmation de l'e-mail demandée par Supabase
  };

  if (aConfirmer) {
    return (
      <div className={f.formulaire}>
        <div className={s.entete}>
          <span className={s.surtitre}>Presque terminé</span>
          <Titre className={s.titre}>Vérifiez vos e-mails</Titre>
        </div>
        <p className={`${f.message} ${f.messageSucces}`} role="status">
          <Icone nom="email" taille={16} />
          <span>
            Un lien de confirmation a été envoyé à <strong>{aConfirmer}</strong>. Ouvrez-le pour activer votre compte,
            puis connectez-vous.
          </span>
        </p>
        <button type="button" className={f.bouton} onClick={versConnexion}>
          Se connecter
        </button>
      </div>
    );
  }

  return (
    <form className={f.formulaire} onSubmit={envoyer} noValidate>
      <div className={s.entete}>
        <span className={s.surtitre}>Bienvenue</span>
        <Titre className={s.titre}>Créer un compte</Titre>
        <p className={s.sousTitre}>
          Déjà inscrit ?{" "}
          <button type="button" className={f.lien} onClick={versConnexion}>
            Se connecter
          </button>
        </p>
      </div>

      <fieldset className={f.groupe}>
        <legend className={f.etiquette}>Je suis</legend>
        <div className={s.typesCompte}>
          {[
            { oui: false, titre: "Particulier", texte: "Je cherche un bien, ou je publie le mien", icone: "personne" as const },
            { oui: true, titre: "Agence", texte: "Agence immobilière, validée par notre équipe", icone: "maison" as const },
          ].map((t) => (
            <label key={t.titre} className={`${s.typeCompte} ${agence === t.oui ? s.typeChoisi : ""}`}>
              <input
                type="radio"
                name="type-compte"
                className="lecteur-ecran"
                checked={agence === t.oui}
                onChange={() => setAgence(t.oui)}
              />
              <span className={s.typeIcone}>
                <Icone nom={t.icone} taille={18} />
              </span>
              <span className={s.typeTitre}>{t.titre}</span>
              <span className={s.typeTexte}>{t.texte}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className={f.deuxColonnes}>
        <ChampTexte etiquette="Prénom" icone="personne" autoComplete="given-name" placeholder="Kouamé" valeur={prenom} onChange={setPrenom} erreur={erreurs.prenom} obligatoire />
        <ChampTexte etiquette="Nom" icone="personne" autoComplete="family-name" placeholder="Assouan" valeur={nom} onChange={setNom} erreur={erreurs.nom} obligatoire />
      </div>
      {agence && (
        <ChampTexte
          etiquette="Nom de l'agence"
          icone="maison"
          autoComplete="organization"
          placeholder="Ex : Kamika Immobilier"
          valeur={nomAgence}
          onChange={setNomAgence}
          erreur={erreurs.agence}
          aide="Réservé aux agences immobilières : l'équipe 360Immo.ci vérifie chaque agence avant de l'activer ; en attendant, vous publiez comme particulier. Propriétaire ? Choisissez « Particulier » : vous pouvez aussi publier vos biens."
          obligatoire
        />
      )}
      <ChampTexte etiquette="E-mail" icone="email" type="email" autoComplete="email" inputMode="email" placeholder="votre@email.com" valeur={email} onChange={setEmail} erreur={erreurs.email} obligatoire />
      <BlocTelephones valeur={tels} onChange={changerTels} erreur={erreurs.tels} />
      <ChampMotDePasse etiquette="Mot de passe" autoComplete="new-password" placeholder="Min. 8 caractères" valeur={mdp} onChange={setMdp} erreur={erreurs.mdp} avecForce obligatoire />
      <ChampMotDePasse etiquette="Confirmer le mot de passe" autoComplete="new-password" placeholder="Répétez le mot de passe" valeur={confirmation} onChange={setConfirmation} erreur={erreurs.confirmation} obligatoire />

      <label className={f.case}>
        <input type="checkbox" checked={conditions} onChange={(e) => setConditions(e.target.checked)} />
        <span>
          J&apos;accepte les{" "}
          <a href="/cgu" target="_blank" rel="noopener" className={f.lien}>Conditions générales d&apos;utilisation</a> et la{" "}
          <a href="/confidentialite" target="_blank" rel="noopener" className={f.lien}>Politique de confidentialité</a> de 360Immo.ci
          (s&apos;ouvrent dans un nouvel onglet)
        </span>
      </label>
      {antiRobotActif && actif && <div ref={zoneAntiRobot} className={f.antiRobot} />}
      {erreur && (
        <p className={`${f.message} ${f.messageErreur}`} role="alert">
          <Icone nom="personne" taille={16} />
          {erreur}
        </p>
      )}
      <button type="submit" className={f.bouton} disabled={envoi}>
        <Icone nom="valide" taille={17} />
        {envoi ? "Création du compte…" : "Créer mon compte"}
      </button>
      {BOUTONS_SOCIAUX && <BoutonsSociaux texte="L'inscription avec" />}
    </form>
  );
}

/** Numéros pour l'inscription (clés lues par la base : telephone, whatsapp, telephone2, whatsapp2, telephone2_type) */
function champsTelephonesPourInscription(t: Telephones) {
  const c = champsTelephones(t);
  return {
    telephone: c.telephone,
    whatsapp: c.telephone_whatsapp,
    ...(c.telephone2 ? { telephone2: c.telephone2, whatsapp2: c.telephone2_whatsapp, telephone2_type: c.telephone2_type } : {}),
  };
}

