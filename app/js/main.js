/*
 * Точка входа.
 *
 * Хранилище выбирается само:
 *   config.js заполнен и supabase-js загрузился  -> Supabase (общая база, вход по логину);
 *   иначе                                        -> localStorage (песочница на этом компьютере).
 * Логика и экраны в обоих случаях одни и те же.
 */
(function () {

  var online = SupabaseStore.isConfigured();
  Store.use(online ? SupabaseStore : LocalStore);

  var VIEWS = {
    schedule: ScheduleView,
    planning: PlanningView,
    template: TemplateView,
    workshops: WorkshopsView,
    masters: MastersView,
    clients: ClientsView,
    data: DataView
  };

  var host = U.$('#view');

  function show(name) {
    if (!VIEWS[name]) name = 'schedule';
    U.$$('#tabs .tab').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === name);
    });
    if (location.hash !== '#' + name) location.hash = name;
    host.innerHTML = '<div class="muted">Загрузка…</div>';
    Promise.resolve()
      .then(function () { return VIEWS[name].render(host); })
      .catch(function (e) {
        console.error(e);
        host.innerHTML = '<div class="card err">Ошибка: ' + U.esc(e.message || String(e)) + '</div>';
      });
  }

  U.on(U.$('#tabs'), 'click', '.tab', function (e, btn) {
    show(btn.getAttribute('data-view'));
  });

  window.addEventListener('hashchange', function () {
    var name = location.hash.replace('#', '');
    var active = U.$('#tabs .tab.active');
    if (name && (!active || active.getAttribute('data-view') !== name)) show(name);
  });

  function fail(e) {
    console.error(e);
    document.body.classList.remove('login-mode');
    host.innerHTML = '<div class="card err">Не удалось запустить приложение: ' +
      U.esc(e && e.message ? e.message : String(e)) + '</div>';
  }

  /* --- Публикованная версия: сначала вход --- */

  function startOnline() {
    document.body.classList.add('online');
    return Store.get().init()
      .then(function () { return Auth.session(); })
      .then(function (user) {
        if (user) return user;
        document.body.classList.add('login-mode');
        return Auth.showLogin(host);
      })
      .then(function () {
        document.body.classList.remove('login-mode');
        Auth.mountBar(U.$('.topbar'), function () { location.reload(); });
        show(location.hash.replace('#', '') || 'schedule');
      });
  }

  /* --- Песочница: первый запуск наполняем данными из задания --- */

  function startLocal() {
    return Store.get().init()
      .then(function () { return Store.get().isEmpty(); })
      .then(function (empty) {
        if (!empty) return null;
        return Seed.run()
          .then(function () { return DB.fillWeek(U.weekStart(U.today()), 'add'); })
          .then(function () {
            UI.toast('Загружены начальные МК, шаблон недели и расписание на текущую неделю');
          });
      })
      .then(function () {
        show(location.hash.replace('#', '') || 'schedule');
      });
  }

  (online ? startOnline() : startLocal()).catch(fail);
})();
