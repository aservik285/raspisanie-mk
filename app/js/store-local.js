/*
 * Драйвер хранения №1: localStorage браузера (этап 1 — песочница).
 *
 * Интерфейс драйвера намеренно повторяет возможности Supabase (таблицы,
 * строки с uuid-идентификаторами, фильтр по равенству полей), чтобы на этапе 2
 * подменить драйвер на store-supabase.js, не трогая db.js и экраны.
 *
 * Все методы асинхронные (Promise) — как у сетевого драйвера.
 */
var LocalStore = (function () {

  /* Ключ можно подменить до загрузки скриптов (window.SCHEDULEMK_KEY) — так работают автотесты */
  var KEY = window.SCHEDULEMK_KEY || 'schedulemk.v1';
  var TABLES = ['masters', 'workshops', 'workshop_parts', 'clients',
    'template_slots', 'events', 'bookings', 'requests', 'settings'];
  var cache = null;

  function blank() {
    var db = {};
    TABLES.forEach(function (t) { db[t] = []; });
    return db;
  }

  function read() {
    if (cache) return cache;
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { /* приватный режим */ }
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        cache = blank();
        TABLES.forEach(function (t) { if (Array.isArray(parsed[t])) cache[t] = parsed[t]; });
      } catch (e) { cache = blank(); }
    } else {
      cache = blank();
    }
    return cache;
  }

  function flush() {
    try {
      localStorage.setItem(KEY, JSON.stringify(cache));
    } catch (e) {
      console.error('Не удалось сохранить данные в localStorage', e);
      throw new Error('Браузер не даёт сохранить данные (localStorage недоступен). ' +
        'Сделайте экспорт в файл на вкладке «Данные».');
    }
  }

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  function table(name) {
    var db = read();
    if (!db[name]) db[name] = [];
    return db[name];
  }

  function match(row, where) {
    for (var k in where) {
      if (!Object.prototype.hasOwnProperty.call(where, k)) continue;
      var want = where[k];
      if (Array.isArray(want)) { if (want.indexOf(row[k]) === -1) return false; }
      else if (row[k] !== want) return false;
    }
    return true;
  }

  return {
    name: 'local',

    init: function () { read(); return Promise.resolve(); },

    list: function (name, where) {
      var rows = table(name).filter(function (r) { return match(r, where || {}); });
      return Promise.resolve(clone(rows));
    },

    get: function (name, id) {
      var row = table(name).filter(function (r) { return r.id === id; })[0];
      return Promise.resolve(row ? clone(row) : null);
    },

    insert: function (name, row) {
      var r = clone(row);
      if (!r.id) r.id = U.uid();
      if (!r.created_at) r.created_at = new Date().toISOString();
      table(name).push(r);
      flush();
      return Promise.resolve(clone(r));
    },

    insertMany: function (name, rows) {
      var t = table(name), out = [];
      rows.forEach(function (row) {
        var r = clone(row);
        if (!r.id) r.id = U.uid();
        if (!r.created_at) r.created_at = new Date().toISOString();
        t.push(r);
        out.push(clone(r));
      });
      flush();
      return Promise.resolve(out);
    },

    update: function (name, id, patch) {
      var t = table(name), res = null;
      for (var i = 0; i < t.length; i++) {
        if (t[i].id === id) {
          for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) t[i][k] = patch[k];
          res = clone(t[i]);
          break;
        }
      }
      flush();
      return Promise.resolve(res);
    },

    remove: function (name, id) {
      var db = read();
      db[name] = table(name).filter(function (r) { return r.id !== id; });
      cache = db;
      flush();
      return Promise.resolve();
    },

    removeWhere: function (name, where) {
      var db = read();
      db[name] = table(name).filter(function (r) { return !match(r, where || {}); });
      cache = db;
      flush();
      return Promise.resolve();
    },

    /* Экспорт/импорт всей базы — нужны на вкладке «Данные» и для переезда в Supabase */
    dump: function () {
      return Promise.resolve(clone(read()));
    },

    restore: function (data) {
      cache = blank();
      TABLES.forEach(function (t) { if (Array.isArray(data[t])) cache[t] = data[t]; });
      flush();
      return Promise.resolve();
    },

    isEmpty: function () {
      var db = read();
      return Promise.resolve(db.workshops.length === 0 && db.template_slots.length === 0);
    },

    tables: TABLES
  };
})();
