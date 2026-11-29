(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const reader = params.has('article');
  const previewToken = params.get('preview');
  const previewFrame = !reader && window.parent !== window && /^[a-f0-9]{32}$/.test(previewToken || '');
  const previewPreset = ['mobile', 'tablet-p'].includes(params.get('screen')) ? params.get('screen') : '169';
  const guest = !reader && !previewFrame && (params.get('guest') === '1' || params.get('demo') === '1');
  const starter = params.get('starter');
  const experience = guest ? (/^[a-z]{2,16}$/.test(starter || '') ? starter : 'blank') : previewFrame ? 'preview' : '';
  const fresh = params.get('new') === '1' && !params.has('edit') && !params.has('teamDraft');
  const handoffPattern = /^[a-f0-9]{32}$/;
  const resuming = !guest && !reader && !previewFrame && !params.has('edit') && !params.has('teamDraft') &&
    params.get('resumeGuest') === '1' && handoffPattern.test(params.get('ticket') || '');
  const guideStore = 'mn-fc-context-help:';
  const signaled = new Set();
  let api;
  let progress = {};
  const waitingHints = new Set();
  let hintKey;
  let hadCards = false;
  let badge;
  let guestStarting = false;
  let initializingDraft = false;

  if (guest) document.documentElement.dataset.fcGuest = '1';
  if (previewFrame) {
    document.documentElement.dataset.fcPreview = '1';
    document.body.classList.add('fc-viewmode');
  }

  function label(key) { return window.MN_I18N?.t('fc.guide.' + key) || key; }
  function signal(name) {
    if (previewFrame || reader || signaled.has(name) || !window.MN_FLOW) return;
    signaled.add(name);
    window.MN_FLOW.track(name);
  }
  function control(id) { return document.getElementById(id); }

  function stashScope(ticket) { return 'visitor:fc-handoff:' + ticket; }
  function stashId(ticket) { return stashScope(ticket) + '|draft'; }

  function nextEditor(ticket, workId) {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('new', '1');
    url.searchParams.set('resumeGuest', '1');
    url.searchParams.set('ticket', ticket);
    url.searchParams.set('work', workId);
    return url.pathname + url.search;
  }

  function download(draft) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(draft)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'fluidcanvas-experience.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function continueGuest() {
    if (!guest || !api || guestStarting) return;
    guestStarting = true;
    const button = control('fcGuestContinue');
    button.disabled = true;
    const { scope, newDraftToken } = window.FCPluginDocument;
    const draft = api.draft();
    const ticket = newDraftToken();
    const workId = await window.FCDraftCache.workIdentity(scope, newDraftToken).catch(() => null);
    await api.save().catch(() => false);
    const saved = workId && await window.FCDraftCache.put({ id: stashId(ticket), scope: stashScope(ticket), kind: 'handoff',
      sequence: 1, draft, workId, savedAt: Date.now() }).catch(() => false);
    if (!saved) {
      guestStarting = false;
      button.disabled = false;
      control('fcExperienceMessage').textContent = label('copyFailed');
      control('fcExperienceDownload').hidden = false;
      return;
    }
    const destination = nextEditor(ticket, workId);
    await window.MN_AUTH?.ready;
    if (window.MN_AUTH?.isLoggedIn?.()) location.assign(destination);
    else {
      const auth = new URL('/signup-and-login.html', location.origin);
      auth.searchParams.set('mode', 'signup');
      auth.searchParams.set('next', destination);
      location.assign(auth.pathname + auth.search);
    }
  }

  async function offerTransfer() {
    const url = new URL(location.href);
    const ticket = url.searchParams.get('ticket');
    if (!resuming || !api.canSeed()) return;
    const account = window.FCPluginDocument.account;
    if (!/^USR-\d{6,12}$/.test(account)) return;
    const requestedWork = url.searchParams.get('work');
    if (requestedWork !== null && !handoffPattern.test(requestedWork)) return;
    const cached = (await window.FCDraftCache.list(stashScope(ticket))).find((item) => item.id === stashId(ticket));
    const workId = cached?.workId || requestedWork || ticket;
    if (requestedWork && workId !== requestedWork) return;
    const draft = Array.isArray(cached?.draft?.cards) ? cached.draft : null;
    const initialCopy = url.searchParams.get('copyGuest');
    let copyId = handoffPattern.test(initialCopy || '') ? initialCopy : null;
    const path = (id) => '/drafts/fluidcanvas/guest-transfer/' + id;
    const receipt = (id) => window.MN_API.request(path(id) + '?owner=' + encodeURIComponent(account),
      { method: 'GET', signal: AbortSignal.timeout(7000) });
    const draftId = (reply) => reply?.ok && /^draft:[a-f0-9]{32}$/.test(reply.data?.draftId || '') ? reply.data.draftId : null;
    const sameAccount = () => window.MN_AUTH?.isLoggedIn?.() && window.SlatiDB?.getUser?.()?.id === account;
    let leaving = false;

    async function openDraft(id) {
      if (!sameAccount()) return;
      leaving = true;
      if (cached) await window.FCDraftCache.remove(cached.id, cached.sequence);
      const next = new URL(location.pathname, location.origin);
      next.searchParams.set('draft', id.slice('draft:'.length));
      location.replace(next);
    }

    const current = navigator.onLine ? await receipt(copyId || workId) : null;
    let existing = draftId(current);
    let removed = current?.status === 410;
    if (existing && (!draft || copyId)) { await openDraft(existing); return; }
    if (!draft) return;

    const dialog = control('fcResumeExperience');
    const copy = control('fcResumeCopy');
    const duplicate = control('fcResumeDuplicate');
    const status = control('fcResumeStatus');
    const later = dialog.querySelector('button[type="submit"]');
    const retainColors = api.canKeepBackgrounds() || !draft.cards.some((card) => card.cardBgColor);
    control('fcResumeColorNotice').hidden = retainColors;
    const channelName = 'mn-fc-guest-transfer:' + account + ':' + workId;
    const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channelName) : null;
    let transport;
    let inFlight = false;
    let failures = 0;
    let retry;
    function showStatus(key) {
      status.hidden = !key;
      if (key) status.dataset.i18n = 'fc.guide.' + key;
      else delete status.dataset.i18n;
      status.textContent = key ? label(key) : '';
    }

    function syncButtons() {
      const opening = existing && !copyId;
      const key = opening ? 'openTransferred' : 'copy';
      copy.dataset.i18n = 'fc.guide.' + key;
      copy.textContent = label(key);
      copy.hidden = removed && !copyId;
      duplicate.hidden = Boolean(copyId) || !(existing || removed);
      copy.disabled = duplicate.disabled = later.disabled = inFlight;
    }

    function announce() {
      if (channel) channel.postMessage('confirmed');
      else {
        try { localStorage.setItem(channelName, String(Date.now())); localStorage.removeItem(channelName); } catch {}
      }
    }

    async function synchronize() {
      if (!dialog.open || leaving || copyId || inFlight) return;
      const shared = draftId(await receipt(workId));
      if (!shared || !dialog.open || leaving || copyId || inFlight) return;
      existing = shared;
      if (transport) await openDraft(shared);
      else { showStatus('alreadyTransferred'); syncButtons(); }
    }

    function onStorage(event) {
      if (event.key === channelName && event.newValue !== null) void synchronize();
    }

    async function send() {
      if (inFlight || leaving || !dialog.open || !transport) return;
      clearTimeout(retry);
      if (!navigator.onLine) { showStatus('transferOffline'); return; }
      inFlight = true;
      syncButtons();
      showStatus('transferSaving');
      const result = await transport.send().catch(() => ({ status: 0 }));
      inFlight = false;
      const confirmed = draftId(result);
      if (confirmed) {
        if (!copyId) announce();
        await openDraft(confirmed);
        return;
      }
      removed = result.status === 410;
      syncButtons();
      if (!navigator.onLine) showStatus('transferOffline');
      else if ((result.status === 0 || result.status >= 500) && failures < 3) {
        showStatus('transferRetry');
        const delay = Math.max(2 ** failures++, Number(result.retryAfter) || 0);
        retry = setTimeout(send, Math.min(delay, 120) * 1000);
      } else showStatus('transferFailed');
    }

    function confirm(makeCopy) {
      if (inFlight || leaving || !sameAccount() || !api.canSeed()) return;
      if (makeCopy && !(existing || removed)) return;
      if (!makeCopy && existing && !copyId) { void openDraft(existing); return; }
      if ((makeCopy && !copyId) || (removed && copyId)) {
        copyId = window.FCPluginDocument.newDraftToken();
        url.searchParams.set('copyGuest', copyId);
        history.replaceState(history.state, '', url);
        transport = null;
        removed = false;
      }
      failures = 0;
      const imported = retainColors ? draft : { ...draft, cards: draft.cards.map(({ cardBgColor, ...card }) => card) };
      transport ||= window.FCDocumentTransport.create({ path: path(copyId || workId), method: 'POST',
        owner: account, body: { data: window.FCDraftModel.clean(imported) } });
      syncButtons();
      void send();
    }

    if (channel) channel.onmessage = synchronize;
    else window.addEventListener('storage', onStorage);
    window.addEventListener('online', send);
    dialog.addEventListener('cancel', (event) => { if (inFlight) event.preventDefault(); });
    dialog.addEventListener('close', () => {
      clearTimeout(retry);
      channel?.close();
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('online', send);
      if (!leaving) {
        for (const key of ['resumeGuest', 'ticket', 'work', 'copyGuest']) url.searchParams.delete(key);
        history.replaceState(history.state, '', url);
      }
    }, { once: true });
    copy.addEventListener('click', () => confirm(false));
    duplicate.addEventListener('click', () => confirm(true));
    syncButtons();
    if (existing) showStatus('alreadyTransferred');
    else if (removed) showStatus('transferFailed');
    dialog.showModal();
  }

  function guideKey() { return guideStore + (window.FCPluginDocument?.account || 'visitor'); }
  function writeProgress() {
    try { localStorage.setItem(guideKey(), JSON.stringify(progress)); } catch {}
  }

  function hint(id) {
    if (!api || !api.eligible || progress.off || progress[id] || hintKey === id) return;
    if (hintKey) { waitingHints.add(id); return; }
    hintKey = id;
    badge.textContent = label(id);
    control('fcEditorHint').hidden = false;
  }

  function dismissHint() {
    if (hintKey) progress[hintKey] = true;
    hintKey = null;
    control('fcEditorHint').hidden = true;
    writeProgress();
    for (const next of waitingHints) {
      waitingHints.delete(next);
      if (!progress[next]) { hint(next); break; }
    }
  }

  function syncTitle() {
    const title = control('titleInput').value.trim() || label('untitled');
    const name = control('fcEditorDocName');
    if (name.textContent !== title) name.textContent = title;
    if (name.title !== title) name.title = title;
  }

  function syncCanvas(allowEvent) {
    if (!api) return;
    syncTitle();
    const hasCards = api.hasCards();
    const empty = control('fcEditorEmpty');
    const hideEmpty = Boolean(hasCards || progress.off || !api.eligible);
    if (empty.hidden !== hideEmpty) empty.hidden = hideEmpty;
    if (allowEvent && !initializingDraft && !hadCards && hasCards) {
      progress.started = true;
      writeProgress();
      signal('first_card_add');
      hint('addHint');
    }
    hadCards = hasCards;
  }

  function selected() { hint('selectHint'); }
  function settings(kind) {
    if (!api) return;
    signal('first_card_settings');
    hint(kind === 'stats' ? 'statsHint' : kind === 'sheet' ? 'tableHint' : 'styleHint');
  }

  function saved(state, details) {
    if (!api || details?.dirty || !['saved', 'local'].includes(state)) return;
    if (state === 'saved' && api.hasCards()) signal('first_save');
    if (progress.started) hint('saveHint');
  }

  function beginPreview() {
    let token;
    const dialog = control('fcDraftPreview');
    const frame = control('fcDraftPreviewFrame');
    const fullSize = control('fcDraftPreviewWidth');
    const url = new URL(location.pathname, location.origin);
    const draft = api.draft();
    const send = (event) => {
      if (event.origin !== location.origin || event.source !== frame.contentWindow || event.data?.fcPreviewReady !== token) return;
      frame.contentWindow.postMessage({ fcPreviewDraft: token, draft }, location.origin);
    };
    function resize() {
      const screen = fullSize.value === '390px' ? 'mobile' : fullSize.value === '768px' ? 'tablet-p' : '169';
      token = window.FCPluginDocument.newDraftToken();
      url.searchParams.set('preview', token);
      url.searchParams.set('screen', screen);
      frame.style.setProperty('--fc-preview-width', fullSize.value);
      frame.src = url.href;
    }
    window.addEventListener('message', send);
    fullSize.addEventListener('change', resize);
    dialog.addEventListener('close', () => {
      window.removeEventListener('message', send);
      fullSize.removeEventListener('change', resize);
      frame.removeAttribute('src');
    }, { once: true });
    resize();
    dialog.showModal();
  }

  function receivePreview(render) {
    function receive(event) {
      if (event.origin !== location.origin || event.source !== window.parent || event.data?.fcPreviewDraft !== previewToken) return;
      const draft = event.data?.draft;
      if (!draft || !Array.isArray(draft.cards)) return;
      window.removeEventListener('message', receive);
      render(draft, previewPreset);
    }
    window.addEventListener('message', receive);
    window.parent.postMessage({ fcPreviewReady: previewToken }, location.origin);
  }

  async function mount(editor) {
    api = editor;
    try { progress = JSON.parse(localStorage.getItem(guideKey()) || '{}') || {}; } catch {}
    api.eligible = fresh || guest || !editor.hasCards();
    badge = control('fcEditorHintText');
    if (guest) {
      control('fcExperienceBar').hidden = false;
      control('fcGuestContinue').addEventListener('click', continueGuest);
      control('fcExperienceDownload').addEventListener('click', () => download(api.draft()));
      signal('guest_start');
    }
    if ((fresh || guest) && editor.canSeed()) {
      const initial = window.FCStarterTemplates?.build(starter, (key) => window.MN_I18N?.t(key));
      if (initial) {
        initializingDraft = true;
        try { await editor.seed(initial); } finally { initializingDraft = false; }
      }
    }
    control('fcEditorAddText').addEventListener('click', () => editor.addText());
    control('fcEditorCardLibrary').addEventListener('click', () => editor.openLibrary());
    control('fcEditorPreviewButton').addEventListener('click', beginPreview);
    control('fcEditorHelp').addEventListener('click', () => control('fcEditorHelpDialog').showModal());
    control('fcEditorHintClose').addEventListener('click', dismissHint);
    control('fcEditorSkipHints').addEventListener('click', () => {
      progress.off = true;
      waitingHints.clear();
      dismissHint();
      syncCanvas(false);
      signal('guide_skip');
    });
    control('fcEditorResetHints').addEventListener('click', () => {
      waitingHints.clear();
      dismissHint();
      progress = {};
      writeProgress();
      api.eligible = true;
      syncCanvas(false);
    });
    control('fcEditorHelpDialog').addEventListener('close', () => {
      if (control('fcEditorHelpDialog').returnValue === 'done') signal('guide_complete');
    });
    control('gridCanvas').addEventListener('input', (event) => {
      if (event.isTrusted && event.target.closest('.grid-card')) signal('first_card_edit');
    });
    const panel = document.querySelector('.asset-panel');
    const keyboardCards = [];
    for (const card of panel.querySelectorAll('.card[data-asset]')) {
      const name = card.querySelector('.label-md[data-i18n]');
      if (!name) continue;
      keyboardCards.push(card);
      card.setAttribute('role', 'button');
      card.setAttribute('aria-label', name.textContent.trim());
      card.dataset.i18nAriaLabel = name.dataset.i18n;
    }
    const compact = matchMedia('(max-width: 767px), (orientation: landscape) and (max-height: 500px)');
    function updateLibraryFocus() {
      const hidden = compact.matches ? !document.body.classList.contains('fc-mobile-assets-open') : panel.classList.contains('collapsed');
      for (const card of keyboardCards) if (card.tabIndex !== (hidden ? -1 : 0)) card.tabIndex = hidden ? -1 : 0;
    }
    const libraryVisibility = new MutationObserver(updateLibraryFocus);
    libraryVisibility.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    libraryVisibility.observe(panel, { attributes: true, attributeFilter: ['class'] });
    compact.addEventListener('change', updateLibraryFocus);
    updateLibraryFocus();
    panel.addEventListener('keydown', (event) => {
      if (event.target.matches('.card[data-asset][role="button"]') && ['Enter', ' '].includes(event.key)) {
        event.preventDefault();
        event.target.click();
      }
    });
    window.MN_I18N?.onChange(() => {
      syncTitle();
      if (hintKey) badge.textContent = label(hintKey);
    });
    syncCanvas(false);
    signal('editor_open');
    if (!guest && fresh && params.get('import') === '1') editor.importMaterial();
    if (!guest && fresh && params.get('cardtemplates') === '1') editor.cardTemplates();
    if (resuming) await offerTransfer();
  }

  window.FCEditorUX = Object.freeze({ guest, experience, previewFrame, mount, continueGuest, receivePreview,
    change: () => syncCanvas(true), restored: () => syncCanvas(false), selected, settings, saved,
    published: () => signal('first_publish') });
})();
