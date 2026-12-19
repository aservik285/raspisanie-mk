-- =====================================================================
--  Расписание мастер-классов — схема базы для Supabase (этап 2).
--  Выполнять в Supabase → SQL Editor → New query → Run.
--  Структура 1:1 повторяет таблицы песочницы (localStorage), поэтому
--  выгрузка .json с вкладки «Данные» заливается без преобразований.
-- =====================================================================

-- Пересоздание таблиц с нуля. При первом запуске удалять нечего.
-- ВНИМАНИЕ: на заполненной базе этот скрипт сотрёт все данные — расписание, клиентов,
-- записи. Повторно запускать его можно только осознанно, сделав выгрузку
-- («Данные → Выгрузить всё в файл») и понимая, что база будет создана заново.
drop table if exists requests       cascade;
drop table if exists bookings       cascade;
drop table if exists events         cascade;
drop table if exists template_slots cascade;
drop table if exists workshop_parts cascade;
drop table if exists workshops      cascade;
drop table if exists masters        cascade;
drop table if exists clients        cascade;
drop table if exists settings       cascade;

-- ------------------------------ Мастера ------------------------------
create table masters (
  id          uuid primary key default gen_random_uuid(),
  fio         text not null,
  phone       text default '',
  email       text default '',
  info        text default '',
  created_at  timestamptz default now()
);
-- контроль дублей по ФИО (без учёта регистра и лишних пробелов)
create unique index masters_fio_uniq on masters (lower(btrim(fio)));

-- --------------------------- Мастер-классы ---------------------------
create table workshops (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  url           text default '',
  seats         integer,                       -- количество мест; null = не задано
  price         numeric(10,2),                 -- стоимость МК
  master_id     uuid references masters(id) on delete set null,
  info          text default '',
  is_composite  boolean default false,         -- составной МК (собирается из нескольких)
  archived      boolean default false,
  created_at    timestamptz default now()
);
-- контроль дублей по наименованию и по ссылке
create unique index workshops_name_uniq on workshops (lower(btrim(name)));
create unique index workshops_url_uniq  on workshops (lower(btrim(url))) where btrim(url) <> '';

-- ------------------------ Состав составного МК ------------------------
create table workshop_parts (
  id            uuid primary key default gen_random_uuid(),
  composite_id  uuid not null references workshops(id) on delete cascade,
  child_id      uuid not null references workshops(id) on delete cascade,
  sort          integer default 0,
  created_at    timestamptz default now(),
  unique (composite_id, child_id),
  check (composite_id <> child_id)
);

-- ------------------------------ Клиенты ------------------------------
create table clients (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,                   -- наименование: ФИО + телефон
  fio         text not null,
  phone       text default '',
  email       text default '',
  info        text default '',
  created_at  timestamptz default now()
);
-- контроль дублей по наименованию (ФИО + телефон, только цифры телефона)
create unique index clients_title_uniq
  on clients (lower(btrim(fio)), regexp_replace(coalesce(phone,''), '\D', '', 'g'));

-- --------------------------- Шаблон недели ---------------------------
create table template_slots (
  id              uuid primary key default gen_random_uuid(),
  weekday         smallint not null check (weekday between 1 and 7),  -- 1 = Пн ... 7 = Вс
  time_start      text not null,                                      -- 'HH:MM'
  time_end        text default '',
  workshop_id     uuid not null references workshops(id) on delete cascade,
  seats_override  integer,
  note            text default '',
  created_at      timestamptz default now()
);
create index template_slots_wd on template_slots (weekday, time_start);

-- ------------------- Занятия расписания (на дату) --------------------
create table events (
  id                uuid primary key default gen_random_uuid(),
  date              date not null,
  time_start        text not null,
  time_end          text default '',
  workshop_id       uuid not null references workshops(id) on delete restrict,
  composite_id      uuid references workshops(id) on delete set null,  -- если подставлен вместо составного
  template_slot_id  uuid references template_slots(id) on delete set null,
  seats_override    integer,
  status            text default 'planned' check (status in ('planned','cancelled')),
  note              text default '',
  created_at        timestamptz default now()
);
create index events_date on events (date, time_start);

-- ------------------------- Записи клиентов ---------------------------
create table bookings (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references events(id) on delete cascade,
  client_id   uuid not null references clients(id) on delete restrict,
  seats       integer not null default 1 check (seats > 0),
  info        text default '',
  created_at  timestamptz default now(),
  unique (event_id, client_id)              -- один клиент — одна запись на занятие
);

-- -------------------- Заявки (планирование МК) -----------------------
-- Клиент хочет на МК, но даты ещё нет: либо он её не знает, либо МК не стоит
-- в расписании. Заявка видна на экране «Планирование МК», пока её не превратят
-- в запись на занятие: тогда status = 'booked' и заполняется event_id.
create table requests (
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
create index requests_workshop on requests (workshop_id, status);
create index requests_client   on requests (client_id);
-- один клиент — одна открытая заявка на МК, иначе он задвоится в списке обзвона
create unique index requests_open_uniq on requests (client_id, workshop_id) where status = 'open';

-- ------------------------------ Настройки -----------------------------
create table settings (
  id          uuid primary key default gen_random_uuid(),
  key         text unique,
  value       jsonb,
  created_at  timestamptz default now()
);

-- =====================================================================
--  Свободные места — удобное представление для отчётов и проверок.
-- =====================================================================
create or replace view v_event_seats as
select
  e.id                as event_id,
  e.date,
  e.time_start,
  e.time_end,
  e.status,
  w.name              as workshop,
  coalesce(e.seats_override, w.seats)                       as capacity,
  coalesce(sum(b.seats), 0)::int                            as taken,
  case when coalesce(e.seats_override, w.seats) is null then null
       else greatest(coalesce(e.seats_override, w.seats) - coalesce(sum(b.seats),0), 0)::int
  end                                                       as free
from events e
join workshops w on w.id = e.workshop_id
left join bookings b on b.event_id = e.id
group by e.id, w.name, w.seats;

-- =====================================================================
--  Запрет записи в составной МК — на уровне базы.
-- =====================================================================
create or replace function check_booking_not_composite() returns trigger as $$
declare comp boolean;
begin
  select w.is_composite into comp
    from events e join workshops w on w.id = e.workshop_id
   where e.id = new.event_id;
  if comp then
    raise exception 'Запись в составной МК невозможна: сначала выберите конкретный МК из его состава';
  end if;
  return new;
end;
$$ language plpgsql;

create trigger bookings_no_composite
  before insert or update on bookings
  for each row execute function check_booking_not_composite();

-- =====================================================================
--  Доступ (RLS).
--  ВАРИАНТ А (по умолчанию): вход по логину/паролю Supabase Auth —
--  расписание видят и меняют только сотрудники студии.
--  Создайте пользователей в Supabase → Authentication → Users.
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['masters','workshops','workshop_parts','clients',
                           'template_slots','events','bookings','requests','settings']
  loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy %I on %I for all to authenticated using (true) with check (true)',
      t || '_authenticated', t);
  end loop;
end $$;

-- ВАРИАНТ Б (быстрый старт, БЕЗ входа: кто знает адрес — тот и правит).
-- Годится только для проверки. Раскомментируйте и выполните, если нужно.
-- do $$
-- declare t text;
-- begin
--   foreach t in array array['masters','workshops','workshop_parts','clients',
--                            'template_slots','events','bookings','requests','settings']
--   loop
--     execute format('create policy %I on %I for all to anon using (true) with check (true)',
--                    t || '_anon', t);
--   end loop;
-- end $$;
