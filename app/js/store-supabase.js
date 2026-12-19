/*
 * Драйвер хранения №2: Supabase (этап 2 — публикация).
 *
 * Включается сам: если в app/js/config.js заполнены url и anonKey и загрузилась
 * библиотека supabase-js, main.js выбирает этот драйвер вместо localStorage
 * (см. SupabaseStore.isConfigured()). Пустой config.js = работа локально.
 *
 * Перед первым запуском выполнить supabase/schema.sql в SQL Editor проекта.
 *
 * Интерфейс полностью совпадает с LocalStore, поэтому db.js и экраны не меняются.
 */
var SupabaseStore = (function () {

  var client = null;

  /* Настроено ли подключение: есть библиотека и заполненный config.js */
  function isConfigured() {
    var cfg = window.SUPABASE_CONFIG;
    return !!(window.supabase && window.supabase.createClient &&
      cfg && cfg.url && cfg.anonKey);
  }

  function c() {
    if (client) return client;
    if (!isConfigured()) {
      throw new Error('Supabase не настроен: нужен supabase-js и заполненный app/js/config.js (url, anonKey).');
    }
    var cfg = window.SUPABASE_CONFIG;
    client = window.supabase.createClient(cfg.url, cfg.anonKey, {
      auth: { persistSession: true, autoRefreshToken: true }
    });
    return client;
  }

  function reset() { client = null; }

  function check(res) {
    if (res.error) throw new Error('Supabase: ' + res.error.message);
    return res.data;
  }

  function applyWhere(q, where) {
    for (var k in where) {
      if (!Object.prototype.hasOwnProperty.call(where, k)) continue;
      var v = where[k];
      q = Array.isArray(v) ? q.in(k, v) : (v === null ? q.is(k, null) : q.eq(k, v));
    }
    return q;
  }

  return {
    name: 'supabase',
    isConfigured: isConfigured,
    getClient: c,
    reset: reset,

    init: function () { c(); return Promise.resolve(); },

    list: function (name, where) {
      return applyWhere(c().from(name).select('*'), where || {}).then(check);
    },

    get: function (name, id) {
      return c().from(name).select('*').eq('id', id).maybeSingle().then(check);
    },

    insert: function (name, row) {
      var r = JSON.parse(JSON.stringify(row));
      if (!r.id) r.id = U.uid();
      return c().from(name).insert(r).select().single().then(check);
    },

    insertMany: function (name, rows) {
      var rs = rows.map(function (row) {
        var r = JSON.parse(JSON.stringify(row));
        if (!r.id) r.id = U.uid();
        return r;
      });
      if (!rs.length) return Promise.resolve([]);
      return c().from(name).insert(rs).select().then(check);
    },

    update: function (name, id, patch) {
      return c().from(name).update(patch).eq('id', id).select().maybeSingle().then(check);
    },

    remove: function (name, id) {
      return c().from(name).delete().eq('id', id).then(check).then(function () { });
    },

    removeWhere: function (name, where) {
      return applyWhere(c().from(name).delete(), where || {}).then(check).then(function () { });
    },

    dump: function () {
      var self = this, out = {};
      return LocalStore.tables.reduce(function (p, t) {
        return p.then(function () {
          return self.list(t, {}).then(function (rows) { out[t] = rows; });
        });
      }, Promise.resolve()).then(function () { return out; });
    },

    /* Заливка выгрузки из песочницы в Supabase. Порядок важен из-за внешних ключей. */
    restore: function (data) {
      var self = this;
      /* requests ссылается на клиентов, МК и занятия — значит заливается после них */
      var order = ['masters', 'workshops', 'workshop_parts', 'clients',
        'template_slots', 'events', 'bookings', 'requests', 'settings'];
      return order.slice().reverse().reduce(function (p, t) {       // сначала чистим в обратном порядке
        return p.then(function () { return c().from(t).delete().neq('id', '00000000-0000-0000-0000-000000000000').then(check); });
      }, Promise.resolve()).then(function () {
        return order.reduce(function (p, t) {
          return p.then(function () {
            var rows = data[t] || [];
            return rows.length ? self.insertMany(t, rows) : null;
          });
        }, Promise.resolve());
      });
    },

    isEmpty: function () {
      return this.list('workshops', {}).then(function (rows) { return rows.length === 0; });
    },

    tables: LocalStore.tables
  };
})();
