'use strict';

const { HttpError } = require('./http');
const { rendererFor, parseManifest } = require('./extensions');
const { checkAccess } = require('./fc-extension-catalog');
const { ID, VERSION, record, safeData } = require('./fc-extension-contract');

const CONTENT = ['extensionId', 'cardType', 'minVersion', 'extensionVersion', 'capabilityMode',
  'schemaVersion', 'mode', 'data', 'dataRaw', 'previewText', 'references'];

function savedRenderer(card) {
  return card?.rendererKind || (card?.extensionId === 'com.mnation.meeting-bubbles' &&
    card.cardType === 'meeting-bubbles' ? 'bubble-graph' : null);
}

function cards(value) {
  const document = typeof value === 'string' ? parseManifest(value) : value;
  return Array.isArray(document?.cards) ? document.cards.filter((card) => card?.type === 'extension') : [];
}

function dep(card, renderer) {
  return { id: card.extensionId, minVersion: card.minVersion, version: card.extensionVersion || null,
    cardType: card.cardType, rendererKind: renderer || savedRenderer(card), mode: card.mode };
}

function verifyFields(card, definition) {
  if (!record(card.data) || !safeData(card.data)) throw new HttpError('VALIDATION', 'Invalid extension card data');
  if (card.references !== undefined && (!record(card.references) || Object.keys(card.references).length > 20 ||
      !Object.entries(card.references).every(([alias,id]) => /^[a-z][a-z0-9-]{1,39}$/.test(alias) && typeof id === 'string' && /^[a-zA-Z0-9:_-]{1,100}$/.test(id)))) {
    throw new HttpError('VALIDATION', 'Invalid card references');
  }
  for (const field of definition.panel || []) {
    const value = card.data[field.key];
    if (value == null) continue;
    const type = { number: 'number', toggle: 'boolean', text: 'string', textarea: 'string',
      select: 'string', color: 'string' }[field.input];
    if ((type && typeof value !== type) || (typeof value === 'string' && field.max && value.length > field.max) ||
        (field.input === 'select' && !field.options?.some((option) => option.value === value)) ||
        (field.input === 'color' && !/^#[0-9a-f]{6}$/i.test(value))) {
      throw new HttpError('VALIDATION', 'Invalid extension card field: ' + field.key);
    }
  }
}

function validateExtensionCards(db, userId, next, previous, clientDeps) {
  const nextDocument = typeof next === 'string' ? parseManifest(next) : next;
  const prior = new Map(cards(previous).map((card) => [card.id, card]));
  const visited = new Set();
  const deps = new Map();
  const accessByVersion = new Map();
  const document = typeof previous === 'string' ? parseManifest(previous) : previous;
  const previousCharts = new Map((Array.isArray(document?.cards) ? document.cards : []).filter((card) => card?.type === 'stats')
    .map((card) => [card.id, card.statsConfig?.extension]));
  for (const card of Array.isArray(nextDocument?.cards) ? nextDocument.cards : []) {
    const binding = card?.type === 'stats' && card.statsConfig?.extension;
    if (!binding || JSON.stringify(previousCharts.get(card.id)) === JSON.stringify(binding)) continue;
    if (card.statsConfig.version !== 1 || !record(binding) || binding.sdk !== 1 ||
        typeof binding.id !== 'string' || !/^[a-z0-9][a-z0-9.-]{2,63}$/.test(binding.id) ||
        typeof binding.version !== 'string' || !VERSION.test(binding.version) ||
        typeof binding.cardType !== 'string' || !ID.test(binding.cardType) ||
        !record(binding.config) || !safeData(binding.config, 32768)) {
      throw new HttpError('VALIDATION', 'Invalid chart renderer binding');
    }
    const request = { id: binding.id, version: binding.version };
    const identity = JSON.stringify(request);
    if (!accessByVersion.has(identity)) accessByVersion.set(identity, checkAccess(db, request, userId));
    const access = accessByVersion.get(identity);
    const manifest = access.active?.manifest;
    const definition = manifest?.cardTypes?.find((item) => item.type === binding.cardType);
    if (!access.ok || manifest?.capabilityMode !== 'sandbox' || !definition || !rendererFor(manifest, definition)) {
      throw new HttpError('FORBIDDEN', 'Install the approved chart renderer first');
    }
  }
  const key = (entry) => JSON.stringify([entry.id, entry.minVersion, entry.version || null, entry.cardType,
    entry.rendererKind || null, entry.mode]);

  for (const card of cards(nextDocument)) {
    if (typeof card.id !== 'string' || !card.id || visited.has(card.id)) throw new HttpError('VALIDATION', 'Invalid extension card ID');
    visited.add(card.id);
    const previousCard = prior.get(card.id);
    if (previousCard && savedRenderer(card) === savedRenderer(previousCard) &&
        CONTENT.every((field) => JSON.stringify(card[field]) === JSON.stringify(previousCard[field]))) {
      const dependency = dep(card);
      deps.set(key(dependency), dependency);
      continue;
    }
    if (typeof card.extensionId !== 'string' || card.extensionId.length > 64 || typeof card.cardType !== 'string' ||
        typeof card.minVersion !== 'string' || !VERSION.test(card.minVersion)) {
      throw new HttpError('VALIDATION', 'Invalid extension card dependency');
    }
    if (card.extensionVersion !== undefined && (typeof card.extensionVersion !== 'string' || !VERSION.test(card.extensionVersion))) {
      throw new HttpError('VALIDATION', 'Invalid pinned extension version');
    }
    if (card.dataRaw !== undefined || (card.previewText !== undefined &&
        (typeof card.previewText !== 'string' || card.previewText.length > 2000))) {
      throw new HttpError('VALIDATION', 'Invalid extension card preview or original data');
    }
    const request = { id: card.extensionId, minVersion: card.minVersion, version: card.extensionVersion };
    const accessKey = JSON.stringify(request);
    if (!accessByVersion.has(accessKey)) accessByVersion.set(accessKey, checkAccess(db, request, userId));
    const access = accessByVersion.get(accessKey);
    if (access.code === 'not_found') throw new HttpError('VALIDATION', 'Extension does not exist');
    if (!access.ok) throw new HttpError('FORBIDDEN', 'Extension unavailable: ' + access.code);
    const manifest = access.active?.manifest || access.ext;
    const definition = manifest.cardTypes?.find((item) => item.type === card.cardType);
    if (!definition || card.mode !== (definition.mode || 'preview-allowed')) throw new HttpError('VALIDATION', 'Extension card type or mode is invalid');
    const renderer = rendererFor(manifest, definition);
    if (card.rendererKind !== undefined && card.rendererKind !== renderer) throw new HttpError('VALIDATION', 'Extension card renderer is invalid');
    const sandbox = manifest.capabilityMode === 'sandbox';
    if (sandbox && (!card.extensionVersion || card.capabilityMode !== 'sandbox' ||
        card.schemaVersion !== (definition.schemaVersion || 1) || !renderer) ||
        !sandbox && card.capabilityMode !== undefined && card.capabilityMode !== 'declarative') {
      throw new HttpError('VALIDATION', 'Extension runtime or data schema does not match the approved version');
    }
    verifyFields(card, definition);
    const dependency = dep(card, renderer);
    deps.set(key(dependency), dependency);
  }
  if (Array.isArray(clientDeps) && clientDeps.length > 0) {
    const declared = new Set(clientDeps.map((entry) => record(entry) && key(entry)));
    if (declared.size !== deps.size || [...deps.keys()].some((id) => !declared.has(id))) {
      throw new HttpError('VALIDATION', 'Declared extension dependencies do not match the document');
    }
  }
  return [...deps.values()];
}

function personalPreviews(content) {
  const document = parseManifest(content);
  if (!Array.isArray(document?.cards)) return content;
  let changed = false;
  const cards = document.cards.map((card) => {
    if (card?.type === 'stats' && card.statsConfig?.extension?.id?.startsWith?.('personal.')) {
      changed = true;
      return { ...card, statsConfig: { ...card.statsConfig, extension: null } };
    }
    if (card?.type !== 'extension' || !card.extensionId?.startsWith?.('personal.')) return card;
    changed = true;
    const { data, dataRaw, references, ...preview } = card;
    return { ...preview, data: {}, previewText: String(card.previewText || card.label || card.cardType || 'Personal extension preview').slice(0, 2000) };
  });
  return changed ? JSON.stringify({ ...document, cards }) : content;
}

module.exports = { validateExtensionCards, personalPreviews };
