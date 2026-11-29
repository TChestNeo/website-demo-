(function (root) {
  'use strict';
  const M = root.FCChartModel, geom = root.FCChartGeometry;
  const SVG = 'http://www.w3.org/2000/svg';
  const messages = {
    en: { empty: 'Add data to display the chart.', radarMin: 'A radar chart needs at least three indicators.', positiveOnly: 'Add a positive value.',
      negativeIgnored: 'Negative values are kept in your data and excluded from this chart.',
      normalized: 'Each axis uses its own range. Position = (value − min) ÷ (max − min). Weights are stored with the indicators.',
      badRange: 'Set a maximum greater than the minimum. The automatic range is shown.',
      primaryOnly: 'Showing the primary series. Other series are kept in your dataset.',
      mapX: 'Set numeric X coordinates in Data.', mapBubble: 'Set numeric X coordinates and bubble sizes in Data.',
      dense: 'Enlarge the card to view more labels.', outsideDiameter: 'The inner radius is relative to the outer radius.',
      series: 'Series', category: 'Category', total: 'Total', data: 'Chart data', show: 'Show', hide: 'Hide', range: 'Range' },
    zh: { empty: '添加数据后显示图表。', radarMin: '雷达图至少需要三个指标。', positiveOnly: '请添加正数。',
      negativeIgnored: '负值已保留在原始数据中，在此类图表中不参与计算。',
      normalized: '每轴独立归一化。位置＝（数值 − 最小值）÷（最大值 − 最小值）。权重随指标保存。',
      badRange: '最大值必须大于最小值。当前使用自动量程。', primaryOnly: '显示主系列。其余系列保留在数据集中。',
      mapX: '请在「数据」中填写数值 X 坐标。', mapBubble: '请在「数据」中填写数值 X 坐标及气泡大小。',
      dense: '扩大卡片可显示更多标签。', outsideDiameter: '内径比例以外径为基准。',
      series: '系列', category: '类别', total: '合计', data: '图表数据', show: '显示', hide: '隐藏', range: '区间' }
  };
  const categorySeries = new Set(['pie', 'donut', 'semi', 'exploded', 'rose', 'treemap', 'funnel']);
  const singleSeries = new Set([...categorySeries, 'ring', 'gauge', 'metric', 'progress', 'waterfall', 'histogram', 'rows']);
  const plotStates = new WeakMap();
  const byHolder = new WeakMap();
  const mounted = new Set();
  const waiting = new Set();
  const measurement = document.createElement('canvas').getContext('2d');
  const reducedMotion = root.matchMedia?.('(prefers-reduced-motion: reduce)');
  let frame = 0;
  let nextId = 0;

  function locale() { return root.MN_I18N?.getLang?.() || document.documentElement.lang || 'en'; }
  function t(key) { return messages[locale().startsWith('zh') ? 'zh' : 'en'][key]; }
  function labelOf(type) { return M.TYPES[type]?.[locale().startsWith('zh') ? 0 : 1] || type; }
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function svgElement(tag, attributes) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attributes)) {
      if (value == null || typeof value === 'number' && !Number.isFinite(value)) continue;
      node.setAttribute(key, value);
    }
    return node;
  }
  const isDark = (state) => document.documentElement.dataset.theme === 'dark' || state.frame.dataset.material === 'dark';
  const mix = (a, b, t) => 'color-mix(in srgb, ' + a + ' ' + Math.round((1 - t) * 100) + '%, ' + b + ')';

  function colorsFor(state) {
    const dark = isDark(state), code = state.model.style.palette;
    const css = getComputedStyle(state.holder);
    const surface = dark ? '#1b2330' : '#f7f8fa';
    const shell = {
      fg: dark ? '#eef2f6' : '#263747', muted: dark ? '#abb8c4' : '#516272',
      grid: dark ? '#718597' : '#a6b6c3', tint: dark ? '#293746' : '#e8edf1', surface,
      positive: dark ? '#8cc1ab' : '#4c796d', negative: dark ? '#dda7a5' : '#9b6267',
      axis: dark ? '#9aafbf' : '#8698a6'
    };
    if (code === 'custom' && state.model.style.colors.length) {
      shell.palette = state.model.style.colors;
    } else if (code === 'article' || code === 'platform') {
      const source = code === 'platform' ? getComputedStyle(document.documentElement) : css;
      const fromTheme = ['--color-primary', '--color-secondary', '--color-tertiary']
        .map((property) => M.color(source.getPropertyValue(property))).filter(Boolean);
      shell.palette = [...fromTheme, ...M.PALETTES.modern[dark ? 2 : 1].split(' ')];
      shell.fg = M.color(source.getPropertyValue('--color-on-surface')) || shell.fg;
      shell.muted = M.color(source.getPropertyValue('--color-outline')) || shell.muted;
    } else {
      shell.palette = (M.PALETTES[code] || M.PALETTES.modern)[dark ? 2 : 1].split(' ');
    }
    return shell;
  }

  function graphicColor(state, item, index = 0, value, diverge = false) {
    if (item?.color) return item.color;
    if (state.model.style.marks.color) return state.model.style.marks.color;
    const { colors, model } = state;
    const scheme = model.style.scheme;
    if (Number.isFinite(value) &&
       (scheme === 'diverging' || scheme === 'auto' && (state.bipolar && !state.multi || diverge))) {
      return value < 0 ? colors.negative : colors.positive;
    }
    if (scheme === 'continuous') {
      const [low, high] = state.domain;
      const amount = M.ratio(Number.isFinite(value) ? value : index, low, high);
      return mix(colors.tint, colors.palette[0], Math.max(.18, Math.min(1, Number.isFinite(amount) ? amount : .75)));
    }
    return colors.palette[(item?.slot ?? index) % colors.palette.length] || colors.palette[0];
  }

  function mediaUrl(value) {
    const src = M.image(value);
    if (src.startsWith('data:') || src.startsWith('/')) return src;
    if (!src) return '';
    try {
      const allow = [location.origin];
      if (root.MN_SITE?.apiBase) allow.push(new URL(root.MN_SITE.apiBase, location.href).origin);
      if (root.MN_SITE?.mediaBase) allow.push(new URL(root.MN_SITE.mediaBase, location.href).origin);
      if (allow.includes(new URL(src).origin)) return src;
    } catch {}
    return '';
  }

  function themeFrame(state) {
    const { frame: surface, model } = state;
    const { style, layout } = model;
    surface.dataset.material = style.material;
    const colors = colorsFor(state);
    state.colors = colors;
    const rules = surface.style;
    rules.setProperty('--fc-chart-ink', colors.fg);
    rules.setProperty('--fc-chart-muted', colors.muted);
    rules.setProperty('--fc-chart-wash', colors.tint);
    rules.setProperty('--fc-chart-around', colors.surface);
    rules.setProperty('--fc-chart-padding', layout.padding + 'px');
    rules.setProperty('--fc-chart-scale', layout.scale + '%');
    rules.setProperty('--fc-chart-content-align', { start: 'flex-start', center: 'center', end: 'flex-end' }[layout.align]);
    rules.setProperty('--fc-chart-radius', style.radius + 'px');
    rules.setProperty('--fc-chart-border', style.borderWidth ? style.borderWidth + 'px ' + style.borderStyle + ' ' + (style.border || colors.grid) : 'none');
    rules.setProperty('--fc-chart-shadow', style.shadow && style.shadowBlur ? [style.shadowX, style.shadowY, style.shadowBlur].map((n) => n + 'px').join(' ') + ' ' + style.shadow : 'none');
    const background = state.background.style;
    background.setProperty('--fc-chart-bg-alpha', style.bgAlpha);
    background.backgroundColor = style.background || '';
    const picture = mediaUrl(style.backgroundImage);
    const gradient = style.background && style.backgroundEnd ? 'linear-gradient(145deg, ' + style.background + ', ' + style.backgroundEnd + ')' : '';
    background.backgroundImage = picture ? 'url("' + picture + '")' : gradient;
    state.title.style.textAlign = style.title.align;
    state.title.style.fontFamily = style.title.font;
    state.title.style.color = style.title.color || '';
    state.headline.style.fontSize = style.title.size + 'px';
    state.headline.style.fontWeight = style.title.weight;
    state.legend.style.fontSize = layout.legend.size + 'px';
    state.legend.style.color = layout.legend.color;
    state.legend.style.gap = layout.legend.gap + 'px';
  }

  function rowsInView(state) {
    return state.model.dataset.rows.filter((row) => !state.hidden.has(row.id));
  }

  function seriesInView(state) {
    const { series, primary } = state.model.dataset;
    if (singleSeries.has(state.model.type)) return series.filter((item) => item.id === primary && !state.hidden.has(item.id));
    return series.filter((item) => !state.hidden.has(item.id));
  }

  function categoryLegend(state) {
    return categorySeries.has(state.model.type) || state.model.type === 'column' && state.model.dataset.series.length === 1;
  }

  function renderLegend(state) {
    const { legend } = state;
    const layout = state.model.layout.legend;
    const { series, rows, primary } = state.model.dataset;
    const categories = categoryLegend(state);
    let items = categories ? rows : series;
    if (categories && categorySeries.has(state.model.type)) items = items.filter((row) => row.values[primary] > 0);
    const count = items.length;
    const position = layout.position === 'auto' ? 'bottom' : layout.position;
    state.layout.dataset.legend = position;
    legend.dataset.direction = ['left', 'right'].includes(position) ? 'vertical' : layout.align;
    legend.hidden = !layout.show || !count || !categories && count === 1 && !items[0].name || state.model.type === 'rows';
    legend.replaceChildren();
    if (legend.hidden) return;
    for (const [index, item] of items.entries()) {
      const name = (categories ? item.label : item.name) || t(categories ? 'category' : 'series') + ' ' + (index + 1);
      const interactive = state.model.interaction.legend && state.options.interactive !== false;
      const control = el(interactive ? 'button' : 'span', 'fc-chart-key');
      if (interactive) {
        control.type = 'button';
        control.setAttribute('aria-pressed', String(!state.hidden.has(item.id)));
        control.addEventListener('click', () => {
          if (state.hidden.has(item.id)) state.hidden.delete(item.id);
          else state.hidden.add(item.id);
          control.setAttribute('aria-pressed', String(!state.hidden.has(item.id)));
          schedule(state, 'interaction');
        });
      }
      const swatch = el('i', 'fc-chart-swatch');
      swatch.dataset.shape = layout.shape;
      swatch.style.backgroundColor = graphicColor(state, item, index, categories ? item.values[primary] : undefined);
      const text = el('span', '', name);
      control.append(swatch, text);
      control.title = name;
      legend.appendChild(control);
    }
  }

  function renderMeta(state) {
    const { layout, type } = state.model;
    const parts = [[state.headline, layout.showTitle ? layout.title : ''],
      [state.subtitle, layout.showSubtitle ? layout.subtitle : ''],
      [state.description, layout.showDescription ? layout.description : '']];
    for (const [node, text] of parts) { node.textContent = text; node.hidden = !text; }
    state.title.hidden = parts.every(([, text]) => !text);
    state.frame.dataset.title = layout.titlePosition;
    const footer = [layout.showSource ? layout.source : '', layout.showDate ? layout.date : ''].filter(Boolean).join(' · ');
    state.credit.textContent = footer;
    state.credit.hidden = !footer;
    state.surface.setAttribute('aria-label', layout.title || labelOf(type));
  }

  function schedule(state, reason) {
    state.reason = state.reason === 'data' || reason === 'data' ? 'data' : reason;
    waiting.add(state);
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      const batch = [...waiting];
      waiting.clear();
      for (const entry of batch) if (entry.holder.isConnected) paint(entry);
    });
  }

  const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver((entries) => {
    for (const entry of entries) {
      const state = plotStates.get(entry.target);
      if (state && (entry.contentRect.width !== state.measured?.width || entry.contentRect.height !== state.measured?.height)) {
        state.measured = { width: entry.contentRect.width, height: entry.contentRect.height };
        schedule(state, 'size');
      }
    }
  }) : null;

  function replaceAllTheme() {
    for (const state of mounted) {
      themeFrame(state);
      renderLegend(state);
      schedule(state, 'theme');
    }
  }
  const themeObserver = new MutationObserver(replaceAllTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent', 'lang'] });
  root.addEventListener('slati-settings-changed', replaceAllTheme);

  function release(state) {
    if (!state) return;
    waiting.delete(state);
    mounted.delete(state);
    resize?.unobserve(state.plot);
    state.animation?.cancel();
    root.FCChartExtensions?.remove?.(state);
    byHolder.delete(state.holder);
  }

  const removed = new MutationObserver((entries) => {
    if (!entries.some((entry) => Array.from(entry.removedNodes).some((node) => node.nodeType === 1 &&
        (node.matches('[data-fc-chart-host]') || node.querySelector('[data-fc-chart-host]'))))) return;
    for (const state of mounted) if (!state.holder.isConnected) release(state);
  });
  removed.observe(document.documentElement, { subtree: true, childList: true });

  function build(holder) {
    const state = { holder, id: 'fc-chart-' + ++nextId, hidden: new Set(), options: {}, activeMark: null,
      surface: svgElement('svg', { role: 'img' }) };
    holder.dataset.fcChartHost = '';
    const frame = state.frame = el('section', 'fc-chart');
    state.background = el('div', 'fc-chart-surface');
    state.background.setAttribute('aria-hidden', 'true');
    state.title = el('header', 'fc-chart-title');
    state.headline = el('strong');
    state.subtitle = el('small');
    state.description = el('span', 'fc-chart-description');
    state.title.append(state.headline, state.subtitle, state.description);
    state.layout = el('div', 'fc-chart-layout');
    state.legend = el('div', 'fc-chart-legend');
    state.plot = el('div', 'fc-chart-plot');
    state.tool = el('div', 'fc-chart-tooltip');
    state.tool.hidden = true;
    state.tool.setAttribute('role', 'status');
    state.notices = el('div', 'fc-chart-notices');
    state.credit = el('footer', 'fc-chart-credit');
    state.surface.classList.add('fc-chart-svg');
    state.plot.append(state.surface, state.tool);
    state.layout.append(state.plot, state.legend);
    frame.append(state.background, state.title, state.layout, state.notices, state.credit);
    holder.replaceChildren(frame);
    plotStates.set(state.plot, state);
    byHolder.set(holder, state);
    mounted.add(state);
    resize?.observe(state.plot);

    function target(event) {
      const mark = event.target.closest?.('[data-mark]');
      return mark && state.surface.contains(mark) ? mark : null;
    }
    function showTip(event, mark) {
      if (!mark || !state.model.interaction.tooltip || state.options.interactive === false) return;
      const note = state.markText.get(mark.dataset.mark);
      if (!note) return;
      state.tool.textContent = note;
      state.tool.hidden = false;
      const width = state.plot.offsetWidth, height = state.plot.offsetHeight;
      const bounds = state.plot.getBoundingClientRect();
      const x = event.clientX ? (event.clientX - bounds.left) * (width / (bounds.width || width)) : width / 2;
      const y = event.clientY ? (event.clientY - bounds.top) * (height / (bounds.height || height)) : height / 3;
      state.tool.style.left = Math.max(3, Math.min(width - state.tool.offsetWidth - 3, x + 12)) + 'px';
      state.tool.style.top = Math.max(3, Math.min(height - state.tool.offsetHeight - 3, y - state.tool.offsetHeight - 8)) + 'px';
    }
    state.surface.addEventListener('pointermove', (event) => {
      const mark = target(event);
      if (mark) showTip(event, mark);
      else if (!state.activeMark) state.tool.hidden = true;
    });
    state.surface.addEventListener('pointerleave', () => { if (!state.activeMark) state.tool.hidden = true; });
    state.surface.addEventListener('focusin', (event) => showTip(event, target(event)));
    state.surface.addEventListener('focusout', () => { if (!state.activeMark) state.tool.hidden = true; });
    function selectMark(event) {
      const mark = target(event);
      if (!mark || state.options.interactive === false) return;
      if (state.model.interaction.highlight) {
        if (state.activeMark) state.activeMark.removeAttribute('data-active');
        if (state.activeMark === mark) { state.activeMark = null; state.tool.hidden = true; return; }
        state.activeMark = mark;
        mark.dataset.active = '';
      }
      showTip(event, mark);
    }
    state.surface.addEventListener('click', selectMark);
    state.surface.addEventListener('keydown', (event) => {
      if ((event.key === 'Enter' || event.key === ' ') && target(event)) { event.preventDefault(); selectMark(event); }
      if (event.key === 'Escape') {
        state.activeMark?.removeAttribute('data-active');
        state.activeMark = null;
        state.tool.hidden = true;
      }
    });
    return state;
  }

  function drawContext(state, width, height) {
    const { model: m, surface, colors } = state;
    const language = locale();
    const rows = rowsInView(state), series = seriesInView(state);
    const defs = svgElement('defs', {});
    const marks = svgElement('g', {}), labels = svgElement('g', { 'pointer-events': 'none', 'aria-hidden': 'true' });
    surface.replaceChildren(defs, marks, labels);
    state.markText = new Map();
    const used = [], alerts = new Set(), gradients = new Map();
    const { labels: style } = m.layout;
    const baseFont = Math.max(8, Math.min(style.size, Math.min(width, height) < 92 ? 9 : 24));
    const formatted = new Map();
    const percentFormat = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: style.decimals });
    const measure = (text, size = baseFont, font = style.font, weight = style.weight) => {
      if (!measurement) return text.length * size * .6;
      measurement.font = weight + ' ' + size + 'px ' + font;
      return measurement.measureText(text).width;
    };
    const format = (v) => {
      if (!formatted.has(v)) formatted.set(v, M.formatNumber(v, m.layout, language));
      return formatted.get(v);
    };
    const percent = (v) => Number.isFinite(v) ? percentFormat.format(v) : '—';
    const clip = (text, max, size, font, weight) => {
      if (max < 8) return '';
      if (measure(text, size, font, weight) <= max) return text;
      const letters = Array.from(text);
      let lo = 0, hi = letters.length;
      while (lo < hi) {
        const middle = Math.ceil((lo + hi) / 2);
        if (measure(letters.slice(0, middle).join('') + '…', size, font, weight) <= max) lo = middle;
        else hi = middle - 1;
      }
      return lo ? letters.slice(0, lo).join('') + '…' : '';
    };
    function node(tag, attrs) {
      const shape = svgElement(tag, attrs);
      marks.appendChild(shape);
      return shape;
    }
    function line(x1, y1, x2, y2, attrs) { return node('line', { x1, y1, x2, y2, ...attrs }); }
    function label(x, y, text, align = 'middle', opts = {}) {
      if (!text || !Number.isFinite(x) || !Number.isFinite(y) || opts.label && style.mode === 'none') return false;
      const size = opts.size || baseFont, font = opts.font || style.font, weight = opts.weight || (opts.muted ? 500 : style.weight);
      const max = Math.min(opts.width || width - 4, width - 4);
      const render = clip(String(text), max, size, font, weight);
      if (!render) return false;
      const tw = measure(render, size, font, weight);
      let start = align === 'end' ? x - tw : align === 'middle' ? x - tw / 2 : x;
      start = Math.min(Math.max(2, start), Math.max(2, width - tw - 2));
      y = Math.max(size, Math.min(height - 2, y));
      const hit = { left: start - 2, right: start + tw + 2, top: y - size, bottom: y + 3 };
      if (used.some((box) => hit.left < box.right && hit.right > box.left && hit.top < box.bottom && hit.bottom > box.top)) return false;
      used.push(hit);
      if (opts.label && (style.background || style.border)) labels.append(svgElement('rect',
        { x: hit.left, y: hit.top, width: tw + 4, height: size + 3, rx: 2, fill: style.background || 'none', stroke: style.border || 'none' }));
      const caption = svgElement('text', { x: start, y, fill: opts.color || (opts.muted ? colors.muted : style.color || colors.fg),
        'font-size': size, 'font-family': font, 'font-weight': weight });
      caption.textContent = render;
      if (render !== String(text)) {
        const title = svgElement('title', {});
        title.textContent = String(text);
        caption.append(title);
      }
      labels.append(caption);
      return true;
    }
    function mark(element, info) {
      const { row, set, value, range } = info;
      const name = row?.label || set?.name || t('data');
      const detail = [name, row && set?.name ? set.name : '', value != null ? format(value) : '',
        info.percent !== undefined ? percent(info.percent) : '', range ? t('range') + ' ' + range.map(format).join('–') : '',
        row && m.layout.range.mode === 'axis' && row.weight !== 1 ? '×' + row.weight : ''].filter(Boolean).join(' · ');
      const id = String(state.markText.size);
      state.markText.set(id, detail);
      element.dataset.mark = id;
      if (state.options.interactive !== false && (m.interaction.tooltip || m.interaction.highlight)) {
        // Keep keyboards usable without creating thousands of focus stops on dense charts.
        if (state.markText.size <= 60) element.setAttribute('tabindex', '0');
        element.setAttribute('aria-label', detail);
        const title = svgElement('title', {});
        title.textContent = detail;
        element.append(title);
      }
    }
    function fill(color, stop) {
      const end = stop || m.style.marks.gradientEnd;
      if (!end && !m.style.marks.gradient) return color;
      const key = color + ':' + (end || '');
      if (!gradients.has(key)) {
        const id = state.id + '-grad-' + gradients.size;
        const ramp = svgElement('linearGradient', { id, x1: '0%', x2: '100%', y1: '100%', y2: '0%' });
        ramp.append(svgElement('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': end ? 1 : .63 }),
          svgElement('stop', { offset: '100%', 'stop-color': end || color }));
        defs.append(ramp);
        gradients.set(key, 'url(#' + id + ')');
      }
      return gradients.get(key);
    }
    const dash = { solid: '', dash: '6 4', dot: '1 4' };
    function point(x, y, color, info, radius) {
      const style = m.style.marks, r = radius || style.nodeSize;
      const common = { fill: style.nodeColor || color, opacity: style.nodeAlpha, stroke: style.nodeStroke || colors.surface,
        'stroke-width': style.nodeStrokeWidth };
      if (!style.nodes && !radius) return;
      let shape;
      if (radius || style.node === 'circle') shape = node('circle', { cx: x, cy: y, r, ...common });
      else if (style.node === 'square') shape = node('rect', { x: x - r, y: y - r, width: r * 2, height: r * 2, rx: 1, ...common });
      else {
        const points = style.node === 'diamond' ? [[0, -r], [r, 0], [0, r], [-r, 0]] : [[0, -r], [r, r], [-r, r]];
        shape = node('polygon', { points: points.map(([a, b]) => (x + a) + ',' + (y + b)).join(' '), ...common });
      }
      if (style.nodeIcon) label(x, y + r * .42, style.nodeIcon, 'middle', { size: Math.max(9, r * 2.4), width: r * 4 });
      mark(shape, info);
    }
    function center(x, y, radius, info, progress) {
      if (radius < 11) return;
      const l = m.layout;
      const mode = l.center === 'auto' ? progress ? 'percent' : 'total' : l.center;
      if (mode === 'none') return;
      x += radius * l.centerOffsetX / 100;
      y += radius * l.centerOffsetY / 100;
      if (['image', 'flag', 'emblem', 'logo'].includes(mode)) {
        const source = mediaUrl(l.centerImage);
        if (!source) return;
        const size = Math.min(radius * 1.48, radius * 1.2 * l.centerSize / 100);
        node('image', { href: source, x: x - size / 2, y: y - size / 2, width: size, height: size,
          preserveAspectRatio: 'xMidYMid meet', referrerpolicy: 'no-referrer', role: 'img', 'aria-label': l.centerText || mode });
        return;
      }
      const total = info?.total || { units: 0, scale: 1 };
      const selected = info?.values?.[l.centerIndex];
      const value = mode === 'total' ? format(total.units * total.scale) : mode === 'percent'
        ? percent(progress ? total.units * (total.scale / l.target) : selected && total.units ? selected.value / total.scale / total.units : NaN)
        : mode === 'title' ? l.title : l.centerText;
      if (!value) return;
      const size = Math.max(9, Math.min(36, radius * .46, radius / Math.max(2.1, value.length * .30)) * l.centerSize / 100);
      label(x, y + size * .26, value, 'middle', { size, weight: l.centerWeight, width: radius * 1.82, color: l.centerColor, font: l.centerFont });
    }
    function labelValue(name, value, part, fallback = 'value') {
      const mode = style.mode === 'auto' ? fallback : style.mode;
      if (mode === 'none') return '';
      if (mode === 'name') return name || '';
      if (mode === 'percent') return part === undefined
        ? percent(value / (m.layout.target || 100)) : percent(part);
      return mode === 'both' && name ? name + ' · ' + format(value) : format(value);
    }
    return { model: m, w: width, h: height, rows, series, multi: !singleSeries.has(m.type), t, measure, label, node, line, point, mark, fill, center,
      format, percent, labelValue, ...colors, color: (item, i, value, diverge) => graphicColor(state, item, i, value, diverge),
      notice: (message) => alerts.add(message), alerts, grid: (fill = 'none') => ({
        fill, stroke: m.style.grid.color || colors.grid, 'stroke-opacity': m.style.grid.alpha,
        'stroke-width': m.style.grid.width, 'stroke-dasharray': dash[m.style.grid.dash], 'stroke-linecap': 'round'
      }),
      stroke: (color, index = 0, width = m.style.marks.lineWidth) => ({
        stroke: m.style.marks.outline ? color : 'none', 'stroke-width': width,
        'stroke-dasharray': m.style.palette === 'accessible' && index % 3 ? index % 3 === 1 ? '6 3' : '2 3' : dash[m.style.marks.dash],
        'stroke-linecap': 'round', 'stroke-linejoin': 'round'
      }),
      ramp: (p, value, hasSign) => hasSign && m.style.scheme !== 'continuous' ?
        mix(colors.tint, value < 0 ? colors.negative : colors.positive, Math.max(.18, Math.abs(2 * p - 1))) : mix(colors.tint, colors.palette[0], Math.max(.18, p))
    };
  }

  function listRows(state) {
    const { model: m, plot, surface } = state;
    state.list?.remove();
    const list = state.list = el('dl', 'fc-chart-list');
    const rows = M.primaryRows(m);
    const [low, high] = geom.range(rows.map((row) => row.value), {}, true);
    rows.forEach((row, index) => {
      const label = el('dt', '', row.label || '—');
      const value = el('dd', '', M.formatNumber(row.value, m.layout, locale()));
      const rule = el('span', 'fc-chart-list-track');
      const fill = el('i');
      fill.style.backgroundColor = graphicColor(state, m.dataset.rows[index], index, row.value);
      fill.style.width = Number.isFinite(row.value) ? Math.max(0, Math.min(100, Math.abs(M.ratio(row.value, low, high) - M.ratio(0, low, high)) * 100)) + '%' : '0%';
      rule.append(fill); value.append(rule); list.append(label, value);
    });
    surface.hidden = true;
    plot.append(list);
  }

  function paint(state) {
    const ready = state.model;
    const reason = state.reason;
    state.reason = null;
    if (!ready) return;
    if (ready.type === 'rows') {
      listRows(state);
      state.notices.replaceChildren();
      return;
    }
    state.list?.remove();
    const width = Math.min(1700, Math.round(state.plot.clientWidth));
    const height = Math.min(1400, Math.round(state.plot.clientHeight));
    if (!(width >= 25 && height >= 20)) return;
    const { surface } = state;
    surface.hidden = false;
    surface.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    state.activeMark = null;
    state.tool.hidden = true;
    const context = drawContext(state, width, height);
    const family = M.TYPES[ready.type][2];
    geom[family]?.(context);
    const text = [...context.alerts].join(' ');
    if (state.notices.textContent !== text) state.notices.textContent = text;
    state.notices.hidden = !text;
    const animation = ready.animation;
    if ((reason === 'load' && animation.load || reason === 'data' && animation.update) && !reducedMotion?.matches && surface.animate) {
      state.animation?.cancel();
      const easing = { out: 'cubic-bezier(0.23, 1, 0.32, 1)', smooth: 'cubic-bezier(0.77, 0, 0.175, 1)', linear: 'linear' }[animation.curve];
      state.animation = surface.animate([{ opacity: .55 }, { opacity: 1 }], { duration: animation.duration, easing });
    }
  }

  function render(holder, model, options = {}) {
    const state = byHolder.get(holder) || build(holder);
    const initial = !state.model;
    const old = state.model;
    state.options = options;
    state.model = M.normalize(model);
    const values = state.model.dataset.rows.flatMap((row) => Object.values(row.values)).filter(Number.isFinite);
    state.domain = geom.range(values, {}, false);
    state.bipolar = state.domain[0] < 0 && state.domain[1] > 0;
    state.multi = state.model.dataset.series.length > 1;
    if (old?.type !== model.type) state.hidden.clear();
    themeFrame(state);
    renderMeta(state);
    renderLegend(state);
    schedule(state, initial ? 'load' : 'data');
    root.FCChartExtensions?.attach?.(state, mediaUrl);
    return state;
  }

  root.FCCharts = Object.freeze({ render, remove: (holder) => release(byHolder.get(holder)), labelOf, mediaUrl });
})(window);
