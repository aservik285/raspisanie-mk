/*
 * Вывод недели наружу: печать/PDF и текст поста для Telegram.
 * week — структура из DB.loadWeek().
 */
var ExportWeek = (function () {

  /*
   * Подпись студии — одна на пост и на печатную форму.
   * Правится прямо в окне выгрузки и запоминается (таблица settings, ключ 'signature').
   */
  var DEFAULT_SIGNATURE =
    '📍 ТЦ «Градъ», ул. Солнечная, 3А стр. 1, цокольный этаж, павильон 30\n' +
    '📝 Запись: +7 925 042 777 2 · marmiha.ru';

  /* У листовки «Ближайшие группы» подпись своя — приглашающая, без адреса */
  var DEFAULT_GROUPS_SIGNATURE =
    'Добро пожаловать!\n' +
    'Запись по телефону\n' +
    '+7 925 042 777 2\n' +
    'или на сайте marmiha.ru';

  /* key: 'groups' — подпись листовки «Ближайшие группы», иначе общая подпись студии */
  function sigKey(key) { return key === 'groups' ? 'signature_groups' : 'signature'; }
  function sigDefault(key) { return key === 'groups' ? DEFAULT_GROUPS_SIGNATURE : DEFAULT_SIGNATURE; }

  function loadSignature(key) {
    return DB.settings.get(sigKey(key), sigDefault(key));
  }

  function saveSignature(text, key) {
    return DB.settings.set(sigKey(key), text);
  }

  /*
   * Логотип печатной формы: по умолчанию фирменный файл из app/img,
   * но его можно заменить своим прямо в окне печати — тогда он хранится
   * в настройках (data-URI) и переедет вместе с данными в Supabase.
   */
  /* logo-kit.jpg — знак с подписью «Купи или Твори»; app/img/logo.svg — вариант из логобука */
  var DEFAULT_LOGO = window.SCHEDULEMK_LOGO || 'app/img/logo-kit.jpg';
  var MAX_LOGO_BYTES = 400 * 1024;

  function loadLogo() {
    return DB.settings.get('logo', '').then(function (v) { return v || DEFAULT_LOGO; });
  }

  function saveLogo(dataUrl) {
    return DB.settings.set('logo', dataUrl || '');
  }

  /* Читает выбранный файл картинки в data-URI */
  function readLogoFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file) return resolve(null);
      if (!/^image\//.test(file.type)) return reject(new Error('Нужен файл картинки: PNG, SVG или JPG'));
      if (file.size > MAX_LOGO_BYTES) {
        return reject(new Error('Файл больше 400 КБ — возьмите вариант полегче (SVG или PNG поменьше)'));
      }
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('Не удалось прочитать файл')); };
      r.readAsDataURL(file);
    });
  }

  /* ======================= Лист A4 и подгонка под одну страницу ======================= */

  var MM = 96 / 25.4;              // мм в пикселях при стандартных 96 dpi
  var SAFETY = 0.97;               // запас на различия браузеров и драйверов принтера
  var BASE_PT = { m: 12, l: 14, xl: 16 };   // должно совпадать с .p-root / .sz-l / .sz-xl в style.css
  var MIN_PT = 7.5;

  /*
   * Варианты листа. Размеры — уже за вычетом полей 10 мм с каждой стороны.
   * groups — какие дни недели попадают на каждый лист (0 = понедельник).
   */
  var LAYOUTS = {
    portrait1: {
      page: 'A4 portrait', w: 190, h: 277,
      groups: [[0, 1, 2, 3, 4, 5, 6]],
      title: 'один лист, книжная'
    },
    landscape2: {
      page: 'A4 landscape', w: 277, h: 190,
      groups: [[0, 1, 2, 3], [4, 5, 6]],
      columns: 3,                    // альбомный лист низкий, зато широкий — дни раскладываем в три колонки
      title: 'два листа, альбомная'
    }
  };

  function layoutOf(opts) { return LAYOUTS[(opts || {}).layout] || LAYOUTS.portrait1; }
  function usableHeightPx(opts) { return layoutOf(opts).h * MM * SAFETY; }
  function pageCount(opts) { return layoutOf(opts).groups.length; }

  /*
   * Высота каждого листа при его печатной ширине: меряем скрытым блоком.
   * Возвращает массив высот — по одной на лист.
   */
  function measureHeights(html, widthMm) {
    var box = document.createElement('div');
    box.className = 'p-measure';
    box.style.width = widthMm + 'mm';
    box.innerHTML = html;
    document.body.appendChild(box);
    var hs = Array.prototype.map.call(box.querySelectorAll('.p-root'), function (el) {
      return el.getBoundingClientRect().height;
    });
    box.remove();
    return hs.length ? hs : [0];
  }

  function measureHeight(html, widthMm) {
    return Math.max.apply(null, measureHeights(html, widthMm || layoutOf({}).w));
  }

  /*
   * Подбирает кегль так, чтобы каждый лист поместился на свою страницу.
   * Возвращает { html, fontPt, basePt, height, fits, shrunk }.
   */
  function fitToPage(week, opts) {
    var L = layoutOf(opts);
    var basePt = BASE_PT[opts.size] || BASE_PT.l;
    var limit = L.h * MM * SAFETY;

    function build(pt) { return printHtml(week, Object.assign({}, opts, { fontPt: pt })); }
    function tallest(html) { return Math.max.apply(null, measureHeights(html, L.w)); }

    /* Выбранный размер и так помещается — ничего не трогаем */
    var html = printHtml(week, Object.assign({}, opts, { fontPt: null }));
    var h = tallest(html);
    if (h <= limit) {
      return { html: html, fontPt: basePt, basePt: basePt, height: h, fits: true, shrunk: false };
    }

    /*
     * Высота меняется с кеглем не строго пропорционально (переносы строк «прыгают»),
     * поэтому ищем максимальный подходящий кегль делением отрезка, а не одной формулой.
     */
    var lo = MIN_PT, hi = basePt;
    var best = build(lo), bestPt = lo, bestH = tallest(best);
    if (bestH > limit) {
      return { html: best, fontPt: lo, basePt: basePt, height: bestH, fits: false, shrunk: true };
    }
    for (var i = 0; i < 8 && hi - lo > 0.1; i++) {
      var mid = (lo + hi) / 2;
      var candidate = build(mid);
      var ch = tallest(candidate);
      if (ch <= limit) { lo = mid; best = candidate; bestPt = mid; bestH = ch; }
      else { hi = mid; }
    }
    return {
      html: best, fontPt: bestPt, basePt: basePt, height: bestH,
      fits: true, shrunk: bestPt < basePt - 0.05
    };
  }

  /* ======================= Печать / PDF ======================= */

  /*
   * Название МК для листа. Ссылка остаётся тегом <a>, поэтому в PDF («Сохранить как PDF»)
   * она кликается, но оформления ссылки нет (.p-link) — на бумаге это обычный текст.
   */
  function pName(w, opts, fallback) {
    if (!w) return U.esc(fallback || '—');
    var name = U.esc(w.name);
    if (!w.url || opts.links === false) return name;
    return '<a class="p-link" href="' + U.esc(U.href(w.url)) + '">' + name + '</a>';
  }

  /*
   * QR рядом с МК: ведёт на страницу записи из карточки МК.
   * Код рисуется своим генератором (app/js/qr.js) прямо в SVG — печать
   * не зависит от интернета, а адрес не уходит на сторонние сервисы.
   */
  function pQr(w, opts) {
    if (opts.qr === false || !w || !w.url) return '';
    try {
      return '<span class="p-qr">' +
        QR.svg(U.href(w.url), { margin: 1, size: '18mm', title: 'Запись: ' + w.name }) +
        '</span>';
    } catch (e) {
      console.warn('QR не построен для «' + w.name + '»:', e.message);
      return '';
    }
  }

  /*
   * Раскладывает элементы по колонкам, выравнивая суммарный «вес» (число занятий).
   * Дни не разрываются: каждый целиком попадает в одну колонку.
   */
  function splitColumns(items, weights, cols) {
    var total = weights.reduce(function (s, w) { return s + w; }, 0);
    var target = total / cols;
    var out = [], acc = 0, c = 0;
    for (var k = 0; k < cols; k++) out.push([]);

    for (var i = 0; i < items.length; i++) {
      var itemsLeft = items.length - i;             // включая текущий
      var colsAfter = cols - c - 1;                 // сколько колонок ещё пустует
      /*
       * Переходим в следующую колонку, когда текущая набрала свою долю
       * (элемент кладём туда, где он меньше портит баланс), но только если
       * оставшихся дней хватит, чтобы ни одна колонка не осталась пустой.
       */
      var better = acc > 0 && acc + weights[i] / 2 >= target;
      var enough = itemsLeft > colsAfter - 1;
      if (colsAfter > 0 && (better || itemsLeft <= colsAfter) && enough) {
        c++;
        acc = 0;
      }
      out[c].push(items[i]);
      acc += weights[i];
    }
    return out.filter(function (part) { return part.length; });
  }

  function printHtml(week, opts) {
    opts = opts || {};
    var L = layoutOf(opts);
    return L.groups.map(function (dayIndexes, pageNo) {
      return pageHtml(week, opts, dayIndexes, pageNo, L);
    }).join('');
  }

  /* Занятие, на которое уже кто-то записан (составной МК записей иметь не может) */
  function hasBooking(it) { return !it.isComposite && it.taken > 0; }

  function pageHtml(week, opts, dayIndexes, pageNo, L) {
    /*
     * only:'booked' — листовка «Ближайшие группы»: в ней только занятия
     * с набранными участниками, а дни без таких занятий не печатаются вовсе.
     */
    var booked = opts.only === 'booked';
    function visible(it) {
      return it.ev.status !== 'cancelled' && (!booked || hasBooking(it));
    }

    var days = dayIndexes.map(function (i) { return week.days[i]; })
      .filter(function (d) { return !!d; });
    if (booked) {
      days = days.filter(function (d) { return d.events.some(visible); });
    }

    var cols = Math.min(L.columns || 1, days.length);

    var dayRows = days.map(function (d) {
      var events = d.events.filter(visible);
      var cells = events.length
        ? events.map(function (it) {
          var w = it.workshop;
          var seats = '';
          if (!it.isComposite && opts.seats !== false) {
            if (it.capacity !== null) {
              seats = ' <span class="p-seats">' +
                (it.free > 0 ? '(свободно ' + it.free + ' из ' + it.capacity + ')' : '(мест нет)') +
                '</span>';
            } else if (booked && it.taken) {
              seats = ' <span class="p-seats">(записано ' + it.taken + ')</span>';
            }
          }
          var extra = [];
          if (it.isComposite && it.parts.length) {
            extra.push(it.parts.map(function (p) { return pName(p, opts); }).join(' · '));
          }
          if (opts.price !== false && w && w.price) extra.push(U.esc(U.money(w.price)));
          if (opts.master && it.master) extra.push(U.esc(it.master.fio));
          /*
           * В расписании занятия с записями выделены фоном: сразу видно, где группа
           * уже набирается. В листовке «Ближайшие группы» такие все — там не выделяем.
           */
          var mark = (!booked && opts.mark !== false && hasBooking(it)) ? ' p-booked' : '';
          return '<div class="p-slot' + mark + '"><span class="p-time">' +
            U.esc(U.timeRange(it.ev.time_start, it.ev.time_end)) + '</span>' +
            '<span class="p-body"><span class="p-name">' + pName(w, opts, '—') + '</span>' + seats +
            (extra.length ? '<span class="p-extra">' + extra.join(' · ') + '</span>' : '') +
            '</span>' + pQr(w, opts) + '</div>';
        }).join('')
        : '<div class="p-slot p-off">выходной</div>';
      /* Даты на листе — по желанию: расписание недели печатается и без них */
      var dayDate = opts.dates ? U.fmtDayMonth(d.date) : '';
      /*
       * В несколько колонок день пишем строкой-заголовком над занятиями:
       * отдельный столбец с названием дня съедал бы ширину в каждой колонке.
       */
      if (cols > 1) {
        return '<tr class="p-dayhead"><th>' + U.wdFull(d.weekday) +
          (dayDate ? '<span class="p-date"> · ' + dayDate + '</span>' : '') + '</th></tr>' +
          '<tr><td>' + cells + '</td></tr>';
      }
      return '<tr><th>' + U.wdFull(d.weekday) +
        (dayDate ? '<div class="p-date">' + dayDate + '</div>' : '') + '</th>' +
        '<td>' + cells + '</td></tr>';
    });

    /*
     * На альбомном листе дни раскладываются по колонкам: лист низкий, но широкий,
     * а высоту диктует самая загруженная колонка. Поэтому делим не поровну по дням,
     * а так, чтобы занятий в колонках было примерно поровну — тогда шрифт и QR
     * получаются крупнее.
     */
    var table;
    if (!days.length) {
      /* Листовка без единой набранной группы: пустой лист сбивает с толку, пишем словами */
      table = '<div class="g-empty">На этой неделе набранных групп пока нет.</div>';
    } else if (cols > 1) {
      var weights = days.map(function (d) {
        return Math.max(1, d.events.filter(visible).length);
      });
      table = '<div class="p-cols">' + splitColumns(dayRows, weights, cols).map(function (part) {
        return '<table class="p-table">' + part.join('') + '</table>';
      }).join('') + '</div>';
    } else {
      table = '<table class="p-table">' + dayRows.join('') + '</table>';
    }

    var logo = opts.logo !== false && opts.logoSrc
      ? '<img class="p-logo" src="' + U.esc(opts.logoSrc) + '" alt="">' : '';

    /*
     * Многостраничный вариант читается как одно полотно: шапка печатается только
     * на первом листе, подпись — только на последнем. Второй лист — продолжение,
     * поэтому ни заголовка, ни нумерации на нём нет.
     */
    var last = L.groups.length - 1;
    var head = pageNo === 0
      ? '<div class="p-head">' + logo +
        '<div class="p-titles"><h2>' + U.esc(opts.title || 'Расписание мастер-классов') + '</h2>' +
        (opts.dates ? '<div class="p-week">' + U.weekTitle(week.monday) + '</div>' : '') +
        '</div></div>'
      : '';
    var foot = (pageNo === last && opts.footer)
      ? '<div class="p-foot' + (booked ? ' g-foot' : '') + '">' +
        U.esc(String(opts.footer).trim()).replace(/\n/g, '<br>') + '</div>'
      : '';

    return '<div class="p-root ' + (opts.size === 'xl' ? 'sz-xl' : (opts.size === 'm' ? '' : 'sz-l')) +
      (booked ? ' g-root' : '') +
      (L.page.indexOf('landscape') !== -1 ? ' land' : '') + (pageNo > 0 ? ' p-next' : '') + '"' +
      (opts.fontPt ? ' style="font-size:' + (Math.round(opts.fontPt * 10) / 10) + 'pt"' : '') + '>' +
      head + table + foot + '</div>';
  }

  /*
   * Два печатных документа строятся одним и тем же окном: различаются набором
   * галочек, подписью внизу листа и опциями сборки (опции документа всегда
   * сильнее галочек — например, даты в «Ближайших группах» нужны всегда).
   */
  var SIZE_CONTROLS =
    '<label class="row">размер шрифта <select name="size">' +
    '<option value="m">обычный</option>' +
    '<option value="l" selected>крупный</option>' +
    '<option value="xl">очень крупный</option></select></label>' +
    '<label class="row"><input type="checkbox" name="fit" checked> уместить на один лист</label>' +
    '<button type="button" data-logo-pick>Заменить логотип…</button>' +
    '<button type="button" data-logo-reset hidden>Вернуть стандартный</button>' +
    '<input type="file" accept="image/*" data-logo-file hidden>';

  var DOCS = {
    schedule: {
      modalTitle: 'Печать расписания / сохранение в PDF',
      sig: '',
      base: {},
      footLabel: 'Подпись внизу листа',
      hint: 'Подпись сохраняется и подставляется в пост для Telegram. ' +
        'В окне печати выберите принтер «Сохранить как PDF», поля — «по умолчанию», ' +
        'колонтитулы выключите: тогда лист выйдет ровно таким, как в предпросмотре.',
      controls:
        '<label class="row"><input type="checkbox" name="seats" checked> свободные места</label>' +
        '<label class="row"><input type="checkbox" name="price" checked> стоимость</label>' +
        '<label class="row"><input type="checkbox" name="master"> мастер</label>' +
        '<label class="row"><input type="checkbox" name="dates"> даты</label>' +
        '<label class="row"><input type="checkbox" name="logo" checked> логотип</label>' +
        '<label class="row"><input type="checkbox" name="qr" checked> QR-коды на запись</label>' +
        '<label class="row">формат <select name="layout">' +
        '<option value="portrait1">книжная, 1 лист</option>' +
        '<option value="landscape2">альбомная, 2 листа: Пн–Чт и Пт–Вс</option>' +
        '</select></label>' + SIZE_CONTROLS
    },
    groups: {
      modalTitle: 'Печать «Ближайшие группы»',
      sig: 'groups',
      /* дата и день недели здесь — главное, поэтому включены всегда */
      base: { only: 'booked', title: 'Ближайшие группы', dates: true, seats: true },
      footLabel: 'Подпись внизу листовки (первая строка печатается крупнее)',
      hint: 'На лист попадают только мастер-классы этой недели, на которые уже есть записи. ' +
        'В окне печати выберите принтер «Сохранить как PDF», поля — «по умолчанию», ' +
        'колонтитулы выключите.',
      controls:
        '<label class="row"><input type="checkbox" name="price"> стоимость</label>' +
        '<label class="row"><input type="checkbox" name="master"> мастер</label>' +
        '<label class="row"><input type="checkbox" name="logo" checked> логотип</label>' +
        '<label class="row"><input type="checkbox" name="qr" checked> QR-коды на запись</label>' +
        SIZE_CONTROLS
    }
  };

  function print(week) { return openPrint(week, DOCS.schedule); }
  function groups(week) { return openPrint(week, DOCS.groups); }

  function openPrint(week, doc) {
    if (!week) return;
    Promise.all([loadSignature(doc.sig), loadLogo()]).then(function (r) {
      var signature = r[0], logoSrc = r[1];
      UI.modal({
        title: doc.modalTitle,
        wide: true,
        body:
          '<div class="row small">' + doc.controls + '</div>' +
          UI.textarea(doc.footLabel, 'footer', signature, 'Адрес, телефон, сайт') +
          '<div class="small muted">' + doc.hint + '</div>' +
          '<div class="print-preview" data-preview></div>' +
          '<div class="p-fit" data-fit></div>',
        onMount: function (root, api) {
          function opts() {
            var o = Object.assign(UI.readForm(root), doc.base);
            o.logoSrc = logoSrc;
            return o;
          }

          /* Предпросмотр — настоящие листы A4 в масштабе, каждый своей страницей */
          function draw() {
            var o = opts();
            var L = layoutOf(o);
            var limit = usableHeightPx(o);

            var res = o.fit ? fitToPage(week, o) : (function () {
              var html = printHtml(week, o);
              var hs = measureHeights(html, L.w);
              return {
                html: html, height: Math.max.apply(null, hs), heights: hs,
                fits: Math.max.apply(null, hs) <= limit, shrunk: false, fontPt: 0
              };
            })();
            var heights = res.heights || measureHeights(res.html, L.w);

            /* каждый лист рисуем отдельной страницей нужной ориентации */
            var box = U.$('[data-preview]', root);
            var pageW = L.w * MM, pageH = L.h * MM;
            var scale = Math.min(1, (box.clientWidth - 4) / pageW);

            var tmp = document.createElement('div');
            tmp.innerHTML = res.html;
            var sheets = Array.prototype.map.call(tmp.querySelectorAll('.p-root'), function (el, i) {
              var over = heights[i] > limit ? Math.ceil(heights[i] / limit) : 1;
              return '<div class="p-sheet" style="width:' + Math.round(pageW * scale) + 'px;' +
                'height:' + Math.round(pageH * scale * over) + 'px">' +
                '<div class="p-sheet-inner" style="width:' + L.w + 'mm;' +
                'transform:scale(' + scale.toFixed(3) + ')">' + el.outerHTML + '</div></div>';
            }).join('');
            box.innerHTML = sheets;

            var fitBox = U.$('[data-fit]', root);
            var n = L.groups.length;
            var listok = n + ' ' + U.plural(n, 'лист', 'листа', 'листов') + ' A4, ' +
              (L.page.indexOf('landscape') !== -1 ? 'альбомных' : 'книжный');
            if (res.fits) {
              fitBox.className = 'p-fit ok';
              fitBox.textContent = 'Помещается: ' + listok +
                (res.shrunk ? ' (шрифт уменьшен до ' + (Math.round(res.fontPt * 10) / 10) +
                  ' pt, чтобы всё влезло)' : '');
            } else {
              var pages = Math.max(1, Math.ceil(res.height / limit));
              fitBox.className = 'p-fit over';
              fitBox.textContent = 'Не помещается: один из листов займёт ' + pages + ' ' +
                U.plural(pages, 'страницу', 'страницы', 'страниц') +
                '. Включите «уместить на лист» или выберите размер поменьше.';
            }

            U.$('[data-logo-reset]', root).hidden = logoSrc === DEFAULT_LOGO;
            api.printHtml = res.html;
            api.layout = L;
          }
          api.opts = opts;

          U.$$('input, textarea, select', root).forEach(function (i) {
            i.addEventListener('input', draw);
            i.addEventListener('change', draw);
          });
          root.querySelector('[name=footer]').addEventListener('change', function (e) {
            saveSignature(e.target.value, doc.sig);
          });

          var fileInput = U.$('[data-logo-file]', root);
          U.$('[data-logo-pick]', root).addEventListener('click', function () { fileInput.click(); });
          fileInput.addEventListener('change', function () {
            var f = fileInput.files[0];
            fileInput.value = '';
            readLogoFile(f).then(function (dataUrl) {
              if (!dataUrl) return;
              logoSrc = dataUrl;
              return saveLogo(dataUrl).then(function () {
                api.error('');
                draw();
                UI.toast('Логотип заменён');
              });
            }).catch(function (e) { api.error(e.message); });
          });
          U.$('[data-logo-reset]', root).addEventListener('click', function () {
            logoSrc = DEFAULT_LOGO;
            saveLogo('').then(function () { draw(); UI.toast('Логотип возвращён к стандартному'); });
          });

          draw();
        },
        buttons: [
          { text: 'Закрыть' },
          {
            text: 'Печать / PDF', cls: 'primary',
            act: function (api) {
              saveSignature(api.opts().footer, doc.sig);
              doPrint(api.printHtml, api.layout);   // печатаем ровно то, что в предпросмотре
              return false;                          // окно оставляем открытым
            }
          }
        ]
      });
    });
  }

  /* Печатаем прямо из этой страницы: скрываем интерфейс, показываем область печати. */
  function doPrint(html, layout) {
    var L = layout || layoutOf({});
    var area = document.getElementById('print-area');
    if (!area) {
      area = document.createElement('div');
      area.id = 'print-area';
      document.body.appendChild(area);
    }
    area.innerHTML = html;

    /* Ориентацию листа задаём правилом @page — оно глобальное, поэтому ставим его на время печати */
    var pageStyle = document.getElementById('print-page-style');
    if (!pageStyle) {
      pageStyle = document.createElement('style');
      pageStyle.id = 'print-page-style';
      document.head.appendChild(pageStyle);
    }
    pageStyle.textContent = '@media print{@page{size:' + L.page + '; margin:10mm}}';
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

  /* ======================= Пост для Telegram ======================= */

  var EMOJI = ['🌿', '🌸', '🎨', '🧶', '✨', '🍂', '☕'];

  function telegramText(week, opts) {
    opts = opts || {};
    var out = [];
    out.push('🗓 РАСПИСАНИЕ НА НЕДЕЛЮ');
    out.push('📅 ' + U.weekTitle(week.monday));
    out.push('');

    week.days.forEach(function (d, i) {
      var events = d.events.filter(function (it) { return it.ev.status !== 'cancelled'; });
      if (!events.length) {
        if (opts.showOff !== false) {
          out.push(EMOJI[i % EMOJI.length] + ' ' + U.wdFull(d.weekday).toUpperCase() + ', ' + U.fmtDayMonth(d.date));
          out.push('— выходной —');
          out.push('');
        }
        return;
      }
      out.push(EMOJI[i % EMOJI.length] + ' ' + U.wdFull(d.weekday).toUpperCase() + ', ' + U.fmtDayMonth(d.date));
      events.forEach(function (it) {
        var w = it.workshop;
        var line = '🕐 ' + U.timeRange(it.ev.time_start, it.ev.time_end) + ' — ' + (w ? w.name : '—');
        if (opts.price !== false && w && w.price) line += ' · ' + U.money(w.price);
        out.push(line);

        if (it.isComposite && it.parts.length) {
          it.parts.forEach(function (p) { out.push('      ▫️ ' + p.name); });
        }
        if (opts.seats !== false && !it.isComposite && it.capacity !== null) {
          out.push(it.free > 0
            ? '      ✅ свободно ' + it.free + ' ' + U.plural(it.free, 'место', 'места', 'мест')
            : '      ⛔️ мест нет');
        }
        if (opts.links && w && w.url) out.push('      🔗 ' + w.url);
      });
      out.push('');
    });

    if (opts.footer && String(opts.footer).trim()) {
      out.push(String(opts.footer).trim());
    }
    return out.join('\n');
  }

  function telegram(week) {
    if (!week) return;
    loadSignature().then(function (signature) {
      UI.modal({
        title: 'Пост для Telegram',
        wide: true,
        body:
          '<div class="row small">' +
          '<label class="row"><input type="checkbox" name="seats" checked> свободные места</label>' +
          '<label class="row"><input type="checkbox" name="price" checked> стоимость</label>' +
          '<label class="row"><input type="checkbox" name="links"> ссылки на МК</label>' +
          '<label class="row"><input type="checkbox" name="showOff" checked> выходные дни</label>' +
          '</div>' +
          UI.textarea('Подпись в конце (сохраняется)', 'footer', signature, 'Адрес, телефон, сайт') +
          '<textarea data-text style="min-height:340px; font-family:Consolas,monospace; font-size:13px"></textarea>',
        onMount: function (root) {
          function draw() {
            var o = UI.readForm(root);
            U.$('[data-text]', root).value = telegramText(week, o);
          }
          U.$$('input, [name=footer]', root).forEach(function (i) { i.addEventListener('input', draw); });
          root.querySelector('[name=footer]').addEventListener('change', function (e) {
            saveSignature(e.target.value);
          });
          draw();
        },
        buttons: [
          { text: 'Закрыть' },
          {
            text: 'Скачать .txt',
            act: function (api, root) {
              var name = 'raspisanie-' + week.monday + '.txt';
              saveSignature(UI.readForm(root).footer);
              download(name, U.$('[data-text]', root).value);
              return false;
            }
          },
          {
            text: 'Копировать', cls: 'primary',
            act: function (api, root) {
              var ta = U.$('[data-text]', root);
              saveSignature(UI.readForm(root).footer);
              ta.select();
              var ok = false;
              try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
              if (!ok && navigator.clipboard) {
                return navigator.clipboard.writeText(ta.value).then(function () {
                  UI.toast('Текст скопирован');
                  return false;
                });
              }
              UI.toast(ok ? 'Текст скопирован' : 'Скопируйте текст вручную (Ctrl+C)', !ok);
              return false;
            }
          }
        ]
      });
    });
  }

  function download(filename, text) {
    var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  return {
    print: print, groups: groups, telegram: telegram, telegramText: telegramText, printHtml: printHtml,
    download: download, defaultSignature: DEFAULT_SIGNATURE,
    defaultGroupsSignature: DEFAULT_GROUPS_SIGNATURE, defaultLogo: DEFAULT_LOGO,
    loadSignature: loadSignature, saveSignature: saveSignature,
    loadLogo: loadLogo, saveLogo: saveLogo,
    fitToPage: fitToPage, measureHeight: measureHeight, measureHeights: measureHeights,
    usableHeightPx: usableHeightPx, layouts: LAYOUTS, layoutOf: layoutOf, pageCount: pageCount,
    baseFontPt: BASE_PT
  };
})();



