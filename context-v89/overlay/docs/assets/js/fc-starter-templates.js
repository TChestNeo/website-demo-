(function () {
  'use strict';

  const atlas = '/assets/image/fc-starters/';
  const artwork = (key) => new URL(atlas + 'starharbor-' + key + '.webp', location.origin).href;
  const catalog = [
    { key: 'nation', icon: 'flag', group: 'worlds', name: 'Nation profile', description: 'Introduce a nation with a flag, map, and key facts.' },
    { key: 'article', icon: 'article', group: 'writing', name: 'Encyclopedia article', description: 'Organize a subject into an introduction and sections.' },
    { key: 'timeline', icon: 'timeline', group: 'worlds', name: 'Historical timeline', description: 'Set out important events and turning points.' },
    { key: 'report', icon: 'monitoring', group: 'data', name: 'Data report', description: 'Explain your numbers with a chart and a table.' },
    { key: 'person', icon: 'person', group: 'writing', name: 'Character profile', description: 'Record a character’s role, background, and relationships.' },
    { key: 'organization', icon: 'account_tree', group: 'worlds', name: 'Organization profile', description: 'Describe an organization, its members, and responsibilities.' },
    { key: 'custom', icon: 'dashboard_customize', group: 'writing', name: 'Mixed layout', description: 'Combine a text card, gallery, and list in a flexible layout.' }
  ].map((entry) => Object.freeze({ ...entry, thumbnail: atlas + entry.key + '.webp' }));

  function get(key) {
    return catalog.find((entry) => entry.key === key);
  }

  function label(entry, translate) {
    return translate?.('fc.studio.template.' + entry.key) || entry.name;
  }

  function description(entry, translate) {
    return translate?.('fc.studio.template.' + entry.key + '.desc') || entry.description;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  }

  function build(key, translate) {
    const entry = get(key);
    if (!entry) return null;
    const copy = (id, fallback) => translate?.('fc.studio.sample.' + id) || fallback;
    const heading = (title) => '<h2>' + escapeHtml(title) + '</h2>';
    const paragraph = (text) => '<p>' + escapeHtml(text) + '</p>';
    const text = (title, body) => ({
      type: 'content', label: 'Content Card', baseFontSize: 17, content: heading(title) + paragraph(body)
    });
    const sheet = (label, cells) => ({
      type: 'sheet', label, sheetStyle: 'horizontal',
      sheetData: JSON.stringify({ cols: cells[0].length, cells })
    });
    const timeline = {
      type: 'timeline', label: 'Timeline',
      tlEvents: JSON.stringify([
        { year: '1842', title: copy('port', 'First harbor settlement'), desc: copy('portDesc', 'Fishing villages share a new harbor.') },
        { year: '1876', title: copy('charter', 'Harbor charter signed'), desc: copy('charterDesc', 'The coastal districts establish a joint council.') },
        { year: '1912', title: copy('federation', 'Federation established'), desc: copy('federationDesc', 'The islands adopt a federal constitution.') }
      ])
    };
    const starharbor = copy('starharbor', 'Starharbor Federation');
    const districts = [
      [copy('district', 'District'), copy('population', 'Population')],
      [copy('harbor', 'Harbor'), '68,400'],
      [copy('north', 'North Island'), '39,000'],
      [copy('east', 'East Cape'), '21,000']
    ];
    let title = label(entry, translate);
    let blocks;

    switch (key) {
      case 'nation':
        title = starharbor;
        blocks = [
          [text(starharbor, copy('nationIntro', 'A fictional federation of islands linked by a deep-water harbor and a shared coastal council.')), 2, 2, 24, 6],
          [{ type: 'flag', label: 'National Flag', imgSrc: artwork('flag'), imgAlt: starharbor }, 28, 2, 18, 10],
          [sheet('Sheet Card', [[copy('fact', 'Fact'), copy('detail', 'Detail')],
            [copy('capital', 'Capital'), copy('harbor', 'Harbor')],
            [copy('population', 'Population'), '128,400'],
            [copy('founded', 'Founded'), '1912']]), 2, 10, 24, 10],
          [{ type: 'map', label: 'Territorial Map', mapImg: artwork('map'), mapRegions: '[]' }, 28, 14, 18, 13],
          [text(copy('history', 'History'), copy('historyDesc', 'A shared harbor became the first meeting place for officials from all three districts.')), 2, 22, 24, 6]
        ];
        break;
      case 'timeline':
        blocks = [
          [text(copy('historyOf', 'History of Starharbor'), copy('timelineIntro', 'Follow the places and decisions that shaped an island federation.')), 2, 2, 39, 6],
          [timeline, 2, 10, 25, 15],
          [text(copy('turningPoint', 'Turning point'), copy('turningPointDesc', 'The harbor charter gave the islands their first shared council.')), 29, 10, 12, 10]
        ];
        break;
      case 'report':
        blocks = [
          [text(copy('census', 'Population by district'), copy('censusDesc', 'Fictional census results for the Starharbor Federation.')), 2, 2, 43, 6],
          [{ type: 'stats', label: 'Stats Card',
            statsConfig: { version: 1, type: 'bar', style: { palette: 'national' },
              layout: { labels: { mode: 'value', unit: 'k' }, legend: { show: false } },
              dataset: { series: [{ id: 'population' }], rows: districts.slice(1).map((row, index) => ({
                id: 'district-' + index, label: row[0], values: { population: Number(row[1].replace(',', '')) / 1000 }
              })) }
            }
          }, 2, 10, 25, 14],
          [sheet('Sheet Card', districts), 29, 10, 16, 11]
        ];
        break;
      case 'person':
        blocks = [
          [{ type: 'character', label: 'Character Card', charName: 'Leena Vale',
            charTitle: copy('characterRole', 'Harbor cartographer'),
            charBio: copy('characterBio', 'Maintains the route charts used by the island districts.') }, 2, 2, 17, 16],
          [text(copy('background', 'Background'), copy('characterBackground', 'Before becoming a cartographer, Leena apprenticed in a shipyard on North Island.')), 21, 2, 24, 7],
          [text(copy('work', 'Notable work'), copy('characterWork', 'The winter route map connected East Cape’s settlements to the main harbor.')), 21, 11, 24, 8]
        ];
        break;
      case 'organization':
        blocks = [
          [text(copy('council', 'Harbor Council'), copy('councilIntro', 'A joint council that coordinates navigation, rescue services, and the upkeep of public piers.')), 2, 2, 44, 7],
          [sheet('Sheet Card', [[copy('member', 'Member'), copy('role', 'Responsibility')],
            [copy('harbor', 'Harbor'), copy('navigation', 'Navigation')],
            [copy('north', 'North Island'), copy('rescue', 'Rescue services')],
            [copy('east', 'East Cape'), copy('maintenance', 'Pier maintenance')]]), 2, 11, 25, 10],
          [text(copy('meetings', 'Meetings'), copy('meetingsDesc', 'Representatives meet near the ferry terminal on the first Friday of each month.')), 29, 11, 17, 9]
        ];
        break;
      case 'custom':
        blocks = [
          [text(copy('fieldNotes', 'Field notes'), copy('fieldNotesDesc', 'Collect observations, images, and related records on one canvas.')), 2, 2, 43, 6],
          [{ type: 'image', label: 'Gallery', imgSrc: artwork('map'), imgAlt: starharbor,
            aspectLock: '1', aspectRatio: '1.755102', fitW: 394, fitH: 225 }, 2, 10, 18, 12],
          [text(copy('observations', 'Observations'), copy('observationsDesc', 'Add details about the places, people, and artifacts in your story.')), 27, 10, 18, 6],
          [sheet('Sheet Card', [[copy('place', 'Place'), copy('note', 'Note')], [copy('harbor', 'Harbor'), copy('mapNotes', 'Old ferry routes')]]), 27, 18, 18, 8]
        ];
        break;
      default:
        blocks = [
          [text(copy('archive', 'Starharbor maritime archive'), copy('archiveIntro', 'The archive preserves navigation records, route maps, and objects from the islands.')), 2, 2, 44, 7],
          [text(copy('collection', 'Collection'), copy('collectionDesc', 'The earliest maps trace the trade routes used before the federation was established.')), 2, 11, 27, 7],
          [text(copy('references', 'References'), copy('referencesDesc', 'Add links, records, or other sources that readers can consult.')), 31, 11, 15, 9],
          [text(copy('visiting', 'Visiting the archive'), copy('visitingDesc', 'The reading room is located on the east side of the harbor.')), 2, 20, 27, 7]
        ];
    }

    let mobileRow = 2;
    const mobile = {};
    const cards = blocks.map(([card, col, row, colSpan, rowSpan], index) => {
      const id = 'c' + (index + 1);
      mobile[id] = { col: 2, row: mobileRow, colSpan: 20, rowSpan };
      mobileRow += rowSpan + 2;
      return { id, col, row, colSpan, rowSpan, ...card };
    });
    return { v: 9, title, tags: [], activePreset: '169', presets: { mobile: { cards: mobile } }, cards };
  }

  window.FCStarterTemplates = Object.freeze({ catalog: Object.freeze(catalog), get, label, description, build });
})();
