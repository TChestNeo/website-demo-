(() => {
  'use strict';
  const keys = [
    'title', 'intro', 'noExperience', 'search', 'searchPlaceholder', 'startFree', 'tryCanvas', 'exploreWork', 'openExample', 'heroAlt', 'exampleLabel',
    'workspaceTitle', 'workspaceIntro', 'customize', 'newArticle', 'newWorld', 'template', 'choose', 'projects', 'drafts', 'loading', 'firstProject',
    'firstProjectDesc', 'quickGuide', 'collections', 'showcase', 'visitArchive', 'guideWorld', 'guideWorldDesc', 'guideCard', 'guideCardDesc',
    'guidePublish', 'guidePublishDesc', 'community', 'allAnnouncements', 'platform', 'status', 'close', 'customizeDesc', 'reset', 'moveUp', 'moveDown',
    'profileExample', 'timelineExample', 'reportExample', 'personTemplate', 'organizationTemplate', 'customTemplate', 'noActivity',
    'draft', 'article', 'untitled', 'continue', 'unavailable', 'favoritePost', 'recentTemplate', 'browseTemplates'
  ];
  const choiceKeys = ['world', 'article', 'timeline', 'report', 'templates', 'import', 'archive', 'community'];
  const locales = {
    en: {
      copy: [
        'Your world, your creation.', 'Create a fictional nation. Design its flag and map, tell its history, and share your world with other creators.',
        'Start with any idea. No design or political knowledge needed.', 'Search the encyclopedia', 'Search worlds and articles', 'Start creating free',
        'Try FluidCanvas', 'Explore work', 'Open the example canvas', 'FluidCanvas canvas with the Starharbor Federation’s flag, map and history', 'Official FluidCanvas example',
        'Your creative workspace', 'Make something new or pick up where you left off.', 'Customize home', 'New article', 'Create a world', 'Use a template', 'What would you like to make?',
        'Your projects', 'My drafts', 'Loading your projects…', 'Create your first piece', 'Pick a small idea, like a flag or a capital city. Put it on a page using a card.',
        'Five-minute quick start', 'Your collection', 'See what a world can become', 'Visit MicroNationary', 'What is a fictional nation?',
        'It is a country you invent. Worldbuilding can begin with a map, a flag, or someone’s story. Add its history and culture as you go.',
        'How do I create my first page?', 'Open FluidCanvas, add a card from the library and write directly on it. Try adding a flag or a timeline next.',
        'How do I save and publish?', 'Sign in to save a draft automatically. Preview it, then choose Publish when you are ready to share it.',
        'Explore the community', 'All announcements', 'Platform information', 'Platform activity and status', 'Close', 'Show, hide or move sections on this device.',
        'Restore default layout', 'Move up', 'Move down', 'Nation profile', 'Historical timeline', 'Data report', 'Character profile', 'Organization profile', 'Custom project',
        'No recent activity to show.', 'Draft', 'Article', 'Untitled', 'Continue editing', 'Your projects could not be loaded. Try again from FluidCanvas.',
        'Saved post', 'Recently used template', 'Browse templates'
      ],
      choices: [
        ['Create my nation', 'Start with a name and an idea'], ['Write an article', 'Tell a story, idea or history'], ['Build a timeline', 'Put events in order'], ['Make a chart', 'Give your numbers a shape'],
        ['Use a template', 'Start from an example'], ['Import materials', 'Bring your notes into FluidCanvas'], ['Browse the encyclopedia', 'Read about other worlds'], ['Explore the community', 'Find other creators']
      ]
    },
    zh: {
      copy: [
        '你的世界，由你创造。', '创造属于你的虚构国家。设计国旗与地图，记录历史、文化、人物和故事，并与其他创作者分享你的世界。',
        '从一个简单的想法开始，无需设计经验或政治知识。', '搜索百科', '搜索世界和文章', '免费开始创作', '体验 FluidCanvas', '探索作品', '打开示例画布',
        'FluidCanvas 画布中的星港联邦国旗、地图与历史', 'FluidCanvas 官方示例', '你的创作工作台', '开始一份新作品，或继续上次的创作。', '自定义首页',
        '新建文章', '创建世界', '使用模板', '今天想做什么？', '我的作品', '我的草稿', '正在加载你的作品…', '创作你的第一份作品',
        '从国旗、首都或任何小点子开始，把它放到画布上的一张卡片里。', '五分钟快速入门', '我的收藏与模板', '看看一个世界能做成什么样', '浏览 MicroNationary',
        '什么是虚构国家？', '就是你想象出来的国家。先画一张地图、设计一面旗帜，或写下一个人的故事，再慢慢补上它的历史与文化。',
        '怎么做出第一张页面？', '打开 FluidCanvas，从卡片库添加一张卡片，点击它直接写字。接下来也可以试试添加国旗或时间线。',
        '怎么保存和发布？', '登录后，修改会自动保存为草稿。先预览，准备好公开分享时再点击发布。',
        '探索社区', '查看全部公告', '平台信息', '平台动态与状态', '关闭', '调整本设备上首页区块的顺序和显示。', '恢复默认排列', '上移', '下移',
        '国家档案', '历史时间线', '数据报告', '人物资料', '组织介绍', '自定义作品', '暂无可显示的近期动态。', '草稿', '文章', '未命名',
        '继续编辑', '暂时无法读取作品，可进入 FluidCanvas 重试。', '收藏的帖子', '最近使用的模板', '浏览模板'
      ],
      choices: [
        ['创建我的国家', '从一个名字与点子开始'], ['撰写一篇文章', '记录设定、历史和故事'], ['创建历史时间线', '将事件按时间整理'], ['制作数据图表', '把数据变成图表'],
        ['使用创作模板', '从现成示例开始'], ['导入已有资料', '把笔记带入 FluidCanvas'], ['浏览百科', '阅读其他世界的资料'], ['探索社区', '认识其他创作者']
      ]
    },
    'zh-Hant': {
      copy: [
        '你的世界，由你創造。', '創造屬於你的虛構國家。設計國旗與地圖，記錄歷史、文化、人物和故事，並與其他創作者分享你的世界。',
        '從一個簡單的想法開始，無需設計經驗或政治知識。', '搜尋百科', '搜尋世界和文章', '免費開始創作', '體驗 FluidCanvas', '探索作品', '開啟範例畫布',
        'FluidCanvas 畫布中的星港聯邦國旗、地圖與歷史', 'FluidCanvas 官方範例', '你的創作工作臺', '開始一份新作品，或繼續上次的創作。', '自訂首頁',
        '新增文章', '建立世界', '使用範本', '今天想做什麼？', '我的作品', '我的草稿', '正在載入你的作品…', '創作你的第一份作品',
        '從國旗、首都或任何小點子開始，把它放到畫布上的一張卡片裡。', '五分鐘快速入門', '我的收藏與範本', '看看一個世界能做成什麼樣', '瀏覽 MicroNationary',
        '什麼是虛構國家？', '就是你想像出來的國家。先畫一張地圖、設計一面旗幟，或寫下一個人的故事，再慢慢補上它的歷史與文化。',
        '怎麼做出第一個頁面？', '開啟 FluidCanvas，從卡片庫加入一張卡片，點選它直接寫字。接下來也可以試試加入國旗或時間軸。',
        '怎麼儲存和發佈？', '登入後，修改會自動儲存為草稿。先預覽，準備好公開分享時再點選發佈。',
        '探索社群', '檢視全部公告', '平台資訊', '平台動態與狀態', '關閉', '調整本裝置上首頁區塊的順序和顯示。', '恢復預設排列', '上移', '下移',
        '國家檔案', '歷史時間軸', '資料報告', '人物資料', '組織介紹', '自訂作品', '暫無可顯示的近期動態。', '草稿', '文章', '未命名',
        '繼續編輯', '暫時無法讀取作品，可進入 FluidCanvas 重試。', '收藏的貼文', '最近使用的範本', '瀏覽範本'
      ],
      choices: [
        ['建立我的國家', '從一個名字與點子開始'], ['撰寫一篇文章', '記錄設定、歷史和故事'], ['建立歷史時間軸', '將事件按時間整理'], ['製作資料圖表', '把資料變成圖表'],
        ['使用創作範本', '從現成範例開始'], ['匯入已有資料', '把筆記帶入 FluidCanvas'], ['瀏覽百科', '閱讀其他世界的資料'], ['探索社群', '認識其他創作者']
      ]
    },
    de: {
      copy: [
        'Deine Welt, deine Schöpfung.', 'Erschaffe eine fiktive Nation. Gestalte ihre Flagge und Karte, erzähle ihre Geschichte und teile die Welt mit anderen.',
        'Beginne mit einer Idee. Du brauchst keine Erfahrung mit Design oder Politik.', 'Enzyklopädie durchsuchen', 'Welten und Artikel suchen', 'Kostenlos loslegen', 'FluidCanvas ausprobieren',
        'Werke entdecken', 'Beispiel öffnen', 'FluidCanvas mit Flagge, Karte und Geschichte der Starharbor-Föderation', 'Offizielles FluidCanvas-Beispiel',
        'Dein kreativer Arbeitsbereich', 'Beginne etwas Neues oder arbeite an einem Projekt weiter.', 'Startseite anpassen', 'Neuer Artikel', 'Welt erstellen', 'Vorlage verwenden', 'Was möchtest du gestalten?',
        'Deine Projekte', 'Meine Entwürfe', 'Projekte werden geladen…', 'Erstelle dein erstes Werk', 'Beginne mit einer kleinen Idee, etwa einer Flagge oder Hauptstadt. Lege dafür eine Karte an.',
        'Schnelleinstieg in fünf Minuten', 'Deine Sammlung', 'Entdecke, was aus einer Welt werden kann', 'MicroNationary besuchen', 'Was ist eine fiktive Nation?',
        'Ein Land, das du dir ausdenkst. Beginne mit einer Karte, einer Flagge oder einer Figur und gestalte dann Geschichte und Kultur.', 'Wie erstelle ich meine erste Seite?',
        'Öffne FluidCanvas und füge aus der Bibliothek eine Karte hinzu. Schreibe direkt darauf und probiere danach eine Flagge oder eine Zeitleiste.',
        'Wie speichere und veröffentliche ich?', 'Melde dich an, damit der Entwurf automatisch gespeichert wird. Prüfe die Vorschau und wähle Veröffentlichen, sobald du bereit bist.',
        'Community entdecken', 'Alle Ankündigungen', 'Plattforminformationen', 'Plattformaktivität und -status', 'Schließen', 'Blende Abschnitte auf diesem Gerät ein oder aus oder ändere ihre Reihenfolge.',
        'Standardanordnung wiederherstellen', 'Nach oben', 'Nach unten', 'Länderprofil', 'Historische Zeitleiste', 'Datenbericht', 'Figurenprofil', 'Organisationsprofil', 'Eigenes Projekt',
        'Keine neuen Aktivitäten.', 'Entwurf', 'Artikel', 'Ohne Titel', 'Bearbeitung fortsetzen', 'Projekte konnten nicht geladen werden. Versuche es in FluidCanvas erneut.', 'Gespeicherter Beitrag',
        'Kürzlich verwendete Vorlage', 'Vorlagen ansehen'
      ],
      choices: [
        ['Meine Nation erstellen', 'Beginne mit einem Namen und einer Idee'], ['Artikel schreiben', 'Erzähle eine Geschichte oder beschreibe eine Idee'], ['Zeitleiste erstellen', 'Ordne Ereignisse chronologisch'], ['Diagramm erstellen', 'Mache Zahlen sichtbar'],
        ['Vorlage verwenden', 'Beginne mit einem Beispiel'], ['Material importieren', 'Übertrage deine Notizen in FluidCanvas'], ['Enzyklopädie erkunden', 'Lies über andere Welten'], ['Community entdecken', 'Lerne andere Kreative kennen']
      ]
    },
    ru: {
      copy: [
        'Твой мир. Твоё творение.', 'Создай вымышленную страну. Нарисуй её флаг и карту, расскажи её историю и поделись миром с другими авторами.',
        'Достаточно одной идеи. Опыт в дизайне или политике не нужен.', 'Поиск по энциклопедии', 'Поиск миров и статей', 'Начать бесплатно', 'Попробовать FluidCanvas',
        'Посмотреть работы', 'Открыть пример', 'Холст FluidCanvas с флагом, картой и историей Федерации Стархарбор', 'Официальный пример FluidCanvas',
        'Твоя творческая студия', 'Начни новый проект или продолжи работу над прежним.', 'Настроить главную', 'Новая статья', 'Создать мир', 'Использовать шаблон', 'Что хочешь создать?',
        'Твои проекты', 'Мои черновики', 'Загрузка проектов…', 'Создай первую работу', 'Начни с простой идеи, например флага или столицы, и добавь её на карточку.',
        'Быстрый старт за пять минут', 'Твоя коллекция', 'Посмотри, каким может стать мир', 'Открыть MicroNationary', 'Что такое вымышленная страна?',
        'Это страна, которую ты придумал. Начни с карты, флага или истории персонажа, а затем добавь историю и культуру.', 'Как создать первую страницу?',
        'Открой FluidCanvas, добавь карточку из библиотеки и пиши прямо на ней. Затем попробуй добавить флаг или хронологию.', 'Как сохранять и публиковать?',
        'Войди, чтобы автоматически сохранять черновик. Открой предпросмотр и нажми «Опубликовать», когда будешь готов поделиться.',
        'Открыть сообщество', 'Все объявления', 'О платформе', 'Активность и статус платформы', 'Закрыть', 'Показывай, скрывай и переставляй разделы на этом устройстве.',
        'Вернуть порядок по умолчанию', 'Вверх', 'Вниз', 'Профиль страны', 'Историческая хронология', 'Отчёт с данными', 'Профиль персонажа', 'Профиль организации', 'Свой проект',
        'Нет недавних событий.', 'Черновик', 'Статья', 'Без названия', 'Продолжить редактирование', 'Не удалось загрузить проекты. Попробуй снова в FluidCanvas.',
        'Сохранённая запись', 'Недавно использованный шаблон', 'Смотреть шаблоны'
      ],
      choices: [
        ['Создать мою страну', 'Начни с названия и идеи'], ['Написать статью', 'Расскажи историю или опиши идею'], ['Создать хронологию', 'Упорядочь события по времени'], ['Сделать диаграмму', 'Покажи данные наглядно'],
        ['Использовать шаблон', 'Начни с примера'], ['Импортировать материалы', 'Перенеси заметки в FluidCanvas'], ['Открыть энциклопедию', 'Почитай о других мирах'], ['Открыть сообщество', 'Познакомься с другими авторами']
      ]
    },
    ms: {
      copy: [
        'Dunia anda, ciptaan anda.', 'Cipta sebuah negara fiksyen. Reka bendera dan petanya, ceritakan sejarahnya dan kongsikan dunia anda dengan pencipta lain.',
        'Mulakan dengan apa sahaja idea. Pengalaman reka bentuk atau pengetahuan politik tidak diperlukan.', 'Cari dalam ensiklopedia', 'Cari dunia dan artikel', 'Mula mencipta secara percuma', 'Cuba FluidCanvas',
        'Terokai karya', 'Buka kanvas contoh', 'Kanvas FluidCanvas dengan bendera, peta dan sejarah Persekutuan Starharbor', 'Contoh rasmi FluidCanvas',
        'Ruang kerja kreatif anda', 'Mulakan karya baharu atau sambung kerja anda.', 'Suaikan halaman utama', 'Artikel baharu', 'Cipta dunia', 'Guna templat', 'Apakah yang ingin anda cipta?',
        'Projek anda', 'Draf saya', 'Memuatkan projek anda…', 'Cipta karya pertama anda', 'Pilih idea ringkas seperti bendera atau ibu negara. Letakkannya pada halaman menggunakan kad.',
        'Panduan pantas lima minit', 'Koleksi anda', 'Lihat apa yang boleh dihasilkan daripada sebuah dunia', 'Lawati MicroNationary', 'Apakah negara fiksyen?',
        'Negara yang anda reka. Bina dunia anda dengan peta, bendera atau kisah seseorang, kemudian tambah sejarah dan budaya.', 'Bagaimana saya mencipta halaman pertama?',
        'Buka FluidCanvas, tambah kad daripada pustaka dan tulis terus padanya. Cuba tambah bendera atau garis masa selepas itu.', 'Bagaimana saya menyimpan dan menerbitkan?',
        'Log masuk untuk menyimpan draf secara automatik. Lihat pratonton dan pilih Terbitkan apabila sedia berkongsi.', 'Terokai komuniti', 'Semua pengumuman', 'Maklumat platform', 'Aktiviti dan status platform',
        'Tutup', 'Papar, sembunyi atau ubah kedudukan bahagian pada peranti ini.', 'Pulihkan susun atur lalai', 'Alih ke atas', 'Alih ke bawah',
        'Profil negara', 'Garis masa sejarah', 'Laporan data', 'Profil watak', 'Profil organisasi', 'Projek tersuai', 'Tiada aktiviti terkini untuk dipaparkan.',
        'Draf', 'Artikel', 'Tanpa tajuk', 'Sambung menyunting', 'Projek anda tidak dapat dimuatkan. Cuba semula melalui FluidCanvas.', 'Siaran yang disimpan', 'Templat yang baru digunakan', 'Layari templat'
      ],
      choices: [
        ['Cipta negara saya', 'Bermula dengan nama dan idea'], ['Tulis artikel', 'Ceritakan kisah, idea atau sejarah'], ['Cipta garis masa', 'Susun peristiwa mengikut masa'], ['Bina carta', 'Paparkan data dengan jelas'],
        ['Guna templat', 'Bermula dengan contoh'], ['Import bahan', 'Bawa nota anda ke FluidCanvas'], ['Layari ensiklopedia', 'Baca tentang dunia lain'], ['Terokai komuniti', 'Temui pencipta lain']
      ]
    },
    th: {
      copy: [
        'โลกของคุณ คุณสร้างเองได้', 'สร้างประเทศสมมติ ออกแบบธงและแผนที่ บอกเล่าประวัติศาสตร์ แล้วแบ่งปันโลกของคุณกับนักสร้างสรรค์คนอื่น',
        'เริ่มจากไอเดียอะไรก็ได้ ไม่ต้องมีประสบการณ์ออกแบบหรือความรู้การเมือง', 'ค้นหาในสารานุกรม', 'ค้นหาโลกและบทความ', 'เริ่มสร้างฟรี', 'ลองใช้ FluidCanvas',
        'สำรวจผลงาน', 'เปิดแคนวาสตัวอย่าง', 'แคนวาส FluidCanvas ที่มีธง แผนที่ และประวัติศาสตร์ของสหพันธรัฐสตาร์ฮาร์เบอร์', 'ตัวอย่างอย่างเป็นทางการของ FluidCanvas',
        'พื้นที่สร้างสรรค์ของคุณ', 'เริ่มผลงานใหม่หรือทำงานเดิมต่อ', 'ปรับแต่งหน้าหลัก', 'บทความใหม่', 'สร้างโลก', 'ใช้เทมเพลต', 'วันนี้อยากสร้างอะไร?',
        'โปรเจกต์ของคุณ', 'ฉบับร่างของฉัน', 'กำลังโหลดโปรเจกต์…', 'สร้างผลงานชิ้นแรก', 'เลือกไอเดียง่าย ๆ เช่น ธงหรือเมืองหลวง แล้ววางลงในการ์ดบนหน้า',
        'เริ่มต้นในห้านาที', 'คอลเลกชันของคุณ', 'ดูว่าโลกหนึ่งสร้างอะไรได้บ้าง', 'ไปที่ MicroNationary', 'ประเทศสมมติคืออะไร?',
        'คือประเทศที่คุณแต่งขึ้น เริ่มจากแผนที่ ธง หรือเรื่องราวของตัวละคร แล้วค่อยเติมประวัติศาสตร์และวัฒนธรรม', 'สร้างหน้าแรกอย่างไร?',
        'เปิด FluidCanvas เพิ่มการ์ดจากคลังแล้วเขียนลงบนการ์ดได้เลย จากนั้นลองเพิ่มธงหรือเส้นเวลา', 'บันทึกและเผยแพร่อย่างไร?',
        'เข้าสู่ระบบเพื่อให้ระบบบันทึกฉบับร่างอัตโนมัติ ดูตัวอย่างก่อน แล้วเลือกเผยแพร่เมื่อพร้อมแชร์', 'สำรวจชุมชน', 'ประกาศทั้งหมด', 'ข้อมูลแพลตฟอร์ม', 'กิจกรรมและสถานะแพลตฟอร์ม',
        'ปิด', 'แสดง ซ่อน หรือย้ายส่วนต่าง ๆ บนอุปกรณ์นี้', 'คืนค่าเค้าโครงเริ่มต้น', 'ย้ายขึ้น', 'ย้ายลง', 'ข้อมูลประเทศ', 'เส้นเวลาประวัติศาสตร์', 'รายงานข้อมูล', 'ข้อมูลตัวละคร',
        'ข้อมูลองค์กร', 'โปรเจกต์แบบกำหนดเอง', 'ไม่มีกิจกรรมล่าสุด', 'ฉบับร่าง', 'บทความ', 'ไม่มีชื่อ', 'แก้ไขต่อ', 'โหลดโปรเจกต์ไม่ได้ ลองใหม่ใน FluidCanvas', 'โพสต์ที่บันทึก',
        'เทมเพลตที่เพิ่งใช้', 'ดูเทมเพลต'
      ],
      choices: [
        ['สร้างประเทศของฉัน', 'เริ่มจากชื่อและไอเดีย'], ['เขียนบทความ', 'บอกเล่าเรื่องราว ไอเดีย หรือประวัติศาสตร์'], ['สร้างเส้นเวลา', 'เรียงเหตุการณ์ตามเวลา'], ['สร้างแผนภูมิ', 'แสดงตัวเลขให้เห็นภาพ'],
        ['ใช้เทมเพลต', 'เริ่มจากตัวอย่าง'], ['นำเข้าข้อมูล', 'นำบันทึกเข้าสู่ FluidCanvas'], ['ดูสารานุกรม', 'อ่านเรื่องราวของโลกอื่น'], ['สำรวจชุมชน', 'พบกับนักสร้างสรรค์คนอื่น']
      ]
    },
    vi: {
      copy: [
        'Thế giới của bạn, do bạn tạo nên.', 'Tạo một quốc gia hư cấu. Thiết kế quốc kỳ và bản đồ, kể lại lịch sử và chia sẻ thế giới với những người sáng tạo khác.',
        'Bắt đầu bằng bất kỳ ý tưởng nào. Bạn không cần có kinh nghiệm thiết kế hay kiến thức chính trị.', 'Tìm trong bách khoa toàn thư', 'Tìm thế giới và bài viết', 'Bắt đầu sáng tạo miễn phí', 'Thử FluidCanvas',
        'Khám phá tác phẩm', 'Mở khung vẽ mẫu', 'Khung vẽ FluidCanvas có quốc kỳ, bản đồ và lịch sử của Liên bang Starharbor', 'Ví dụ chính thức của FluidCanvas',
        'Không gian sáng tạo của bạn', 'Bắt đầu tác phẩm mới hoặc tiếp tục công việc trước đó.', 'Tùy chỉnh trang chủ', 'Bài viết mới', 'Tạo thế giới', 'Dùng mẫu', 'Hôm nay bạn muốn tạo gì?',
        'Dự án của bạn', 'Bản nháp của tôi', 'Đang tải dự án…', 'Tạo tác phẩm đầu tiên', 'Chọn một ý tưởng nhỏ, chẳng hạn lá cờ hoặc thủ đô, rồi đặt nó lên một thẻ trên trang.',
        'Bắt đầu nhanh trong năm phút', 'Bộ sưu tập của bạn', 'Khám phá khả năng của một thế giới', 'Ghé MicroNationary', 'Quốc gia hư cấu là gì?',
        'Là một đất nước do bạn tưởng tượng. Hãy bắt đầu với bản đồ, lá cờ hoặc câu chuyện của một nhân vật rồi bổ sung lịch sử và văn hóa.', 'Tạo trang đầu tiên như thế nào?',
        'Mở FluidCanvas, thêm một thẻ từ thư viện và viết ngay trên thẻ. Sau đó thử thêm quốc kỳ hoặc dòng thời gian.', 'Lưu và xuất bản như thế nào?',
        'Đăng nhập để tự động lưu bản nháp. Xem trước rồi chọn Xuất bản khi đã sẵn sàng chia sẻ.', 'Khám phá cộng đồng', 'Tất cả thông báo', 'Thông tin nền tảng', 'Hoạt động và trạng thái nền tảng',
        'Đóng', 'Hiện, ẩn hoặc sắp xếp các mục trên thiết bị này.', 'Khôi phục bố cục mặc định', 'Chuyển lên', 'Chuyển xuống', 'Hồ sơ quốc gia', 'Dòng thời gian lịch sử', 'Báo cáo dữ liệu',
        'Hồ sơ nhân vật', 'Hồ sơ tổ chức', 'Dự án tùy chỉnh', 'Không có hoạt động gần đây.', 'Bản nháp', 'Bài viết', 'Chưa có tiêu đề', 'Tiếp tục chỉnh sửa', 'Không tải được dự án. Hãy thử lại trong FluidCanvas.',
        'Bài đăng đã lưu', 'Mẫu dùng gần đây', 'Duyệt mẫu'
      ],
      choices: [
        ['Tạo quốc gia của tôi', 'Bắt đầu bằng một cái tên và ý tưởng'], ['Viết bài', 'Kể câu chuyện, ý tưởng hoặc lịch sử'], ['Tạo dòng thời gian', 'Sắp xếp các sự kiện theo thứ tự'], ['Làm biểu đồ', 'Trực quan hóa dữ liệu'],
        ['Dùng mẫu', 'Bắt đầu từ một ví dụ'], ['Nhập tài liệu', 'Đưa ghi chú vào FluidCanvas'], ['Duyệt bách khoa toàn thư', 'Đọc về những thế giới khác'], ['Khám phá cộng đồng', 'Gặp những người sáng tạo khác']
      ]
    },
    id: {
      copy: [
        'Duniamu, karyamu.', 'Ciptakan negara fiksi. Rancang bendera dan petanya, ceritakan sejarahnya, lalu bagikan duniamu kepada kreator lain.',
        'Mulailah dengan ide apa saja. Pengalaman desain atau pengetahuan politik tidak diperlukan.', 'Cari dalam ensiklopedia', 'Cari dunia dan artikel', 'Mulai berkarya gratis', 'Coba FluidCanvas',
        'Jelajahi karya', 'Buka kanvas contoh', 'Kanvas FluidCanvas dengan bendera, peta, dan sejarah Federasi Starharbor', 'Contoh resmi FluidCanvas',
        'Ruang kerja kreatifmu', 'Mulai karya baru atau lanjutkan pekerjaan terakhir.', 'Sesuaikan beranda', 'Artikel baru', 'Buat dunia', 'Pakai templat', 'Apa yang ingin kamu buat?',
        'Proyekmu', 'Draf saya', 'Memuat proyekmu…', 'Buat karya pertamamu', 'Pilih ide kecil, seperti bendera atau ibu kota, lalu tempatkan pada halaman menggunakan kartu.',
        'Panduan lima menit', 'Koleksimu', 'Lihat bentuk yang bisa kamu berikan pada sebuah dunia', 'Kunjungi MicroNationary', 'Apa itu negara fiksi?',
        'Negara yang kamu ciptakan. Mulai dengan peta, bendera, atau kisah seseorang, lalu tambahkan sejarah dan budayanya.', 'Bagaimana cara membuat halaman pertama?',
        'Buka FluidCanvas, tambahkan kartu dari pustaka, dan tulis langsung di sana. Setelah itu, coba tambahkan bendera atau lini masa.', 'Bagaimana cara menyimpan dan menerbitkan?',
        'Masuk untuk menyimpan draf secara otomatis. Lihat pratinjau lalu pilih Terbitkan saat siap berbagi.', 'Jelajahi komunitas', 'Semua pengumuman', 'Informasi platform', 'Aktivitas dan status platform',
        'Tutup', 'Tampilkan, sembunyikan, atau pindahkan bagian di perangkat ini.', 'Pulihkan tata letak bawaan', 'Pindahkan ke atas', 'Pindahkan ke bawah', 'Profil negara', 'Lini masa sejarah', 'Laporan data',
        'Profil tokoh', 'Profil organisasi', 'Proyek khusus', 'Tidak ada aktivitas terbaru.', 'Draf', 'Artikel', 'Tanpa judul', 'Lanjutkan mengedit', 'Proyek tidak dapat dimuat. Coba lagi melalui FluidCanvas.',
        'Kiriman tersimpan', 'Templat yang baru digunakan', 'Jelajahi templat'
      ],
      choices: [
        ['Buat negara saya', 'Awali dengan nama dan ide'], ['Tulis artikel', 'Ceritakan sejarah, kisah atau ide'], ['Buat lini masa', 'Urutkan peristiwa berdasarkan waktu'], ['Buat diagram', 'Tampilkan data secara visual'],
        ['Pakai templat', 'Mulai dari contoh'], ['Impor bahan', 'Masukkan catatan ke FluidCanvas'], ['Jelajahi ensiklopedia', 'Baca tentang dunia lain'], ['Jelajahi komunitas', 'Temukan kreator lain']
      ]
    },
    fr: {
      copy: [
        'Ton monde, ta création.', 'Crée une nation fictive. Dessine son drapeau et sa carte, raconte son histoire et partage ton monde avec d’autres créateurs.',
        'Une idée suffit. Aucune expérience en design ou en politique requise.', 'Rechercher dans l’encyclopédie', 'Rechercher des mondes et des articles', 'Créer gratuitement', 'Essayer FluidCanvas',
        'Découvrir les créations', 'Ouvrir l’exemple', 'Canevas FluidCanvas avec le drapeau, la carte et l’histoire de la Fédération de Starharbor', 'Exemple officiel FluidCanvas',
        'Ton espace de création', 'Lance un nouveau projet ou reprends le dernier.', 'Personnaliser l’accueil', 'Nouvel article', 'Créer un monde', 'Utiliser un modèle', 'Que veux-tu créer ?',
        'Tes projets', 'Mes brouillons', 'Chargement de tes projets…', 'Crée ta première œuvre', 'Choisis une idée simple, comme un drapeau ou une capitale, et place-la sur une carte.',
        'Prise en main en cinq minutes', 'Ta collection', 'Découvre ce que ton monde peut devenir', 'Visiter MicroNationary', 'Qu’est-ce qu’une nation fictive ?',
        'Un pays que tu inventes. Commence par une carte, un drapeau ou le récit d’un personnage, puis ajoute son histoire et sa culture.', 'Comment créer ma première page ?',
        'Ouvre FluidCanvas, ajoute une carte depuis la bibliothèque et écris dessus. Essaie ensuite d’ajouter un drapeau ou une chronologie.', 'Comment enregistrer et publier ?',
        'Connecte-toi pour enregistrer automatiquement un brouillon. Affiche l’aperçu, puis choisis Publier quand tu es prêt à partager.', 'Découvrir la communauté', 'Toutes les annonces', 'Informations de la plateforme',
        'Activité et état de la plateforme', 'Fermer', 'Affiche, masque ou déplace les sections sur cet appareil.', 'Rétablir la disposition par défaut', 'Monter', 'Descendre',
        'Fiche de nation', 'Chronologie historique', 'Rapport de données', 'Fiche de personnage', 'Fiche d’organisation', 'Projet personnalisé', 'Aucune activité récente.',
        'Brouillon', 'Article', 'Sans titre', 'Continuer à modifier', 'Impossible de charger tes projets. Réessaie depuis FluidCanvas.', 'Publication enregistrée', 'Modèle utilisé récemment', 'Parcourir les modèles'
      ],
      choices: [
        ['Créer ma nation', 'Commence par un nom et une idée'], ['Rédiger un article', 'Raconte une histoire ou présente une idée'], ['Créer une chronologie', 'Place les événements dans l’ordre'], ['Créer un graphique', 'Visualise tes chiffres'],
        ['Utiliser un modèle', 'Pars d’un exemple'], ['Importer des ressources', 'Apporte tes notes dans FluidCanvas'], ['Parcourir l’encyclopédie', 'Lis des articles sur d’autres mondes'], ['Découvrir la communauté', 'Rencontre d’autres créateurs']
      ]
    },
    es: {
      copy: [
        'Tu mundo, tu creación.', 'Crea una nación ficticia. Diseña su bandera y su mapa, relata su historia y comparte tu mundo con otros creadores.',
        'Empieza con cualquier idea. No necesitas experiencia en diseño ni conocimientos de política.', 'Buscar en la enciclopedia', 'Buscar mundos y artículos', 'Empieza a crear gratis', 'Prueba FluidCanvas',
        'Explora las obras', 'Abrir el lienzo de ejemplo', 'Lienzo de FluidCanvas con la bandera, el mapa y la historia de la Federación de Starharbor', 'Ejemplo oficial de FluidCanvas',
        'Tu espacio creativo', 'Empieza algo nuevo o retoma un proyecto.', 'Personalizar inicio', 'Nuevo artículo', 'Crear un mundo', 'Usar una plantilla', '¿Qué quieres crear?',
        'Tus proyectos', 'Mis borradores', 'Cargando tus proyectos…', 'Crea tu primera obra', 'Elige una idea pequeña, como una bandera o una capital. Ponla en una tarjeta.',
        'Empieza en cinco minutos', 'Tu colección', 'Mira lo que puede llegar a ser un mundo', 'Visitar MicroNationary', '¿Qué es una nación ficticia?',
        'Un país que tú inventas. Puedes empezar con un mapa, una bandera o la historia de un personaje y añadir después su historia y su cultura.', '¿Cómo creo mi primera página?',
        'Abre FluidCanvas, añade una tarjeta de la biblioteca y escribe directamente en ella. Después, prueba con una bandera o una cronología.', '¿Cómo guardo y publico?',
        'Inicia sesión para guardar el borrador automáticamente. Usa la vista previa y selecciona Publicar cuando quieras compartirlo.', 'Explorar la comunidad', 'Todos los anuncios', 'Información de la plataforma',
        'Actividad y estado de la plataforma', 'Cerrar', 'Muestra, oculta o mueve secciones en este dispositivo.', 'Restaurar orden predeterminado', 'Subir', 'Bajar',
        'Perfil de nación', 'Cronología histórica', 'Informe de datos', 'Perfil de personaje', 'Perfil de organización', 'Proyecto personalizado', 'No hay actividad reciente.',
        'Borrador', 'Artículo', 'Sin título', 'Continuar la edición', 'No se pudieron cargar tus proyectos. Inténtalo de nuevo en FluidCanvas.', 'Publicación guardada', 'Plantilla utilizada recientemente', 'Ver plantillas'
      ],
      choices: [
        ['Crear mi nación', 'Empieza con un nombre y una idea'], ['Escribir un artículo', 'Cuenta una historia o explica una idea'], ['Crear una cronología', 'Ordena los sucesos por fecha'], ['Crear un gráfico', 'Da forma a tus datos'],
        ['Usar una plantilla', 'Empieza a partir de un ejemplo'], ['Importar materiales', 'Lleva tus notas a FluidCanvas'], ['Explorar la enciclopedia', 'Lee sobre otros mundos'], ['Explorar la comunidad', 'Conoce a otros creadores']
      ]
    },
    pt: {
      copy: [
        'O teu mundo, a tua criação.', 'Cria uma nação fictícia. Desenha a sua bandeira e o seu mapa, conta a sua história e partilha o teu mundo com outros criadores.',
        'Começa com qualquer ideia. Não precisas de experiência em design nem de conhecimentos de política.', 'Pesquisar na enciclopédia', 'Pesquisar mundos e artigos', 'Começar a criar gratuitamente', 'Experimentar FluidCanvas',
        'Explorar criações', 'Abrir a tela de exemplo', 'Tela do FluidCanvas com a bandeira, o mapa e a história da Federação de Starharbor', 'Exemplo oficial do FluidCanvas',
        'O teu espaço criativo', 'Começa algo novo ou retoma o teu trabalho.', 'Personalizar início', 'Novo artigo', 'Criar um mundo', 'Usar um modelo', 'O que queres criar?',
        'Os teus projetos', 'Os meus rascunhos', 'A carregar projetos…', 'Cria a tua primeira obra', 'Escolhe uma ideia simples, como uma bandeira ou uma capital, e coloca-a num cartão.',
        'Começa em cinco minutos', 'A tua coleção', 'Descobre o que um mundo pode vir a ser', 'Visitar MicroNationary', 'O que é uma nação fictícia?',
        'É um país inventado por ti. Começa com um mapa, uma bandeira ou a história de alguém e adiciona depois a sua cultura e história.', 'Como crio a minha primeira página?',
        'Abre FluidCanvas, adiciona um cartão da biblioteca e escreve diretamente nele. Depois experimenta adicionar uma bandeira ou uma cronologia.', 'Como guardo e publico?',
        'Inicia sessão para guardar o rascunho automaticamente. Vê a pré-visualização e escolhe Publicar quando quiseres partilhar.', 'Explorar a comunidade', 'Todos os anúncios', 'Informações da plataforma',
        'Atividade e estado da plataforma', 'Fechar', 'Mostra, oculta ou move secções neste dispositivo.', 'Repor disposição predefinida', 'Subir', 'Descer',
        'Perfil de nação', 'Cronologia histórica', 'Relatório de dados', 'Perfil de personagem', 'Perfil de organização', 'Projeto personalizado', 'Sem atividade recente.',
        'Rascunho', 'Artigo', 'Sem título', 'Continuar a editar', 'Não foi possível carregar os teus projetos. Tenta novamente em FluidCanvas.', 'Publicação guardada', 'Modelo usado recentemente', 'Ver modelos'
      ],
      choices: [
        ['Criar a minha nação', 'Começa com um nome e uma ideia'], ['Escrever um artigo', 'Conta uma história ou explica uma ideia'], ['Criar uma cronologia', 'Organiza os eventos por data'], ['Criar um gráfico', 'Dá forma aos teus dados'],
        ['Usar um modelo', 'Começa com um exemplo'], ['Importar materiais', 'Leva as tuas notas para FluidCanvas'], ['Explorar a enciclopédia', 'Lê sobre outros mundos'], ['Explorar a comunidade', 'Conhece outros criadores']
      ]
    }
  };
  const emptyProjects = {
    en: 'No articles or drafts yet.', zh: '还没有文章或草稿。', 'zh-Hant': '還沒有文章或草稿。', de: 'Noch keine Artikel oder Entwürfe.',
    ru: 'Пока нет статей или черновиков.', ms: 'Belum ada artikel atau draf.', th: 'ยังไม่มีบทความหรือฉบับร่าง', vi: 'Chưa có bài viết hoặc bản nháp.',
    id: 'Belum ada artikel atau draf.', fr: 'Aucun article ni brouillon pour le moment.', es: 'Todavía no hay artículos ni borradores.', pt: 'Ainda não há artigos nem rascunhos.'
  };
  for (const [locale, { copy, choices }] of Object.entries(locales)) {
    const dictionary = Object.fromEntries(keys.map((key, index) => ['home.' + key, copy[index]]));
    dictionary['home.emptyProjects'] = emptyProjects[locale];
    for (const [index, key] of choiceKeys.entries()) {
      [dictionary['home.choice.' + key], dictionary['home.choiceDesc.' + key]] = choices[index];
    }
    MN_I18N.add(locale, dictionary);
  }

  const tourKeys = 'welcome intro featureCreate featureWorks featureSearch navTitle navBody createTitle createBody searchTitle searchBody resumeTitle resumeBody guideTitle guideBody'.split(' ');
  const tour = {
    en: ['Welcome to M.NationWorld', 'Create fictional nations and explore the community from Home.', 'Find the tools to create and manage your projects', 'Browse activity, articles, and your worlds', 'Search the encyclopedia and find your notifications', 'Main navigation', 'Use the navigation to reach Home, Community, FluidCanvas, Messages, subscriptions, and Settings.', 'Start creating', 'Start with an article, a world, or a template. Try the example canvas first if you like.', 'Search the encyclopedia', 'Search by keyword to find worlds and articles. When signed in, open the bell for related activity.', 'Pick up where you left off', 'Open a draft from your recent projects, or use the examples and quick start to get going.', 'Quick start', 'Find out how to add your first card, save a draft, preview, and publish.'],
    zh: ['欢迎使用 M.NationWorld', '从首页开始创作虚构国家，浏览社区作品。', '找到创作和管理项目的工具', '查看动态、文章和你自己的世界', '搜索百科并查看通知', '全站导航', '从这里前往首页、社区、FluidCanvas、消息、订阅和设置。', '开始创作', '从一篇文章、一个世界或一份模板开始。也可以先打开示例画布体验。', '搜索百科', '输入关键词查找世界和文章。登录后可以点铃铛查看相关动态。', '继续创作', '从最近编辑区直接打开草稿，也可以查看示例和快速入门。', '快速入门', '查看如何添加第一张卡片、保存草稿、预览和发布。'],
    'zh-Hant': ['歡迎使用 M.NationWorld', '從首頁開始創作虛構國家，瀏覽社群作品。', '找到創作和管理專案的工具', '查看動態、文章和你自己的世界', '搜尋百科並查看通知', '全站導覽', '從這裡前往首頁、社群、FluidCanvas、訊息、訂閱和設定。', '開始創作', '從一篇文章、一個世界或一份範本開始。也可以先開啟示例畫布體驗。', '搜尋百科', '輸入關鍵字搜尋世界和文章。登入後可以點鈴鐺查看相關動態。', '繼續創作', '從最近編輯區直接開啟草稿，也可以查看示例和快速入門。', '快速入門', '查看如何新增第一張卡片、儲存草稿、預覽和發布。'],
    de: ['Willkommen bei M.NationWorld', 'Erfinde Nationen und entdecke auf der Startseite die Werke der Community.', 'Werkzeuge zum Erstellen und Verwalten deiner Projekte finden', 'Aktivitäten, Artikel und eigene Welten ansehen', 'Die Enzyklopädie durchsuchen und Benachrichtigungen finden', 'Hauptnavigation', 'Hier erreichst du die Startseite, die Community, FluidCanvas, Nachrichten, Abos und Einstellungen.', 'Kreativ werden', 'Beginne mit einem Artikel, einer Welt oder einer Vorlage. Du kannst zuerst die Beispielseite ausprobieren.', 'Enzyklopädie durchsuchen', 'Suche mit Stichwörtern nach Welten und Artikeln. Nach der Anmeldung zeigt dir die Glocke passende Aktivitäten.', 'Weiterarbeiten', 'Öffne einen Entwurf aus deinen letzten Projekten oder nutze die Beispiele und den Schnelleinstieg.', 'Schnelleinstieg', 'Hier erfährst du, wie du deine erste Karte hinzufügst, einen Entwurf speicherst, die Vorschau öffnest und veröffentlichst.'],
    ru: ['Добро пожаловать в M.NationWorld', 'Создавайте вымышленные государства и знакомьтесь с сообществом с главной страницы.', 'Найдите инструменты для создания проектов и управления ими', 'Просматривайте события, статьи и свои миры', 'Ищите в энциклопедии и проверяйте уведомления', 'Главное меню', 'Через меню можно открыть главную страницу, сообщество, FluidCanvas, сообщения, подписки и настройки.', 'Начните создавать', 'Начните со статьи, мира или шаблона. Можно сначала попробовать холст с примером.', 'Поиск в энциклопедии', 'Ищите миры и статьи по ключевым словам. После входа нажмите на колокольчик, чтобы увидеть связанные события.', 'Продолжите работу', 'Откройте черновик из недавних проектов или воспользуйтесь примерами и кратким руководством.', 'Быстрый старт', 'Узнайте, как добавить первую карточку, сохранить черновик, открыть предпросмотр и опубликовать работу.'],
    ms: ['Selamat datang ke M.NationWorld', 'Cipta negara fiksyen dan terokai komuniti dari laman utama.', 'Cari alat untuk mencipta dan mengurus projek', 'Lihat aktiviti, artikel dan dunia anda', 'Cari dalam ensiklopedia dan semak pemberitahuan', 'Navigasi utama', 'Gunakan navigasi untuk ke Laman utama, Komuniti, FluidCanvas, Mesej, langganan dan Tetapan.', 'Mula mencipta', 'Mula dengan artikel, dunia atau templat. Anda juga boleh mencuba kanvas contoh dahulu.', 'Cari dalam ensiklopedia', 'Gunakan kata kunci untuk mencari dunia dan artikel. Selepas log masuk, ketik loceng untuk melihat aktiviti berkaitan.', 'Teruskan kerja anda', 'Buka draf daripada projek terkini atau gunakan contoh dan panduan ringkas.', 'Panduan ringkas', 'Ketahui cara menambah kad pertama, menyimpan draf, melihat pratonton dan menerbitkan.'],
    th: ['ยินดีต้อนรับสู่ M.NationWorld', 'สร้างประเทศสมมติและสำรวจชุมชนได้จากหน้าแรก', 'ค้นหาเครื่องมือสร้างและจัดการโครงการ', 'ดูกิจกรรม บทความ และโลกของคุณ', 'ค้นหาในสารานุกรมและดูการแจ้งเตือน', 'เมนูหลัก', 'ใช้เมนูเพื่อไปยังหน้าแรก ชุมชน FluidCanvas ข้อความ การสมัครสมาชิก และการตั้งค่า', 'เริ่มสร้างผลงาน', 'เริ่มจากบทความ โลก หรือเทมเพลต หรือทดลองใช้ผืนงานตัวอย่างก่อนก็ได้', 'ค้นหาในสารานุกรม', 'ค้นหาโลกและบทความด้วยคำสำคัญ เมื่อลงชื่อเข้าใช้แล้ว แตะกระดิ่งเพื่อดูกิจกรรมที่เกี่ยวข้อง', 'ทำงานต่อจากเดิม', 'เปิดฉบับร่างจากโครงการล่าสุด หรือดูตัวอย่างและคู่มือเริ่มต้น', 'คู่มือเริ่มต้น', 'ดูวิธีเพิ่มการ์ดใบแรก บันทึกฉบับร่าง ดูตัวอย่าง และเผยแพร่'],
    vi: ['Chào mừng đến với M.NationWorld', 'Tạo các quốc gia hư cấu và khám phá cộng đồng từ trang chủ.', 'Tìm công cụ để tạo và quản lý dự án', 'Xem hoạt động, bài viết và thế giới của bạn', 'Tìm trong bách khoa toàn thư và xem thông báo', 'Điều hướng chính', 'Dùng thanh điều hướng để đến Trang chủ, Cộng đồng, FluidCanvas, Tin nhắn, gói đăng ký và Cài đặt.', 'Bắt đầu sáng tạo', 'Bắt đầu với bài viết, thế giới hoặc mẫu. Bạn cũng có thể thử khung vẽ mẫu trước.', 'Tìm trong bách khoa toàn thư', 'Dùng từ khóa để tìm thế giới và bài viết. Sau khi đăng nhập, chọn biểu tượng chuông để xem hoạt động liên quan.', 'Tiếp tục công việc', 'Mở bản nháp từ các dự án gần đây hoặc tham khảo ví dụ và hướng dẫn nhanh.', 'Hướng dẫn nhanh', 'Xem cách thêm thẻ đầu tiên, lưu bản nháp, xem trước và xuất bản.'],
    id: ['Selamat datang di M.NationWorld', 'Buat negara fiksi dan jelajahi komunitas dari beranda.', 'Temukan alat untuk membuat dan mengelola proyek', 'Lihat aktivitas, artikel, dan dunia Anda', 'Telusuri ensiklopedia dan periksa notifikasi', 'Navigasi utama', 'Gunakan navigasi untuk membuka Beranda, Komunitas, FluidCanvas, Pesan, langganan, dan Pengaturan.', 'Mulai berkarya', 'Mulailah dengan artikel, dunia, atau templat. Anda dapat mencoba kanvas contoh terlebih dahulu.', 'Cari di ensiklopedia', 'Gunakan kata kunci untuk menemukan dunia dan artikel. Setelah masuk, ketuk lonceng untuk melihat aktivitas terkait.', 'Lanjutkan pekerjaan', 'Buka draf dari proyek terbaru atau gunakan contoh dan panduan singkat.', 'Panduan singkat', 'Pelajari cara menambah kartu pertama, menyimpan draf, melihat pratinjau, dan menerbitkan.'],
    fr: ['Bienvenue sur M.NationWorld', 'Créez des nations fictives et explorez la communauté depuis l’accueil.', 'Trouvez les outils pour créer et gérer vos projets', 'Consultez les activités, les articles et vos mondes', 'Parcourez l’encyclopédie et retrouvez vos notifications', 'Navigation principale', 'Accédez à l’accueil, à la communauté, à FluidCanvas, aux messages, aux abonnements et aux paramètres.', 'Commencer à créer', 'Commencez par un article, un monde ou un modèle. Vous pouvez d’abord essayer le canevas d’exemple.', 'Rechercher dans l’encyclopédie', 'Cherchez des mondes et des articles par mot-clé. Une fois connecté, ouvrez la cloche pour voir les activités associées.', 'Reprendre un projet', 'Ouvrez un brouillon dans vos projets récents ou consultez les exemples et le guide de démarrage.', 'Guide de démarrage', 'Découvrez comment ajouter votre première carte, enregistrer un brouillon, afficher l’aperçu et publier.'],
    es: ['Te damos la bienvenida a M.NationWorld', 'Crea naciones ficticias y explora la comunidad desde el inicio.', 'Encuentra las herramientas para crear y gestionar tus proyectos', 'Consulta la actividad, los artículos y tus mundos', 'Busca en la enciclopedia y revisa tus notificaciones', 'Navegación principal', 'Desde aquí puedes ir a Inicio, Comunidad, FluidCanvas, Mensajes, suscripciones y Ajustes.', 'Empezar a crear', 'Empieza con un artículo, un mundo o una plantilla. Si quieres, prueba primero el lienzo de ejemplo.', 'Buscar en la enciclopedia', 'Usa palabras clave para encontrar mundos y artículos. Al iniciar sesión, pulsa la campana para ver la actividad relacionada.', 'Retomar un proyecto', 'Abre un borrador desde tus proyectos recientes o consulta los ejemplos y la guía rápida.', 'Guía rápida', 'Aprende a añadir tu primera tarjeta, guardar un borrador, ver la vista previa y publicar.'],
    pt: ['Bem-vindo a M.NationWorld', 'Cria nações fictícias e explora a comunidade a partir da página inicial.', 'Encontra ferramentas para criar e gerir os teus projetos', 'Consulta atividades, artigos e os teus mundos', 'Pesquisa na enciclopédia e consulta as tuas notificações', 'Navegação principal', 'Usa a navegação para aceder ao início, à comunidade, ao FluidCanvas, às mensagens, às subscrições e às definições.', 'Começar a criar', 'Começa por um artigo, um mundo ou um modelo. Podes experimentar primeiro a tela de exemplo.', 'Pesquisar na enciclopédia', 'Usa palavras-chave para encontrar mundos e artigos. Depois de iniciar sessão, seleciona o sino para ver a atividade relacionada.', 'Retomar um projeto', 'Abre um rascunho nos projetos recentes ou consulta os exemplos e o guia rápido.', 'Guia rápido', 'Descobre como adicionar o primeiro cartão, guardar um rascunho, ver a pré-visualização e publicar.'],
  };
  for (const [locale, copy] of Object.entries(tour)) {
    MN_I18N.add(locale, Object.fromEntries(tourKeys.map((key, index) => ['home.tour.' + key, copy[index]])));
  }
})();
