-- ════════════════════════════════════════════════════════════════════════════
-- Réponses de l'équipe, sur le site : la cloche de l'annonceur
--   Annonce mise en ligne, refusée ou retirée ; documents vérifiés ou à renvoyer ; compte agence validé ou refusé ; compte
--     suspendu ou réactivé ; numéro retiré. L'e-mail existait déjà ; ici, la même réponse dans la barre du haut du site
--     (site/components/compte/AvisCompte.tsx), même pour un compte qui a coupé les e-mails sur ses annonces.
--   Rien de nouveau n'est gardé : la cloche lit le journal des décisions (moderations, verifications, actions_equipe), et
--     le compte retient seulement jusqu'où il a lu (profils.avis_vus_le).
-- ════════════════════════════════════════════════════════════════════════════

-- Les réponses déjà données avant cette mise à jour sont dans la cloche, mais pas « nouvelles » (l'e-mail est parti)
alter table public.profils add column avis_vus_le timestamptz not null default now();
comment on column public.profils.avis_vus_le is 'Réponses de l''équipe déjà vues dans la cloche, jusqu''à cette date (marquer_avis_vus)';

create index moderations_auteur on public.moderations (auteur_id, cree_le desc);
create index actions_equipe_compte on public.actions_equipe (compte_id, cree_le desc);

-- Les 10 dernières réponses faites à un compte, sur 90 jours. Usage interne : compteurs() ne l'appelle que pour soi.
-- Jamais le nom du membre de l'équipe, ni le numéro de la pièce d'identité (il est au journal, pas ici).
create function public.avis_compte(compte uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'genre', d.genre, 'titre', d.titre, 'detail', d.detail, 'annonce', d.annonce, 'le', d.le,
           'nouveau', d.le > (select p.avis_vus_le from public.profils p where p.id = compte)) order by d.le desc), '[]')
  from (
    select 'annonce_' || m.decision as genre, m.titre, m.motif as detail, m.cree_le as le,
           case when a.id is not null then jsonb_build_object('id', a.id, 'titre', a.titre, 'reference', a.reference,
             'en_ligne', a.statut = 'publiee' and (a.expire_le is null or a.expire_le > now()),
             'a_corriger', a.statut = 'refusee') end as annonce
      from public.moderations m left join public.annonces a on a.id = m.annonce_id and a.auteur_id = compte
      where m.auteur_id = compte and m.decision in ('publiee', 'refusee', 'retiree') and m.cree_le > now() - interval '90 days'
    union all
    select 'verification_' || v.statut,
           case v.type when 'identite' then 'Votre identité' when 'agence' then ag.nom else b.titre end,
           v.motif, v.traitee_le, null
      from public.verifications v
      left join public.agences ag on ag.id = v.agence_id
      left join public.annonces b on b.id = v.annonce_id
      where v.profil_id = compte and v.statut in ('validee', 'refusee') and v.traitee_le > now() - interval '90 days'
    union all
    select x.action, null, x.detail, x.cree_le, null
      from public.actions_equipe x
      where x.compte_id = compte and x.cree_le > now() - interval '90 days'
        and x.action in ('agence_validee', 'agence_refusee', 'compte_suspendu', 'compte_reactive', 'numero_libere')
    order by le desc
    limit 10
  ) d;
$$;

-- Cloche ouverte, ou avis fermé : vu jusqu'à la réponse la plus récente affichée (pas au-delà : une autre a pu arriver)
create function public.marquer_avis_vus(jusqu_au timestamptz) returns void
language sql security definer set search_path = '' as $$
  update public.profils set avis_vus_le = least(jusqu_au, now())
   where id = auth.uid() and avis_vus_le < least(jusqu_au, now());
$$;

-- Compteurs de la barre du haut : + « avis » (réponses de l'équipe au compte connecté)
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
    'equipe', case when public.compte_admin() then public.demandes_equipe() end,
    'avis', public.avis_compte(auth.uid()));
$$;

revoke execute on function public.avis_compte(uuid) from public, anon, authenticated;
revoke execute on function public.marquer_avis_vus(timestamptz) from public, anon;
grant execute on function public.marquer_avis_vus(timestamptz) to authenticated;
