/*
 * Экран «Планирование МК».
 *
 * Сюда попадают заявки клиентов: человек хочет на мастер-класс, но даты ещё нет —
 * либо он сам её не знает, либо МК не стоит в расписании. Заявки сгруппированы
 * по МК, чтобы сразу было видно, где группа уже набирается.
 *
 * Дальше по заявке звонят (список на обзвон печатается или выгружается в CSV/XLS)
 * и либо записывают клиента на конкретную дату — тогда заявка уходит в расписание,
 * либо помечают её срочной для повторного обзвона.
 */
var PlanningView = (function () {

  var state = {
    filter: { workshop_ids: [], urgent: false, q: '', age: '' }
  };
  var host = null;
  var board = null;             // результат DB.planningBoard()
  var wsFilter = null;

  /* ======================= Отбор ======================= */

  var AGE = {
    '': { title: 'любой давности', test: function () { return true; } },
    '7': { title: 'старше недели', test: function (n) { return n !== null && n >= 7; } },
    '30': { title: 'старше месяца', test: function (n) { return n !== null && n >= 30; } },
    '90': { title: 'старше трёх месяцев', test: function (n) { return n !== null && n >= 90; } }
  };

  function filterActive() {
    var f = state.filter;
    return !!(f.workshop_ids.length || f.urgent || f.q || f.age);
  }

  function matches(g, item) {
    var f = state.filter;
    if (f.workshop_ids.length && f.workshop_ids.indexOf(g.workshop_id) === -1) return false;
    if (f.urgent && !item.req.urgent) return false;
    if (f.age && !AGE[f.age].test(U.daysSince(item.req.created_at))) return false;
    if (f.q) {
      var c = item.client || {};
      var hay = U.normKey([c.fio, c.phone, c.email, c.info, item.req.info].join(' '));
      var pn = U.normPhone(f.q);
      var byPhone = pn && U.normPhone(c.phone).indexOf(pn) !== -1;
      if (!byPhone && hay.indexOf(U.normKey(f.q)) === -1) return false;
    }
    return true;
  }

  /* Доска с учётом отбора: группы без подходящих заявок не показываем */
  function shownBoard() {
    if (!board) return { groups: [], total: 0, urgent: 0 };
    var groups = board.groups.map(function (g) {
      var items = g.items.filter(function (it) { return matches(g, it); });
      return Object.assign({}, g, {
        items: items,
        seats: items.reduce(function (n, it) { return n + (it.req.seats || 1); }, 0),
        urgent: items.filter(function (it) { return it.req.urgent; }).length
      });
    }).filter(function (g) { return g.items.length; });

    return {
      groups: groups,
      total: groups.reduce(function (n, g) { return n + g.items.length; }, 0),
      urgent: groups.reduce(function (n, g) { return n + g.urgent; }, 0)
    };
  }

  function resetFilter() {
    state.filter = { workshop_ids: [], urgent: false, q: '', age: '' };
    if (wsFilter) wsFilter.set([]);
    U.$('[data-f-urgent]', host).checked = false;
    U.$('[data-f-q]', host).value = '';
    U.$('[data-f-age]', host).value = '';
    draw();
  }

  /* ======================= Отрисовка ======================= */

  function render(h) {
    host = h;
    host.innerHTML =
      '<div class="row"><h1>Планирование МК</h1>' +
      '<div class="spacer"></div>' +
      '<button data-call>Список на обзвон</button>' +
      '<button class="primary" data-add>+ Заявка</button></div>' +
      '<div class="small muted" style="margin-bottom:10px">' +
      'Заявки клиентов, которым дата ещё не назначена. Заявки сгруппированы по МК: ' +
      'видно, где группа уже набралась и пора ставить дату.</div>' +

      '<div class="filter-bar no-print">' +
      '<span class="small muted filter-label">Отбор:</span>' +
      '<div class="filter-field" data-f-ws></div>' +
      '<input type="search" data-f-q placeholder="клиент: ФИО или телефон" style="flex:1 1 200px;max-width:260px">' +
      '<label class="row small">заявки <select data-f-age>' +
      Object.keys(AGE).map(function (k) {
        return '<option value="' + k + '">' + AGE[k].title + '</option>';
      }).join('') +
      '</select></label>' +
      '<label class="row small"><input type="checkbox" data-f-urgent> только срочные</label>' +
      '<button data-f-reset hidden>Сбросить отбор</button>' +
      '</div>' +

      '<div data-summary class="small muted" style="margin-bottom:8px"></div>' +
      '<div class="stack" data-groups></div>';

    /* отбор сохраняется при уходе на другую вкладку — возвращаем его в поля */
    U.$('[data-f-q]', host).value = state.filter.q;
    U.$('[data-f-age]', host).value = state.filter.age;
    U.$('[data-f-urgent]', host).checked = !!state.filter.urgent;

    U.$('[data-add]', host).addEventListener('click', function () {
      openForm(null).then(function (ok) { if (ok) reload(); });
    });
    U.$('[data-call]', host).addEventListener('click', function () { callAll(); });

    wsFilter = Picker.workshop(U.$('[data-f-ws]', host), {
      noCreate: true, withArchived: true, multiple: true, value: state.filter.workshop_ids,
      placeholder: 'все МК — начните вводить название',
      morePlaceholder: 'добавить ещё МК...',
      onChange: function (ids) { state.filter.workshop_ids = ids; draw(); }
    });
    U.$('[data-f-q]', host).addEventListener('input', function (e) {
      state.filter.q = e.target.value;
      draw();
    });
    U.$('[data-f-age]', host).addEventListener('change', function (e) {
      state.filter.age = e.target.value;
      draw();
    });
    U.$('[data-f-urgent]', host).addEventListener('change', function (e) {
      state.filter.urgent = e.target.checked;
      draw();
    });
    U.$('[data-f-reset]', host).addEventListener('click', resetFilter);

    var groups = U.$('[data-groups]', host);
    U.on(groups, 'click', 'button[data-act]', function (e, btn) {
      handle(btn.getAttribute('data-act'), btn.getAttribute('data-id'));
    });

    return reload();
  }

  function reload() {
    return DB.planningBoard().then(function (b) {
      board = b;
      draw();
    });
  }

  function groupBadge(g) {
    if (g.capacity === null) {
      return '<span class="badge">мест в карточке МК не задано</span>';
    }
    if (g.ready) {
      return '<span class="badge ok">группа набрана: ' + g.seats + ' из ' + g.capacity + '</span>';
    }
    return '<span class="badge warn">нужно ещё ' + g.need + ' ' +
      U.plural(g.need, 'человек', 'человека', 'человек') + ' из ' + g.capacity + '</span>';
  }

  function itemHtml(it) {
    var req = it.req, c = it.client;
    var sub = [];
    if (req.info) sub.push(U.esc(req.info));
    sub.push('заявка ' + U.agoText(req.created_at));
    if (req.called_at) {
      sub.push('звонили ' + U.fmtDate(req.called_at) + (req.call_note ? ': ' + U.esc(req.call_note) : ''));
    }

    return '<div class="plan-row' + (req.urgent ? ' urgent' : '') + '" data-req="' + req.id + '">' +
      '<div class="plan-main">' +
      '<div class="plan-cl">' + U.esc(c ? (c.title || c.fio) : '— клиент удалён —') +
      (req.urgent ? ' <span class="badge full">срочно</span>' : '') + '</div>' +
      '<div class="small muted">' + sub.join(' · ') + '</div>' +
      '</div>' +
      '<div class="plan-seats small">' + (req.seats || 1) + ' ' +
      U.plural(req.seats || 1, 'место', 'места', 'мест') + '</div>' +
      '<div class="plan-actions">' +
      '<button class="primary" data-act="book" data-id="' + req.id + '">Записать</button>' +
      (req.urgent
        ? '<button data-act="calm" data-id="' + req.id + '" title="Снять отметку «срочно»">Не срочно</button>'
        : '<button data-act="retry" data-id="' + req.id + '" title="Не дозвонились или клиент не определился">Не записали</button>') +
      '<button data-act="edit" data-id="' + req.id + '">Изменить</button>' +
      '<button class="danger" data-act="del" data-id="' + req.id + '" title="Удалить заявку">✕</button>' +
      '</div></div>';
  }

  function draw() {
    var shown = shownBoard(), active = filterActive();
    U.$('[data-f-reset]', host).hidden = !active;

    U.$('[data-summary]', host).textContent = board
      ? (active
        ? 'Показано заявок: ' + shown.total + ' из ' + board.total
        : 'Заявок: ' + board.total) +
        ' · МК: ' + shown.groups.length +
        ' · срочных: ' + shown.urgent
      : '';

    var box = U.$('[data-groups]', host);
    if (!shown.groups.length) {
      box.innerHTML = '<div class="card muted">' +
        (board && board.total
          ? 'По этому отбору заявок нет. Измените отбор или сбросьте его.'
          : 'Заявок пока нет. Кнопка «+ Заявка» — записать клиента, который хочет на МК, ' +
            'но дату ещё не выбрал.') + '</div>';
      return;
    }

    box.innerHTML = shown.groups.map(function (g) {
      var name = g.workshop ? g.workshop.name : '— МК удалён —';
      return '<div class="card plan-group' + (g.ready ? ' ready' : '') + '">' +
        '<div class="plan-head">' +
        '<span class="plan-name">' + U.esc(name) + '</span> ' + groupBadge(g) +
        (g.urgent ? ' <span class="badge full">срочных: ' + g.urgent + '</span>' : '') +
        '<div class="spacer"></div>' +
        '<span class="small muted">заявок ' + g.items.length + ' · мест ' + g.seats + '</span>' +
        '<button data-act="call" data-id="' + g.workshop_id + '">Список на обзвон</button>' +
        '</div>' +
        g.items.map(itemHtml).join('') +
        '</div>';
    }).join('');
  }

  /* ======================= Действия ======================= */

  function handle(act, id) {
    if (act === 'call') return callGroup(id);
    if (act === 'book') return openBook(id);
    if (act === 'edit') return openForm(id).then(function (ok) { if (ok) reload(); });
    if (act === 'calm') return DB.requests.clearUrgent(id).then(reload);
    if (act === 'retry') return openRetry(id);
    if (act === 'del') {
      return UI.confirm('Удалить заявку из планирования?', { danger: true, okText: 'Удалить' })
        .then(function (ok) { if (ok) return DB.requests.remove(id).then(reload); });
    }
  }

  function findItem(reqId) {
    if (!board) return null;
    for (var i = 0; i < board.groups.length; i++) {
      var g = board.groups[i];
      var f = g.items.filter(function (it) { return it.req.id === reqId; })[0];
      if (f) return { group: g, item: f };
    }
    return null;
  }

  /* --- Заявка: создание и правка --- */

  function openForm(id, prefill) {
    var p = id ? DB.requests.get(id) : Promise.resolve(null);
    return p.then(function (req) {
      req = req || prefill || {};
      return new Promise(function (resolve) {
        var saved = false;
        UI.modal({
          title: id ? 'Заявка' : 'Новая заявка',
          body:
            '<div class="small muted">Заявка — это клиент, который хочет на МК, ' +
            'но дата ещё не назначена. Дату поставите после обзвона.</div>' +
            '<label class="field">Клиент *<div data-cl></div></label>' +
            '<label class="field">Мастер-класс *<div data-ws></div></label>' +
            '<div class="grid2">' +
            UI.field('Количество мест', 'seats', { value: req.seats || 1, type: 'number', min: 1 }) +
            '<label class="check" style="align-self:end"><input type="checkbox" name="urgent"' +
            (req.urgent ? ' checked' : '') + '> срочная: обзвонить в первую очередь</label>' +
            '</div>' +
            UI.textarea('Пожелания клиента', 'info', req.info,
              'например: только по выходным, после 18:00, вдвоём с подругой'),
          onMount: function (root, api) {
            var clPicker = Picker.client(U.$('[data-cl]', root), { value: req.client_id });
            var wsPicker = Picker.workshop(U.$('[data-ws]', root), { value: req.workshop_id });
            api.collect = function () {
              var d = UI.readForm(root);
              d.id = id || null;
              d.client_id = clPicker.value();
              d.workshop_id = wsPicker.value();
              d.status = req.status || 'open';
              d.called_at = req.called_at || '';
              d.call_note = req.call_note || '';
              d.event_id = req.event_id || null;
              return d;
            };
          },
          buttons: [
            { text: 'Отмена' },
            {
              text: 'Сохранить', cls: 'primary',
              act: function (api) {
                return DB.requests.save(api.collect()).then(function () {
                  saved = true;
                  UI.toast('Заявка сохранена');
                });
              }
            }
          ],
          onClose: function () { resolve(saved); }
        });
      });
    });
  }

  /* --- Не дозвонились: заявка остаётся и помечается срочной --- */

  function openRetry(reqId) {
    var found = findItem(reqId);
    var req = found ? found.item.req : null;
    UI.modal({
      title: 'Записать не удалось',
      body:
        '<div class="small muted">Заявка останется в планировании и будет помечена ' +
        '<b>срочной</b> — такие стоят первыми в списке на обзвон.</div>' +
        UI.textarea('Что сказал клиент', 'note', req ? req.call_note : '',
          'например: перезвонить после 20-го, ждёт выходных'),
      buttons: [
        { text: 'Отмена' },
        {
          text: 'Отметить срочной', cls: 'primary',
          act: function (api, root) {
            return DB.requests.markRetry(reqId, UI.readForm(root).note).then(function () {
              UI.toast('Заявка помечена срочной');
              return reload();
            });
          }
        }
      ]
    });
  }

  /* --- Запись на конкретную дату --- */

  /* Ближайшая дата, когда этот МК стоит в шаблоне недели: подсказка для поля «дата» */
  function suggestSlot(workshopId) {
    return DB.template.all().then(function (slots) {
      var mine = slots.filter(function (sl) { return sl.workshop_id === workshopId; });
      if (!mine.length) return null;
      var today = U.today(), bestDate = null, best = null;
      mine.forEach(function (sl) {
        for (var i = 0; i < 14; i++) {
          var d = U.addDays(today, i);
          if (U.weekday(d) !== sl.weekday) continue;
          if (bestDate === null || d < bestDate ||
            (d === bestDate && U.timeToMin(sl.time_start) < U.timeToMin(best.time_start))) {
            bestDate = d; best = sl;
          }
          break;
        }
      });
      return best ? { date: bestDate, slot: best } : null;
    });
  }

  function openBook(reqId) {
    var found = findItem(reqId);
    if (!found) return;
    var req = found.item.req, client = found.item.client, ws = found.group.workshop;
    if (ws && ws.is_composite) {
      return UI.toast('«' + ws.name + '» — составной МК. Поставьте в расписание конкретный МК ' +
        'из его состава, а заявку переоформите на него.', true);
    }

    return suggestSlot(req.workshop_id).then(function (hint) {
      UI.modal({
        title: 'Записать на дату',
        body:
          '<div class="card"><b>' + U.esc(ws ? ws.name : '—') + '</b><br>' +
          '<span class="small muted">' + U.esc(client ? (client.title || client.fio) : '—') +
          ' · ' + (req.seats || 1) + ' ' + U.plural(req.seats || 1, 'место', 'места', 'мест') +
          (req.info ? ' · ' + U.esc(req.info) : '') + '</span></div>' +
          (hint
            ? '<div class="small muted">В шаблоне недели этот МК стоит ' +
              U.wdFull(hint.slot.weekday).toLowerCase() + ', ' +
              U.esc(U.timeRange(hint.slot.time_start, hint.slot.time_end)) +
              ' — ближайший такой день уже подставлен.</div>'
            : '<div class="small muted">В шаблоне недели этого МК нет — укажите дату и время вручную.</div>') +
          UI.field('Дата *', 'date', { value: hint ? hint.date : U.today(), type: 'date' }) +
          '<div class="grid2">' +
          UI.field('Начало *', 'time_start', { value: hint ? hint.slot.time_start : '', type: 'time' }) +
          UI.field('Окончание', 'time_end', { value: hint ? hint.slot.time_end : '', type: 'time' }) +
          '</div>' +
          '<div class="small muted">Если на это время занятия ещё нет, программа предложит его создать. ' +
          'Если время занято другим МК — покажет, чем именно, и предложит выход.</div>',
        buttons: [
          { text: 'Отмена' },
          {
            text: 'Записать', cls: 'primary',
            act: function (api, root) {
              var d = UI.readForm(root);
              if (!d.date) throw new Error('Укажите дату');
              if (!d.time_start) throw new Error('Укажите время начала');
              return place(req, ws, d).then(function (done) {
                return done ? undefined : false;    // не вышло — окно оставляем открытым
              });
            }
          }
        ]
      });
    });
  }

  /*
   * Разбор ситуации с датой и временем:
   *   занятие уже стоит       -> записываем;
   *   время свободно          -> предлагаем создать занятие;
   *   время занято другим МК  -> показываем чем, предлагаем подвинуть его или взять другое время.
   * Возвращает Promise<true>, если клиент записан.
   */
  function place(req, ws, d) {
    return DB.planSlot(req.workshop_id, d.date, d.time_start, d.time_end).then(function (res) {
      if (res.kind === 'exists') return finish(req, res.event.id, d);

      if (res.kind === 'create') {
        return UI.confirm(
          'На ' + U.fmtDate(d.date) + ' в ' + U.timeRange(d.time_start, d.time_end) +
          ' мастер-класс «' + (ws ? ws.name : '') + '» в расписании не стоит.\n\n' +
          'Создать занятие и записать клиента?',
          { title: 'Занятия ещё нет', okText: 'Создать и записать' }
        ).then(function (ok) {
          if (!ok) return false;
          return createEvent(req.workshop_id, d).then(function (ev) {
            return finish(req, ev.id, d);
          });
        });
      }

      /* время занято */
      return conflict(req, ws, d, res.others);
    });
  }

  function createEvent(workshopId, d) {
    return DB.events.save({
      date: d.date, time_start: d.time_start, time_end: d.time_end,
      workshop_id: workshopId, status: 'planned', note: 'создано из планирования МК'
    });
  }

  function conflict(req, ws, d, others) {
    var list = others.map(function (o) {
      return '<li><b>' + U.esc(o.name || o.ev.workshop_id) + '</b>, ' +
        U.esc(U.timeRange(o.ev.time_start, o.ev.time_end)) +
        (o.taken
          ? ' — записано ' + o.taken + ' ' + U.plural(o.taken, 'место', 'места', 'мест') +
            ', <b>переносить нельзя</b>'
          : ' — записей нет, можно перенести') + '</li>';
    }).join('');

    var movable = others.filter(function (o) { return o.movable; });
    var options = [];
    if (movable.length === 1 && others.length === 1) {
      options.push({ value: 'move', text: 'Перенести «' + (movable[0].name || 'занятие') + '»', cls: 'primary' });
    }
    options.push({ value: 'retime', text: 'Выбрать другое время' });

    return UI.choose({
      title: 'Это время уже занято',
      body: '<div>На ' + U.fmtDate(d.date) + ' в ' +
        U.esc(U.timeRange(d.time_start, d.time_end)) + ' уже стоит:</div>' +
        '<ul class="small">' + list + '</ul>' +
        (movable.length
          ? '<div class="small muted">Перенести можно только занятие без записей клиентов.</div>'
          : '<div class="small err">Перенести мешающее занятие нельзя: на него уже записаны клиенты. ' +
            'Выберите для «' + U.esc(ws ? ws.name : '') + '» другое время.</div>'),
      options: options
    }).then(function (choice) {
      if (choice !== 'move') return false;        // «другое время» — вернуться в форму
      return openMoveBlocking(movable[0], req, ws, d);
    });
  }

  /* Окно переноса мешающего занятия на другое время */
  function openMoveBlocking(other, req, ws, d) {
    return new Promise(function (resolve) {
      var done = false;
      UI.modal({
        title: 'Перенести «' + (other.name || 'занятие') + '»',
        body:
          '<div class="small muted">Занятие стоит ' + U.fmtDate(other.ev.date) + ', ' +
          U.esc(U.timeRange(other.ev.time_start, other.ev.time_end)) +
          ' и записей на нём нет, поэтому его можно подвинуть. ' +
          'На освободившееся время встанет «' + U.esc(ws ? ws.name : '') + '».</div>' +
          UI.field('Новая дата', 'date', { value: other.ev.date, type: 'date' }) +
          '<div class="grid2">' +
          UI.field('Начало', 'time_start', { value: other.ev.time_start, type: 'time' }) +
          UI.field('Окончание', 'time_end', { value: other.ev.time_end, type: 'time' }) +
          '</div>',
        buttons: [
          { text: 'Отмена' },
          {
            text: 'Перенести и записать', cls: 'primary',
            act: function (api, root) {
              var m = UI.readForm(root);
              if (!m.date || !m.time_start) throw new Error('Укажите новую дату и время');
              if (m.date === other.ev.date && m.time_start === other.ev.time_start) {
                throw new Error('Это то же самое время — выберите другое');
              }
              /* новое место тоже должно быть свободным, иначе просто переставим затор */
              return DB.planSlot(other.ev.workshop_id, m.date, m.time_start, m.time_end)
                .then(function (res) {
                  if (res.kind === 'conflict') {
                    throw new Error('На ' + U.fmtDate(m.date) + ' в ' +
                      U.timeRange(m.time_start, m.time_end) + ' тоже занято — выберите другое время');
                  }
                  return DB.moveBlocking(other.ev.id, m.date, m.time_start, m.time_end);
                })
                .then(function () { return createEvent(req.workshop_id, d); })
                .then(function (ev) { return finish(req, ev.id, d); })
                .then(function (ok) { done = ok; });
            }
          }
        ],
        onClose: function () { resolve(done); }
      });
    });
  }

  /* Запись клиента и закрытие заявки */
  function finish(req, eventId, d) {
    return DB.bookRequest(req.id, eventId).then(function () {
      /* расписание откроется сразу на нужной неделе */
      if (window.ScheduleView && ScheduleView.state) {
        ScheduleView.state.monday = U.weekStart(d.date);
      }
      UI.toast('Клиент записан на ' + U.fmtDate(d.date) + ', ' + U.timeRange(d.time_start, d.time_end) +
        ' — заявка ушла из планирования в расписание');
      return reload().then(function () { return true; });
    });
  }

  /* ======================= Списки на обзвон ======================= */

  function rowsOf(items, wsName) {
    return items.map(function (it) {
      var c = it.client || {};
      var created = U.dayOf(it.req.created_at);
      return {
        fio: c.title || c.fio || '— клиент удалён —',
        phone: c.phone || '',
        email: c.email || '',
        workshop: wsName,
        seats: it.req.seats || 1,
        info: it.req.info || '',
        created: created ? U.fmtDate(created) : '',
        called: it.req.called_at ? U.fmtDate(it.req.called_at) : '',
        note: it.req.call_note || '',
        urgent: !!it.req.urgent
      };
    });
  }

  function callGroup(workshopId) {
    var shown = shownBoard();
    var g = shown.groups.filter(function (x) { return x.workshop_id === workshopId; })[0];
    if (!g) return UI.toast('В этой группе нет заявок по текущему отбору', true);
    var name = g.workshop ? g.workshop.name : 'МК';
    CallList.open({
      title: 'Список на обзвон',
      subtitle: name,
      rows: rowsOf(g.items, name),
      hint: 'Заявки из планирования. Срочные стоят первыми.'
    });
  }

  function callAll() {
    var shown = shownBoard();
    if (!shown.groups.length) return UI.toast('По текущему отбору заявок нет', true);
    var rows = [];
    shown.groups.forEach(function (g) {
      rows = rows.concat(rowsOf(g.items, g.workshop ? g.workshop.name : 'МК'));
    });
    CallList.open({
      title: 'Список на обзвон',
      subtitle: shown.groups.length === 1
        ? (shown.groups[0].workshop ? shown.groups[0].workshop.name : 'МК')
        : 'Планирование МК',
      rows: rows,
      hint: filterActive() ? 'Отобрано фильтрами на экране планирования.' : 'Все заявки планирования.'
    });
  }

  return {
    render: render, reload: reload, openForm: openForm, state: state,
    shownBoard: shownBoard, rowsOf: rowsOf
  };
})();
