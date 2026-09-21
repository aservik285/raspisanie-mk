/*
 * Генератор QR-кодов (byte-режим, уровень коррекции M, версии 1–10).
 *
 * Свой код, а не картинка со стороннего сервиса: печать не должна зависеть
 * от интернета, а ссылки на МК — уходить в чужую статистику.
 * Версии до 10-й хватает с запасом: это 213 байт, а адрес страницы МК втрое короче.
 *
 * QR.svg(text, opts) -> строка <svg> (векторная, печатается чётко в любом размере)
 * QR.matrix(text)    -> массив массивов true/false, для проверок
 */
var QR = (function () {

  /* ---------- Арифметика GF(256): нужна для кодов Рида — Соломона ---------- */

  var EXP = new Array(512), LOG = new Array(256);
  (function () {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;      // примитивный многочлен x^8+x^4+x^3+x^2+1
    }
    for (var j = 255; j < 512; j++) EXP[j] = EXP[j - 255];
  })();

  function mul(a, b) { return (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]]; }

  /* Порождающий многочлен для n проверочных байт */
  function genPoly(n) {
    var g = [1];
    for (var i = 0; i < n; i++) {
      var next = [];
      for (var k = 0; k <= g.length; k++) next.push(0);
      for (var j = 0; j < g.length; j++) {
        next[j] ^= g[j];
        next[j + 1] ^= mul(g[j], EXP[i]);
      }
      g = next;
    }
    return g;
  }

  function rsRemainder(data, ecLen) {
    var g = genPoly(ecLen), res = [];
    for (var i = 0; i < ecLen; i++) res.push(0);
    for (var d = 0; d < data.length; d++) {
      var factor = data[d] ^ res[0];
      res.shift();
      res.push(0);
      if (factor !== 0) {
        for (var j = 0; j < ecLen; j++) res[j] ^= mul(g[j + 1], factor);
      }
    }
    return res;
  }

  /* ---------- Таблицы версий (только уровень коррекции M) ---------- */

  /* [всего кодовых слов, проверочных на блок, [блоков, данных в блоке], ...] */
  var VERSIONS = {
    1: { total: 26, ec: 10, groups: [[1, 16]] },
    2: { total: 44, ec: 16, groups: [[1, 28]] },
    3: { total: 70, ec: 26, groups: [[1, 44]] },
    4: { total: 100, ec: 18, groups: [[2, 32]] },
    5: { total: 134, ec: 24, groups: [[2, 43]] },
    6: { total: 172, ec: 16, groups: [[4, 27]] },
    7: { total: 196, ec: 18, groups: [[4, 31]] },
    8: { total: 242, ec: 22, groups: [[2, 38], [2, 39]] },
    9: { total: 292, ec: 22, groups: [[3, 36], [2, 37]] },
    10: { total: 346, ec: 26, groups: [[4, 43], [1, 44]] }
  };

  var ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30],
    6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50]
  };

  function dataCapacity(v) {
    var info = VERSIONS[v], cw = 0;
    info.groups.forEach(function (g) { cw += g[0] * g[1]; });
    var header = v < 10 ? 12 : 20;              // 4 бита режима + счётчик длины
    return cw - Math.ceil(header / 8);
  }

  function pickVersion(len) {
    for (var v = 1; v <= 10; v++) if (dataCapacity(v) >= len) return v;
    throw new Error('Ссылка слишком длинная для QR-кода (максимум ' + dataCapacity(10) + ' символов)');
  }

  /* ---------- Данные -> кодовые слова ---------- */

  function toBytes(text) {
    var utf8 = unescape(encodeURIComponent(text));   // текст -> байты UTF-8
    var out = [];
    for (var i = 0; i < utf8.length; i++) out.push(utf8.charCodeAt(i) & 0xff);
    return out;
  }

  function buildCodewords(bytes, version) {
    var info = VERSIONS[version];
    var bits = [];
    function put(value, len) {
      for (var i = len - 1; i >= 0; i--) bits.push((value >> i) & 1);
    }

    put(4, 4);                                   // режим: байты
    put(bytes.length, version < 10 ? 8 : 16);    // длина
    bytes.forEach(function (b) { put(b, 8); });

    var dataCW = 0;
    info.groups.forEach(function (g) { dataCW += g[0] * g[1]; });
    var capacityBits = dataCW * 8;

    for (var t = 0; t < 4 && bits.length < capacityBits; t++) bits.push(0);   // терминатор
    while (bits.length % 8 !== 0) bits.push(0);

    var words = [];
    for (var i = 0; i < bits.length; i += 8) {
      var b = 0;
      for (var j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      words.push(b);
    }
    var pad = [0xec, 0x11], p = 0;
    while (words.length < dataCW) words.push(pad[p++ % 2]);

    /* разбивка на блоки, проверочные байты и чередование */
    var blocks = [], ecBlocks = [], pos = 0;
    info.groups.forEach(function (g) {
      for (var b = 0; b < g[0]; b++) {
        var chunk = words.slice(pos, pos + g[1]);
        pos += g[1];
        blocks.push(chunk);
        ecBlocks.push(rsRemainder(chunk, info.ec));
      }
    });

    var result = [], maxData = 0;
    blocks.forEach(function (b) { maxData = Math.max(maxData, b.length); });
    for (var i2 = 0; i2 < maxData; i2++) {
      blocks.forEach(function (b) { if (i2 < b.length) result.push(b[i2]); });
    }
    for (var i3 = 0; i3 < info.ec; i3++) {
      ecBlocks.forEach(function (b) { result.push(b[i3]); });
    }
    return result;
  }

  /* ---------- Служебные поля ---------- */

  function bchFormat(data) {           // BCH(15,5), многочлен 0x537
    var d = data << 10;
    for (var i = 4; i >= 0; i--) {
      if (d & (1 << (i + 10))) d ^= 0x537 << i;
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function bchVersion(version) {       // BCH(18,6), многочлен 0x1f25
    var d = version << 12;
    for (var i = 5; i >= 0; i--) {
      if (d & (1 << (i + 12))) d ^= 0x1f25 << i;
    }
    return (version << 12) | d;
  }

  /* ---------- Матрица ---------- */

  function emptyMatrix(size) {
    var m = [];
    for (var r = 0; r < size; r++) {
      m.push([]);
      for (var c = 0; c < size; c++) m[r].push(null);   // null = свободно
    }
    return m;
  }

  function placeFinder(m, row, col) {
    for (var r = -1; r <= 7; r++) {
      for (var c = -1; c <= 7; c++) {
        var rr = row + r, cc = col + c;
        if (rr < 0 || cc < 0 || rr >= m.length || cc >= m.length) continue;
        var on = (r >= 0 && r <= 6 && (c === 0 || c === 6)) ||
          (c >= 0 && c <= 6 && (r === 0 || r === 6)) ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4);
        m[rr][cc] = on ? 1 : 0;
      }
    }
  }

  function placeAlignment(m, version) {
    var pos = ALIGN[version], last = pos.length - 1;
    for (var i = 0; i < pos.length; i++) {
      for (var j = 0; j < pos.length; j++) {
        /* три угла заняты поисковыми узорами — там выравнивающих нет */
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
        var row = pos[i], col = pos[j];
        for (var r = -2; r <= 2; r++) {
          for (var c = -2; c <= 2; c++) {
            var on = Math.max(Math.abs(r), Math.abs(c)) !== 1;
            m[row + r][col + c] = on ? 1 : 0;
          }
        }
      }
    }
  }

  function reserveFormat(m) {
    var size = m.length;
    for (var i = 0; i < 9; i++) {
      if (m[8][i] === null) m[8][i] = 2;             // 2 = зарезервировано
      if (m[i][8] === null) m[i][8] = 2;
    }
    for (var j = 0; j < 8; j++) {
      if (m[8][size - 1 - j] === null) m[8][size - 1 - j] = 2;
      if (m[size - 1 - j][8] === null) m[size - 1 - j][8] = 2;
    }
  }

  function buildBase(version) {
    var size = version * 4 + 17;
    var m = emptyMatrix(size);

    placeFinder(m, 0, 0);
    placeFinder(m, 0, size - 7);
    placeFinder(m, size - 7, 0);

    for (var i = 8; i < size - 8; i++) {             // синхрополосы
      var on = i % 2 === 0 ? 1 : 0;
      if (m[6][i] === null) m[6][i] = on;
      if (m[i][6] === null) m[i][6] = on;
    }

    placeAlignment(m, version);
    m[size - 8][8] = 1;                              // тёмный модуль

    if (version >= 7) {                              // поле версии
      var vb = bchVersion(version);
      for (var k = 0; k < 18; k++) {
        var bit = (vb >> k) & 1;
        var r = Math.floor(k / 3), c = k % 3;
        m[r][size - 11 + c] = bit;
        m[size - 11 + c][r] = bit;
      }
    }

    reserveFormat(m);
    return m;
  }

  function placeData(m, words) {
    var size = m.length, bitIndex = 0;
    var total = words.length * 8;
    function bitAt(i) {
      return i < total ? (words[i >> 3] >> (7 - (i & 7))) & 1 : 0;
    }
    var col = size - 1, up = true;
    while (col > 0) {
      if (col === 6) col--;                          // столбец синхрополосы пропускаем
      for (var i = 0; i < size; i++) {
        var row = up ? size - 1 - i : i;
        for (var s = 0; s < 2; s++) {
          var c = col - s;
          if (m[row][c] !== null) continue;
          m[row][c] = bitAt(bitIndex++);
        }
      }
      up = !up;
      col -= 2;
    }
  }

  var MASKS = [
    function (r, c) { return (r + c) % 2 === 0; },
    function (r) { return r % 2 === 0; },
    function (r, c) { return c % 3 === 0; },
    function (r, c) { return (r + c) % 3 === 0; },
    function (r, c) { return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; },
    function (r, c) { return (r * c) % 2 + (r * c) % 3 === 0; },
    function (r, c) { return ((r * c) % 2 + (r * c) % 3) % 2 === 0; },
    function (r, c) { return ((r + c) % 2 + (r * c) % 3) % 2 === 0; }
  ];

  function isFunction(base, r, c) { return base[r][c] === 2 ? false : base[r][c] !== null; }

  function applyMask(base, data, maskIndex) {
    var size = base.length, out = [];
    for (var r = 0; r < size; r++) {
      out.push([]);
      for (var c = 0; c < size; c++) {
        var v = data[r][c];
        if (base[r][c] === null || base[r][c] === 2) {
          /* маскируются только информационные модули */
          if (base[r][c] === null && MASKS[maskIndex](r, c)) v = v ^ 1;
        }
        out[r].push(v);
      }
    }
    return out;
  }

  /*
   * Служебное поле пишется дважды: вертикально у левого верхнего угла
   * и горизонтально вдоль восьмой строки. Раскладка строго по стандарту —
   * ошибка здесь делает код нечитаемым, хотя внешне он выглядит правильным.
   */
  function putFormat(m, maskIndex) {
    var size = m.length;
    var bits = bchFormat((0 << 3) | maskIndex);      // 0 = уровень коррекции M

    for (var i = 0; i < 15; i++) {
      var bit = (bits >> i) & 1;

      if (i < 6) m[i][8] = bit;
      else if (i < 8) m[i + 1][8] = bit;
      else m[size - 15 + i][8] = bit;

      if (i < 8) m[8][size - 1 - i] = bit;
      else if (i === 8) m[8][7] = bit;
      else m[8][14 - i] = bit;
    }
    m[size - 8][8] = 1;                              // тёмный модуль
  }

  /* Штрафы по стандарту: чем меньше, тем «читаемее» код */
  function penalty(m) {
    var size = m.length, score = 0, r, c, run, i;

    for (r = 0; r < size; r++) {
      run = 1;
      for (c = 1; c < size; c++) {
        if (m[r][c] === m[r][c - 1]) { run++; }
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (c = 0; c < size; c++) {
      run = 1;
      for (r = 1; r < size; r++) {
        if (m[r][c] === m[r - 1][c]) { run++; }
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (r = 0; r < size - 1; r++) {
      for (c = 0; c < size - 1; c++) {
        var v = m[r][c];
        if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
      }
    }
    var pattern = [1, 0, 1, 1, 1, 0, 1];
    function hasPattern(get) {
      var count = 0;
      for (i = 0; i <= size - 7; i++) {
        var ok = true;
        for (var k = 0; k < 7; k++) if (get(i + k) !== pattern[k]) { ok = false; break; }
        if (!ok) continue;
        var before = true, after = true;
        for (var b = 1; b <= 4; b++) { if (i - b >= 0 && get(i - b) !== 0) { before = false; break; } }
        for (var a = 7; a <= 10; a++) { if (i + a < size && get(i + a) !== 0) { after = false; break; } }
        if (before || after) count++;
      }
      return count;
    }
    for (r = 0; r < size; r++) {
      score += 40 * hasPattern(function (x) { return m[r][x]; });
    }
    for (c = 0; c < size; c++) {
      score += 40 * hasPattern((function (cc) {
        return function (x) { return m[x][cc]; };
      })(c));
    }
    var dark = 0;
    for (r = 0; r < size; r++) for (c = 0; c < size; c++) dark += m[r][c];
    var percent = dark * 100 / (size * size);
    score += 10 * Math.floor(Math.abs(percent - 50) / 5);
    return score;
  }

  function matrix(text) {
    var bytes = toBytes(String(text));
    var version = pickVersion(bytes.length);
    var words = buildCodewords(bytes, version);

    var base = buildBase(version);
    var filled = [];
    for (var r = 0; r < base.length; r++) filled.push(base[r].slice());
    placeData(filled, words);

    var best = null, bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      var candidate = applyMask(base, filled, mask);
      putFormat(candidate, mask);
      var score = penalty(candidate);
      if (score < bestScore) { bestScore = score; best = candidate; }
    }
    return best.map(function (row) {
      return row.map(function (v) { return v === 1; });
    });
  }

  /* ---------- Отрисовка ---------- */

  /*
   * svg(text, { size: '18mm', margin: 2, title: '...' })
   * Модули собираются в один <path> — так картинка компактнее и чётко печатается.
   */
  function svg(text, opts) {
    opts = opts || {};
    var m = matrix(text);
    var n = m.length;
    var quiet = opts.margin === undefined ? 2 : opts.margin;
    var side = n + quiet * 2;
    var d = '';

    for (var r = 0; r < n; r++) {
      var c = 0;
      while (c < n) {
        if (!m[r][c]) { c++; continue; }
        var start = c;
        while (c < n && m[r][c]) c++;
        d += 'M' + (start + quiet) + ' ' + (r + quiet) + 'h' + (c - start) + 'v1h-' + (c - start) + 'z';
      }
    }

    var size = opts.size || '18mm';
    return '<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + side + ' ' + side + '" ' +
      'width="' + size + '" height="' + size + '" shape-rendering="crispEdges" role="img" ' +
      'aria-label="' + (opts.title ? String(opts.title).replace(/"/g, '') : 'QR-код') + '">' +
      '<rect width="' + side + '" height="' + side + '" fill="#fff"/>' +
      '<path d="' + d + '" fill="#000"/></svg>';
  }

  return { matrix: matrix, svg: svg, capacity: dataCapacity };
})();
