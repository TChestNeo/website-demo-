(function (root) {
  'use strict';
  const M = root.FCChartModel;
  const TAU = Math.PI * 2;
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const polar = (cx, cy, r, a) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  const compact = (x) => Math.round(x * 1000) / 1000;
  const coord = (p) => p.map(compact).join(' ');
  const valid = Number.isFinite;
  const sum = (values) => {
    const normalized = M.scaled(values);
    return normalized.units * normalized.scale;
  };
  const fractionOf = (v, total) => total.units ? (v / total.scale) / total.units : 0;

  function range(values, layout, zero) {
    let low = Infinity, high = -Infinity;
    for (const value of values) if (valid(value)) { low = Math.min(low, value); high = Math.max(high, value); }
    if (!valid(low)) { low = 0; high = 1; }
    if (zero) { low = Math.min(0, low); high = Math.max(0, high); }
    if (layout.mode === 'fixed' && valid(layout.min) && valid(layout.max) && layout.min < layout.max) return [layout.min, layout.max];
    if (low === high) {
      if (low === 0) return [0, 1];
      return low > 0 ? [Math.min(0, low / 2), high] : [low, Math.max(0, high / 2)];
    }
    return [low, high];
  }

  function ticks(domain, count, step) {
    const [low, high] = domain;
    if (valid(step) && step > 0 && Number.isFinite((high - low) / step) && (high - low) / step >= 1 && (high - low) / step < 20) {
      const result = [];
      for (let i = 0, v = Math.ceil(low / step) * step; i < 22 && v <= high; i++, v += step) result.push(v);
      return result;
    }
    return Array.from({ length: count + 1 }, (_, index) => M.interpolate(low, high, index / count));
  }

  function mentionPartial(c) {
    if (c.model.dataset.series.length > 1 && !c.multi) c.notice(c.t('primaryOnly'));
  }

  function radar(c) {
    const { model: m, rows, series, w, h } = c;
    if (rows.length < 3 || !series.length) return c.notice(c.t('radarMin'));
    const { layout: l, style: s } = m;
    const outside = l.radarNamePosition === 'outside';
    const side = outside ? Math.min(w * .26, Math.max(24, ...rows.map((row) => Math.min(100, c.measure(row.label || '—') * .73)))) : 9;
    const vertical = outside ? Math.min(30, h * .13) : 9;
    const box = { x: side, y: vertical, w: Math.max(2, w - side * 2), h: Math.max(2, h - vertical * 2) };
    const cx = box.x + box.w * l.centerX / 100, cy = box.y + box.h * l.centerY / 100;
    const r = Math.max(2, Math.min(cx - box.x, box.x + box.w - cx, cy - box.y, box.y + box.h - cy) * .96);
    const angles = rows.map((_, i) => (l.rotation / 180 * Math.PI) + (l.reverse ? -1 : 1) * i * TAU / rows.length);
    const points = (radius) => angles.map((angle) => polar(cx, cy, radius, angle).map(compact).join(',')).join(' ');
    const globalDomain = range(rows.flatMap((row) => series.map((set) => row.values[set.id])), l.range, true);
    const domains = rows.map((row) => l.range.mode === 'axis'
      ? range(series.map((set) => row.values[set.id]), { mode: 'fixed', min: row.min, max: row.max }, true)
      : globalDomain);
    const baseLevels = s.grid.levels;
    const realSteps = ticks(globalDomain, baseLevels, l.range.step);
    const levels = l.range.mode === 'axis' ? Array.from({ length: baseLevels }, (_, i) => (i + 1) / baseLevels) :
      [...new Set([...realSteps.map((value) => clamp(M.ratio(value, ...globalDomain))).filter((t) => t > 0), 1])].sort((a, b) => a - b);
    for (let i = levels.length - 1; i >= 0; i--) {
      const radius = r * levels[i];
      const attrs = { ...c.grid(s.grid.alternate && i % 2 === 0 ? c.tint : 'none') };
      if (s.grid.shape === 'circle') c.node('circle', { cx, cy, r: radius, ...attrs });
      else c.node('polygon', { points: points(radius), ...attrs });
    }
    if (s.grid.axes) angles.forEach((angle) => {
      const edge = polar(cx, cy, r, angle);
      c.line(cx, cy, ...edge, c.grid());
    });
    if (s.grid.ticks && h > 105) levels.forEach((level) => {
      const value = l.range.mode === 'axis' ? Math.round(level * 100) + '%' : c.format(M.interpolate(...globalDomain, level));
      c.label(cx + 4, cy - r * level + 5, value, 'start', { muted: true });
    });
    if (l.range.mode === 'axis' && s.grid.axes) rows.forEach((row, index) => {
      if (!(valid(row.step) && row.step > 0)) return;
      const angle = angles[index];
      for (const value of ticks(domains[index], baseLevels, row.step)) {
        const level = M.ratio(value, ...domains[index]);
        if (level <= 0 || level > 1) continue;
        const [x, y] = polar(cx, cy, r * level, angle);
        const dx = -Math.sin(angle) * 2.4, dy = Math.cos(angle) * 2.4;
        c.line(x - dx, y - dy, x + dx, y + dy, c.grid());
        if (s.grid.ticks && h > 165 && rows.length <= 7) {
          c.label(x + dx * 2, y + dy * 2, c.format(value), 'start', { muted: true });
        }
      }
    });
    if (l.radarNamePosition !== 'none') {
      rows.forEach((row, i) => {
        if (row.hideLabel) return;
        const angle = angles[i];
        const rName = outside ? r + l.labelGap : Math.max(2, r - l.labelGap);
        const [x, y] = polar(cx, cy, rName, angle);
        const align = Math.cos(angle) > .28 ? 'start' : Math.cos(angle) < -.28 ? 'end' : 'middle';
        c.label(x, y + 3, row.label || String(i + 1), outside ? align : 'middle',
          { width: Math.max(16, outside ? side + 10 : r * .75), hover: row.label });
      });
    }
    series.forEach((set, seriesIndex) => {
      const paint = c.color(set, seriesIndex);
      const values = rows.map((row, i) => valid(row.values[set.id])
        ? polar(cx, cy, r * clamp(M.ratio(row.values[set.id], ...domains[i])), angles[i]) : null);
      if (values.every(Boolean)) {
        c.node('polygon', { points: values.map((point) => point.map(compact).join(',')).join(' '),
          fill: s.marks.fill ? c.fill(paint, s.marks.gradientEnd) : 'none', 'fill-opacity': s.marks.areaAlpha,
          ...c.stroke(set.border || s.marks.line || paint, seriesIndex) });
      } else if (s.marks.outline) {
        for (let i = 0; i < values.length; i++) {
          const prev = values[(i + values.length - 1) % values.length], value = values[i];
          if (prev && value) c.line(...prev, ...value, c.stroke(set.border || paint, seriesIndex));
        }
      }
      values.forEach((point, i) => {
        if (!point) return;
        const row = rows[i], value = row.values[set.id];
        c.point(...point, paint, { row, set, value, range: domains[i] });
        if (!row.hideLabel && ['value', 'both', 'percent'].includes(l.labels.mode)) {
          c.label(point[0], point[1] - 8, l.labels.mode === 'percent' ? c.percent(clamp(M.ratio(value, ...domains[i]))) :
            c.labelValue(row.label, value), 'middle', { label: true });
        }
      });
    });
    if (l.range.mode === 'axis') c.notice(c.t('normalized'));
    if (l.range.mode === 'fixed' && !(valid(l.range.min) && valid(l.range.max) && l.range.min < l.range.max)) c.notice(c.t('badRange'));
  }

  function sector(cx, cy, outside, inside, a, b, corner) {
    const direction = b > a ? 1 : -1;
    const sweep = direction > 0 ? 1 : 0;
    const span = Math.abs(b - a);
    if (span >= TAU - .0001) {
      const mid = a + direction * Math.PI;
      const big = 'A ' + outside + ' ' + outside + ' 0 0 ' + sweep + ' ';
      let path = 'M ' + coord(polar(cx, cy, outside, a)) + ' ' + big + coord(polar(cx, cy, outside, mid)) +
        ' ' + big + coord(polar(cx, cy, outside, b));
      if (inside > 0) {
        const cut = 'A ' + inside + ' ' + inside + ' 0 0 ' + (1 - sweep) + ' ';
        path += 'Z M ' + coord(polar(cx, cy, inside, b)) + ' ' + cut + coord(polar(cx, cy, inside, mid)) +
          ' ' + cut + coord(polar(cx, cy, inside, a));
      }
      return path + ' Z';
    }
    const k = Math.min(corner, (outside - inside) / 2, outside * span / 4);
    const outerStart = a + direction * k / outside, outerEnd = b - direction * k / outside;
    const q = (p, dest) => ' Q ' + coord(p) + ' ' + coord(dest);
    const outer = ' A ' + outside + ' ' + outside + ' 0 ' + (span - 2 * k / outside > Math.PI ? 1 : 0) + ' ' + sweep + ' ';
    let path = 'M ' + coord(polar(cx, cy, outside - k, a)) + q(polar(cx, cy, outside, a), polar(cx, cy, outside, outerStart)) +
      outer + coord(polar(cx, cy, outside, outerEnd)) + q(polar(cx, cy, outside, b), polar(cx, cy, outside - k, b));
    if (inside <= 0) return path + ' L ' + coord([cx, cy]) + ' Z';
    const ki = Math.min(k, inside * span / 4);
    const innerEnd = b - direction * ki / inside, innerStart = a + direction * ki / inside;
    const arc = ' A ' + inside + ' ' + inside + ' 0 ' + (span - 2 * ki / inside > Math.PI ? 1 : 0) + ' ' + (1 - sweep) + ' ';
    return path + ' L ' + coord(polar(cx, cy, inside + ki, b)) + q(polar(cx, cy, inside, b), polar(cx, cy, inside, innerEnd)) +
      arc + coord(polar(cx, cy, inside, innerStart)) + q(polar(cx, cy, inside, a), polar(cx, cy, inside + ki, a)) + ' Z';
  }

  function polarCharts(c) {
    const { model: m, rows, series, w, h } = c;
    const { layout: l, style: s, type } = m;
    const half = type === 'semi' || type === 'gauge';
    const ringOnly = type === 'ring' || type === 'gauge';
    const outsideLabels = l.labels.position === 'outside' || l.labels.position === 'auto' && w >= 250 && h >= 142 && rows.length <= 9;
    const surface = outsideLabels && !ringOnly ? Math.min(65, w * .19) : 8;
    const cx = w * Math.max(.10, Math.min(.90, l.centerX / 100));
    const cy = half ? Math.min(h - 12, Math.max(h * .45, h * l.centerY / 100 + h * .25)) : h * Math.max(.11, Math.min(.89, l.centerY / 100));
    const radius = Math.max(3, Math.min(cx - surface, w - cx - surface, cy - 7, half ? h - 9 : h - cy - 7) * l.outer / 100);
    const sin = l.reverse ? -1 : 1;
    const start = (l.rotation + (half ? -90 : 0)) * Math.PI / 180;
    const sweep = (half ? Math.PI : TAU) * sin;
    const inside = ['pie', 'exploded', 'rose'].includes(type) ? 0 : radius * l.inner / 100;
    const sets = type === 'rings' ? series : series.slice(0, 1);
    const each = (radius - inside) / Math.max(1, sets.length);
    let primary = null;
    let ignored = false;
    let usable = false;
    sets.forEach((set, seriesIndex) => {
      const items = rows.map((row) => ({ row, value: row.values[set.id] }));
      if (items.some((entry) => entry.value < 0)) ignored = true;
      const values = items.filter((entry) => entry.value > 0);
      if (l.sort !== 'original') values.sort((a, b) => l.sort === 'asc' ? a.value - b.value : b.value - a.value);
      const total = M.scaled(values.map((entry) => entry.value));
      if (seriesIndex === 0) primary = { total, values };
      const outer = radius - seriesIndex * each;
      const inner = type === 'rings' ? Math.max(inside, outer - each + Math.min(3, each * .2)) : inside;
      if (ringOnly) {
        const ratio = fractionOf(sum(values.map((entry) => entry.value)), M.scaled([l.target]));
        const localRatio = total.units * (total.scale / l.target);
        const normalized = Number.isFinite(ratio) ? ratio : localRatio;
        if (normalized > 0) usable = true;
        c.node('path', { d: sector(cx, cy, outer, inner, start, start + sweep, l.sliceRadius),
          fill: c.tint, 'fill-rule': 'evenodd' });
        if (normalized > 0) {
          const paint = c.color(set, seriesIndex);
          const item = c.node('path', { d: sector(cx, cy, outer, inner, start, start + sweep * clamp(normalized), l.sliceRadius),
            fill: c.fill(paint), opacity: s.marks.alpha, 'fill-rule': 'evenodd' });
          c.mark(item, { row: values[0]?.row, set, value: total.units * total.scale, percent: normalized });
        }
        return;
      }
      if (!total.units) return;
      usable = true;
      let angle = start;
      const most = Math.max(...values.map((entry) => entry.value));
      values.forEach(({ row, value }, index) => {
        const share = fractionOf(value, total);
        const span = sweep * (type === 'rose' ? 1 / values.length : share);
        const mid = angle + span / 2;
        const gap = Math.min(Math.abs(span) * .33, l.sliceGap / Math.max(outer, 1)) * sin / 2;
        const outerR = type === 'rose' ? Math.max(1, outer * Math.sqrt(value / most)) : outer;
        const shift = row.emphasized || type === 'exploded' ? Math.min(9, radius * .09) : 0;
        const [sx, sy] = polar(cx, cy, shift, mid);
        const paint = c.color(row, index);
        const piece = c.node('path', {
          d: sector(sx, sy, outerR, inner, angle + gap, angle + span - gap, l.sliceRadius),
          fill: s.marks.fill ? c.fill(paint, row.gradientEnd) : 'none', 'fill-opacity': s.marks.alpha,
          ...c.stroke(row.border || s.marks.line || (s.marks.fill ? c.surface : paint), index, Math.min(1.3, s.marks.lineWidth)),
          'fill-rule': 'evenodd'
        });
        c.mark(piece, { row, set, value, percent: share });
        if (!row.hideLabel && seriesIndex === 0 && (l.labels.mode !== 'auto' || outsideLabels) && share > (outsideLabels ? .018 : .055)) {
          const text = l.labels.mode === 'auto' ? c.percent(share) : c.labelValue(row.label, value, share);
          const [px, py] = polar(sx, sy, outsideLabels ? outerR + 10 : (outerR + inner) / 2, mid);
          const align = outsideLabels ? (Math.cos(mid) < 0 ? 'end' : 'start') : 'middle';
          if (text && c.label(px, py + 3, text, align, { label: true, width: outsideLabels ? surface + 12 : outerR * .64 })) {
            if (outsideLabels && l.labels.leaders) c.line(...polar(sx, sy, outerR + 2, mid), px, py, { stroke: paint, 'stroke-opacity': .66 });
          }
        }
        angle += span;
      });
    });
    if (inside > 0) c.center(cx, cy - (half ? 4 : 0), inside, primary, ringOnly);
    if (!usable && !ringOnly) c.notice(c.t('positiveOnly'));
    if (ignored) c.notice(c.t('negativeIgnored'));
    if (l.inner >= l.outer && ['donut', 'semi', 'rings'].includes(type)) c.notice(c.t('outsideDiameter'));
    mentionPartial(c);
  }

  function cartesian(c) {
    const { model: m, rows, series, w, h } = c;
    const { type, layout: l, style: s } = m;
    if (!rows.length || !series.length) return c.notice(c.t('empty'));
    const horizontal = type === 'bar';
    const numeric = type === 'scatter' || type === 'bubble';
    const stacked = type === 'stacked' || type === 'percentStack';
    const percent = type === 'percentStack';
    const waterfall = type === 'waterfall';
    const hist = type === 'histogram';
    const boxPlot = type === 'box';
    let data = rows;
    if (hist) {
      const set = series[0];
      const values = rows.map((row) => row.values[set.id]).filter(valid);
      if (!values.length) return c.notice(c.t('empty'));
      const low = Math.min(...values), high = Math.max(...values);
      const count = low === high ? 1 : Math.min(18, Math.max(4, Math.round(Math.sqrt(values.length))));
      data = Array.from({ length: count }, (_, i) => ({ id: 'bin-' + i, slot: 0, values: { [set.id]: 0 },
        label: c.format(M.interpolate(low, high, i / count)) + '–' + c.format(M.interpolate(low, high, (i + 1) / count)) }));
      values.forEach((v) => data[low === high ? 0 : Math.min(count - 1, Math.floor(clamp(M.ratio(v, low, high)) * count))].values[set.id]++);
    }
    const hasNumber = data.some((row) => series.some((set) => valid(row.values[set.id])));
    if (!hasNumber) return c.notice(c.t('empty'));
    if (numeric && !data.some((row) => valid(row.x) && (type !== 'bubble' || valid(row.size) && row.size >= 0))) return c.notice(c.t(type === 'bubble' ? 'mapBubble' : 'mapX'));
    let totals = [];
    if (stacked) totals = data.map((row) => {
      const raw = series.map((set) => row.values[set.id]).filter(valid);
      const positive = raw.filter((v) => v >= 0);
      const negative = raw.filter((v) => v < 0);
      return { positive: M.scaled(positive), negative: M.scaled(negative) };
    });
    const scaleForStack = stacked && !percent ? Math.max(1, ...totals.map((x) => Math.max(x.negative.scale, x.positive.scale))) : 1;
    const accumulated = [];
    if (waterfall) {
      const values = data.map((row) => row.values[series[0].id]);
      const scale = M.scaled(values).scale;
      let value = 0;
      for (const next of values) {
        const start = value;
        if (valid(next)) value += next / scale;
        accumulated.push({ start, end: value, scale });
      }
    }
    const yValues = stacked ? totals.flatMap((x) => percent ? [x.positive.units ? 1 : 0, x.negative.units ? -1 : 0] :
      [x.positive.units * (x.positive.scale / scaleForStack), x.negative.units * (x.negative.scale / scaleForStack)]) :
      waterfall ? accumulated.flatMap((x) => [x.start, x.end]) : data.flatMap((row) => series.map((set) => row.values[set.id]));
    const valueDomain = range(yValues, stacked || waterfall ? {} : l.range, true);
    const xDomain = numeric ? range(data.map((row) => row.x), {}, false) : [0, data.length - 1];
    const left = horizontal ? Math.min(w * .27, 96) : s.grid.ticks && w > 110 ? Math.min(72, Math.max(31, c.measure(c.format(valueDomain[1])) + 8)) : 12;
    const top = 12, right = 11, bottom = horizontal || numeric ? 18 : 25;
    const width = Math.max(6, w - left - right), height = Math.max(6, h - top - bottom);
    const axisX = (v) => left + clamp(M.ratio(v, ...xDomain)) * width;
    const cart = (v) => clamp(M.ratio(v, ...valueDomain));
    const axisY = (v) => top + (1 - cart(v)) * height;
    const horizontalX = (v) => left + cart(v) * width;
    const baseline = horizontal ? horizontalX(0) : axisY(0);
    const band = (horizontal ? height : width) / data.length;
    const barCenter = (i) => (horizontal ? top : left) + band * (i + .5);
    const tickValues = ticks(valueDomain, Math.min(7, s.grid.levels), !stacked && !waterfall ? l.range.step : null);
    const valueLabels = (n) => percent ? c.percent(n) :
      c.format(n * (stacked ? scaleForStack : waterfall ? accumulated[0].scale : 1));
    for (let i = 0; i < tickValues.length; i++) {
      const value = tickValues[i], p = horizontal ? horizontalX(value) : axisY(value);
      if (s.grid.alternate && i % 2 && i > 0) {
        const before = horizontal ? horizontalX(tickValues[i - 1]) : axisY(tickValues[i - 1]);
        c.node('rect', horizontal ? { x: before, y: top, width: p - before, height, fill: c.tint } :
          { x: left, y: p, width, height: before - p, fill: c.tint });
      }
      if (s.grid.axes) horizontal ? c.line(p, top, p, top + height, c.grid()) : c.line(left, p, left + width, p, c.grid());
      if (s.grid.ticks) c.label(horizontal ? p : left - 5, horizontal ? top + height + 13 : p + 3, valueLabels(value),
        horizontal ? 'middle' : 'end', { muted: true, width: horizontal ? 48 : left });
    }
    if (s.grid.axes) {
      if (horizontal) c.line(baseline, top, baseline, top + height, { stroke: c.axis });
      else c.line(left, baseline, left + width, baseline, { stroke: c.axis });
    }
    if (numeric) {
      const points = data.filter((row) => valid(row.x) && (type !== 'bubble' || valid(row.size) && row.size >= 0));
      const max = Math.max(1, ...points.map((row) => row.size || 0));
      if (s.grid.ticks) ticks(xDomain, 4).forEach((v) => c.label(axisX(v), top + height + 15, c.format(v), 'middle', { muted: true }));
      for (const row of points) for (const [j, set] of series.entries()) {
        const v = row.values[set.id];
        if (!valid(v)) continue;
        const x = axisX(row.x), y = axisY(v);
        c.point(x, y, c.color(series.length > 1 ? set : row, j), { row, set, value: v },
          type === 'bubble' ? Math.min(22, 3 + Math.sqrt(row.size / max) * Math.min(w, h) * .075) : undefined);
        if (!row.hideLabel && l.labels.mode !== 'auto') c.label(x, y - 8, c.labelValue(row.label, v), 'middle', { label: true });
      }
      if (points.length < data.length) c.notice(c.t(type === 'bubble' ? 'mapBubble' : 'mapX'));
      return;
    }
    const useAxisNames = !numeric && !(horizontal && band < 9);
    if (useAxisNames && l.labels.mode !== 'none') {
      const interval = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor((horizontal ? height : width) / (horizontal ? 14 : 37)))));
      data.forEach((row, i) => {
        if (i % interval || row.hideLabel) return;
        c.label(horizontal ? left - 5 : barCenter(i), horizontal ? barCenter(i) + 4 : top + height + 15, row.label || String(i + 1),
          horizontal ? 'end' : 'middle', { muted: true, width: horizontal ? left - 3 : Math.max(19, band * interval - 5) });
      });
    }
    if (boxPlot) {
      for (const [index, set] of series.entries()) {
        const values = data.map((row) => row.values[set.id]).filter(valid).sort((a, b) => a - b);
        if (!values.length) continue;
        const q = (t) => {
          const i = (values.length - 1) * t;
          return M.interpolate(values[Math.floor(i)], values[Math.ceil(i)], i % 1);
        };
        const [min, lo, med, hi, max] = [q(0), q(.25), q(.5), q(.75), q(1)];
        const x = left + width * (index + .5) / series.length, span = Math.min(44, width / series.length * .56);
        const paint = c.color(set, index);
        c.line(x, axisY(min), x, axisY(max), { stroke: paint });
        c.line(x - span / 3, axisY(min), x + span / 3, axisY(min), { stroke: paint });
        c.line(x - span / 3, axisY(max), x + span / 3, axisY(max), { stroke: paint });
        const body = c.node('rect', { x: x - span / 2, y: axisY(hi), width: span, height: Math.max(1, axisY(lo) - axisY(hi)),
          fill: paint, 'fill-opacity': .24, stroke: paint, rx: 3 });
        c.line(x - span / 2, axisY(med), x + span / 2, axisY(med), { stroke: paint, 'stroke-width': 2 });
        c.mark(body, { set, value: med, range: [min, max] });
      }
      return;
    }
    const lineSets = type === 'line' || type === 'area' ? series : type === 'mixed' ? series.filter((set) => set.kind !== 'column') : [];
    const barSets = series.filter((set) => !lineSets.includes(set));
    data.forEach((row, i) => {
      let plus = 0, minus = 0;
      barSets.forEach((set, j) => {
        const actual = row.values[set.id];
        if (!valid(actual)) return;
        const normalized = stacked ? percent ? actual >= 0 ? fractionOf(actual, totals[i].positive) : -fractionOf(actual, totals[i].negative) :
          actual / scaleForStack : actual;
        const startValue = waterfall ? accumulated[i].start : stacked ? normalized >= 0 ? plus : minus : 0;
        const endValue = waterfall ? accumulated[i].end : startValue + normalized;
        if (stacked) { if (normalized >= 0) plus = endValue; else minus = endValue; }
        const breadth = band * .7 / (stacked ? 1 : Math.max(1, barSets.length));
        const middle = barCenter(i) - (stacked ? 0 : band * .35 - breadth * (j + .5));
        const a = horizontal ? horizontalX(startValue) : axisY(startValue);
        const b = horizontal ? horizontalX(endValue) : axisY(endValue);
        const geometry = horizontal ? { x: Math.min(a, b), y: middle - breadth * .46, width: Math.abs(a - b), height: breadth * .92 } :
          { x: middle - breadth * .46, y: Math.min(a, b), width: breadth * .92, height: Math.abs(a - b) };
        const colorSource = series.length > 1 ? set : row;
        const paint = c.color(colorSource, i + j, actual, waterfall);
        const shape = c.node('rect', { ...geometry, rx: Math.min(4, breadth / 4), fill: s.marks.fill ? c.fill(paint, row.gradientEnd) : 'none',
          'fill-opacity': s.marks.alpha, ...(colorSource.border || s.marks.line || !s.marks.fill ? c.stroke(colorSource.border || s.marks.line || paint, j, Math.min(1.25, s.marks.lineWidth)) : {}) });
        c.mark(shape, { row, set, value: actual, percent: percent ? Math.abs(normalized) : undefined });
        if (actual !== 0 && !row.hideLabel && l.labels.mode !== 'auto' && l.labels.mode !== 'name') {
          const inside = l.labels.position === 'inside';
          const below = l.labels.position === 'below';
          c.label(horizontal ? (inside ? (a + b) / 2 : b + (actual > 0 ? 4 : -4)) : middle,
            horizontal ? middle + 4 : inside ? (a + b) / 2 + 3 : b + (below || actual < 0 ? 12 : -6),
            c.labelValue(row.label, actual, percent ? Math.abs(normalized) : undefined),
            horizontal && !inside ? actual > 0 ? 'start' : 'end' : 'middle',
            { label: true, width: horizontal ? 120 : Math.max(26, breadth + 14) });
        }
        if (waterfall && i + 1 < data.length) c.line(middle + breadth / 2, b, barCenter(i + 1) - breadth / 2, b, { stroke: c.axis, 'stroke-dasharray': '3 3' });
      });
    });
    lineSets.forEach((set, j) => {
      const color = c.color(set, j);
      const groups = [];
      let points = [];
      for (const [i, row] of data.entries()) {
        const value = row.values[set.id];
        if (!valid(value)) { if (points.length) groups.push(points); points = []; continue; }
        points.push({ row, value, x: barCenter(i), y: axisY(value) });
      }
      if (points.length) groups.push(points);
      for (const group of groups) {
        const line = group.map((point, i) => (i ? 'L ' : 'M ') + coord([point.x, point.y])).join(' ');
        if ((type === 'area' || type === 'mixed' && set.kind === 'area') && s.marks.fill && group.length > 1) {
          c.node('path', { d: line + ' L ' + coord([group.at(-1).x, baseline]) + ' L ' + coord([group[0].x, baseline]) + ' Z',
            fill: c.fill(color), 'fill-opacity': Math.max(.02, s.marks.areaAlpha) });
        }
        c.node('path', { d: line, fill: 'none', ...c.stroke(set.border || color, j) });
        group.forEach(({ row, x, y, value }) => {
          c.point(x, y, row.color || color, { row, set, value });
          if (!row.hideLabel && l.labels.mode !== 'auto' && l.labels.mode !== 'name') c.label(x, y - 8, c.labelValue(row.label, value), 'middle', { label: true });
        });
      }
    });
    if (l.range.mode === 'fixed' && !(valid(l.range.min) && valid(l.range.max) && l.range.min < l.range.max)) c.notice(c.t('badRange'));
    mentionPartial(c);
  }

  function composition(c) {
    const { model: m, w, h, rows, series } = c;
    const { layout: l, style: s } = m;
    if (!series[0]) return c.notice(c.t('empty'));
    if (m.type === 'heatmap') {
      if (!rows.length || !series.length) return c.notice(c.t('empty'));
      const all = rows.flatMap((row) => series.map((set) => row.values[set.id])).filter(valid);
      if (!all.length) return c.notice(c.t('empty'));
      const domain = range(all, l.range, false);
      const left = Math.min(100, w * .25), top = 20, cw = (w - left - 4) / series.length, ch = (h - top - 3) / rows.length;
      if (cw < 1 || ch < .3) c.notice(c.t('dense'));
      series.forEach((set, j) => c.label(left + cw * (j + .5), 12, set.name || String(j + 1), 'middle', { muted: true, width: cw - 2 }));
      rows.forEach((row, i) => {
        if (!row.hideLabel && ch >= 10) c.label(left - 5, top + ch * (i + .5) + 3, row.label || String(i + 1), 'end', { muted: true, width: left });
        series.forEach((set, j) => {
          const v = row.values[set.id];
          const node = c.node('rect', { x: left + cw * j, y: top + ch * i, width: Math.max(.15, cw - Math.min(2, cw * .12)),
            height: Math.max(.15, ch - Math.min(2, ch * .12)), rx: Math.min(3, cw / 10, ch / 10), fill: valid(v) ?
              row.color || c.ramp(clamp(M.ratio(v, ...domain)), v, domain[0] < 0 && domain[1] > 0) : c.tint });
          if (valid(v)) c.mark(node, { row, set, value: v });
          if (valid(v) && !row.hideLabel && l.labels.mode !== 'auto' && cw > 32 && ch > 15) c.label(left + cw * (j + .5), top + ch * (i + .5) + 4,
            c.labelValue(row.label, v), 'middle', { label: true, width: cw - 3 });
        });
      });
      return;
    }
    const set = series[0];
    const available = rows.map((row) => ({ row, value: row.values[set.id] }));
    const values = available.filter((item) => item.value > 0);
    if (available.some((item) => item.value < 0)) c.notice(c.t('negativeIgnored'));
    if (!values.length) return c.notice(c.t('positiveOnly'));
    if (l.sort !== 'original') values.sort((a, b) => l.sort === 'asc' ? a.value - b.value : b.value - a.value);
    const total = M.scaled(values.map((entry) => entry.value));
    if (m.type === 'funnel') {
      const max = Math.max(...values.map((entry) => entry.value));
      const band = (h - 12) / values.length;
      values.forEach(({ row, value }, index) => {
        const upper = (w - 16) * (value / max), lower = (w - 16) * ((values[index + 1]?.value ?? value * .72) / max);
        const y = 6 + band * index, next = c.node('polygon', { points:
          [[(w - upper) / 2, y], [(w + upper) / 2, y], [(w + lower) / 2, y + band - 2], [(w - lower) / 2, y + band - 2]]
            .map((p) => p.join(',')).join(' '), fill: c.fill(c.color(row, index), row.gradientEnd), 'fill-opacity': s.marks.alpha });
        const share = fractionOf(value, total);
        c.mark(next, { row, set, value, percent: share });
        if (band > 16 && !row.hideLabel) c.label(w / 2, y + band * .58, c.labelValue(row.label, value, share, 'both'), 'middle', { label: true, width: upper });
      });
    } else {
      // Greedy area-preserving split starts from the largest free rectangular dimension.
      function partition(list, x, y, width, height) {
        if (!list.length) return;
        if (list.length === 1) {
          const { row, value } = list[0];
          const paint = c.color(row);
          const block = c.node('rect', { x: x + 1, y: y + 1, width: Math.max(.15, width - 2), height: Math.max(.15, height - 2),
            rx: Math.min(5, width / 8, height / 8), fill: c.fill(paint, row.gradientEnd), 'fill-opacity': s.marks.alpha });
          const share = fractionOf(value, total);
          c.mark(block, { row, set, value, percent: share });
          if (!row.hideLabel && width > 27 && height > 16) c.label(x + 7, y + 15, c.labelValue(row.label, value, share, 'name'),
            'start', { label: true, width: width - 10 });
          return;
        }
        const pool = M.scaled(list.map((item) => item.value));
        let leftCount = 1, firstShare = fractionOf(list[0].value, pool);
        while (leftCount < list.length - 1 && firstShare + fractionOf(list[leftCount].value, pool) * .5 < .5) {
          firstShare += fractionOf(list[leftCount++].value, pool);
        }
        const horizontal = width >= height;
        const part = (horizontal ? width : height) * clamp(firstShare);
        partition(list.slice(0, leftCount), x, y, horizontal ? part : width, horizontal ? height : part);
        partition(list.slice(leftCount), x + (horizontal ? part : 0), y + (horizontal ? 0 : part), horizontal ? width - part : width, horizontal ? height : height - part);
      }
      partition(values, 1, 1, w - 2, h - 2);
    }
    mentionPartial(c);
  }

  function metric(c) {
    const { model: m, w, h, rows, series } = c;
    const set = series[0];
    if (!set) return c.notice(c.t('empty'));
    const values = rows.map((row) => row.values[set.id]).filter(valid);
    if (!values.length) return c.notice(c.t('empty'));
    const total = M.scaled(values);
    const value = total.scale * total.units;
    const percent = total.units * (total.scale / m.layout.target);
    const headline = c.format(value);
    const fontSize = Math.max(10, Math.min(42, h * .38, w / Math.max(4, headline.length) * 1.48));
    c.label(w / 2, h * (m.type === 'progress' ? .48 : .58), headline, 'middle', { size: fontSize, weight: 750, width: w - 4 });
    if (m.type === 'progress') {
      const thickness = Math.min(12, Math.max(4, h * .085)), x = w * .08, y = h * .7, width = w - 2 * x;
      c.node('rect', { x, y, width, height: thickness, rx: thickness / 2, fill: c.tint });
      if (percent > 0) c.node('rect', { x, y, width: width * clamp(percent), height: thickness, rx: thickness / 2, fill: c.color(set) });
      c.label(w / 2, Math.min(h - 5, y + thickness + 16), c.percent(percent), 'middle', { muted: true });
    }
    mentionPartial(c);
  }

  root.FCChartGeometry = Object.freeze({ radar, pie: polarCharts, axis: cartesian, composition, metric, sector, ticks, range });
})(window);
