-- 早期註冊（觸發器建立前）的帳號補上 handle_new_user 會建立的資料
insert into public.user_profiles (id, email, role, status)
select u.id, u.email, 'user', 'active'
from auth.users u
where not exists (select 1 from public.user_profiles p where p.id = u.id)
on conflict (id) do nothing;

insert into public.restaurant_groups (id, name, user_id, visibility, is_uncategorized)
select gen_random_uuid()::text, '未分類', u.id, 'private', true
from auth.users u
where not exists (
    select 1 from public.restaurant_groups g where g.user_id = u.id and g.is_uncategorized
);
