/*
 * Экран «Шаблон недели» — постоянная сетка по дням недели.
 * По нему заполняются конкретные недели на экране «Расписание».
 */
var TemplateView = (function () {

  function render(host) {
    host.innerHTML =
      '<div class="row"><h1>Шаблон недели</h1><div class="spacer"></div>' +
      '<button class="primary" data-add>Добавить в шаблон</button></div>' +
      '<div class="small muted" style="margin-bottom:10px">Это постоянная сетка. ' +
      'Изменения здесь не меняют уже созданные занятия — они применятся при заполнении следующих недель.</div>' +
      '<div class="days" data-days></div>';

    var box = U.$('[data-days]', host);

    function load() {
      return Promise.all([DB.template.all(), DB.workshops.all({ withArchived: true })])
        .then(function (r) {
          var slots = r[0], wsById = {};
          r[1].forEach(function (w) { wsById[w.id] = w; });
          var html = '';
          for (var wd = 1; wd <= 7; wd++) {
            var day = slots.filter(function (s) { return s.weekday === wd; });
            html += '<div class="day"><div class="day-head"><span class="day-name">' + U.wdFull(wd) + '</span>' +
              '<div class="spacer"></div>' +
              '<button class="link" data-addday="' + wd + '">+ занятие</button></div>';
            if (!day.length) {
              html += '<div class="empty-day">выходной / занятий нет</div>';
            } else {
              html += day.map(function (s) {
                var w = wsById[s.workshop_id];
                var seats = s.seats_override !== null && s.seats_override !== undefined
                  ? s.seats_override : (w ? w.seats : null);
                var name = w
                  ? (w.url
                    ? '<a href="' + U.esc(U.href(w.url)) + '" target="_blank" rel="noopener">' + U.esc(w.name) + '</a>'
                    : U.esc(w.name))
                  : '— МК удалён —';
                return '<div class="slot" data-id="' + s.id + '">' +
                  '<div class="slot-time">' + U.esc(U.timeRange(s.time_start, s.time_end)) + '</div>' +
                  '<div class="slot-main"><div class="slot-title">' + name +
                  (w && w.is_composite ? ' <span class="badge compose">составной</span>' : '') + '</div>' +
                  '<div class="slot-sub">' + (seats === null || seats === undefined ? 'мест не задано' : seats + ' ' + U.plural(seats, 'место', 'места', 'мест')) +
                  (s.note ? ' · ' + U.esc(s.note) : '') + '</div></div>' +
                  '<div class="slot-actions">' +
                  '<button data-edit>Изменить</button>' +
                  '<button class="danger" data-del>Удалить</button></div></div>';
              }).join('');
            }
            html += '</div>';
          }
          box.innerHTML = html;
        });
    }

    U.$('[data-add]', host).addEventListener('click', function () {
      openForm(null, { weekday: 1 }).then(function (r) { if (r) load(); });
    });
    U.on(box, 'click', '[data-addday]', function (e, btn) {
      openForm(null, { weekday: +btn.getAttribute('data-addday') }).then(function (r) { if (r) load(); });
    });
    U.on(box, 'click', '[data-edit]', function (e, btn) {
      openForm(btn.closest('.slot').getAttribute('data-id')).then(function (r) { if (r) load(); });
    });
    U.on(box, 'click', '[data-del]', function (e, btn) {
      var id = btn.closest('.slot').getAttribute('data-id');
      UI.confirm('Убрать занятие из шаблона недели?', { danger: true, okText: 'Убрать' }).then(function (ok) {
        if (ok) DB.template.remove(id).then(load);
      });
    });

    return load();
  }

  function openForm(id, prefill) {
    var p = id ? Store.get().get('template_slots', id) : Promise.resolve(null);
    return p.then(function (slot) {
      slot = slot || prefill || {};
      return new Promise(function (resolve) {
        var saved = null;
        var wdOptions = '';
        for (var i = 1; i <= 7; i++) {
          wdOptions += '<option value="' + i + '"' + (+slot.weekday === i ? ' selected' : '') + '>' + U.wdFull(i) + '</option>';
        }
        UI.modal({
          title: id ? 'Занятие в шаблоне' : 'Новое занятие в шаблоне',
          body:
            '<label class="field">День недели<select name="weekday">' + wdOptions + '</select></label>' +
            '<div class="grid2">' +
            UI.field('Начало *', 'time_start', { value: slot.time_start, type: 'time' }) +
            UI.field('Окончание', 'time_end', { value: slot.time_end, type: 'time' }) +
            '</div>' +
            '<label class="field">Мастер-класс *<div data-ws></div></label>' +
            UI.field('Мест (если отличается от карточки МК)', 'seats_override', { value: slot.seats_override, type: 'number', min: 0 }) +
            UI.field('Примечание', 'note', { value: slot.note }),
          onMount: function (root, api) {
            var wsPicker = Picker.workshop(U.$('[data-ws]', root), { value: slot.workshop_id });
            api.collect = function () {
              var d = UI.readForm(root);
              d.id = id || null;
              d.workshop_id = wsPicker.value();
              return d;
            };
          },
          buttons: [
            { text: 'Отмена' },
            {
              text: 'Сохранить', cls: 'primary',
              act: function (api) {
                return DB.template.save(api.collect()).then(function (row) {
                  saved = row;
                  UI.toast('Шаблон обновлён');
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
