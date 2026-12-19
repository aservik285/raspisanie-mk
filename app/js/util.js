/* Вспомогательные функции. Глобальный объект U. */
var U = (function () {

  var WD_FULL = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];
  var WD_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
  var MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  function uid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
      return v.toString(16);
    });
  }

  /* --- Даты. Внутренний формат — строка 'YYYY-MM-DD', без часовых поясов. --- */
  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  function toISO(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function fromISO(iso) {
    var p = String(iso).split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }

  function today() { return toISO(new Date()); }

  function addDays(iso, n) {
    var d = fromISO(iso);
    d.setDate(d.getDate() + n);
    return toISO(d);
  }

  /* Номер дня недели: 1 = Пн ... 7 = Вс */
  function weekday(iso) {
    var wd = fromISO(iso).getDay();
    return wd === 0 ? 7 : wd;
  }

  function weekStart(iso) { return addDays(iso, -(weekday(iso) - 1)); }

  function weekDates(mondayISO) {
    var out = [];
    for (var i = 0; i < 7; i++) out.push(addDays(mondayISO, i));
    return out;
  }

  function fmtDate(iso) { // 21.09.2026
    var d = fromISO(iso);
    return pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear();
  }

  function fmtDayMonth(iso) { // 21.09
    var d = fromISO(iso);
    return pad(d.getDate()) + '.' + pad(d.getMonth() + 1);
  }

  function fmtLong(iso) { // 21 сентября 2026
    var d = fromISO(iso);
    return d.getDate() + ' ' + MONTH_GEN[d.getMonth()] + ' ' + d.getFullYear();
  }

  function weekTitle(mondayISO) { // 21–27 сентября 2026
    var a = fromISO(mondayISO), b = fromISO(addDays(mondayISO, 6));
    if (a.getMonth() === b.getMonth()) {
      return a.getDate() + '–' + b.getDate() + ' ' + MONTH_GEN[a.getMonth()] + ' ' + a.getFullYear();
    }
    var left = a.getDate() + ' ' + MONTH_GEN[a.getMonth()] + (a.getFullYear() !== b.getFullYear() ? ' ' + a.getFullYear() : '');
    return left + ' – ' + b.getDate() + ' ' + MONTH_GEN[b.getMonth()] + ' ' + b.getFullYear();
  }

  /*
   * Отметка времени из базы ('2026-12-18T10:22:28.981Z') -> дата 'YYYY-MM-DD'.
   * Пустая строка, если даты нет или она в неизвестном виде.
   */
  function dayOf(ts) {
    var s = String(ts || '').slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
  }

  /* Сколько дней прошло с этой даты. null, если даты нет */
  function daysSince(ts) {
    var d = dayOf(ts);
    if (!d) return null;
    return Math.round((fromISO(today()) - fromISO(d)) / 86400000);
  }

  /* «сегодня», «вчера», «17 дней назад» — для списков заявок и записей */
  function agoText(ts) {
    var n = daysSince(ts);
    if (n === null) return '';
    if (n <= 0) return 'сегодня';
    if (n === 1) return 'вчера';
    return n + ' ' + plural(n, 'день', 'дня', 'дней') + ' назад';
  }

  function wdFull(n) { return WD_FULL[n - 1]; }
  function wdShort(n) { return WD_SHORT[n - 1]; }

  /* --- Время 'HH:MM' --- */
  function timeToMin(t) {
    if (!t) return 0;
    var p = String(t).split(':');
    return (+p[0]) * 60 + (+(p[1] || 0));
  }

  function normTime(t) {
    if (!t) return '';
    var m = String(t).trim().replace(/[.,-]/g, ':').match(/^(\d{1,2}):?(\d{0,2})$/);
    if (!m) return '';
    var h = Math.min(23, +m[1]), mi = Math.min(59, +(m[2] || 0));
    return pad(h) + ':' + pad(mi);
  }

  function timeRange(a, b) { return b ? a + '–' + b : a; }

  /* --- Строки --- */
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* Ключ сравнения для контроля дублей: регистр, ё/е, пробелы и пунктуация не важны */
  function normKey(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е')
      .replace(/[\s .,;:"'()«»-]+/g, ' ').trim();
  }

  /* Телефон: только цифры, 8 и +7 считаем одинаковыми */
  function normPhone(s) {
    var d = String(s || '').replace(/\D/g, '');
    if (d.length === 11 && (d[0] === '8' || d[0] === '7')) d = '7' + d.slice(1);
    return d;
  }

  /*
   * Адрес для атрибута href. В карточке МК ссылку часто пишут без протокола
   * («marmiha.ru/makrame») — без этого браузер и PDF считали бы её относительной.
   */
  function href(s) {
    var v = String(s || '').trim();
    if (!v) return '';
    return /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : 'https://' + v.replace(/^\/+/, '');
  }

  function normUrl(s) {
    return String(s || '').trim().toLowerCase()
      .replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
  }

  function plural(n, one, few, many) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return few;
    return many;
  }

  function money(v) {
    if (v === null || v === undefined || v === '') return '';
    return new Intl.NumberFormat('ru-RU').format(v) + ' ₽';
  }

  /* --- DOM --- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function on(root, evt, sel, fn) {
    root.addEventListener(evt, function (e) {
      var t = e.target.closest(sel);
      if (t && root.contains(t)) fn(e, t);
    });
  }

  function sortBy() {
    var keys = Array.prototype.slice.call(arguments);
    return function (a, b) {
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var va = typeof k === 'function' ? k(a) : a[k];
        var vb = typeof k === 'function' ? k(b) : b[k];
        if (va === vb) continue;
        if (va === null || va === undefined) return 1;
        if (vb === null || vb === undefined) return -1;
        return typeof va === 'string' ? va.localeCompare(vb, 'ru') : (va < vb ? -1 : 1);
      }
      return 0;
    };
  }

  return {
    uid: uid, toISO: toISO, fromISO: fromISO, today: today, addDays: addDays,
    weekday: weekday, weekStart: weekStart, weekDates: weekDates,
    fmtDate: fmtDate, fmtDayMonth: fmtDayMonth, fmtLong: fmtLong, weekTitle: weekTitle,
    dayOf: dayOf, daysSince: daysSince, agoText: agoText,
    wdFull: wdFull, wdShort: wdShort, timeToMin: timeToMin, normTime: normTime, timeRange: timeRange,
    esc: esc, normKey: normKey, normPhone: normPhone, normUrl: normUrl, href: href,
    plural: plural, money: money, $: $, $$: $$, on: on, sortBy: sortBy, pad: pad
  };
})();
