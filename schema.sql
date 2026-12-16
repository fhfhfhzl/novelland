-- 신규 Supabase 프로젝트용. SQL Editor에서 한 번 실행합니다.
begin;
create table public.authors (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table public.works (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 200),
  description text not null default '',
  genre text not null default '',
  cover_url text not null default '',
  serial_status text not null default 'ongoing' check (serial_status in ('ongoing','completed','paused')),
  visibility text not null default 'draft' check (visibility in ('draft','published')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.chapters (
  id uuid primary key default gen_random_uuid(),
  work_id uuid not null references public.works(id) on delete cascade,
  number integer not null check (number >= 0),
  title text not null check (length(btrim(title)) between 1 and 200),
  body text not null default '',
  status text not null default 'draft' check (status in ('draft','published')),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(work_id, number),
  check(status <> 'published' or (published_at is not null and length(btrim(body)) > 0))
);
create index chapters_public_idx on public.chapters(work_id,status,number);
create function public.is_author() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.authors where user_id = auth.uid());
$$;
revoke all on function public.is_author() from public;
grant execute on function public.is_author() to anon, authenticated;
alter table public.authors enable row level security;
alter table public.works enable row level security;
alter table public.chapters enable row level security;
revoke all on public.authors, public.works, public.chapters from anon, authenticated;
-- authors 테이블은 관리자 SQL에서만 관리. 앱은 is_author()로 권한 확인.
grant select on public.works, public.chapters to anon, authenticated;
grant insert, update, delete on public.works, public.chapters to authenticated;
create policy works_public_read on public.works for select to anon, authenticated using (visibility = 'published');
create policy works_author_all on public.works for all to authenticated using (public.is_author()) with check (public.is_author());
create policy chapters_public_read on public.chapters for select to anon, authenticated using (
  status = 'published' and exists (
    select 1 from public.works w where w.id = work_id and w.visibility = 'published'
  )
);
create policy chapters_author_all on public.chapters for all to authenticated using (public.is_author()) with check (public.is_author());
create function public.set_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger works_updated before update on public.works for each row execute function public.set_updated_at();
create trigger chapters_updated before update on public.chapters for each row execute function public.set_updated_at();
-- 표지는 공개 이미지입니다. 미공개 원고 및 개인정보는 업로드 금지.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('covers','covers',true,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
create policy cover_author_insert on storage.objects for insert to authenticated
with check(bucket_id='covers' and public.is_author() and (storage.foldername(name))[1]=auth.uid()::text);
create policy cover_author_read on storage.objects for select to authenticated
using(bucket_id='covers' and public.is_author());
create policy cover_author_delete on storage.objects for delete to authenticated
using(bucket_id='covers' and public.is_author() and (storage.foldername(name))[1]=auth.uid()::text);
commit;
-- 관리자 등록: Authentication > Users에서 이메일/비밀번호 계정을 직접 생성하고
-- 아래 UUID를 해당 User UID로 바꾼 뒤 별도로 실행:
-- insert into public.authors(user_id) values ('실제-사용자-UUID');
