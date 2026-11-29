'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('i18n translates markup added by a subscriber without repeating the same notification', () => {
  const pathToScript = path.join(__dirname, '..', '..', 'docs', 'assets', 'js', 'i18n.js');
  const window = {};
  const storage = new Map();
  const nodes = [];
  const documentElement = { lang: 'en' };
  const document = { documentElement, querySelectorAll: (selector) => selector === '[data-i18n]' ? nodes : [] };
  const localStorage = { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  vm.runInNewContext(fs.readFileSync(pathToScript, 'utf8'), { window, localStorage, document, navigator: { language: 'en' } });

  const i18n = window.MN_I18N;
  i18n.add('en', { 'library.article': 'Article' }).add('fr', { 'library.article': 'Article publié' });
  const label = { getAttribute: () => 'library.article', textContent: '' };
  const renderNotifications = [];
  const secondNotifications = [];
  i18n.onChange((language) => {
    renderNotifications.push(language);
    if (renderNotifications.length === 1) {
      nodes.push(label);
      i18n.apply();
    }
  });
  i18n.onChange((language) => secondNotifications.push(language));

  i18n.setLang('fr');
  assert.equal(documentElement.lang, 'fr');
  assert.equal(label.textContent, 'Article publié');
  assert.deepEqual(renderNotifications, ['fr']);
  assert.deepEqual(secondNotifications, ['fr']);

  i18n.setLang('en');
  assert.equal(documentElement.lang, 'en');
  assert.equal(label.textContent, 'Article');
  assert.deepEqual(renderNotifications, ['fr', 'en']);
  assert.deepEqual(secondNotifications, ['fr', 'en']);
});
