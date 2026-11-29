(function (root) {
  'use strict';
  const M = root.FCChartModel;
  const pie = Object.keys(M.TYPES).filter((type) => M.TYPES[type][2] === 'pie');
  const strings = {
    en: { fileSize: 'The file exceeds the supported size.', tooManyColumns: 'Use up to 80 spreadsheet columns.',
      tooManyRows: 'Use up to 500 data rows.', badCsv: 'One of the quoted cells is unfinished.', invalid: 'Check the entered value.',
      copied: 'Style copied.', saved: 'Preset saved.', mapping: 'Map the columns before importing.',
      missing: 'The selection includes nonnumeric cells. They will be kept blank.', selectFile: 'Choose an image or paste a platform media URL.',
      noExtension: 'The configured extension is unavailable. The built-in chart is shown.', empty: 'Choose a compatible data file.' },
    zh: { fileSize: '文件超过支持的大小。', tooManyColumns: '表格最多支持 80 列。',
      tooManyRows: '数据最多支持 500 行。', badCsv: '有单元格的引号没有闭合。', invalid: '请检查输入。',
      copied: '已复制样式。', saved: '已保存预设。', mapping: '导入前请选择数据列。',
      missing: '选中的列包含非数字单元格，这些值将保留为空。', selectFile: '请选择图片或填写站内媒体链接。',
      noExtension: '扩展包当前不可用，正在显示官方图表。', empty: '请选择兼容的数据文件。' }
  };

  const zh = () => (root.MN_I18N?.getLang?.() || document.documentElement.lang || '').startsWith('zh');
  const L = (chinese, english) => zh() ? chinese : english;
  const msg = (key) => strings[zh() ? 'zh' : 'en'][key] || L('请检查输入。', 'Check the entered value.');
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const identifier = (event) => event.target.closest('[data-chart-reorder]');

  function button(label, act, title) {
    const element = el('button', 'fc-chart-button', label);
    element.type = 'button';
    if (title) { element.title = title; element.setAttribute('aria-label', title); }
    element.onclick = act;
    return element;
  }

  function select(choices, value) {
    const element = el('select');
    for (const [key, text] of choices) {
      const option = el('option', '', text);
      option.value = key;
      element.append(option);
    }
    element.value = value;
    return element;
  }

  function labelled(label, control, wide) {
    const container = el('label', 'fc-chart-field' + (wide ? ' wide' : ''));
    const text = el('span', '', label);
    control.setAttribute('aria-label', label);
    container.append(text, control);
    return container;
  }

  function fileText(file) {
    if (!file || file.size > 2_000_000) throw new Error('fileSize');
    return file.text();
  }

  function download(filename, data) {
    const href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = el('a');
    link.href = href;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  function imageFile(file) {
    if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 480000) return Promise.reject(new Error('fileSize'));
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => M.image(reader.result) ? resolve(reader.result) : reject(new Error('invalid'));
      reader.onerror = () => reject(new Error('invalid'));
      reader.readAsDataURL(file);
    });
  }

  function create({ read, write, applyToAll, renderableExtensions }) {
    const panel = el('aside', 'fc-chart-panel');
    panel.hidden = true;
    panel.setAttribute('aria-label', L('数据卡片设置', 'Data card settings'));
    panel.dataset.fcChartInteractive = '';
    const header = el('div', 'fc-chart-panel-head');
    const heading = el('strong', '', L('数据卡片', 'Data card'));
    const tabs = el('nav', 'fc-chart-panel-tabs');
    tabs.setAttribute('aria-label', L('设置分类', 'Settings sections'));
    const body = el('div', 'fc-chart-panel-body');
    const note = el('p', 'fc-chart-panel-note');
    note.setAttribute('role', 'status');
    let card, current = 'data', collapsed = false, angleFrame = 0, clipboard, moving, pendingStyle;
    const positionChanges = new MutationObserver(place);
    const fold = button('−', () => {
      collapsed = !collapsed;
      fold.textContent = collapsed ? '+' : '−';
      fold.setAttribute('aria-expanded', String(!collapsed));
      tabs.hidden = body.hidden = collapsed;
      place();
    }, L('折叠或展开', 'Collapse or expand'));
    fold.setAttribute('aria-expanded', 'true');
    header.append(heading, fold);
    panel.append(header, tabs, body, note);
    document.body.append(panel);

    function status(text) { note.textContent = text || ''; }

    function change(action, rebuild = false) {
      if (!card?.isConnected) return;
      const next = structuredClone(read(card));
      if (action(next) === false) return;
      write(card, M.normalize(next));
      if (rebuild) redraw();
      else updatePreview();
    }

    function get(model, path) { return path.split('.').reduce((node, key) => node?.[key], model); }
    function set(model, path, value) {
      const keys = path.split('.');
      const last = keys.pop();
      getGroup(model, keys)[last] = value;
    }
    function getGroup(model, keys) { return keys.reduce((node, key) => node[key], model); }
    const valueChoices = (list) => list.map((value) => [value, value]);
    const onOff = [['true', L('开启', 'On')], ['false', L('关闭', 'Off')]];
    const dashes = [['solid', L('实线', 'Solid')], ['dash', L('虚线', 'Dashed')], ['dot', L('点线', 'Dotted')]];
    const shapes = [['circle', L('圆形', 'Circle')], ['square', L('方形', 'Square')], ['diamond', L('菱形', 'Diamond')], ['triangle', L('三角形', 'Triangle')]];

    function field(model, path, label, options = {}) {
      const prior = get(model, path);
      const kind = options.kind || (typeof prior === 'number' ? 'number' : typeof prior === 'boolean' ? 'bool' : 'text');
      const input = options.choices ? select(options.choices, prior) : kind === 'bool' ? select(onOff, String(prior)) :
        el(kind === 'area' ? 'textarea' : 'input');
      if (!options.choices && kind !== 'bool') {
        if (kind !== 'area') input.type = ['number', 'range', 'date'].includes(kind) ? kind : 'text';
        input.value = prior ?? '';
        if (options.min !== undefined) input.min = options.min;
        if (options.max !== undefined) input.max = options.max;
        if (['number', 'range'].includes(kind)) input.step = options.step ?? (kind === 'range' ? 1 : 'any');
        else input.maxLength = options.maxLength || (kind === 'color' ? 80 : 600);
        if (options.placeholder) input.placeholder = options.placeholder;
      }
      if (kind === 'color') input.placeholder = options.placeholder || '#aabbcc / rgba(…)';
      const apply = () => {
        let value = input.value;
        if (kind === 'number' || kind === 'range') value = input.value === '' ? null : M.valueOf(value);
        if (kind === 'bool') value = value === 'true';
        if (kind === 'color' && value.trim() && !M.color(value)) { status(msg('invalid')); return; }
        status('');
        change((next) => set(next, path, value), options.redraw === true);
      };
      input.addEventListener(options.choices || options.redraw || ['bool', 'color', 'date'].includes(kind) ? 'change' : 'input', apply);
      return labelled(label, input, options.wide);
    }

    function fields(parent, title, content, open = true) {
      const section = el('details', 'fc-chart-settings-group');
      section.open = open;
      section.append(el('summary', '', title));
      const grid = el('div', 'fc-chart-config-grid');
      grid.append(...content);
      section.append(grid);
      parent.append(section);
      return grid;
    }

    function makeFileInput(label, accept, callback) {
      const input = el('input');
      input.type = 'file';
      input.accept = accept;
      input.onchange = async () => {
        const selected = card;
        try {
          const result = await callback(input.files[0], selected);
          if (typeof result === 'function' && selected === card && selected?.isConnected) change(result, true);
        } catch (err) { status(msg(err.message)); }
        input.value = '';
      };
      return labelled(label, input, true);
    }

    function place() {
      if (angleFrame || !card) return;
      angleFrame = requestAnimationFrame(() => {
        angleFrame = 0;
        if (!card?.isConnected) return open(null);
        if (innerWidth <= 680) return;
        const group = card.dataset.groupId;
        const groupSurface = group && !card.classList.contains('group-single') &&
          card.parentElement.closest('.grid-canvas')?.querySelector('.grid-group-bg[data-group-id="' + CSS.escape(group) + '"]');
        const bounds = (groupSurface || card).getBoundingClientRect();
        const width = panel.offsetWidth;
        const menu = document.querySelector('.editor-header')?.getBoundingClientRect().bottom || 46;
        const right = bounds.right + 12, left = bounds.left - width - 12;
        panel.style.left = Math.round(right + width < innerWidth - 8 ? right : left >= 8 ? left : Math.max(8, innerWidth - width - 10)) + 'px';
        panel.style.top = Math.round(Math.max(menu + 7, Math.min(bounds.top, innerHeight - panel.offsetHeight - 8))) + 'px';
      });
    }

    function moveRow(from, to) {
      if (from === to) return;
      change((next) => {
        const rows = next.dataset.rows;
        const i = rows.findIndex((row) => row.id === from), j = rows.findIndex((row) => row.id === to);
        if (i < 0 || j < 0) return false;
        rows.splice(j, 0, rows.splice(i, 1)[0]);
      }, true);
    }

    function updatePreview() {
      const preview = body.querySelector('[data-chart-data-preview]');
      if (!preview || !card) return;
      const model = read(card), format = (value) => M.formatNumber(value, model.layout);
      preview.textContent = model.dataset.series.map((series, i) => {
        const values = model.dataset.rows.map((row) => row.values[series.id]).filter(Number.isFinite);
        const sum = M.scaled(values);
        return (series.name || L('系列 ', 'Series ') + (i + 1)) + ' · ' +
          (values.length ? L('合计 ', 'Total ') + format(sum.scale * sum.units) : '—');
      }).join('   /   ');
    }

    function dataPanel(model) {
      const type = model.type;
      const multipleAxes = type === 'radar' && model.layout.range.mode === 'axis';
      const xy = ['scatter', 'bubble'].includes(type);
      const series = model.dataset.series;
      const top = el('div', 'fc-chart-row-actions');
      top.append(button(L('添加数据项', 'Add row'), () => change((next) => {
        if (next.dataset.rows.length >= 500) { status(msg('tooManyRows')); return false; }
        M.newItem(next, 'row', '');
      }, true)), button(L('添加系列', 'Add series'), () => change((next) => {
        if (next.dataset.series.length >= 16) { status(msg('tooManyColumns')); return false; }
        M.newItem(next, 'series', L('系列 ', 'Series ') + (next.dataset.series.length + 1));
      }, true)), button(L('按主系列排序', 'Sort by primary'), () => change((next) => {
        const key = next.dataset.primary;
        next.dataset.rows.sort((a, b) => (b.values[key] ?? -Infinity) - (a.values[key] ?? -Infinity));
      }, true)));
      body.append(top);
      const sets = series.map((set, index) => {
        const line = el('div', 'fc-chart-series');
        line.append(field(model, 'dataset.series.' + index + '.name', L('系列名称', 'Series name'), { kind: 'text' }),
          field(model, 'dataset.series.' + index + '.color', L('系列填充', 'Series fill'), { kind: 'color' }),
          field(model, 'dataset.series.' + index + '.border', L('系列描边', 'Series outline'), { kind: 'color' }));
        if (type === 'mixed') line.append(field(model, 'dataset.series.' + index + '.kind', L('系列图形', 'Series mark'), {
          choices: ['column', 'line', 'area'].map((key) => [key, root.FCCharts.labelOf(key)])
        }));
        if (series.length > 1) line.append(button('×', () => change((next) => { next.dataset.series.splice(index, 1); }, true),
          L('删除系列', 'Remove series')));
        return line;
      });
      sets.unshift(field(model, 'dataset.primary', L('主系列', 'Primary series'), {
        choices: series.map((set, i) => [set.id, set.name || L('系列 ', 'Series ') + (i + 1)])
      }));
      fields(body, L('数据系列', 'Series'), sets, series.length > 1);
      const wrap = el('div', 'fc-chart-data-scroll');
      const table = el('table', 'fc-chart-data-table');
      const headers = [L('顺序', 'Order'), L('名称', 'Name'), ...series.map((set, i) => set.name || L('系列 ', 'Series ') + (i + 1))];
      if (xy) headers.push('X');
      if (type === 'bubble') headers.push(L('大小', 'Size'));
      if (multipleAxes) headers.push(L('最小值', 'Min'), L('最大值', 'Max'), L('步长', 'Step'), L('权重', 'Weight'));
      headers.push(L('填充', 'Fill'), L('边框', 'Outline'), L('隐藏标签', 'Hide label'));
      if (pie.includes(type)) headers.push(L('突出', 'Highlight'), L('渐变终点', 'Gradient end'));
      headers.push(L('删除', 'Remove'));
      const thead = el('thead'), heading = el('tr');
      headers.forEach((name) => heading.append(el('th', '', name)));
      thead.append(heading);
      const tbody = el('tbody');
      function cell(tr, node) { const box = el('td'); box.append(node); tr.append(box); }
      function entry(tr, row, key, value, label, kind = 'text', seriesId) {
        const control = el('input');
        control.type = kind === 'color' ? 'text' : kind;
        control.setAttribute('aria-label', label + ' · ' + (row.label || row.slot + 1));
        if (kind === 'checkbox') control.checked = !!value;
        else control.value = value ?? '';
        if (kind === 'number') control.step = 'any';
        if (kind === 'color') { control.placeholder = 'Auto'; control.maxLength = 80; control.className = 'fc-chart-data-color'; }
        control.addEventListener(kind === 'color' || kind === 'checkbox' ? 'change' : 'input', () => {
          const raw = control.value;
          if (kind === 'color' && raw.trim() && !M.color(raw)) { status(msg('invalid')); return; }
          const value = kind === 'checkbox' ? control.checked : kind === 'number' ? M.valueOf(raw) : raw;
          change((next) => {
            const updated = next.dataset.rows.find((item) => item.id === row.id);
            if (!updated) return false;
            if (seriesId) updated.values[seriesId] = value;
            else updated[key] = value;
          });
        });
        cell(tr, control);
      }
      for (const [i, row] of model.dataset.rows.entries()) {
        const tr = el('tr');
        tr.dataset.chartRow = row.id;
        const drag = button('⠿', () => {}, L('拖动排序或按方向键', 'Drag to reorder or use arrow keys'));
        drag.dataset.chartReorder = row.id;
        drag.onkeydown = (event) => {
          const target = event.key === 'ArrowUp' ? model.dataset.rows[i - 1] : event.key === 'ArrowDown' ? model.dataset.rows[i + 1] : null;
          if (target) { event.preventDefault(); moveRow(row.id, target.id); body.querySelector('[data-chart-reorder="' + row.id + '"]')?.focus(); }
        };
        cell(tr, drag);
        entry(tr, row, 'label', row.label, L('名称', 'Name'));
        for (const [j, set] of series.entries()) entry(tr, row, 'values', row.values[set.id], set.name || L('系列 ', 'Series ') + (j + 1), 'number', set.id);
        if (xy) entry(tr, row, 'x', row.x, 'X', 'number');
        if (type === 'bubble') entry(tr, row, 'size', row.size, L('大小', 'Size'), 'number');
        if (multipleAxes) for (const [key, text] of [['min', 'Min'], ['max', 'Max'], ['step', 'Step'], ['weight', 'Weight']]) entry(tr, row, key, row[key], text, 'number');
        entry(tr, row, 'color', row.color, L('填充', 'Fill'), 'color');
        entry(tr, row, 'border', row.border, L('边框', 'Outline'), 'color');
        entry(tr, row, 'hideLabel', row.hideLabel, L('隐藏标签', 'Hide label'), 'checkbox');
        if (pie.includes(type)) {
          entry(tr, row, 'emphasized', row.emphasized, L('突出扇区', 'Highlight sector'), 'checkbox');
          entry(tr, row, 'gradientEnd', row.gradientEnd, L('渐变终点', 'Gradient end'), 'color');
        }
        cell(tr, button('×', () => change((next) => { next.dataset.rows = next.dataset.rows.filter((item) => item.id !== row.id); }, true), L('删除这一行', 'Remove row')));
        tbody.append(tr);
      }
      table.append(thead, tbody);
      wrap.append(table);
      body.append(wrap);
      const preview = el('p', 'fc-chart-data-preview');
      preview.dataset.chartDataPreview = '';
      body.append(preview);
      updatePreview();
      importPanel(model);
    }

    function importPanel(model) {
      const zone = fields(body, L('导入、导出与批量编辑', 'Import, export and bulk editing'), [], false);
      const paste = el('textarea');
      paste.rows = 4;
      paste.placeholder = L('粘贴 Excel、Google Sheets 或 CSV 内容', 'Paste cells from Excel, Google Sheets or CSV');
      const mapping = el('div', 'fc-chart-import-map');
      function mapBuffer(text) {
        const parsed = root.FCChartData.parse(text);
        if (parsed.length < 2) throw new Error('empty');
        mapping.replaceChildren();
        const header = parsed[0], rows = parsed.slice(1);
        const count = Math.max(header.length, ...rows.map((row) => row.length));
        const options = Array.from({ length: count }, (_, i) => [String(i), header[i] || L('列 ', 'Column ') + (i + 1)]);
        const none = [['', '—'], ...options];
        const label = select(options, '0'), x = select(none, ''), size = select(none, ''), values = select(options, '1');
        values.multiple = true;
        values.size = Math.min(4, count);
        Array.from(values.options).forEach((option, i) => { option.selected = i > 0 && i <= 16; });
        const append = select([['replace', L('替换数据集', 'Replace dataset')], ['append', L('追加行（按主系列）', 'Append rows to the primary series')]], 'replace');
        const examples = el('pre', '', parsed.slice(0, 4).map((row) => row.join('  ·  ')).join('\n'));
        const warning = el('p', 'fc-chart-panel-note');
        const refresh = () => {
          const candidates = Array.from(values.selectedOptions).map((option) => Number(option.value));
          warning.textContent = rows.some((row) => candidates.some((col) => row[col] && M.valueOf(row[col]) === null)) ? msg('missing') : '';
        };
        values.onchange = refresh;
        mapping.append(examples, labelled(L('名称列', 'Label column'), label), labelled(L('数值列，可多选', 'Value columns'), values),
          labelled(L('X 坐标列（可选）', 'X column (optional)'), x), labelled(L('气泡大小列（可选）', 'Bubble size column (optional)'), size),
          labelled(L('导入方式', 'Import method'), append), warning, button(L('应用数据映射', 'Apply mapping'), () => {
            const columns = Array.from(values.selectedOptions).map((option) => Number(option.value))
              .filter((index) => index !== Number(label.value) && String(index) !== x.value && String(index) !== size.value);
            if (!columns.length || columns.length > 16 || append.value === 'append' && columns.length !== 1) { status(msg('mapping')); return; }
            change((next) => {
              if (append.value === 'append' && rows.length + next.dataset.rows.length > 500) { status(msg('tooManyRows')); return false; }
              if (append.value === 'replace') next.dataset = { rows: [], series: [], nextSlot: 0, primary: null };
              const series = append.value === 'replace' ? columns.map((column) => M.newItem(next, 'series', header[column] || L('列 ', 'Column ') + (column + 1))) :
                [next.dataset.primary];
              for (const cells of rows) {
                M.newItem(next, 'row', cells[Number(label.value)] || '');
                const row = next.dataset.rows.at(-1);
                if (x.value !== '') row.x = M.valueOf(cells[Number(x.value)]);
                if (size.value !== '') row.size = M.valueOf(cells[Number(size.value)]);
                series.forEach((key, index) => { row.values[key] = M.valueOf(cells[columns[index]]); });
              }
              status('');
            }, true);
          }));
        refresh();
      }
      zone.append(labelled(L('粘贴表格', 'Paste table'), paste, true), button(L('预览和映射', 'Preview and map'), () => {
        try { mapBuffer(paste.value); } catch (err) { status(msg(err.message)); }
      }), makeFileInput('CSV', '.csv,.tsv,text/csv,text/tab-separated-values', async (file, active) => {
        const content = await fileText(file);
        if (card === active) { paste.value = content; mapBuffer(content); }
      }), makeFileInput(L('导入数据 JSON', 'Import data JSON'), '.json,application/json', async (file) => {
        const parsed = JSON.parse(await fileText(file));
        const data = parsed.dataset || parsed.statsConfig?.dataset || parsed;
        if (!Array.isArray(data?.rows) || !Array.isArray(data?.series) || !data.series.length) throw new Error('invalid');
        if (data.rows.length > 500 || data.series.length > 16) throw new Error('tooManyRows');
        return (next) => { next.dataset = data; };
      }), button(L('导出数据 JSON', 'Export data JSON'), () => download('fluidcanvas-chart-data.json', { version: M.SCHEMA, dataset: model.dataset })), mapping);
    }

    function appearancePanel(model) {
      const all = (definition) => definition.map(([path, ch, en, options]) => field(model, 'style.' + path, L(ch, en), options));
      const colors = (key, ch, en) => [key, ch, en, { kind: 'color' }];
      const pal = Object.entries(M.PALETTES).filter(([key]) => key !== 'legacy' || model.style.palette === 'legacy')
        .map(([key, entry]) => [key, entry[0]]);
      pal.push(['custom', L('个人配色', 'Custom palette')]);
      const colorGroup = fields(body, L('配色与背景', 'Palette and surface'), all([
        ['palette', '官方调色板', 'Palette', { choices: pal, redraw: true }],
        ['scheme', '颜色分配', 'Color mapping', { choices: [['auto', L('智能', 'Automatic')], ['categorical', L('分类', 'Categorical')],
          ['continuous', L('渐进', 'Sequential')], ['diverging', L('正负发散', 'Diverging')]] }],
        ['material', '材质', 'Material', { choices: valueChoices(M.materials) }], colors('background', '背景色', 'Background'),
        colors('backgroundEnd', '渐变终点', 'Background gradient end'), ['bgAlpha', '背景不透明度', 'Background opacity', { kind: 'range', min: 0, max: 1, step: .01 }],
        colors('border', '边框颜色', 'Border color'), ['borderWidth', '边框宽度', 'Border width'], ['borderStyle', '边框样式', 'Border style', { choices: valueChoices(['solid', 'dashed', 'dotted', 'double']) }],
        ['radius', '圆角', 'Radius'], colors('shadow', '图表框阴影颜色', 'Chart frame shadow'), ['shadowX', '阴影 X', 'Shadow X'],
        ['shadowY', '阴影 Y', 'Shadow Y'], ['shadowBlur', '阴影模糊', 'Shadow blur']
      ]));
      if (model.style.palette === 'legacy') colorGroup.append(button(L('切换到新版官方样式', 'Use the new official style'), () => change((next) => { next.style.palette = 'modern'; }, true)));
      const colorsText = el('textarea'); colorsText.rows = 2; colorsText.value = model.style.colors.join('\n');
      colorsText.placeholder = L('每行一个 HEX、RGB 或 RGBA', 'Enter one HEX, RGB or RGBA color per line');
      colorsText.onchange = () => {
        const colors = colorsText.value.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
        if (colors.some((entry) => !M.color(entry))) return status(msg('invalid'));
        change((next) => { next.style.palette = 'custom'; next.style.colors = colors; }, true);
      };
      colorGroup.append(labelled(L('自定义调色板', 'Custom palette'), colorsText, true), makeFileInput(L('背景图片', 'Background image'),
        'image/png,image/jpeg,image/webp,image/gif', async (file) => { const src = await imageFile(file); return (next) => { next.style.backgroundImage = src; }; }),
        button(L('移除背景图片', 'Remove background image'), () => change((next) => { next.style.backgroundImage = ''; }, true)));
      const singleMetric = ['metric', 'progress'].includes(model.type);
      if (!singleMetric) fields(body, L('填充、轮廓与节点', 'Fill, outline and points'), all([
        ['marks.fill', '显示填充', 'Show fill'], ['marks.outline', '显示轮廓', 'Show outline'], colors('marks.color', '填充颜色', 'Fill color'),
        colors('marks.line', '统一描边', 'Outline color'), ['marks.alpha', '不透明度', 'Opacity', { kind: 'range', min: 0, max: 1, step: .01 }],
        ['marks.lineWidth', '轮廓粗细', 'Outline width'], ['marks.dash', '轮廓样式', 'Outline pattern', { choices: dashes }],
        ['marks.gradient', '渐变填充', 'Gradient fill'], colors('marks.gradientEnd', '渐变终点颜色', 'Gradient end color'),
        ...(['radar', 'line', 'area', 'mixed', 'scatter', 'bubble'].includes(model.type) ? [
          ['marks.areaAlpha', '区域填充透明度', 'Area opacity', { kind: 'range', min: 0, max: 1, step: .01 }],
          ['marks.nodes', '显示节点', 'Show points'], ['marks.node', '节点形状', 'Point shape', { choices: shapes }],
          ['marks.nodeSize', '节点大小', 'Point size'], ['marks.nodeAlpha', '节点不透明度', 'Point opacity', { kind: 'range', min: 0, max: 1, step: .01 }],
          colors('marks.nodeColor', '节点填充', 'Point fill'), colors('marks.nodeStroke', '节点描边', 'Point outline'),
          ['marks.nodeStrokeWidth', '节点描边粗细', 'Point outline width'], ['marks.nodeIcon', '节点字符图标', 'Point glyph']
        ] : [])
      ]), false);
      if (['radar', 'axis'].includes(M.TYPES[model.type][2])) fields(body, L('网格与坐标轴', 'Grid and axes'), all([
        ...(model.type === 'radar' ? [['grid.shape', '网格形状', 'Grid shape', { choices: [['polygon', L('多边形', 'Polygon')], ['circle', L('圆形', 'Circle')]] }]] : []),
        ['grid.levels', '网格层数', 'Grid levels'], colors('grid.color', '网格颜色', 'Grid color'),
        ['grid.alpha', '网格透明度', 'Grid opacity', { kind: 'range', min: 0, max: 1, step: .01 }],
        ['grid.width', '网格粗细', 'Grid width'], ['grid.dash', '网格线样式', 'Grid pattern', { choices: dashes }],
        ['grid.alternate', '交替网格背景', 'Alternate grid bands'], ['grid.axes', '显示轴线', 'Show axes'],
        ['grid.ticks', '显示刻度数字', 'Show tick values']
      ]), false);
      styleLibrary(model);
    }

    function layoutPanel(model) {
      const all = (definition) => definition.map(([path, ch, en, options]) => field(model, 'layout.' + path, L(ch, en), options));
      const align = [['start', L('靠前', 'Start')], ['center', L('居中', 'Center')], ['end', L('靠后', 'End')]];
      const inputTitle = (key, ch, en, long) => [[key, ch, en, { wide: true, kind: long ? 'area' : 'text' }],
        ['show' + key[0].toUpperCase() + key.slice(1), '显示' + ch, 'Show ' + en.toLowerCase()]];
      fields(body, L('空间与标题', 'Space and titles'), [
        ...all([['padding', '内边距', 'Padding'], ['scale', '图表尺寸比例', 'Chart size (%)'], ['align', '图表区域对齐', 'Chart alignment', { choices: align }],
          ['titlePosition', '标题位置', 'Title position', { choices: valueChoices(['top', 'bottom']) }],
          ...inputTitle('title', '主标题', 'Title'), ...inputTitle('subtitle', '副标题', 'Subtitle'),
          ...inputTitle('description', '描述', 'Description', true), ...inputTitle('source', '来源', 'Source'), ...inputTitle('date', '统计日期', 'Date')]),
        field(model, 'style.title.font', L('标题字体', 'Title font'), { choices: valueChoices(M.fontNames) }),
        field(model, 'style.title.size', L('字号', 'Title size')), field(model, 'style.title.weight', L('标题字重', 'Title weight')),
        field(model, 'style.title.align', L('标题对齐', 'Title alignment'), { choices: align }),
        field(model, 'style.title.color', L('标题颜色', 'Title color'), { kind: 'color' })
      ]);
      fields(body, L('数据标签', 'Data labels'), all([
        ['labels.mode', '显示格式', 'Label format', { choices: [['auto', L('自动', 'Automatic')], ['none', L('隐藏', 'Hidden')],
          ['name', L('名称', 'Name')], ['value', L('数值', 'Value')], ['percent', L('百分比', 'Percentage')], ['both', L('名称和数值', 'Name and value')]] }],
        ['labels.position', '标签位置', 'Label position', { choices: valueChoices(['auto', 'inside', 'outside', 'above', 'below']) }],
        ['labels.font', '标签字体', 'Label font', { choices: valueChoices(M.fontNames) }], ['labels.size', '标签字号', 'Label size'],
        ['labels.weight', '标签字重', 'Label weight'], ['labels.color', '标签颜色', 'Label color', { kind: 'color' }],
        ['labels.background', '标签背景', 'Label background', { kind: 'color' }], ['labels.border', '标签边框', 'Label border', { kind: 'color' }],
        ...(pie.includes(model.type) ? [['labels.leaders', '显示引导线', 'Show leader lines']] : []),
        ['labels.prefix', '前缀', 'Prefix'], ['labels.suffix', '后缀', 'Suffix'], ['labels.unit', '计量单位', 'Unit'],
        ['labels.decimals', '小数位数', 'Decimal places'], ['labels.grouping', '千位分隔符', 'Thousands separator']
      ]), false);
      fields(body, L('图例', 'Legend'), all([
        ['legend.show', '显示图例', 'Show legend'],
        ['legend.position', '图例位置', 'Legend position', { choices: valueChoices(['auto', 'top', 'bottom', 'left', 'right', 'inside']) }],
        ['legend.align', '图例排列', 'Legend direction', { choices: valueChoices(['horizontal', 'vertical']) }],
        ['legend.shape', '图例形状', 'Legend symbol', { choices: shapes }], ['legend.size', '图例字号', 'Legend size'],
        ['legend.color', '图例颜色', 'Legend color', { kind: 'color' }], ['legend.gap', '项目间距', 'Item spacing']
      ]), false);
      if (model.type === 'radar' || pie.includes(model.type)) {
        fields(body, L('极坐标布局', 'Polar layout'), all([
          ['rotation', '起始角度', 'Start angle'], ['reverse', '逆时针', 'Counterclockwise'],
          ['centerX', '水平中心 (%)', 'Horizontal center (%)'], ['centerY', '垂直中心 (%)', 'Vertical center (%)'],
          ...(model.type === 'radar' ? [['labelGap', '指标名称间距', 'Indicator label gap'], ['radarNamePosition', '指标名称位置', 'Indicator position', { choices: valueChoices(['outside', 'inside', 'none']) }]] :
            [['outer', '外径 (%)', 'Outer radius (%)'], ...(!['pie', 'rose', 'exploded'].includes(model.type) ? [['inner', '内外径比例 (%)', 'Inner radius (%)']] : []),
              ['sliceGap', '扇区间隔', 'Sector gap'], ['sliceRadius', '扇区圆角', 'Sector corner radius'],
              ['sort', '数据顺序', 'Sector order', { choices: valueChoices(['original', 'asc', 'desc']) }]])
        ]), false);
      }
      if (pie.includes(model.type) && !['pie', 'rose', 'exploded'].includes(model.type)) {
        const center = fields(body, L('中心内容', 'Center content'), all([
          ['center', '中心类型', 'Center type', { choices: valueChoices(['auto', 'none', 'total', 'percent', 'text', 'title', 'icon', 'image', 'flag', 'emblem', 'logo']), redraw: true }],
          ['centerText', '中心文字或图标', 'Center text or glyph'], ['centerIndex', '百分比扇区序号（从 0 开始）', 'Percentage sector index (from 0)'],
          ['centerSize', '中心尺寸 (%)', 'Center size (%)'], ['centerColor', '中心文字颜色', 'Center color', { kind: 'color' }],
          ['centerFont', '中心字体', 'Center font', { choices: valueChoices(M.fontNames) }], ['centerWeight', '中心字重', 'Center weight'],
          ['centerOffsetX', '水平偏移', 'Horizontal offset'], ['centerOffsetY', '垂直偏移', 'Vertical offset']
        ]), false);
        const centerImage = el('input');
        centerImage.value = model.layout.centerImage.startsWith('data:') ? '' : model.layout.centerImage;
        centerImage.onchange = () => {
          if (centerImage.value && !root.FCCharts.mediaUrl(centerImage.value)) return status(msg('selectFile'));
          change((next) => { next.layout.centerImage = centerImage.value; });
        };
        center.append(labelled(L('站内图片链接', 'Platform image URL'), centerImage, true), makeFileInput(L('中心图片（可用国旗、国徽或标志）', 'Image, flag, emblem or logo'),
          'image/png,image/jpeg,image/webp,image/gif', async (file) => { const src = await imageFile(file); return (next) => { next.layout.centerImage = src; }; }));
      }
    }

    const key = () => 'mn-fc-chart-style-v1:' + (root.FCPluginDocument?.account || 'visitor');
    function library() {
      try { const saved = JSON.parse(localStorage.getItem(key())); return saved && typeof saved === 'object' ? saved : {}; }
      catch { return {}; }
    }

    function captureStyle(model) {
      const { layout, style, interaction, animation } = model;
      const { title, subtitle, description, source, date, ...options } = layout;
      return { version: M.SCHEMA, style, layout: options, interaction, animation };
    }

    function setStyle(style, all = false) {
      if (!style?.style || !style?.layout) return false;
      if (all) applyToAll((model) => M.copyStyle(model, style));
      else change((next) => Object.assign(next, M.copyStyle(next, style)), true);
      return true;
    }

    function styleLibrary(model) {
      const zone = fields(body, L('官方样式与个人模板', 'Official styles and personal templates'), [], false);
      const presets = select([['', '—'], ...Object.entries(M.PRESETS).map(([key, row]) => [key, row[zh() ? 0 : 1]])], pendingStyle || '');
      presets.onchange = () => {
        pendingStyle = presets.value;
        const pack = M.PRESETS[presets.value];
        if (pack) setStyle({ style: pack[2], layout: pack[3] });
      };
      const personal = library(), options = select([['', '—'], ...Object.keys(personal).map((name) => [name, name])], '');
      options.onchange = () => { if (Object.hasOwn(personal, options.value)) setStyle(personal[options.value]); };
      const name = el('input'); name.maxLength = 75;
      zone.append(labelled(L('官方样式', 'Official preset'), presets), labelled(L('应用个人样式', 'Apply personal style'), options),
        labelled(L('样式名称', 'Style name'), name), button(L('保存个人样式', 'Save personal style'), () => {
          const value = name.value.trim();
          if (!value) return status(msg('invalid'));
          try {
            const saved = library();
            const next = Object.fromEntries([...Object.entries(saved).filter(([entry]) => entry !== value).slice(-29), [value, captureStyle(read(card))]]);
            localStorage.setItem(key(), JSON.stringify(next));
            redraw(); status(msg('saved'));
          } catch { status(msg('fileSize')); }
        }), button(L('复制样式', 'Copy style'), () => { clipboard = captureStyle(read(card)); status(msg('copied')); }),
        button(L('粘贴样式', 'Paste style'), () => clipboard && setStyle(clipboard)),
        button(L('应用到本文所有数据卡', 'Apply to all data cards'), () => setStyle(captureStyle(read(card)), true)),
        button(L('恢复默认样式', 'Restore default style'), () => setStyle({
          style: M.defaults.style, layout: M.defaults.layout, animation: M.defaults.animation, interaction: M.defaults.interaction
        })),
        makeFileInput(L('导入样式 JSON', 'Import style JSON'), '.json,application/json', async (file) => {
          const data = JSON.parse(await fileText(file));
          if (data.version !== M.SCHEMA || !data.style || !data.layout) throw new Error('invalid');
          return (next) => Object.assign(next, M.copyStyle(next, data));
        }), button(L('导出样式 JSON', 'Export style JSON'), () => download('fluidcanvas-chart-style.json', captureStyle(model))));
    }

    function advancedPanel(model) {
      const { type } = model;
      const scale = ['axis', 'radar'].includes(M.TYPES[type][2]);
      if (scale && !['stacked', 'percentStack', 'waterfall'].includes(type)) fields(body, L('数据范围', 'Data range'), [
        field(model, 'layout.range.mode', L('数值范围', 'Range mode'), { choices: [['auto', L('自动', 'Automatic')], ['fixed', L('固定', 'Fixed')],
          ...(type === 'radar' ? [['axis', L('每轴独立', 'Per axis')]] : [])], redraw: true }),
        ...(model.layout.range.mode === 'fixed' ? [
          field(model, 'layout.range.min', L('最小值', 'Minimum'), { kind: 'number' }),
          field(model, 'layout.range.max', L('最大值', 'Maximum'), { kind: 'number' }),
          field(model, 'layout.range.step', L('刻度间隔', 'Tick interval'), { kind: 'number' })
        ] : [])
      ]);
      if (['ring', 'gauge', 'progress'].includes(type) || model.layout.labels.mode === 'percent') {
        fields(body, L('百分比基准', 'Percentage baseline'), [field(model, 'layout.target', L('目标值', 'Target'))]);
      }
      fields(body, L('交互和动画', 'Interaction and motion'), [
        field(model, 'interaction.tooltip', L('数据提示', 'Data tooltip')),
        field(model, 'interaction.highlight', L('点击高亮', 'Highlight on click')),
        field(model, 'interaction.legend', L('交互图例', 'Interactive legend')),
        field(model, 'animation.load', L('加载过渡', 'Load transition')),
        field(model, 'animation.update', L('数据更新过渡', 'Update transition')),
        field(model, 'animation.duration', L('动画时长（毫秒）', 'Duration (ms)'), { kind: 'number', min: 80, max: 1600 }),
        field(model, 'animation.curve', L('缓动曲线', 'Easing'), {
          choices: [['out', L('缓出', 'Ease out')], ['smooth', L('平滑', 'Ease in and out')], ['linear', L('匀速', 'Linear')]]
        })
      ]);
      const extension = fields(body, L('图表扩展', 'Chart extension'), [], false);
      const slot = el('div', 'fc-chart-extension-controls wide');
      extension.append(slot);
      const original = card;
      Promise.resolve(renderableExtensions?.()).then((available) => {
        if (card !== original || !slot.isConnected) return;
        const lookup = (item) => item.id + ':' + item.version + ':' + item.cardType;
        const items = available || [];
        const selected = model.extension ? lookup(model.extension) : '';
        const options = [['', L('官方图表', 'Built-in chart')], ...items.map((item) => [lookup(item), item.title])];
        if (selected && !items.some((item) => lookup(item) === selected)) options.push([selected, L('原扩展不可用', 'Original extension unavailable')]);
        const choose = select(options, selected);
        choose.onchange = () => change((next) => {
          const match = items.find((item) => lookup(item) === choose.value);
          next.extension = match ? { sdk: 1, id: match.id, version: match.version, cardType: match.cardType, config: {} } : null;
        }, true);
        slot.append(labelled(L('渲染扩展', 'Chart renderer'), choose, true));
        if (!model.extension) return;
        const config = el('textarea'); config.rows = 4;
        config.value = JSON.stringify(model.extension.config || {}, null, 2);
        config.onchange = () => {
          try {
            const data = JSON.parse(config.value);
            if (!data || typeof data !== 'object' || Array.isArray(data) || config.value.length > 32768) throw new Error('invalid');
            change((next) => { next.extension.config = data; });
          } catch { status(msg('invalid')); }
        };
        slot.append(labelled(L('扩展配置 JSON', 'Extension settings JSON'), config, true));
      }).catch(() => { if (slot.isConnected) slot.textContent = msg('noExtension'); });
    }

    const sections = [['data', '数据', 'Data', dataPanel], ['style', '样式', 'Style', appearancePanel],
      ['layout', '布局', 'Layout', layoutPanel], ['advanced', '高级', 'Advanced', advancedPanel]];

    function redraw() {
      if (!card) return;
      const model = read(card);
      const oldScroll = body.scrollTop;
      tabs.replaceChildren();
      for (const [key, chinese, english] of sections) {
        const tab = button(L(chinese, english), () => { current = key; status(''); body.scrollTop = 0; redraw(); });
        tab.setAttribute('aria-current', current === key ? 'true' : 'false');
        if (current === key) tab.classList.add('active');
        tabs.append(tab);
      }
      body.replaceChildren();
      const type = select(Object.keys(M.TYPES).map((type) => [type, root.FCCharts.labelOf(type)]), model.type);
      type.onchange = () => change((next) => { next.type = type.value; }, true);
      body.append(labelled(L('图表类型', 'Chart type'), type));
      const [, , , build] = sections.find(([key]) => key === current);
      build(model);
      body.scrollTop = oldScroll;
      place();
    }

    function open(next, tab) {
      if (tab) current = tab;
      if (!next?.isConnected) {
        positionChanges.disconnect();
        card = null;
        panel.hidden = true;
        return;
      }
      if (card === next && !tab) return place();
      if (card !== next) {
        positionChanges.disconnect();
        for (let node = next; node && node !== document.body; node = node.parentElement) {
          positionChanges.observe(node, {
            attributes: true, attributeFilter: ['style', 'class', 'data-group-id'],
            childList: node === next.parentElement
          });
        }
      }
      card = next;
      panel.hidden = false;
      status('');
      redraw();
    }

    panel.onpointerdown = (event) => {
      const handle = identifier(event);
      if (!handle || event.button !== 0) return;
      moving = { start: handle.dataset.chartReorder, stop: handle.dataset.chartReorder, pointer: event.pointerId };
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    };
    panel.onpointermove = (event) => {
      if (!moving || moving.pointer !== event.pointerId) return;
      const row = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-chart-row]');
      if (!row || !panel.contains(row)) return;
      if (moving.stop !== row.dataset.chartRow) {
        panel.querySelector('[data-drop-target]')?.removeAttribute('data-drop-target');
        row.dataset.dropTarget = '';
        moving.stop = row.dataset.chartRow;
      }
    };
    panel.onpointerup = (event) => {
      if (!moving || moving.pointer !== event.pointerId) return;
      const { start, stop } = moving;
      moving = null;
      panel.querySelector('[data-drop-target]')?.removeAttribute('data-drop-target');
      moveRow(start, stop);
    };
    panel.onpointercancel = () => { moving = null; panel.querySelector('[data-drop-target]')?.removeAttribute('data-drop-target'); };
    addEventListener('resize', place);
    addEventListener('scroll', place, true);
    return Object.freeze({ open, redraw });
  }

  root.FCChartPanel = Object.freeze({ create });
})(window);
