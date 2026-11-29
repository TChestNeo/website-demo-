(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FCDepth = factory();
})(globalThis, function () {
  'use strict';

  const VERSION = 1;
  const outer = { color: '', opacity: .35, blur: 12, spread: 0, distance: 4 };
  const inner = { color: '', opacity: .39, blur: 10, spread: 0, distance: 4 };
  const DEFAULT = { version: VERSION, enabled: true, linked: true, depth: 38, strength: 1, angle: 315,
    raised: outer, recessed: inner, highlight: { color: '', opacity: 0 }, raisedLayers: [], recessedLayers: [] };
  const states = new WeakMap();
  const sources = new Set();
  const overrides = new WeakMap();
  const SVG = 'http://www.w3.org/2000/svg';
  let nextFilter = 0;
  const shapes = {
    "map-wave-clip": ["path", "d", "M 0.03,0.05 C 0.18,0.01 0.35,0.08 0.52,0.03 C 0.68,0.00 0.82,0.07 0.97,0.04 C 1.01,0.22 0.95,0.48 0.98,0.72 C 0.95,0.85 1.00,0.94 0.96,0.96 C 0.78,1.00 0.62,0.94 0.48,0.97 C 0.32,1.01 0.18,0.94 0.03,0.96 C -0.01,0.72 0.05,0.45 0.02,0.22 Z"],
    "paper-edge-clip": ["path", "d", "M 0.015,0.012 C 0.18,0.008 0.38,0.016 0.58,0.010 C 0.72,0.006 0.82,0.012 0.86,0.008 C 0.91,0.025 0.95,0.045 0.995,0.082 C 0.988,0.25 0.995,0.45 0.988,0.65 C 0.982,0.78 0.992,0.88 0.965,0.955 C 0.850,0.968 0.700,0.958 0.550,0.970 C 0.400,0.982 0.260,0.965 0.160,0.970 C 0.090,0.945 0.030,0.900 0.005,0.835 C 0.012,0.680 0.006,0.480 0.012,0.280 C 0.005,0.150 0.012,0.050 0.015,0.012 Z"],
    "hud-frame-1": ["polygon", "points", "0.12 0, 0.95 0, 1 0.08, 1 0.72, 0.82 1, 0.15 1, 0 0.85, 0 0.18"],
    "hud-frame-2": ["polygon", "points", "0.20 0, 0.95 0, 1 0.08, 1 0.85, 0.92 1, 0.20 1, 0.14 0.92, 0 0.92, 0 0.25"],
    "hud-frame-3": ["polygon", "points", "0.22 0, 0.92 0, 1 0.12, 1 0.70, 0.78 1, 0.08 1, 0 0.88, 0 0.22"],
    "hud-frame-4": ["polygon", "points", "0.18 0, 0.82 0, 1 0.18, 1 0.82, 0.82 1, 0.18 1, 0 0.82, 0 0.18"],
    "hud-frame-5": ["polygon", "points", "0.08 0, 0.95 0, 1 0.08, 1 0.75, 0.78 1, 0.05 1, 0 0.92, 0 0.08"],
    "hud-frame-6": ["polygon", "points", "0.12 0, 0.38 0, 0.40 0.05, 0.60 0.05, 0.62 0, 0.88 0, 1 0.18, 1 0.82, 0.88 1, 0.62 1, 0.60 0.95, 0.40 0.95, 0.38 1, 0.12 1, 0 0.82, 0 0.18"],
    "mn-paint-clip-1": ["path", "d", "M 0.05 0.04 C 0.15 0.01, 0.35 0.08, 0.55 0.02 C 0.75 -0.01, 0.88 0.05, 0.95 0.02 C 0.98 0.08, 0.96 0.25, 0.98 0.45 C 1.01 0.65, 0.95 0.85, 0.96 0.95 C 0.85 0.98, 0.65 0.92, 0.45 0.97 C 0.25 1.01, 0.12 0.94, 0.04 0.96 C -0.01 0.80, 0.03 0.60, 0.01 0.40 C 0.02 0.20, -0.01 0.08, 0.05 0.04 Z M 0.01 0.15 Q 0.02 0.12, 0.03 0.16 Z M 0.97 0.01 Q 0.99 0.00, 0.98 0.03 Z M 0.06 0.98 Q 0.08 1.00, 0.05 0.99 Z"],
    "mn-paint-clip-2": ["path", "d", "M 0.08 0.08 L 0.12 0.02 L 0.15 0.07 L 0.20 0.01 L 0.24 0.06 L 0.30 0.03 L 0.36 0.08 L 0.42 0.01 L 0.48 0.06 L 0.55 0.02 L 0.62 0.07 L 0.70 0.01 L 0.76 0.08 L 0.82 0.03 L 0.88 0.09 L 0.94 0.02 L 0.92 0.12 L 0.98 0.18 L 0.93 0.25 L 1.00 0.32 L 0.94 0.40 L 0.98 0.48 L 0.92 0.56 L 0.99 0.64 L 0.93 0.72 L 0.97 0.80 L 0.91 0.88 L 0.96 0.95 L 0.88 0.92 L 0.82 0.98 L 0.75 0.93 L 0.68 0.99 L 0.60 0.94 L 0.52 0.98 L 0.45 0.92 L 0.38 0.97 L 0.30 0.91 L 0.22 0.98 L 0.16 0.92 L 0.10 0.97 L 0.05 0.90 L 0.08 0.82 L 0.01 0.74 L 0.06 0.66 L 0.00 0.58 L 0.07 0.50 L 0.02 0.42 L 0.08 0.35 L 0.01 0.28 L 0.06 0.20 L 0.02 0.12 Z"],
    "mn-paint-clip-3": ["path", "d", "M 0.04 0.15 L 0.07 0.05 L 0.09 0.18 L 0.12 0.02 L 0.15 0.12 L 0.18 0.08 L 0.21 0.16 L 0.25 0.01 L 0.28 0.10 L 0.32 0.04 L 0.36 0.15 L 0.40 0.08 L 0.44 0.14 L 0.48 0.03 L 0.52 0.12 L 0.57 0.06 L 0.62 0.15 L 0.68 0.04 L 0.73 0.12 L 0.78 0.07 L 0.83 0.14 L 0.88 0.08 L 0.92 0.16 C 0.97 0.22, 0.95 0.40, 0.97 0.60 C 0.95 0.80, 0.98 0.92, 0.94 0.96 C 0.80 0.94, 0.60 0.98, 0.40 0.95 C 0.20 0.97, 0.08 0.93, 0.03 0.95 C 0.02 0.75, 0.05 0.50, 0.03 0.30 Z"],
    "mn-paint-clip-4": ["path", "d", "M 0.08 0.06 C 0.30 0.02, 0.60 0.09, 0.88 0.04 L 0.93 0.01 L 0.90 0.12 L 0.98 0.10 L 0.92 0.22 L 1.00 0.28 L 0.91 0.36 L 0.97 0.44 L 0.89 0.52 L 0.96 0.60 L 0.90 0.68 L 0.98 0.76 L 0.88 0.84 L 0.94 0.92 C 0.70 0.97, 0.40 0.92, 0.12 0.96 L 0.06 0.92 L 0.10 0.82 L 0.02 0.76 L 0.09 0.68 L 0.01 0.60 L 0.08 0.50 L 0.00 0.42 L 0.08 0.32 L 0.02 0.24 L 0.09 0.16 L 0.04 0.08 Z"],
    "mn-paint-clip-5": ["path", "d", "M 0.10 0.10 C 0.30 0.06, 0.70 0.06, 0.90 0.10 C 0.94 0.30, 0.94 0.70, 0.90 0.90 C 0.70 0.94, 0.30 0.94, 0.10 0.90 C 0.06 0.70, 0.06 0.30, 0.10 0.10 Z"],
    "mn-paint-clip-6": ["path", "d", "M 0.05 0.03 C 0.35 0.01, 0.65 0.04, 0.95 0.02 L 0.92 0.12 L 0.98 0.20 L 0.93 0.28 L 1.00 0.36 L 0.94 0.45 L 0.98 0.54 L 0.91 0.62 L 0.97 0.70 L 0.92 0.78 L 0.99 0.86 L 0.92 0.94 C 0.65 0.98, 0.35 0.95, 0.03 0.97 L 0.08 0.88 L 0.01 0.80 L 0.07 0.72 L 0.00 0.64 L 0.06 0.55 L 0.01 0.46 L 0.08 0.38 L 0.02 0.28 L 0.09 0.18 L 0.03 0.10 Z"],
  };

  function bound(value, low, high, fallback) {
    if (value === '' || value === null || value === undefined || typeof value === 'boolean') return fallback;
    const number = Number(value);
    return Number.isFinite(number) ? Math.min(high, Math.max(low, number)) : fallback;
  }

  var CUSTOM_EDGE_PALETTE = [
    { kw: ['星'], rgb: [255, 200, 60] },                    // 金
    { kw: ['火', '焰', '炎', '燃'], rgb: [255, 120, 45] },   // 红橙
    { kw: ['水', '浪', '海', '波', '冰', '雪', '蓝'], rgb: [70, 130, 235] }, // 蓝
    { kw: ['叶', '花', '草', '树', '木', '林', '绿'], rgb: [82, 180, 100] },  // 绿
    { kw: ['金', '黄'], rgb: [255, 190, 50] },               // 金黄
    { kw: ['粉', '樱', '桃'], rgb: [240, 120, 180] },         // 粉
    { kw: ['雷', '电'], rgb: [255, 220, 60] },                // 亮黄
    { kw: ['暗', '黑', '夜', '影'], rgb: [95, 95, 135] },      // 暗
    { kw: ['云', '雾', '风', '灰'], rgb: [200, 205, 215] },    // 灰
    { kw: ['紫', '魔', '秘', '梦'], rgb: [124, 77, 255] }      // 紫（默认）
  ];
  function pickEdgeColor(name, clip) {
    var n = String(name || '').toLowerCase();
    for (var i = 0; i < CUSTOM_EDGE_PALETTE.length; i++) {
      var p = CUSTOM_EDGE_PALETTE[i];
      for (var j = 0; j < p.kw.length; j++) if (n.indexOf(p.kw[j]) !== -1) return p.rgb;
    }
    var s = String(clip || '');
    var h = 0;
    for (var k = 0; k < s.length; k++) h = (h * 31 + s.charCodeAt(k)) >>> 0;
    var pool = CUSTOM_EDGE_PALETTE.slice(0, -1); // 排除默认紫，形状哈希取色更多样
    return pool[h % pool.length].rgb;
  }
  function edgeColorGradients(rgb) {
    var r = rgb[0], g = rgb[1], b = rgb[2];
    var r2 = Math.max(0, r - 30), g2 = Math.max(0, g - 30), b2 = Math.max(0, b - 30);
    return {
      tint: 'linear-gradient(135deg, rgba(' + r + ',' + g + ',' + b + ',0.55), rgba(' + r2 + ',' + g2 + ',' + b2 + ',0.55))',
      layer: 'linear-gradient(135deg, rgba(' + r + ',' + g + ',' + b + ',0.82), rgba(' + r2 + ',' + g2 + ',' + b2 + ',0.82))'
    };
  }

  function edgeColors(name, outline) { return edgeColorGradients(pickEdgeColor(name, outline)); }

  function wrap(angle) {
    const number = Number(angle);
    return Number.isFinite(number) ? (number % 360 + 360) % 360 : DEFAULT.angle;
  }

  function color(value) {
    if (typeof value !== 'string' || value.length > 80) return '';
    value = value.trim();
    if (globalThis.FCChartModel?.color) return globalThis.FCChartModel.color(value);
    if (/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(value)) return value;
    const parsed = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(\d*\.?\d+))?\s*\)$/i.exec(value);
    return parsed && parsed.slice(1, 4).every((channel) => Number(channel) <= 255) &&
      (parsed[4] == null || Number(parsed[4]) <= 1) ? value : '';
  }

  function shadow(raw, defaults) {
    raw = raw && typeof raw === 'object' ? raw : {};
    return { color: color(raw.color), opacity: bound(raw.opacity, 0, 1, defaults.opacity),
      blur: bound(raw.blur, 0, 80, defaults.blur), spread: bound(raw.spread, -15, 30, defaults.spread),
      distance: bound(raw.distance, 0, 50, defaults.distance) };
  }

  function normalize(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    return {
      version: VERSION, enabled: raw.enabled !== false, linked: raw.linked !== false,
      depth: bound(raw.depth, -100, 100, DEFAULT.depth),
      strength: bound(raw.strength, 0, 1, 1), angle: raw.angle === undefined ? DEFAULT.angle : wrap(raw.angle),
      raised: shadow(raw.raised, outer), recessed: shadow(raw.recessed, inner),
      highlight: { color: color(raw.highlight?.color), opacity: bound(raw.highlight?.opacity, 0, .7, 0) },
      raisedLayers: Array.isArray(raw.raisedLayers) ? raw.raisedLayers.slice(0, 2).map((layer) => shadow(layer, outer)) : [],
      recessedLayers: Array.isArray(raw.recessedLayers) ? raw.recessedLayers.slice(0, 2).map((layer) => shadow(layer, inner)) : []
    };
  }

  function parse(raw) {
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch { return null; }
  }

  function from(source) {
    source ||= {};
    const raw = parse(source.cardDepth);
    if (raw?.version === VERSION) return normalize(raw);
    const explicit = source.cardShadowEnabled ?? source.shadowEnabled;
    const params = [source.cardShadowBlur, source.cardShadowSpread, source.cardShadowOpacity];
    if (explicit === undefined && !params.some((v) => v !== undefined)) return normalize(DEFAULT);
    const enabled = explicit === 1 || explicit === '1' || explicit === true || (explicit == null && params.some((value) => Number(value)));
    return normalize({ enabled, linked: false, depth: 100, angle: 0,
      raised: { color: '#000000', opacity: bound(source.cardShadowOpacity, 0, 100, 0) / 100,
        distance: 2, blur: bound(source.cardShadowBlur, 0, 80, 0), spread: bound(source.cardShadowSpread, -15, 30, 0) } });
  }

  function backgroundOpacity(value) { return bound(value, 0, 100, 100) / 100; }

  function offset(angle, distance) {
    const radians = wrap(angle) * Math.PI / 180;
    const clean = (number) => Math.round(number * 1000) / 1000 || 0;
    return { x: clean(-Math.sin(radians) * distance), y: clean(Math.cos(radians) * distance) };
  }

  function fromOffset(x, y, previous) {
    x = bound(x, -50, 50, 0);
    y = bound(y, -50, 50, 0);
    const distance = Math.min(50, Math.hypot(x, y));
    return { angle: distance > 0 ? wrap(Math.atan2(-x, y) * 180 / Math.PI) : wrap(previous), distance };
  }

  function effect(settings, opacity, tone = 'light') {
    const cfg = normalize(settings);
    const strength = Math.abs(cfg.depth) / 100;
    const alpha = cfg.linked ? bound(opacity, 0, 1, 1) : 1;
    if (!cfg.enabled || !strength || !alpha || !cfg.strength) return { mode: 'flat', layers: [] };
    const isInset = cfg.depth < 0;
    const main = isInset ? cfg.recessed : cfg.raised;
    const layers = [main, ...(isInset ? cfg.recessedLayers : cfg.raisedLayers)].map((layer) => {
      const travel = .45 + .55 * strength;
      return {
        ...offset(cfg.angle, layer.distance * travel), inset: isInset,
        color: layer.color || (tone === 'dark' ? '#03070f' : '#141e2d'),
        opacity: Math.min(1, layer.opacity * strength * alpha * cfg.strength * (tone === 'dark' && !layer.color ? 1.22 : 1)),
        blur: layer.blur * (.42 + .58 * strength), spread: layer.spread * strength
      };
    }).filter((layer) => layer.opacity > 0);
    if (cfg.highlight.opacity) {
      const travel = Math.min(9, Math.max(1, main.distance * .52));
      layers.push({ ...offset(cfg.angle + 180, travel), inset: isInset, color: cfg.highlight.color || (tone === 'dark' ? '#a8bacf' : '#ffffff'),
        opacity: cfg.highlight.opacity * strength * alpha * cfg.strength, blur: Math.min(14, main.blur * .7), spread: 0 });
    }
    return { mode: layers.length ? isInset ? 'recessed' : 'raised' : 'flat', layers };
  }

  function shadowString(layers) {
    return layers.length ? layers.map((layer) => (layer.inset ? 'inset ' : '') +
      [layer.x, layer.y, layer.blur, layer.spread].map((value) => Number(value.toFixed(3)) + 'px').join(' ') +
      ' color-mix(in srgb, ' + layer.color + ' ' + Number((layer.opacity * 100).toFixed(4)) + '%, transparent)').join(', ') : 'none';
  }

  function svg(tag, attrs) {
    const node = document.createElementNS(SVG, tag);
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    return node;
  }

  function installBuiltInShapes() {
    const box = svg('svg', { width: 0, height: 0, 'aria-hidden': 'true', class: 'fc-depth-filter-box' });
    const defs = svg('defs');
    for (const [id, [tag, attribute, value]] of Object.entries(shapes)) {
      if (document.getElementById(id)) continue;
      const clip = svg('clipPath', { id, clipPathUnits: 'objectBoundingBox' });
      clip.append(svg(tag, { [attribute]: value }));
      defs.append(clip);
    }
    if (defs.childNodes.length) { box.append(defs); document.body.prepend(box); }
  }

  function builtInShape(name) {
    const id = name === 'paper' ? 'paper-edge-clip' : name === 'treasure' ? 'map-wave-clip' :
      name === 'tech' ? 'hud-frame-4' : /^tech[1-6]$/.test(name) ? 'hud-frame-' + name.slice(-1) :
        /^paint[1-6]$/.test(name) ? 'mn-paint-clip-' + name.slice(-1) : '';
    return id ? 'url(#' + id + ')' : '';
  }

  function asShape(value) {
    return typeof value === 'string' && value !== 'none' && value.length < 18000 &&
      (/^(?:polygon|circle|ellipse|inset|path)\([^;<>]*$/i.test(value) || /^url\(#(?:paper-edge-clip|map-wave-clip|hud-frame-[1-6]|mn-paint-clip-[1-6])\)$/.test(value)) &&
      (typeof CSS === 'undefined' || CSS.supports('clip-path', value)) ? value : '';
  }

  function createLayer(state) {
    const frame = state.frame;
    if (state.cast) return;
    const cast = state.cast = document.createElement('div');
    cast.className = 'fc-depth-cast';
    const silhouette = state.silhouette = document.createElement('div');
    silhouette.className = 'fc-depth-silhouette';
    cast.append(silhouette);
    cast.setAttribute('aria-hidden', 'true');
    cast.setAttribute('contenteditable', 'false');
    frame.prepend(cast);
    const box = state.filterBox = svg('svg', { width: 0, height: 0, 'aria-hidden': 'true', class: 'fc-depth-filter-box' });
    const filter = state.filter = svg('filter', { id: 'fc-depth-shape-' + ++nextFilter, x: '-92%', y: '-92%', width: '284%', height: '284%',
      'color-interpolation-filters': 'sRGB' });
    const defs = svg('defs');
    defs.append(filter); box.append(defs); cast.append(box);
  }

  function shapeFilter(state, shape, layers, inset) {
    if (!shape || !layers.length) {
      if (state.cast) state.cast.hidden = true;
      return false;
    }
    createLayer(state);
    const { filter, silhouette } = state;
    state.cast.hidden = false;
    state.cast.style.inset = inset || '0';
    silhouette.style.clipPath = shape;
    state.cast.style.filter = 'url(#' + filter.id + ')';
    const nodes = [];
    const merged = svg('feMerge');
    layers.forEach((layer, i) => {
      const morph = layer.spread ? 'm' + i : 'SourceAlpha';
      if (layer.spread) {
        const dilate = layer.inset ? layer.spread < 0 : layer.spread > 0;
        nodes.push(svg('feMorphology', { in: 'SourceAlpha', operator: dilate ? 'dilate' : 'erode',
          radius: Math.abs(layer.spread), result: morph }));
      }
      nodes.push(svg('feGaussianBlur', { in: morph, stdDeviation: layer.blur / 2, result: 'b' + i }),
        svg('feOffset', { in: 'b' + i, dx: layer.x, dy: layer.y, result: 'o' + i }),
        svg('feComposite', { in: layer.inset ? 'SourceAlpha' : 'o' + i, in2: layer.inset ? 'o' + i : 'SourceAlpha',
          operator: 'out', result: 'masks' + i }));
      // CSS color-mix multiplies the opacity of supplied RGBA colors as well.
      nodes.push(svg('feFlood', { 'flood-color': layer.color, 'flood-opacity': layer.opacity, result: 'ink' + i }),
        svg('feComposite', { in: 'ink' + i, in2: 'masks' + i, operator: 'in', result: 'shade' + i }));
      merged.append(svg('feMergeNode', { in: 'shade' + i }));
    });
    filter.replaceChildren(...nodes, merged);
    return true;
  }

  function layerFor(host) {
    let state = states.get(host);
    if (state) {
      if (state.frame.parentNode !== host) host.prepend(state.frame);
      return state;
    }
    const frame = document.createElement('div');
    frame.className = 'fc-depth-plane';
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('contenteditable', 'false');
    const face = document.createElement('div');
    face.className = 'fc-depth-face';
    const inset = document.createElement('div');
    inset.className = 'fc-depth-inset';
    frame.append(face, inset);
    host.prepend(frame);
    state = { host, frame, face, inset };
    states.set(host, state);
    if (!host.matches('[data-depth-preview]')) sources.add(state);
    return state;
  }

  function apply(host, source = {}, options = {}) {
    const state = layerFor(host);
    state.source = source;
    state.options = options;
    const opacity = backgroundOpacity(source.cardBgOpacity ?? source.bgAlpha);
    const tone = options.dark ?? document.documentElement.dataset.theme === 'dark';
    const settings = overrides.get(host)?.style || from(source);
    const shape = asShape(options.shape);
    const paint = !options.transparent;
    const rotate = parseFloat(host.dataset.rotate) || 0;
    const resolved = paint ? effect({ ...settings, angle: settings.angle - rotate }, opacity, tone ? 'dark' : 'light') : { mode: 'flat', layers: [] };
    host.dataset.fcDepth = resolved.mode;
    host.dataset.fcDepthFace = String(paint && options.paintFace !== false);
    host.dataset.fcDepthShaped = String(Boolean(shape));
    host.dataset.fcDepthClear = String(opacity === 0);
    host.dataset.fcDepthEdge = String(Boolean(options.paintFace === false));
    host.style.setProperty('--fc-depth-alpha', String(opacity));
    state.face.style.opacity = String(opacity);
    state.face.style.background = options.background || '';
    state.face.style.inset = options.faceInset || '';
    state.face.style.clipPath = shape;
    state.face.hidden = !paint || options.paintFace === false;
    const shaped = shapeFilter(state, shape, resolved.layers, options.shapeInset);
    host.style.setProperty('--fc-depth-outside', !shaped && resolved.mode === 'raised' ? shadowString(resolved.layers) : 'none');
    state.inset.style.boxShadow = !shaped && resolved.mode === 'recessed' ? shadowString(resolved.layers) : 'none';
    state.inset.hidden = shaped || resolved.mode !== 'recessed';
    return { ...resolved, opacity };
  }

  function setOverride(host, raw, owner) {
    if (raw) overrides.set(host, { style: normalize(raw), owner });
    else if (!owner || overrides.get(host)?.owner === owner) overrides.delete(host);
    const state = states.get(host);
    if (state) apply(host, state.source, state.options);
  }

  if (typeof document !== 'undefined') {
    new MutationObserver((entries) => {
      for (const { target } of entries) {
        const state = states.get(target);
        if (state) apply(target, state.source, state.options);
      }
    }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['data-rotate'] });
    if (document.body) installBuiltInShapes();
    else document.addEventListener('DOMContentLoaded', installBuiltInShapes, { once: true });
    new MutationObserver(() => {
      for (const state of sources) {
        if (!state.host.isConnected) sources.delete(state);
        else apply(state.host, state.source, state.options);
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent'] });
    new MutationObserver((records) => {
      if (!records.some((entry) => Array.from(entry.removedNodes).some((node) => node.nodeType === 1 &&
        (node.matches('[data-fc-depth]') || node.querySelector('[data-fc-depth]'))))) return;
      for (const state of sources) if (!state.host.isConnected) sources.delete(state);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  function computeGroupOutline(rects) {
    if (!rects || rects.length === 0) return null;
    var ys = [];
    rects.forEach(function (r) { ys.push(r.t, r.b); });
    ys.sort(function (a, b) { return a - b; });
    var bands = [];
    for (var i = 0; i < ys.length - 1; i++) {
      if (ys[i + 1] - ys[i] < 0.01) continue; // 重复 y 缘合并
      var mid = (ys[i] + ys[i + 1]) / 2;
      var xs = [];
      rects.forEach(function (r) {
        if (r.t <= mid && r.b >= mid) xs.push([r.l, r.r]);
      });
      if (xs.length === 0) continue;
      xs.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
      var merged = [];
      xs.forEach(function (iv) {
        var last = merged[merged.length - 1];
        if (last && iv[0] <= last[1]) { if (iv[1] > last[1]) last[1] = iv[1]; }
        else merged.push([iv[0], iv[1]]);
      });
      bands.push({ y0: ys[i], y1: ys[i + 1], ints: merged });
    }
    if (bands.length === 0) return null;
    // 边集合（精确浮点键）：竖直段每带每区间端点整带高；水平段每带上下缘。
    var edges = {};
    function edgeKey(x1, y1, x2, y2) {
      if (y1 === y2) {
        return (x1 < x2) ? 'H' + x1 + ',' + y1 + '|' + x2 + ',' + y2
                         : 'H' + x2 + ',' + y2 + '|' + x1 + ',' + y1;
      }
      return (y1 < y2) ? 'V' + x1 + ',' + y1 + '|' + x2 + ',' + y2
                       : 'V' + x2 + ',' + y2 + '|' + x1 + ',' + y1;
    }
    function addEdge(x1, y1, x2, y2) {
      var k = edgeKey(x1, y1, x2, y2);
      if (edges[k]) delete edges[k]; else edges[k] = [x1, y1, x2, y2];
    }
    // 竖直段：每带每区间端点整带高。
    bands.forEach(function (b) {
      b.ints.forEach(function (iv) {
        addEdge(iv[0], b.y0, iv[0], b.y1);
        addEdge(iv[1], b.y0, iv[1], b.y1);
      });
    });
    // 水平段：每共享边界只加一次（XOR 对称），首/末/空洞缘=整区间。
    function xorH(below, above, y) {
      var evs = [];
      below.forEach(function (iv) { evs.push([iv[0], 1, 'a']); evs.push([iv[1], -1, 'a']); });
      above.forEach(function (iv) { evs.push([iv[0], 1, 'b']); evs.push([iv[1], -1, 'b']); });
      evs.sort(function (p, q) { return p[0] - q[0]; }); // 稳定排序：同 x 保持插入序
      var aC = 0, bC = 0, out = [], cur = null;
      evs.forEach(function (ev) {
        var inBefore = (aC > 0) !== (bC > 0);
        if (ev[2] === 'a') aC += ev[1]; else bC += ev[1];
        var inAfter = (aC > 0) !== (bC > 0);
        if (inAfter && !inBefore) cur = ev[0];
        else if (inBefore && !inAfter && cur !== null) {
          if (ev[0] > cur + 1e-9) out.push([cur, ev[0]]); // 同 x 起闭=零长段丢弃
          cur = null;
        }
      });
      return out;
    }
    bands.forEach(function (b, bi) {
      var prev = bi > 0 ? bands[bi - 1] : null;
      var next = bi < bands.length - 1 ? bands[bi + 1] : null;
      var hasPrev = !!prev && prev.y1 === b.y0; // 同出 ys 数组元素，严格等值
      var hasNext = !!next && b.y1 === next.y0;
      if (!hasPrev) b.ints.forEach(function (iv) { addEdge(iv[0], b.y0, iv[1], b.y0); });
      if (!hasNext) b.ints.forEach(function (iv) { addEdge(iv[0], b.y1, iv[1], b.y1); });
      if (hasNext) xorH(b.ints, next.ints, b.y1).forEach(function (iv) {
        addEdge(iv[0], b.y1, iv[1], b.y1);
      });
    });
    var list = Object.keys(edges).map(function (k) { return edges[k]; });
    if (list.length === 0) return null;
    // Eulerian 走环：邻接表（端点键→边序号），每环从未用边起点走到回起点；
    // 剩余边继续（多环）。触点/丁字点度数偶，任意配对在 nonzero 填充下
    // 渲染正确。
    var adj = {};
    function nodeKey(x, y) { return x + ',' + y; }
    var used = {};
    list.forEach(function (e, idx) {
      [nodeKey(e[0], e[1]), nodeKey(e[2], e[3])].forEach(function (n) {
        (adj[n] = adj[n] || []).push(idx);
      });
    });
    var rings = [];
    list.forEach(function (e, idx) {
      if (used[idx]) return;
      var cur = e, curIdx = idx;
      var startKey = nodeKey(cur[0], cur[1]);
      var curKey = nodeKey(cur[2], cur[3]);
      var ring = [[cur[0], cur[1]]]; // 起点入环
      while (true) {
        used[curIdx] = true;
        if (curKey === startKey) break; // 回到起点闭环
        // v10.28.26 修复：入环的是「到达节点」curKey（刚走完边的远端），
        // 而非边的第一端点——旧写法把 (0,200) 接到 (100,100) 再错连出
        // (0,200)-(200,0) 对角线，L 形剪影被走成三角形（电池 U1/U2 实证）
        var cc = curKey.split(',');
        ring.push([parseFloat(cc[0]), parseFloat(cc[1])]);
        var cands = adj[curKey], next = -1;
        for (var ci = 0; ci < cands.length; ci++) {
          if (!used[cands[ci]]) { next = cands[ci]; break; }
        }
        if (next === -1) break; // 理论不可达（度数偶保护）
        cur = list[next];
        curIdx = next;
        curKey = (nodeKey(cur[0], cur[1]) === curKey) ? nodeKey(cur[2], cur[3]) : nodeKey(cur[0], cur[1]);
      }
      if (ring.length > 2) rings.push(ring);
    });
    // 环 → path：去连续共线点（竖直链拼接点）→ 面积定凸 → 凸角圆弧、凹角直角
    var parts = [];
    rings.forEach(function (ring) {
      var pts = [ring[0]];
      for (var i = 1; i < ring.length; i++) {
        var p = ring[i];
        var last = pts[pts.length - 1];
        if (Math.abs(p[0] - last[0]) < 1e-6 && Math.abs(p[1] - last[1]) < 1e-6) continue;
        if (pts.length >= 2) {
          var p2 = pts[pts.length - 2];
          var v1x = last[0] - p2[0], v1y = last[1] - p2[1];
          var v2x = p[0] - last[0], v2y = p[1] - last[1];
          if (Math.abs(v1x * v2y - v1y * v2x) < 1e-6 && v1x * v2x + v1y * v2y >= 0) {
            pts[pts.length - 1] = p; // 共线延伸 → 替换末点
            continue;
          }
        }
        pts.push(p);
      }
      if (pts.length < 3) return;
      // 环首尾跨闭共线：首点与末点、次点共线则去首点；末点与首点、次末点共线则去末点
      var n = pts.length;
      var flx = pts[n - 1][0] - pts[0][0], fly = pts[n - 1][1] - pts[0][1];
      var fsx = pts[1][0] - pts[0][0], fsy = pts[1][1] - pts[0][1];
      if (Math.abs(flx * fsy - fly * fsx) < 1e-6 && flx * fsx + fly * fsy >= 0) pts.shift();
      n = pts.length;
      var llx = pts[n - 2][0] - pts[n - 1][0], lly = pts[n - 2][1] - pts[n - 1][1];
      var lsx = pts[0][0] - pts[n - 1][0], lsy = pts[0][1] - pts[n - 1][1];
      if (Math.abs(llx * lsy - lly * lsx) < 1e-6 && llx * lsx + lly * lsy >= 0) pts.pop();
      n = pts.length;
      if (n < 3) return;
      // 面积（y-down 坐标，符号即环向）
      var area = 0;
      for (var j = 0; j < n; j++) {
        var a = pts[j], b = pts[(j + 1) % n];
        area += a[0] * b[1] - b[0] * a[1];
      }
      if (Math.abs(area) < 1) return; // 退化环跳过
      function rd(v) { return Math.round(v * 10) / 10; }
      var d = '';
      pts.forEach(function (pp, j) {
        var prev = pts[(j - 1 + n) % n];
        var next = pts[(j + 1) % n];
        var u1x = pp[0] - prev[0], u1y = pp[1] - prev[1];
        var u2x = next[0] - pp[0], u2y = next[1] - pp[1];
        var l1 = Math.sqrt(u1x * u1x + u1y * u1y);
        var l2 = Math.sqrt(u2x * u2x + u2y * u2y);
        var cross = u1x * u2y - u1y * u2x;
        var convex = (cross > 0) === (area > 0) && Math.abs(cross) > 1e-6;
        var rr = convex ? Math.min(14, l1 / 2, l2 / 2) : 0;
        if (rr >= 1) {
          var ax = pp[0] - rr * u1x / l1, ay = pp[1] - rr * u1y / l1;
          var bx = pp[0] + rr * u2x / l2, by = pp[1] + rr * u2y / l2;
          d += ' L' + rd(ax) + ' ' + rd(ay) +
               ' A' + rd(rr) + ' ' + rd(rr) + ' 0 0 ' + (cross > 0 ? 1 : 0) + ' ' +
               rd(bx) + ' ' + rd(by);
        } else {
          d += ' L' + rd(pp[0]) + ' ' + rd(pp[1]);
        }
      });
      parts.push('M' + rd(pts[0][0]) + ' ' + rd(pts[0][1]) + d + 'Z');
    });
    return parts.length ? parts.join(' ') : null;
  }

  function refresh(host, source) {
    const state = states.get(host);
    if (state) apply(host, source, state.options);
  }

  return { VERSION, DEFAULT, normalize, from, wrap, offset, fromOffset, backgroundOpacity, effect, shadowString, apply, refresh, setOverride, groupOutline: computeGroupOutline, builtInShape, edgeColors, color };
});
