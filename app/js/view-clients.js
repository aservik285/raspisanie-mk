/* Экран «Клиенты» + карточка клиента. */
var ClientsView = (function () {

  function render(host) {
    host.innerHTML =
      '<div class="row"><h1>Клиенты</h1><div class="spacer"></div>' +
      '<button class="primary" data-add>Добавить клиента</button></div>' +
      '<div class="row" style="margin:8px 0"><input type="search" data-q placeholder="Поиск: ФИО, телефон, e-mail" style="min-width:300px"></div>' +
      '<div class="table-wrap"><table class="cards-on-phone"><thead><tr>' +
      '<th>Наименование (ФИО + телефон)</th><th>E-mail</th><th>Записи</th><th>Доп. информация</th><th style="width:150px"></th>' +
      '</tr></thead><tbody data-rows></tbody></table></div>';

    var tbody = U.$('[data-rows]', host);
    var q = U.$('[data-q]', host);

    function load() {
      return Promise.all([
        DB.clients.all(),
        Store.get().list('bookings', {}),
        Store.get().list('events', {}),
        DB.workshops.all({ withArchived: true })
      ]).then(function (r) {
        var evById = {}, wsById = {}, byClient = {};
        r[2].forEach(function (e) { evById[e.id] = e; });
        r[3].forEach(function (w) { wsById[w.id] = w; });
        r[1].forEach(function (b) { (byClient[b.client_id] = byClient[b.client_id] || []).push(b); });

        var needle = U.normKey(q.value);
        var pn = U.normPhone(q.value);
        var rows = r[0].filter(function (c) {
          if (!needle) return true;
          if (pn && U.normPhone(c.phone).indexOf(pn) !== -1) return true;
          return U.normKey([c.fio, c.phone, c.email, c.info].join(' ')).indexOf(needle) !== -1;
        });

        tbody.innerHTML = rows.length ? rows.map(function (c) {
          var bs = (byClient[c.id] || []).map(function (b) {
            var ev = evById[b.event_id];
            if (!ev) return null;
            var w = wsById[ev.workshop_id];
            return { date: ev.date, text: U.fmtDate(ev.date) + ' ' + ev.time_start + ' — ' + (w ? w.name : '?') + (b.seats > 1 ? ' (' + b.seats + ' мест)' : '') };
          }).filter(Boolean).sort(U.sortBy('date'));

          return '<tr data-id="' + c.id + '">' +
            '<td><b>' + U.esc(c.title || c.fio) + '</b></td>' +
            '<td class="small"' + (c.email ? ' data-l="E-mail"' : '') + '>' + U.esc(c.email) + '</td>' +
            '<td class="small" data-l="Записи">' + (bs.length
              ? bs.map(function (b) { return U.esc(b.text); }).join('<br>')
              : '<span class="muted dash">—</span>') + '</td>' +
            '<td class="small"' + (c.info ? ' data-l="Доп. информация"' : '') + '>' + U.esc(c.info) + '</td>' +
            '<td><button data-edit>Изменить</button> <button class="danger" data-del>Удалить</button></td></tr>';
        }).join('') : '<tr><td colspan="5" class="muted">Список пуст</td></tr>';
      });
    }

    q.addEventListener('input', load);
    U.$('[data-add]', host).addEventListener('click', function () {
      openForm(null).then(function (r) { if (r) load(); });
    });
    U.on(tbody, 'click', '[data-edit]', function (e, btn) {
      openForm(btn.closest('tr').getAttribute('data-id')).then(function (r) { if (r) load(); });
    });
    U.on(tbody, 'click', '[data-del]', function (e, btn) {
      var id = btn.closest('tr').getAttribute('data-id');
      UI.confirm('Удалить клиента?', { danger: true, okText: 'Удалить' }).then(function (ok) {
        if (!ok) return;
        DB.clients.remove(id).then(load).catch(function (err) { UI.toast(err.message, true); });
      });
    });

    return load();
  }

  /* Карточка клиента. Возвращает Promise<{id,label,sub,row}|null> */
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

  return { render: render, openForm: openForm };
})();
