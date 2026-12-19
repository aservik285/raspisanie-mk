/*
 * Список на обзвон и рассылку: печать/PDF, CSV, XLS, копирование телефонов и e-mail.
 *
 * Модуль ничего не знает про базу: на вход подаются готовые строки
 *   { fio, phone, email, workshop, seats, info, created, called, note, urgent }
 * Этим пользуются два экрана: «Планирование МК» (заявки по выбранному МК)
 * и «Клиенты» (отобранные фильтрами клиенты).
 */
var CallList = (function () {

  var MM = 96 / 25.4;
  /* Ширина листа A4 за вычетом полей 10 мм: книжный и альбомный */
  var SHEET = { portrait: 190, landscape: 277 };
  var PT_MM = 72 / 25.4;                  // пунктов в миллиметре
  var FONTS = [11, 10.5, 10, 9.5, 9, 8.5, 8, 7.5, 7];   // кегли таблицы, от крупного к мелкому
  var AUTO_MIN = 9.5;                     // мельче — «авто» уходит на альбомный лист
  var PAD_EM = 1;                         // поля внутри клетки (.45em с двух сторон) и рамки

  /*
   * Колонки списка. always — колонка не отключается (без клиента список бессмыслен),
   * def — включена по умолчанию. Графа «Отметка» пустая: в неё от руки
   * вписывают результат обзвона на распечатке.
   *
   * Ширина колонки бывает двух видов:
   *   fix: true — ширина по самому длинному значению (номер, телефон, дата, места).
   *                Такая колонка не переносится и не растягивается;
   *   w + min   — «резиновая»: получает min, а остаток листа делится по весу w.
   *                Примечаниям вес больше, отметке меньше.
   * width — ширина колонки в XLS (в пунктах), к печатному листу отношения не имеет.
   */
  var COLUMNS = [
    { key: 'n', title: '№', always: true, width: 28, fix: true, min: 2.2, align: 'right' },
    { key: 'fio', title: 'Клиент', always: true, width: 170, w: 2.4, min: 7 },
    { key: 'phone', title: 'Телефон', def: true, width: 110, fix: true, min: 5.4, nowrap: true },
    { key: 'email', title: 'E-mail', def: false, width: 150, w: 2.2, min: 7 },
    { key: 'workshop', title: 'Мастер-класс', def: true, width: 150, w: 2.2, min: 6 },
    { key: 'seats', title: 'Мест', def: true, width: 40, fix: true, min: 2.6, align: 'center' },
    { key: 'info', title: 'Пожелания', def: true, width: 150, w: 3, min: 6 },
    { key: 'created', title: 'Заявка от', def: true, width: 80, fix: true, min: 4.6, nowrap: true },
    { key: 'called', title: 'Обзвон', def: false, width: 80, fix: true, min: 4.6, nowrap: true },
    { key: 'note', title: 'Итог прошлого обзвона', def: false, width: 150, w: 2.6, min: 6 },
    { key: 'mark', title: 'Отметка', def: true, width: 90, w: 1.3, min: 4 }
  ];

  function colByKey(key) {
    return COLUMNS.filter(function (c) { return c.key === key; })[0];
  }

  /* Заголовок столбца: вызывающий экран может его переназвать (cfg.titles) */
  function titleOf(cfg, c) {
    return (cfg && cfg.titles && cfg.titles[c.key]) || c.title;
  }

  function cell(row, key, i) {
    if (key === 'n') return String(i + 1);
    if (key === 'mark') return '';
    var v = row[key];
    if (v === null || v === undefined) return '';
    return String(v);
  }

  /* ======================= Ширина колонок и кегль ======================= */

  /*
   * Ширина символа в долях кегля. Точных метрик шрифта в JS нет, поэтому берём
   * усреднённые для Arial/Helvetica: цифры и прописные шире строчных. Нужно это
   * только для колонок с фиксированной шириной (телефон, дата, номер) — чтобы
   * выделить им ровно столько места, сколько занимает самое длинное значение,
   * и текст не вылезал в соседнюю графу.
   */
  function charEm(ch) {
    if (ch >= '0' && ch <= '9') return 0.556;
    if (ch === ' ') return 0.28;
    if ('.,:;!|\'`'.indexOf(ch) >= 0) return 0.28;
    if ('+-()/[]'.indexOf(ch) >= 0) return 0.4;
    if (ch >= 'A' && ch <= 'Z') return 0.75;
    if ((ch >= 'А' && ch <= 'Я') || ch === 'Ё') return 0.75;
    return 0.54;
  }

  function textEm(s) {
    s = String(s === null || s === undefined ? '' : s);
    var sum = 0;
    for (var i = 0; i < s.length; i++) sum += charEm(s.charAt(i));
    return sum;
  }

  /*
   * Заголовок переносится по словам, поэтому его требование — самое длинное слово.
   * Коэффициент 1.08 — запас: шапка таблицы печатается чуть крупнее строк (.p-table th).
   */
  function headEm(title) {
    return String(title || '').split(/[\s\-–—]+/).reduce(function (m, w) {
      return Math.max(m, textEm(w));
    }, 0) * 1.08;
  }

  /* Минимум резиновой колонки: не уже, чем нужно её собственному заголовку */
  function minEm(cfg, c) {
    return Math.max(c.min, headEm(titleOf(cfg, c)) + PAD_EM);
  }

  /* Сколько em нужно колонке с фиксированной шириной: по заголовку и по данным */
  function fixEm(cfg, c, rows) {
    var w = headEm(titleOf(cfg, c));
    rows.forEach(function (r, i) { w = Math.max(w, textEm(cell(r, c.key, i))); });
    return Math.max(c.min || 2, w + PAD_EM);
  }

  function sum(list) {
    return list.reduce(function (a, b) { return a + b; }, 0);
  }

  /*
   * Раскладка листа: ориентация, кегль таблицы и ширины колонок в процентах.
   * orient: 'auto' | 'portrait' | 'landscape'.
   *
   * Кегль подбирается самый крупный, при котором фиксированные колонки плюс
   * минимумы резиновых влезают в ширину листа. При «авто» книжный лист берётся,
   * пока текст не мельче AUTO_MIN, иначе список уходит на альбомный.
   */
  function layout(cfg, cols, orient) {
    var rows = cfg.rows || [];
    var fixed = cols.map(function (c) { return c.fix ? fixEm(cfg, c, rows) : 0; });
    var mins = cols.map(function (c) { return c.fix ? 0 : minEm(cfg, c); });
    var flexMin = sum(mins);
    var weight = sum(cols.map(function (c) { return c.fix ? 0 : c.w; }));
    var need = sum(fixed) + flexMin;

    function fontFor(o) {
      var availPt = SHEET[o] * PT_MM;
      for (var i = 0; i < FONTS.length; i++) {
        if (need <= availPt / FONTS[i]) return FONTS[i];
      }
      return FONTS[FONTS.length - 1];
    }

    var o = orient === 'portrait' || orient === 'landscape' ? orient : null;
    var font;
    if (o) {
      font = fontFor(o);
    } else {
      var fp = fontFor('portrait'), fl = fontFor('landscape');
      o = (fp >= AUTO_MIN || fp >= fl) ? 'portrait' : 'landscape';
      font = o === 'portrait' ? fp : fl;
    }

    /* Остаток листа делится между резиновыми колонками по их весу */
    var avail = SHEET[o] * PT_MM / font;
    var extra = Math.max(0, avail - sum(fixed) - flexMin);
    var ems = cols.map(function (c, i) {
      return c.fix ? fixed[i] : mins[i] + (weight ? extra * c.w / weight : 0);
    });
    /* Проценты от суммы — тогда таблица всегда ровно по ширине листа, без вылезания */
    var total = sum(ems) || 1;
    var widths = ems.map(function (e) { return Math.round(e / total * 10000) / 100; });

    return {
      orient: o, font: font, page: 'A4 ' + o, sheetMm: SHEET[o],
      widths: widths, tight: avail < need
    };
  }

  function layoutName(lay) {
    return (lay.orient === 'landscape' ? 'альбомный' : 'книжный') +
      ' лист, кегль ' + lay.font + ' пт';
  }

  /* ======================= Печатный лист ======================= */

  function sheetHtml(cfg, cols, lay) {
    var rows = cfg.rows || [];
    lay = lay || layout(cfg, cols, cfg.orient || 'auto');

    var group = '<colgroup>' + cols.map(function (c, i) {
      return '<col style="width:' + lay.widths[i] + '%">';
    }).join('') + '</colgroup>';

    var head = '<tr>' + cols.map(function (c) {
      return '<th class="l-c-' + c.key + '">' + U.esc(titleOf(cfg, c)) + '</th>';
    }).join('') + '</tr>';

    var body = rows.length
      ? rows.map(function (r, i) {
        return '<tr' + (r.urgent ? ' class="l-urgent"' : '') + '>' + cols.map(function (c) {
          var text = U.esc(cell(r, c.key, i));
          if (c.key === 'fio' && r.urgent) text = '<b>' + text + '</b> <span class="l-flag">срочно</span>';
          return '<td class="l-c-' + c.key + '">' + text + '</td>';
        }).join('') + '</tr>';
      }).join('')
      : '<tr><td colspan="' + cols.length + '" class="l-empty">Список пуст</td></tr>';

    var logo = cfg.logoSrc && cfg.logo !== false
      ? '<img class="p-logo" src="' + U.esc(cfg.logoSrc) + '" alt="">' : '';

    var sub = [];
    if (cfg.subtitle) sub.push(U.esc(cfg.subtitle));
    sub.push(rows.length + ' ' + U.plural(rows.length, 'запись', 'записи', 'записей'));
    var seats = rows.reduce(function (n, r) { return n + (parseInt(r.seats, 10) || 0); }, 0);
    if (seats) sub.push(seats + ' ' + U.plural(seats, 'место', 'места', 'мест'));

    return '<div class="p-root sz-l l-root' + (lay.orient === 'landscape' ? ' l-land' : '') + '">' +
      '<div class="p-head">' + logo +
      '<div class="p-titles"><h2>' + U.esc(cfg.title || 'Список на обзвон') + '</h2>' +
      '<div class="p-week">' + sub.join(' · ') + '</div></div></div>' +
      '<table class="p-table l-table" style="font-size:' + lay.font + 'pt">' + group +
      '<thead>' + head + '</thead><tbody>' + body + '</tbody></table>' +
      '<div class="p-foot l-foot">Сформировано ' + U.fmtDate(U.today()) + '</div>' +
      '</div>';
  }

  /* ======================= Файлы ======================= */

  /* Латиницей, чтобы имя файла не ломалось при пересылке и в почте */
  var TRANSLIT = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
    й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
    у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '',
    э: 'e', ю: 'yu', я: 'ya'
  };

  function slug(s) {
    var out = String(s || '').toLowerCase().split('').map(function (ch) {
      if (TRANSLIT[ch] !== undefined) return TRANSLIT[ch];
      return /[a-z0-9]/.test(ch) ? ch : '-';
    }).join('');
    return out.replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'spisok';
  }

  function fileBase(cfg) {
    return 'spisok-' + slug(cfg.subtitle || cfg.title) + '-' + U.today();
  }

  /*
   * CSV для Excel: разделитель «;» и BOM — иначе русский текст в Excel
   * читается кракозябрами, а запятая разносит телефоны по лишним столбцам.
   */
  function csvText(cfg, cols) {
    function q(v) {
      var s = String(v === null || v === undefined ? '' : v).replace(/[\r\n]+/g, ' ');
      return '"' + s.replace(/"/g, '""') + '"';
    }
    var lines = [cols.map(function (c) { return q(titleOf(cfg, c)); }).join(';')];
    (cfg.rows || []).forEach(function (r, i) {
      lines.push(cols.map(function (c) { return q(cell(r, c.key, i)); }).join(';'));
    });
    return '﻿' + lines.join('\r\n') + '\r\n';
  }

  /*
   * XLS — формат «Таблица XML 2003» (SpreadsheetML). Это обычный текстовый XML,
   * который открывают и Excel, и LibreOffice; собрать его можно без сторонних
   * библиотек, в отличие от настоящего .xlsx (там нужен zip).
   */
  function xlsText(cfg, cols) {
    function x(v) {
      return String(v === null || v === undefined ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/\r?\n/g, '&#10;');
    }
    function td(v, style) {
      var num = v !== '' && /^-?\d+([.,]\d+)?$/.test(v);
      return '<Cell' + (style ? ' ss:StyleID="' + style + '"' : '') + '>' +
        '<Data ss:Type="' + (num ? 'Number' : 'String') + '">' +
        x(num ? String(v).replace(',', '.') : v) + '</Data></Cell>';
    }

    var head = '<Row ss:StyleID="h">' + cols.map(function (c) {
      return td(titleOf(cfg, c), 'h');
    }).join('') + '</Row>';

    var body = (cfg.rows || []).map(function (r, i) {
      var style = r.urgent ? 'u' : null;
      return '<Row>' + cols.map(function (c) { return td(cell(r, c.key, i), style); }).join('') + '</Row>';
    }).join('');

    var widths = cols.map(function (c) {
      return '<Column ss:Width="' + (c.width || 100) + '"/>';
    }).join('');

    /* Имя листа в Excel: не больше 31 символа и без : \ / ? * [ ] */
    var sheet = String(cfg.subtitle || cfg.title || 'Список')
      .replace(/[:\\\/?*\[\]]/g, ' ').slice(0, 31);

    return '<?xml version="1.0" encoding="UTF-8"?>\r\n' +
      '<?mso-application progid="Excel.Sheet"?>\r\n' +
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"' +
      ' xmlns:o="urn:schemas-microsoft-com:office:office"' +
      ' xmlns:x="urn:schemas-microsoft-com:office:excel"' +
      ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
      '<Styles>' +
      '<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Top" ss:WrapText="1"/>' +
      '<Font ss:FontName="Calibri" ss:Size="11"/></Style>' +
      '<Style ss:ID="h"><Font ss:FontName="Calibri" ss:Size="11" ss:Bold="1"/>' +
      '<Interior ss:Color="#E8F5F6" ss:Pattern="Solid"/>' +
      '<Alignment ss:Vertical="Center" ss:WrapText="1"/></Style>' +
      '<Style ss:ID="u"><Font ss:FontName="Calibri" ss:Size="11" ss:Color="#B3403A" ss:Bold="1"/>' +
      '<Alignment ss:Vertical="Top" ss:WrapText="1"/></Style>' +
      '</Styles>' +
      '<Worksheet ss:Name="' + x(sheet) + '"><Table>' + widths + head + body +
      '</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel">' +
      '<FreezePanes/><FrozenNoSplit/><SplitHorizontal>1</SplitHorizontal>' +
      '<TopRowBottomPane>1</TopRowBottomPane><ActivePane>2</ActivePane>' +
      '</WorksheetOptions></Worksheet></Workbook>';
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function copyText(text, okMsg) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-10000px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    if (!ok && navigator.clipboard) {
      return navigator.clipboard.writeText(text)
        .then(function () { UI.toast(okMsg); })
        .catch(function () { UI.toast('Скопируйте текст вручную', true); });
    }
    UI.toast(ok ? okMsg : 'Скопировать не удалось', !ok);
    return Promise.resolve();
  }

  /* ======================= Окно ======================= */

  /*
   * open(cfg): { title, subtitle, rows: [...], hint }
   * Возвращает ничего — окно живёт само.
   */
  function open(cfg) {
    cfg = cfg || {};
    var rows = cfg.rows || [];
    if (!rows.length) {
      UI.toast('В списке нет ни одной записи — измените отбор', true);
      return;
    }

    ExportWeek.loadLogo().then(function (logoSrc) {
      cfg.logoSrc = logoSrc;

      var checks = COLUMNS.filter(function (c) { return !c.always; }).map(function (c) {
        return '<label class="row"><input type="checkbox" name="c_' + c.key + '"' +
          (c.def ? ' checked' : '') + '> ' + U.esc(titleOf(cfg, c).toLowerCase()) + '</label>';
      }).join('');

      UI.modal({
        title: 'Список на обзвон и рассылку',
        wide: true,
        body:
          '<div class="card small"><b>' + U.esc(cfg.subtitle || cfg.title || '') + '</b> · ' +
          rows.length + ' ' + U.plural(rows.length, 'запись', 'записи', 'записей') +
          (cfg.hint ? '<div class="muted">' + U.esc(cfg.hint) + '</div>' : '') + '</div>' +
          '<div class="row small"><span class="muted">Столбцы:</span>' + checks +
          '<label class="row"><input type="checkbox" name="logo" checked> логотип</label></div>' +
          '<div class="row small"><span class="muted">Лист:</span>' +
          '<select name="orient">' +
          '<option value="auto">подобрать автоматически</option>' +
          '<option value="portrait">книжный</option>' +
          '<option value="landscape">альбомный</option>' +
          '</select><span class="muted" data-lay></span></div>' +
          '<div class="row small">' +
          '<button type="button" data-copy-phones>Копировать телефоны</button>' +
          '<button type="button" data-copy-mails>Копировать e-mail</button>' +
          '<button type="button" data-csv>Скачать CSV</button>' +
          '<button type="button" data-xls>Скачать XLS</button>' +
          '</div>' +
          '<div class="small muted">CSV и XLS открываются в Excel и LibreOffice. ' +
          'Для PDF нажмите «Печать / PDF» и выберите принтер «Сохранить как PDF». ' +
          'Пустая графа «Отметка» — чтобы помечать результат обзвона на распечатке.</div>' +
          '<div class="print-preview" data-preview></div>',
        onMount: function (root, api) {
          function cols() {
            var o = UI.readForm(root);
            return COLUMNS.filter(function (c) { return c.always || o['c_' + c.key]; });
          }
          function current() {
            var o = UI.readForm(root);
            return Object.assign({}, cfg, { logo: o.logo !== false });
          }

          function draw() {
            var now = current(), cs = cols();
            var lay = layout(now, cs, UI.readForm(root).orient || 'auto');
            var html = sheetHtml(now, cs, lay);
            var box = U.$('[data-preview]', root);
            var pageW = lay.sheetMm * MM;
            var scale = Math.min(1, (box.clientWidth - 10) / pageW);
            box.innerHTML = '<div class="p-sheet l-sheet">' +
              '<div class="p-sheet-inner" style="width:' + lay.sheetMm + 'mm;' +
              'transform:scale(' + scale.toFixed(3) + ')">' + html + '</div></div>';
            /* высоту внешнего блока подгоняем под уже отмасштабированное содержимое */
            var inner = U.$('.p-sheet-inner', box);
            var h = inner.getBoundingClientRect().height;
            /* +2 px — иначе правый край листа срезается на доли пикселя масштабирования */
            inner.parentNode.style.width = (Math.ceil(pageW * scale) + 2) + 'px';
            inner.parentNode.style.height = Math.ceil(h) + 'px';
            U.$('[data-lay]', root).textContent = layoutName(lay) +
              (lay.tight ? ' · столбцов многовато, снимите лишние' : '');
            api.sheet = html;
            api.page = lay.page;
          }

          U.$$('input,select', root).forEach(function (i) {
            i.addEventListener('change', draw);
          });

          U.$('[data-copy-phones]', root).addEventListener('click', function () {
            var list = rows.map(function (r) { return String(r.phone || '').trim(); })
              .filter(Boolean);
            if (!list.length) return UI.toast('Ни у кого из списка не указан телефон', true);
            copyText(list.join(', '), 'Телефоны скопированы (' + list.length + ')');
          });
          U.$('[data-copy-mails]', root).addEventListener('click', function () {
            var list = rows.map(function (r) { return String(r.email || '').trim(); })
              .filter(Boolean);
            if (!list.length) return UI.toast('Ни у кого из списка не указан e-mail', true);
            copyText(list.join(', '), 'Адреса скопированы (' + list.length + ')');
          });
          U.$('[data-csv]', root).addEventListener('click', function () {
            download(fileBase(cfg) + '.csv', csvText(cfg, cols()), 'text/csv');
            UI.toast('Файл CSV скачан');
          });
          U.$('[data-xls]', root).addEventListener('click', function () {
            download(fileBase(cfg) + '.xls', xlsText(cfg, cols()), 'application/vnd.ms-excel');
            UI.toast('Файл XLS скачан');
          });

          draw();
        },
        buttons: [
          { text: 'Закрыть' },
          {
            text: 'Печать / PDF', cls: 'primary',
            act: function (api) {
              Printer.sheet(api.sheet, api.page || 'A4 portrait');
              return false;                 // окно оставляем открытым
            }
          }
        ]
      });
    });
  }

  return {
    open: open, columns: COLUMNS, colByKey: colByKey,
    sheetHtml: sheetHtml, csvText: csvText, xlsText: xlsText,
    layout: layout, layoutName: layoutName, textEm: textEm,
    slug: slug, fileBase: fileBase, download: download
  };
})();
