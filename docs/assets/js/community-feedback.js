(function () {
  'use strict';

  const api = window.MN_API;
  const i18n = window.MN_I18N;
  const prefix = '/community-feedback';
  const apiBase = api?.BASE || window.MN_SITE?.apiBase || '/api';
  const workspace = document.querySelector('[data-ccf-workbench]');
  const entry = document.querySelector('[data-ccf-entry]');
  if (!i18n || (!workspace && !entry) || (workspace && !api)) return;
  i18n.apply();

  const t = (key) => i18n.t('ccf.' + key) || key;
  const mix = (text, value) => text + ' · ' + value;
  const feedbackPath = (id) => '/feedback/' + encodeURIComponent(id);
  const feedbackHash = (id) => '#feedback/' + encodeURIComponent(id);
  const recent = new Intl.DateTimeFormat(i18n.getLang(), { dateStyle: 'medium', timeStyle: 'short' });
  const stamp = (value) => recent.format(new Date(value));
  const splitLines = (raw) => raw.split(/\r?\n/).map((part) => part.trim()).filter(Boolean);

  async function checkAccess() {
    try {
      const res = await fetch(apiBase + prefix + '/access', { credentials: 'include' });
      return { ok: res.ok, status: res.status, data: res.ok ? await res.json() : null };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  if (entry) {
    async function checkEntry() {
      const result = await checkAccess();
      entry.hidden = !result.data?.eligible;
      const count = result.data?.unread || 0;
      const badge = entry.querySelector('[data-ccf-entry-unread]');
      badge.textContent = count ? '(' + count + ')' : '';
      badge.hidden = !count;
    }
    checkEntry();
    window.addEventListener('focus', checkEntry);
    return;
  }

  const content = document.getElementById('ccf-content');
  const status = document.getElementById('ccf-status');
  const nav = workspace.querySelector('.ccf-nav');
  const badge = document.getElementById('ccf-badge');
  const retryView = window.MN_SourceArea?.action('ccf-content', { onRetry: () => render({ retrying: true }) });
  if (retryView) workspace.querySelector('[data-mn-source-actions="ccf-content"]').append(retryView.button);
  let access;
  let catalog;
  let viewGeneration = 0;
  let failedGeneration = -1;
  let nextFieldId = 0;
  let filters = { page: 1 };

  const names = new Intl.DisplayNames([i18n.getLang()], { type: 'language', fallback: 'code' });
  const languageName = (code) => names.of(code);
  const stateName = (code) => t('state_' + code);
  const findCategory = (key) => catalog.categories.find((category) => category.id === key);
  const categoryName = (key) => {
    const category = findCategory(key);
    return category ? i18n.getLang().startsWith('zh') ? category.label_zh : category.label_en : key;
  };

  function element(tag, value, cls) {
    const el = document.createElement(tag);
    if (value != null) el.textContent = value;
    if (cls) el.className = cls;
    return el;
  }

  function card(title) {
    const panel = element('section', null, 'ccf-card ccf-stack');
    if (title) panel.append(element('h2', title));
    return panel;
  }

  function anchor(text, href) {
    const el = element('a', text);
    el.href = href;
    return el;
  }

  function button(title, action, opts = {}) {
    const control = element('button', title, 'btn ' + (opts.primary ? 'btn-primary' : 'btn-secondary'));
    control.type = opts.type || 'button';
    control.disabled = !!opts.disabled;
    if (action) control.addEventListener('click', action);
    return control;
  }

  function field(label, control) {
    const el = element('div', null, 'ccf-field');
    const caption = element('label', label);
    control.id = 'ccf-field-' + ++nextFieldId;
    caption.htmlFor = control.id;
    el.append(caption, control);
    return el;
  }

  function input(name, attrs = {}, area = false) {
    const el = element(area ? 'textarea' : 'input');
    el.name = name;
    if (area) el.rows = 3;
    Object.assign(el, attrs);
    return el;
  }

  function select(name, rows, selected) {
    const el = element('select');
    el.name = name;
    rows.forEach(([value, text]) => {
      const option = element('option', text);
      option.value = value;
      el.append(option);
    });
    el.value = selected == null ? rows[0]?.[0] || '' : selected;
    return el;
  }

  function message(text = '', error = false) {
    status.textContent = text;
    status.className = error ? 'ccf-status-line ccf-error' : 'ccf-status-line';
    status.setAttribute('role', error ? 'alert' : 'status');
  }

  function fail(result) {
    const fallback = { 401: 'login_required', 403: 'no_permission', 404: 'not_found' }[result.status];
    return fallback ? t(fallback) : result.data?.error?.message || t('network');
  }

  async function calls(method, path, body) {
    return api.request(prefix + path, { method, body });
  }

  async function withBusy(form, operation) {
    if (form.dataset.busy) return;
    form.dataset.busy = '1';
    const wasEnabled = [...form.querySelectorAll('button:not(:disabled)')];
    wasEnabled.forEach((item) => { item.disabled = true; });
    message('');
    try {
      await operation();
    } finally {
      delete form.dataset.busy;
      wasEnabled.forEach((item) => { item.disabled = false; });
    }
  }

  function showBadge(count) {
    badge.textContent = String(count);
    badge.hidden = !count;
  }

  async function refreshAccess() {
    const result = await checkAccess();
    if (!result.ok && ![401, 403].includes(result.status)) return result;
    const previous = access;
    access = result.data || { eligible: false };
    showBadge(access.unread || 0);
    if (previous?.eligible && !access.eligible) {
      viewGeneration++;
      openGate(result.status);
    } else if (catalog && access.eligible) {
      const reduced = previous?.committees?.some((item) => !access.committees.some((allowed) =>
        allowed.id === item.id && allowed.language_code === item.language_code && (!item.can_maintain || allowed.can_maintain)));
      if (reduced || !previous?.eligible) {
        if (!access.committees.some((item) => item.id === filters.committee)) delete filters.committee;
        nav.hidden = false;
        render();
      }
    }
    return result;
  }

  function openGate(code) {
    nav.hidden = true;
    retryView?.update('idle');
    message('');
    content.setAttribute('aria-busy', 'false');
    const box = card(code === 401 ? t('login_required') : t('forbidden'));
    if (code === 401) box.append(anchor(t('sign_in'), '../signup-and-login.html'));
    content.replaceChildren(box);
  }

  async function start() {
    message(t('loading'));
    const result = await refreshAccess();
    if ([401, 403].includes(result.status) || result.ok && !access?.eligible) return openGate(result.status);
    if (!result.ok) return loadFailure(result, start);
    const response = await calls('GET', '/catalog');
    if (!response.ok) return loadFailure(response, start);
    catalog = response.data;
    nav.hidden = false;
    window.addEventListener('hashchange', render);
    window.addEventListener('focus', refreshAccess);
    window.setInterval(refreshAccess, 30000);
    render();
  }

  function loadFailure(result, retry = render) {
    content.setAttribute('aria-busy', 'false');
    message(fail(result), true);
    if (retryView && retry === render) {
      failedGeneration = viewGeneration;
      retryView.update('error');
      content.replaceChildren();
      return;
    }
    const controls = element('div', null, 'ccf-actions');
    controls.append(button(t('retry'), retry));
    content.replaceChildren(controls);
  }

  function render({ retrying = false } = {}) {
    const match = /^#feedback\/(CCF-\d+)$/.exec(location.hash);
    const hash = location.hash.slice(1);
    const route = ['feedback', 'new', 'community', 'notifications'].includes(hash) ? hash : 'feedback';
    const generation = ++viewGeneration;
    if (!access?.eligible) return openGate(403);
    retryView?.update('loading', retrying);
    for (const link of nav.querySelectorAll('a')) {
      if (link.hash === '#' + route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    content.setAttribute('aria-busy', 'true');
    message(t('loading'));
    content.replaceChildren();
    const views = match ? openFeedback(match[1], generation) :
      route === 'new' ? Promise.resolve(formPanel()) :
        route === 'notifications' ? notifications(generation) :
          route === 'community' ? community(generation) : listFeedback(generation);
    Promise.resolve(views).then(() => {
      if (generation !== viewGeneration) return;
      content.setAttribute('aria-busy', 'false');
      if (failedGeneration !== generation) retryView?.update('ready');
    }).catch(() => {
      if (generation === viewGeneration) loadFailure({ status: 0 });
    });
  }

  async function listFeedback(generation) {
    const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
    const result = await calls('GET', '/feedback?' + query);
    if (generation !== viewGeneration) return;
    if (!result.ok) return loadFailure(result);
    message('');
    const box = card();
    const selectors = element('div', null, 'ccf-grid');
    const choices = {
      committee: access.committees.map((item) => [item.id, item.name]),
      priority: catalog.priorities.map((item) => [item, t(item.toLowerCase())]),
      status: ['draft', ...catalog.statuses].map((item) => [item, stateName(item)])
    };
    for (const [key, rows] of Object.entries(choices)) {
      const control = select(key, [['', t('all')], ...rows], filters[key] || '');
      control.addEventListener('change', () => {
        filters = { ...filters, [key]: control.value, page: 1 };
        render();
      });
      selectors.append(field(t(key), control));
    }
    box.append(selectors);
    content.append(box);
    if (!result.data.items.length) content.append(card(t('empty')));
    for (const item of result.data.items) {
      const row = card();
      const caption = item.title ? mix(item.id, item.title) : item.id;
      const heading = element('h2');
      heading.append(anchor(caption, feedbackHash(item.id)));
      row.append(heading, element('p', [t(item.priority.toLowerCase()), stateName(item.status), languageName(item.target_language),
        item.access === 'progress' ? t('progress') : item.committee_name].filter(Boolean).join(' · '), 'ccf-meta'));
      content.append(row);
    }
    const pages = Math.max(1, Math.ceil(result.data.total / result.data.size));
    if (pages > 1 || filters.page > 1) {
      const controls = element('div', null, 'ccf-actions');
      function go(page) { filters.page = page; render(); }
      controls.append(button(t('previous'), () => go(filters.page - 1), { disabled: filters.page <= 1 }),
        element('span', filters.page + ' / ' + pages), button(t('next'), () => go(filters.page + 1), { disabled: filters.page >= pages }));
      content.append(controls);
    }
  }

  function attachmentURL(id, file) {
    return prefix + feedbackPath(id) + '/attachments/' + encodeURIComponent(file.id);
  }

  function attachments(record, canRemove) {
    const section = element('section', null, 'ccf-stack');
    section.append(element('h3', t('attachments')));
    const list = element('ul');
    for (const file of record.attachments) {
      const li = element('li');
      li.append(anchor(mix(file.filename, Math.round(file.bytes / 1024) + ' KB'), api.BASE + attachmentURL(record.id, file)));
      if (canRemove) li.append(document.createTextNode(' '), button(t('remove'), async (event) => {
        const control = event.currentTarget;
        control.disabled = true;
        const result = await api.del(attachmentURL(record.id, file));
        if (result.ok) {
          record.attachments = record.attachments.filter((item) => item.id !== file.id);
          li.remove();
        } else {
          message(fail(result), true);
          control.disabled = false;
        }
      }));
      list.append(li);
    }
    section.append(list);
    return section;
  }

  async function upload(id, file) {
    const ext = file.name.split('.').pop().toLowerCase();
    const query = new URLSearchParams({ ext, name: file.name });
    try {
      const res = await fetch(api.BASE + prefix + feedbackPath(id) + '/attachments?' + query, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/octet-stream' }, body: file
      });
      return { ok: res.ok, status: res.status, data: await res.json().catch(() => null) };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  function formPanel(initial) {
    message('');
    let record = initial;
    const box = card(initial?.id || t('new'));
    const form = element('form', null, 'ccf-stack');
    const top = element('div', null, 'ccf-grid');
    const scope = select('committee_id', access.committees.map((item) => [item.id, item.name]), record?.committee_id);
    scope.disabled = !!record;
    const selectedCommittee = () => access.committees.find((item) => item.id === scope.value);
    const languageOptions = [...new Set([...catalog.languages, record?.target_language, record?.original_locale].filter(Boolean))]
      .map((code) => [code, languageName(code)]);
    const target = select('target_language', languageOptions, record?.target_language || selectedCommittee()?.language_code);
    const original = select('original_locale', languageOptions, record?.original_locale || selectedCommittee()?.language_code);
    const priority = select('priority', catalog.priorities.map((code) => [code, t(code.toLowerCase())]), record?.priority || 'P2');
    const choices = catalog.categories.map((item) => [item.id, categoryName(item.id)]);
    if (record?.category_id && !findCategory(record.category_id)) choices.unshift([record.category_id, record.category_id]);
    const category = select('category_id', choices, record?.category_id || 'other');
    const priorityHint = element('small', t('priority_hint'));
    const syncPriority = () => {
      const restricted = selectedCommittee()?.language_code !== target.value;
      for (const option of priority.options) option.disabled = restricted && ['P0', 'P1'].includes(option.value);
      if (priority.selectedOptions[0]?.disabled) priority.value = 'P2';
      priorityHint.hidden = !restricted;
    };
    scope.addEventListener('change', () => {
      target.value = selectedCommittee().language_code;
      original.value = selectedCommittee().language_code;
      syncPriority();
    });
    target.addEventListener('change', syncPriority);
    syncPriority();
    top.append(field(t('committee'), scope), field(t('language'), target), field(t('original_locale'), original),
      field(t('category'), category), field(t('priority'), priority),
      field(t('module'), input('module', { value: record?.module || '', maxLength: 120 })),
      field(t('affected_users'), input('affected_users', { type: 'number', min: 0, max: 1000000000, value: record?.affected_users ?? '' })));
    form.append(top, priorityHint);
    for (const [key, max] of Object.entries({ title: 200, description: 16000, reproduction: 10000, source_feedback: 12000, recommendation: 10000, links: 25000, related_ids: 510 })) {
      const isList = key === 'links' || key === 'related_ids';
      const value = isList ? (record?.[key] || []).join('\n') : record?.[key] || '';
      const name = ({ title: 'title_field', related_ids: 'related' })[key] || key;
      form.append(field(t(name), input(key, { value, maxLength: max, placeholder: isList ? t('one_per_line') : '' }, key !== 'title')));
    }
    const files = input('attachments', { type: 'file', multiple: true, accept: '.jpg,.jpeg,.png,.gif,.webp,.mp4,.webm,.mov,.pdf,.txt,.csv' });
    const savedFiles = element('div');
    if (record?.attachments.length) savedFiles.append(attachments(record, true));
    form.append(savedFiles, field(t('attachments'), files), element('small', t('file_hint')));
    const actions = element('div', null, 'ccf-actions');
    const publish = button(t('submit'), null, { primary: true, type: 'submit' });
    const save = button(t('save'), null, { type: 'submit' });
    actions.append(save, publish);
    if (record) actions.append(button(t('discard'), () => withBusy(form, async () => {
      if (!window.confirm(t('discard_confirm'))) return;
      const res = await calls('POST', feedbackPath(record.id) + '/discard', { revision: record.revision });
      if (res.ok) location.hash = 'feedback';
      else message(fail(res), true);
    })));
    actions.append(anchor(t('back'), '#feedback'));
    form.append(actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      withBusy(form, async () => {
        const fields = Object.fromEntries(new FormData(form));
        delete fields.attachments;
        fields.committee_id = scope.value;
        fields.affected_users = fields.affected_users ? Number(fields.affected_users) : null;
        fields.links = splitLines(fields.links);
        fields.related_ids = splitLines(fields.related_ids);
        fields.revision = record?.revision;
        if (event.submitter === publish && (!fields.title.trim() || !fields.description.trim())) {
          return message(t('title_required'), true);
        }
        const response = await calls(record ? 'PATCH' : 'POST', record ? feedbackPath(record.id) : '/feedback', fields);
        if (!response.ok) return message(fail(response), true);
        record = response.data;
        scope.disabled = true;
        history.replaceState(null, '', feedbackHash(record.id));
        box.querySelector('h2').textContent = record.id;
        for (const file of files.files) {
          const result = await upload(record.id, file);
          if (!result.ok) {
            files.value = '';
            savedFiles.replaceChildren(attachments(record, true));
            return message(mix(file.name, fail(result)), true);
          }
          record.attachments.push(result.data);
        }
        files.value = '';
        if (event.submitter === publish) {
          const submitted = await calls('POST', feedbackPath(record.id) + '/submit', { revision: record.revision });
          if (!submitted.ok) {
            savedFiles.replaceChildren(attachments(record, true));
            return message(fail(submitted), true);
          }
        }
        render();
      });
    });
    box.append(form);
    content.append(box);
  }

  function appendHistory(list, entries) {
    for (const log of entries) {
      const item = element('li');
      item.append(element('strong', t('event_' + log.event)), element('small', ' · ' + stamp(log.created_at)));
      if (log.body) item.append(element('p', log.body, 'ccf-status-line'));
      if (log.details.reason) item.append(element('p', mix(t('reason'), log.details.reason), 'ccf-status-line'));
      const { from, to } = log.details;
      if (typeof to === 'string') item.append(element('p', stateName(from) + ' → ' + stateName(to)));
      if (to && typeof to === 'object') item.append(element('p', [
        from.priority !== to.priority ? from.priority + ' → ' + to.priority : '',
        from.status !== to.status ? stateName(from.status) + ' → ' + stateName(to.status) : '',
        from.category_id !== to.category_id ? categoryName(from.category_id) + ' → ' + categoryName(to.category_id) : ''
      ].filter(Boolean).join(' · ')));
      list.append(item);
    }
  }

  async function openFeedback(id, generation) {
    const response = await calls('GET', feedbackPath(id));
    if (generation !== viewGeneration) return;
    if (!response.ok) return loadFailure(response);
    const record = response.data;
    if (record.status === 'draft') return formPanel(record);
    message('');
    content.append(anchor(t('back'), '#feedback'));
    const box = card(record.title || record.id);
    box.append(element('p', [record.id, stateName(record.status), t(record.priority.toLowerCase()), languageName(record.target_language),
      categoryName(record.category_id)].join(' · '), 'ccf-meta'));
    if (record.requirement) box.append(element('p', [t('requirement'), record.requirement.id, stateName(record.requirement.status)].join(' · ')));
    if (record.access !== 'full') {
      box.append(element('p', t('progress')));
      content.append(box);
      return;
    }
    box.append(element('p', [record.committee_name, mix(t('original_locale'), languageName(record.original_locale)), stamp(record.submitted_at)].join(' · '), 'ccf-meta'));
    const data = element('dl', null, 'ccf-record');
    for (const key of ['module', 'description', 'affected_users', 'reproduction', 'source_feedback', 'recommendation']) {
      if (record[key] !== '' && record[key] != null) data.append(element('dt', t(key)), element('dd', record[key]));
    }
    box.append(data);
    if (record.links.length) {
      const links = element('ul');
      for (const raw of record.links) {
        const li = element('li');
        const url = new URL(raw);
        if (!['https:', 'http:'].includes(url.protocol)) continue;
        const link = anchor(raw, raw);
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        li.append(link);
        links.append(li);
      }
      box.append(element('h3', t('links')), links);
    }
    if (record.attachments.length) box.append(attachments(record, false));
    if (record.related_ids.length) {
      const related = element('ul');
      for (const id of record.related_ids) {
        const li = element('li');
        li.append(anchor(id, feedbackHash(id)));
        related.append(li);
      }
      box.append(element('h3', t('related')), related);
    }
    content.append(box);
    if (!['closed', 'rejected'].includes(record.status)) {
      const panel = card(t('reply'));
      const form = element('form', null, 'ccf-stack');
      const note = input('body', { required: true, maxLength: 10000 }, true);
      const files = input('attachments', { type: 'file', multiple: true, accept: '.jpg,.jpeg,.png,.gif,.webp,.mp4,.webm,.mov,.pdf,.txt,.csv' });
      const actions = element('div', null, 'ccf-actions');
      actions.append(button(t('send'), null, { primary: true, type: 'submit' }));
      form.append(field(t('reply'), note), field(t('attachments'), files), actions);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        withBusy(form, async () => {
          if (!note.value.trim()) return;
          for (const file of files.files) {
            const result = await upload(record.id, file);
            if (!result.ok) {
              files.value = '';
              return message(mix(file.name, fail(result)), true);
            }
          }
          files.value = '';
          const result = await calls('POST', feedbackPath(record.id) + '/messages', { body: note.value });
          if (!result.ok) return message(fail(result), true);
          render();
        });
      });
      panel.append(form);
      content.append(panel);
    }
    const panel = card(t('history'));
    const list = element('ol');
    appendHistory(list, record.history.items);
    panel.append(list);
    let before = record.history.next_before;
    if (before) panel.append(button(t('more'), async (event) => {
      const control = event.currentTarget;
      control.disabled = true;
      const result = await calls('GET', feedbackPath(id) + '/history?before=' + before);
      if (!result.ok) {
        control.disabled = false;
        return message(fail(result), true);
      }
      appendHistory(list, result.data.items);
      before = result.data.next_before;
      control.disabled = false;
      if (!before) control.remove();
    }));
    content.append(panel);
  }

  async function notifications(generation) {
    const result = await calls('GET', '/notifications');
    if (generation !== viewGeneration) return;
    if (!result.ok) return loadFailure(result);
    message('');
    const { unread, items } = result.data;
    showBadge(unread);
    const panel = card(t('notifications'));
    const controls = element('div', null, 'ccf-actions');
    async function mark(body) {
      const res = await calls('POST', '/notifications/read', body);
      if (res.ok) render();
      else message(fail(res), true);
    }
    controls.append(element('strong', mix(t('unread'), unread)), button(t('mark_all'), () => mark({}), { disabled: !unread }));
    panel.append(controls);
    if (!items.length) panel.append(element('p', t('empty')));
    for (const row of items) {
      const group = element('div', null, 'ccf-actions');
      group.append(element('span', t('event_' + row.event)), anchor(mix(row.feedback_id, row.title), feedbackHash(row.feedback_id)),
        element('small', stamp(row.created_at)));
      if (!row.read_at) group.append(button(t('mark_read'), () => mark({ id: row.id })));
      panel.append(group);
    }
    content.append(panel);
  }

  async function community(generation) {
    message('');
    const panel = card(t('governance'));
    const languages = select('language', [...new Set(access.committees.map((committee) => committee.language_code))]
      .map((code) => [code, languageName(code)]));
    const posts = element('div', null, 'ccf-stack');
    panel.append(field(t('language'), languages), posts);
    content.append(panel);
    let requestNumber = 0;
    async function reload() {
      const number = ++requestNumber;
      const code = languages.value;
      if (!code) return;
      const result = await calls('GET', '/community?' + new URLSearchParams({ language: code }));
      if (number !== requestNumber || generation !== viewGeneration) return;
      if (!result.ok) return message(fail(result), true);
      message('');
      posts.replaceChildren();
      for (const committee of access.committees.filter((entry) => entry.language_code === code)) {
        const scope = committee.scope_description ? mix(t('scope'), committee.scope_description) : '';
        posts.append(element('p', [committee.name, t('role_' + committee.role), scope].filter(Boolean).join(' · '), 'ccf-meta'));
      }
      if (!result.data.items.length) posts.append(element('p', t('empty')));
      for (const post of result.data.items) {
        const item = card(post.id);
        item.append(element('p', post.content, 'ccf-status-line'), anchor(t('view_post'), 'community-post.html?id=' + encodeURIComponent(post.id)));
        const canMaintain = access.committees.filter((committee) => committee.language_code === code && committee.can_maintain);
        if (result.data.can_maintain && canMaintain.length) {
          const form = element('form', null, 'ccf-grid');
          const reason = input('reason', { required: true, maxLength: 1200 });
          const by = select('committee_id', canMaintain.map((committee) => [committee.id, committee.name]));
          form.append(field(t('reason'), reason), field(t('committee'), by), button(t('hide'), null, { type: 'submit' }));
          form.addEventListener('submit', (event) => {
            event.preventDefault();
            withBusy(form, async () => {
              if (!window.confirm(t('hide_post'))) return;
              const res = await calls('POST', '/community/' + encodeURIComponent(post.id) + '/hide', { reason: reason.value, committee_id: by.value });
              if (!res.ok) return message(fail(res), true);
              reload();
            });
          });
          item.append(form);
        }
        posts.append(item);
      }
    }
    languages.addEventListener('change', reload);
    await reload();
  }

  start();
})();
