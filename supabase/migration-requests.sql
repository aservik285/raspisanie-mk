-- =====================================================================
--  Миграция: таблица заявок «Планирование МК».
--
--  Для базы, которая УЖЕ РАБОТАЕТ. Ничего не удаляет и не пересоздаёт —
--  только добавляет таблицу requests и доступ к ней.
--  Выполнять в Supabase → SQL Editor → New query → Run.
--
--  schema.sql для этого НЕ ГОДИТСЯ: он пересоздаёт базу с нуля
--  и сотрёт расписание, клиентов и записи.
-- =====================================================================

create table if not exists requests (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references clients(id) on delete restrict,
  workshop_id uuid not null references workshops(id) on delete restrict,
  seats       integer not null default 1 check (seats > 0),
  info        text default '',                  -- пожелания: «только по выходным», «после 18:00»
  urgent      boolean default false,            -- не дозвонились — повторить обзвон
  status      text default 'open' check (status in ('open','booked','cancelled')),
  called_at   text default '',                  -- дата последнего обзвона, 'YYYY-MM-DD'
  call_note   text default '',                  -- что сказал клиент
  event_id    uuid references events(id) on delete set null,
  created_at  timestamptz default now()
);

create index if not exists requests_workshop on requests (workshop_id, status);
create index if not exists requests_client   on requests (client_id);
-- один клиент — одна открытая заявка на МК, иначе он задвоится в списке обзвона
create unique index if not exists requests_open_uniq
  on requests (client_id, workshop_id) where status = 'open';

-- Доступ: как у остальных таблиц — только вошедшие сотрудники.
alter table requests enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'requests'
       and policyname = 'requests_authenticated'
  ) then
    create policy requests_authenticated on requests
      for all to authenticated using (true) with check (true);
  end if;
end $$;

-- Проверка: должно вернуться 0 строк и ни одной ошибки.
select count(*) as "заявок в планировании" from requests;
