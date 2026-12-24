-- ════════════════════════════════════════════════════════════════════════════
-- Alertes de l'équipe : savoir tout de suite qu'une demande vient d'arriver
--   Par e-mail : annonce envoyée (ou modifiée) à vérifier, documents à vérifier, demande de compte agence, annonce
--     signalée → un e-mail à chaque administrateur (modèle « equipe », site/lib/emails.ts). Le formulaire Contact et les
--     visites « Bien visité » payées avaient déjà le leur.
--   Sur le site : compteurs() donne aussi à l'équipe ce qui attend et les dernières demandes (cloche de la barre du haut,
--     site/components/admin/AlertesEquipe.tsx).
-- Contre les rafales (Brevo gratuit : 300 e-mails par jour pour tout le site) : pour chaque administrateur, 10 e-mails
-- par heure et 60 par jour au plus, 3 par heure pour une même demande. Au-delà, la cloche continue de tout montrer.
-- ════════════════════════════════════════════════════════════════════════════

alter table public.notifications drop constraint notifications_modele_check,
  add constraint notifications_modele_check
    check (modele in ('message', 'visite', 'rappel', 'alerte', 'fin_annonce', 'moderation', 'compte', 'contact', 'offre',
      'reponse_contact', 'equipe'));

-- ══ Un e-mail à chaque administrateur (sauf à l'auteur de la demande) ══
-- donnees.id : l'annonce, la demande de vérification ou le compte concerné (pour ne pas écrire si c'est déjà traité)
create function public.prevenir_equipe(evenement text, sujet uuid, auteur uuid, donnees jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (modele, profil_id, cle, donnees)
  select 'equipe', p.id, 'equipe:' || evenement || ':' || sujet,
         donnees || jsonb_build_object('evenement', evenement, 'id', sujet)
  from public.profils p
  cross join lateral (
    select count(*) filter (where n.cree_le > now() - interval '1 hour') as heure,
           count(*) as jour,
           count(*) filter (where n.cle = 'equipe:' || evenement || ':' || sujet and n.cree_le > now() - interval '1 hour') as meme,
           coalesce(bool_or(n.cle = 'equipe:' || evenement || ':' || sujet and n.statut = 'a_envoyer'), false) as deja
    from public.notifications n
    where n.profil_id = p.id and n.modele = 'equipe' and n.cree_le > now() - interval '1 day'
  ) recents
  where p.role = 'admin' and p.suspendu_le is null and p.id is distinct from auteur
    and not recents.deja and recents.meme < 3 and recents.heure < 10 and recents.jour < 60;
$$;

-- Annonce envoyée pour vérification, ou annonce en ligne que son auteur a beaucoup modifiée
create function public.annonces_prevenir_equipe() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.prevenir_equipe('annonce', new.id, new.auteur_id, jsonb_build_object(
    'annonce', jsonb_build_object('titre', new.titre, 'reference', new.reference),
    'prix', new.prix, 'loyer_par', new.loyer_par,
    'commune', (select c.nom from public.communes c where c.id = new.commune_id),
    'annonceur', (select public.nom_complet(p) from public.profils p where p.id = new.auteur_id),
    'agence', (select ag.nom from public.agences ag where ag.id = new.agence_id),
    'reverification', new.publiee_le is not null and new.expire_le > now()));
  return null;
end $$;
create trigger annonces_prevenir_equipe_creee after insert on public.annonces
  for each row when (new.statut = 'en_attente') execute function public.annonces_prevenir_equipe();
create trigger annonces_prevenir_equipe_envoyee after update on public.annonces
  for each row when (new.statut = 'en_attente' and old.statut is distinct from new.statut)
  execute function public.annonces_prevenir_equipe();

-- Documents à vérifier (identité, agence, bien)
create function public.verifications_prevenir_equipe() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.prevenir_equipe('document', new.id, new.profil_id, jsonb_build_object(
    'type', new.type,
    'nom', (select public.nom_complet(p) from public.profils p where p.id = new.profil_id),
    'agence', (select ag.nom from public.agences ag where ag.id = new.agence_id),
    'annonce', (select jsonb_build_object('titre', a.titre, 'reference', a.reference) from public.annonces a where a.id = new.annonce_id)));
  return null;
end $$;
create trigger verifications_prevenir_equipe after insert on public.verifications
  for each row when (new.statut = 'soumise') execute function public.verifications_prevenir_equipe();

-- Demande de compte agence (à l'inscription, ou depuis Mon Espace → Mon profil)
create function public.profils_prevenir_equipe() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.prevenir_equipe('agence', new.id, new.id, jsonb_build_object(
    'agence', new.demande_agence, 'nom', public.nom_complet(new), 'telephone', new.telephone));
  return null;
end $$;
create trigger profils_prevenir_equipe_inscrit after insert on public.profils
  for each row when (new.demande_agence is not null and new.role = 'particulier') execute function public.profils_prevenir_equipe();
create trigger profils_prevenir_equipe_demande after update on public.profils
  for each row when (new.demande_agence is not null and new.role = 'particulier'
                     and old.demande_agence is distinct from new.demande_agence)
  execute function public.profils_prevenir_equipe();

-- Annonce signalée par un visiteur
create function public.signalements_prevenir_equipe() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.prevenir_equipe('signalement', new.annonce_id, new.auteur_id, jsonb_build_object(
    'motif', new.motif, 'message', new.message,
    'annonce', (select jsonb_build_object('titre', a.titre, 'reference', a.reference) from public.annonces a where a.id = new.annonce_id)));
  return null;
end $$;
create trigger signalements_prevenir_equipe after insert on public.signalements
  for each row when (new.statut = 'a_traiter') execute function public.signalements_prevenir_equipe();

-- ══ Pour le programme d'envoi : + une demande déjà traitée (ou annulée) avant l'envoi ne donne plus d'e-mail ══
create or replace function public.notifications_a_envoyer(nombre integer default 50) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
begin
  update public.notifications set statut = 'perimee'
   where statut = 'a_envoyer' and cree_le < now() - interval '3 days';
  update public.notifications n set statut = 'inutile'
   where n.statut = 'a_envoyer' and n.modele = 'message'
     and not exists (select 1 from public.messages m
                      where m.conversation_id = (n.donnees ->> 'conversation')::uuid
                        and m.auteur_id <> n.profil_id and m.lu_le is null);
  update public.notifications n set statut = 'inutile'
   where n.statut = 'a_envoyer' and n.modele = 'equipe'
     and not case n.donnees ->> 'evenement'
       when 'annonce' then exists (select 1 from public.annonces a where a.id = (n.donnees ->> 'id')::uuid and a.statut = 'en_attente')
       when 'document' then exists (select 1 from public.verifications v where v.id = (n.donnees ->> 'id')::uuid and v.statut = 'soumise')
       when 'agence' then exists (select 1 from public.profils p
                                   where p.id = (n.donnees ->> 'id')::uuid and p.demande_agence is not null and p.role = 'particulier')
       when 'signalement' then exists (select 1 from public.signalements s
                                        where s.annonce_id = (n.donnees ->> 'id')::uuid and s.statut = 'a_traiter')
       else true end;
  with choisies as (
    select id from public.notifications
     where statut = 'a_envoyer' and essais < 5 and (prise_le is null or prise_le < now() - interval '10 minutes')
     order by cree_le
     limit greatest(1, least(coalesce(nombre, 50), 200))
     for update skip locked
  ), prises as (
    update public.notifications n set prise_le = now(), essais = n.essais + 1
      from choisies where n.id = choisies.id
    returning n.id, n.modele, n.donnees, n.email, n.profil_id, n.cree_le
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'modele', p.modele, 'donnees', p.donnees,
           'email', coalesce(p.email, u.email), 'prenom', pr.prenom) order by p.cree_le), '[]')
    into r
  from prises p
  left join auth.users u on u.id = p.profil_id
  left join public.profils pr on pr.id = p.profil_id;
  return r;
