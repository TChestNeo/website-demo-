(function (root) {
  'use strict';

  const strings = {
    zh: { saving: '正在保存…', uploading: '正在上传保存内容', committing: '正在确认保存…', queued: '服务暂时不可用 · 更改待同步',
      saved: '所有更改已保存', pending: '有更改待同步', offline: '离线', offlinePending: '离线 · 有更改待同步',
      reconnecting: '正在重新连接…', retrying: '保存失败，正在重试', risk: '本地缓存失败，请先保留副本', blocked: '更改未同步',
      local: '已保存在此设备', recovery: '恢复副本', heading: '草稿恢复', explanation: '可以下载草稿副本，或将恢复文件作为新草稿打开。',
      close: '关闭', download: '下载草稿', copy: '打开为新草稿', current: '当前未同步草稿', import: '导入恢复文件',
      invalid: '无法读取此 FluidCanvas 草稿文件', denied: '当前无法验证此草稿的编辑权限', storage: '本地存储空间不足' },
    'zh-Hant': { saving: '正在儲存…', uploading: '正在上傳儲存內容', committing: '正在確認儲存…', queued: '服務暫時無法使用 · 變更待同步',
      saved: '所有變更已儲存', pending: '有變更待同步', offline: '離線', offlinePending: '離線 · 有變更待同步',
      reconnecting: '正在重新連線…', retrying: '儲存失敗，正在重試', risk: '本機快取失敗，請先保留副本', blocked: '變更未同步',
      local: '已儲存在此裝置', recovery: '復原副本', heading: '草稿復原', explanation: '你可以下載草稿副本，或將復原檔案以新草稿開啟。',
      close: '關閉', download: '下載草稿', copy: '以新草稿開啟', current: '目前尚未同步的草稿', import: '匯入復原檔案',
      invalid: '無法讀取此 FluidCanvas 草稿檔案', denied: '目前無法驗證草稿編輯權限', storage: '本機儲存空間不足' },
    en: { saving: 'Saving…', uploading: 'Uploading changes', committing: 'Confirming save…', queued: 'Service unavailable · Changes queued',
      saved: 'All changes saved', pending: 'Changes pending sync', offline: 'Offline', offlinePending: 'Offline · Changes pending',
      reconnecting: 'Reconnecting…', retrying: 'Save failed · Retrying', risk: 'Local cache failed · Keep a copy', blocked: 'Changes could not sync',
      local: 'Saved on this device', recovery: 'Recovery copies', heading: 'Draft recovery', explanation: 'Download a copy or open a recovery file as a new draft.',
      close: 'Close', download: 'Download draft', copy: 'Open as new draft', current: 'Current unsynced draft', import: 'Import recovery file',
      invalid: 'This FluidCanvas draft file could not be read', denied: 'Editing access could not be verified', storage: 'Local storage is full' }
  };

  function t(key) {
    let lang = root.MN_I18N?.getLang?.() || document.documentElement.lang;
    try { lang = root.localStorage.getItem('slati_lang') || lang; } catch {}
    if (/^zh-(?:TW|HK|MO|Hant)/i.test(lang)) lang = 'zh-Hant';
    else if (/^zh/i.test(lang)) lang = 'zh';
    const name = 'fc.sync.' + key;
    const translated = root.MN_I18N?.t?.(name);
    return translated && translated !== name ? translated : strings[lang]?.[key] || strings.en[key];
  }

  function add(tag, value, css) {
    const element = document.createElement(tag);
    if (css) element.className = css;
    if (value) element.textContent = value;
    return element;
  }

  function button(title, callback) {
    const control = add('button', title, 'btn btn-outline btn-sm');
    control.type = 'button';
    control.addEventListener('click', callback);
    return control;
  }

  function saveFile(draft) {
    const blob = new Blob([JSON.stringify(draft)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = add('a');
    link.href = url;
    link.download = 'fluidcanvas-recovery.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function openCopy(draft) {
    const token = root.FCPluginDocument.newDraftToken();
    const scope = root.FCPluginDocument.account + ':draft:' + token;
    const saved = await root.FCDraftCache.put({ id: scope + '|pending:recovery', scope, kind: 'pending', sequence: 1,
      draft, base: { revision: 0, hash: null, data: null }, savedAt: Date.now() });
    if (!saved) return false;
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('draft', token);
    location.assign(url);
    return true;
  }

  function attach(readDraft) {
    const indicator = document.getElementById('lastSavedLabel');
    const recoveryButton = document.getElementById('fcDraftRecovery');
    let copies = [];
    let lastStatus;
    let activeDialog;
    let fillCopies;

    function refresh() {
      if (!lastStatus) return;
      const { state, details } = lastStatus;
      const key = details.localRisk ? 'risk' : state === 'offline' && details.dirty ? 'offlinePending' : state;
      const percent = details.progress?.total ? Math.floor(details.progress.sent / details.progress.total * 100) : 0;
      const text = t(key) + (key === 'uploading' ? ' ' + percent + '%' : '');
      indicator.textContent = text;
      indicator.dataset.state = state;
      indicator.title = text;
      document.getElementById('saveStatus').textContent = text;
      recoveryButton.textContent = t('recovery');
      recoveryButton.hidden = state === 'reconnecting' && !details.dirty && !copies.length;
    }

    recoveryButton.addEventListener('click', () => {
      if (activeDialog?.open) return;
      const dialog = add('dialog', '', 'fc-recovery-dialog');
      activeDialog = dialog;
      const heading = add('h2', t('heading'));
      heading.id = 'fcDraftRecoveryHeading';
      dialog.setAttribute('aria-labelledby', heading.id);
      dialog.append(heading, add('p', t('explanation')));
      const failures = add('p');
      failures.setAttribute('role', 'alert');
      const rows = add('div');
      dialog.append(failures, rows);
      fillCopies = () => {
        const current = readDraft();
        const unsynced = Boolean(lastStatus?.details.dirty);
        const showCurrent = !copies.length || (unsynced && !copies.some((entry) => root.FCDraftModel.same(current, entry.draft)));
        const data = showCurrent ? [{ draft: current, savedAt: Date.now(), current: unsynced }, ...copies] : copies;
        rows.replaceChildren();
        for (const entry of data) {
          if (!entry.draft) continue;
          const row = add('section', '', 'fc-recovery-row');
          const timestamp = new Date(entry.savedAt).toLocaleString();
          row.append(add('strong', entry.draft.title || (entry.current ? t('current') : timestamp)),
            add('small', entry.current ? t('current') : entry.draft.title ? timestamp : ''));
          if (entry.conflicts?.length) row.append(add('small', entry.conflicts.slice(0, 8).join(' · ')));
          const controls = add('div', '', 'fc-recovery-actions');
          controls.append(button(t('download'), () => saveFile(entry.draft)), button(t('copy'), async (event) => {
            const control = event.currentTarget;
            control.disabled = true;
            if (!await openCopy(entry.draft)) {
              failures.textContent = t('storage');
              control.disabled = false;
            }
          }));
          row.append(controls);
          rows.append(row);
        }
      };
      fillCopies();
      const file = add('input');
      file.type = 'file';
      file.accept = '.json,application/json';
      file.hidden = true;
      const importButton = button(t('import'), () => file.click());
      file.addEventListener('change', async () => {
        const selected = file.files?.[0];
        if (!selected) return;
        importButton.disabled = true;
        failures.textContent = '';
        try {
          const draft = root.FCDraftModel.clean(JSON.parse(await selected.text()));
          if (!Array.isArray(draft?.cards)) failures.textContent = t('invalid');
          else if (!await openCopy(draft)) failures.textContent = t('storage');
        } catch {
          failures.textContent = t('invalid');
        } finally {
          file.value = '';
          importButton.disabled = false;
        }
      });
      const actions = add('div', '', 'fc-recovery-actions');
      actions.append(file, importButton, button(t('close'), () => dialog.close()));
      dialog.append(actions);
      dialog.addEventListener('close', () => {
        dialog.remove();
        activeDialog = null;
        fillCopies = null;
        recoveryButton.focus();
      }, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    });

    if (root.MN_I18N) root.MN_I18N.onChange(refresh);
    else document.addEventListener('DOMContentLoaded', () => root.MN_I18N?.onChange(refresh), { once: true });
    root.addEventListener('slati-settings-changed', refresh);
    return {
      status(state, details) { lastStatus = { state, details }; refresh(); },
      recoveries(records) { copies = records; refresh(); fillCopies?.(); },
      permissionLost() { indicator.title = t('denied'); }
    };
  }

  root.FCDraftUI = { attach, t };
})(window);
