(function () {
  'use strict';

  const templates = window.FCStarterTemplates;
  const root = document.getElementById('fcStudioCreation');
  if (!templates || !root) return;

  const get = (id) => document.getElementById(id);
  const tr = (key) => window.MN_I18N?.t(key);
  const t = (key) => tr('fc.studio.' + key);
  const intent = new URLSearchParams(location.search).get('intent');
  const grid = get('fcStudioTemplateGrid');
  const filterBar = get('fcStudioFilters');
  const search = get('fcStudioTemplateSearch');
  const dialog = get('fcStudioTemplateDialog');
  const worksList = get('fcStudioWorkList');
  const workState = get('fcStudioWorkState');
  const activeScope = () => window.activeAccount || 'personal';

  let selectedFilter = templates.get(intent)?.group || 'all';
  let preview;
  let currentDrafts = [];
  let draftState = 'loading';
  let overviewState = 'loading';
  let overview;
  let owner = null;

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function icon(name) {
    const glyph = node('span', 'material-symbols-outlined', name);
    glyph.setAttribute('aria-hidden', 'true');
    return glyph;
  }

  function link(href, text, className, glyph) {
    const anchor = node('a', className);
    anchor.href = href;
    if (glyph) anchor.append(icon(glyph));
    if (text) anchor.append(node('span', '', text));
    return anchor;
  }

  function editorPath(params) {
    const url = new URL('fluidcanvas-editor.html', location.href);
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
    return url.pathname + url.search;
  }

  function signInPath(destination) {
    const url = new URL('../signup-and-login', location.href);
    url.searchParams.set('next', destination);
    return url.pathname + url.search;
  }

  function starterPath(key, options = {}) {
    const scope = activeScope();
    const params = { new: '1', ...options };
    if (key) params.starter = key;
    if (owner && scope !== 'personal') params.team = scope;
    const destination = editorPath(params);
    return owner ? destination : signInPath(destination);
  }

  function examplePath(key) {
    return editorPath({ guest: '1', starter: key });
  }

  function historyKey(kind) {
    return 'fcStarterStudio' + kind + ':' + (owner || 'guest');
  }

  function preferences(kind) {
    try {
      const values = JSON.parse(localStorage.getItem(historyKey(kind)) || '[]');
      return Array.isArray(values) ? values.filter((value) => templates.get(value)) : [];
    } catch { return []; }
  }

  function setPreferences(kind, values) {
    try { localStorage.setItem(historyKey(kind), JSON.stringify(values)); } catch {}
  }

  function useTemplate(key) {
    const recent = preferences('History');
    setPreferences('History', [key, ...recent.filter((value) => value !== key)]);
  }

  function intentLink() {
    const target = {
      blank: get('fcStudioGoals'), templates: get('fcStudioTemplates'), import: root,
      ...Object.fromEntries(templates.catalog.map((entry) => [entry.key, get('fcStudioTemplates')]))
    }[intent];
    if (target) requestAnimationFrame(() => target.scrollIntoView({ block: 'start' }));
    if (templates.get(intent)) {
      preview = intent;
      showPreview(intent);
    }
  }

  function setStaticLinks() {
    root.querySelectorAll('[data-studio-new]').forEach((target) => { target.href = starterPath(); });
    root.querySelectorAll('[data-studio-import]').forEach((target) => { target.href = starterPath(null, { import: '1' }); });
    root.querySelectorAll('[data-studio-card-templates]').forEach((target) => { target.href = starterPath(null, { cardtemplates: '1' }); });
    get('openEditorCta').href = starterPath();
  }

  function renderGoals() {
    const blank = link(owner ? starterPath() : editorPath({ guest: '1' }), t('blank'), 'fc-studio-goal', 'add');
    blank.dataset.creationEvent = 'creation_click';
    blank.classList.toggle('is-intent', intent === 'blank');
    get('fcStudioGoalLinks').replaceChildren(blank, ...templates.catalog.map((entry) => {
      const target = link(owner ? starterPath(entry.key) : examplePath(entry.key), templates.label(entry, tr), 'fc-studio-goal', entry.icon);
      target.dataset.creationEvent = owner ? 'template_select' : 'example_open';
      if (owner) target.dataset.studioUse = entry.key;
      target.classList.toggle('is-intent', intent === entry.key);
      return target;
    }));
  }

  function renderFilterButtons() {
    const filters = ['all', 'worlds', 'writing', 'data'];
    if (owner) filters.push('recent', 'favorites');
    if (!filters.includes(selectedFilter)) selectedFilter = 'all';
    filterBar.replaceChildren(...filters.map((key) => {
      const button = node('button', '', t('filter.' + key));
      button.type = 'button';
      button.dataset.studioFilter = key;
      button.setAttribute('aria-pressed', String(selectedFilter === key));
      return button;
    }));
  }

  function templateCard(entry) {
    const title = templates.label(entry, tr);
    const card = node('article', 'fc-studio-template');
    const thumbnail = node('button', 'fc-studio-thumb');
    thumbnail.type = 'button';
    thumbnail.dataset.studioPreview = entry.key;
    thumbnail.setAttribute('aria-label', title + ' · ' + t('preview'));
    const image = new Image(640, 400);
    image.alt = '';
    image.src = entry.thumbnail;
    image.loading = 'lazy';
    image.decoding = 'async';
    thumbnail.append(image, icon('open_in_full'));
    const copy = node('div', 'fc-studio-template-copy');
    copy.append(node('h3', '', title), node('p', '', templates.description(entry, tr)));
    const ops = node('div', 'fc-studio-template-ops');
    const use = link(owner ? starterPath(entry.key) : examplePath(entry.key), owner ? t('use') : t('openExample'), 'btn btn-outline btn-sm');
    use.dataset.creationEvent = owner ? 'template_select' : 'example_open';
    if (owner) use.dataset.studioUse = entry.key;
    ops.append(use, node('span', 'fc-studio-template-free', t('free')));

    if (owner) {
      const favorite = node('button', 'fc-studio-favorite');
      favorite.type = 'button';
      favorite.dataset.studioFavorite = entry.key;
      favorite.setAttribute('aria-pressed', String(preferences('Favorites').includes(entry.key)));
      favorite.setAttribute('aria-label', t('favorite') + ' · ' + title);
      favorite.append(icon('bookmark'));
      ops.append(favorite);
    }
    copy.append(ops);
    card.append(thumbnail, copy);
    return card;
  }

  function renderTemplates() {
    const query = search.value.trim().toLocaleLowerCase();
    let entries = templates.catalog;
    if (selectedFilter === 'recent') entries = preferences('History').map(templates.get);
    else if (selectedFilter === 'favorites') entries = preferences('Favorites').map(templates.get);
    else if (selectedFilter !== 'all') entries = entries.filter((entry) => entry.group === selectedFilter);
    if (query) entries = entries.filter((entry) => [
      entry.key, entry.name, templates.label(entry, tr), templates.description(entry, tr)
    ].some((text) => text.toLocaleLowerCase().includes(query)));
    grid.replaceChildren(...entries.map(templateCard));
    const empty = get('fcStudioTemplateEmpty');
    empty.hidden = Boolean(entries.length);
    empty.textContent = t('noTemplates');
  }

  function refreshPreview() {
    const entry = templates.get(preview);
    if (!entry) return;
    const title = templates.label(entry, tr);
    get('fcStudioTemplateDialogTitle').textContent = title;
    get('fcStudioTemplateDialogDescription').textContent = templates.description(entry, tr);
    const image = get('fcStudioTemplateDialogImage');
    image.src = entry.thumbnail;
    image.alt = title;
    const use = get('fcStudioTemplateDialogUse');
    use.href = starterPath(entry.key);
    use.dataset.studioUse = entry.key;
    get('fcStudioTemplateDialogExample').href = examplePath(entry.key);
  }

  function showPreview(key) {
    preview = key;
    refreshPreview();
    if (!dialog.open) dialog.showModal();
  }

  function renderWork() {
    const scope = activeScope();
    const editing = scope === 'personal' || window.activeTeam?.role === 'owner' || window.activeTeam?.perms?.includes('team.content.manage');
    const existing = (overview?.articles || []).filter((article) =>
      /^ART-\d{6,12}$/.test(article.id) && (editing || article.status === 'published')
    ).map((article) => ({
      title: article.title, updatedAt: article.updatedAt,
      href: editing ? editorPath({ edit: article.id }) : 'article.html?id=' + encodeURIComponent(article.id),
      icon: 'article'
    }));
    const drafts = scope === 'personal' ? currentDrafts : [];
    const rows = [...drafts, ...existing].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 4);
    const reportedState = rows.length ? null : overviewState === 'loading' || (scope === 'personal' && draftState === 'loading')
      ? 'loading' : overviewState === 'failed' || (scope === 'personal' && draftState === 'failed') ? 'workUnavailable' : 'noWork';
    worksList.hidden = !rows.length;
    workState.hidden = Boolean(rows.length);
    if (reportedState) workState.dataset.i18n = 'fc.studio.' + reportedState;
    workState.textContent = reportedState ? t(reportedState) : '';
    worksList.replaceChildren(...rows.map((row) => {
      const anchor = link(row.href, '', 'fc-studio-work-row', row.icon);
      anchor.append(node('strong', '', row.title || tr('fc.landing.untitled')));
      const date = new Date(row.updatedAt);
      const time = node('time');
      if (Number.isFinite(date.valueOf())) {
        time.dateTime = date.toISOString();
        time.textContent = date.toLocaleDateString(window.MN_I18N?.getLang(), { month: 'short', day: 'numeric' });
      }
      anchor.append(time, icon('arrow_outward'));
      return anchor;
    }));
  }

  function updateOverview(data, scope) {
    if (scope !== activeScope()) return;
    overview = data;
    overviewState = data ? 'ready' : 'failed';
    setStaticLinks();
    renderGoals();
    renderWork();
  }

  async function loadDrafts(initialOwner) {
    draftState = 'loading';
    const reply = await window.MN_API?.get('/drafts/fluidcanvas');
    if (owner !== initialOwner) return;
    const items = reply?.ok ? reply.data?.drafts : null;
    draftState = Array.isArray(items) ? 'ready' : 'failed';
    currentDrafts = (Array.isArray(items) ? items : []).filter((draft) =>
      draft.id === 'main' || /^draft:[a-f0-9]{32}$/.test(draft.id)
    ).map((draft) => ({
      title: draft.title, updatedAt: draft.updatedAt, icon: 'draft',
      href: editorPath(draft.id === 'main' ? {} : { draft: draft.id.slice(6) })
    }));
    renderWork();
  }

  function render() {
    setStaticLinks();
    renderGoals();
    renderFilterButtons();
    renderTemplates();
    renderWork();
    if (dialog.open) refreshPreview();
  }

  function syncAccount() {
    const profile = window.SlatiDB?.getUser();
    const id = profile?.id;
    const nextOwner = window.MN_AUTH?.isLoggedIn() && /^USR-\d{6,12}$/.test(id || '') ? id : null;
    const wasGuest = document.documentElement.classList.contains('fc-guest');
    document.documentElement.classList.toggle('fc-guest', !nextOwner);
    if (!nextOwner) {
      if (owner) {
        owner = null;
        overview = null;
        currentDrafts = [];
      }
      render();
      return;
    }
    if (owner === nextOwner) return;
    owner = nextOwner;
    // The older Studio shell may have initialized before a server cookie restored the account.
    if (!window.cloudMode) {
      window.user = profile;
      window.cloudMode = true;
      get('personalName').textContent = profile.displayName || tr('fc.landing.myStudio');
      if (profile.avatarUrl) get('personalAvatar').src = profile.avatarUrl;
      get('personalId').textContent = profile.citizenId || '—';
      window.loadFcOverview?.(true);
      window.loadTeamsFromApi?.();
    } else if (window.FC_OVERVIEW) updateOverview(window.FC_OVERVIEW, window.FC_OVERVIEW_SCOPE);
    if (wasGuest) {
      const view = window.parseViewFromURL?.();
      if (view && view !== window.currentView) {
        window.syncNavActive?.(view);
        window.switchView?.(view, true);
        window.restoreSubState?.(view);
      }
    }
    render();
    loadDrafts(owner);
  }

  filterBar.addEventListener('click', (event) => {
    const button = event.target.closest('[data-studio-filter]');
    if (!button) return;
    selectedFilter = button.dataset.studioFilter;
    filterBar.querySelectorAll('[data-studio-filter]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    renderTemplates();
  });
  search.addEventListener('input', renderTemplates);
  grid.addEventListener('click', (event) => {
    const opener = event.target.closest('[data-studio-preview]');
    if (opener) showPreview(opener.dataset.studioPreview);
    const favorite = event.target.closest('[data-studio-favorite]');
    if (!favorite || !owner) return;
    const key = favorite.dataset.studioFavorite;
    const values = preferences('Favorites');
    const wasSelected = values.includes(key);
    setPreferences('Favorites', wasSelected ? values.filter((value) => value !== key) : [key, ...values]);
    if (selectedFilter === 'favorites') {
      renderTemplates();
      filterBar.querySelector('[aria-pressed="true"]')?.focus();
    } else favorite.setAttribute('aria-pressed', String(!wasSelected));
  });
  document.addEventListener('click', (event) => {
    const use = event.target.closest('[data-studio-use]');
    if (use && owner) useTemplate(use.dataset.studioUse);
  });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  window.MN_I18N?.onChange(render);
  window.MN_AUTH?.ready.then(syncAccount);
  window.addEventListener('mn:unauthorized', syncAccount);
  window.addEventListener('popstate', () => { if (dialog.open) dialog.close(); });
  window.FCStudioCreation = Object.freeze({ updateOverview });
  render();
  intentLink();
})();
