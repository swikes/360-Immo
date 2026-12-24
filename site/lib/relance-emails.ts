/*
 * Après un message, une demande de visite, une réponse, ou une demande à l'équipe (annonce ou documents à vérifier,
 * compte agence, annonce signalée) ou une décision de l'équipe (annonce publiée ou refusée, documents, compte…) : le site
 * demande l'envoi immédiat des e-mails en attente (app/api/notifications). Sans réponse, rien n'est perdu : l'envoi du matin s'en charge.
 */
export function relancerEmails() {
  try {
    void fetch("/api/notifications", { method: "POST", keepalive: true }).catch(() => {});
  } catch {
    // navigateur sans fetch : l'envoi du matin s'en charge
  }
}
