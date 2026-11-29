(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FCChartData = factory();
})(globalThis, function () {
  'use strict';

  // Tab-separated spreadsheet pastes and RFC 4180 CSV files share the same parser.
  function parse(source) {
    if (typeof source !== 'string' || source.length > 2_000_000) throw new Error('fileSize');
    source = source.replace(/^\uFEFF/, '');
    const start = source.split(/\r?\n/, 1)[0] || '';
    const delimiter = start.includes('\t') ? '\t' : ',';
    const rows = [];
    let row = [], cell = '', quoted = false;
    const append = () => {
      row.push(cell.trim());
      cell = '';
      if (row.length > 80) throw new Error('tooManyColumns');
    };
    const end = () => {
      append();
      if (row.some(Boolean)) rows.push(row);
      row = [];
      if (rows.length > 501) throw new Error('tooManyRows');
    };
    for (let i = 0; i < source.length; i++) {
      const char = source[i];
      if (char === '"') {
        if (quoted && source[i + 1] === '"') { cell += '"'; i++; }
        else if (quoted || !cell) quoted = !quoted;
        else cell += char;
      } else if (quoted) cell += char;
      else if (char === delimiter) append();
      else if (char === '\n' || char === '\r') {
        if (char === '\r' && source[i + 1] === '\n') i++;
        end();
      } else cell += char;
    }
    if (quoted) throw new Error('badCsv');
    if (row.length || cell) end();
    return rows;
  }

  return { parse };
});
