/*
 * Подключение к Supabase.
 *
 * Пока значения пустые, приложение работает локально: данные лежат в браузере
 * (папка-песочница, этап 1). Как только здесь появятся адрес проекта и anon-ключ,
 * то же самое приложение начнёт работать с общей базой и потребует вход по логину.
 *
 * Где взять: Supabase → ваш проект → Settings → API:
 *   url     — Project URL, вида https://abcdefgh.supabase.co
 *   anonKey — ключ «anon public» (он публичный по замыслу Supabase:
 *             данные защищает не он, а политики RLS из supabase/schema.sql)
 *
 * Файл нужно заполнить и загрузить на GitHub вместе с остальными файлами.
 */
window.SUPABASE_CONFIG = {
  url: 'https://quyhwbfemuobyfhkocbs.supabase.co',
  anonKey: 'sb_publishable_KgZfVTEuJ2zuwQcFZ7Bzag_-37TC7xB'
};
