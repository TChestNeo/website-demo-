(function (root) {
  'use strict';
  const depth = root.FCDepth;
  const panels = new WeakMap();
  const SVG = 'http://www.w3.org/2000/svg';
  let copied;

  function element(tag, className, value) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (value != null) el.textContent = value;
    return el;
  }

  function vector(tag, attributes) {
    const el = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
    return el;
  }

  function mount(host, options) {
    if (!host || !depth) return;
    if (panels.has(host)) return panels.get(host).refresh();
    const label = (en, zh, tw = zh) => {
      const lang = root.MN_I18N?.getLang?.() || document.documentElement.lang || 'en';
      return /^zh-(TW|HK|MO|Hant)/i.test(lang) ? tw : /^zh/i.test(lang) ? zh : en;
    };
    let model, selection, pointer = null, pending = false;
    const refs = [];
    const rootNode = element('section', 'fc-depth-settings');
    host.replaceChildren(rootNode);
    const sectionTitle = element('h3', '', label('Shadow & Depth', '阴影与深度', '陰影與深度'));
    rootNode.append(sectionTitle);

    function mutate(update, commit = true) {
      if (!model || options.read()?.key !== selection.key) return;
      const next = depth.normalize(model);
      update(next);
      const clean = depth.normalize(next);
      if (JSON.stringify(model) !== JSON.stringify(clean)) {
        model = clean;
        options.preview(model, selection);
        pending = true;
        render();
      }
      if (commit) finish();
    }

    function finish() {
      if (!pending) return;
      pending = false;
      options.commit(selection);
    }

    function button(name, action) {
      const el = element('button', '', name);
      el.type = 'button';
      el.addEventListener('click', action);
      return el;
    }

    function check(name, property) {
      const row = element('label', 'fc-depth-setting');
      const input = element('input');
      input.type = 'checkbox';
      input.addEventListener('change', () => mutate((value) => { value[property] = input.checked; }));
      refs.push((value) => { input.checked = value[property]; });
      row.append(element('span', '', name), input);
      rootNode.append(row);
    }

    function range(name, property, min, max, factor, marks) {
      const row = element('label', 'fc-depth-track');
      const header = element('span', 'fc-depth-setting');
      const output = element('output');
      const input = element('input');
      Object.assign(input, { type: 'range', min, max, step: 1 });
      input.dataset.depthField = property;
      input.setAttribute('aria-label', name);
      input.addEventListener('input', () => mutate((value) => { value[property] = Number(input.value) / factor; }, false));
      input.addEventListener('change', finish);
      input.addEventListener('pointerup', finish);
      input.addEventListener('blur', finish);
      refs.push((value) => {
        const numeric = Math.round(value[property] * factor);
        input.value = numeric;
        output.value = (property === 'depth' && numeric > 0 ? '+' : '') + numeric + (factor === 100 ? '%' : '');
      });
      header.append(element('span', '', name), output);
      row.append(header, input);
      if (marks) {
        const scale = element('span', 'fc-depth-axis');
        for (const item of marks) scale.append(element('span', '', item));
        row.append(scale);
      }
      rootNode.append(row);
    }

    function numberField(parent, name, read, update, limits) {
      const row = element('label');
      const input = element('input');
      Object.assign(input, { type: 'number', step: limits.step || 1 });
      if (limits.min != null) input.min = limits.min;
      if (limits.max != null) input.max = limits.max;
      if (limits.field) input.dataset.depthField = limits.field;
      input.addEventListener('change', () => {
        if (input.value !== '' && Number.isFinite(input.valueAsNumber)) {
          mutate((cfg) => update(cfg, input.valueAsNumber));
        }
        render();
      });
      refs.push((cfg) => { if (!row.hidden) input.value = Math.round(read(cfg) * 100) / 100; });
      row.append(element('span', '', name), input);
      parent.append(row);
      return row;
    }

    check(label('Enable shadow', '启用阴影', '啟用陰影'), 'enabled');
    range(label('Depth', '立体深度', '立體深度'), 'depth', -100, 100, 1, [
      label('Recessed', '凹陷'), '0 · ' + label('Flat', '平面'), label('Raised', '凸起')
    ]);
    const quick = element('div', 'fc-depth-actions');
    for (const [value, name] of [[-60, label('Recessed', '凹陷')], [0, label('Flat', '平面')], [depth.DEFAULT.depth, label('Raised', '凸起')]]) {
      const control = button(name, () => mutate((cfg) => { cfg.depth = value; if (value) cfg.enabled = true; }));
      refs.push((cfg) => control.setAttribute('aria-pressed', String(cfg.depth === value)));
      quick.append(control);
    }
    rootNode.append(quick);
    range(label('Shadow intensity', '阴影强度', '陰影強度'), 'strength', 0, 100, 100);
    check(label('Link to background opacity', '随背景不透明度变化', '隨背景不透明度變化'), 'linked');

    const light = element('div', 'fc-depth-lightbox');
    const ring = element('div', 'fc-depth-ring');
    Object.assign(ring, { tabIndex: 0 });
    ring.setAttribute('role', 'slider');
    ring.setAttribute('aria-label', label('Light direction', '光源方向'));
    ring.setAttribute('aria-valuemin', '0');
    ring.setAttribute('aria-valuemax', '359');
    const compass = vector('svg', { viewBox: '0 0 132 132', 'aria-hidden': 'true' });
    compass.append(vector('circle', { class: 'fc-depth-compass', cx: 66, cy: 66, r: 52 }));
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6;
      compass.append(vector('circle', { class: 'fc-depth-tick', cx: 66 + Math.sin(angle) * 60,
        cy: 66 - Math.cos(angle) * 60, r: i % 3 === 0 ? 1.65 : 1 }));
    }
    const ray = vector('path', { class: 'fc-depth-ray' });
    const node = vector('g', {});
    node.append(vector('circle', { class: 'fc-depth-node', r: 9 }), vector('circle', { class: 'fc-depth-node-centre', r: 2.85 }));
    compass.append(ray, node);
    const preview = element('div', 'fc-depth-preview');
    preview.dataset.depthPreview = '';
    preview.setAttribute('aria-hidden', 'true');
    preview.append(element('span', '', 'Aa'));
    ring.append(compass, preview);
    const direction = element('div', 'fc-depth-angle');
    direction.append(element('strong', '', label('Light direction', '光源方向')));
    const angleField = numberField(direction, '°', (cfg) => cfg.angle, (cfg, n) => { cfg.angle = depth.wrap(n); },
      { field: 'angle', step: 'any' });
    angleField.className = 'fc-depth-angle-input';
    angleField.append(angleField.firstChild);
    angleField.querySelector('input').setAttribute('aria-label', label('Light angle in degrees', '光源角度'));
    const positions = element('select');
    positions.setAttribute('aria-label', label('Light direction presets', '光源方向预设', '光源方向預設'));
    for (const [value, name] of [['', label('Direction presets', '方向预设', '方向預設')], [315, label('Top left · Default', '左上 · 默认', '左上 · 預設')],
      [0, label('Top', '上')], [45, label('Top right', '右上')], [90, label('Right', '右')], [135, label('Bottom right', '右下')],
      [180, label('Bottom', '下')], [225, label('Bottom left', '左下')], [270, label('Left', '左')]]) {
      const item = element('option', '', name);
      item.value = value;
      positions.append(item);
    }
    positions.addEventListener('change', () => {
      if (positions.value !== '') mutate((cfg) => { cfg.angle = Number(positions.value); });
      positions.value = '';
    });
    direction.append(positions);
    light.append(ring, direction);
    rootNode.append(light);

    function angleAt(event) {
      const box = ring.getBoundingClientRect();
      const dx = event.clientX - box.left - box.width / 2;
      const dy = event.clientY - box.top - box.height / 2;
      if (Math.hypot(dx, dy) > box.width * .16) mutate((cfg) => { cfg.angle = Math.round(Math.atan2(dx, -dy) * 180 / Math.PI); }, false);
    }
    ring.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || pointer !== null) return;
      event.preventDefault();
      ring.focus({ preventScroll: true });
      pointer = event.pointerId;
      ring.setPointerCapture(pointer);
      angleAt(event);
    });
    ring.addEventListener('pointermove', (event) => { if (event.pointerId === pointer) angleAt(event); });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      ring.addEventListener(name, (event) => {
        if (event.pointerId !== pointer) return;
        if (name === 'pointerup') angleAt(event);
        pointer = null;
        finish();
      });
    }
    ring.addEventListener('keydown', (event) => {
      const delta = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 45, PageDown: -45 }[event.key];
      if (!delta && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      mutate((cfg) => { cfg.angle = event.key === 'Home' ? 0 : event.key === 'End' ? 359 : cfg.angle + delta * (event.shiftKey ? 15 : 1); }, false);
    });
    ring.addEventListener('keyup', finish);
    ring.addEventListener('blur', finish);

    const details = element('details', 'fc-depth-advanced');
    details.append(element('summary', '', label('Advanced shadow and light', '高级阴影与光照', '進階陰影與光照')));
    function colorField(parent, name, read, update) {
      const row = element('label');
      const input = element('input');
      input.type = 'text';
      input.placeholder = label('Theme', '主题', '主題');
      input.addEventListener('change', () => {
        const value = depth.color(input.value);
        input.setCustomValidity(!value && input.value.trim() ? label('Use a HEX or RGB color.', '请输入 HEX 或 RGB 颜色。', '請輸入 HEX 或 RGB 色彩。') : '');
        if (!input.reportValidity()) return;
        mutate((cfg) => update(cfg, value));
      });
      refs.push((cfg) => { input.value = read(cfg) || ''; input.setCustomValidity(''); });
      row.append(element('span', '', name), input);
      parent.append(row);
    }
    function shadowFields(container, read, index) {
      const grid = element('div', 'fc-depth-advanced-grid');
      const types = [
        [label('Opacity %', '不透明度 %'), 'opacity', 0, 100, 100], [label('Blur', '模糊'), 'blur', 0, 80, 1],
        [label('Spread', '扩散', '擴散'), 'spread', -15, 30, 1], [label('Distance', '距离', '距離'), 'distance', 0, 50, 1]
      ];
      colorField(grid, label('Color', '颜色', '色彩'), (cfg) => read(cfg)?.color, (cfg, value) => { read(cfg).color = value; });
      for (const [name, key, min, max, multiplier] of types) {
        numberField(grid, name, (cfg) => (read(cfg)?.[key] ?? 0) * multiplier,
          (cfg, n) => { read(cfg)[key] = n / multiplier; }, { min, max });
      }
      for (const coordinate of ['x', 'y']) {
        numberField(grid, coordinate.toUpperCase() + ' px',
          (cfg) => depth.offset(cfg.angle, read(cfg)?.distance || 0)[coordinate], (cfg, n) => {
            const shadow = read(cfg);
            const xy = depth.offset(cfg.angle, shadow.distance);
            xy[coordinate] = n;
            const polar = depth.fromOffset(xy.x, xy.y, cfg.angle);
            cfg.angle = polar.angle;
            shadow.distance = polar.distance;
          }, { min: -50, max: 50, step: 'any', field: index ? '' : (container.dataset.shadowMode + '-' + coordinate) });
      }
      container.append(grid);
    }
    for (const [key, title] of [['raised', label('Outer shadow', '外部阴影', '外部陰影')], ['recessed', label('Inner shadow', '内部阴影', '內部陰影')]]) {
      const box = element('fieldset');
      box.dataset.shadowMode = key;
      box.append(element('legend', '', title));
      shadowFields(box, (cfg) => cfg[key], 0);
      const layers = key + 'Layers';
      for (let n = 0; n < 2; n++) {
        const section = element('fieldset');
        section.dataset.shadowMode = key;
        section.append(element('legend', '', label('Layer', '图层', '圖層') + ' ' + (n + 2)));
        shadowFields(section, (cfg) => cfg[layers][n], n + 1);
        section.append(button(label('Remove layer', '移除图层', '移除圖層'), () => mutate((cfg) => { cfg[layers].splice(n, 1); })));
        refs.push((cfg) => { section.hidden = !cfg[layers][n]; });
        box.append(section);
      }
      const add = button(label('Add shadow layer', '添加阴影层', '新增陰影層'),
        () => mutate((cfg) => { cfg[layers].push({ ...cfg[key], opacity: .12, blur: Math.min(80, cfg[key].blur * 1.5) }); }));
      refs.push((cfg) => { add.disabled = cfg[layers].length >= 2; });
      box.append(add);
      details.append(box);
    }
    const highlight = element('div', 'fc-depth-advanced-grid');
    colorField(highlight, label('Highlight', '高光'), (cfg) => cfg.highlight.color, (cfg, value) => { cfg.highlight.color = value; });
    numberField(highlight, '%', (cfg) => cfg.highlight.opacity * 100, (cfg, n) => { cfg.highlight.opacity = n / 100; }, { min: 0, max: 70 });
    details.append(highlight);

    const library = element('div', 'fc-depth-actions fc-depth-library');
    const libraryName = rootNode.dataset.libraryName = 'fc-depth-styles:' + (options.account || 'local');
    function presets() {
      try { return JSON.parse(localStorage.getItem(libraryName) || '[]'); } catch { return []; }
    }
    const select = element('select');
    select.setAttribute('aria-label', label('Personal shadow presets', '个人阴影预设', '個人陰影預設'));
    function refill() {
      select.replaceChildren(element('option', '', label('Personal presets', '个人预设', '個人預設')));
      select.firstChild.value = '';
      presets().forEach((preset, index) => {
        const option = element('option', '', preset.name);
        option.value = index;
        select.append(option);
      });
    }
    select.addEventListener('change', () => {
      const preset = select.value !== '' && presets()[Number(select.value)];
      if (preset) mutate((cfg) => Object.assign(cfg, preset.style));
      select.value = '';
    });
    const paste = button(label('Paste', '粘贴', '貼上'), () => { if (copied) mutate((cfg) => Object.assign(cfg, copied)); });
    library.append(button(label('Copy', '复制', '複製'), () => { copied = depth.normalize(model); paste.disabled = false; }), paste,
      button(label('Save preset', '保存预设', '儲存預設'), () => {
        const name = root.prompt(label('Preset name', '预设名称', '預設名稱'))?.trim().slice(0, 72);
        if (!name) return;
        const list = presets().filter((p) => p.name !== name).slice(-29);
        list.push({ name, style: model });
        try { localStorage.setItem(libraryName, JSON.stringify(list)); refill(); }
        catch { options.notice?.(label('The preset could not be saved.', '无法保存预设。', '無法儲存預設。')); }
      }), select, button(label('Restore defaults', '恢复官方默认', '恢復官方預設'), () => mutate((cfg) => Object.assign(cfg, depth.normalize(depth.DEFAULT)))));
    refs.push(() => { paste.disabled = !copied; });
    refill();
    details.append(library);
    rootNode.append(details);

    function render() {
      if (!model || !selection) return;
      for (const update of refs) update(model);
      const angle = depth.wrap(model.angle);
      const radians = angle * Math.PI / 180;
      const u = Math.sin(radians), v = -Math.cos(radians);
      node.setAttribute('transform', 'translate(' + (66 + u * 52) + ' ' + (66 + v * 52) + ')');
      const tip = [66 + u * 29, 66 + v * 29];
      const tail = [66 + u * 41, 66 + v * 41];
      const left = [tip[0] + u * 4 - v * 2.5, tip[1] + v * 4 + u * 2.5];
      const right = [tip[0] + u * 4 + v * 2.5, tip[1] + v * 4 - u * 2.5];
      ray.setAttribute('d', 'M' + tail + ' L' + tip + ' M' + left + ' L' + tip + ' L' + right);
      ring.setAttribute('aria-valuenow', Math.min(359, Math.round(angle)));
      ring.setAttribute('aria-valuetext', Math.round(angle * 10) / 10 + '°');
      const radius = Math.min(16, parseFloat(selection.radius));
      preview.style.borderRadius = Number.isFinite(radius) ? radius + 'px' : '';
      depth.apply(preview, { cardDepth: model, cardBgOpacity: selection.opacity }, { background: selection.background });
    }

    function refresh() {
      const next = options.read();
      if (!next) return;
      if (selection?.key !== next.key) { finish(); details.open = false; }
      if (!pending) {
        selection = next;
        model = depth.from(next.source);
      } else {
        selection.opacity = next.opacity;
        selection.background = next.background;
      }
      render();
    }

    const controls = { refresh, finish };
    panels.set(host, controls);
    refresh();
    return controls;
  }

  root.FCDepthPanel = { mount };
})(globalThis);
