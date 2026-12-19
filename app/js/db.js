/*
 * Предметный слой: справочники, расписание, записи клиентов.
 * Работает поверх драйвера хранения (LocalStore или SupabaseStore) — см. Store.use().
 * Никакой работы с localStorage/сетью здесь нет, поэтому переезд на Supabase
 * не затрагивает ни этот файл, ни экраны.
 */

var Store = (function () {
  var drv = null;
  return {
    use: function (d) { drv = d; },
    get: function () {
      if (!drv) throw new Error('Драйвер хранения не выбран');
      return drv;
    }
  };
})();

var DB = (function () {

  function s() { return Store.get(); }

  /* ======================= Мастера ======================= */

  var masters = {
    all: function () {
      return s().list('masters', {}).then(function (r) { return r.sort(U.sortBy('fio')); });
    },
    get: function (id) { return id ? s().get('masters', id) : Promise.resolve(null); },

    /* Контроль дублей по ФИО */
    findDup: function (fio, exceptId) {
      var key = U.normKey(fio);
      if (!key) return Promise.resolve(null);
      return masters.all().then(function (rows) {
        return rows.filter(function (m) {
          return m.id !== exceptId && U.normKey(m.fio) === key;
        })[0] || null;
      });
    },

    save: function (data) {
      var row = {
        fio: String(data.fio || '').trim(),
        phone: String(data.phone || '').trim(),
        email: String(data.email || '').trim(),
        info: String(data.info || '').trim()
      };
      if (!row.fio) return Promise.reject(new Error('Укажите ФИО мастера'));
      return masters.findDup(row.fio, data.id).then(function (dup) {
        if (dup) throw new Error('Мастер «' + dup.fio + '» уже есть в списке');
        return data.id ? s().update('masters', data.id, row) : s().insert('masters', row);
      });
    },

    remove: function (id) {
      return s().list('workshops', { master_id: id }).then(function (ws) {
        if (ws.length) {
          throw new Error('Мастер указан в МК: ' + ws.map(function (w) { return w.name; }).join(', '));
        }
        return s().remove('masters', id);
      });
    }
  };

  /* ======================= Мастер-классы ======================= */

  var workshops = {
    all: function (opts) {
      opts = opts || {};
      return s().list('workshops', {}).then(function (rows) {
        if (!opts.withArchived) rows = rows.filter(function (w) { return !w.archived; });
        return rows.sort(U.sortBy('name'));
      });
    },
    get: function (id) { return id ? s().get('workshops', id) : Promise.resolve(null); },

    /* Контроль дублей по наименованию и по ссылке */
    findDup: function (name, url, exceptId) {
      var nk = U.normKey(name), uk = U.normUrl(url);
      return s().list('workshops', {}).then(function (rows) {
        var byName = null, byUrl = null;
        rows.forEach(function (w) {
          if (w.id === exceptId) return;
          if (nk && U.normKey(w.name) === nk) byName = byName || w;
          if (uk && U.normUrl(w.url) === uk) byUrl = byUrl || w;
        });
        if (byName) return { field: 'name', row: byName };
        if (byUrl) return { field: 'url', row: byUrl };
        return null;
      });
    },

    save: function (data) {
      var row = {
        name: String(data.name || '').trim(),
        url: String(data.url || '').trim(),
        seats: data.seats === '' || data.seats === null || data.seats === undefined ? null : Math.max(0, parseInt(data.seats, 10) || 0),
        price: data.price === '' || data.price === null || data.price === undefined ? null : (parseFloat(String(data.price).replace(',', '.')) || 0),
        master_id: data.master_id || null,
        info: String(data.info || '').trim(),
        is_composite: !!data.is_composite,
        archived: !!data.archived
      };
      if (!row.name) return Promise.reject(new Error('Укажите название МК'));
      return workshops.findDup(row.name, row.url, data.id).then(function (dup) {
        if (dup) {
          throw new Error(dup.field === 'name'
            ? 'МК с названием «' + dup.row.name + '» уже есть в списке'
            : 'Такая ссылка уже указана в МК «' + dup.row.name + '»');
        }
        var p = data.id ? s().update('workshops', data.id, row) : s().insert('workshops', row);
        return p.then(function (saved) {
          if (!data.parts) return saved;
          return workshops.setParts(saved.id, data.parts).then(function () { return saved; });
        });
      });
    },

    /* Состав составного МК: массив id вложенных МК в нужном порядке */
    setParts: function (compositeId, childIds) {
      return s().removeWhere('workshop_parts', { composite_id: compositeId }).then(function () {
        var rows = (childIds || []).map(function (cid, i) {
          return { composite_id: compositeId, child_id: cid, sort: i };
        });
        return rows.length ? s().insertMany('workshop_parts', rows) : null;
      });
    },

    parts: function (compositeId) {
      return s().list('workshop_parts', { composite_id: compositeId }).then(function (links) {
        links.sort(U.sortBy('sort'));
        if (!links.length) return [];
        return s().list('workshops', { id: links.map(function (l) { return l.child_id; }) })
          .then(function (ws) {
            var byId = {};
            ws.forEach(function (w) { byId[w.id] = w; });
            return links.map(function (l) { return byId[l.child_id]; })
              .filter(function (w) { return !!w; });
          });
      });
    },

    /* Состав сразу для нескольких составных МК: { compositeId: [workshop, ...] } */
    partsMap: function (compositeIds) {
      if (!compositeIds || !compositeIds.length) return Promise.resolve({});
      return s().list('workshop_parts', { composite_id: compositeIds }).then(function (links) {
        links.sort(U.sortBy('sort'));
        if (!links.length) return {};
        return s().list('workshops', { id: links.map(function (l) { return l.child_id; }) })
          .then(function (ws) {
            var byId = {}, out = {};
            ws.forEach(function (w) { byId[w.id] = w; });
            links.forEach(function (l) {
              if (!byId[l.child_id]) return;
              (out[l.composite_id] = out[l.composite_id] || []).push(byId[l.child_id]);
            });
            return out;
          });
      });
    },

    remove: function (id) {
      return Promise.all([
        s().list('events', { workshop_id: id }),
        s().list('template_slots', { workshop_id: id }),
        s().list('workshop_parts', { child_id: id }),
        s().list('requests', { workshop_id: id })
      ]).then(function (res) {
        if (res[0].length) throw new Error('МК стоит в расписании (' + res[0].length + ' зан.). Удалите занятия или пометьте МК архивным.');
        if (res[1].length) throw new Error('МК стоит в шаблоне недели. Сначала уберите его из шаблона.');
        if (res[2].length) throw new Error('МК входит в составной МК. Сначала уберите его из состава.');
        if (res[3].length) throw new Error('На МК есть заявки в планировании (' + res[3].length + '). Сначала разберите их.');
        return s().removeWhere('workshop_parts', { composite_id: id })
          .then(function () { return s().remove('workshops', id); });
      });
    }
  };

  /* ======================= Клиенты ======================= */

  function clientTitle(fio, phone) {
    var f = String(fio || '').trim(), p = String(phone || '').trim();
    return p ? f + ', ' + p : f;
  }

  var clients = {
    all: function () {
      return s().list('clients', {}).then(function (r) { return r.sort(U.sortBy('fio')); });
    },
    get: function (id) { return id ? s().get('clients', id) : Promise.resolve(null); },

    /* Контроль дублей по наименованию (ФИО + телефон) */
    findDup: function (fio, phone, exceptId) {
      var fk = U.normKey(fio), pk = U.normPhone(phone);
      if (!fk) return Promise.resolve(null);
      return clients.all().then(function (rows) {
        return rows.filter(function (c) {
          return c.id !== exceptId && U.normKey(c.fio) === fk && U.normPhone(c.phone) === pk;
        })[0] || null;
      });
    },

    save: function (data) {
      var row = {
        fio: String(data.fio || '').trim(),
        phone: String(data.phone || '').trim(),
        email: String(data.email || '').trim(),
        info: String(data.info || '').trim()
      };
      row.title = clientTitle(row.fio, row.phone);
      if (!row.fio) return Promise.reject(new Error('Укажите ФИО клиента'));
      return clients.findDup(row.fio, row.phone, data.id).then(function (dup) {
        if (dup) throw new Error('Клиент «' + dup.title + '» уже есть в списке');
        return data.id ? s().update('clients', data.id, row) : s().insert('clients', row);
      });
    },

    remove: function (id) {
      return Promise.all([
        s().list('bookings', { client_id: id }),
        s().list('requests', { client_id: id })
      ]).then(function (r) {
        if (r[0].length) throw new Error('У клиента есть записи на МК (' + r[0].length + '). Сначала удалите записи.');
        if (r[1].length) throw new Error('У клиента есть заявки в планировании (' + r[1].length + '). Сначала удалите заявки.');
        return s().remove('clients', id);
      });
    },

    title: clientTitle
  };

  /* ======================= Шаблон недели ======================= */

  var template = {
    all: function () {
      return s().list('template_slots', {}).then(function (rows) {
        return rows.sort(U.sortBy('weekday', 'time_start'));
      });
    },
    byWeekday: function (wd) {
      return s().list('template_slots', { weekday: wd }).then(function (rows) {
        return rows.sort(U.sortBy('time_start'));
      });
    },
    save: function (data) {
      var row = {
        weekday: parseInt(data.weekday, 10),
        time_start: U.normTime(data.time_start),
        time_end: U.normTime(data.time_end),
        workshop_id: data.workshop_id || null,
        seats_override: data.seats_override === '' || data.seats_override === null || data.seats_override === undefined
          ? null : Math.max(0, parseInt(data.seats_override, 10) || 0),
        note: String(data.note || '').trim()
      };
      if (!row.workshop_id) return Promise.reject(new Error('Выберите МК'));
      if (!row.time_start) return Promise.reject(new Error('Укажите время начала'));
      if (row.time_end && U.timeToMin(row.time_end) <= U.timeToMin(row.time_start)) {
        return Promise.reject(new Error('Время окончания должно быть больше времени начала'));
      }
      return data.id ? s().update('template_slots', data.id, row) : s().insert('template_slots', row);
    },
    remove: function (id) { return s().remove('template_slots', id); }
  };

  /* ======================= Занятия (расписание на даты) ======================= */

  var events = {
    forDates: function (dates) {
      return s().list('events', { date: dates }).then(function (rows) {
        return rows.sort(U.sortBy('date', 'time_start'));
      });
    },
    forWorkshop: function (workshopId) {
      return s().list('events', { workshop_id: workshopId });
    },
    get: function (id) { return s().get('events', id); },

    save: function (data) {
      var row = {
        date: data.date,
        time_start: U.normTime(data.time_start),
        time_end: U.normTime(data.time_end),
        workshop_id: data.workshop_id || null,
        composite_id: data.composite_id || null,
        template_slot_id: data.template_slot_id || null,
        seats_override: data.seats_override === '' || data.seats_override === null || data.seats_override === undefined
          ? null : Math.max(0, parseInt(data.seats_override, 10) || 0),
        status: data.status || 'planned',
        note: String(data.note || '').trim()
      };
      if (!row.date) return Promise.reject(new Error('Укажите дату'));
      if (!row.workshop_id) return Promise.reject(new Error('Выберите МК'));
      if (!row.time_start) return Promise.reject(new Error('Укажите время начала'));
      if (row.time_end && U.timeToMin(row.time_end) <= U.timeToMin(row.time_start)) {
        return Promise.reject(new Error('Время окончания должно быть больше времени начала'));
      }
      if (!data.id) return s().insert('events', row);

      /* При смене МК у занятия с записями места могут «схлопнуться» — предупреждаем */
      return s().get('events', data.id).then(function (old) {
        if (old && old.workshop_id !== row.workshop_id) {
          return bookings.forEvents([data.id]).then(function (bs) {
            if (bs.length) throw new Error('У занятия есть записи клиентов — сменить МК нельзя. Удалите записи или создайте отдельное занятие.');
            return s().update('events', data.id, row);
          });
        }
        return s().update('events', data.id, row);
      });
    },

    /* Перенос занятия на другую дату/время */
    move: function (id, date, timeStart, timeEnd) {
      var patch = { date: date, time_start: U.normTime(timeStart) };
      if (timeEnd !== undefined) patch.time_end = U.normTime(timeEnd);
      return s().update('events', id, patch);
    },

    setStatus: function (id, status) { return s().update('events', id, { status: status }); },

    remove: function (id) {
      return bookings.forEvents([id]).then(function (bs) {
        if (bs.length) throw new Error('На занятие записаны клиенты (' + bs.length + '). Сначала удалите записи.');
        return s().remove('events', id);
      });
    },

    removeForce: function (id) {
      return s().removeWhere('bookings', { event_id: id })
        .then(function () { return s().remove('events', id); });
    },

    /* Подстановка конкретного МК вместо составного (до первой записи клиента) */
    pickFromComposite: function (eventId, childId) {
      return s().get('events', eventId).then(function (ev) {
        if (!ev) throw new Error('Занятие не найдено');
        var compositeId = ev.composite_id || ev.workshop_id;
        return workshops.parts(compositeId).then(function (parts) {
          if (!parts.filter(function (p) { return p.id === childId; }).length) {
            throw new Error('Этот МК не входит в состав составного МК');
          }
          return bookings.forEvents([eventId]).then(function (bs) {
            if (bs.length) throw new Error('На занятие уже есть записи — сменить МК нельзя');
            return s().update('events', eventId, { workshop_id: childId, composite_id: compositeId });
          });
        });
      });
    },

    /* Вернуть занятие к составному МК */
    resetComposite: function (eventId) {
      return s().get('events', eventId).then(function (ev) {
        if (!ev || !ev.composite_id) return null;
        return bookings.forEvents([eventId]).then(function (bs) {
          if (bs.length) throw new Error('На занятие есть записи — вернуть составной МК нельзя');
          return s().update('events', eventId, { workshop_id: ev.composite_id, composite_id: null });
        });
      });
    }
  };

  /* ======================= Записи клиентов ======================= */

  var bookings = {
    forEvents: function (eventIds) {
      if (!eventIds || !eventIds.length) return Promise.resolve([]);
      return s().list('bookings', { event_id: eventIds });
    },
    forClient: function (clientId) { return s().list('bookings', { client_id: clientId }); },

    add: function (data) {
      var seats = Math.max(1, parseInt(data.seats, 10) || 1);
      return Promise.all([events.get(data.event_id), clients.get(data.client_id)])
        .then(function (r) {
          var ev = r[0], cl = r[1];
          if (!ev) throw new Error('Занятие не найдено');
          if (!cl) throw new Error('Выберите клиента');
          return workshops.get(ev.workshop_id).then(function (w) {
            if (w && w.is_composite) {
              throw new Error('Это составной МК. Сначала выберите конкретный МК из его состава — он встанет вместо составного.');
            }
            return bookings.forEvents([ev.id]).then(function (bs) {
              if (bs.filter(function (b) { return b.client_id === cl.id && b.id !== data.id; }).length) {
                throw new Error('Клиент «' + cl.title + '» уже записан на это занятие');
              }
              var cap = capacityOf(ev, w);
              if (cap !== null) {
                var busy = bs.reduce(function (n, b) {
                  return n + (b.id === data.id ? 0 : (b.seats || 1));
                }, 0);
                if (busy + seats > cap) {
                  throw new Error('Не хватает мест: свободно ' + Math.max(0, cap - busy) + ' из ' + cap);
                }
              }
              var row = {
                event_id: ev.id, client_id: cl.id, seats: seats,
                info: String(data.info || '').trim()
              };
              return data.id ? s().update('bookings', data.id, row) : s().insert('bookings', row);
            });
          });
        });
    },

    remove: function (id) { return s().remove('bookings', id); }
  };

  /* ======================= Заявки (планирование МК) ======================= */

  /*
   * Заявка — клиент хочет на МК, но дата ещё не выбрана: либо он сам её не знает,
   * либо МК ещё не стоит в расписании. Заявка живёт на экране «Планирование МК»,
   * пока её не превратят в запись на конкретное занятие — тогда status = 'booked',
   * заявка уходит из планирования и остаётся в истории клиента.
   */
  var OPEN = 'open';

  var requests = {
    all: function (opts) {
      opts = opts || {};
      var where = {};
      if (opts.status) where.status = opts.status;
      return s().list('requests', where).then(function (rows) {
        return rows.sort(U.sortBy('created_at'));
      });
    },
    open: function () { return requests.all({ status: OPEN }); },
    get: function (id) { return id ? s().get('requests', id) : Promise.resolve(null); },
    forClient: function (clientId) { return s().list('requests', { client_id: clientId }); },
    forWorkshop: function (workshopId) { return s().list('requests', { workshop_id: workshopId }); },

    save: function (data) {
      var row = {
        client_id: data.client_id || null,
        workshop_id: data.workshop_id || null,
        seats: Math.max(1, parseInt(data.seats, 10) || 1),
        info: String(data.info || '').trim(),
        urgent: !!data.urgent,
        status: data.status || OPEN,
        called_at: data.called_at || '',
        call_note: String(data.call_note || '').trim(),
        event_id: data.event_id || null
      };
      if (!row.client_id) return Promise.reject(new Error('Выберите клиента'));
      if (!row.workshop_id) return Promise.reject(new Error('Выберите МК'));
      /* на один МК у клиента одна открытая заявка — иначе в обзвоне он задвоится */
      return s().list('requests', { client_id: row.client_id, workshop_id: row.workshop_id })
        .then(function (rows) {
          var dup = rows.filter(function (q) {
            return q.id !== data.id && q.status === OPEN;
          })[0];
          if (dup && row.status === OPEN) {
            throw new Error('Заявка этого клиента на этот МК уже есть в планировании');
          }
          return data.id ? s().update('requests', data.id, row) : s().insert('requests', row);
        });
    },

    /* Обзвонили, но записать не удалось: заявка остаётся и помечается срочной */
    markRetry: function (id, note) {
      return s().update('requests', id, {
        urgent: true, called_at: U.today(),
        call_note: note === undefined || note === null ? '' : String(note).trim()
      });
    },
    clearUrgent: function (id) { return s().update('requests', id, { urgent: false }); },
    setUrgent: function (id, on) { return s().update('requests', id, { urgent: !!on }); },

    remove: function (id) { return s().remove('requests', id); }
  };

  /* ======================= Планирование: заявка -> занятие ======================= */

  /* Занятия этой даты, пересекающиеся по времени с интервалом [start, end) */
  function overlapping(date, timeStart, timeEnd) {
    var a1 = U.timeToMin(timeStart);
    var a2 = timeEnd ? U.timeToMin(timeEnd) : a1 + 1;   // без окончания считаем засечкой
    return s().list('events', { date: date }).then(function (evs) {
      return evs.filter(function (e) {
        if (e.status === 'cancelled') return false;     // отменённое занятие место не занимает
        var b1 = U.timeToMin(e.time_start);
        var b2 = e.time_end ? U.timeToMin(e.time_end) : b1 + 1;
        return a1 < b2 && b1 < a2;
      }).sort(U.sortBy('time_start'));
    });
  }

  /*
   * Что будет, если поставить МК на эту дату и время:
   *   { kind: 'exists',   event }   — занятие с этим МК уже стоит, можно записывать;
   *   { kind: 'create' }            — время свободно, занятие надо создать;
   *   { kind: 'conflict', others }  — время занято другим МК; у каждого в others
   *                                   видно, сколько на нём записей и можно ли его подвинуть.
   */
  function planSlot(workshopId, date, timeStart, timeEnd) {
    if (!date) return Promise.reject(new Error('Укажите дату'));
    if (!timeStart) return Promise.reject(new Error('Укажите время начала'));
    return overlapping(date, timeStart, timeEnd).then(function (evs) {
      var mine = evs.filter(function (e) {
        return e.workshop_id === workshopId || e.composite_id === workshopId;
      });
      if (mine.length) return { kind: 'exists', event: mine[0], others: [] };
      if (!evs.length) return { kind: 'create', event: null, others: [] };
      return Promise.all([
        bookings.forEvents(evs.map(function (e) { return e.id; })),
        s().list('workshops', { id: evs.map(function (e) { return e.workshop_id; }) })
      ]).then(function (r) {
        var busy = {}, nameById = {};
        r[0].forEach(function (b) { busy[b.event_id] = (busy[b.event_id] || 0) + (b.seats || 1); });
        r[1].forEach(function (w) { nameById[w.id] = w.name; });
        return {
          kind: 'conflict', event: null,
          others: evs.map(function (e) {
            return {
              ev: e, name: nameById[e.workshop_id] || '— МК удалён —',
              taken: busy[e.id] || 0, movable: !busy[e.id]
            };
          })
        };
      });
    });
  }

  /*
   * Подвинуть занятие, которое мешает. Разрешено только пока на нём нет записей:
   * иначе клиенты, уже записанные на прежнее время, остались бы не у дел.
   */
  function moveBlocking(eventId, date, timeStart, timeEnd) {
    return bookings.forEvents([eventId]).then(function (bs) {
      if (bs.length) {
        var seats = bs.reduce(function (n, b) { return n + (b.seats || 1); }, 0);
        throw new Error('На это занятие уже записаны клиенты (' + bs.length + ' ' +
          U.plural(bs.length, 'запись', 'записи', 'записей') + ', ' + seats + ' ' +
          U.plural(seats, 'место', 'места', 'мест') +
          '). Перенести его нельзя — выберите для нового МК другое время.');
      }
      return events.move(eventId, date, timeStart, timeEnd);
    });
  }

  /* Заявка становится записью на занятие и уходит из планирования */
  function bookRequest(requestId, eventId) {
    return requests.get(requestId).then(function (req) {
      if (!req) throw new Error('Заявка не найдена');
      if (req.status !== OPEN) throw new Error('Эта заявка уже обработана');
      return bookings.add({
        event_id: eventId, client_id: req.client_id,
        seats: req.seats, info: req.info
      }).then(function () {
        return s().update('requests', requestId, {
          status: 'booked', event_id: eventId, urgent: false, called_at: U.today()
        });
      });
    });
  }

  /*
   * Картина планирования: открытые заявки, сгруппированные по МК.
   * Группы идут по убыванию числа заявок — сверху то, что ближе всего к набору.
   */
  function planningBoard() {
    return Promise.all([
      requests.open(),
      s().list('clients', {}),
      s().list('workshops', {})
    ]).then(function (r) {
      var clById = {}, wsById = {};
      r[1].forEach(function (c) { clById[c.id] = c; });
      r[2].forEach(function (w) { wsById[w.id] = w; });

      var byWs = {};
      r[0].forEach(function (req) {
        var g = byWs[req.workshop_id];
        if (!g) {
          g = byWs[req.workshop_id] = {
            workshop_id: req.workshop_id,
            workshop: wsById[req.workshop_id] || null,
            items: [], seats: 0, urgent: 0
          };
        }
        g.items.push({ req: req, client: clById[req.client_id] || null });
        g.seats += req.seats || 1;
        if (req.urgent) g.urgent++;
      });

      var groups = Object.keys(byWs).map(function (k) {
        var g = byWs[k];
        var w = g.workshop;
        g.capacity = w && w.seats !== null && w.seats !== undefined ? w.seats : null;
        /* заявок хватает на полную группу — пора ставить дату */
        g.ready = g.capacity !== null && g.seats >= g.capacity;
        g.need = g.capacity === null ? null : Math.max(0, g.capacity - g.seats);
        g.items.sort(function (a, b) {
          if (!!a.req.urgent !== !!b.req.urgent) return a.req.urgent ? -1 : 1;  // срочные сверху
          return String(a.req.created_at).localeCompare(String(b.req.created_at));
        });
        return g;
      }).sort(function (a, b) {
        if (b.items.length !== a.items.length) return b.items.length - a.items.length;
        return (a.workshop ? a.workshop.name : '')
          .localeCompare(b.workshop ? b.workshop.name : '', 'ru');
      });

      return {
        groups: groups,
        total: r[0].length,
        urgent: r[0].filter(function (q) { return q.urgent; }).length
      };
    });
  }

  /* ======================= Настройки (подпись студии и т.п.) ======================= */

  var settings = {
    get: function (key, def) {
      return s().list('settings', { key: key }).then(function (rows) {
        return rows.length && rows[0].value !== undefined && rows[0].value !== null ? rows[0].value : def;
      });
    },
    set: function (key, value) {
      return s().list('settings', { key: key }).then(function (rows) {
        return rows.length
          ? s().update('settings', rows[0].id, { value: value })
          : s().insert('settings', { key: key, value: value });
      });
    }
  };

  /* Мест всего на занятии: переопределение занятия -> вместимость МК -> не задано */
  function capacityOf(ev, workshop) {
    if (ev && ev.seats_override !== null && ev.seats_override !== undefined) return ev.seats_override;
    if (workshop && workshop.seats !== null && workshop.seats !== undefined) return workshop.seats;
    return null;
  }

  /* ======================= Сборка недели для экрана ======================= */

  /*
   * Возвращает { monday, dates, days: [{date, weekday, events: [...]}] }
   * где каждое занятие дополнено: workshop, composite, master, parts,
   * bookings (с клиентами), capacity, taken, free.
   */
  function loadWeek(mondayISO) {
    var dates = U.weekDates(mondayISO);
    var ctx = { dates: dates };
    return events.forDates(dates)
      .then(function (evs) {
        ctx.events = evs;
        var ids = evs.map(function (e) { return e.id; });
        return Promise.all([
          s().list('workshops', {}),
          s().list('masters', {}),
          bookings.forEvents(ids),
          s().list('clients', {})
        ]);
      })
      .then(function (r) {
        var wsById = {}, mById = {}, clById = {};
        r[0].forEach(function (w) { wsById[w.id] = w; });
        r[1].forEach(function (m) { mById[m.id] = m; });
        r[3].forEach(function (c) { clById[c.id] = c; });
        ctx.wsById = wsById; ctx.mById = mById; ctx.clById = clById;
        ctx.bookings = r[2];

        var compIds = [];
        ctx.events.forEach(function (e) {
          var w = wsById[e.workshop_id];
          if (w && w.is_composite) compIds.push(w.id);
        });
        return workshops.partsMap(compIds);
      })
      .then(function (partsMap) {
        var byEvent = {};
        ctx.bookings.forEach(function (b) {
          (byEvent[b.event_id] = byEvent[b.event_id] || []).push(
            Object.assign({}, b, { client: ctx.clById[b.client_id] || null })
          );
        });

        var days = ctx.dates.map(function (d) {
          var list = ctx.events.filter(function (e) { return e.date === d; })
            .sort(U.sortBy(function (e) { return U.timeToMin(e.time_start); }));

          return {
            date: d,
            weekday: U.weekday(d),
            events: list.map(function (e) {
              var w = ctx.wsById[e.workshop_id] || null;
              var bs = (byEvent[e.id] || []).sort(U.sortBy(function (b) {
                return b.client ? b.client.fio : '';
              }));
              var cap = capacityOf(e, w);
              var taken = bs.reduce(function (n, b) { return n + (b.seats || 1); }, 0);
              return {
                ev: e,
                workshop: w,
                isComposite: !!(w && w.is_composite),
                parts: w && w.is_composite ? (partsMap[w.id] || []) : [],
                composite: e.composite_id ? (ctx.wsById[e.composite_id] || null) : null,
                master: w && w.master_id ? (ctx.mById[w.master_id] || null) : null,
                bookings: bs,
                capacity: cap,
                taken: taken,
                free: cap === null ? null : Math.max(0, cap - taken)
              };
            })
          };
        });
        return { monday: mondayISO, dates: ctx.dates, days: days };
      });
  }

  /* ======================= Заполнение недели по шаблону ======================= */

  /*
   * Анализ: что появится и где уже есть занятия.
   * -> { toCreate: [{date, slot}], busyDates: [{date, events, bookings}], total }
   */
  function planWeekFill(mondayISO) {
    var dates = U.weekDates(mondayISO);
    return Promise.all([template.all(), events.forDates(dates)])
      .then(function (r) {
        var slots = r[0], evs = r[1];
        return bookings.forEvents(evs.map(function (e) { return e.id; })).then(function (bs) {
          var bookedByEvent = {};
          bs.forEach(function (b) { bookedByEvent[b.event_id] = (bookedByEvent[b.event_id] || 0) + 1; });

          var toCreate = [], busy = {};
          dates.forEach(function (d) {
            var wd = U.weekday(d);
            var dayEvents = evs.filter(function (e) { return e.date === d; });
            if (dayEvents.length) {
              busy[d] = {
                date: d,
                events: dayEvents.length,
                bookings: dayEvents.reduce(function (n, e) { return n + (bookedByEvent[e.id] || 0); }, 0)
              };
            }
            slots.filter(function (sl) { return sl.weekday === wd; }).forEach(function (sl) {
              var exists = dayEvents.some(function (e) {
                return e.template_slot_id === sl.id ||
                  (e.time_start === sl.time_start &&
                    (e.workshop_id === sl.workshop_id || e.composite_id === sl.workshop_id));
              });
              if (!exists) toCreate.push({ date: d, slot: sl });
            });
          });

          var busyList = Object.keys(busy).sort().map(function (k) { return busy[k]; });
          var busyDates = {};
          busyList.forEach(function (b) { busyDates[b.date] = true; });
          return {
            monday: mondayISO,
            toCreate: toCreate,
            toCreateFree: toCreate.filter(function (c) { return !busyDates[c.date]; }),
            busyDates: busyList,
            hasTemplate: slots.length > 0
          };
        });
      });
  }

  /* mode: 'add' — дополнить недостающими во все дни; 'skip' — пропустить дни, где уже есть занятия */
  function fillWeek(mondayISO, mode) {
    return planWeekFill(mondayISO).then(function (plan) {
      var list = mode === 'skip' ? plan.toCreateFree : plan.toCreate;
      if (!list.length) return { created: 0 };
      var rows = list.map(function (c) {
        return {
          date: c.date,
          time_start: c.slot.time_start,
          time_end: c.slot.time_end,
          workshop_id: c.slot.workshop_id,
          composite_id: null,
          template_slot_id: c.slot.id,
          seats_override: c.slot.seats_override,
          status: 'planned',
          note: c.slot.note || ''
        };
      });
      return s().insertMany('events', rows).then(function () { return { created: rows.length }; });
    });
  }

  /* Очистка недели (занятия без записей; с записями — только принудительно) */
  function clearWeek(mondayISO, force) {
    var dates = U.weekDates(mondayISO);
    return events.forDates(dates).then(function (evs) {
      var ids = evs.map(function (e) { return e.id; });
      return bookings.forEvents(ids).then(function (bs) {
        var withBooking = {};
        bs.forEach(function (b) { withBooking[b.event_id] = true; });
        var targets = force ? evs : evs.filter(function (e) { return !withBooking[e.id]; });
        return targets.reduce(function (p, e) {
          return p.then(function () {
            return s().removeWhere('bookings', { event_id: e.id })
              .then(function () { return s().remove('events', e.id); });
          });
        }, Promise.resolve()).then(function () {
          return { removed: targets.length, kept: evs.length - targets.length };
        });
      });
    });
  }

  return {
    masters: masters, workshops: workshops, clients: clients,
    template: template, events: events, bookings: bookings, settings: settings,
    requests: requests,
    capacityOf: capacityOf, loadWeek: loadWeek,
    planWeekFill: planWeekFill, fillWeek: fillWeek, clearWeek: clearWeek,
    planningBoard: planningBoard, planSlot: planSlot,
    moveBlocking: moveBlocking, bookRequest: bookRequest, overlapping: overlapping
  };
})();