end $$;

-- ══ Sur le site : ce qui attend l'équipe, et les 10 dernières demandes ══
-- Usage interne : compteurs() ne l'appelle que pour un compte de l'équipe qui a donné son code (compte_admin)
create function public.demandes_equipe() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'a_verifier', (select count(*) from public.annonces where statut = 'en_attente'),
    'signalees', (select count(distinct annonce_id) from public.signalements where statut = 'a_traiter'),
    'documents', (select count(*) from public.verifications where statut = 'soumise'),
    'contacts', (select count(*) from public.demandes_contact where statut = 'nouvelle'),
    'demandes_agence', (select count(*) from public.profils where demande_agence is not null and role = 'particulier'),
    'biens_a_visiter', (select count(*) from public.visites_agent where statut = 'a_planifier'),
    'dernieres', coalesce((
      select jsonb_agg(jsonb_build_object('genre', d.genre, 'titre', d.titre, 'detail', d.detail, 'le', d.le) order by d.le desc)
      from (
        select 'annonce' as genre, a.titre, c.nom as detail, coalesce(a.envoyee_le, a.modifie_le) as le
          from public.annonces a left join public.communes c on c.id = a.commune_id
          where a.statut = 'en_attente'
        union all
        select 'signalement', a.titre, a.reference, max(s.cree_le)
          from public.signalements s join public.annonces a on a.id = s.annonce_id
          where s.statut = 'a_traiter' group by a.id, a.titre, a.reference
        union all
        select 'document', public.nom_complet(p), v.type, v.cree_le
          from public.verifications v join public.profils p on p.id = v.profil_id
          where v.statut = 'soumise'
        union all
        select 'contact', d.nom, d.sujet, d.cree_le from public.demandes_contact d where d.statut = 'nouvelle'
        union all
        select 'agence', p.demande_agence, public.nom_complet(p), p.demande_agence_le
          from public.profils p where p.demande_agence is not null and p.role = 'particulier'
        union all
        select 'visite', v.annonce ->> 'titre', v.annonce ->> 'reference', v.cree_le
          from public.visites_agent v where v.statut = 'a_planifier'
        order by le desc nulls last
        limit 10
      ) d), '[]'));
