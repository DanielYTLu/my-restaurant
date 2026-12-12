-- 把 RLS 輔助函式移出公開 API schema（避免被當成 /rest/v1/rpc 呼叫）
create schema if not exists private;
grant usage on schema private to anon, authenticated;
alter function public.is_admin() set schema private;
alter function public.is_group_member(text) set schema private;
revoke all on function private.is_admin() from public;
revoke all on function private.is_group_member(text) from public;
grant execute on function private.is_admin() to anon, authenticated;
grant execute on function private.is_group_member(text) to anon, authenticated;

create or replace function public.protect_profile_privileges()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if (new.role is distinct from old.role or new.status is distinct from old.status
        or new.email is distinct from old.email or new.id is distinct from old.id)
       and not private.is_admin() and auth.uid() is not null then
        raise exception '只有管理員可以修改角色、狀態或 Email';
    end if;
    new.updated_at := timezone('utc', now());
    return new;
end;
$$;
revoke all on function public.protect_profile_privileges() from public, anon, authenticated;

comment on table public.invite_attempts is '只供 join_shared_group() (security definer) 讀寫；刻意不開放任何 RLS policy';
