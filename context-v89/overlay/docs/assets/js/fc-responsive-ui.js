/* FluidCanvas mobile responsive controls.  This layer deliberately leaves the
 * desktop mouse/right-click workflow untouched. */
(function () {
  'use strict';
  var mq = window.matchMedia('(max-width: 767px), (orientation: landscape) and (max-height: 500px)');
  var mounted = false;

  function translateMounted(container) {
    var i18n = window.MN_I18N;
    if (!i18n) return;
    [container].concat(Array.from(container.querySelectorAll('[data-i18n], [data-i18n-aria-label]'))).forEach(function (element) {
      var textKey = element.getAttribute('data-i18n');
      var labelKey = element.getAttribute('data-i18n-aria-label');
      var text = textKey && i18n.t(textKey);
      var label = labelKey && i18n.t(labelKey);
      if (text) element.textContent = text;
      if (label) element.setAttribute('aria-label', label);
    });
  }

  function isMobile() { return !!mq.matches; }
  function zoom() {
    var canvas = document.getElementById('gridCanvas');
    return canvas ? (parseFloat(canvas.style.zoom) || 1) : 1;
  }
  function updateZoom() {
    var out = document.querySelector('.fc-mobile-zoom-readout');
    if (out) out.textContent = Math.round(zoom() * 100) + '%';
  }
  function closeAssets() {
    document.body.classList.remove('fc-mobile-assets-open');
    var b = document.querySelector('.fc-mobile-asset-fab');
    if (b) b.setAttribute('aria-expanded', 'false');
  }
  function openAssets() {
    if (!isMobile() || document.body.classList.contains('fc-viewmode')) return;
    var panel = document.querySelector('.asset-panel');
    if (!panel) return;
    panel.classList.remove('collapsed');
    document.body.classList.add('fc-mobile-assets-open');
    var b = document.querySelector('.fc-mobile-asset-fab');
    if (b) b.setAttribute('aria-expanded', 'true');
  }

  function sheetBounds() {
    var h = Math.max(window.innerHeight || 0, 1);
    return { min: Math.round(h * 0.42), max: Math.round(h * 0.88) };
  }

  // The asset sheet follows the finger 1:1.  It deliberately uses pointer
  // capture only on its grab handle, so the editor's existing touch bridge
  // remains the single authority for card drag, resize, long-press and pinch.
  function bindSheetResize(panel, handle) {
    var drag = null;
    function finish(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      var shouldClose = drag.lastHeight <= sheetBounds().min && drag.deltaY > 88;
      try { handle.releasePointerCapture(drag.id); } catch (_) {}
      document.body.classList.remove('fc-mobile-assets-resizing');
      drag = null;
      if (shouldClose) {
        panel.style.removeProperty('--fc-mobile-asset-sheet-h');
        closeAssets();
      }
    }
    handle.addEventListener('pointerdown', function (e) {
      if (!isMobile() || e.button !== 0) return;
      openAssets();
      var box = panel.getBoundingClientRect();
      drag = { id: e.pointerId, startY: e.clientY, startHeight: box.height, lastHeight: box.height, deltaY: 0 };
      // Some embedded WebViews expose Pointer Events but reject capture for a
      // compatibility mouse pointer.  Capture improves continuity when it is
      // available; failure must not cancel the resize gesture itself.
      try { handle.setPointerCapture(e.pointerId); } catch (_) {}
      document.body.classList.add('fc-mobile-assets-resizing');
      e.preventDefault();
    });
    handle.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      var bounds = sheetBounds();
      drag.deltaY = e.clientY - drag.startY;
      // A soft resistance outside the useful range keeps the handle responsive
      // without allowing the sheet to jump under the finger.
      var wanted = drag.startHeight - drag.deltaY;
      if (wanted < bounds.min) wanted = bounds.min - (bounds.min - wanted) * 0.22;
      if (wanted > bounds.max) wanted = bounds.max + (wanted - bounds.max) * 0.22;
      drag.lastHeight = wanted;
      panel.style.setProperty('--fc-mobile-asset-sheet-h', Math.round(wanted) + 'px');
      e.preventDefault();
    });
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
  }

  function bindKeyboardLayout() {
    var viewport = window.visualViewport;
    var editor = document.querySelector('.editor-body');
    if (!viewport || !editor || !window.matchMedia('(pointer: coarse)').matches) return;
    var width = window.innerWidth;
    var availableHeight = viewport.height;
    var frame = 0;

    function update() {
      frame = 0;
      if (Math.abs(window.innerWidth - width) > 40) {
        width = window.innerWidth;
        availableHeight = viewport.height;
      }
      availableHeight = Math.max(availableHeight, viewport.height);
      var active = document.activeElement;
      var host = active?.closest('#gridCanvas [contenteditable="true"]');
      var editing = isMobile() && !!host && availableHeight - viewport.height > 110;
      document.body.classList.toggle('fc-mobile-keyboard-editing', editing);
      if (!editing || !editor.contains(host)) return;

      var selection = window.getSelection();
      var target = host.getBoundingClientRect();
      if (selection?.rangeCount && host.contains(selection.focusNode)) {
        var range = document.createRange();
        range.setStart(selection.focusNode, selection.focusOffset);
        var caret = range.getBoundingClientRect();
        if (caret.height) target = caret;
      }
      var canvas = editor.getBoundingClientRect();
      var top = Math.max(canvas.top, viewport.offsetTop) + 8;
      var bottom = Math.min(canvas.bottom, viewport.offsetTop + viewport.height) - 8;
      if (bottom <= top) return;
      if (target.bottom > bottom) editor.scrollTop += target.bottom - bottom;
      else if (target.top < top) editor.scrollTop -= top - target.top;
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    viewport.addEventListener('resize', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    document.addEventListener('selectionchange', function () {
      if (document.body.classList.contains('fc-mobile-keyboard-editing')) schedule();
    });
  }

  // Phone users should not have to discover a long-press gesture before they
  // can reach the normal card menu.  This is only a visible shortcut: the
  // actual commands still live in the editor's one existing context menu.
  function mountCardActions() {
    var canvas = document.getElementById('gridCanvas');
    if (!canvas) return;
    var bar = document.createElement('div');
    bar.className = 'fc-mobile-card-actions';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Selected card actions');
    bar.setAttribute('data-i18n-aria-label', 'fc.mobile.cardActions');
    bar.innerHTML = '<button type="button" data-fc-mobile-action="menu" data-i18n="fc.mobile.actions">Actions</button><button type="button" data-fc-mobile-action="edit" data-i18n="fc.mobile.editText">Edit text</button>';
    translateMounted(bar);
    document.querySelector('.canvas-body').appendChild(bar);

    function selected() { return canvas.querySelector('.grid-card.selected'); }
    function sync() {
      var card = selected();
      document.body.classList.toggle('fc-mobile-card-selected', !!(isMobile() && card));
      var edit = bar.querySelector('[data-fc-mobile-action="edit"]');
      if (edit) edit.disabled = !(card && card.querySelector('.card-text-content[data-fc-text-host], [contenteditable="true"]'));
    }
    bar.addEventListener('click', function (e) {
      var action = e.target.closest('button[data-fc-mobile-action]');
      if (!action || !isMobile()) return;
      var card = selected();
      if (!card) return;
      if (action.dataset.fcMobileAction === 'edit') {
        var host = card.querySelector('.card-text-content[data-fc-text-host], [contenteditable="true"]');
        if (host) {
          host.focus({ preventScroll: true });
          var range = document.createRange();
          range.selectNodeContents(host); range.collapse(false);
          var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
        }
        return;
      }
      closeAssets();
      // Let this button click finish bubbling first.  The legacy document
      // click handler intentionally closes menus; opening synchronously here
      // would make a phone menu flash and disappear in the same tap.
      setTimeout(function () {
        var r = card.getBoundingClientRect();
        // The existing card listener owns visibility, permissions and the
        // menu contents.  We merely give it the same trigger a long press uses.
        card.dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true, cancelable: true, view: window, button: 2,
          clientX: r.left + Math.min(32, r.width / 2),
          clientY: r.top + Math.min(32, r.height / 2)
        }));
      }, 0);
    });
    new MutationObserver(sync).observe(canvas, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['class']
    });
    window.addEventListener('resize', sync, { passive: true });
    sync();
  }
  window.FCResponsiveUI = { openAssets: openAssets, closeAssets: closeAssets };

  function mount() {
    if (mounted || !document.querySelector('.asset-panel')) return;
    mounted = true;
    var panel = document.querySelector('.asset-panel');
    var backdrop = document.createElement('div');
    backdrop.className = 'fc-mobile-assets-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    backdrop.addEventListener('click', closeAssets);
    document.body.appendChild(backdrop);

    var head = document.createElement('div');
    head.className = 'fc-mobile-sheet-head';
    head.innerHTML = '<button type="button" class="fc-mobile-sheet-grab" aria-label="Drag to resize the card library" data-i18n-aria-label="fc.mobile.resizeLibrary"></button><span class="fc-mobile-sheet-title" data-i18n="fc.mobile.addContent">Add content</span><button type="button" class="fc-mobile-sheet-close" aria-label="Close card library" data-i18n-aria-label="fc.mobile.closeLibrary"><span class="material-symbols-outlined" aria-hidden="true">close</span></button>';
    translateMounted(head);
    head.querySelector('.fc-mobile-sheet-close').addEventListener('click', closeAssets);
    panel.insertBefore(head, panel.firstChild);
    bindSheetResize(panel, head.querySelector('.fc-mobile-sheet-grab'));

    var fab = document.createElement('button');
    fab.type = 'button'; fab.className = 'fc-mobile-asset-fab';
    fab.setAttribute('aria-controls', 'fcMobileAssetSheet'); fab.setAttribute('aria-expanded', 'false');
    fab.innerHTML = '<span class="material-symbols-outlined" aria-hidden="true">add</span><span data-i18n="fc.mobile.add">Add</span>';
    translateMounted(fab);
    fab.addEventListener('click', openAssets);
    document.querySelector('.canvas-body').appendChild(fab);
    panel.id = panel.id || 'fcMobileAssetSheet';

    var dock = document.createElement('div');
    dock.className = 'fc-mobile-zoom-dock';
    dock.setAttribute('aria-label', 'Canvas zoom');
    dock.setAttribute('data-i18n-aria-label', 'fc.mobile.canvasZoom');
    dock.innerHTML = '<button type="button" data-z="out" aria-label="Zoom out" data-i18n-aria-label="fc.mobile.zoomOut">−</button><button type="button" class="fc-mobile-zoom-readout" aria-label="Reset zoom" data-i18n-aria-label="fc.mobile.resetZoom">100%</button><button type="button" data-z="in" aria-label="Zoom in" data-i18n-aria-label="fc.mobile.zoomIn">+</button>';
    translateMounted(dock);
    dock.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || !isMobile()) return;
      if (b.dataset.z && window.setViewZoom) window.setViewZoom(zoom() * (b.dataset.z === 'in' ? 1.15 : 1 / 1.15));
      else if (!b.dataset.z && window.resetViewZoom) window.resetViewZoom();
      updateZoom();
    });
    document.querySelector('.canvas-body').appendChild(dock);

    var legacyToggle = document.querySelector('.asset-panel-toggle');
    if (legacyToggle) legacyToggle.addEventListener('click', function (e) {
      if (!isMobile()) return;
      e.preventDefault(); e.stopImmediatePropagation(); openAssets();
    }, true);
    panel.addEventListener('click', function (e) {
      if (!isMobile()) return;
      if (e.target.closest('.asset-panel .card[draggable], #fcExtAssets .card, #fcExtTemplates .card')) setTimeout(closeAssets, 180);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeAssets(); });
    window.addEventListener('resize', updateZoom, { passive: true });
    updateZoom();
    mountCardActions();
    bindKeyboardLayout();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true }); else mount();
  mq.addEventListener ? mq.addEventListener('change', function () { if (!isMobile()) closeAssets(); updateZoom(); }) : mq.addListener(function () { if (!isMobile()) closeAssets(); updateZoom(); });
})();
