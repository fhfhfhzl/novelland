-- Additive migration for the existing novelland project. Do not rerun schema.sql.
alter table public.boards drop constraint boards_key_check;
alter table public.boards add constraint boards_key_check check (key is null or key in ('photos','diary','guestbook','videos'));
insert into public.boards(owner_id,key,title,description,layout,visibility)
values(null,'videos','영상','좋아하는 영상과 직접 만든 영상을 공유하세요.','list','public') on conflict(key) do nothing;
alter table public.board_posts add column video_url text not null default '' check (char_length(video_url)<=2048 and (video_url='' or video_url ~ '^https://'));
alter table public.author_profiles add column theme text not null default 'rococo' check (theme in ('rococo','editorial','vintage','pop','y2k','oldmoney','dreamy'));
alter table public.author_profiles add column music_url text not null default '' check (char_length(music_url)<=2048 and (music_url='' or music_url ~ '^https://'));
alter table public.author_profiles add column music_title text not null default '' check(char_length(music_title)<=100);
-- Self-service space creation; existing pending/suspended accounts remain unchanged.
create policy miette_self_create_author on public.authors for insert to authenticated
with check (user_id=(select auth.uid()) and role='author' and char_length(btrim(display_name)) between 1 and 60 and coalesce((auth.jwt()->>'is_anonymous')::boolean,false)=false);

create table public.miette_comments (
 id uuid primary key default gen_random_uuid(),
 author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 post_id uuid references public.board_posts(id) on delete cascade,
 chapter_id uuid references public.chapters(id) on delete cascade,
 body text not null check(char_length(btrim(body)) between 1 and 1000),
 created_at timestamptz not null default now(),
 check(num_nonnulls(post_id,chapter_id)=1)
);
create index miette_comments_post_idx on public.miette_comments(post_id,created_at);
create index miette_comments_chapter_idx on public.miette_comments(chapter_id,created_at);
alter table public.miette_comments enable row level security;
revoke all on public.miette_comments from anon,authenticated;
grant select on public.miette_comments to anon,authenticated;
grant insert(post_id,chapter_id,body),update(body),delete on public.miette_comments to authenticated;
create policy miette_comments_read on public.miette_comments for select to anon,authenticated using (
 exists(select 1 from public.board_posts p join public.boards b on b.id=p.board_id where p.id=post_id and p.visibility='public' and b.visibility='public')
 or exists(select 1 from public.chapters c join public.works w on w.id=c.work_id where c.id=chapter_id and c.status='published' and w.visibility='published')
);
create policy miette_comments_insert on public.miette_comments for insert to authenticated with check (
 author_id=(select auth.uid()) and coalesce((auth.jwt()->>'is_anonymous')::boolean,false)=false and (
 exists(select 1 from public.board_posts p join public.boards b on b.id=p.board_id where p.id=post_id and p.visibility='public' and b.visibility='public')
 or exists(select 1 from public.chapters c join public.works w on w.id=c.work_id where c.id=chapter_id and c.status='published' and w.visibility='published')
 ));
create policy miette_comments_update on public.miette_comments for update to authenticated using(author_id=(select auth.uid())) with check(author_id=(select auth.uid()));
create policy miette_comments_delete on public.miette_comments for delete to authenticated using(
 author_id=(select auth.uid()) or (select public.is_site_admin()) or
 exists(select 1 from public.board_posts p where p.id=post_id and p.author_id=(select auth.uid())) or
 exists(select 1 from public.chapters c join public.works w on w.id=c.work_id where c.id=chapter_id and w.author_id=(select auth.uid()))
);
create table public.miette_guestbook (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references public.author_profiles(user_id) on delete cascade,
 nickname text not null default '익명' check(char_length(btrim(nickname)) between 1 and 40),
 body text not null check(char_length(btrim(body)) between 1 and 150 and body !~ '[\r\n]'),
 created_at timestamptz not null default now()
);
create index miette_guestbook_owner_idx on public.miette_guestbook(owner_id,created_at desc);
alter table public.miette_guestbook enable row level security;
revoke all on public.miette_guestbook from anon,authenticated;
grant select on public.miette_guestbook to anon,authenticated;
grant insert(owner_id,nickname,body) on public.miette_guestbook to anon,authenticated;
grant delete on public.miette_guestbook to authenticated;
create policy miette_guestbook_read on public.miette_guestbook for select to anon,authenticated using(true);
create policy miette_guestbook_write on public.miette_guestbook for insert to anon,authenticated with check(exists(select 1 from public.author_profiles p where p.user_id=owner_id));
create policy miette_guestbook_delete on public.miette_guestbook for delete to authenticated using(owner_id=(select auth.uid()) or (select public.is_site_admin()));
-- Anonymous submissions: global per-space ceiling and duplicate-message limit, no IP logging.
create function public.miette_guestbook_limit() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.owner_id::text, 0));
  if (select count(*) from public.miette_guestbook g where g.owner_id=new.owner_id and g.created_at>now()-interval '1 minute')>=12
  or exists(select 1 from public.miette_guestbook g where g.owner_id=new.owner_id and g.body=new.body and g.created_at>now()-interval '5 minutes')
  then raise exception '잠시 후 다시 작성해 주세요.'; end if;
  return new;
end; $$;
revoke all on function public.miette_guestbook_limit() from public;
create trigger miette_guestbook_rate before insert on public.miette_guestbook for each row execute function public.miette_guestbook_limit();
