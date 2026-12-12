-- ==================================================
-- 食光：權限強化、個人收藏、邀請碼防暴力嘗試
-- ==================================================

-- ---------- 共用：判斷目前使用者是否為管理員 ----------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.user_profiles
        where id = auth.uid()
          and role in ('admin', 'developer')
          and status = 'active'
    );
$$;

-- 是否為群組成員（擁有者或已加入的共享成員）
create or replace function public.is_group_member(p_group_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1 from public.restaurant_groups g
        where g.id = p_group_id
          and (
              g.user_id = auth.uid()
              or (g.visibility = 'shared' and exists (
                  select 1 from public.group_members gm
                  where gm.group_id = g.id and gm.user_id = auth.uid()
              ))
          )
    );
$$;

-- ---------- user_profiles：只能看自己；不可自行提升權限 ----------
drop policy if exists "Allow authenticated users to read profiles" on public.user_profiles;
drop policy if exists "Enable update for admins" on public.user_profiles;

create policy "profiles_select_own_or_admin" on public.user_profiles
    for select to authenticated
    using (id = (select auth.uid()) or public.is_admin());

create policy "profiles_insert_own" on public.user_profiles
    for insert to authenticated
    with check (id = (select auth.uid()) and role = 'user' and status = 'active');

create policy "profiles_update_own_or_admin" on public.user_profiles
    for update to authenticated
    using (id = (select auth.uid()) or public.is_admin())
    with check (id = (select auth.uid()) or public.is_admin());

create or replace function public.protect_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if (new.role is distinct from old.role or new.status is distinct from old.status
        or new.email is distinct from old.email or new.id is distinct from old.id)
       and not public.is_admin()
       and auth.uid() is not null then
        raise exception '只有管理員可以修改角色、狀態或 Email';
    end if;
    new.updated_at := timezone('utc', now());
    return new;
end;
$$;

drop trigger if exists protect_profile_privileges on public.user_profiles;
create trigger protect_profile_privileges
    before update on public.user_profiles
    for each row execute function public.protect_profile_privileges();

-- ---------- restaurant_groups：私人群組與邀請碼不再對所有人公開 ----------
drop policy if exists "Allow anon users to find groups by invite code" on public.restaurant_groups;
drop policy if exists "Allow authenticated users to find groups by invite code" on public.restaurant_groups;
drop policy if exists "Users can view all accessible groups" on public.restaurant_groups;

create policy "groups_select_visible" on public.restaurant_groups
    for select
    using (
        visibility = 'public'
        or user_id = (select auth.uid())
        or public.is_group_member(id)
        or public.is_admin()
    );

drop policy if exists "Owners can delete their groups" on public.restaurant_groups;
create policy "groups_delete_owner_or_admin" on public.restaurant_groups
    for delete to authenticated
    using ((user_id = (select auth.uid()) and is_uncategorized = false) or public.is_admin());

-- 公開群組不應帶有邀請碼
update public.restaurant_groups set invite_code = null where visibility <> 'shared';

-- ---------- group_members：只能透過邀請碼函式加入；可自行退出 ----------
drop policy if exists "Users can insert members" on public.group_members;
drop policy if exists "Users can view own members" on public.group_members;

create policy "members_select_own_or_owner" on public.group_members
    for select to authenticated
    using (
        user_id = (select auth.uid())
        or exists (select 1 from public.restaurant_groups g where g.id = group_id and g.user_id = (select auth.uid()))
    );

create policy "members_delete_self_or_owner" on public.group_members
    for delete to authenticated
    using (
        user_id = (select auth.uid())
        or exists (select 1 from public.restaurant_groups g where g.id = group_id and g.user_id = (select auth.uid()))
    );

alter table public.group_members
    drop constraint if exists group_members_group_id_fkey,
    add constraint group_members_group_id_fkey
        foreign key (group_id) references public.restaurant_groups(id) on delete cascade;

create unique index if not exists group_members_group_user_key on public.group_members (group_id, user_id);

-- ---------- 邀請碼嘗試紀錄（防暴力猜碼） ----------
create table if not exists public.invite_attempts (
    id bigint generated always as identity primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    succeeded boolean not null default false,
    attempted_at timestamptz not null default now()
);
alter table public.invite_attempts enable row level security;
create index if not exists invite_attempts_user_time_idx on public.invite_attempts (user_id, attempted_at);

