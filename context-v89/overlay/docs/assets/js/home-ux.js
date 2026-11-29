(() => {
  'use strict';

  const element = (id) => document.getElementById(id);
  const home = document.querySelector('.home-layout');
  if (!home || !window.MN_I18N || !window.MN_API) return;

  const studio = 'pages/fluidcanvas.html';
  const editor = 'pages/fluidcanvas-editor.html';
  const archive = 'pages/micronationary.html';
  const guestCanvas = editor + '?guest=1';
  const sections = [...element('homeModules').children];
  const keys = sections.map((section) => section.dataset.homeModule);
  const names = Object.fromEntries(sections.map((section) => [section.dataset.homeModule, section.querySelector('h2').dataset.i18n]));
  const translate = (key) => MN_I18N.t(key) || key;
  const linkToSignup = (destination) => 'signup-and-login.html?mode=signup&next=' + encodeURIComponent('/' + destination);

  const choices = [
    ['flag', 'world', 'pages/create-world.html', true],
    ['edit_note', 'article', studio + '?intent=article', true],
    ['timeline', 'timeline', studio + '?intent=timeline', true],
    ['bar_chart', 'report', studio + '?intent=report', true],
    ['dashboard_customize', 'templates', studio + '?intent=templates', true],
    ['upload_file', 'import', studio + '?intent=import', true],
    ['library_books', 'archive', archive, false],
    ['groups', 'community', 'pages/community-hub.html', false]
  ];
  const featured = [
    ['nation', 'assets/image/home-starharbor-canvas.png', 'profileExample'],
    ['timeline', 'assets/image/fc-starters/timeline.webp', 'timelineExample'],
    ['report', 'assets/image/fc-starters/report.webp', 'reportExample']
  ];
  const starterNames = {
    blank: 'choice.article', article: 'choice.article', nation: 'profileExample', timeline: 'choice.timeline',
    report: 'choice.report', person: 'personTemplate', organization: 'organizationTemplate', custom: 'customTemplate'
  };

  let currentAccount = '';
  let workspace = null;
  let layout = defaultLayout();
  let articles = null;
  let topics = null;
  let notices = null;
  let articlesRequest;

  function node(tag, className, text) {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (text !== undefined) result.textContent = String(text);
    return result;
  }

  function icon(name) {
    const result = node('span', 'material-symbols-outlined', name);
    result.setAttribute('aria-hidden', 'true');
    return result;
  }

  function account() {
    const db = window.SlatiDB;
    return db && db.isLoggedIn() ? db.getUser()?.id || '' : '';
  }

  function rows(response, key) {
    return response?.ok && Array.isArray(response.data?.[key]) ? response.data[key] : null;
  }

  function updated(entry) {
    return entry.updatedAt || entry.createdAt || '';
  }

  function formattedDate(value) {
    const parsed = new Date(value);
    if (!value || Number.isNaN(parsed.valueOf())) return '';
    return new Intl.DateTimeFormat(MN_I18N.getLang(), { dateStyle: 'medium' }).format(parsed);
  }

  function draftUrl(entry) {
    if (entry.id === 'main') return editor;
    if (/^draft:[a-f0-9]{32}$/i.test(entry.id)) return editor + '?draft=' + encodeURIComponent(entry.id.slice(6));
    return studio + '?view=articles&filter=draft';
  }

  function record({ href, symbol, title, note, primary, event }) {
    const result = node(href ? 'a' : 'div', 'home-record' + (primary ? ' home-record-continue' : ''));
    if (href) result.href = href;
    if (event) result.dataset.creationEvent = event;
    const text = node('span');
    text.append(node('strong', '', title));
    if (note) text.append(node('small', '', note));
    result.append(icon(symbol), text);
    if (href) {
      const affordance = icon('chevron_right');
      affordance.classList.add('home-record-arrow');
      result.append(affordance);
    }
    return result;
  }

  function renderChoices() {
    element('homeChoices').replaceChildren(...choices.map(([symbol, key, path, needsAccount]) => {
      const link = node('a', 'home-choice');
      link.href = needsAccount ? linkToSignup(path) : path;
      if (needsAccount) link.dataset.creationEvent = 'creation_click';
      const text = node('span');
      text.append(node('strong', '', translate('home.choice.' + key)), node('small', '', translate('home.choiceDesc.' + key)));
      link.append(icon(symbol), text);
      return link;
    }));
  }

  function renderExamples() {
    element('homeShowcaseCards').replaceChildren(...featured.map(([starter, image, key]) => {
      const link = node('a', 'home-showcase-card');
      link.href = guestCanvas + '&starter=' + starter;
      link.dataset.creationEvent = 'example_open';
      const cover = node('img');
      cover.src = image;
      cover.alt = '';
      cover.loading = 'lazy';
      cover.decoding = 'async';
      const caption = node('span');
      caption.append(node('strong', '', translate('home.' + key)), node('small', '', translate('home.exampleLabel')));
      link.append(cover, caption);
      return link;
    }));
  }

  function publicArticles() {
    if (!articlesRequest) {
      articlesRequest = MN_API.get('/articles').then((response) => {
        articles = rows(response, 'articles');
        renderActivity();
        return articles;
      });
    }
    return articlesRequest;
  }

  function renderActivity() {
    if (articles === null && topics === null && notices === null) return;
    const latest = (articles || []).filter((entry) => entry.status === 'published').slice(0, 3).map((entry) => record({
      symbol: 'article', href: 'pages/article.html?id=' + encodeURIComponent(entry.id), title: entry.title,
      note: [entry.authorName, formattedDate(updated(entry))].filter(Boolean).join(' · ')
    }));
    const discussions = (topics || []).slice(0, 2).map((entry) => record({
      symbol: 'forum', href: 'pages/community-hub.html', title: entry.name, note: translate('home.community')
    }));
    const activity = element('activityFeed');
    if (latest.length + discussions.length) activity.replaceChildren(...latest, ...discussions);
    else activity.replaceChildren(node('p', 'home-state', translate('home.noActivity')));
    const locale = MN_I18N.getLang();
    element('dashAnnouncements').replaceChildren(...(notices || []).map((entry) => record({
      symbol: 'campaign', href: 'pages/messages.html?showTab=announcements', title: /^zh/.test(locale) ? entry.title : entry.titleEn || entry.title,
      note: formattedDate(entry.publishedAt)
    })));
  }

  function fetchActivity() {
    publicArticles();
    MN_API.get('/social/topics').then((response) => { topics = rows(response, 'topics') || []; renderActivity(); });
    MN_API.get('/announcements?limit=3').then((response) => { notices = rows(response, 'announcements') || []; renderActivity(); });
  }

  function defaultLayout() {
    return { order: keys.slice(), hidden: [] };
  }

  function readLayout() {
    const defaults = defaultLayout();
    try {
      const saved = JSON.parse(localStorage.getItem('mnHomeLayout:' + currentAccount));
      if (!Array.isArray(saved?.order) || !Array.isArray(saved?.hidden)) return defaults;
      return { order: [...new Set(saved.order.filter((key) => keys.includes(key)).concat(keys))], hidden: saved.hidden.filter((key) => keys.includes(key)) };
    } catch {
      return defaults;
    }
  }

  function applyLayout() {
    const list = element('homeModules');
    for (const [index, key] of layout.order.entries()) {
      const section = sections.find((entry) => entry.dataset.homeModule === key);
      section.hidden = layout.hidden.includes(key);
      const current = list.children[index];
      if (current !== section) list.insertBefore(section, current || null);
    }
    if (workspace && !workspace.hasWorks && !workspace.incomplete) {
      for (const key of ['worlds', 'collections']) {
        sections.find((entry) => entry.dataset.homeModule === key).hidden = true;
      }
    }
  }

  function recentTemplates() {
    try {
      const recent = JSON.parse(localStorage.getItem('fcStarterStudioHistory:' + currentAccount));
      return Array.isArray(recent) ? recent.filter((key) => Object.hasOwn(starterNames, key)).slice(0, 2) : [];
    } catch { return []; }
  }

  function renderWorkspace() {
    const projects = element('homeProjects');
    const firstProject = element('homeNewWorkspace');
    projects.classList.remove('home-records');
    firstProject.hidden = true;
    if (!workspace) {
      projects.replaceChildren(node('p', '', translate('home.loading')));
      element('homeWorlds').replaceChildren();
      element('homeCollections').replaceChildren();
      return;
    }
    const projectRows = workspace.drafts.map((entry) => ({ ...entry, symbol: 'edit_document', href: draftUrl(entry), label: 'home.draft' }))
      .concat(workspace.articles.map((entry) => ({ ...entry, symbol: 'article', href: editor + '?edit=' + encodeURIComponent(entry.id), label: 'home.article' })))
      .sort((a, b) => updated(b).localeCompare(updated(a))).slice(0, 6);
    projects.classList.toggle('home-records', projectRows.length > 0);
    if (projectRows.length) {
      projects.replaceChildren(...projectRows.map((entry, index) => record({
        href: entry.href, symbol: entry.symbol, title: entry.title || translate('home.untitled'), primary: index === 0,
        note: [translate(index === 0 ? 'home.continue' : entry.label), formattedDate(updated(entry))].filter(Boolean).join(' · ')
      })));
    } else if (workspace.incomplete) {
      projects.replaceChildren(node('p', '', translate('home.unavailable')));
    } else {
      projects.replaceChildren(...(workspace.hasWorks ? [node('p', '', translate('home.emptyProjects'))] : []));
      firstProject.hidden = workspace.hasWorks;
    }

    const worlds = workspace.worlds.slice(0, 6).map((entry) => record({
      title: entry.name, symbol: 'public', note: entry.description || entry.classification || formattedDate(updated(entry))
    }));
    element('homeWorlds').replaceChildren(...(worlds.length ? worlds : [node('p', 'home-state', translate('index.noWorlds'))]));
    const favorites = workspace.favorites.slice(0, 3).map((entry) => record({
      href: 'pages/community-post.html?id=' + encodeURIComponent(entry.id), symbol: 'bookmark', title: entry.title || translate('home.favoritePost'),
      note: translate('home.favoritePost')
    }));
    const templates = recentTemplates().map((key) => record({
      href: studio + '?intent=' + key, symbol: 'history', title: translate('home.' + starterNames[key]), note: translate('home.recentTemplate')
    }));
    element('homeCollections').replaceChildren(...favorites, ...templates, record({
      href: studio + '?intent=templates', symbol: 'dashboard_customize', title: translate('home.browseTemplates')
    }));
    applyLayout();
  }

  function syncAccount() {
    const id = account();
    if (id === currentAccount) return;
    currentAccount = id;
    workspace = null;
    layout = id ? readLayout() : defaultLayout();
    applyLayout();
    renderWorkspace();
    if (!id) return;
    Promise.all([
      MN_API.get('/drafts/fluidcanvas'),
      publicArticles(),
      MN_API.get('/social/worlds'),
      MN_API.get('/social/nations/mine'),
      MN_API.get('/social/users/' + encodeURIComponent(id) + '/posts?tab=favorites')
    ]).then(([draftResult, articleList, worldResult, nationResult, favoriteResult]) => {
      if (account() !== id) return;
      const drafts = rows(draftResult, 'drafts');
      const mine = (articleList || []).filter((entry) => entry.authorId === id);
      const worlds = rows(worldResult, 'worlds');
      const nations = rows(nationResult, 'nations');
      const combined = (worlds || []).concat(nations || []).sort((a, b) => updated(b).localeCompare(updated(a)));
      workspace = { drafts: drafts || [], articles: mine, worlds: combined, favorites: rows(favoriteResult, 'posts') || [],
        incomplete: [drafts, articleList, worlds, nations].some((result) => result === null),
        hasWorks: Boolean(drafts?.length || mine.length || combined.length) };
      renderWorkspace();
    });
  }

  function persistLayout() {
    try { localStorage.setItem('mnHomeLayout:' + currentAccount, JSON.stringify(layout)); } catch {}
    applyLayout();
    renderSettings();
  }

  function positionButton(key, label, symbol, disabled, direction) {
    const button = node('button', 'btn btn-outline home-icon-button');
    button.type = 'button';
    button.disabled = disabled;
    button.dataset.homeMove = key + direction;
    button.setAttribute('aria-label', translate(label) + ' ' + translate(names[key]));
    button.append(icon(symbol));
    button.addEventListener('click', () => {
      const index = layout.order.indexOf(key);
      const next = index + direction;
      [layout.order[index], layout.order[next]] = [layout.order[next], layout.order[index]];
      persistLayout();
      const moved = [...element('homeSettingsRows').querySelectorAll('button')].find((candidate) => candidate.dataset.homeMove === key + direction && !candidate.disabled);
      (moved || element('homeSettingsRows').querySelector('input')).focus();
    });
    return button;
  }

  function renderSettings() {
    element('homeSettingsRows').replaceChildren(...layout.order.map((key, index) => {
      const row = node('div', 'home-settings-row');
      const label = node('label');
      const checkbox = node('input');
      checkbox.type = 'checkbox';
      checkbox.checked = !layout.hidden.includes(key);
      checkbox.addEventListener('change', () => {
        layout.hidden = layout.hidden.filter((value) => value !== key);
        if (!checkbox.checked) layout.hidden.push(key);
        persistLayout();
        const boxes = element('homeSettingsRows').querySelectorAll('input');
        boxes[index]?.focus();
      });
      label.append(checkbox, node('span', '', translate(names[key])));
      row.append(label, positionButton(key, 'home.moveUp', 'keyboard_arrow_up', index === 0, -1),
        positionButton(key, 'home.moveDown', 'keyboard_arrow_down', index === layout.order.length - 1, 1));
      return row;
    }));
  }

  element('homeCustomize').addEventListener('click', () => {
    renderSettings();
    element('homeSettings').showModal();
  });
  element('homeSettingsReset').addEventListener('click', () => { layout = defaultLayout(); persistLayout(); });
  for (const name of ['mn:auth-restored', 'mn:auth-unconfirmed', 'mn:auth-ready']) window.addEventListener(name, syncAccount);
  window.addEventListener('pageshow', (event) => { if (event.persisted) renderWorkspace(); });

  function renderTranslations() {
    renderChoices();
    renderExamples();
    renderWorkspace();
    renderActivity();
    if (element('homeSettings').open) renderSettings();
  }

  MN_I18N.onChange(renderTranslations);
  renderTranslations();
  syncAccount();
  const activity = element('activityFeed');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      fetchActivity();
    }, { rootMargin: '240px' });
    observer.observe(activity.parentElement);
  } else fetchActivity();
})();
