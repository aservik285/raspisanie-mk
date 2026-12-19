/* Экран «Данные»: резервные копии, начальное наполнение, очистка, сведения о хранилище. */
var DataView = (function () {

  var TITLES = {
    masters: 'Мастера', workshops: 'Мастер-классы', workshop_parts: 'Состав составных МК',
    clients: 'Клиенты', template_slots: 'Шаблон недели', events: 'Занятия в расписании',
    bookings: 'Записи клиентов', requests: 'Заявки (планирование МК)', settings: 'Настройки'
  };

  function render(host) {
    host.innerHTML =
      '<h1>Данные</h1>' +
      '<div class="card stack">' +
      '<div><b>Хранилище:</b> <span data-drv></span></div>' +
      '<div class="table-wrap"><table><thead><tr><th>Таблица</th><th>Записей</th></tr></thead>' +
      '<tbody data-stat></tbody></table></div>' +
      '</div>' +

      '<h2>Резервная копия</h2>' +
      '<div class="card stack">' +
      '<div class="small muted" data-backup-note></div>' +
      '<div class="row">' +
      '<button class="primary" data-export>Выгрузить всё в файл (.json)</button>' +
      '<button data-import>Загрузить из файла</button>' +
      '<input type="file" accept="application/json,.json" data-file hidden>' +
      '</div></div>' +

      '<h2>Служебное</h2>' +
      '<div class="card stack">' +
      '<div class="row">' +
      '<button data-seed>Загрузить начальные МК и шаблон недели</button>' +
      '<button class="danger" data-wipe>Удалить все данные</button>' +
      '</div>' +
      '<div class="small muted">«Начальные данные» добавляются только в пустую базу.</div>' +
      '</div>';

    function load() {
      var st = Store.get();
      var local = st.name === 'local';
      U.$('[data-drv]', host).textContent = local
        ? 'localStorage браузера (песочница на этом компьютере)'
        : 'Supabase — общая база, доступна с любого устройства после входа';
      U.$('[data-backup-note]', host).textContent = local
        ? 'Данные хранятся в браузере этого компьютера. Делайте выгрузку регулярно: ' +
          'очистка данных браузера удалит расписание. Этот же файл заливается в Supabase при публикации.'
        : 'Данные хранятся в Supabase. Выгрузка нужна для резервной копии и для переноса ' +
          'в другой проект; загрузка из файла полностью заменяет содержимое базы для всех сотрудников.';
      return Promise.all(st.tables.map(function (t) {
        return st.list(t, {}).then(function (rows) { return { t: t, n: rows.length }; });
      })).then(function (res) {
        U.$('[data-stat]', host).innerHTML = res.map(function (r) {
          return '<tr><td>' + U.esc(TITLES[r.t] || r.t) + '</td><td>' + r.n + '</td></tr>';
        }).join('');
      });
    }

    U.$('[data-export]', host).addEventListener('click', function () {
      Store.get().dump().then(function (data) {
        data._meta = { app: 'ScheduleMK', version: 1, exported_at: new Date().toISOString() };
        ExportWeek.download('schedule-mk-' + U.today() + '.json', JSON.stringify(data, null, 2));
        UI.toast('Файл выгружен');
      });
    });

    var file = U.$('[data-file]', host);
    U.$('[data-import]', host).addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () {
      var f = file.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var data;
        try { data = JSON.parse(reader.result); }
        catch (e) { return UI.toast('Это не файл выгрузки (не JSON)', true); }
        if (!data || !data.workshops) return UI.toast('В файле нет данных расписания', true);
        UI.confirm('Загрузить данные из файла? Текущие данные будут заменены полностью.',
          { danger: true, okText: 'Заменить' }).then(function (ok) {
            file.value = '';
            if (!ok) return;
            return Store.get().restore(data).then(function () {
              UI.toast('Данные загружены');
              return load();
            });
          });
      };
      reader.readAsText(f, 'utf-8');
    });

    U.$('[data-seed]', host).addEventListener('click', function () {
      Store.get().isEmpty().then(function (empty) {
        if (!empty) return UI.toast('База не пуста — сначала очистите данные', true);
        return Seed.run().then(function () {
          UI.toast('Начальные данные загружены');
          return load();
        });
      });
    });

    U.$('[data-wipe]', host).addEventListener('click', function () {
      UI.confirm('Удалить ВСЕ данные: расписание, записи, клиентов, МК и мастеров?',
        { danger: true, okText: 'Удалить всё' }).then(function (ok) {
          if (!ok) return;
          return Store.get().restore({}).then(function () {
            UI.toast('Данные удалены');
            return load();
          });
        });
    });

    return load();
  }

  return { render: render };
})();