drop function if exists public.join_shared_group(text);
create function public.join_shared_group(p_invite_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_user_id uuid := auth.uid();
    v_group public.restaurant_groups%rowtype;
    v_failures int;
begin
    if v_user_id is null then
        return jsonb_build_object('success', false, 'message', '請先登入');
    end if;

    select count(*) into v_failures
    from public.invite_attempts
    where user_id = v_user_id and succeeded = false
      and attempted_at > now() - interval '1 hour';

    if v_failures >= 10 then
        return jsonb_build_object('success', false, 'message', '嘗試次數過多，請一小時後再試');
    end if;

    select * into v_group
    from public.restaurant_groups
    where invite_code = upper(trim(p_invite_code)) and visibility = 'shared';

    if v_group.id is null then
        insert into public.invite_attempts (user_id, succeeded) values (v_user_id, false);
        return jsonb_build_object('success', false, 'message', '找不到此邀請碼對應的群組');
    end if;

    insert into public.invite_attempts (user_id, succeeded) values (v_user_id, true);

    if v_group.user_id = v_user_id then
        return jsonb_build_object('success', false, 'message', '這是你自己建立的群組');
    end if;

    insert into public.group_members (group_id, user_id, role)
    values (v_group.id, v_user_id, 'member')
    on conflict (group_id, user_id) do nothing;

    return jsonb_build_object(
        'success', true,
        'group', jsonb_build_object(
            'id', v_group.id,
            'name', v_group.name,
            'visibility', v_group.visibility,
            'invite_code', v_group.invite_code,
            'user_id', v_group.user_id,
            'created_at', v_group.created_at,
            'is_uncategorized', v_group.is_uncategorized
        )
    );
end;
$$;

revoke all on function public.join_shared_group(text) from public, anon;
grant execute on function public.join_shared_group(text) to authenticated;

-- ---------- restaurants：只能新增/修改到自己有權限的群組 ----------
drop policy if exists "Allow authenticated users to insert their own" on public.restaurants;
drop policy if exists "Allow authenticated users to update their own" on public.restaurants;
drop policy if exists "Allow authenticated users to view their own" on public.restaurants;
drop policy if exists "Allow authenticated users to delete their own" on public.restaurants;
drop policy if exists "guest_can_read_restaurants_in_public_groups" on public.restaurants;
drop policy if exists "users_can_create_restaurants_in_own_groups" on public.restaurants;
drop policy if exists "users_can_delete_own_restaurants" on public.restaurants;
drop policy if exists "users_can_read_public_or_own_restaurants" on public.restaurants;
drop policy if exists "users_can_update_own_restaurants" on public.restaurants;

create policy "restaurants_select" on public.restaurants
    for select
    using (
        user_id = (select auth.uid())
        or exists (select 1 from public.restaurant_groups g where g.id = group_id and g.visibility = 'public')
        or public.is_group_member(group_id)
        or public.is_admin()
    );

create policy "restaurants_insert" on public.restaurants
    for insert to authenticated
    with check (
        user_id = (select auth.uid())
        and (group_id is null or public.is_group_member(group_id))
    );

create policy "restaurants_update" on public.restaurants
    for update to authenticated
    using (
        user_id = (select auth.uid())
        or public.is_group_member(group_id)
    )
    with check (
        (group_id is null and user_id = (select auth.uid()))
        or public.is_group_member(group_id)
    );

create policy "restaurants_delete" on public.restaurants
    for delete to authenticated
    using (
        user_id = (select auth.uid())
        or public.is_group_member(group_id)
        or public.is_admin()
    );

create index if not exists restaurants_group_id_idx on public.restaurants (group_id);
create index if not exists restaurants_user_id_idx on public.restaurants (user_id);
create index if not exists restaurant_groups_user_id_idx on public.restaurant_groups (user_id);

-- 自動更新 updated_at
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists restaurants_touch_updated_at on public.restaurants;
create trigger restaurants_touch_updated_at
    before update on public.restaurants
    for each row execute function public.touch_updated_at();

-- ---------- 個人收藏（每位使用者各自的收藏） ----------
create table if not exists public.user_favorites (
    user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
    restaurant_id bigint not null references public.restaurants(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (user_id, restaurant_id)
);
alter table public.user_favorites enable row level security;
create index if not exists user_favorites_restaurant_idx on public.user_favorites (restaurant_id);

create policy "favorites_select_own" on public.user_favorites
    for select to authenticated using (user_id = (select auth.uid()));
create policy "favorites_insert_own" on public.user_favorites
    for insert to authenticated with check (user_id = (select auth.uid()));
create policy "favorites_delete_own" on public.user_favorites
    for delete to authenticated using (user_id = (select auth.uid()));

-- 舊的共用收藏轉成餐廳建立者的個人收藏
insert into public.user_favorites (user_id, restaurant_id)
select user_id, id from public.restaurants
where favorite = true and user_id is not null
on conflict do nothing;

-- ---------- 管理員可管理公告 ----------
drop policy if exists "Admins can delete announcements" on public.announcements;
drop policy if exists "Admins can insert announcements" on public.announcements;
drop policy if exists "Admins can update announcements" on public.announcements;
drop policy if exists "Allow read published or admin announcements" on public.announcements;

create policy "announcements_select" on public.announcements
    for select using (is_published = true or public.is_admin());
create policy "announcements_insert_admin" on public.announcements
    for insert to authenticated with check (public.is_admin());
create policy "announcements_update_admin" on public.announcements
    for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "announcements_delete_admin" on public.announcements
    for delete to authenticated using (public.is_admin());

-- handle_new_user 補上 search_path 已設定；確保只有系統可呼叫
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.protect_profile_privileges() from public, anon, authenticated;
