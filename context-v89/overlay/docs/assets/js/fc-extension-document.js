(function () {
  'use strict';

  const query = new URLSearchParams(location.search);
  const article = query.get('edit');
  const team = query.get('teamDraft');
  const draft = query.get('draft');
  const experience = window.FCEditorUX?.experience;
  const draftToken = /^[a-f0-9]{32}$/;
  const newDraftToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const fresh = !experience && query.get('new') === '1' && !article && !team;
  const id = experience ? 'experience:' + experience : /^ART-\d{6,12}$/.test(article || '') ? 'article:' + article :
    /^[a-zA-Z0-9_-]{1,64}$/.test(team || '') ? 'team:' + team :
      fresh ? 'draft:' + newDraftToken() : draftToken.test(draft || '') ? 'draft:' + draft : 'main';
  function owner() {
    if (experience) return 'visitor';
    if (window.MN_AUTH?.state === 'pending') return 'pending';
    const user = window.SlatiDB?.getUser?.();
    return /^USR-\d{6,12}$/.test(user?.id || '') && window.MN_AUTH?.isLoggedIn?.() ? user.id : 'visitor';
  }
  let activeOwner;
  function begin() {
    activeOwner = owner();
    if (experience) return;
    if (fresh) {
      const url = new URL(location.href);
      url.searchParams.delete('new');
      url.searchParams.set('draft', id.slice(6));
      try { history.replaceState(history.state, '', url); } catch {}
    }
    window.addEventListener('storage',(event) => {
      if (!['slati_user','slati_session'].includes(event.key) || owner() === activeOwner) return;
      window.FCPluginRuntime?.closeAll();
      location.reload();
    });
  }
  window.FCPluginDocument = Object.freeze({
    id, begin, newDraftToken,
    get account() { return activeOwner || owner(); },
    get scope() { return (activeOwner || owner()) + ':' + id; },
    get draftKey() { return 'mn-fc-draft:' + (activeOwner || owner()) + ':' + id; },
    draftPath: '/drafts/fluidcanvas/' + encodeURIComponent(id)
  });
})();
