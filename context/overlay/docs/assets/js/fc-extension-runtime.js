(function () {
  'use strict';
  const SAFE = new URLSearchParams(location.search).get('fcSafe') === '1';
  const instances = new Set();
  const limit = 8;
  let observer;
  const bridge = new Set(['storage.get', 'storage.set', 'storage.remove', 'draft.cards', 'draft.media', 'wiki.search', 'network.get']);
  const jsonSize = (value) => {
    try { return new TextEncoder().encode(JSON.stringify(value)).length; } catch { return Infinity; }
  };

  function workerStart() {
    const send = self.postMessage.bind(self);
    const listen = self.addEventListener.bind(self);
    const handlers = new Map();
    const pending = new Map();
    let seq = 0;
    let resolveContext;
    const ready = new Promise((resolve) => { resolveContext = resolve; });
    let context;
    // Independent computation workers are created and limited by the sandbox host.
    for (const name of ['Worker', 'SharedWorker']) {
      Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false });
    }
    function request(action, args = {}) {
      if (pending.size >= 12) return Promise.reject(new Error('Too many extension requests'));
      return new Promise((resolve, reject) => {
        pending.set(++seq, { resolve, reject });
        send({ type: 'rpc', id: seq, action, args });
      });
    }
    function emit(name, data) { for (const handler of handlers.get(name) || []) handler(data); }
    listen('message', (event) => {
      const message = event.data;
      if (message.type === 'init' || message.type === 'context') {
        context = Object.freeze(message.context);
        if (message.type === 'init') resolveContext(context);
        else emit('context', context);
      }
      if (message.type === 'ping') send({ type: 'pong' });
      if (message.type === 'event') emit(message.name, message.detail);
      if (message.type === 'response') {
        const pair = pending.get(message.id);
        if (!pair) return;
        pending.delete(message.id);
        if (message.error) pair.reject(new Error(message.error));
        else pair.resolve(message.result);
      }
    });
    Object.defineProperty(self, 'FC', { value: Object.freeze({
      ready,
      get context() { return context; },
      log: (message, level = 'info') => send({ type: 'log', message: String(message).slice(0,240), level }),
      on(name, handler) {
        if (typeof handler !== 'function') return;
        const group = handlers.get(name) || new Set();
        if (group.size >= 24 || (handlers.size >= 40 && !handlers.has(name))) return;
        group.add(handler);
        handlers.set(name, group);
        return () => group.delete(handler);
      },
      render: Object.freeze({
        html: (markup) => send({ type: 'html', value: String(markup) }),
        css: (css) => send({ type: 'css', value: String(css) }),
        canvas: (width, height) => request('render.canvas', { width, height }),
        asset: (name) => request('bundle.asset', { name })
      }),
      storage: Object.freeze({ get: (key) => request('storage.get', { key }),
        set: (key, value) => request('storage.set', { key, value }),
        remove: (key) => request('storage.remove', { key }) }),
      data: Object.freeze({ cards: () => request('draft.cards'),
        image: (cardId, field) => request('draft.media', { cardId, field }),
        searchWiki: (query) => request('wiki.search', { query }) }),
      network: Object.freeze({ get: (sourceId) => request('network.get', { sourceId }) }),
      compute: Object.freeze({ run: (entry, input) => request('compute.run', { entry, input }) }),
      assets: Object.freeze({ list: () => request('assets.list'), register: (entry) => request('assets.register', entry),
        create: (id) => request('assets.create', { id }), drop: (id, x, y) => request('assets.drop', { id, x, y }),
        layout: Object.freeze({ get: () => request('assets.layout.get'), set: (layout) => request('assets.layout.set', { layout }) }) }),
      commands: Object.freeze({ list: () => request('commands.list'), run: (id, args) => request('commands.run', { id, args }),
        batch: (entries) => request('commands.batch', { entries }), handle(handler) {
          if (typeof handler !== 'function') throw new TypeError('A command handler is required');
          const receive = async ({ job, id, args, phase }) => {
            try { await request('commands.reply', { job, value: await handler(id, args, phase) }); }
            catch (error) { await request('commands.reply', { job, error: String(error.message || error).slice(0, 160) }).catch(() => {}); }
          };
          return FC.on('command:invoke', receive);
        }, onInvoke(handler) { return FC.on('command:invoke', handler); } }),
      extensions: Object.freeze({ send: (peerId, name, detail) => request('extension.send', { peerId, name, detail }) }),
      update: (data, previewText) => request('card.update', { data, previewText }),
      setDepth: (style) => request('card.depth', { style }),
      events: Object.freeze({ emit: (name, detail) => request('event.emit', { name, detail }) })
    }) });
  }

  function isolatedFrame() {
    const mount = document.getElementById('surface');
    const sheet = document.createElement('style');
    document.head.append(sheet);
    const tags = new Set(('div span p h1 h2 h3 h4 h5 h6 button input select option label fieldset legend textarea strong b em i small sup sub ul ol li dl dt dd section article header footer nav aside time details summary table caption tbody thead tfoot tr th td code pre br hr figure figcaption img progress meter svg g path rect circle ellipse polygon polyline line text tspan defs lineargradient radialgradient stop clippath mask').split(' '));
    const attributes = new Set(('id class style title role type name value placeholder disabled checked selected min max step rows cols dir lang for tabindex aria-label aria-pressed aria-expanded aria-describedby data-fc-action data-fc-capture viewbox preserveaspectratio d x y cx cy r rx ry x1 x2 y1 y2 width height transform fill fill-opacity stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-opacity points opacity offset stop-color stop-opacity gradientunits gradienttransform clip-path mask').split(' '));
    let port;
    let worker;
    let pong = 0;
    let messages = 0;
    let heartbeat;
    let files;
    let canvas;
    const compute = new Set();
    const notify = (message) => port?.postMessage(message);
    const respond = (id, result, error, transfers) =>
      worker?.postMessage({ type: 'response', id, result, error }, transfers || []);
    function release() {
      clearInterval(heartbeat);
      for (const job of compute) job.stop();
      worker?.terminate();
      worker = null;
      mount.replaceChildren();
      canvas = null;
    }
    function fail(message) {
      release();
      notify({ type: 'error', message });
    }
    function calculate(message) {
      const { entry, input } = message.args || {};
      if (compute.size >= 2 || typeof entry !== 'string' || !entry.endsWith('.js') || !Object.hasOwn(files || {}, entry)) {
        respond(message.id, null, 'Computation worker unavailable or busy');
        return;
      }
      const bootstrap = `for (const name of ['Worker','SharedWorker']) Object.defineProperty(self,name,{value:undefined});\n`;
      const url = URL.createObjectURL(new Blob([bootstrap, files[entry]], { type: 'text/javascript' }));
      let child;
      try { child = new Worker(url); }
      catch { respond(message.id, null, 'Could not start computation'); return; }
      finally { URL.revokeObjectURL(url); }
      const job = { stop() { child.terminate(); clearTimeout(timer); compute.delete(job); } };
      const finish = (value, error) => { job.stop(); respond(message.id, value, error); };
      const timer = setTimeout(() => finish(null, 'Computation deadline exceeded'), 4000);
      compute.add(job);
      child.onmessage = ({ data }) => {
        try {
          if (JSON.stringify(data).length > 32768) throw new Error();
          finish(data);
        } catch { finish(null, 'Computation result exceeds its data limit'); }
      };
      child.onerror = () => finish(null, 'Computation failed');
      child.postMessage(input);
    }
    function markup(value) {
      const holder = document.createElement('template');
      holder.innerHTML = value;
      const elements = holder.content.querySelectorAll('*');
      if (elements.length > 450) return;
      for (const item of elements) {
        const name = item.localName.toLowerCase();
        if (!tags.has(name)) { item.remove(); continue; }
        for (const attribute of [...item.attributes]) {
          const key = attribute.name.toLowerCase();
          if (name === 'img' && key === 'alt') continue;
          if (name === 'img' && key === 'src' && /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=]+$/i.test(attribute.value)) continue;
          if (!attributes.has(key) || key === 'type' && name === 'input' &&
              !/^(text|number|checkbox|radio|range|color|email|search|date)$/i.test(attribute.value)) item.removeAttribute(attribute.name);
        }
      }
      mount.replaceChildren(holder.content);
      if (canvas) mount.append(canvas);
    }
    function fromWorker(event) {
      const message = event.data;
      if (!message || typeof message !== 'object') return;
      if (message.type === 'pong') { pong = Date.now(); return; }
      if (++messages > 300) { fail('Extension exceeded its message budget'); return; }
      if (message.type === 'html' && typeof message.value === 'string' && message.value.length <= 40000) markup(message.value);
      if (message.type === 'css' && typeof message.value === 'string' && message.value.length <= 24000) sheet.textContent = message.value;
      if (message.type === 'log' && typeof message.message === 'string' && message.message.length <= 240 && ['info','warn','error'].includes(message.level)) notify(message);
      if (message.type !== 'rpc' || !Number.isSafeInteger(message.id)) return;
      if (message.action === 'bundle.asset') {
        const name = message.args?.name;
        respond(message.id, typeof name === 'string' && Object.hasOwn(files, name) ? files[name] : null);
      } else if (message.action === 'compute.run') {
        let bytes;
        try { bytes = JSON.stringify(message.args?.input ?? null).length; } catch { bytes = Infinity; }
        if (bytes <= 32768) calculate(message);
        else respond(message.id, null, 'Computation input exceeds its data limit');
      } else if (message.action === 'render.canvas') {
        const { width, height } = message.args || {};
        if (canvas || !HTMLCanvasElement.prototype.transferControlToOffscreen ||
            ![width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= 1024)) {
          respond(message.id, null, 'Canvas unavailable or outside the size limit');
          return;
        }
        canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.style.cssText = 'max-inline-size:100%;block-size:auto;display:block';
        canvas.dataset.fcAction = 'canvas';
        mount.append(canvas);
        const offscreen = canvas.transferControlToOffscreen();
        respond(message.id, offscreen, null, [offscreen]);
      } else {
        notify(message);
      }
    }
    window.addEventListener('message', function receive(event) {
      if (port || event.source !== parent || event.data !== 'fc-extension-connect' || event.ports.length !== 1) return;
      port = event.ports[0];
      window.removeEventListener('message', receive);
      port.onmessage = (message) => {
        const data = message.data;
        if (data.type === 'start' && !worker) {
          files = data.files;
          const url = URL.createObjectURL(new Blob([data.bootstrap, '\n', files[data.entry]], { type: 'text/javascript' }));
          try { worker = new Worker(url); }
          catch { fail('The sandbox could not start'); return; }
          finally { URL.revokeObjectURL(url); }
          pong = Date.now();
          worker.onmessage = fromWorker;
          worker.onerror = () => fail('The extension stopped with an error');
          worker.postMessage({ type: 'init', context: data.context });
          heartbeat = setInterval(() => {
            messages = 0;
            if (Date.now() - pong > 5000) fail('The extension stopped responding');
            else worker?.postMessage({ type: 'ping' });
          }, 1000);
        } else if (data.type === 'shutdown') {
          release();
          port.close();
        } else if (data.type === 'response' || data.type === 'event' || data.type === 'context') {
          worker?.postMessage(data);
        }
      };
      notify({ type: 'ready' });
    });
    let lastMove = 0;
    for (const type of ['click', 'change', 'input', 'pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'wheel', 'keydown', 'keyup']) {
      mount.addEventListener(type, (event) => {
        const control = event.target.closest?.('[data-fc-action]');
        const action = control?.dataset.fcAction;
        if (!worker || !action || action.length > 60) return;
        if (type === 'pointerdown' && control.hasAttribute('data-fc-capture')) {
          try { control.setPointerCapture(event.pointerId); } catch {}
        }
        if (type === 'pointermove' && performance.now() - lastMove < 30) return;
        if (type === 'pointermove') lastMove = performance.now();
        const rect = control.getBoundingClientRect();
        worker.postMessage({ type: 'event', name: type, detail: {
          action, value: String(control.value ?? '').slice(0, 4000), checked: control.checked === true,
          x: (event.clientX - rect.left) / (rect.width || 1), y: (event.clientY - rect.top) / (rect.height || 1),
          key: event.key?.slice(0, 24), code: event.code?.slice(0, 24),
          pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
          over: Number.isFinite(event.clientX) && Number.isFinite(event.clientY) ?
            document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-fc-action]')?.dataset.fcAction?.slice(0, 60) : undefined,
          pointerType: event.pointerType, buttons: event.buttons, deltaX: event.deltaX, deltaY: event.deltaY,
          shift: event.shiftKey, alt: event.altKey, control: event.ctrlKey || event.metaKey
        } });
      });
    }
  }

  function documentSource() {
    const nonce = crypto.randomUUID().replaceAll('-', '');
    const csp = "default-src 'none'; script-src 'nonce-" + nonce + "'; worker-src blob:; connect-src 'none'; img-src data:; " +
      "style-src 'unsafe-inline'; font-src data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
    const script = '(' + isolatedFrame.toString().replace(/<\/script/gi, '<\\/script') + ')();';
    return '<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' + csp +
      '"><style>body{margin:0;color:inherit;font:14px system-ui}#surface{padding:6px;overflow-wrap:anywhere}*{box-sizing:border-box}</style>' +
      '<div id="surface"></div><script nonce="' + nonce + '">' + script + '</script>';
  }

  function api(path, opts) {
    return window.FCExtensions?.request(path, opts) ?? Promise.resolve({ ok: false });
  }

  function base(target) { return '/extensions/' + encodeURIComponent(target.extensionId); }

  function contextFor(holder, owner, target, options, visible) {
    const root = document.documentElement;
    const canvas = document.getElementById('gridCanvas');
    const rect = owner.getBoundingClientRect();
    const geometry = owner.dataset;
    return {
      surface: options.surface || 'card', mode: options.reviewBundle ? 'review' : options.article ? 'read' : 'edit',
      cardType: target.cardType, panelId: target.panelId || null,
      data: target.data ?? {}, references: target.references || {},
      theme: root.dataset.theme || 'light', locale: root.lang || 'en',
      performance: options.visualPolicy || { motion: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full', scale: 1 },
      width: owner.offsetWidth || Math.round(rect.width), height: owner.offsetHeight || Math.round(rect.height),
      viewWidth: holder.clientWidth, viewHeight: holder.clientHeight,
      x: Number(geometry.x || 0), y: Number(geometry.y || 0),
      column: Number(geometry.col || 0), row: Number(geometry.row || 0),
      rotation: Number(geometry.rotate || 0), zoom: canvas?.offsetWidth ? canvas.getBoundingClientRect().width / canvas.offsetWidth : 1,
      device: matchMedia('(max-width:640px)').matches ? 'phone' : matchMedia('(pointer:coarse)').matches ? 'touch' : 'desktop',
      selected: !options.article && owner.classList.contains('selected'),
      group: geometry.groupId || null, visible: visible && !document.hidden && geometry.hidden !== '1'
    };
  }

  function watchOwners() {
    if (observer) return;
    observer = new MutationObserver(() => {
      for (const instance of instances) {
        if (!instance.owner.isConnected || !instance.holder.isConnected ||
            (instance.ready && !instance.frame?.isConnected)) instance.stop();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function mount(holder, target, options = {}) {
    if (SAFE) return () => {};
    if (instances.size >= limit) {
      options.error?.('Close another extension panel before opening this one.');
      return () => {};
    }
    let frame;
    let channel;
    let timer;
    let resize;
    let intersection;
    let attributes;
    let frameRequest;
    let verifyTimer;
    let reviewTimer;
    let priorContext;
    let visible = true;
    let responses = 0;
    let since = Date.now();
    let stopped = false;
    const abort = new AbortController();
    const owner = options.owner || holder.closest('.grid-card') || holder;
    const appearance = options.surface === 'card' && (owner.matches?.('.grid-card, .art-card') ? owner :
      holder.closest('.grid-card, .art-card'));
    let appliedDepth = false;
    const review = options.reviewBundle;
    const scope = review ? Symbol('review') : options.article ? 'article:' + options.article : options.docId || 'workspace:' + location.pathname;
    const instance = { id: target.extensionId, version: target.extensionVersion, docId: options.docId, scope, holder, owner, stop, notify };
    const commandSession = options.commands?.connect(instance, options.article === undefined ? options.surface : 'read');
    const assetSession = options.assetProfile && !options.article ? window.FCPluginAssets?.connect(instance, options.assetProfile) : null;
    instances.add(instance);
    watchOwners();
    function stop() {
      if (stopped) return;
      stopped = true;
      abort.abort();
      clearTimeout(timer);
      clearInterval(verifyTimer);
      clearTimeout(reviewTimer);
      resize?.disconnect();
      intersection?.disconnect();
      attributes?.disconnect();
      cancelAnimationFrame(frameRequest);
      commandSession?.close();
      assetSession?.close();
      if (appliedDepth) window.FCDepth?.setOverride(appearance, null, instance);
      channel?.port1.postMessage({ type: 'shutdown' });
      channel?.port1.close();
      channel?.port2.close();
      frame?.remove();
      instances.delete(instance);
      if (!instances.size) { observer?.disconnect(); observer = null; }
      options.closed?.();
    }
    function log(reason, level = 'error') {
      if (!options.article && target.extensionId?.startsWith('personal.')) {
        try {
          const key = 'mn-fc-runtime-log:' + target.extensionId;
          const prior = JSON.parse(localStorage.getItem(key) || '[]');
          localStorage.setItem(key, JSON.stringify([...prior.slice(-14), { time: new Date().toISOString(), level, message: String(reason).slice(0, 240) }]));
        } catch {}
      }
    }
    function fail(reason) {
      log(reason);
      stop(); options.error?.(reason);
    }
    function notify(name, detail) { channel?.port1.postMessage({ type: 'event', name, detail }); }
    function updateContext() {
      if (frameRequest || stopped || !instance.ready) return;
      frameRequest = requestAnimationFrame(() => {
        frameRequest = undefined;
        const context = contextFor(holder, owner, target, options, visible);
        const state = JSON.stringify(context);
        if (state === priorContext) return;
        priorContext = state;
        channel.port1.postMessage({ type: 'context', context });
        notify('resize', { width: context.viewWidth, height: context.viewHeight });
      });
    }
    const url = new URLSearchParams({ version: target.extensionVersion });
    if (options.article) { url.set('article', options.article); url.set('card', target.id); }
    const payload = review ? Promise.resolve({ ok: true, data: review }) : api(base(target) + '/runtime?' + url, { signal: abort.signal });
    payload.then((response) => {
      if (stopped) return;
      if (!response.ok || !response.data?.files) { fail('Extension runtime unavailable'); return; }
      frame = document.createElement('iframe');
      instance.frame = frame;
      frame.title = options.title || 'FluidCanvas extension';
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; payment 'none'");
      frame.referrerPolicy = 'no-referrer';
      frame.className = 'fcx-sandbox-frame';
      frame.srcdoc = documentSource();
      channel = new MessageChannel();
      channel.port1.onmessage = async ({ data }) => {
        if (stopped || !data) return;
        if (data.type === 'ready') {
          if (instance.ready) return;
          instance.ready = true;
          clearTimeout(timer);
          const context = contextFor(holder, owner, target, options, visible);
          priorContext = JSON.stringify(context);
          channel.port1.postMessage({ type: 'start', ...response.data, bootstrap: '(' + workerStart.toString() + ')();', context });
          resize = new ResizeObserver(updateContext);
          resize.observe(holder);
          if (owner !== holder) resize.observe(owner);
          attributes = new MutationObserver(updateContext);
          attributes.observe(owner, { attributes: true, attributeFilter: ['style','class','data-x','data-y','data-col','data-row','data-rotate','data-group-id','data-hidden'] });
          attributes.observe(document.documentElement, { attributes: true, attributeFilter: ['lang','data-theme'] });
          const canvas = document.getElementById('gridCanvas');
          if (canvas) attributes.observe(canvas.parentElement || canvas, { attributes: true, attributeFilter: ['style','class'] });
          if (typeof IntersectionObserver === 'function') {
            intersection = new IntersectionObserver(([entry]) => { visible = Boolean(entry?.isIntersecting); updateContext(); });
            intersection.observe(owner);
          }
          document.addEventListener('visibilitychange', updateContext, { signal: abort.signal });
          window.addEventListener('resize', updateContext, { signal: abort.signal });
          if (review) reviewTimer = setTimeout(() => fail('The isolated review session has ended.'), 90000);
          else {
            verifyTimer = setInterval(async () => {
              const check = await api(base(target) + '/runtime-status?' + url, { signal: abort.signal });
              if (!stopped && [401, 403, 404].includes(check.status)) fail('This extension version is unavailable or disabled. Saved card data is retained.');
            }, 45000);
          }
          options.ready?.(notify);
          return;
        }
        if (data.type === 'error') { fail(data.message); return; }
        if (data.type === 'log') { log(data.message, data.level); return; }
        if (data.type !== 'rpc' || typeof data.action !== 'string' || !Number.isSafeInteger(data.id) || jsonSize(data.args) > 52000) return;
        if (Date.now() - since > 60000) { since = Date.now(); responses = 0; }
        let result;
        let error;
        try {
          if (++responses > 100) throw new Error('Extension request limit reached');
          if (review) throw new Error('Host APIs are unavailable in an isolated review');
          if (data.action === 'card.depth' && appearance?.isConnected && window.FCDepth) {
            const value = data.args?.style;
            if (value !== null && (!value || typeof value !== 'object' || Array.isArray(value) || jsonSize(value) > 4096)) {
              throw new Error('Invalid card appearance');
            }
            window.FCDepth.setOverride(appearance, value, instance);
            appliedDepth = value !== null;
            result = true;
          } else if (options.chartOnly) {
            throw new Error('Chart renderers receive only this chart and its declared appearance.');
          } else if (data.action.startsWith('commands.') && commandSession && !options.article) {
            result = await commandSession.request(data.action.slice(9), data.args || {});
          } else if (data.action.startsWith('assets.') && assetSession) {
            result = await assetSession.request(data.action.slice(7), data.args || {});
          } else if (data.action === 'card.update' && !options.article && options.update) {
            const { data: value, previewText } = data.args || {};
            if (!value || typeof value !== 'object' || Array.isArray(value) || jsonSize(value) > 49152 ||
                (previewText !== undefined && (typeof previewText !== 'string' || previewText.length > 2000))) throw new Error('Invalid card data');
            options.update(JSON.parse(JSON.stringify(value)), previewText);
            result = true;
          } else if (data.action === 'event.emit') {
            const { name, detail } = data.args || {};
            if (!/^[a-z][a-z0-9.-]{0,39}$/.test(name) || jsonSize(detail) > 8192) throw new Error('Invalid event');
            for (const peer of instances) if (peer !== instance && peer.id === instance.id && peer.scope === instance.scope) peer.notify('extension:' + name, detail);
            result = true;
          } else if (data.action === 'extension.send' && !options.article) {
            const { peerId, name, detail } = data.args || {};
            if (peerId === instance.id || !/^[a-z][a-z0-9.-]{0,39}$/.test(name) || jsonSize(detail) > 8192) throw new Error('Invalid extension message');
            const peers = [...instances].filter((item) => item.id === peerId && item.scope === instance.scope);
            const versions = new Set(peers.map((item) => item.version));
            for (const version of versions) {
              const reply = await api(base(target) + '/bridge', { method: 'POST', signal: abort.signal, body: {
                version: target.extensionVersion, action: data.action, args: { peerId, peerVersion: version, name, detail }
              } });
              if (!reply.ok) throw new Error('Peer permission denied');
              if (!stopped) for (const peer of peers) if (peer.version === version && instances.has(peer)) peer.notify('peer:' + name, { from: instance.id, detail });
            }
            result = peers.length > 0;
          } else if (bridge.has(data.action) && !options.article) {
            const args = data.action.startsWith('draft.') ? { ...data.args, docId: options.docId } : data.args;
            const reply = await api(base(target) + '/bridge', { method: 'POST', signal: abort.signal,
              body: { version: target.extensionVersion, action: data.action, args } });
            if (!reply.ok) throw new Error(reply.data?.error?.message || 'Extension permission denied');
            result = reply.data.value;
          } else { throw new Error('This action is unavailable on this surface'); }
        } catch (err) { error = String(err.message || 'Extension request failed').slice(0, 240); }
        if (!stopped) channel.port1.postMessage({ type: 'response', id: data.id, result, error });
      };
      timer = setTimeout(() => fail('The extension frame failed to load'), 8000);
      frame.addEventListener('load', () => frame.contentWindow?.postMessage('fc-extension-connect', '*', [channel.port2]), { once: true });
      holder.replaceChildren(frame);
    }).catch(() => { if (!stopped) fail('Extension runtime unavailable'); });
    return stop;
  }

  function mountReview(holder, build, selected, onError) {
    if (SAFE) {
      onError?.('The sandbox is disabled in safe mode.');
      return () => {};
    }
    return mount(holder, { extensionId: build.id, extensionVersion: build.version, cardType: selected.cardType,
      panelId: selected.panelId, data: selected.data || {} }, {
      surface: selected.surface, reviewBundle: { files: build.files, entry: build.entry },
      title: '扩展隔离预览', error: onError
    });
  }

  function closeAll() { for (const item of instances) item.stop(); }
  function closeExtension(id) { for (const item of instances) if (item.id === id) item.stop(); }
  window.addEventListener('pagehide', closeAll);
  window.FCPluginRuntime = { mount, mountReview, closeAll, closeExtension, safe: SAFE };
})();
