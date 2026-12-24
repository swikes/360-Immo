/*
 * « Signaler cette annonce » : les raisons proposées. Utilisable partout (fiche, Administration → Signalements, e-mail à
 * l'équipe) ; l'envoi est dans lib/admin.ts.
 */

export type MotifSignalement = "arnaque" | "indisponible" | "photos" | "prix" | "doublon" | "autre";

export const MOTIFS_SIGNALEMENT: Record<MotifSignalement, { texte: string; aide: string }> = {
  arnaque: { texte: "Arnaque ou demande d'argent suspecte", aide: "On vous demande de payer avant la visite, le bien semble ne pas exister…" },
  indisponible: { texte: "Bien déjà loué ou vendu", aide: "L'annonceur vous a dit que le bien n'est plus disponible." },
  photos: { texte: "Photos ou description trompeuses", aide: "Le bien ne ressemble pas à l'annonce, photos prises ailleurs…" },
  prix: { texte: "Prix faux ou trompeur", aide: "Le prix annoncé n'est pas le vrai prix, frais cachés…" },
  doublon: { texte: "Annonce en double", aide: "Le même bien est publié plusieurs fois." },
  autre: { texte: "Autre raison", aide: "Expliquez en quelques mots." },
};
