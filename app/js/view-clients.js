/*
 * Экран «Клиенты» + карточка клиента.
 *
 * Кроме списка здесь собирается отбор для обзвона и рассылки: по МК
 * (множественный выбор — учитываются и записи в расписании, и заявки
 * из планирования), по давности последней записи и поиском по ФИО/телефону.
 * Отобранных можно ещё и вручную отметить галочками — и выгрузить списком.
 */
var ClientsView = (function () {

  var host = null;
  var data = null;            // { rows: [...] } — клиенты с их записями и заявками
  var wsFilter = null;
  var selected = {};          // id клиента -> true, отмеченные галочками

  var state = {
    q: '', workshop_ids: [], age: '', group: 'list'
  };

  /*
   * Давность последней записи. Считается по самой поздней дате из занятий,
   * на которые клиент записан, и дат его заявок — то есть «когда он last раз
   * к нам собирался», а не когда завели карточку.
   */
  var AGE = {
    '': { title: 'за всё время', test: function () { return true; } },
    '30': { title: 'за 30 дней', test: function (n) { return n !== null && n <= 30; } },
    '90': { title: 'за 3 месяца', test: function (n) { return n !== null && n <= 90; } },
    '365': { title: 'за год', test: function (n) { return n !== null && n <= 365; } },
    'old': { title: 'давно: больше года назад', test: function (n) { return n !== null && n > 365; } },
    'never': { title: 'без записей и заявок', test: function (n) { return n === null; } }
  };

  /* ======================= Данные ======================= */

  function load() {
    return Promise.all([
      DB.clients.all(),
      Store.get().list('bookings', {}),
      Store.get().list('events', {}),
      DB.workshops.all({ withArchived: true }),
      Store.get().list('requests', {})
    ]).then(function (r) {
      var evById = {}, wsById = {};
      r[2].forEach(function (e) { evById[e.id] = e; });
      r[3].forEach(function (w) { wsById[w.id] = w; });

      var byClient = {};
      function slot(id) {
        return byClient[id] || (byClient[id] = { bookings: [], requests: [] });
      }
      r[1].forEach(function (b) {
        var ev = evById[b.event_id];
        if (!ev) return;
        slot(b.client_id).bookings.push({
          date: ev.date, time: ev.time_start, seats: b.seats || 1,
          workshop_id: ev.workshop_id,
          name: wsById[ev.workshop_id] ? wsById[ev.workshop_id].name : '?',
          cancelled: ev.status === 'cancelled'
        });
      });
      r[4].forEach(function (q) {
        slot(q.client_id).requests.push({
          workshop_id: q.workshop_id,
          name: wsById[q.workshop_id] ? wsById[q.workshop_id].name : '?',
          seats: q.seats || 1, urgent: !!q.urgent, status: q.status,
          date: U.dayOf(q.created_at), info: q.info || ''
        });
      });

      data = {
        rows: r[0].map(function (c) {
          var s = byClient[c.id] || { bookings: [], requests: [] };
          s.bookings.sort(U.sortBy('date'));
          var open = s.requests.filter(function (q) { return q.status === 'open'; });

          /* МК клиента: и там, где он записан, и там, где ждёт очереди */
          var wsIds = {};
          s.bookings.forEach(function (b) { wsIds[b.workshop_id] = true; });
          open.forEach(function (q) { wsIds[q.workshop_id] = true; });

          /* последняя активность: самое позднее из дат занятий и дат заявок */
          var dates = s.bookings.map(function (b) { return b.date; })
            .concat(open.map(function (q) { return q.date; }))
            .filter(Boolean).sort();
          var last = dates.length ? dates[dates.length - 1] : '';

          return {
            client: c,
            bookings: s.bookings,
            requests: open,
            workshop_ids: Object.keys(wsIds),
            last: last,
            days: last ? U.daysSince(last) : null,
            urgent: open.some(function (q) { return q.urgent; })
          };
        }),
        workshops: r[3]
      };
    });
  }

  /* ======================= Отбор ======================= */

  function filterActive() {
    return !!(state.q || state.workshop_ids.length || state.age);
  }

  function matches(row) {
    var c = row.client;
    if (state.q) {
      var pn = U.normPhone(state.q);
      var byPhone = pn && U.normPhone(c.phone).indexOf(pn) !== -1;
      if (!byPhone) {
        var hay = U.normKey([c.fio, c.phone, c.email, c.info].join(' '));
        if (hay.indexOf(U.normKey(state.q)) === -1) return false;
      }
    }
    if (state.workshop_ids.length) {
      var hit = state.workshop_ids.some(function (id) {
        return row.workshop_ids.indexOf(id) !== -1;
      });
      if (!hit) return false;
    }
    if (state.age && !AGE[state.age].test(row.days)) return false;
    return true;
  }

  function shown() {
    return data ? data.rows.filter(matches) : [];
  }

  /* Отмеченные галочками среди показанных; если не отмечено ничего — все показанные */
  function picked() {
    var list = shown();
    var marked = list.filter(function (r) { return selected[r.client.id]; });
    return marked.length ? marked : list;
  }

  /* ======================= Отрисовка ======================= */

  function render(h) {
    host = h;
    host.innerHTML =
      '<div class="row"><h1>Клиенты</h1><div class="spacer"></div>' +
      '<button data-call>Список на обзвон и рассылку</button>' +
      '<button class="primary" data-add>Добавить клиента</button></div>' +

      '<div class="filter-bar">' +
      '<input type="search" data-q placeholder="Поиск: ФИО, телефон, e-mail" style="flex:1 1 240px;max-width:300px">' +
      '<div class="filter-field" data-f-ws></div>' +
      '<label class="row small">записи <select data-f-age>' +
      Object.keys(AGE).map(function (k) {
        return '<option value="' + k + '">' + AGE[k].title + '</option>';
      }).join('') + '</select></label>' +
      '<label class="row small">вид <select data-f-group>' +
      '<option value="list">списком</option>' +
      '<option value="ws">по мастер-классам</option>' +
      '</select></label>' +
      '<button data-f-reset hidden>Сбросить отбор</button>' +
      '</div>' +

      '<div class="row small" style="margin-bottom:6px">' +
      '<button data-sel-all>Отметить показанных</button>' +
      '<button data-sel-none>Снять отметки</button>' +
      '<span class="muted" data-sel-info></span>' +
      '</div>' +
      '<div data-summary class="small muted" style="margin-bottom:8px"></div>' +
      '<div data-body></div>';

    var body = U.$('[data-body]', host);

    /* отбор сохраняется при уходе на другую вкладку — возвращаем его в поля */
    U.$('[data-q]', host).value = state.q;
    U.$('[data-f-age]', host).value = state.age;
    U.$('[data-f-group]', host).value = state.group;

    U.$('[data-q]', host).addEventListener('input', function (e) {
      state.q = e.target.value;
      draw();
    });
    U.$('[data-f-age]', host).addEventListener('change', function (e) {
      state.age = e.target.value;
      draw();
    });
    U.$('[data-f-group]', host).addEventListener('change', function (e) {
      state.group = e.target.value;
      draw();
    });
    U.$('[data-f-reset]', host).addEventListener('click', function () {
      state.q = ''; state.workshop_ids = []; state.age = '';
      U.$('[data-q]', host).value = '';
      U.$('[data-f-age]', host).value = '';
      if (wsFilter) wsFilter.set([]);
      draw();
    });

    wsFilter = Picker.workshop(U.$('[data-f-ws]', host), {
      noCreate: true, withArchived: true, multiple: true, value: state.workshop_ids,
      placeholder: 'все МК — записи и заявки',
      morePlaceholder: 'добавить ещё МК...',
      onChange: function (ids) { state.workshop_ids = ids; draw(); }
    });

    U.$('[data-sel-all]', host).addEventListener('click', function () {
      shown().forEach(function (r) { selected[r.client.id] = true; });
      draw();
    });
    U.$('[data-sel-none]', host).addEventListener('click', function () {
      selected = {};
      draw();
    });
    U.$('[data-call]', host).addEventListener('click', openCallList);

    U.$('[data-add]', host).addEventListener('click', function () {
      openForm(null).then(function (r) { if (r) reload(); });
    });
    U.on(body, 'click', '[data-edit]', function (e, btn) {
      openForm(btn.closest('[data-id]').getAttribute('data-id'))
        .then(function (r) { if (r) reload(); });
    });
    U.on(body, 'click', '[data-del]', function (e, btn) {
      var id = btn.closest('[data-id]').getAttribute('data-id');
      UI.confirm('Удалить клиента?', { danger: true, okText: 'Удалить' }).then(function (ok) {
        if (!ok) return;
        DB.clients.remove(id).then(reload).catch(function (err) { UI.toast(err.message, true); });
      });
    });
    U.on(body, 'change', 'input[data-pick]', function (e, box) {
      var id = box.closest('[data-id]').getAttribute('data-id');
      if (box.checked) selected[id] = true; else delete selected[id];
      drawCounters();
    });

    return reload();
  }

  function reload() {
    return load().then(draw);
  }

  function rowHtml(row, wsId) {
    var c = row.client;
    var bs = row.bookings;
    /* в разрезе одного МК показываем только то, что к нему относится */
    if (wsId) {
      bs = bs.filter(function (b) { return b.workshop_id === wsId; });
    }
    var booked = bs.map(function (b) {
      return U.esc(U.fmtDate(b.date) + ' ' + b.time + ' — ' + b.name +
        (b.seats > 1 ? ' (' + b.seats + ' мест)' : '')) +
        (b.cancelled ? ' <span class="muted">отменено</span>' : '');
    }).join('<br>');

    var reqs = row.requests.filter(function (q) { return !wsId || q.workshop_id === wsId; });
    var reqHtml = reqs.map(function (q) {
      return U.esc(q.name) + (q.seats > 1 ? ' (' + q.seats + ')' : '') +
        (q.urgent ? ' <span class="badge full">срочно</span>' : '');
    }).join('<br>');

    return '<tr data-id="' + c.id + '"' + (row.urgent ? ' class="cl-urgent"' : '') + '>' +
      '<td class="cl-pick"><input type="checkbox" data-pick' +
      (selected[c.id] ? ' checked' : '') + ' title="Отметить для списка"></td>' +
      '<td><b>' + U.esc(c.title || c.fio) + '</b>' +
      (c.info ? '<div class="small muted">' + U.esc(c.info) + '</div>' : '') + '</td>' +
      '<td class="small"' + (c.email ? ' data-l="E-mail"' : '') + '>' + U.esc(c.email) + '</td>' +
      '<td class="small" data-l="Записи">' +
      (booked || '<span class="muted dash">—</span>') + '</td>' +
      '<td class="small" data-l="Заявки">' +
      (reqHtml || '<span class="muted dash">—</span>') + '</td>' +
      '<td class="small" data-l="Последняя">' +
      (row.last ? U.esc(U.fmtDate(row.last)) + '<div class="muted">' + U.esc(U.agoText(row.last)) + '</div>'
        : '<span class="muted dash">—</span>') + '</td>' +
      '<td><button data-edit>Изменить</button> <button class="danger" data-del>Удалить</button></td></tr>';
  }

  function tableHtml(rows, wsId) {
    return '<div class="table-wrap"><table class="cards-on-phone"><thead><tr>' +
      '<th class="cl-pick"></th>' +
      '<th>Наименование (ФИО + телефон)</th><th>E-mail</th><th>Записи</th>' +
      '<th>Заявки</th><th>Последняя</th><th style="width:150px"></th>' +
      '</tr></thead><tbody>' +
      (rows.length ? rows.map(function (r) { return rowHtml(r, wsId); }).join('')
        : '<tr><td colspan="7" class="muted">Список пуст</td></tr>') +
      '</tbody></table></div>';
  }

  function drawCounters() {
    var list = shown();
    var marked = list.filter(function (r) { return selected[r.client.id]; }).length;
    U.$('[data-sel-info]', host).textContent = marked
      ? 'отмечено: ' + marked + ' из ' + list.length
      : 'ничего не отмечено — в список пойдут все показанные (' + list.length + ')';
  }

  function draw() {
    var list = shown(), active = filterActive();
    U.$('[data-f-reset]', host).hidden = !active;

    var withBookings = list.filter(function (r) { return r.bookings.length; }).length;
    var withRequests = list.filter(function (r) { return r.requests.length; }).length;
    U.$('[data-summary]', host).textContent =
      (active ? 'Показано клиентов: ' + list.length + ' из ' + (data ? data.rows.length : 0)
        : 'Клиентов: ' + list.length) +
      ' · с записями: ' + withBookings + ' · с заявками: ' + withRequests;

    var body = U.$('[data-body]', host);

    if (state.group !== 'ws') {
      body.innerHTML = tableHtml(list);
      drawCounters();
      return;
    }

    /* Группировка по МК: клиент попадает в каждую группу, где у него запись или заявка */
    var byWs = {}, noWs = [];
    list.forEach(function (r) {
      if (!r.workshop_ids.length) return noWs.push(r);
      r.workshop_ids.forEach(function (id) {
        if (state.workshop_ids.length && state.workshop_ids.indexOf(id) === -1) return;
        (byWs[id] = byWs[id] || []).push(r);
      });
    });

    var wsById = {};
    (data ? data.workshops : []).forEach(function (w) { wsById[w.id] = w; });

    var groups = Object.keys(byWs).map(function (id) {
      return { id: id, name: wsById[id] ? wsById[id].name : '— МК удалён —', rows: byWs[id] };
    }).sort(function (a, b) {
      if (b.rows.length !== a.rows.length) return b.rows.length - a.rows.length;
      return a.name.localeCompare(b.name, 'ru');
    });

    if (!groups.length && !noWs.length) {
      body.innerHTML = '<div class="card muted">По этому отбору клиентов нет.</div>';
      drawCounters();
      return;
    }

    body.innerHTML = groups.map(function (g) {
      return '<div class="card cl-group" style="margin-bottom:10px">' +
        '<div class="plan-head"><span class="plan-name">' + U.esc(g.name) + '</span>' +
        '<div class="spacer"></div>' +
        '<span class="small muted">клиентов ' + g.rows.length + '</span>' +
        '<button data-act-ws="' + U.esc(g.id) + '">Список на обзвон</button>' +
        '</div>' + tableHtml(g.rows, g.id) + '</div>';
    }).join('') +
      (noWs.length
        ? '<div class="card cl-group"><div class="plan-head">' +
          '<span class="plan-name">Без записей и заявок</span><div class="spacer"></div>' +
          '<span class="small muted">клиентов ' + noWs.length + '</span></div>' +
          tableHtml(noWs) + '</div>'
        : '');

    U.$$('[data-act-ws]', body).forEach(function (btn) {
      btn.addEventListener('click', function () {
        openCallList(btn.getAttribute('data-act-ws'));
      });
    });

    drawCounters();
  }

  /* ======================= Список на обзвон и рассылку ======================= */

  function openCallList(wsId) {
    var list = picked();
    if (typeof wsId === 'string' && wsId) {
      list = list.filter(function (r) { return r.workshop_ids.indexOf(wsId) !== -1; });
    }
    if (!list.length) return UI.toast('По текущему отбору клиентов нет', true);

    var wsById = {};
    (data ? data.workshops : []).forEach(function (w) { wsById[w.id] = w; });

    /* какие МК показывать в строке: выбранные фильтром, иначе все МК клиента */
    var limit = wsId ? [wsId] : state.workshop_ids;

    var rows = list.map(function (r) {
      var ids = limit.length
        ? r.workshop_ids.filter(function (id) { return limit.indexOf(id) !== -1; })
        : r.workshop_ids;
      var seats = r.requests
        .filter(function (q) { return !limit.length || limit.indexOf(q.workshop_id) !== -1; })
        .reduce(function (n, q) { return n + q.seats; }, 0);
      var notes = r.requests
        .filter(function (q) { return !limit.length || limit.indexOf(q.workshop_id) !== -1; })
        .map(function (q) { return q.info; }).filter(Boolean);

      return {
        fio: r.client.title || r.client.fio,
        phone: r.client.phone || '',
        email: r.client.email || '',
        workshop: ids.map(function (id) { return wsById[id] ? wsById[id].name : '?'; }).join(', '),
        seats: seats || '',
        info: notes.concat(r.client.info ? [r.client.info] : []).join(' · '),
        created: r.last ? U.fmtDate(r.last) : '',
        called: '',
        note: '',
        urgent: r.urgent
      };
    });

    var subtitle = wsId
      ? (wsById[wsId] ? wsById[wsId].name : 'МК')
      : (state.workshop_ids.length === 1 && wsById[state.workshop_ids[0]]
        ? wsById[state.workshop_ids[0]].name
        : 'Клиенты');

    CallList.open({
      title: 'Список на обзвон и рассылку',
      subtitle: subtitle,
      rows: rows,
      titles: { created: 'Последняя запись', info: 'Примечания' },
      hint: 'Отобрано на экране «Клиенты»' +
        (state.age ? ', записи ' + AGE[state.age].title : '') + '.'
    });
  }

  /* ======================= Карточка клиента ======================= */

  /* Возвращает Promise<{id,label,sub,row}|null> */
  function openForm(id, prefill) {
    return DB.clients.get(id).then(function (c) {
      c = c || prefill || {};
      return new Promise(function (resolve) {
        var saved = null;
        UI.modal({
          title: id ? 'Клиент' : 'Новый клиент',
          body:
            '<div class="small muted">Наименование клиента собирается автоматически: ФИО + телефон. ' +
            'По нему идёт контроль дублей.</div>' +
            UI.field('ФИО *', 'fio', { value: c.fio }) +
            '<div class="grid2">' +
            UI.field('Телефон', 'phone', { value: c.phone, placeholder: '+7 ...' }) +
            UI.field('E-mail', 'email', { value: c.email, type: 'email' }) +
            '</div>' +
            UI.textarea('Дополнительная информация', 'info', c.info) +
            '<div class="small muted">Наименование: <b data-title>' + U.esc(c.title || '') + '</b></div>',
          onMount: function (root) {
            function sync() {
              var d = UI.readForm(root);
              U.$('[data-title]', root).textContent = DB.clients.title(d.fio, d.phone);
            }
            root.querySelector('[name=fio]').addEventListener('input', sync);
            root.querySelector('[name=phone]').addEventListener('input', sync);
            sync();
          },
          buttons: [
            { text: 'Отмена' },
            {
              text: 'Сохранить', cls: 'primary',
              act: function (api, root) {
                var data = UI.readForm(root);
                data.id = id || null;
                return DB.clients.save(data).then(function (row) {
                  saved = { id: row.id, label: row.title, row: row };
                  UI.toast('Клиент сохранён');
                });
              }
            }
          ],
          onClose: function () { resolve(saved); }
        });
      });
    });
  }

  return {
    render: render, openForm: openForm, state: state,
    shown: shown, picked: picked, openCallList: openCallList
  };
})();
