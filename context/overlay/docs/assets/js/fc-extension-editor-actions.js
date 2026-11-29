(function () {
  'use strict';

  function install(host) {
    if (!window.FCCommandRegistry || window.FCEditorCommands) return;
    const signature = (draft) => JSON.stringify([draft.cards, draft.activePreset, draft.settings, draft.groupStyles, draft.title, draft.tags]);
    function begin() {
      const before = host.read();
      const fingerprint = signature(before);
      const draft = structuredClone(before);
      return { draft, commit() {
        if (signature(host.read()) !== fingerprint) throw new Error('The document changed while the operation was running');
        try { host.replace(draft); }
        catch (error) { host.replace(before); throw error; }
      } };
    }

    const registry = window.FCCommandRegistry.create({ begin,
      canRun: () => !document.body.classList.contains('fc-viewmode') && !window.FCPluginRuntime?.safe });
    window.FCEditorCommands = registry;

    registry.register('fc.canvas.geometry', { label:'Read canvas geometry',
      run() {
        const draft = host.read();
        const fields = ['id','type','col','row','colSpan','rowSpan','rotate','z','groupId'];
        return { viewport: host.viewport(), cards: draft.cards.slice(0,250).map((card) =>
          Object.fromEntries(fields.filter((key) => card[key] !== undefined).map((key) => [key,card[key]]))) };
      } });

    registry.register('fc.document.insertText', { label:'Insert text blocks', transactional:true, run(args,draft) {
      if (!Array.isArray(args.blocks) || !args.blocks.length || args.blocks.length > 12 ||
          args.blocks.some((text) => typeof text !== 'string' || !text.trim() || text.length > 5000)) throw new Error('Invalid text blocks');
      const operation = draft ? null : begin();
      const document = draft || operation.draft;
      let start = Math.max(1,...document.cards.map((card) => Math.ceil(card.row + card.rowSpan)));
      for (const block of args.blocks) {
        const content = block.replace(/[&<>]/g,(char)=>({'&':'&amp;','<':'&lt;','>':'&gt;'})[char]).replaceAll('\n','<br>');
        document.cards.push({ id:'c-'+crypto.randomUUID(),type:'content',col:1,row:start,colSpan:8,rowSpan:4,content });
        start += 5;
      }
      operation?.commit();
      return { inserted:args.blocks.length };
    } });

    registry.register('fc.cards.layout', { label:'Apply card geometry', transactional:true, hooks:true, replaceable:true,
      run(args, draft, proposal) {
        const positions = proposal?.positions || args.positions;
        if (!Array.isArray(positions) || !positions.length || positions.length > 200) throw new Error('Choose up to 200 existing cards');
        const operation = draft ? null : begin();
        const document = draft || operation.draft;
        const cards = new Map(document.cards.map((card) => [card.id,card]));
        const numeric = { col:[1,128],row:[1,2500],colSpan:[1,128],rowSpan:[1,500],rotate:[-360,360],z:[0,1000] };
        for (const position of positions) {
          const card = cards.get(position?.id);
          if (!card) throw new Error('This card is unavailable');
          for (const [field,[min,max]] of Object.entries(numeric)) {
            if (position[field] === undefined) continue;
            if (!Number.isFinite(position[field]) || position[field] < min || position[field] > max) throw new Error('Invalid card geometry');
            card[field] = position[field];
          }
          if (position.col !== undefined) delete card.x;
          if (position.row !== undefined) delete card.y;
          if (position.colSpan !== undefined) delete card.w;
          if (position.rowSpan !== undefined) delete card.h;
          if (position.groupId === null) delete card.groupId;
          else if (typeof position.groupId === 'string' && /^g-[a-z0-9-]{1,48}$/.test(position.groupId)) card.groupId = position.groupId;
          const preset = document.presets?.[document.activePreset];
          if (preset?.cards) delete preset.cards[card.id];
        }
        operation?.commit();
        return { changed: positions.length };
      } });

    registry.register('fc.cards.select', { label:'Select an existing card', run: ({id}) => host.select(id) });
    registry.register('fc.tables.setAppearance', {
      label: 'Style a table card', transactional: true,
      run({ id, appearance }, draft) {
        if (!window.FCTableCard || !appearance || typeof appearance !== 'object' || Array.isArray(appearance)) {
          throw new Error('Provide a valid table appearance');
        }
        const operation = draft ? null : begin();
        const card = (draft || operation.draft).cards.find((entry) => entry.id === id && entry.type === 'sheet');
        if (!card) throw new Error('This table card is unavailable');
        const table = window.FCTableCard;
        const selection = typeof appearance.preset === 'string' ? appearance.preset : null;
        const base = selection ? table.withPreset(card, selection) : table.fromCard(card);
        card.sheetAppearance = table.normalize({ ...base, ...appearance, preset: base.preset });
        if (selection && /^classic:(?:default|minimal|horizontal|vertical|borderless|zebra)$/.test(selection)) {
          card.sheetStyle = selection.slice(8);
        } else if (card.sheetAppearance.presentation !== 'classic') delete card.sheetStyle;
        operation?.commit();
        return { changed: true };
      }
    });
    registry.register('fc.document.save', { label:'Save current draft', run: () => host.save() });
    registry.register('fc.history.undo', { label:'Undo', run: () => host.undo() });
    registry.register('fc.history.redo', { label:'Redo', run: () => host.redo() });
    registry.register('fc.article.publishDialog', { label:'Open the official publication dialog', run: () => host.publish() });
    registry.register('fc.canvas.fit', { label:'Fit the canvas to the viewport', run: () => host.fit() });
    return registry;
  }

  window.FCEditorActions = { install };
})();
