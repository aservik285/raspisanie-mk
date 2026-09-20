/*
 * Поле «поиск и выбор из списка» + быстрое создание новой карточки.
 * Используется для выбора МК, мастера и клиента.
 */
var Picker = (function () {

  /*
   * mount(host, opts) -> { value(), set(id), reload() }
   * opts: {
   *   load: () => Promise<[{id, label, sub}]>,
   *   value: id|null,
   *   placeholder: 'Поиск...',
   *   createLabel: 'Создать нового клиента',   // если задан, в списке появится пункт создания
   *   create: (query) => Promise<item|null>,   // вернуть созданную запись {id, label, sub}
   *   onChange: (id, item) => void
   * }
   */
  function mount(host, opts) {
    var multiple = !!opts.multiple;
    var items = [], value = opts.value || null, current = null, sel = 0;
    /* в режиме множественного выбора значения хранятся списком id и рисуются чипами */
    var values = multiple ? (opts.value ? [].concat(opts.value) : []) : [];

    host.classList.add('picker');
    host.innerHTML = '';

    var input = document.createElement('input');
    input.type = 'text';
    input.placeholder = opts.placeholder || 'Поиск...';
    input.autocomplete = 'off';
    input.style.width = '100%';

    var chosen = document.createElement('div');
    chosen.className = multiple ? 'chips' : 'chosen';
    chosen.hidden = true;

    var list = document.createElement('div');
    list.className = 'picker-list';
    list.hidden = true;

    host.appendChild(chosen);
    host.appendChild(input);
    host.appendChild(list);

    function filtered() {
      var q = U.normKey(input.value);
      var rows = items;
      if (multiple) {   // уже выбранные в списке не повторяем
        rows = rows.filter(function (it) { return values.indexOf(it.id) === -1; });
      }
      if (!q) return rows.slice(0, 50);
      return rows.filter(function (it) {
        return U.normKey(it.label + ' ' + (it.sub || '')).indexOf(q) !== -1;
      }).slice(0, 50);
    }

    function renderList() {
      var rows = filtered();
      var html = rows.map(function (it, i) {
        return '<div class="picker-item' + (i === sel ? ' sel' : '') + '" data-id="' + U.esc(it.id) + '">' +
          U.esc(it.label) + (it.sub ? '<div class="sub">' + U.esc(it.sub) + '</div>' : '') + '</div>';
      }).join('');
      if (!rows.length) html += '<div class="picker-item muted">Ничего не найдено</div>';
      if (opts.create) {
        html += '<div class="picker-item picker-new" data-new="1">＋ ' +
          U.esc(opts.createLabel || 'Создать новую карточку') +
          (input.value.trim() ? ': «' + U.esc(input.value.trim()) + '»' : '') + '</div>';
      }
      list.innerHTML = html;
      list.hidden = false;
    }

    function hideList() { list.hidden = true; }

    /* --- множественный выбор --- */

    function drawChips() {
      var chosenItems = values.map(function (id) {
        return items.filter(function (it) { return it.id === id; })[0];
      }).filter(Boolean);

      chosen.innerHTML = chosenItems.map(function (it) {
        return '<span class="chip">' + U.esc(it.label) +
          '<button type="button" class="icon" data-rm="' + U.esc(it.id) + '" title="Убрать">✕</button></span>';
      }).join('');
      chosen.hidden = !chosenItems.length;
      input.placeholder = chosenItems.length
        ? (opts.morePlaceholder || 'добавить ещё...')
        : (opts.placeholder || 'Поиск...');
    }

    function setValues(ids, silent) {
      values = (ids || []).slice();
      drawChips();
      input.value = '';
      if (!silent && opts.onChange) opts.onChange(values.slice());
    }

    function addValue(id) {
      if (values.indexOf(id) === -1) values.push(id);
      setValues(values);
      hideList();
      input.focus();
    }

    function removeValue(id) {
      setValues(values.filter(function (v) { return v !== id; }));
    }

    /* --- одиночный выбор --- */

    function setValue(id, silent) {
      if (multiple) return setValues(id ? [].concat(id) : [], silent);
      value = id || null;
      current = items.filter(function (it) { return it.id === value; })[0] || null;
      if (current) {
        chosen.innerHTML = '<div><div>' + U.esc(current.label) + '</div>' +
          (current.sub ? '<div class="sub small muted">' + U.esc(current.sub) + '</div>' : '') + '</div>' +
          '<div class="spacer"></div><button type="button" class="icon" data-clear="1" title="Изменить">✕</button>';
        chosen.hidden = false;
        input.hidden = true;
        hideList();
      } else {
        chosen.hidden = true;
        input.hidden = false;
        input.value = '';
      }
      if (!silent && opts.onChange) opts.onChange(value, current);
    }

    chosen.addEventListener('click', function (e) {
      var rm = e.target.closest('[data-rm]');
      if (rm) {
        removeValue(rm.getAttribute('data-rm'));
        input.focus();
        return;
      }
      if (e.target.closest('[data-clear]')) {
        setValue(null);
        input.focus();
      }
    });

    input.addEventListener('input', function () { sel = 0; renderList(); });
    input.addEventListener('focus', function () { renderList(); });
    input.addEventListener('blur', function () { setTimeout(hideList, 180); });

    input.addEventListener('keydown', function (e) {
      var rows = filtered();
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, rows.length - 1); renderList(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); renderList(); e.preventDefault(); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (rows[sel]) pick(rows[sel].id);
        else if (opts.create) doCreate();
      } else if (e.key === 'Escape') { hideList(); }
      else if (e.key === 'Backspace' && multiple && !input.value && values.length) {
        removeValue(values[values.length - 1]);   // стираем последний чип, как в почтовых клиентах
      }
    });

    list.addEventListener('mousedown', function (e) {
      var item = e.target.closest('.picker-item');
      if (!item) return;
      e.preventDefault();
      if (item.getAttribute('data-new')) return doCreate();
      var id = item.getAttribute('data-id');
      if (id) pick(id);
    });

    function pick(id) { return multiple ? addValue(id) : setValue(id); }

    function doCreate() {
      hideList();
      Promise.resolve(opts.create(input.value.trim())).then(function (created) {
        if (!created) return;
        return reload().then(function () { pick(created.id); });
      }).catch(function (e) { UI.toast(e.message || String(e), true); });
    }

    function reload() {
      return Promise.resolve(opts.load()).then(function (rows) {
        items = rows || [];
        if (multiple) drawChips();       // подписи чипов берутся из свежего списка
        else setValue(value, true);
        return items;
      });
    }

    var api = {
      /* в режиме множественного выбора возвращается массив id */
      value: function () { return multiple ? values.slice() : value; },
      item: function () { return current; },
      set: function (id) { multiple ? setValues(id ? [].concat(id) : []) : setValue(id); },
      reload: reload,
      focus: function () { if (!input.hidden) input.focus(); }
    };

    reload();
    return api;
  }

  /* --- Готовые варианты --- */

  function workshop(host, opts) {
    opts = opts || {};
    return mount(host, {
      value: opts.value,
      multiple: opts.multiple,
      morePlaceholder: opts.morePlaceholder,
      placeholder: opts.placeholder || 'Поиск МК по названию...',
      createLabel: 'Создать новый МК',
      load: function () {
        return DB.workshops.all({ withArchived: !!opts.withArchived }).then(function (ws) {
          return ws.filter(opts.filter || function () { return true; }).map(function (w) {
            var sub = [];
            if (w.is_composite) sub.push('составной');
            if (w.seats !== null && w.seats !== undefined) sub.push(w.seats + ' мест');
            if (w.price) sub.push(U.money(w.price));
            return { id: w.id, label: w.name, sub: sub.join(' · '), row: w };
          });
        });
      },
      create: opts.noCreate ? null : function (q) {
        return WorkshopsView.openForm(null, { name: q });
      },
      onChange: opts.onChange
    });
  }

  function master(host, opts) {
    opts = opts || {};
    return mount(host, {
      value: opts.value,
      multiple: opts.multiple,
      morePlaceholder: opts.morePlaceholder,
      placeholder: opts.placeholder || 'Поиск мастера по ФИО...',
      createLabel: 'Создать мастера',
      load: function () {
        return DB.masters.all().then(function (ms) {
          return ms.map(function (m) {
            return {
              id: m.id, label: m.fio,
              sub: [m.phone, m.email].filter(Boolean).join(' · '), row: m
            };
          });
        });
      },
      create: opts.noCreate ? null : function (q) { return MastersView.openForm(null, { fio: q }); },
      onChange: opts.onChange
    });
  }

  function client(host, opts) {
    opts = opts || {};
    return mount(host, {
      value: opts.value,
      placeholder: 'Поиск клиента: ФИО или телефон...',
      createLabel: 'Создать клиента',
      load: function () {
        return DB.clients.all().then(function (cs) {
          return cs.map(function (c) {
            return {
              id: c.id, label: c.title || c.fio,
              sub: [c.email, c.info].filter(Boolean).join(' · '), row: c
            };
          });
        });
      },
      create: function (q) { return ClientsView.openForm(null, { fio: q }); },
      onChange: opts.onChange
    });
  }

  return { mount: mount, workshop: workshop, master: master, client: client };
})();
