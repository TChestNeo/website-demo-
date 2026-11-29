(function (root) {
  'use strict';
  let catalog;
  let fetched = 0;
  const mounted = new Set();

  async function available() {
    if (!root.FCExtensions || !root.FCPluginRuntime || root.FCPluginRuntime.safe) return [];
    if (!catalog || Date.now() - fetched > 2000) {
      fetched = Date.now();
      catalog = root.FCExtensions.store().then((result) => {
        const data = result.ok && result.data;
        const packs = data?.extensions || data?.items || [];
        return packs.filter((pack) => pack.enabled && pack.installedManifest?.capabilityMode === 'sandbox').flatMap((pack) =>
          (pack.installedManifest.cardTypes || []).filter((definition) => definition.rendererKind).map((definition) => ({
            id: pack.id, version: pack.installedVersion, cardType: definition.type,
            schemaVersion: definition.schemaVersion || 1, rendererKind: definition.rendererKind,
            mode: definition.mode || 'preview-allowed', title: (pack.name || pack.id) + ' / ' + (definition.name || definition.label || definition.type) })));
      }).catch(() => []);
    }
    return catalog;
  }

  function clear(state) {
    const stop = state.stopExtension;
    state.stopExtension = null;
    stop?.();
    state.extensionButton?.remove();
    state.extensionHolder?.remove();
    state.extensionButton = null;
    state.extensionHolder = null;
  }

  function attach(state) {
    const binding = state.model.extension;
    const runtime = root.FCPluginRuntime;
    const { articleId, editable, cardId } = state.options;
    const signature = binding ? JSON.stringify(binding) : '';
    const input = binding ? JSON.stringify([state.model.type, state.model.dataset, state.model.style, state.model.layout]) : '';
    if (state.binding === signature && state.extensionData === input) return;
    const previous = state.binding;
    state.binding = signature;
    state.extensionData = input;
    const generation = (state.extensionGeneration || 0) + 1;
    state.extensionGeneration = generation;
    if (!binding || !runtime || runtime.safe || !editable && (!articleId || binding.id.startsWith('personal.'))) {
      mounted.delete(state); clear(state); return;
    }
    mounted.add(state);
    const userIsViewing = !!state.stopExtension;
    clear(state);
    function connect(spec) {
      if (!spec || generation !== state.extensionGeneration || !state.holder.isConnected) return;
      const target = { id: cardId, extensionId: binding.id, extensionVersion: binding.version,
        cardType: binding.cardType, rendererKind: spec.rendererKind, schemaVersion: spec.schemaVersion || 1,
        capabilityMode: 'sandbox', mode: spec.mode || 'preview-allowed',
        data: { chartSDK: 1, type: state.model.type, dataset: state.model.dataset, style: state.model.style, layout: state.model.layout, config: binding.config } };
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'fc-chart-button fc-chart-extension-control';
      button.dataset.fcReadInteraction = 'true';
      button.textContent = 'Extension';
      button.setAttribute('aria-label', 'Open sandbox chart renderer');
      state.extensionButton = button;
      state.plot.append(button);
      const show = () => {
        if (state.stopExtension) {
          const stop = state.stopExtension;
          state.stopExtension = null;
          stop();
          return;
        }
        const overlay = document.createElement('div');
        overlay.className = 'fc-chart-extension';
        state.extensionHolder = overlay;
        state.plot.append(overlay);
        button.textContent = 'Close';
        const reset = () => {
          overlay.remove();
          if (state.extensionHolder === overlay) state.extensionHolder = null;
          button.textContent = 'Extension';
          state.stopExtension = null;
        };
        state.stopExtension = runtime.mount(overlay, target, { surface: 'card', owner: state.holder, article: articleId,
          docId: root.FCPluginDocument?.id, chartOnly: true, ready: () => { overlay.dataset.running = ''; },
          closed: reset, error: reset });
      };
      button.addEventListener('pointerdown', (event) => event.stopPropagation());
      button.onclick = (event) => { event.stopPropagation(); show(); };
      if (editable && userIsViewing && previous === signature) show();
    }
    if (editable) available().then((items) => {
      const match = items.find((item) => item.id === binding.id && item.version === binding.version && item.cardType === binding.cardType);
      if (match) return connect(match);
      if (items.some((item) => item.id === binding.id)) {
        return root.MN_API?.get('/extensions/' + encodeURIComponent(binding.id) + '/runtime-status?version=' + encodeURIComponent(binding.version))
          .then((reply) => { if (reply.ok && reply.data?.available) connect({}); });
      }
    }).catch(() => {});
    else Promise.resolve().then(() => connect({}));
  }

  function reload(id) {
    catalog = null;
    for (const state of mounted) {
      if (id && state.model.extension?.id !== id) continue;
      state.extensionData = null;
      attach(state);
    }
  }
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('mn-fc-extension-status');
    channel.onmessage = (event) => reload(event.data?.id);
  }
  root.addEventListener('fc:extensions-changed', () => reload());
  root.FCChartExtensions = Object.freeze({ available, attach, remove: (state) => { mounted.delete(state); clear(state); } });
})(window);
