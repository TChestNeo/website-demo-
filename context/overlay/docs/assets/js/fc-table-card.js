(function (root) {
  'use strict';

  const presets = [
    ['information', '默认信息表', 'Information table', 'paper', 'top', 'rule', 'soft', 12],
    ['minimal', '极简清单', 'Minimal checklist', 'clear', 'top', 'none', 'quiet', 9],
    ['reference', '柔和资料卡', 'Soft reference', 'soft', 'top', 'none', 'pill', 14],
    ['magazine', '现代杂志风', 'Modern magazine', 'paper', 'side', 'rule', 'quiet', 17],
    ['archive', '国家档案卡', 'National archive', 'archive', 'side', 'stripe', 'soft', 15],
    ['technology', '科技面板', 'Technology panel', 'technology', 'top', 'stripe', 'outline', 12],
    ['glass', '玻璃信息卡', 'Glass information', 'glass', 'top', 'none', 'pill', 17],
    ['antique', '复古文献卡', 'Vintage document', 'antique', 'top', 'rule', 'quiet', 16],
    ['metal', '金属信息板', 'Metal information plate', 'metal', 'top', 'stripe', 'outline', 11],
    ['transparent', '网格透明卡', 'Transparent grid', 'clear', 'top', 'rule', 'outline', 9],
    ['editorial', '编辑部风格', 'Editorial', 'editorial', 'side', 'stripe', 'quiet', 16],
    ['report', '数据报告卡', 'Data report', 'report', 'top', 'rule', 'soft', 9],
    ['illustrated', '二次元资料卡', 'Illustrated reference', 'illustrated', 'top', 'none', 'pill', 14],
    ['lore', '世界观设定卡', 'Worldbuilding dossier', 'lore', 'side', 'stripe', 'pill', 16],
    ['embossed', '浮雕信息板', 'Embossed panel', 'embossed', 'top', 'none', 'raised', 15],
    ['blank', '空白自定义', 'Start from scratch', 'clear', 'compact', 'none', 'quiet', 6]
  ];
  const classicStyles = [
    ['default', 'Office 风格 · 全边框', 'Office style · Full grid'],
    ['minimal', '无外框', 'No outer border'],
    ['horizontal', '横向线', 'Horizontal lines'],
    ['vertical', '纵向线', 'Vertical lines'],
    ['borderless', '无边框', 'Borderless'],
    ['zebra', '斑马纹', 'Zebra stripes']
  ];
  const custom = new Map();
  const customDefaults = new Map();
  const mountStates = new WeakMap();
  const savedKey = 'mn-fc-table-style-presets-v1';
  const glyphs = { star:'★', flag:'⚑', circle:'●', shield:'⬟', verified:'✓', pending:'◷', diamond:'◆', plus:'+' };
  const types = ['text', 'label', 'badge', 'status', 'icon', 'image', 'flag', 'emblem', 'dot', 'bar', 'rating'];
  const materials = ['paper', 'clear', 'soft', 'archive', 'technology', 'glass', 'antique', 'metal',
    'editorial', 'report', 'illustrated', 'lore', 'embossed'];
  const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
  const local = (zh,en) => /^zh/i.test(root.MN_I18N?.getLang?.() || root.document?.documentElement.lang || '') ? zh : en;
  const selectable = (value, options, fallback) => options.includes(value) ? value : fallback;
  const str = (value, max = 140) => typeof value === 'string' ? value.slice(0,max) : '';
  const color = (value) => /^#[0-9a-f]{6}$/i.test(value || '') ? value : '';
  const bool = (value, fallback) => typeof value === 'boolean' ? value : fallback;
  const number = (value, min, max, fallback) => typeof value !== 'number' || !Number.isFinite(value)
    ? fallback : Math.max(min, Math.min(max, value));

  function parse(value) {
    if (isObject(value)) return value;
    try { return JSON.parse(value) || {}; } catch { return {}; }
  }

  function media(value) {
    const source = str(value, 4096);
    if (/^\/(?:api\/media\/images\/IMG-[a-f0-9]{32}\/(?:thumbnail|optimized|high)|uploads\/UPL-[a-z0-9]+\.(?:webp|png|gif|avif|jpe?g))$/i.test(source)) return source;
    try {
      const url = new URL(source);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch { return ''; }
  }

  function normalize(raw) {
    const source = parse(raw);
    const preset = presets.find((item) => item[0] === source.preset) ||
      (custom.has(source.preset) ? custom.get(source.preset) : presets[0]);
    const [, , , material, layout, emphasis, cellShape, spacing] = preset;
    const cells = {};
    if (isObject(source.cells)) for (const [key, entry] of Object.entries(source.cells)) {
      if (!/^\d{1,7}:\d{1,7}$/.test(key) || !isObject(entry)) continue;
      cells[key] = {
        kind: selectable(entry.kind, types, 'text'), align: selectable(entry.align, ['start','center','end'], 'start'),
        alignY: selectable(entry.alignY, ['top','middle','bottom'], 'middle'),
        color: color(entry.color), icon: selectable(entry.icon, Object.keys(glyphs), ''), media: media(entry.media),
        value: number(entry.value, 0, 100, 60), detail: str(entry.detail, 240)
      };
    }
    const rowHighlights = Array.isArray(source.rowHighlights) ? source.rowHighlights.filter(Number.isSafeInteger).slice(0,256) : [];
    const colHighlights = Array.isArray(source.colHighlights) ? source.colHighlights.filter(Number.isSafeInteger).slice(0,256) : [];
    return {
      version: 1, preset: preset[0], material: selectable(source.material, materials, material),
      presentation: source.presentation === 'classic' ? 'classic' : 'modern',
      materialEnabled: bool(source.materialEnabled, preset[0] !== 'blank'),
      ornamentsEnabled: bool(source.ornamentsEnabled, preset[0] !== 'blank'),
      layout: selectable(source.layout, ['top','side','compact'], layout),
      emphasis: selectable(source.emphasis, ['rule','stripe','none'], emphasis),
      shape: selectable(source.shape, ['quiet','soft','pill','outline','raised'], cellShape),
      padding: number(source.padding, 0, 32, spacing), gap: number(source.gap, 0, 16, cellShape === 'pill' ? 4 : 2),
      radius: number(source.radius, 0, 32, cellShape === 'pill' ? 12 : 7),
      fontSize: number(source.fontSize, 10, 24, 13), lineHeight: number(source.lineHeight, 1, 2.4, 1.45),
      titleSize: number(source.titleSize, 12, 36, layout === 'side' ? 21 : 18),
      cellPadding: number(source.cellPadding, 0, 16, 6),
      rowGap: number(source.rowGap, -1, 16, -1), colGap: number(source.colGap, -1, 16, -1),
      horizontal: bool(source.horizontal, emphasis !== 'none'), vertical: bool(source.vertical, preset[0] === 'transparent'),
      outer: bool(source.outer, cellShape === 'outline'), zebra: bool(source.zebra, ['report','archive'].includes(preset[0])),
      header: bool(source.header, preset[0] !== 'blank'), first: bool(source.first, layout === 'side'),
      wrap: bool(source.wrap, true), controls: selectable(source.controls, ['simple','full'], 'simple'),
      borderStyle: selectable(source.borderStyle, ['solid','dashed','dotted'], 'solid'),
      borderWidth: number(source.borderWidth, 0, 4, 1), borderOpacity: number(source.borderOpacity, 0, 100, 24),
      opacity: number(source.opacity, 0, 100, 100), cellOpacity: number(source.cellOpacity, 0, 100, 80),
      tone: color(source.tone), tint: color(source.tint), borderColor: color(source.borderColor), cellColor: color(source.cellColor),
      headerTone: color(source.headerTone), headerTint: color(source.headerTint),
      headerSize: number(source.headerSize, 10, 26, 13),
      headerMark: selectable(source.headerMark, ['none','rule','stripe'], 'none'),
      title: str(source.title), subtitle: str(source.subtitle), note: str(source.note,600), footer: str(source.footer,350),
      badge: str(source.badge,30), section: str(source.section), summary: str(source.summary,80), summaryLabel: str(source.summaryLabel,100),
      corner: selectable(source.corner,Object.keys(glyphs),''),
      rowHighlights, colHighlights, cells
    };
  }

  function fromCard(card) {
    const raw = card.dataset || card;
    if (raw.sheetAppearance) return normalize(raw.sheetAppearance);
    const old = raw.sheetStyle;
    if (!old) return normalize({ presentation:'classic' });
    const rules = {
      default: { outer:true, vertical:true }, minimal: { outer:false, vertical:true }, horizontal: { outer:false, vertical:false },
      vertical: { outer:false, horizontal:false, vertical:true }, borderless: { outer:false, horizontal:false, vertical:false },
      zebra: { zebra:true, outer:false }
    };
    return normalize({ preset:'information', presentation:'classic', ...rules[old] });
  }

  function withPreset(card, id) {
    const style = fromCard(card);
    if (classicStyles.some((item) => 'classic:' + item[0] === id)) {
      return normalize({ ...style, presentation:'classic' });
    }
    const content = Object.fromEntries(['title','subtitle','note','footer','badge','section','summary','summaryLabel','corner',
      'cells','rowHighlights','colHighlights','opacity'].map((key) => [key,style[key]]));
    return normalize({ ...customDefaults.get(id), ...content, preset:id });
  }

  function isModern(card) {
    const appearance = (card.dataset || card).sheetAppearance;
    return Boolean(appearance) && parse(appearance).presentation !== 'classic';
  }

  function styleOnly(card) {
    const { title, subtitle, note, footer, badge, section, summary, summaryLabel, cells, rowHighlights, colHighlights, ...style } = fromCard(card);
    return style;
  }

  function element(tag, css, value) {
    const result = document.createElement(tag);
    if (css) result.className = css;
    if (value) result.textContent = value;
    return result;
  }

  function setup(rootNode, settings) {
    rootNode.classList.add('fc-info-grid');
    for (const key of ['material','layout','shape','emphasis','controls','headerMark'])
      rootNode.dataset['info' + key[0].toUpperCase()+key.slice(1)] = settings[key];
    for (const key of ['horizontal','vertical','outer','zebra','header','first','wrap'])
      rootNode.toggleAttribute('data-info-' + key, settings[key]);
    rootNode.toggleAttribute('data-info-material-enabled',settings.materialEnabled);
    rootNode.toggleAttribute('data-info-ornaments-enabled',settings.ornamentsEnabled);
    const values = {
      padding: settings.padding+'px', gap: settings.gap+'px', radius: settings.radius+'px', font: settings.fontSize+'px',
      leading: settings.lineHeight, heading: settings.titleSize+'px', lineWidth: settings.borderWidth+'px',
      rowGap: (settings.rowGap === -1 ? settings.gap : settings.rowGap)+'px',
      colGap: (settings.colGap === -1 ? settings.gap : settings.colGap)+'px',
      cellPad: settings.cellPadding+'px', headerSize: settings.headerSize+'px',
      headerTone: settings.headerTone, headerTint: settings.headerTint,
      lineOpacity: settings.borderOpacity+'%', opacity: settings.opacity/100, cellOpacity: settings.cellOpacity+'%',
      lineStyle: settings.borderStyle, tone: settings.tone, tint: settings.tint, customLine: settings.borderColor,
      customCell: settings.cellColor
    };
    for (const [name,value] of Object.entries(values)) {
      if (value === '') rootNode.style.removeProperty('--info-'+name);
      else rootNode.style.setProperty('--info-'+name,value);
    }
  }

  function titleRegion(settings) {
    if (!(settings.title || settings.subtitle || settings.note || settings.badge || settings.corner || settings.section || settings.summary)) return null;
    const header = element('header','fc-info-heading');
    if (settings.ornamentsEnabled && (settings.badge || settings.corner)) {
      const embellishment = element('span','fc-info-emblem',glyphs[settings.corner] || settings.badge);
      if (settings.badge && settings.corner) embellishment.title = settings.badge;
      header.append(embellishment);
    }
    if (settings.section) header.append(element('span','fc-info-section',settings.section));
    if (settings.title) header.append(element('strong','fc-info-title',settings.title));
    if (settings.subtitle) header.append(element('span','fc-info-subtitle',settings.subtitle));
    if (settings.note) header.append(element('span','fc-info-note',settings.note));
    if (settings.summary) {
      const summary = element('div','fc-info-summary');
      summary.append(element('strong','',settings.summary));
      if (settings.summaryLabel) summary.append(element('span','',settings.summaryLabel));
      header.append(summary);
    }
    return header;
  }

  function decorateCell(td, settings, row, col) {
    const entry = settings.cells[row+':'+col];
    td.classList.add('fc-info-cell');
    td.dataset.infoCell = entry?.kind || 'text';
    td.dataset.infoAlign = entry?.align || 'start';
    td.dataset.infoAlignY = entry?.alignY || 'middle';
    td.toggleAttribute('data-info-highlight', settings.rowHighlights.includes(row) || settings.colHighlights.includes(col));
    td.style.setProperty('--info-cell-tint',entry?.color || 'var(--info-accent)');
    td.querySelector('.fc-info-cell-marker')?.remove();
    if (!entry) return;
    const marker = element('span','fc-info-cell-marker');
    if (['image','emblem','flag'].includes(entry.kind) && entry.media) {
      const asset = element('img');
      asset.src = entry.media;
      asset.loading = 'lazy';
      asset.alt = entry.detail || '';
      marker.append(asset);
    } else if (entry.kind === 'icon' && glyphs[entry.icon]) {
      marker.textContent = glyphs[entry.icon];
    } else if (entry.kind === 'rating') {
      const rank = Math.min(5,Math.round(entry.value/20));
      marker.textContent = '★'.repeat(rank)+'☆'.repeat(5-rank);
      marker.setAttribute('aria-label',rank+' / 5');
    } else if (entry.kind === 'bar') {
      const bar = element('progress');
      bar.max = 100;
      bar.value = entry.value;
      bar.setAttribute('aria-label',entry.detail || local('进度','Progress'));
      marker.append(bar);
    } else if (['dot','status'].includes(entry.kind)) {
      marker.append(element('i','fc-info-dot'));
      marker.setAttribute('aria-hidden','true');
    }
    if (marker.childNodes.length) td.prepend(marker);
  }

  function appendCellContent(node, raw, plainText) {
    const text = plainText(raw);
    if (typeof raw === 'string' && /<img\b/i.test(raw)) {
      const template = document.createElement('template');
      template.innerHTML = raw;
      for (const source of template.content.querySelectorAll('img[src]')) {
        const uri = media(source.getAttribute('src'));
        if (!uri) continue;
        const image = element('img','fc-info-inline-image');
        image.src = uri;
        image.alt = source.getAttribute('alt') || '';
        image.loading = 'lazy';
        node.append(image);
      }
    }
    node.append(document.createTextNode(text));
  }

  function paintStructure(rootNode, settings) {
    for (const child of rootNode.querySelectorAll(':scope > .fc-info-material, :scope > .fc-info-heading, :scope > .fc-info-footer')) child.remove();
    rootNode.prepend(element('div','fc-info-material'));
    const head = titleRegion(settings);
    if (head) rootNode.querySelector('.fc-info-material').after(head);
    if (settings.footer) rootNode.append(element('footer','fc-info-footer',settings.footer));
  }

  function apply(card) {
    const settings = fromCard(card);
    if (!isModern(card)) {
      card.classList.remove('fc-info-grid');
      for (const child of card.querySelectorAll(':scope > .fc-info-material, :scope > .fc-info-heading, :scope > .fc-info-footer')) child.remove();
      card.querySelectorAll('.fc-info-cell-marker').forEach((marker) => marker.remove());
      return settings;
    }
    setup(card, settings);
    card.toggleAttribute('data-info-custom-background', Boolean(card.dataset.cardBgColor || card.dataset.cardBgImg));
    paintStructure(card, settings);
    card.querySelectorAll('.sheet-head-row,.sheet-body-row').forEach((tr,row) =>
      tr.querySelectorAll('.sheet-cell-td').forEach((td,col) => decorateCell(td,settings,row,col)));
    return settings;
  }

  function renderReader(card, plainText) {
    const settings = fromCard(card);
    const data = parse(card.sheetData);
    const modern = isModern(card);
    const wrapper = element('div',modern ? 'fc-info-grid--reader' : 'art-sheet-body');
    if (modern) {
      setup(wrapper,settings);
      wrapper.toggleAttribute('data-info-custom-background', Boolean(card.cardBgColor || card.cardBgImg));
      if (card.cardBgOpacity != null && !card.x && !card.y) wrapper.style.setProperty('--fc-depth-alpha', card.cardBgOpacity / 100);
      paintStructure(wrapper,settings);
    } else if (card.sheetAppearance && classicStyles.some((item) => item[0] === card.sheetStyle)) {
      wrapper.dataset.infoClassic = card.sheetStyle;
    }
    const scroller = modern ? element('div','fc-info-reader-scroll') : wrapper;
    if (modern) wrapper.append(scroller);
    if (!Array.isArray(data.cells) || !data.cells.length) {
      scroller.append(element('p','art-sheet-empty',local('暂无表格数据','No table data')));
      return wrapper.outerHTML;
    }
    const table = element('table',modern ? 'fc-info-table' : 'art-sheet-table');
    const head = table.createTHead();
    const body = table.createTBody();
    const maxCols = Number.isSafeInteger(data.cols) && data.cols > 0 ? data.cols : data.cells[0]?.length || 0;
    if (modern && maxCols > 1) {
      table.style.minWidth = Math.min(maxCols, data.cells[0]?.length || maxCols) * 60 + 'px';
      scroller.tabIndex = 0;
      scroller.setAttribute('role','region');
      scroller.setAttribute('aria-label',settings.title || local('表格','Table'));
    }
    for (const [row, values] of data.cells.entries()) {
      if (!Array.isArray(values)) continue;
      const tr = (row === 0 ? head : body).insertRow();
      values.slice(0,maxCols).forEach((value,col) => {
        const td = element(row === 0 ? 'th' : 'td');
        if (!row) td.scope = 'col';
        const plain = plainText(value);
        if (!modern) td.textContent = plain;
        else {
          const content = element('span','fc-info-value');
          appendCellContent(content,value,plainText);
          if (!settings.wrap && plain) {
            const disclosure = element('details','fc-info-expanded-value');
            disclosure.append(element('summary','',plain),content);
            td.append(disclosure);
          } else td.append(content);
          decorateCell(td,settings,row,col);
        }
        tr.append(td);
      });
    }
    scroller.append(table);
    return wrapper.outerHTML;
  }

  function createStatusControls(panel, card, ops) {
    const settings = fromCard(card);
    if (card.dataset.cardBgOpacity != null) settings.opacity = Number(card.dataset.cardBgOpacity);
    function change(changes, keepMode = false) {
      const { opacity, ...inside } = changes;
      const prior = fromCard(card);
      const next = normalize({ ...prior, presentation: keepMode ? prior.presentation : 'modern', ...inside, opacity: 100 });
      card.dataset.sheetAppearance = JSON.stringify(next);
      apply(card);
      if (opacity != null) ops.backgroundOpacity?.(card,opacity);
      ops.changed();
      return next;
    }
    function label(name, control) {
      const row = element('label','fc-info-setting');
      row.append(element('span','',name),control);
      return row;
    }
    function select(items,value,callback) {
      const list = element('select');
      for (const item of items) {
        const [id,name] = Array.isArray(item) ? item : [item,item];
        const option = element('option','',name);
        option.value = id;
        list.append(option);
      }
      list.value = value;
      list.addEventListener('change', () => callback(list.value));
      return list;
    }
    function field(name,key,type='text',min,max,step) {
      const input = element('input');
      input.type = type;
      if (type === 'checkbox') input.checked = settings[key];
      else input.value = settings[key] === '' && type === 'color' ? '#55738c' : settings[key];
      if (min != null) input.min = min;
      if (max != null) input.max = max;
      if (step != null) input.step = step;
      input.addEventListener('change', () => {
        const value = type === 'checkbox' ? input.checked : ['number','range'].includes(type) ? Number(input.value) : input.value;
        change({ [key]:value }, ['materialEnabled','ornamentsEnabled','opacity'].includes(key));
      });
      if (key === 'opacity') input.addEventListener('input', () => ops.backgroundOpacity?.(card,Number(input.value)));
      return label(name,input);
    }
    function group(title) {
      const section=element('details','fc-info-settings');
      section.append(element('summary','',title));
      panel.append(section);
      return section;
    }
    function button(title, task) {
      const control = element('button','btn btn-outline btn-sm',title);
      control.type='button';
      control.addEventListener('click',task);
      return control;
    }
    function rerender() { panel.replaceChildren(); createStatusControls(panel,card,ops); }
    const choices = [...presets,...custom.values()].map((entry)=>[entry[0],local(entry[1],entry[2])]);
    choices.push(...classicStyles.map(([id,zh,en]) => ['classic:' + id,local(zh,en)]));
    const active = isModern(card) ? settings.preset : 'classic:' + (card.dataset.sheetStyle || 'default');
    panel.append(label(local('风格预设','Style preset'),select(choices,active,(value)=>{
      card.dataset.sheetAppearance=JSON.stringify(withPreset(card,value));
      if (value.startsWith('classic:')) card.dataset.sheetStyle = value.slice(8);
      else delete card.dataset.sheetStyle;
      if (value === 'blank') ops.setShadow?.(card,false);
      apply(card); ops.changed(); rerender();
    })));
    const effects = group(local('视觉效果','Visual effects'));
    effects.append(field(local('背景材质','Show material'),'materialEnabled','checkbox'),
      field(local('艺术装饰','Show decorative details'),'ornamentsEnabled','checkbox'));
    if (ops.setShadow) {
      const shadow = element('input');
      shadow.type = 'checkbox';
      shadow.checked = ops.shadowEnabled(card);
      shadow.addEventListener('change', () => { ops.setShadow(card,shadow.checked); ops.changed(); });
      effects.append(label(local('阴影与深度','Shadow and depth'),shadow));
    }
    const surface=group(local('材质与排版','Material and layout'));
    surface.open=true;
    surface.append(label(local('背景材质','Material'),select(materials,settings.material,(value)=>change({material:value}))),
      label(local('版式','Layout'),select([['top',local('上方标题','Heading above')],['side',local('左侧标题','Heading alongside')],['compact',local('紧凑','Compact')]],settings.layout,(value)=>change({layout:value}))),
      field(local('背景颜色','Background color'),'tone','color'),field(local('渐变颜色','Gradient color'),'tint','color'),
      field(local('背景不透明度','Background opacity'),'opacity','range',0,100,1),
      field(local('留白','Padding'),'padding','number',0,32,1), field(local('圆角','Radius'),'radius','number',0,32,1),
      field(local('正文字号','Cell font size'),'fontSize','number',10,24,1),field(local('行高','Line height'),'lineHeight','number',1,2.4,.05),
      field(local('自动换行','Wrap text'),'wrap','checkbox'));
    const lines=group(local('线条与单元格','Lines and cells'));
    for (const [key,cn,en] of [['outer','外边框','Outer border'],['horizontal','横线','Horizontal lines'],
      ['vertical','竖线','Vertical lines'],['zebra','斑马纹','Striped rows'],['header','强调表头','Emphasize header'],
      ['first','强调首列','Emphasize first column']]) lines.append(field(local(cn,en),key,'checkbox'));
    lines.append(label(local('线型','Line style'),select(['solid','dashed','dotted'],settings.borderStyle,(value)=>change({borderStyle:value}))),
      field(local('线条粗细','Line width'),'borderWidth','number',0,4,.25),field(local('线条颜色','Line color'),'borderColor','color'),
      field(local('线条强度','Line strength'),'borderOpacity','range',0,100,1),
      label(local('单元格风格','Cell style'),select(['quiet','soft','pill','outline','raised'],settings.shape,(value)=>change({shape:value}))),
      field(local('单元格留白','Cell spacing'),'gap','number',0,16,1),
      field(local('单元格内边距','Cell padding'),'cellPadding','number',0,16,1),
      field(local('行间距（-1 自动）','Row gap (-1 auto)'),'rowGap','number',-1,16,1),
      field(local('列间距（-1 自动）','Column gap (-1 auto)'),'colGap','number',-1,16,1),
      field(local('单元格底色','Cell color'),'cellColor','color'),
      field(local('单元格底色不透明度','Cell opacity'),'cellOpacity','range',0,100,1));
    const head=group(local('标题、徽章与装饰','Heading, badge and decoration'));
    for (const [key,cn,en] of [['title','标题','Title'],['subtitle','副标题','Subtitle'],['section','章节标签','Section'],
      ['note','说明','Description'],['footer','页脚','Footer'],['badge','徽章','Badge'],
      ['summary','摘要数值','Summary value'],['summaryLabel','摘要标签','Summary label']]) head.append(field(local(cn,en),key));
    head.append(label(local('装饰角标','Corner mark'),select([['','—'],...Object.entries(glyphs)],settings.corner,(value)=>change({corner:value}))),
      label(local('表头强调','Heading emphasis'),select(['rule','stripe','none'],settings.emphasis,(value)=>change({emphasis:value}))),
      field(local('标题字号','Heading size'),'titleSize','number',12,36,1),
      field(local('表头颜色','Column header color'),'headerTone','color'),
      field(local('表头渐变','Column header gradient'),'headerTint','color'),
      field(local('表头字号','Column header size'),'headerSize','number',10,26,1),
      label(local('表头装饰线','Column header rule'),select(['none','rule','stripe'],settings.headerMark,(headerMark)=>change({headerMark}))));
    const cell=group(local('选定单元格','Individual cell'));
    const row = element('input');
    const col = element('input');
    row.type=col.type='number'; row.min='0'; col.min='1'; row.value='0'; col.value='1';
    cell.append(label(local('行（0 为表头）','Row (0 is header)'),row),label(local('列','Column'),col));
    const controls=element('div','fc-info-editor-cell');
    cell.append(controls);
    function cellControls() {
      const rowIndex=Math.max(0,Math.trunc(Number(row.value)||0));
      const colIndex=Math.max(0,Math.trunc(Number(col.value)||1)-1);
      const key=rowIndex+':'+colIndex;
      const current=fromCard(card);
      const entry=current.cells[key] || { kind:'text', align:'start' };
      function update(changes) {
        change({cells:{...fromCard(card).cells,[key]:{...fromCard(card).cells[key],...changes}}});
      }
      const url=element('input'); url.type='url'; url.value=entry.media || '';
      url.addEventListener('change',()=>update({media:url.value}));
      const value=element('input'); value.type='range'; value.value=entry.value??60; value.max='100';
      value.addEventListener('change',()=>update({value:Number(value.value)}));
      const tint=element('input'); tint.type='color'; tint.value=entry.color||'#55738c';
      tint.addEventListener('change',()=>update({color:tint.value}));
      controls.replaceChildren(label(local('类型','Type'),select(types,entry.kind,(kind)=>update({kind}))),
        label(local('对齐','Alignment'),select(['start','center','end'],entry.align,(align)=>update({align}))),
        label(local('垂直对齐','Vertical alignment'),select(['top','middle','bottom'],entry.alignY||'middle',(alignY)=>update({alignY}))),
        label(local('图标','Icon'),select([['','—'],...Object.entries(glyphs)],entry.icon||'',(icon)=>update({icon}))),
        label(local('图片地址','Image URL'),url),label(local('颜色','Color'),tint),
        label(local('进度或评级','Value or rating'),value),
        button(local('切换整行高亮','Toggle row highlight'),()=>{
          const list=fromCard(card).rowHighlights; change({rowHighlights:list.includes(rowIndex)?list.filter((n)=>n!==rowIndex):[...list,rowIndex]});
        }),
        button(local('切换整列高亮','Toggle column highlight'),()=>{
          const list=fromCard(card).colHighlights; change({colHighlights:list.includes(colIndex)?list.filter((n)=>n!==colIndex):[...list,colIndex]});
        }),
        button(local('删除此列','Delete this column'),()=>ops.deleteColumn?.(card,colIndex)));
    }
    row.addEventListener('change',cellControls); col.addEventListener('change',cellControls); cellControls();
    const persistence=group(local('控件与个人样式','Controls and personal styles'));
    persistence.append(label(local('编辑控件','Editing controls'),select([['simple',local('简洁','Simple')],['full',local('完整','Full')]],settings.controls,(value)=>change({controls:value}))));
    const storageKey = savedKey + ':' + (ops.account || 'local');
    const stored = () => { try { return parse(localStorage.getItem(storageKey)); } catch { return {}; } };
    const presetName = element('input'); presetName.maxLength = 64;
    const list = select([['','—'],...Object.keys(stored()).map((entry)=>[entry,entry])],'',(value)=>{
      const saved=stored()[value]; if (isObject(saved)) { change(saved); rerender(); }
    });
    persistence.append(label(local('样式名称','Style name'),presetName),
      button(local('保存个人样式','Save personal style'),()=>{
        const name=presetName.value.trim(); if (!name) return;
        try { localStorage.setItem(storageKey,JSON.stringify({...stored(),[name]:styleOnly(card)})); rerender(); } catch {}
      }),
      label(local('使用保存的样式','Use a saved style'),list),
      button(local('复制样式','Copy style'),()=>{ mountStates.set(document,styleOnly(card)); }),
      button(local('粘贴样式','Paste style'),()=>{ const copied=mountStates.get(document); if(copied){change(copied);rerender();} }));
  }

  function mount(panel,card,ops) {
    panel.replaceChildren();
    if (card) createStatusControls(panel,card,ops);
  }

  function removeAxis(card,axis,index) {
    if (!card.dataset.sheetAppearance) return;
    const settings=fromCard(card);
    const n=axis==='row'?0:1;
    const cells={};
    for (const [key,value] of Object.entries(settings.cells)) {
      const coordinates=key.split(':').map(Number);
      if(coordinates[n]===index)continue;
      if(coordinates[n]>index)coordinates[n]-=1;
      cells[coordinates.join(':')]=value;
    }
    const highlight=axis==='row'?'rowHighlights':'colHighlights';
    settings[highlight]=settings[highlight].filter((value)=>value!==index).map((value)=>value>index?value-1:value);
    settings.cells=cells;
    card.dataset.sheetAppearance=JSON.stringify(settings);
  }

  function registerPreset(id,descriptor) {
    if(!/^[a-z0-9.-]{3,80}:[a-z0-9][a-z0-9-]{1,47}$/.test(id)||!isObject(descriptor)) return false;
    const model=normalize(descriptor);
    const name=str(descriptor.label || descriptor.title,70)||id;
    custom.set(id,[id,name,name,model.material,model.layout,model.emphasis,model.shape,model.padding]);
    customDefaults.set(id,model);
    return true;
  }

  function unregisterPreset(id) {
    custom.delete(id);
    customDefaults.delete(id);
  }

  const api={normalize,fromCard,withPreset,isModern,apply,mount,renderReader,removeAxis,registerPreset,unregisterPreset,presets:presets.map((entry)=>entry[0])};
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.FCTableCard=api;
})(globalThis);
