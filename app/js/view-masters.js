/* Экран «Мастера» + карточка мастера. */
var MastersView = (function () {

  function render(host) {
    host.innerHTML =
      '<div class="row"><h1>Мастера</h1><div class="spacer"></div>' +
      '<button class="primary" data-add>Добавить мастера</button></div>' +
      '<div class="row" style="margin:8px 0"><input type="search" data-q placeholder="Поиск по ФИО, телефону, e-mail" style="min-width:280px"></div>' +
      '<div class="table-wrap"><table class="cards-on-phone"><thead><tr>' +
      '<th>ФИО</th><th>Телефон</th><th>E-mail</th><th>Мастер-классы</th><th style="width:150px"></th>' +
      '</tr></thead><tbody data-rows></tbody></table></div>';

    var tbody = U.$('[data-rows]', host);
    var q = U.$('[data-q]', host);

    function load() {
      return Promise.all([DB.masters.all(), DB.workshops.all({ withArchived: true })])
        .then(function (r) {
          var byMaster = {};
          r[1].forEach(function (w) {
            if (w.master_id) (byMaster[w.master_id] = byMaster[w.master_id] || []).push(w.name);
          });
          var needle = U.normKey(q.value);
          var rows = r[0].filter(function (m) {
            return !needle || U.normKey([m.fio, m.phone, m.email].join(' ')).indexOf(needle) !== -1;
          });
          tbody.innerHTML = rows.length ? rows.map(function (m) {
            return '<tr data-id="' + m.id + '">' +
              '<td>' + U.esc(m.fio) + (m.info ? '<div class="small muted">' + U.esc(m.info) + '</div>' : '') + '</td>' +
              '<td' + (m.phone ? ' data-l="Телефон"' : '') + '>' + U.esc(m.phone) + '</td>' +
              '<td' + (m.email ? ' data-l="E-mail"' : '') + '>' + U.esc(m.email) + '</td>' +
              '<td class="small"' + ((byMaster[m.id] || []).length ? ' data-l="Мастер-классы"' : '') + '>' +
              U.esc((byMaster[m.id] || []).join(', ')) + '</td>' +
              '<td><button data-edit>Изменить</button> <button class="danger" data-del>Удалить</button></td></tr>';
          }).join('') : '<tr><td colspan="5" class="muted">Пока никого нет</td></tr>';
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
      UI.confirm('Удалить мастера?', { danger: true, okText: 'Удалить' }).then(function (ok) {
        if (!ok) return;
        DB.masters.remove(id).then(load)
          .catch(function (err) { UI.toast(err.message, true); });
      });
    });

    return load();
  }

  /* Карточка мастера. Возвращает Promise<сохранённая запись|null> */
  function openForm(id, prefill) {
    return DB.masters.get(id).then(function (m) {
      m = m || prefill || {};
      return new Promise(function (resolve) {
        var saved = null;
        UI.modal({
          title: id ? 'Мастер' : 'Новый мастер',
          body:
            UI.field('ФИО *', 'fio', { value: m.fio }) +
            '<div class="grid2">' +
            UI.field('Телефон', 'phone', { value: m.phone, placeholder: '+7 ...' }) +
            UI.field('E-mail', 'email', { value: m.email, type: 'email' }) +
            '</div>' +
            UI.textarea('Дополнительная информация', 'info', m.info),
          buttons: [
            { text: 'Отмена' },
            {
              text: 'Сохранить', cls: 'primary',
              act: function (api, root) {
                var data = UI.readForm(root);
                data.id = id || null;
                return DB.masters.save(data).then(function (row) {
                  saved = { id: row.id, label: row.fio, sub: row.phone, row: row };
                  UI.toast('Мастер сохранён');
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
