/* Модальные окна, диалоги, уведомления, мелкие помощники форм. */
var UI = (function () {

  var stack = [];

  function toast(msg, isErr) {
    var root = U.$('#toast-root');
    var el = document.createElement('div');
    el.className = 'toast' + (isErr ? ' err' : '');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(function () { el.remove(); }, isErr ? 6000 : 3000);
  }

  /*
   * opts: { title, body (HTML), wide, buttons: [{text, cls, act}], onMount(root, api) }
   * act(api, root) — вернуть Promise; окно закроется само, если act не вернул false.
   */
  function modal(opts) {
    var back = document.createElement('div');
    back.className = 'modal-back no-print';
    var btns = (opts.buttons || [{ text: 'Закрыть', cls: '', act: null }]);

    back.innerHTML =
      '<div class="modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head"><h3>' + U.esc(opts.title || '') + '</h3>' +
      '<div class="spacer"></div><button class="icon" data-x="1" title="Закрыть">✕</button></div>' +
      '<div class="modal-body">' + (opts.body || '') + '<div class="err" data-err hidden></div></div>' +
      '<div class="modal-foot"></div></div>';

    var root = back.querySelector('.modal-body');
    var foot = back.querySelector('.modal-foot');
    var errBox = back.querySelector('[data-err]');

    var api = {
      root: root,
      close: function () { destroy(); },
      error: function (msg) {
        errBox.textContent = msg || '';
        errBox.hidden = !msg;
      },
      busy: function (on) {
        U.$$('button', foot).forEach(function (b) { b.disabled = !!on; });
      }
    };

    btns.forEach(function (b, i) {
      var el = document.createElement('button');
      el.className = b.cls || '';
      el.textContent = b.text;
      el.addEventListener('click', function () {
        api.error('');
        if (!b.act) return destroy();
        api.busy(true);
        Promise.resolve()
          .then(function () { return b.act(api, root); })
          .then(function (res) {
            api.busy(false);
            if (res !== false) destroy();
          })
          .catch(function (e) {
            api.busy(false);
            api.error(e && e.message ? e.message : String(e));
          });
      });
      foot.appendChild(el);
    });

    back.querySelector('[data-x]').addEventListener('click', destroy);
    back.addEventListener('mousedown', function (e) { if (e.target === back) destroy(); });

    function onKey(e) {
      if (e.key === 'Escape' && stack[stack.length - 1] === back) destroy();
    }
    document.addEventListener('keydown', onKey);

    var closed = false;
    function destroy() {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey);
      back.remove();
      stack = stack.filter(function (x) { return x !== back; });
      if (opts.onClose) opts.onClose();
    }

    U.$('#modal-root').appendChild(back);
    stack.push(back);

    if (opts.onMount) opts.onMount(root, api);
    var first = root.querySelector('input:not([type=hidden]), select, textarea');
    if (first) setTimeout(function () { first.focus(); }, 30);

    /* Enter в однострочном поле = нажатие главной кнопки */
    root.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.target.tagName === 'TEXTAREA') return;
      if (e.target.closest('.picker')) return;
      var main = foot.querySelector('button.primary');
      if (main) { e.preventDefault(); main.click(); }
    });

    return api;
  }

  function confirm(text, opts) {
    opts = opts || {};
    return choose({
      title: opts.title || 'Подтверждение',
      body: '<div>' + (opts.html ? text : U.esc(text).replace(/\n/g, '<br>')) + '</div>',
      cancelText: opts.cancelText || 'Отмена',
      options: [{ value: true, text: opts.okText || 'Да', cls: opts.danger ? 'danger' : 'primary' }]
    }).then(function (v) { return v === true; });
  }

  /* Диалог с несколькими вариантами. options: [{value, text, cls}] -> Promise<value|null> */
  function choose(opts) {
    return new Promise(function (resolve) {
      var answered = false;
      function answer(v) { answered = true; resolve(v); }
      var buttons = opts.options.map(function (o) {
        return { text: o.text, cls: o.cls || '', act: function () { answer(o.value); } };
      });
      buttons.unshift({ text: opts.cancelText || 'Отмена', act: function () { answer(null); } });
      modal({
        title: opts.title || '',
        body: opts.body || '',
        wide: opts.wide,
        buttons: buttons,
        onClose: function () { if (!answered) resolve(null); }
      });
    });
  }

  /* Собрать значения полей с атрибутом name внутри контейнера */
  function readForm(root) {
    var out = {};
    U.$$('[name]', root).forEach(function (el) {
      if (el.type === 'checkbox') out[el.name] = el.checked;
      else out[el.name] = el.value;
    });
    return out;
  }

  function field(label, name, opts) {
    opts = opts || {};
    var attrs = 'name="' + name + '"' +
      (opts.type ? ' type="' + opts.type + '"' : ' type="text"') +
      (opts.value !== undefined && opts.value !== null ? ' value="' + U.esc(opts.value) + '"' : '') +
      (opts.placeholder ? ' placeholder="' + U.esc(opts.placeholder) + '"' : '') +
      (opts.min !== undefined ? ' min="' + opts.min + '"' : '') +
      (opts.step ? ' step="' + opts.step + '"' : '') +
      (opts.attrs || '');
    return '<label class="field">' + U.esc(label) + '<input ' + attrs + '></label>';
  }

  function textarea(label, name, value, placeholder) {
    return '<label class="field">' + U.esc(label) +
      '<textarea name="' + name + '" placeholder="' + U.esc(placeholder || '') + '">' +
      U.esc(value || '') + '</textarea></label>';
  }

  return {
    toast: toast, modal: modal, confirm: confirm, choose: choose,
    readForm: readForm, field: field, textarea: textarea
  };
})();