$$;

-- Compteurs de la barre du haut : + « equipe » (null pour tous les autres comptes)
create or replace function public.compteurs() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'messages', (select count(*) from public.messages m join public.conversations c on c.id = m.conversation_id
                  where auth.uid() in (c.client_id, c.annonceur_id) and m.auteur_id <> auth.uid() and m.lu_le is null),
    'visites', (select count(*) from public.visites v join public.annonces a on a.id = v.annonce_id
                 where v.statut = 'demandee' and v.creneau > now()
                   and ((a.auteur_id = auth.uid() and v.creneau_propose is null)
                        or (v.demandeur_id = auth.uid() and v.creneau_propose is not null))),
    'rappels', (select count(*) from public.rappels r join public.annonces a on a.id = r.annonce_id
                 where a.auteur_id = auth.uid() and r.statut = 'a_rappeler' and r.cree_le > now() - interval '30 days'),
    'moderation', case when public.compte_admin() then
                    (select count(*) from public.annonces where statut = 'en_attente')
                    + (select count(distinct annonce_id) from public.signalements where statut = 'a_traiter')
                    + (select count(*) from public.profils where demande_agence is not null and role = 'particulier')
                    + (select count(*) from public.verifications where statut = 'soumise')
                  else 0 end,
    'equipe', case when public.compte_admin() then public.demandes_equipe() end);
$$;

revoke execute on function public.prevenir_equipe(text, uuid, uuid, jsonb), public.demandes_equipe(),
  public.annonces_prevenir_equipe(), public.verifications_prevenir_equipe(), public.profils_prevenir_equipe(),
  public.signalements_prevenir_equipe() from public, anon, authenticated;
