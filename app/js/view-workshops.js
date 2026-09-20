/* Экран «Мастер-классы» + карточка МК (включая состав составного МК). */
var WorkshopsView = (function () {

  function render(host) {
    host.innerHTML =
      '<div class="row"><h1>Мастер-классы</h1><div class="spacer"></div>' +
      '<button class="primary" data-add>Добавить МК</button></div>' +
      '<div class="row" style="margin:8px 0">' +
      '<input type="search" data-q placeholder="Поиск по названию, ссылке, мастеру" style="min-width:300px">' +
      '<label class="row small"><input type="checkbox" data-arch> показывать архивные</label></div>' +
      '<div class="table-wrap"><table class="cards-on-phone"><thead><tr>' +
      '<th>Название</th><th>Мест</th><th>Стоимость</th><th>Мастер</th><th>Ссылка</th><th style="width:150px"></th>' +
      '</tr></thead><tbody data-rows></tbody></table></div>';

    var tbody = U.$('[data-rows]', host);
    var q = U.$('[data-q]', host);
    var arch = U.$('[data-arch]', host);

    function load() {
      return Promise.all([
        DB.workshops.all({ withArchived: arch.checked }),
        DB.masters.all()
      ]).then(function (r) {
        var ws = r[0], mById = {};
        r[1].forEach(function (m) { mById[m.id] = m; });
        var composites = ws.filter(function (w) { return w.is_composite; }).map(function (w) { return w.id; });
        return DB.workshops.partsMap(composites).then(function (partsMap) {
          var needle = U.normKey(q.value);
          var rows = ws.filter(function (w) {
            if (!needle) return true;
            var master = w.master_id && mById[w.master_id] ? mById[w.master_id].fio : '';
            return U.normKey([w.name, w.url, master, w.info].join(' ')).indexOf(needle) !== -1;
          });
          tbody.innerHTML = rows.length ? rows.map(function (w) {
            var parts = partsMap[w.id] || [];
            return '<tr data-id="' + w.id + '">' +
              '<td><b>' + U.esc(w.name) + '</b>' +
              (w.is_composite ? ' <span class="badge compose">составной</span>' : '') +
              (w.archived ? ' <span class="badge">архив</span>' : '') +
              (parts.length ? '<ul class="parts">' + parts.map(function (p) {
                return '<li>' + U.esc(p.name) + '</li>';
              }).join('') + '</ul>' : '') +
              (w.info ? '<div class="small muted">' + U.esc(w.info) + '</div>' : '') +
              '</td>' +
              '<td data-l="Мест">' + (w.seats === null || w.seats === undefined ? '<span class="muted dash">—</span>' : w.seats) + '</td>' +
              '<td data-l="Стоимость">' + (w.price ? U.esc(U.money(w.price)) : '<span class="muted dash">—</span>') + '</td>' +
              '<td class="small"' + (w.master_id && mById[w.master_id] ? ' data-l="Мастер"' : '') + '>' +
              U.esc(w.master_id && mById[w.master_id] ? mById[w.master_id].fio : '') + '</td>' +
              '<td class="small"' + (w.url ? ' data-l="Страница"' : '') + '>' +
              (w.url ? '<a href="' + U.esc(U.href(w.url)) + '" target="_blank" rel="noopener">ссылка</a>' : '') + '</td>' +
              '<td><button data-edit>Изменить</button> <button class="danger" data-del>Удалить</button></td>' +
              '</tr>';
          }).join('') : '<tr><td colspan="6" class="muted">Список пуст</td></tr>';
        });
      });
    }

    q.addEventListener('input', load);
    arch.addEventListener('change', load);
    U.$('[data-add]', host).addEventListener('click', function () {
      openForm(null).then(function (r) { if (r) load(); });
    });
    U.on(tbody, 'click', '[data-edit]', function (e, btn) {
      openForm(btn.closest('tr').getAttribute('data-id')).then(function (r) { if (r) load(); });
    });
    U.on(tbody, 'click', '[data-del]', function (e, btn) {
      var id = btn.closest('tr').getAttribute('data-id');
      UI.confirm('Удалить МК из списка?', { danger: true, okText: 'Удалить' }).then(function (ok) {
        if (!ok) return;
        DB.workshops.remove(id).then(load).catch(function (err) { UI.toast(err.message, true); });
      });
    });

    return load();
  }

  /* Карточка МК. Возвращает Promise<{id,label,sub,row}|null> */
  function openForm(id, prefill) {
    return Promise.all([
      DB.workshops.get(id),
      id ? DB.workshops.parts(id) : Promise.resolve([])
    ]).then(function (r) {
      var w = r[0] || prefill || {};
      var parts = r[1].slice();

      return new Promise(function (resolve) {
        var saved = null;
        UI.modal({
          title: id ? 'Мастер-класс' : 'Новый мастер-класс',
          wide: true,
          body:
            UI.field('Название МК *', 'name', { value: w.name }) +
            UI.field('Ссылка на страницу МК', 'url', { value: w.url, placeholder: 'https://...' }) +
            '<div class="grid2">' +
            UI.field('Количество мест', 'seats', { value: w.seats, type: 'number', min: 0 }) +
            UI.field('Стоимость, ₽', 'price', { value: w.price, type: 'number', min: 0, step: '0.01' }) +
            '</div>' +
            '<label class="field">Мастер<div data-master></div></label>' +
            UI.textarea('Дополнительная информация по МК', 'info', w.info) +
            '<label class="check"><input type="checkbox" name="is_composite"' + (w.is_composite ? ' checked' : '') + '> ' +
            'Составной МК (собирается из нескольких МК)</label>' +
            '<div data-comp hidden class="card">' +
            '<div class="small muted">В расписании такой МК показывается со списком входящих МК. ' +
            'Записать клиента можно только после выбора конкретного МК из состава.</div>' +
            '<div data-parts class="stack" style="margin:8px 0"></div>' +
            '<label class="field">Добавить МК в состав<div data-addpart></div></label>' +
            '</div>' +
            '<label class="check"><input type="checkbox" name="archived"' + (w.archived ? ' checked' : '') + '> ' +
            'Архивный (не предлагать при выборе)</label>',
          onMount: function (root, api) {
            var masterPicker = Picker.master(U.$('[data-master]', root), { value: w.master_id });
            var compBox = U.$('[data-comp]', root);
            var cb = root.querySelector('[name=is_composite]');
            var partsBox = U.$('[data-parts]', root);

            function drawParts() {
              partsBox.innerHTML = parts.length ? parts.map(function (p, i) {
                return '<div class="row"><span>' + (i + 1) + '. ' + U.esc(p.name) + '</span>' +
                  '<div class="spacer"></div>' +
                  '<button type="button" class="icon" data-up="' + i + '" title="Выше">↑</button>' +
                  '<button type="button" class="icon" data-down="' + i + '" title="Ниже">↓</button>' +
                  '<button type="button" class="icon danger" data-rm="' + i + '" title="Убрать">✕</button></div>';
              }).join('') : '<div class="muted small">Состав пуст</div>';
            }
            drawParts();

            U.on(partsBox, 'click', 'button', function (e, btn) {
              var i;
              if (btn.hasAttribute('data-rm')) { parts.splice(+btn.getAttribute('data-rm'), 1); }
              else if (btn.hasAttribute('data-up')) {
                i = +btn.getAttribute('data-up');
                if (i > 0) parts.splice(i - 1, 0, parts.splice(i, 1)[0]);
              } else if (btn.hasAttribute('data-down')) {
                i = +btn.getAttribute('data-down');
                if (i < parts.length - 1) parts.splice(i + 1, 0, parts.splice(i, 1)[0]);
              }
              drawParts();
            });

            var addPicker = Picker.workshop(U.$('[data-addpart]', root), {
              filter: function (x) {
                return !x.is_composite && x.id !== id &&
                  !parts.some(function (p) { return p.id === x.id; });
              },
              onChange: function (val, item) {
                if (!val || !item) return;
                parts.push({ id: item.id, name: item.label });
                drawParts();
                addPicker.set(null);
                addPicker.reload();
              }
            });

            function syncComp() {
              compBox.hidden = !cb.checked;
              var seats = root.querySelector('[name=seats]');
              seats.disabled = cb.checked;
              seats.title = cb.checked ? 'Места считаются по выбранному из состава МК' : '';
            }
            cb.addEventListener('change', syncComp);
            syncComp();

            api.collect = function () {
              var data = UI.readForm(root);
              data.id = id || null;
              data.master_id = masterPicker.value();
              data.parts = data.is_composite ? parts.map(function (p) { return p.id; }) : [];
              return data;
            };
          },
          buttons: [
            { text: 'Отмена' },
            {
              text: 'Сохранить', cls: 'primary',
              act: function (api) {
                var data = api.collect();
                if (data.is_composite && !data.parts.length) {
                  throw new Error('В составном МК должен быть хотя бы один МК');
                }
                return DB.workshops.save(data).then(function (row) {
                  saved = { id: row.id, label: row.name, row: row };
                  UI.toast('МК сохранён');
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
