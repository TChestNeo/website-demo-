(function (root, make) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.FCChartModel = make();
})(globalThis, function () {
  'use strict';

  const SCHEMA = 1;
  const TYPES = Object.freeze({
    rows: ['列表', 'List', 'rows'], column: ['柱状图', 'Column', 'axis'], bar: ['横向条形图', 'Horizontal bar', 'axis'],
    grouped: ['分组柱状图', 'Grouped column', 'axis'], stacked: ['堆叠柱状图', 'Stacked column', 'axis'],
    percentStack: ['百分比堆叠图', '100% stacked', 'axis'], line: ['折线图', 'Line', 'axis'],
    area: ['面积图', 'Area', 'axis'], scatter: ['散点图', 'Scatter', 'axis'], bubble: ['气泡图', 'Bubble', 'axis'],
    radar: ['雷达图', 'Radar', 'radar'], pie: ['饼图', 'Pie', 'pie'], donut: ['环形图', 'Donut', 'pie'],
    semi: ['半圆环形图', 'Semicircle', 'pie'], rings: ['多层环形图', 'Multiple rings', 'pie'],
    exploded: ['分离式饼图', 'Exploded pie', 'pie'], rose: ['玫瑰图', 'Rose', 'pie'], ring: ['百分比进度环', 'Progress ring', 'pie'],
    heatmap: ['热力图', 'Heatmap', 'composition'], treemap: ['矩形树图', 'Treemap', 'composition'], funnel: ['漏斗图', 'Funnel', 'composition'],
    gauge: ['仪表盘', 'Gauge', 'pie'], metric: ['数值指标卡', 'Metric', 'metric'], progress: ['进度条', 'Progress bar', 'metric'],
    waterfall: ['瀑布图', 'Waterfall', 'axis'], mixed: ['混合图表', 'Mixed chart', 'axis'],
    histogram: ['直方图', 'Histogram', 'axis'], box: ['箱线图', 'Box plot', 'axis']
  });
  const PALETTES = Object.freeze({
    modern: ['Modern Neutral', '#354c63 #9c7779 #66879b #c5a477 #748d80 #73738c #8d9fad #b5c4c9', '#9ebbcf #d6a4a4 #79a7b7 #d5b67d #85b4a4 #b9aad0 #bccbd3 #899aac'],
    executive: ['Executive', '#2d4358 #a07c55 #567b76 #8a6270 #647f9b #a19879', '#a1bbcc #d6b380 #8db8ad #d5a7b5 #9cbce0 #cfc6a3'],
    nordic: ['Nordic', '#3c6470 #b08068 #7c879c #74886c #ad8f5e #817485', '#98c1ca #cfa38c #a8b6d1 #a1ac91 #d5bf8f #beafc1'],
    national: ['National', '#28445c #a0753e #52766c #995d5b #6e7e9c #a59a75', '#90b5d1 #dbb374 #95b7a3 #dda3a2 #aebee1 #c8bc93'],
    technology: ['Deep Technology', '#32555d #8b63a0 #3f778d #a08554 #687791 #b67980', '#7dbdbc #bba1dc #87bfd9 #d3b67f #a7b6dd #df9fab'],
    monochrome: ['Monochrome', '#20384d #466077 #627e93 #7d97a9 #9eb1be #becbd4', '#d5e8f6 #abc3d4 #88a1b7 #67829a #526c82 #3d5368'],
    academic: ['Academic', '#40596c #805a59 #55816c #9b7f48 #786d95 #79909c', '#a5c0d0 #d2a09c #95c4aa #d4b879 #b8a5d5 #8faec1'],
    editorial: ['Editorial', '#48495f #a55e51 #5d8680 #ac8b52 #7b6469 #6b779a', '#b9b9dc #db9b8e #8cbbb4 #d4b276 #bc9daa #a8b7dd'],
    accessible: ['Color Accessible', '#005e91 #aa6514 #147a62 #8a4272 #426f9a #6d6227', '#78b9e7 #f0aa53 #69c3a3 #e292c8 #acc8ed #d5c680'],
    article: ['Article theme', '', ''], platform: ['Platform theme', '', ''],
    legacy: ['Classic', '#6366f1 #22c55e #f59e0b #ec4899 #06b6d4 #8b5cf6 #f43f5e #84cc16 #eab308 #14b8a6', '#6366f1 #22c55e #f59e0b #ec4899 #06b6d4 #8b5cf6 #f43f5e #84cc16 #eab308 #14b8a6']
  });
  const PRESETS = {
    minimal: ['极简', 'Minimal', { palette: 'modern', grid: { alpha: .26 }, marks: { nodeSize: 3, areaAlpha: .12 } }, { padding: 12 }],
    technical: ['现代科技', 'Modern technology', { palette: 'technology', material: 'glass', grid: { dash: 'dash', alpha: .55 }, marks: { node: 'diamond', nodeSize: 4 } }, { padding: 13 }],
    study: ['学术统计', 'Academic', { palette: 'academic', title: { font: 'serif', weight: 650 }, grid: { dash: 'dot', ticks: true }, marks: { node: 'square', lineWidth: 1.5 } }, { legend: { shape: 'square' } }],
    report: ['国家报告', 'National report', { palette: 'national', title: { weight: 750 }, grid: { ticks: true }, marks: { lineWidth: 2, node: 'diamond' } }, { legend: { position: 'bottom', align: 'vertical' } }],
    dark: ['深色科技', 'Dark technology', { palette: 'technology', material: 'dark', grid: { color: '#668091', alpha: .54 }, marks: { areaAlpha: .2 } }, { padding: 14 }],
    metal: ['金属', 'Metal', { palette: 'executive', material: 'metal', border: '#84949a', borderWidth: 1, marks: { node: 'square', gradient: true } }, { padding: 12 }],
    glass: ['透明玻璃', 'Clear glass', { palette: 'nordic', material: 'glass', bgAlpha: .5, grid: { shape: 'circle' } }, { padding: 14 }],
    vintage: ['复古统计', 'Vintage statistics', { palette: 'editorial', material: 'paper', title: { font: 'serif' }, grid: { dash: 'dash' }, marks: { node: 'square' } }, { legend: { shape: 'square' } }],
    contrast: ['高辨识度', 'High contrast', { palette: 'accessible', grid: { alpha: .65 }, marks: { lineWidth: 3, node: 'diamond', nodeSize: 5 } }, { legend: { shape: 'diamond' } }],
    illustrated: ['插画', 'Illustrated', { palette: 'editorial', material: 'ice', radius: 21, grid: { shape: 'circle' }, marks: { node: 'triangle', gradient: true, areaAlpha: .22 } }, { padding: 14 }]
  };

  const defaults = {
    style: {
      palette: 'modern', scheme: 'auto', colors: [], material: 'none', background: '', backgroundEnd: '', bgAlpha: 1, backgroundImage: '',
      border: '', borderWidth: 0, borderStyle: 'solid', radius: 0, shadow: '', shadowX: 0, shadowY: 3, shadowBlur: 0,
      title: { font: 'sans-serif', size: 16, color: '', weight: 700, align: 'start' },
      grid: { shape: 'polygon', levels: 5, color: '', alpha: .46, width: 1, dash: 'solid', alternate: false, axes: true, ticks: false },
      marks: { alpha: .88, color: '', line: '', lineWidth: 2, dash: 'solid', fill: true, outline: true, gradient: false, gradientEnd: '',
        areaAlpha: .14, nodes: true, node: 'circle', nodeSize: 3.6, nodeColor: '', nodeStroke: '', nodeStrokeWidth: 1.3, nodeAlpha: 1, nodeIcon: '' }
    },
    layout: {
      padding: 12, scale: 100, align: 'center', title: '', subtitle: '', description: '', source: '', date: '',
      showTitle: true, showSubtitle: true, showDescription: true, showSource: true, showDate: true, titlePosition: 'top',
      legend: { show: true, position: 'auto', align: 'horizontal', shape: 'circle', size: 11, color: '', gap: 8 },
      labels: { mode: 'auto', position: 'auto', font: 'sans-serif', color: '', size: 11, weight: 550, background: '', border: '', leaders: true,
        prefix: '', suffix: '', unit: '', decimals: 1, grouping: true },
      range: { mode: 'auto', min: null, max: null, step: null }, rotation: -90, reverse: false, labelGap: 9,
      centerX: 50, centerY: 50, radarNamePosition: 'outside', inner: 59, outer: 94, sliceGap: 2, sliceRadius: 3,
      sort: 'original', target: 100, center: 'auto', centerText: '', centerImage: '', centerSize: 100, centerColor: '', centerFont: 'sans-serif',
      centerOffsetX: 0, centerOffsetY: 0, centerWeight: 700, centerIndex: 0
    },
    interaction: { tooltip: true, highlight: true, legend: true },
    animation: { load: false, update: false, duration: 200, curve: 'out' }
  };

  const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
  const itemAliases = { stackedPercent: 'percentStack', halfDonut: 'semi', progressRing: 'ring' };
  const fontNames = ['sans-serif', 'serif', 'monospace', 'Inter', 'Georgia', 'Arial', 'system-ui', 'Noto Sans', 'Noto Serif'];
  const materials = ['none', 'paper', 'glass', 'ice', 'metal', 'dark'];
  const dashNames = ['solid', 'dash', 'dot'];
  const shapes = ['circle', 'square', 'diamond', 'triangle'];
  const enumOf = (value, keys, fallback) => keys.includes(value) ? value : fallback;
  const string = (value, max = 1000) => typeof value === 'string' ? value.slice(0, max) : '';
  const valueOf = (value) => {
    if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'object' ||
      (typeof value === 'string' && (!value.trim() || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())))) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };
  const bounded = (value, min, max, fallback) => {
    value = valueOf(value);
    return value === null ? fallback : Math.max(min, Math.min(max, value));
  };
  const yes = (value, old) => typeof value === 'boolean' ? value : old;
  const validObject = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

  function color(value) {
    const token = string(value, 80).trim();
    if (/^#(?:[a-f0-9]{3}|[a-f0-9]{4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(token) || token === 'transparent') return token;
    const match = /^rgba?\(\s*([\d.]+%?)\s*,\s*([\d.]+%?)\s*,\s*([\d.]+%?)(?:\s*,\s*([\d.]+%?))?\s*\)$/i.exec(token);
    if (!match) return '';
    return match.slice(1).every((part, i) => {
      if (part === undefined) return i === 3;
      const n = Number(part.replace('%', ''));
      return Number.isFinite(n) && n >= 0 && n <= (part.endsWith('%') ? 100 : i === 3 ? 1 : 255);
    }) ? token : '';
  }

  function image(value) {
    return typeof value === 'string' && value.length <= 675000 &&
      (/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(value) ||
       /^(?:https:\/\/[^/?#]+)?\/(?:api\/)?uploads\/[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp|gif)(?:\?v=[0-9]+)?$/i.test(value)) ? value : '';
  }

  function normalizeStyle(input) {
    const d = defaults.style, value = validObject(input);
    const title = validObject(value.title), grid = validObject(value.grid), marks = validObject(value.marks);
    return {
      palette: Object.hasOwn(PALETTES, value.palette) || value.palette === 'custom' ? value.palette : d.palette,
      scheme: enumOf(value.scheme, ['auto', 'categorical', 'continuous', 'diverging'], d.scheme),
      colors: Array.isArray(value.colors) ? value.colors.slice(0, 32).map(color).filter(Boolean) : [],
      material: enumOf(value.material, materials, d.material), background: color(value.background), backgroundEnd: color(value.backgroundEnd),
      bgAlpha: bounded(value.bgAlpha, 0, 1, d.bgAlpha), backgroundImage: image(value.backgroundImage),
      border: color(value.border), borderWidth: bounded(value.borderWidth, 0, 24, d.borderWidth),
      borderStyle: enumOf(value.borderStyle, ['solid', 'dashed', 'dotted', 'double'], d.borderStyle),
      radius: bounded(value.radius, 0, 160, d.radius), shadow: color(value.shadow),
      shadowX: bounded(value.shadowX, -40, 40, d.shadowX), shadowY: bounded(value.shadowY, -40, 40, d.shadowY), shadowBlur: bounded(value.shadowBlur, 0, 90, d.shadowBlur),
      title: { font: enumOf(title.font, fontNames, d.title.font), size: bounded(title.size, 9, 44, d.title.size),
        color: color(title.color), weight: bounded(title.weight, 300, 900, d.title.weight), align: enumOf(title.align, ['start', 'center', 'end'], d.title.align) },
      grid: { shape: enumOf(grid.shape, ['polygon', 'circle'], d.grid.shape), levels: Math.round(bounded(grid.levels, 1, 12, d.grid.levels)),
        color: color(grid.color), alpha: bounded(grid.alpha, 0, 1, d.grid.alpha), width: bounded(grid.width, .25, 5, d.grid.width),
        dash: enumOf(grid.dash, dashNames, d.grid.dash), alternate: yes(grid.alternate, d.grid.alternate), axes: yes(grid.axes, d.grid.axes), ticks: yes(grid.ticks, d.grid.ticks) },
      marks: { alpha: bounded(marks.alpha, 0, 1, d.marks.alpha), color: color(marks.color), line: color(marks.line),
        lineWidth: bounded(marks.lineWidth, 0, 10, d.marks.lineWidth), dash: enumOf(marks.dash, dashNames, d.marks.dash),
        fill: yes(marks.fill, d.marks.fill), outline: yes(marks.outline, d.marks.outline), gradient: yes(marks.gradient, d.marks.gradient),
        gradientEnd: color(marks.gradientEnd), areaAlpha: bounded(marks.areaAlpha, 0, 1, d.marks.areaAlpha),
        nodes: yes(marks.nodes, d.marks.nodes), node: enumOf(marks.node, shapes, d.marks.node), nodeSize: bounded(marks.nodeSize, 1, 16, d.marks.nodeSize),
        nodeColor: color(marks.nodeColor), nodeStroke: color(marks.nodeStroke), nodeStrokeWidth: bounded(marks.nodeStrokeWidth, 0, 8, d.marks.nodeStrokeWidth),
        nodeAlpha: bounded(marks.nodeAlpha, 0, 1, d.marks.nodeAlpha), nodeIcon: string(marks.nodeIcon, 8) }
    };
  }

  function normalizeLayout(input) {
    const d = defaults.layout, value = validObject(input);
    const legend = validObject(value.legend), labels = validObject(value.labels), range = validObject(value.range);
    return {
      padding: bounded(value.padding, 0, 60, d.padding), scale: bounded(value.scale, 20, 100, d.scale),
      align: enumOf(value.align, ['start', 'center', 'end'], d.align),
      title: string(value.title, 160), subtitle: string(value.subtitle, 240), description: string(value.description, 600),
      source: string(value.source, 300), date: string(value.date, 60), showTitle: yes(value.showTitle, d.showTitle),
      showSubtitle: yes(value.showSubtitle, d.showSubtitle), showDescription: yes(value.showDescription, d.showDescription),
      showSource: yes(value.showSource, d.showSource), showDate: yes(value.showDate, d.showDate),
      titlePosition: enumOf(value.titlePosition, ['top', 'bottom'], d.titlePosition),
      legend: { show: yes(legend.show, d.legend.show), position: enumOf(legend.position, ['auto', 'top', 'bottom', 'left', 'right', 'inside'], d.legend.position),
        align: enumOf(legend.align, ['horizontal', 'vertical'], d.legend.align), shape: enumOf(legend.shape, shapes, d.legend.shape),
        size: bounded(legend.size, 8, 24, d.legend.size), color: color(legend.color), gap: bounded(legend.gap, 3, 25, d.legend.gap) },
      labels: { mode: enumOf(labels.mode, ['auto', 'none', 'name', 'value', 'percent', 'both'], d.labels.mode),
        position: enumOf(labels.position, ['auto', 'inside', 'outside', 'above', 'below'], d.labels.position),
        font: enumOf(labels.font, fontNames, d.labels.font), color: color(labels.color), size: bounded(labels.size, 8, 24, d.labels.size),
        weight: bounded(labels.weight, 300, 900, d.labels.weight), background: color(labels.background), border: color(labels.border),
        leaders: yes(labels.leaders, d.labels.leaders), prefix: string(labels.prefix, 20), suffix: string(labels.suffix, 20),
        unit: string(labels.unit, 20), decimals: Math.round(bounded(labels.decimals, 0, 8, d.labels.decimals)), grouping: yes(labels.grouping, d.labels.grouping) },
      range: { mode: enumOf(range.mode, ['auto', 'fixed', 'axis'], d.range.mode), min: valueOf(range.min), max: valueOf(range.max), step: valueOf(range.step) },
      rotation: bounded(value.rotation, -720, 720, d.rotation), reverse: yes(value.reverse, d.reverse),
      labelGap: bounded(value.labelGap, 0, 38, d.labelGap), centerX: bounded(value.centerX, 0, 100, d.centerX),
      centerY: bounded(value.centerY, 0, 100, d.centerY), radarNamePosition: enumOf(value.radarNamePosition, ['outside', 'inside', 'none'], d.radarNamePosition),
      inner: bounded(value.inner, 12, 88, d.inner), outer: bounded(value.outer, 30, 100, d.outer), sliceGap: bounded(value.sliceGap, 0, 18, d.sliceGap),
      sliceRadius: bounded(value.sliceRadius, 0, 14, d.sliceRadius), sort: enumOf(value.sort, ['original', 'asc', 'desc'], d.sort),
      target: valueOf(value.target) > 0 ? valueOf(value.target) : d.target,
      center: enumOf(value.center, ['auto', 'none', 'total', 'percent', 'text', 'title', 'icon', 'image', 'flag', 'emblem', 'logo'], d.center),
      centerText: string(value.centerText, 130), centerImage: image(value.centerImage), centerSize: bounded(value.centerSize, 15, 180, d.centerSize),
      centerColor: color(value.centerColor), centerFont: enumOf(value.centerFont, fontNames, d.centerFont),
      centerOffsetX: bounded(value.centerOffsetX, -45, 45, d.centerOffsetX), centerOffsetY: bounded(value.centerOffsetY, -45, 45, d.centerOffsetY),
      centerWeight: bounded(value.centerWeight, 300, 900, d.centerWeight), centerIndex: Math.round(bounded(value.centerIndex, 0, 499, d.centerIndex))
    };
  }

  function dataset(raw) {
    raw = validObject(raw);
    const used = new Set();
    function unique(id, prefix, index) {
      const current = typeof id === 'string' && idPattern.test(id) ? id : prefix + index;
      let candidate = current, number = 1;
      while (used.has(candidate)) candidate = current.slice(0, 72) + '-' + ++number;
      used.add(candidate);
      return candidate;
    }
    const series = (Array.isArray(raw.series) && raw.series.length ? raw.series : [{ id: 's1', name: '' }]).slice(0, 16)
      .map((item, index) => {
        item = validObject(item);
        return { id: unique(item.id, 'series-', index), name: string(item.name, 130), color: color(item.color),
          border: color(item.border), slot: Math.round(bounded(item.slot, 0, 100000, index)), kind: enumOf(item.kind, ['column', 'line', 'area'], index === 0 ? 'column' : 'line') };
      });
    const rows = (Array.isArray(raw.rows) ? raw.rows : []).slice(0, 500).map((item, index) => {
      item = validObject(item);
      const values = validObject(item.values);
      return { id: unique(item.id, 'row-', index), label: string(item.label, 260), values: Object.fromEntries(series.map((set) => [set.id, valueOf(values[set.id])])),
        color: color(item.color), border: color(item.border), gradientEnd: color(item.gradientEnd), slot: Math.round(bounded(item.slot, 0, 100000, index)),
        x: valueOf(item.x), size: valueOf(item.size), min: valueOf(item.min), max: valueOf(item.max), step: valueOf(item.step),
        weight: bounded(item.weight, 0, 100, 1), hideLabel: item.hideLabel === true, emphasized: item.emphasized === true };
    });
    const maxSlot = Math.max(-1, ...rows.map((row) => row.slot), ...series.map((set) => set.slot));
    return { rows, series, primary: series.some((set) => set.id === raw.primary) ? raw.primary : series[0].id,
      nextSlot: Math.max(maxSlot + 1, Math.round(bounded(raw.nextSlot, 0, 100000, 0))) };
  }

  function extension(value) {
    if (!value || value.sdk !== 1 || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,95}$/.test(value.id) ||
       !/^\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]+)?$/.test(value.version) || !idPattern.test(value.cardType)) return null;
    let config = {};
    try { const serialized = JSON.stringify(validObject(value.config)); if (serialized.length <= 32768) config = JSON.parse(serialized); } catch {}
    return { sdk: 1, id: value.id, version: value.version, cardType: value.cardType, config };
  }

  function normalize(input) {
    const raw = validObject(input), animation = validObject(raw.animation), interaction = validObject(raw.interaction);
    const type = itemAliases[raw.type] || raw.type;
    return {
      version: SCHEMA, type: Object.hasOwn(TYPES, type) ? type : 'column', dataset: dataset(raw.dataset),
      style: normalizeStyle(raw.style), layout: normalizeLayout(raw.layout), extension: extension(raw.extension),
      interaction: { tooltip: yes(interaction.tooltip, true), highlight: yes(interaction.highlight, true), legend: yes(interaction.legend, true) },
      animation: { load: yes(animation.load, false), update: yes(animation.update, false), duration: bounded(animation.duration, 80, 1600, defaults.animation.duration),
        curve: enumOf(animation.curve, ['out', 'smooth', 'linear'], defaults.animation.curve) }
    };
  }

  function plain(value) {
    if (typeof value !== 'string') return '';
    if (typeof document === 'undefined') return value.replace(/<[^>]*>/g, '');
    const node = document.createElement('template');
    node.innerHTML = value;
    return node.content.textContent || '';
  }

  function fromCard(card) {
    const config = card?.statsConfig;
    if (config?.version === SCHEMA) return normalize(config);
    let rows = card?.statsRows;
    try { if (typeof rows === 'string') rows = JSON.parse(rows); } catch { rows = []; }
    rows = Array.isArray(rows) ? rows : [];
    return normalize({ type: card?.statsChart || 'rows', style: { palette: 'legacy' },
      layout: { legend: { position: 'bottom' } },
      dataset: { series: [{ id: 's1' }], rows: rows.map((row, index) => ({
        id: 'legacy-' + index, label: plain(row?.label), values: { s1: valueOf(row?.value) }, color: row?.color,
        x: card?.statsChart === 'scatter' ? index + 1 : null, slot: index
      })) } });
  }

  function primaryRows(model) {
    return model.dataset.rows.map((row) => ({ label: row.label, value: row.values[model.dataset.primary], color: row.color }));
  }

  function copyStyle(model, preset) {
    const normalized = normalize({ ...model, ...preset, dataset: model.dataset, type: model.type,
      layout: { ...model.layout, ...preset.layout, title: model.layout.title, subtitle: model.layout.subtitle,
        description: model.layout.description, source: model.layout.source, date: model.layout.date } });
    return normalized;
  }

  function newItem(model, kind, name) {
    const salt = globalThis.crypto?.randomUUID?.().replaceAll('-', '').slice(0, 15) || Date.now().toString(36);
    const id = kind + '-' + salt + '-' + model.dataset.nextSlot;
    const slot = model.dataset.nextSlot++;
    if (kind === 'series') model.dataset.series.push({ id, name, slot });
    else model.dataset.rows.push({ id, label: name, values: {}, slot });
    return id;
  }

  function formatNumber(value, layout, locale) {
    if (!Number.isFinite(value)) return value === Infinity ? '∞' : value === -Infinity ? '−∞' : '—';
    const labels = layout.labels;
    const absolute = Math.abs(value);
    const format = Intl.NumberFormat(locale || 'en', { maximumFractionDigits: labels.decimals, useGrouping: labels.grouping,
      ...(absolute >= 1e18 || absolute > 0 && absolute < 10 ** -Math.max(labels.decimals, 3) ? { notation: 'scientific' } : {}) });
    return labels.prefix + format.format(value) + (labels.unit ? ' ' + labels.unit : '') + labels.suffix;
  }

  function scaled(values) {
    const all = values.filter(Number.isFinite);
    let magnitude = 0;
    for (const value of all) magnitude = Math.max(magnitude, Math.abs(value));
    return { scale: magnitude || 1, units: all.reduce((total, value) => total + value / (magnitude || 1), 0) };
  }

  function ratio(value, low, high) {
    const scale = Math.max(Math.abs(low), Math.abs(high), Math.abs(value)) || 1;
    if (low === high) return .5;
    return (value / scale - low / scale) / (high / scale - low / scale);
  }

  function interpolate(low, high, t) { return low * (1 - t) + high * t; }

  return { SCHEMA, TYPES, PALETTES, PRESETS, defaults, fontNames, materials, dashNames, shapes, color, image, valueOf,
    fromCard, primaryRows, normalize, copyStyle, newItem, formatNumber, scaled, ratio, interpolate };
});
