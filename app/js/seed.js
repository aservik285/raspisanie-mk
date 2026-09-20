/*
 * Начальное наполнение: список МК и шаблон недели из задания.
 * Запускается один раз — только если база пуста (см. main.js).
 * Количество мест проставлено ориентировочно, стоимость не заполнена — уточнить в карточках МК.
 */
var Seed = (function () {

  var WORKSHOPS = [
    { key: 'free', name: 'Свободная мастерская', seats: 6 },
    { key: 'kids_meet', name: 'Творческие посиделки (дети)', seats: 8 },
    { key: 'meet', name: 'Творческие посиделки', seats: 8 },
    { key: 'author', name: 'Авторский МК', seats: null, is_composite: true },
    { key: 'chubriki', name: 'МК по Чубрикам', seats: 6 },
    { key: 'legs', name: 'МК На тоненьких ножках', seats: 6 },
    { key: 'wood', name: 'МК Деревянная вышивка', seats: 6 },
    { key: 'macrame', name: 'МК по макраме', seats: 6 },
    { key: 'crochet_kids', name: 'Курс вязания крючком (дети)', seats: 8 },
    { key: 'crochet_adult', name: 'Курс вязания крючком (взрослые)', seats: 8 },
    { key: 'beads', name: 'МК по бисеру', seats: 6 },
    { key: 'gypsum', name: 'МК по гипсу или интерьерной композиции', seats: 6 },
    { key: 'ceramics', name: 'МК по керамике', seats: 6 },
    { key: 'temp', name: 'Временный МК месяца', seats: 6 }
  ];

  var PARTS = { author: ['chubriki', 'legs', 'wood', 'macrame'] };

  /* weekday: 1 = Пн ... 7 = Вс. Вторник — выходной, слотов нет. */
  var SLOTS = [
    [1, '13:00', '15:00', 'free'],
    [1, '15:00', '17:00', 'kids_meet'],
    [1, '17:30', '20:00', 'author'],

    [3, '13:00', '17:00', 'free'],
    [3, '17:30', '19:00', 'crochet_kids'],

    [4, '16:00', '18:00', 'free'],
    [4, '18:00', '20:00', 'author'],

    [5, '13:00', '15:00', 'free'],
    [5, '15:30', '17:00', 'beads'],
    [5, '17:30', '19:00', 'crochet_adult'],

    [6, '14:00', '16:00', 'gypsum'],
    [6, '16:00', '17:30', 'ceramics'],
    [6, '18:30', '20:00', 'temp'],
    [6, '20:30', '22:30', 'meet'],

    [7, '14:00', '15:00', 'ceramics'],
    [7, '16:00', '19:00', 'author'],
    [7, '20:00', '22:00', 'free']
  ];

  function run() {
    var st = Store.get();
    var idByKey = {};
    var rows = WORKSHOPS.map(function (w) {
      var id = U.uid();
      idByKey[w.key] = id;
      return {
        id: id, name: w.name, url: '', seats: w.seats === undefined ? null : w.seats,
        price: null, master_id: null, info: '', is_composite: !!w.is_composite, archived: false
      };
    });

    return st.insertMany('workshops', rows).then(function () {
      var links = [];
      Object.keys(PARTS).forEach(function (k) {
        PARTS[k].forEach(function (childKey, i) {
          links.push({ composite_id: idByKey[k], child_id: idByKey[childKey], sort: i });
        });
      });
      return st.insertMany('workshop_parts', links);
    }).then(function () {
      return st.insertMany('template_slots', SLOTS.map(function (s) {
        return {
          weekday: s[0], time_start: s[1], time_end: s[2],
          workshop_id: idByKey[s[3]], seats_override: null, note: ''
        };
      }));
    });
  }

  return { run: run };
})();
