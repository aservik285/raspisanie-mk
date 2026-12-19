/*
 * Печать готового листа прямо из этой страницы: интерфейс прячется,
 * показывается только область печати. Отдельного окна не открываем —
 * иначе блокировщик всплывающих окон съедает печать, а стили приходится
 * копировать во второй документ.
 *
 * Пользуются: расписание недели и листовка «Ближайшие группы» (export-week.js),
 * списки на обзвон и рассылку (export-list.js).
 */
var Printer = (function () {

  /*
   * html      — разметка листов (блоки .p-root);
   * pageSpec  — размер страницы для правила @page: 'A4 portrait' / 'A4 landscape'.
   */
  function sheet(html, pageSpec) {
    var area = document.getElementById('print-area');
    if (!area) {
      area = document.createElement('div');
      area.id = 'print-area';
      document.body.appendChild(area);
    }
    area.innerHTML = html;

    /* Ориентация листа задаётся правилом @page — оно глобальное, поэтому ставим его на время печати */
    var pageStyle = document.getElementById('print-page-style');
    if (!pageStyle) {
      pageStyle = document.createElement('style');
      pageStyle.id = 'print-page-style';
      document.head.appendChild(pageStyle);
    }
    pageStyle.textContent = '@media print{@page{size:' + (pageSpec || 'A4 portrait') + '; margin:10mm}}';

    document.body.classList.add('printing');
    var done = function () {
      document.body.classList.remove('printing');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    setTimeout(function () {
      window.print();
      setTimeout(done, 1500);   // подстраховка для браузеров без afterprint
    }, 50);
  }

  return { sheet: sheet };
})();
