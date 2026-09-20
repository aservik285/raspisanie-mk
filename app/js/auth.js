/*
 * Вход в опубликованную версию (Supabase Auth).
 *
 * Нужен только когда работает драйвер Supabase: страница лежит в интернете,
 * и данные клиентов должны быть закрыты логином. В локальной песочнице
 * (LocalStore) не используется вовсе.
 *
 * Пользователей заводит администратор в Supabase → Authentication → Users.
 * Самостоятельная регистрация не предусмотрена намеренно.
 */
var Auth = (function () {

  var currentUser = null;

  function auth() { return SupabaseStore.getClient().auth; }

  /* Сообщения Supabase приходят по-английски — переводим частые */
  function human(message) {
    var m = String(message || '');
    if (/invalid login credentials/i.test(m)) return 'Неверный e-mail или пароль';
    if (/email not confirmed/i.test(m)) return 'E-mail не подтверждён. Подтвердите пользователя в Supabase → Authentication';
    if (/rate limit|too many/i.test(m)) return 'Слишком много попыток, подождите минуту';
    if (/failed to fetch|network/i.test(m)) return 'Нет связи с сервером. Проверьте интернет и адрес проекта в config.js';
    return m || 'Не удалось войти';
  }

  /*
   * Есть ли действующая сессия. Сбой связи здесь не должен ронять запуск:
   * показываем форму входа, а понятное сообщение человек получит при попытке войти.
   */
  function session() {
    return auth().getSession().then(function (res) {
      if (res.error) throw new Error(res.error.message);
      currentUser = res.data && res.data.session ? res.data.session.user : null;
      return currentUser;
    }).catch(function (e) {
      console.warn('Не удалось прочитать сессию:', e && e.message);
      currentUser = null;
      return null;
    });
  }

  function signIn(email, password) {
    return auth().signInWithPassword({ email: String(email || '').trim(), password: password })
      .then(function (res) {
        if (res.error) throw new Error(human(res.error.message));
        currentUser = res.data.user;
        return currentUser;
      });
  }

  function signOut() {
    return auth().signOut().then(function () {
      currentUser = null;
    });
  }

  function user() { return currentUser; }

  /* Экран входа во весь экран. Возвращает Promise, который исполнится после входа. */
  function showLogin(host) {
    return new Promise(function (resolve) {
      host.innerHTML =
        '<div class="login-card card">' +
        '<h1>Расписание мастер-классов</h1>' +
        '<div class="small muted">Вход для сотрудников студии</div>' +
        '<label class="field">E-mail<input type="email" name="email" autocomplete="username"></label>' +
        '<label class="field">Пароль<input type="password" name="password" autocomplete="current-password"></label>' +
        '<div class="err" data-err hidden></div>' +
        '<button class="primary" data-enter>Войти</button>' +
        '<div class="small muted">Доступ выдаёт администратор студии. ' +
        'Забыли пароль — попросите сбросить его в панели Supabase.</div>' +
        '</div>';

      var err = U.$('[data-err]', host);
      var btn = U.$('[data-enter]', host);

      function submit() {
        var d = UI.readForm(host);
        err.hidden = true;
        btn.disabled = true;
        signIn(d.email, d.password)
          .then(function (u) { resolve(u); })
          .catch(function (e) {
            btn.disabled = false;
            err.textContent = e.message;
            err.hidden = false;
          });
      }

      btn.addEventListener('click', submit);
      U.$$('input', host).forEach(function (i) {
        i.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
      });
      var first = host.querySelector('input');
      if (first) first.focus();
    });
  }

  /* Строка с текущим пользователем и кнопкой выхода в шапке */
  function mountBar(topbar, onSignOut) {
    var box = document.createElement('div');
    box.className = 'auth-box';
    box.innerHTML = '<span class="small muted" data-who></span>' +
      '<button data-out title="Выйти из аккаунта">Выйти</button>';
    topbar.appendChild(box);
    U.$('[data-who]', box).textContent = currentUser ? currentUser.email : '';
    U.$('[data-out]', box).addEventListener('click', function () {
      UI.confirm('Выйти из аккаунта?', { okText: 'Выйти' }).then(function (ok) {
        if (ok) signOut().then(onSignOut);
      });
    });
    return box;
  }

  return {
    session: session, signIn: signIn, signOut: signOut, user: user,
    showLogin: showLogin, mountBar: mountBar, human: human
  };
})();
