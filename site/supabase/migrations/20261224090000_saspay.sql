-- ══════════════════════════════════════════════════════════════════════════════
--  360Immo.ci — Paiement par SasPay (agrégateur Mobile Money)
-- ══════════════════════════════════════════════════════════════════════════════
--  Le serveur du site ouvre une page de paiement chez SasPay (« session »), y envoie l'annonceur, puis relit l'état
--  réel du paiement chez SasPay avant de confirmer (lib/saspay.ts). Ici : garder la session de chaque paiement, pour
--  renvoyer toujours sur la même page (double clic, page rechargée) et pour revérifier ce qui reste en attente.
--  Tout est réservé au serveur du site (clé secrète).

alter table public.paiements
  add column session text,            -- identifiant de la page de paiement chez l'agrégateur
  add column session_adresse text;    -- son adresse, où l'annonceur paie

create index paiements_a_verifier on public.paiements (fournisseur, cree_le desc) where statut in ('en_attente', 'echouee');
create index paiements_transaction on public.paiements (transaction);

-- Présenter un paiement à l'agrégateur : comme avant (…_offres.sql), avec le nom de famille (demandé par SasPay), la
-- session déjà ouverte et la date du paiement
create or replace function public.paiement_a_payer(paiement uuid, fournisseur text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  p public.paiements;
begin
  update public.paiements x set fournisseur = paiement_a_payer.fournisseur
   where x.id = paiement and x.statut = 'en_attente'
  returning * into p;
  if p.id is null then
    select * into p from public.paiements x where x.id = paiement;
  end if;
  if p.id is null then return null; end if;
  return jsonb_build_object(
    'id', p.id, 'reference', p.reference, 'statut', p.statut, 'montant', p.montant, 'offre', p.offre,
    'nom', (select o.nom from public.offres o where o.cle = p.offre), 'annonce', p.annonce,
    'email', (select u.email from auth.users u where u.id = p.profil_id),
    'prenom', (select pr.prenom from public.profils pr where pr.id = p.profil_id),
    'nom_famille', (select pr.nom from public.profils pr where pr.id = p.profil_id),
    'session', p.session, 'session_adresse', p.session_adresse, 'cree_le', p.cree_le);
end $$;

-- Garder la page de paiement ouverte chez l'agrégateur. La première gardée reste : deux clics en même temps mènent à
-- la même page, donc au même paiement. Renvoie l'adresse où payer (null : paiement déjà traité ou inconnu).
create function public.noter_session_paiement(paiement uuid, session text, adresse text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  retenue text;
begin
  update public.paiements x
     set session = coalesce(x.session, noter_session_paiement.session),
         session_adresse = coalesce(x.session_adresse, noter_session_paiement.adresse)
   where x.id = paiement and x.statut = 'en_attente'
  returning x.session_adresse into retenue;
  return retenue;
end $$;

-- Paiements à revérifier chez l'agrégateur, les plus récents d'abord : en attente, ou notés échoués depuis moins de
-- 2 jours (le client peut réessayer sur la même page et finir par payer). « montant » : seulement ce montant (avis
-- reçu de l'agrégateur) ; « transaction » : aucun si cette transaction a déjà payé un achat (avis reçu après le retour
-- de l'annonceur). Sans page de paiement ouverte : seulement après un jour (à clore).
create function public.paiements_a_verifier(fournisseur text, montant integer default null, nombre integer default 50, transaction text default null)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'reference', p.reference, 'statut', p.statut, 'montant', p.montant,
                                               'session', p.session, 'cree_le', p.cree_le) order by p.cree_le desc), '[]')
  from (
    select * from public.paiements x
    where x.fournisseur = paiements_a_verifier.fournisseur
      and (x.statut = 'en_attente' or (x.statut = 'echouee' and x.session is not null and x.echouee_le > now() - interval '2 days'))
      and (x.session is not null or x.cree_le < now() - interval '1 day')
      and (paiements_a_verifier.montant is null or x.montant = paiements_a_verifier.montant)
      and not exists (select 1 from public.paiements y
                      where y.transaction = paiements_a_verifier.transaction and y.fournisseur = paiements_a_verifier.fournisseur
                        and y.statut in ('payee', 'remboursee'))
    order by x.cree_le desc
    limit greatest(1, least(nombre, 200))
  ) p;
$$;

revoke execute on function
  public.noter_session_paiement(uuid, text, text), public.paiements_a_verifier(text, integer, integer, text)
from public, anon, authenticated;
grant execute on function
  public.noter_session_paiement(uuid, text, text), public.paiements_a_verifier(text, integer, integer, text)
to service_role;
