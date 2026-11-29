(function () {
  'use strict';
  if (!window.MN_I18N) return;

  const keys = [
    'title', 'intro', 'new', 'try', 'import', 'example', 'recent', 'works', 'loading', 'noWork', 'workUnavailable',
    'goals', 'blank', 'templates', 'templatesDesc', 'filters', 'search', 'filter.all', 'filter.worlds', 'filter.writing',
    'filter.data', 'filter.recent', 'filter.favorites', 'preview', 'close', 'use', 'openExample', 'favorite', 'free',
    'noTemplates', 'activity'
  ];
  const en = [
    'Make your next article', 'Write, draw maps, and build timelines with editable cards on one canvas.', 'New work', 'Try FluidCanvas',
    'Import text or Markdown', 'Official example · Starharbor', 'Recently edited', 'My work', 'Loading your work…',
    'No work yet. Start with a blank canvas or a template below.', 'Your work could not be loaded.',
    'What are you making?', 'Blank canvas', 'Starter templates', 'Official examples. Open any template to change its cards and layout.',
    'Template filters', 'Search templates', 'All', 'Worlds', 'Writing', 'Data', 'Recently used', 'Favorites',
    'Preview', 'Close preview', 'Use template', 'Open editable example', 'Favorite template', 'Free',
    'No templates match this view.', 'Channel activity and statistics'
  ];
  const localized = {
    zh: [
      '创作你的下一篇文章', '在一张画布上编辑文字、地图和时间线卡片。', '新建作品', '体验 FluidCanvas', '导入文本或 Markdown',
      '官方示例 · 星港联邦', '最近编辑', '我的作品', '正在加载作品…', '还没有作品。可以从空白画布或下方的模板开始。', '暂时无法加载作品。',
      '你想做什么？', '空白画布', '起步模板', '官方示例。打开模板即可编辑卡片和布局。', '模板筛选', '搜索模板',
      '全部', '世界设定', '写作', '数据', '最近使用', '收藏', '预览', '关闭预览', '使用模板', '打开可编辑示例', '收藏模板', '免费',
      '当前没有符合条件的模板。', '频道活动与统计'
    ],
    'zh-Hant': [
      '創作你的下一篇文章', '在一張畫布上編輯文字、地圖和時間軸卡片。', '新增作品', '體驗 FluidCanvas', '匯入文字或 Markdown',
      '官方範例 · 星港聯邦', '最近編輯', '我的作品', '正在載入作品…', '還沒有作品。可以從空白畫布或下方的範本開始。', '暫時無法載入作品。',
      '你想做什麼？', '空白畫布', '起步範本', '官方範例。開啟範本即可編輯卡片和版面。', '範本篩選', '搜尋範本',
      '全部', '世界設定', '寫作', '資料', '最近使用', '收藏', '預覽', '關閉預覽', '使用範本', '開啟可編輯範例', '收藏範本', '免費',
      '目前沒有符合條件的範本。', '頻道活動與統計'
    ],
    de: [
      'Erstelle deinen nächsten Artikel', 'Schreibe, zeichne Karten und erstelle Zeitleisten mit bearbeitbaren Karten auf einer Fläche.', 'Neues Werk', 'FluidCanvas ausprobieren',
      'Text oder Markdown importieren', 'Offizielles Beispiel · Starharbor', 'Zuletzt bearbeitet', 'Meine Werke', 'Werke werden geladen…',
      'Beginne mit einer leeren Fläche oder einer Vorlage.', 'Deine Werke konnten nicht geladen werden.', 'Was möchtest du erstellen?', 'Leere Fläche',
      'Einstiegsvorlagen', 'Offizielle Beispiele mit bearbeitbaren Karten und Layouts.', 'Vorlagenfilter', 'Vorlagen suchen', 'Alle', 'Welten', 'Text', 'Daten',
      'Zuletzt verwendet', 'Favoriten', 'Vorschau', 'Vorschau schließen', 'Vorlage verwenden', 'Bearbeitbares Beispiel öffnen', 'Vorlage merken', 'Kostenlos',
      'Keine passenden Vorlagen.', 'Kanalaktivität und Statistiken'
    ],
    ru: [
      'Создайте новую статью', 'Пишите, рисуйте карты и составляйте хронологии из редактируемых карточек на одном холсте.', 'Новая работа', 'Попробовать FluidCanvas',
      'Импорт текста или Markdown', 'Официальный пример · Стархарбор', 'Недавние правки', 'Мои работы', 'Загрузка работ…', 'Начните с пустого холста или шаблона.',
      'Не удалось загрузить работы.', 'Что вы создаёте?', 'Пустой холст', 'Стартовые шаблоны', 'Официальные примеры с редактируемыми карточками и макетом.',
      'Фильтры шаблонов', 'Поиск шаблонов', 'Все', 'Миры', 'Тексты', 'Данные', 'Недавние', 'Избранное', 'Предпросмотр', 'Закрыть предпросмотр',
      'Использовать шаблон', 'Открыть редактируемый пример', 'Добавить в избранное', 'Бесплатно', 'Подходящих шаблонов нет.', 'Активность и статистика канала'
    ],
    ms: [
      'Cipta artikel anda yang seterusnya', 'Tulis, lukis peta dan bina garis masa dengan kad yang boleh disunting pada satu kanvas.', 'Karya baharu', 'Cuba FluidCanvas',
      'Import teks atau Markdown', 'Contoh rasmi · Starharbor', 'Terakhir disunting', 'Karya saya', 'Memuatkan karya…', 'Mulakan dengan kanvas kosong atau templat.',
      'Karya anda tidak dapat dimuatkan.', 'Apa yang ingin anda cipta?', 'Kanvas kosong', 'Templat permulaan', 'Contoh rasmi dengan kad dan susun atur yang boleh disunting.',
      'Penapis templat', 'Cari templat', 'Semua', 'Dunia', 'Penulisan', 'Data', 'Terakhir digunakan', 'Kegemaran', 'Pratonton', 'Tutup pratonton',
      'Gunakan templat', 'Buka contoh boleh sunting', 'Templat kegemaran', 'Percuma', 'Tiada templat yang sepadan.', 'Aktiviti dan statistik saluran'
    ],
    th: [
      'สร้างบทความชิ้นถัดไป', 'เขียน วาดแผนที่ และสร้างเส้นเวลาด้วยการ์ดที่แก้ไขได้บนผืนผ้าใบเดียว', 'งานใหม่', 'ลองใช้ FluidCanvas', 'นำเข้าข้อความหรือ Markdown',
      'ตัวอย่างทางการ · Starharbor', 'แก้ไขล่าสุด', 'งานของฉัน', 'กำลังโหลดงาน…', 'เริ่มต้นจากผืนผ้าใบเปล่าหรือแม่แบบ', 'โหลดงานไม่ได้',
      'คุณกำลังสร้างอะไร?', 'ผืนผ้าใบเปล่า', 'แม่แบบเริ่มต้น', 'ตัวอย่างทางการที่แก้ไขการ์ดและเค้าโครงได้', 'ตัวกรองแม่แบบ', 'ค้นหาแม่แบบ',
      'ทั้งหมด', 'โลก', 'งานเขียน', 'ข้อมูล', 'ใช้ล่าสุด', 'รายการโปรด', 'ดูตัวอย่าง', 'ปิดตัวอย่าง', 'ใช้แม่แบบ', 'เปิดตัวอย่างที่แก้ไขได้',
      'บันทึกแม่แบบโปรด', 'ฟรี', 'ไม่พบแม่แบบที่ตรงกัน', 'กิจกรรมและสถิติช่อง'
    ],
    vi: [
      'Tạo bài viết tiếp theo', 'Viết, vẽ bản đồ và tạo dòng thời gian bằng các thẻ chỉnh sửa được trên cùng một khung vẽ.', 'Tác phẩm mới', 'Thử FluidCanvas',
      'Nhập văn bản hoặc Markdown', 'Ví dụ chính thức · Starharbor', 'Chỉnh sửa gần đây', 'Tác phẩm của tôi', 'Đang tải tác phẩm…',
      'Hãy bắt đầu từ khung vẽ trống hoặc mẫu.', 'Không thể tải tác phẩm.', 'Bạn muốn tạo gì?', 'Khung vẽ trống', 'Mẫu khởi đầu',
      'Ví dụ chính thức có thể chỉnh sửa thẻ và bố cục.', 'Bộ lọc mẫu', 'Tìm mẫu', 'Tất cả', 'Thế giới', 'Bài viết', 'Dữ liệu',
      'Dùng gần đây', 'Yêu thích', 'Xem trước', 'Đóng bản xem trước', 'Dùng mẫu', 'Mở ví dụ có thể chỉnh sửa', 'Lưu mẫu yêu thích',
      'Miễn phí', 'Không có mẫu phù hợp.', 'Hoạt động và thống kê kênh'
    ],
    id: [
      'Buat artikel berikutnya', 'Tulis, gambar peta, dan buat linimasa dengan kartu yang dapat diedit di satu kanvas.', 'Karya baru', 'Coba FluidCanvas',
      'Impor teks atau Markdown', 'Contoh resmi · Starharbor', 'Baru diedit', 'Karya saya', 'Memuat karya…', 'Mulai dari kanvas kosong atau templat.',
      'Karya Anda tidak dapat dimuat.', 'Apa yang ingin Anda buat?', 'Kanvas kosong', 'Templat awal', 'Contoh resmi dengan kartu dan tata letak yang bisa diedit.',
      'Filter templat', 'Cari templat', 'Semua', 'Dunia', 'Tulisan', 'Data', 'Baru digunakan', 'Favorit', 'Pratinjau', 'Tutup pratinjau',
      'Gunakan templat', 'Buka contoh yang dapat diedit', 'Simpan templat favorit', 'Gratis', 'Tidak ada templat yang cocok.', 'Aktivitas dan statistik kanal'
    ],
    fr: [
      'Créez votre prochain article', 'Écrivez, dessinez des cartes et créez des chronologies avec des cartes modifiables sur un même canevas.',
      'Nouvelle création', 'Essayer FluidCanvas', 'Importer du texte ou du Markdown', 'Exemple officiel · Starharbor', 'Modifications récentes', 'Mes créations',
      'Chargement des créations…', 'Commencez avec un canevas vierge ou un modèle.', 'Vos créations n’ont pas pu être chargées.', 'Que souhaitez-vous créer ?',
      'Canevas vierge', 'Modèles de départ', 'Exemples officiels avec des cartes et une mise en page modifiables.', 'Filtres des modèles', 'Rechercher un modèle',
      'Tous', 'Mondes', 'Rédaction', 'Données', 'Utilisés récemment', 'Favoris', 'Aperçu', 'Fermer l’aperçu', 'Utiliser le modèle', 'Ouvrir l’exemple modifiable',
      'Mettre le modèle en favori', 'Gratuit', 'Aucun modèle correspondant.', 'Activité et statistiques de la chaîne'
    ],
    es: [
      'Crea tu próximo artículo', 'Escribe, dibuja mapas y crea cronologías con fichas editables en un solo lienzo.', 'Nueva obra', 'Probar FluidCanvas',
      'Importar texto o Markdown', 'Ejemplo oficial · Starharbor', 'Editados recientemente', 'Mis obras', 'Cargando tus obras…',
      'Empieza con un lienzo en blanco o una plantilla.', 'No se pudieron cargar tus obras.', '¿Qué quieres crear?', 'Lienzo en blanco', 'Plantillas iniciales',
      'Ejemplos oficiales con fichas y diseños editables.', 'Filtros de plantillas', 'Buscar plantillas', 'Todas', 'Mundos', 'Escritura', 'Datos', 'Usadas recientemente',
      'Favoritas', 'Vista previa', 'Cerrar vista previa', 'Usar plantilla', 'Abrir ejemplo editable', 'Guardar plantilla favorita', 'Gratis',
      'No hay plantillas que coincidan.', 'Actividad y estadísticas del canal'
    ],
    pt: [
      'Crie seu próximo artigo', 'Escreva, desenhe mapas e crie cronologias com cartões editáveis em uma única tela.', 'Nova obra', 'Experimentar o FluidCanvas',
      'Importar texto ou Markdown', 'Exemplo oficial · Starharbor', 'Editados recentemente', 'Minhas obras', 'Carregando suas obras…',
      'Comece com uma tela em branco ou um modelo.', 'Não foi possível carregar suas obras.', 'O que você quer criar?', 'Tela em branco', 'Modelos iniciais',
      'Exemplos oficiais com cartões e layouts editáveis.', 'Filtros de modelos', 'Buscar modelos', 'Todos', 'Mundos', 'Escrita', 'Dados',
      'Usados recentemente', 'Favoritos', 'Prévia', 'Fechar prévia', 'Usar modelo', 'Abrir exemplo editável', 'Salvar modelo favorito', 'Grátis',
      'Nenhum modelo correspondente.', 'Atividade e estatísticas do canal'
    ]
  };

  const templateKeys = ['nation', 'article', 'timeline', 'report', 'person', 'organization', 'custom'];
  const templateNames = {
    zh: ['国家档案', '百科文章', '历史时间线', '数据报告', '人物资料', '组织介绍', '混合布局'],
    'zh-Hant': ['國家檔案', '百科文章', '歷史時間軸', '資料報告', '人物資料', '組織介紹', '混合版面'],
    de: ['Staatsprofil', 'Enzyklopädieartikel', 'Historische Zeitleiste', 'Datenbericht', 'Figurenprofil', 'Organisationsprofil', 'Gemischtes Layout'],
    ru: ['Профиль государства', 'Энциклопедическая статья', 'Историческая хронология', 'Отчёт с данными', 'Профиль персонажа', 'Профиль организации', 'Смешанный макет'],
    ms: ['Profil negara', 'Artikel ensiklopedia', 'Garis masa sejarah', 'Laporan data', 'Profil watak', 'Profil organisasi', 'Susun atur campuran'],
    th: ['ข้อมูลประเทศ', 'บทความสารานุกรม', 'เส้นเวลาประวัติศาสตร์', 'รายงานข้อมูล', 'ข้อมูลตัวละคร', 'ข้อมูลองค์กร', 'เค้าโครงผสม'],
    vi: ['Hồ sơ quốc gia', 'Bài viết bách khoa', 'Dòng thời gian lịch sử', 'Báo cáo dữ liệu', 'Hồ sơ nhân vật', 'Hồ sơ tổ chức', 'Bố cục kết hợp'],
    id: ['Profil negara', 'Artikel ensiklopedia', 'Linimasa sejarah', 'Laporan data', 'Profil karakter', 'Profil organisasi', 'Tata letak campuran'],
    fr: ['Fiche nationale', 'Article encyclopédique', 'Chronologie historique', 'Rapport de données', 'Fiche de personnage', 'Fiche d’organisation', 'Mise en page mixte'],
    es: ['Perfil nacional', 'Artículo enciclopédico', 'Cronología histórica', 'Informe de datos', 'Perfil de personaje', 'Perfil de organización', 'Diseño mixto'],
    pt: ['Perfil nacional', 'Artigo enciclopédico', 'Cronologia histórica', 'Relatório de dados', 'Perfil de personagem', 'Perfil de organização', 'Layout misto']
  };
  const descriptions = {
    zh: ['用国旗、地图和基本资料介绍一个国家。', '从引言开始，分章节介绍一个主题。', '梳理重要事件及历史转折。', '用图表和表格解释数据。', '记录人物的身份、背景和关系。', '介绍一个组织的成员及职责。', '自由组合文字卡、图库与清单。'],
    'zh-Hant': ['用國旗、地圖和基本資料介紹一個國家。', '從引言開始，分章節介紹一個主題。', '整理重要事件及歷史轉折。', '用圖表和表格解釋資料。', '記錄人物的身分、背景和關係。', '介紹一個組織的成員及職責。', '自由組合文字卡、圖庫與清單。'],
    de: ['Ein Staat mit Flagge, Karte und Eckdaten.', 'Ein Thema mit Einleitung und Abschnitten.', 'Wichtige Ereignisse und Wendepunkte.', 'Daten in Diagramm und Tabelle.', 'Rolle, Hintergrund und Beziehungen einer Figur.', 'Mitglieder und Aufgaben einer Organisation.', 'Textkarte, Galerie und Liste kombinieren.'],
    ru: ['Представьте государство с флагом, картой и основными фактами.', 'Разделите тему на введение и разделы.', 'Покажите события и поворотные моменты.', 'Объясните данные с помощью графика и таблицы.', 'Опишите роль, прошлое и связи персонажа.', 'Представьте участников и задачи организации.', 'Объедините текст, галерею и список.'],
    ms: ['Perkenalkan negara dengan bendera, peta dan fakta penting.', 'Susun topik mengikut pengenalan dan bahagian.', 'Huraikan peristiwa penting dan titik perubahan.', 'Terangkan data dengan carta dan jadual.', 'Rekod peranan, latar belakang dan hubungan watak.', 'Terangkan ahli dan tanggungjawab organisasi.', 'Gabungkan teks, galeri dan senarai.'],
    th: ['แนะนำประเทศด้วยธง แผนที่ และข้อมูลสำคัญ', 'จัดหัวข้อเป็นบทนำและส่วนต่าง ๆ', 'เรียงเหตุการณ์สำคัญและจุดเปลี่ยน', 'อธิบายข้อมูลด้วยแผนภูมิและตาราง', 'บันทึกบทบาท ภูมิหลัง และความสัมพันธ์ของตัวละคร', 'อธิบายสมาชิกและหน้าที่ขององค์กร', 'รวมการ์ดข้อความ แกลเลอรี และรายการ'],
    vi: ['Giới thiệu quốc gia với cờ, bản đồ và thông tin chính.', 'Sắp xếp chủ đề thành lời giới thiệu và các mục.', 'Trình bày sự kiện quan trọng và các bước ngoặt.', 'Giải thích dữ liệu bằng biểu đồ và bảng.', 'Ghi lại vai trò, bối cảnh và quan hệ của nhân vật.', 'Giới thiệu thành viên và trách nhiệm của tổ chức.', 'Kết hợp văn bản, thư viện ảnh và danh sách.'],
    id: ['Perkenalkan negara dengan bendera, peta, dan fakta utama.', 'Susun topik menjadi pengantar dan beberapa bagian.', 'Uraikan peristiwa penting dan titik balik.', 'Jelaskan data dengan bagan dan tabel.', 'Catat peran, latar belakang, dan hubungan tokoh.', 'Uraikan anggota dan tanggung jawab organisasi.', 'Gabungkan teks, galeri, dan daftar.'],
    fr: ['Présentez un État avec son drapeau, sa carte et ses chiffres clés.', 'Structurez un sujet en introduction et sections.', 'Présentez les événements marquants.', 'Expliquez vos données avec un graphique et un tableau.', 'Décrivez le rôle, le parcours et les liens d’un personnage.', 'Présentez les membres et les missions d’une organisation.', 'Combinez du texte, une galerie et une liste.'],
    es: ['Presenta un país con bandera, mapa y datos clave.', 'Organiza un tema en introducción y secciones.', 'Expón sucesos importantes y puntos de inflexión.', 'Explica los datos con un gráfico y una tabla.', 'Documenta el papel, la historia y las relaciones de un personaje.', 'Describe los miembros y las funciones de una organización.', 'Combina texto, galería y lista.'],
    pt: ['Apresente um país com bandeira, mapa e dados essenciais.', 'Organize o assunto em introdução e seções.', 'Mostre os principais acontecimentos e viradas.', 'Explique seus dados com gráfico e tabela.', 'Registre o papel, a história e as relações de um personagem.', 'Descreva os membros e as responsabilidades de uma organização.', 'Combine texto, galeria e lista.']
  };
  const example = {
    zh: { starharbor: '星港联邦', nationIntro: '这个虚构的岛屿联邦围绕深水港发展，由沿岸各区组成共同议会。', fact: '项目', detail: '资料', capital: '首都', population: '人口', founded: '成立年份', harbor: '港城', north: '北岛', east: '东岬', district: '地区', history: '历史', historyDesc: '港口建成后，三地代表第一次在这里共同议事。', historyOf: '星港的历史', timelineIntro: '记录影响岛屿联邦的地点与决定。', port: '首个港口聚落成立', portDesc: '渔村启用共用港口。', charter: '港口章程签署', charterDesc: '沿岸各区成立联合议会。', federation: '联邦建立', federationDesc: '各岛采用联邦宪章。', turningPoint: '转折', turningPointDesc: '港口章程创设了各岛首个共同议会。', census: '各地区人口', censusDesc: '星港联邦的虚构人口普查结果。', archive: '星港航海档案馆', archiveIntro: '档案馆保存航海记录、航路图和岛屿实物。', collection: '馆藏', collectionDesc: '早期地图记录了联邦成立前的贸易路线。', references: '参考资料', referencesDesc: '在这里添加读者可以查阅的链接或资料。', visiting: '到访档案馆', visitingDesc: '阅览室位于港口东侧。' },
    'zh-Hant': { starharbor: '星港聯邦', nationIntro: '這個虛構的島嶼聯邦圍繞深水港發展，由沿岸各區組成共同議會。', fact: '項目', detail: '資料', capital: '首都', population: '人口', founded: '成立年份', harbor: '港城', north: '北島', east: '東岬', district: '地區', history: '歷史', historyDesc: '港口建成後，三地代表第一次在這裡共同議事。', historyOf: '星港的歷史', timelineIntro: '記錄影響島嶼聯邦的地點與決策。', port: '首個港口聚落成立', portDesc: '漁村啟用共用港口。', charter: '港口章程簽署', charterDesc: '沿岸各區成立聯合議會。', federation: '聯邦建立', federationDesc: '各島採用聯邦憲章。', turningPoint: '轉折', turningPointDesc: '港口章程創設了各島首個共同議會。', census: '各地區人口', censusDesc: '星港聯邦的虛構人口普查結果。', archive: '星港航海檔案館', archiveIntro: '檔案館保存航海記錄、航路圖和島嶼實物。', collection: '館藏', collectionDesc: '早期地圖記錄了聯邦成立前的貿易路線。', references: '參考資料', referencesDesc: '在這裡新增讀者可以查閱的連結或資料。', visiting: '到訪檔案館', visitingDesc: '閱覽室位於港口東側。' }
  };
  Object.entries({ en, ...localized }).forEach(([locale, strings]) => {
    const definitions = Object.fromEntries(keys.map((key, index) => ['fc.studio.' + key, strings[index] || en[index]]));
    templateNames[locale]?.forEach((value, index) => { definitions['fc.studio.template.' + templateKeys[index]] = value; });
    descriptions[locale]?.forEach((value, index) => { definitions['fc.studio.template.' + templateKeys[index] + '.desc'] = value; });
    Object.entries(example[locale] || {}).forEach(([key, value]) => { definitions['fc.studio.sample.' + key] = value; });
    window.MN_I18N.add(locale, definitions);
  });
})();
