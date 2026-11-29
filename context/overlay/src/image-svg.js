'use strict';

const { SaxesParser } = require('saxes');

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const TAGS = new Set(('svg g path rect circle ellipse line polyline polygon text tspan textPath defs symbol use ' +
  'linearGradient radialGradient stop pattern clipPath mask marker title desc').split(' '));
const PRESENTATION = new Set(('fill stroke fill-rule clip-rule fill-opacity stroke-opacity opacity stroke-width ' +
  'stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset vector-effect color ' +
  'stop-color stop-opacity display visibility paint-order text-anchor font-size font-family font-weight ' +
  'font-style dominant-baseline shape-rendering clip-path mask marker-start marker-mid marker-end').split(' '));
const ATTRS = new Set(('id class width height viewBox preserveAspectRatio x x1 x2 y y1 y2 dx dy cx cy r rx ry fr d points ' +
  'fx fy pathLength textLength lengthAdjust transform gradientUnits gradientTransform spreadMethod offset ' +
  'patternUnits patternContentUnits patternTransform clipPathUnits maskUnits maskContentUnits markerWidth ' +
  'markerHeight markerUnits refX refY orient startOffset').split(' '));
const LOCAL = /^#[A-Za-z0-9_.:-]+$/;
const XML_SPACE = 'http://www.w3.org/XML/1998/namespace';
const escape = (value) => value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);

function allowedValue(value) {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f<>{}\\]/.test(value)) return false;
  if (!/url\s*\(/i.test(value)) return true;
  return value.replace(/url\(\s*["']?#[A-Za-z0-9_.:-]+["']?\s*\)/gi, '').search(/url\s*\(/i) === -1;
}

function cleanStyle(value) {
  return value.split(';').map((entry) => entry.split(':')).filter(([name, content, extra]) =>
    extra === undefined && content && PRESENTATION.has(name.trim()) && allowedValue(content.trim()))
    .map(([name, content]) => name.trim() + ':' + content.trim()).join(';');
}

function sanitizeSvg(bytes) {
  const input = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const parser = new SaxesParser({ xmlns: true, fragment: false });
  const stack = [];
  const output = [];
  let nodes = 0;
  let root = false;
  const invalid = () => { throw new Error('Invalid or unsupported SVG'); };
  parser.on('error', invalid);
  parser.on('doctype', invalid);
  parser.on('opentag', (tag) => {
    if (++nodes > 16000 || stack.length >= 48) invalid();
    const isSvg = tag.uri === SVG_NS || !tag.uri;
    if (!stack.length) {
      if (!isSvg || tag.local !== 'svg' || root) invalid();
      root = true;
    }
    if (stack.includes(null) || !isSvg || !TAGS.has(tag.local)) {
      stack.push(null);
      return;
    }
    const attrs = new Map();
    if (!stack.length) attrs.set('xmlns', SVG_NS);
    for (const attr of Object.values(tag.attributes)) {
      const val = attr.value.trim();
      if (attr.local === 'href' && (!attr.uri || attr.uri === XLINK_NS) && LOCAL.test(val)) attrs.set('href', val);
      else if (attr.uri === XML_SPACE && ['lang', 'space'].includes(attr.local)) attrs.set('xml:' + attr.local, val);
      else if (!attr.uri && attr.local === 'style') {
        const style = cleanStyle(val);
        if (style) attrs.set('style', style);
      } else if (!attr.uri && (PRESENTATION.has(attr.local) || ATTRS.has(attr.local)) && allowedValue(val)) {
        attrs.set(attr.local, val);
      }
    }
    if (!stack.length) {
      for (const dim of ['width', 'height']) {
        const val = attrs.get(dim);
        if (val && (!/^\d+(?:\.\d+)?(?:px|%)?$/.test(val) || Number.parseFloat(val) > 8192)) attrs.delete(dim);
      }
      const viewBox = attrs.get('viewBox');
      if (viewBox) {
        const dimensions = viewBox.trim().split(/[\s,]+/).map(Number);
        if (dimensions.length !== 4 || dimensions.some((dim) => !Number.isFinite(dim) || Math.abs(dim) > 1000000) ||
          dimensions[2] <= 0 || dimensions[3] <= 0) invalid();
      }
    }
    output.push('<', tag.local);
    for (const [key, value] of attrs) output.push(' ', key, '="', escape(value), '"');
    output.push('>');
    stack.push(tag.local);
  });
  parser.on('closetag', () => {
    const tag = stack.pop();
    if (tag) output.push('</', tag, '>');
  });
  const text = (value) => {
    if (['text', 'tspan', 'textPath', 'title', 'desc'].includes(stack.at(-1))) output.push(escape(value));
  };
  parser.on('text', text);
  parser.on('cdata', text);
  parser.write(input).close();
  if (!root) invalid();
  return Buffer.from(output.join(''));
}

module.exports = { sanitizeSvg };
