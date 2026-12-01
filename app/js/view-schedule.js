/* Главный экран: расписание на неделю, записи клиентов, свободные места. */
var ScheduleView = (function () {

  var state = {
    monday: U.weekStart(U.today()),
    /* фильтр: списки выбранных МК и мастеров, сохраняются при листании недель */
    filter: { workshop_ids: [], master_ids: [] }
  };
  var host = null;
  var week = null;              // результат DB.loadWeek — вся неделя
  var wsFilter = null, masterFilter = null;

  /* ======================= Фильтр по МК и мастерам ======================= */

  function filterActive() {
    return !!(state.filter.workshop_ids.length || state.filter.master_ids.length);
  }

  /*
   * Внутри списка условия складываются по «или» (любой из выбранных МК),
   * между списками — по «и» (выбранный МК и при этом выбранный мастер).
   * МК считается подходящим, если он стоит в расписании сам, подставлен
   * из составного или входит в состав составного. С мастерами так же —
   * учитываются и мастера вложенных МК.
   */
  function matches(it) {
    var f = state.filter;
    if (f.workshop_ids.length) {
      var byWs = f.workshop_ids.some(function (id) {
        return it.ev.workshop_id === id || it.ev.composite_id === id ||
          it.parts.some(function (p) { return p.id === id; });
      });
      if (!byWs) return false;
    }
    if (f.master_ids.length) {
      var byMaster = f.master_ids.some(function (id) {
        return !!(it.workshop && it.workshop.master_id === id) ||
          it.parts.some(function (p) { return p.master_id === id; });
      });
      if (!byMaster) return false;
    }
    return true;
  }

  /* Неделя в том виде, в каком она на экране: экспорт и печать берут её же */
  function filteredWeek() {
    if (!week) return week;
    if (!filterActive()) return week;
    return {
      monday: week.monday,
      dates: week.dates,
      days: week.days.map(function (d) {
        return { date: d.date, weekday: d.weekday, events: d.events.filter(matches) };
      })
    };
  }

  function resetFilter() {
    state.filter.workshop_ids = [];
    state.filter.master_ids = [];
    if (wsFilter) wsFilter.set([]);
    if (masterFilter) masterFilter.set([]);
    draw();
  }

  /* ======================= Отрисовка ======================= */

  function render(h) {
    host = h;
    host.innerHTML =
      '<div class="week-bar no-print">' +
      '<button data-prev title="Предыдущая неделя">◀</button>' +
      '<span class="week-title" data-title></span>' +
      '<button data-next title="Следующая неделя">▶</button>' +
      '<button data-today>Текущая неделя</button>' +
      '<label class="row small">перейти к дате <input type="date" data-jump></label>' +
      '<div class="spacer"></div>' +
      '<button data-fill>Заполнить по шаблону</button>' +
      '<button data-add class="primary">+ Занятие</button>' +
      '<button data-tg>Пост для Telegram</button>' +
      '<button data-print>Печать / PDF</button>' +
      '<button data-groups title="Лист с набранными группами этой недели">Ближайшие группы</button>' +
      '<button data-clear class="danger" title="Удалить занятия этой недели">Очистить неделю</button>' +
      '</div>' +
      '<div class="filter-bar no-print">' +
      '<span class="small muted filter-label">Фильтр:</span>' +
      '<div class="filter-field" data-f-ws></div>' +
      '<div class="filter-field" data-f-master></div>' +
      '<button data-f-reset hidden>Сбросить фильтр</button>' +
      '</div>' +
      '<div data-summary class="small muted" style="margin-bottom:8px"></div>' +
      '<div class="days" data-days></div>';

    U.$('[data-prev]', host).addEventListener('click', function () { go(-7); });
    U.$('[data-next]', host).addEventListener('click', function () { go(7); });
    U.$('[data-today]', host).addEventListener('click', function () {
      state.monday = U.weekStart(U.today());
      reload();
    });
    U.$('[data-jump]', host).addEventListener('change', function (e) {
      if (!e.target.value) return;
      state.monday = U.weekStart(e.target.value);
      reload();
    });
    U.$('[data-fill]', host).addEventListener('click', fillWeek);
    U.$('[data-clear]', host).addEventListener('click', clearWeek);
    U.$('[data-add]', host).addEventListener('click', function () {
      openEventForm(null, { date: U.today() >= state.monday && U.today() <= U.addDays(state.monday, 6) ? U.today() : state.monday });
    });
    /* Наружу уходит то же, что видно на экране: с учётом фильтра */
    U.$('[data-tg]', host).addEventListener('click', function () {
      ExportWeek.telegram(filteredWeek());
    });
    U.$('[data-print]', host).addEventListener('click', function () {
      ExportWeek.print(filteredWeek());
    });
    U.$('[data-groups]', host).addEventListener('click', function () {
      ExportWeek.groups(filteredWeek());
    });

    wsFilter = Picker.workshop(U.$('[data-f-ws]', host), {
      noCreate: true, withArchived: true, multiple: true, value: state.filter.workshop_ids,
      placeholder: 'все МК — начните вводить название',
      morePlaceholder: 'добавить ещё МК...',
      onChange: function (ids) { state.filter.workshop_ids = ids; draw(); }
    });
    masterFilter = Picker.master(U.$('[data-f-master]', host), {
      noCreate: true, multiple: true, value: state.filter.master_ids,
      placeholder: 'все мастера — начните вводить ФИО',
      morePlaceholder: 'добавить ещё мастера...',
      onChange: function (ids) { state.filter.master_ids = ids; draw(); }
    });
    U.$('[data-f-reset]', host).addEventListener('click', resetFilter);

    var days = U.$('[data-days]', host);
    U.on(days, 'click', 'button[data-act]', function (e, btn) {
      var act = btn.getAttribute('data-act');
      var id = btn.getAttribute('data-id');
      handle(act, id, btn);   // btn нужен кнопке «…»
    });

    return reload();
  }

  function go(n) {
    state.monday = U.addDays(state.monday, n);
    reload();
  }

  function reload() {
    return DB.loadWeek(state.monday).then(function (w) {
      week = w;
      draw();
    });
  }

  function seatsBadge(it) {
    if (it.isComposite) return '<span class="badge compose">составной МК</span>';
    if (it.capacity === null) {
      return '<span class="badge">мест не задано</span>' +
        (it.taken ? ' <span class="small muted">записано ' + it.taken + '</span>' : '');
    }
    var cls = it.free === 0 ? 'full' : (it.free <= Math.max(1, Math.round(it.capacity * 0.25)) ? 'warn' : 'ok');
    return '<span class="badge ' + cls + '">свободно ' + it.free + ' из ' + it.capacity + '</span>';
  }

  /* Название МК: если в карточке есть ссылка, само название становится гиперссылкой */
  function nameHtml(w, fallback) {
    if (!w) return U.esc(fallback || '— МК удалён —');
    var name = U.esc(w.name);
    return w.url
      ? '<a href="' + U.esc(U.href(w.url)) + '" target="_blank" rel="noopener" ' +
        'title="Открыть страницу МК">' + name + '</a>'
      : name;
  }

  function slotHtml(it) {
    var e = it.ev;
    var w = it.workshop;
    var sub = [];
    if (it.composite) sub.push('из составного: ' + it.composite.name);
    if (it.master) sub.push('мастер: ' + it.master.fio);
    if (w && w.price) sub.push(U.money(w.price));
    if (e.note) sub.push(e.note);
    if (e.status === 'cancelled') sub.unshift('ОТМЕНЕНО');

    /* Занятие с записями подсвечено: группа уже набирается — видно без чтения списка */
    var booked = !it.isComposite && it.taken > 0 && e.status !== 'cancelled';

    var html = '<div class="slot' + (e.status === 'cancelled' ? ' cancelled' : '') +
      (booked ? ' booked' : '') + '" data-ev="' + e.id + '">' +
      '<div class="slot-time">' + U.esc(U.timeRange(e.time_start, e.time_end)) + '</div>' +
      '<div class="slot-main">' +
      '<div class="slot-title">' + nameHtml(w) + ' ' + seatsBadge(it) + '</div>' +
      (sub.length ? '<div class="slot-sub">' + U.esc(sub.join(' · ')) + '</div>' : '');

    if (it.isComposite && it.parts.length) {
      html += '<ul class="parts">' + it.parts.map(function (p) {
        return '<li>' + nameHtml(p) + '</li>';
      }).join('') + '</ul>';
    }

    if (it.bookings.length) {
      html += '<div style="margin-top:4px">' + it.bookings.map(function (b) {
        return '<div class="booking-line">• ' + U.esc(b.client ? b.client.title : '—') +
          (b.seats > 1 ? ' — ' + b.seats + ' ' + U.plural(b.seats, 'место', 'места', 'мест') : '') +
          (b.info ? ' <span class="muted">(' + U.esc(b.info) + ')</span>' : '') +
          ' <button class="link no-print" data-act="unbook" data-id="' + b.id + '">убрать</button></div>';
      }).join('') + '</div>';
    }

    /*
     * На телефоне в ряду остаются только «Записать» и «Изменить»,
     * остальное прячется в .slot-extra и раскрывается кнопкой «…» (см. style.css).
     */
    html += '</div><div class="slot-actions no-print">';
    if (it.isComposite) {
      html += '<button class="primary" data-act="pick" data-id="' + e.id + '">Выбрать МК</button>';
    } else if (e.status !== 'cancelled') {
      html += '<button class="primary" data-act="book" data-id="' + e.id + '"' +
        (it.capacity !== null && it.free === 0 ? ' disabled title="Мест нет"' : '') + '>Записать</button>';
    }
    html += '<button data-act="edit" data-id="' + e.id + '">Изменить</button>' +
      '<button class="more-btn" data-act="more" data-id="' + e.id + '" title="Ещё действия">…</button>';

    html += '<span class="slot-extra">';
    if (it.composite) {
      html += '<button data-act="unpick" data-id="' + e.id + '" title="Вернуть составной МК">↺</button>';
    }
    html += '<button data-act="move" data-id="' + e.id + '">Перенести</button>' +
      '<button data-act="' + (e.status === 'cancelled' ? 'restore' : 'cancel') + '" data-id="' + e.id + '">' +
      (e.status === 'cancelled' ? 'Вернуть' : 'Отменить') + '</button>' +
      '<button class="danger" data-act="del" data-id="' + e.id + '" title="Удалить занятие">✕</button>' +
      '</span></div></div>';
    return html;
  }

  function draw() {
    U.$('[data-title]', host).textContent = U.weekTitle(state.monday);
    U.$('[data-jump]', host).value = state.monday;

    var shown = filteredWeek(), active = filterActive();
    U.$('[data-f-reset]', host).hidden = !active;

    var totalEvents = 0, totalBookings = 0, totalSeats = 0, freeSeats = 0, allEvents = 0;
    week.days.forEach(function (d) {
      d.events.forEach(function (it) { if (it.ev.status !== 'cancelled') allEvents++; });
    });
    shown.days.forEach(function (d) {
      d.events.forEach(function (it) {
        if (it.ev.status === 'cancelled') return;
        totalEvents++;
        totalBookings += it.bookings.length;
        if (it.capacity !== null) { totalSeats += it.capacity; freeSeats += it.free; }
      });
    });
    U.$('[data-summary]', host).textContent =
      (active ? 'Показано занятий: ' + totalEvents + ' из ' + allEvents : 'Занятий: ' + totalEvents) +
      ' · записей: ' + totalBookings +
      (totalSeats ? ' · свободно мест: ' + freeSeats + ' из ' + totalSeats : '');

    /* При активном фильтре пустые дни не показываем — иначе неделя листается впустую */
    var days = active ? shown.days.filter(function (d) { return d.events.length; }) : shown.days;
    var today = U.today();

    if (active && !days.length) {
      U.$('[data-days]', host).innerHTML =
        '<div class="card muted">На этой неделе нет занятий по выбранному фильтру. ' +
        'Листайте недели кнопками ◀ ▶ или сбросьте фильтр.</div>';
      return;
    }

    U.$('[data-days]', host).innerHTML = days.map(function (d) {
      var events = d.events;
      return '<div class="day' + (d.date === today ? ' today' : '') + (events.length ? '' : ' weekend-off') + '">' +
        '<div class="day-head"><span class="day-name">' + U.wdFull(d.weekday) + '</span>' +
        '<span class="muted">' + U.fmtDate(d.date) + '</span>' +
        (d.date === today ? '<span class="badge ok">сегодня</span>' : '') +
        '<div class="spacer"></div>' +
        '<button class="link no-print" data-act="addday" data-id="' + d.date + '">+ занятие</button></div>' +
        (events.length ? events.map(slotHtml).join('') : '<div class="empty-day">занятий нет</div>') +
        '</div>';
    }).join('');
  }

  /* ======================= Действия ======================= */

  function handle(act, id, btn) {
    if (act === 'more') {                       // раскрыть остальные действия (телефон)
      var slot = btn.closest('.slot');
      if (slot) slot.classList.toggle('show-more');
      return;
    }
    if (act === 'addday') return openEventForm(null, { date: id });
    if (act === 'edit') return openEventForm(id);
    if (act === 'move') return openMove(id);
    if (act === 'book') return openBooking(id);
    if (act === 'pick') return openPick(id);
    if (act === 'unpick') {
      return DB.events.resetComposite(id).then(reload)
        .catch(function (e) { UI.toast(e.message, true); });
    }
    if (act === 'cancel' || act === 'restore') {
      return DB.events.setStatus(id, act === 'cancel' ? 'cancelled' : 'planned').then(reload);
    }
    if (act === 'unbook') {
      return UI.confirm('Убрать запись клиента?', { danger: true, okText: 'Убрать' }).then(function (ok) {
        if (ok) return DB.bookings.remove(id).then(reload);
      });
    }
    if (act === 'del') {
      return UI.confirm('Удалить занятие из расписания?', { danger: true, okText: 'Удалить' })
        .then(function (ok) {
          if (!ok) return;
          return DB.events.remove(id).then(reload).catch(function (e) {
            return UI.confirm(e.message + '\n\nУдалить занятие вместе с записями?',
              { danger: true, okText: 'Удалить всё' }).then(function (force) {
                if (force) return DB.events.removeForce(id).then(reload);
              });
          });
        });
    }
  }

  function findItem(eventId) {
    for (var i = 0; i < week.days.length; i++) {
      var f = week.days[i].events.filter(function (it) { return it.ev.id === eventId; })[0];
      if (f) return f;
    }
    return null;
  }

  /* --- Занятие: создание и правка --- */

  function openEventForm(id, prefill) {
    var p = id ? DB.events.get(id) : Promise.resolve(null);
    return p.then(function (ev) {
      ev = ev || prefill || {};
      UI.modal({
        title: id ? 'Занятие' : 'Новое занятие',
        body:
          UI.field('Дата *', 'date', { value: ev.date, type: 'date' }) +
          '<div class="grid2">' +
          UI.field('Начало *', 'time_start', { value: ev.time_start, type: 'time' }) +
          UI.field('Окончание', 'time_end', { value: ev.time_end, type: 'time' }) +
          '</div>' +
          '<label class="field">Мастер-класс *<div data-ws></div></label>' +
          UI.field('Мест (если отличается от карточки МК)', 'seats_override', { value: ev.seats_override, type: 'number', min: 0 }) +
          UI.field('Примечание', 'note', { value: ev.note }),
        onMount: function (root, api) {
          var wsPicker = Picker.workshop(U.$('[data-ws]', root), { value: ev.workshop_id });
          api.collect = function () {
            var d = UI.readForm(root);
            d.id = id || null;
            d.workshop_id = wsPicker.value();
            d.composite_id = id ? ev.composite_id : null;
            d.template_slot_id = id ? ev.template_slot_id : null;
            d.status = ev.status || 'planned';
            return d;
          };
        },
        buttons: [
          { text: 'Отмена' },
          {
            text: 'Сохранить', cls: 'primary',
            act: function (api) {
              return DB.events.save(api.collect()).then(function (row) {
                if (row.date < state.monday || row.date > U.addDays(state.monday, 6)) {
                  state.monday = U.weekStart(row.date);
                }
                UI.toast('Занятие сохранено');
                return reload();
              });
            }
          }
        ]
      });
    });
  }

  /* --- Перенос --- */

  function openMove(id) {
    return DB.events.get(id).then(function (ev) {
      UI.modal({
        title: 'Перенести занятие',
        body:
          UI.field('Новая дата', 'date', { value: ev.date, type: 'date' }) +
          '<div class="grid2">' +
          UI.field('Начало', 'time_start', { value: ev.time_start, type: 'time' }) +
          UI.field('Окончание', 'time_end', { value: ev.time_end, type: 'time' }) +
          '</div>' +
          '<div class="small muted">Записи клиентов переносятся вместе с занятием.</div>',
        buttons: [
          { text: 'Отмена' },
          {
            text: 'Перенести', cls: 'primary',
            act: function (api, root) {
              var d = UI.readForm(root);
              if (!d.date || !d.time_start) throw new Error('Укажите дату и время начала');
              return DB.events.move(id, d.date, d.time_start, d.time_end).then(function () {
                if (d.date < state.monday || d.date > U.addDays(state.monday, 6)) {
                  state.monday = U.weekStart(d.date);
                  UI.toast('Занятие перенесено на ' + U.fmtDate(d.date));
                }
                return reload();
              });
            }
          }
        ]
      });
    });
  }

  /* --- Выбор конкретного МК вместо составного --- */

  function openPick(eventId) {
    var it = findItem(eventId);
    if (!it) return;
    var parts = it.parts;
    if (!parts.length) {
      return UI.toast('У составного МК пустой состав — заполните его в карточке МК', true);
    }
    UI.choose({
      title: 'Какой МК будет ' + U.fmtDate(it.ev.date) + ' в ' + it.ev.time_start + '?',
      body: '<div class="small muted">Выбранный МК встанет в расписание вместо составного «' +
        U.esc(it.workshop.name) + '», после этого можно записывать клиентов.</div>',
      options: parts.map(function (p) {
        return { value: p.id, text: p.name };
      })
    }).then(function (childId) {
      if (!childId) return;
      return DB.events.pickFromComposite(eventId, childId)
        .then(reload)
        .then(function () { return openBooking(eventId); })
        .catch(function (e) { UI.toast(e.message, true); });
    });
  }

  /* --- Запись клиента --- */

  function openBooking(eventId) {
    var it = findItem(eventId);
    if (!it) return;
    if (it.isComposite) return openPick(eventId);

    var freeText = it.capacity === null
      ? 'мест в карточке МК не задано'
      : 'свободно ' + it.free + ' из ' + it.capacity;

    UI.modal({
      title: 'Запись на МК',
      body:
        '<div class="card"><b>' + U.esc(it.workshop ? it.workshop.name : '') + '</b><br>' +
        '<span class="small muted">' + U.fmtLong(it.ev.date) + ', ' +
        U.esc(U.timeRange(it.ev.time_start, it.ev.time_end)) + ' · ' + freeText + '</span></div>' +
        '<label class="field">Клиент *<div data-cl></div></label>' +
        UI.field('Количество мест', 'seats', { value: 1, type: 'number', min: 1 }) +
        UI.textarea('Дополнительная информация по записи', 'info', ''),
      onMount: function (root, api) {
        var clPicker = Picker.client(U.$('[data-cl]', root), {});
        api.collect = function () {
          var d = UI.readForm(root);
          d.event_id = eventId;
          d.client_id = clPicker.value();
          return d;
        };
      },
      buttons: [
        { text: 'Отмена' },
        {
          text: 'Записать', cls: 'primary',
          act: function (api) {
            return DB.bookings.add(api.collect()).then(function () {
              UI.toast('Клиент записан');
              return reload();
            });
          }
        }
      ]
    });
  }

  /* --- Заполнение недели по шаблону --- */

  function fillWeek() {
    return DB.planWeekFill(state.monday).then(function (plan) {
      if (!plan.hasTemplate) {
        return UI.toast('Шаблон недели пуст — заполните его на вкладке «Шаблон недели»', true);
      }
      if (!plan.toCreate.length) {
        return UI.toast('Неделя уже соответствует шаблону — добавлять нечего');
      }
      if (!plan.busyDates.length) {
        return DB.fillWeek(state.monday, 'add').then(function (res) {
          UI.toast('Добавлено занятий: ' + res.created);
          return reload();
        });
      }

      /* Есть дни, где уже что-то введено — спрашиваем, как поступить */
      var addCount = plan.toCreate.length, skipCount = plan.toCreateFree.length;
      var body =
        '<div>В этой неделе уже есть занятия:</div>' +
        '<ul class="parts">' + plan.busyDates.map(function (b) {
          return '<li>' + U.wdShort(U.weekday(b.date)) + ' ' + U.fmtDate(b.date) + ' — ' +
            b.events + ' ' + U.plural(b.events, 'занятие', 'занятия', 'занятий') +
            (b.bookings ? ', записей клиентов: ' + b.bookings : '') + '</li>';
        }).join('') + '</ul>' +
        '<div class="small muted">Существующие занятия и записи не удаляются ни при одном варианте.</div>' +
        '<div style="margin-top:6px">Дополнить: будет добавлено <b>' + addCount + '</b> ' +
        U.plural(addCount, 'занятие', 'занятия', 'занятий') + ' (только недостающие по шаблону).<br>' +
        'Пропустить занятые дни: будет добавлено <b>' + skipCount + '</b> ' +
        U.plural(skipCount, 'занятие', 'занятия', 'занятий') + '.</div>';

      return UI.choose({
        title: 'Заполнение недели по шаблону',
        body: body,
        options: [
          { value: 'add', text: 'Дополнить', cls: 'primary' },
          { value: 'skip', text: 'Пропустить занятые дни' }
        ]
      }).then(function (mode) {
        if (!mode) return;
        return DB.fillWeek(state.monday, mode).then(function (res) {
          UI.toast('Добавлено занятий: ' + res.created);
          return reload();
        });
      });
    });
  }

  function clearWeek() {
    return UI.confirm('Удалить занятия этой недели?\nЗанятия с записями клиентов будут сохранены.' +
      (filterActive() ? '\n\nВнимание: фильтр на очистку не влияет — удалятся занятия всей недели, ' +
        'а не только показанные.' : ''),
      { danger: true, okText: 'Очистить' }).then(function (ok) {
        if (!ok) return;
        return DB.clearWeek(state.monday, false).then(function (res) {
          UI.toast('Удалено: ' + res.removed + (res.kept ? ', оставлено с записями: ' + res.kept : ''));
          return reload();
        });
      });
  }

  return {
    render: render,
    reload: reload,
    state: state,
    resetFilter: resetFilter,
    getWeek: function () { return filteredWeek(); },   // то же, что на экране и в выгрузках
    getFullWeek: function () { return week; }
  };
})();
