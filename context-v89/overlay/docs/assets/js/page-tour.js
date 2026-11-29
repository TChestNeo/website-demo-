/* M.NationWorld first-open contextual page tours. No page may force content creation. */
(function () {
  'use strict';
  if (window.MNPageTour) return;

  var STORAGE_KEY = 'mn_page_tours_2026_11_17_v1';
  var PAGE_VERSION = 1;
  var MORPH_MS = 400;
  var root = null;
  var current = null;
  var index = 0;
  var previousFocus = null;
  var inerted = [];
  var remoteUser = null;
  var remoteAuthenticated = false;
  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var COPY = {
    zh: { pageGuide:'页面教学', later:'稍后', start:'开始教学', skip:'跳过', next:'下一步', done:'知道了', step:'{n}/{total}', locked:'你的当前方案尚未包含此功能。{tier} 或以上可解锁。', included:'你的 {tier} 方案已包含此功能。下面会说明完整用法。', genericTitle:'欢迎使用此页面', genericBody:'这里汇集了本页的主要功能。用一分钟认识常用入口，之后随时可以重新查看。', genericFeatures:['认识页面结构与主要入口','了解常用操作和注意事项','教学不会替你创建或提交任何内容'] },
    'zh-Hant': { pageGuide:'頁面教學', later:'稍後', start:'開始教學', skip:'跳過', next:'下一步', done:'知道了', step:'{n}/{total}', locked:'你目前的方案尚未包含此功能。{tier} 或以上可解鎖。', included:'你的 {tier} 方案已包含此功能。以下會說明完整用法。', genericTitle:'歡迎使用此頁面', genericBody:'這裡匯集本頁的主要功能。用一分鐘認識常用入口，之後可隨時重新查看。', genericFeatures:['認識頁面結構與主要入口','了解常用操作和注意事項','教學不會替你建立或提交任何內容'] },
    en: { pageGuide:'Page tour', later:'Later', start:'Start tour', skip:'Skip', next:'Next', done:'Got it', step:'{n}/{total}', locked:'Your current plan does not include this feature. Unlock it with {tier} or higher.', included:'Your {tier} plan includes this feature. The tour will show its full workflow.', genericTitle:'Welcome to this page', genericBody:'This page brings its main tools together. Take a minute to learn the key areas; you can replay the tour later.', genericFeatures:['Learn the page structure and key entry points','Understand common actions and safeguards','The tour never creates or submits content for you'] },
    de: { pageGuide:'Seitentour', later:'Später', start:'Tour starten', skip:'Überspringen', next:'Weiter', done:'Verstanden', step:'{n}/{total}', locked:'Dein aktueller Tarif enthält diese Funktion nicht. Ab {tier} verfügbar.', included:'Dein {tier}-Tarif enthält diese Funktion. Die Tour zeigt den vollständigen Ablauf.', genericTitle:'Willkommen auf dieser Seite', genericBody:'Hier findest du die wichtigsten Funktionen dieser Seite. Die kurze Tour erklärt die zentralen Bereiche.', genericFeatures:['Aufbau und wichtige Einstiege kennenlernen','Häufige Aktionen und Hinweise verstehen','Die Tour erstellt oder sendet keine Inhalte'] },
    ru: { pageGuide:'Обзор страницы', later:'Позже', start:'Начать', skip:'Пропустить', next:'Далее', done:'Понятно', step:'{n}/{total}', locked:'Эта функция не входит в ваш текущий тариф. Доступна с {tier}.', included:'Функция входит в тариф {tier}. Тур покажет полный процесс.', genericTitle:'Добро пожаловать', genericBody:'Здесь собраны основные функции страницы. Короткий тур покажет ключевые разделы.', genericFeatures:['Структура страницы и основные входы','Частые действия и подсказки','Тур ничего не создаёт и не отправляет'] },
    ms: { pageGuide:'Panduan halaman', later:'Kemudian', start:'Mulakan panduan', skip:'Langkau', next:'Seterusnya', done:'Faham', step:'{n}/{total}', locked:'Pelan semasa anda tidak merangkumi ciri ini. Buka dengan {tier} atau lebih tinggi.', included:'Pelan {tier} anda merangkumi ciri ini. Panduan akan menerangkan aliran penuh.', genericTitle:'Selamat datang ke halaman ini', genericBody:'Fungsi utama halaman ini dihimpunkan di sini. Ikuti panduan ringkas untuk mengenali bahagian penting.', genericFeatures:['Kenali struktur dan pintu masuk utama','Fahami tindakan lazim dan perhatian','Panduan tidak mencipta atau menghantar kandungan'] },
    th: { pageGuide:'แนะนำหน้า', later:'ไว้ภายหลัง', start:'เริ่มแนะนำ', skip:'ข้าม', next:'ถัดไป', done:'เข้าใจแล้ว', step:'{n}/{total}', locked:'แพ็กเกจปัจจุบันยังไม่มีฟีเจอร์นี้ ปลดล็อกด้วย {tier} ขึ้นไป', included:'แพ็กเกจ {tier} ของคุณมีฟีเจอร์นี้ บทแนะนำจะแสดงวิธีใช้ทั้งหมด', genericTitle:'ยินดีต้อนรับสู่หน้านี้', genericBody:'หน้านี้รวมเครื่องมือหลักไว้ด้วยกัน ใช้เวลาสั้น ๆ เพื่อทำความรู้จักส่วนสำคัญ', genericFeatures:['รู้จักโครงสร้างและทางเข้าหลัก','เข้าใจการใช้งานและข้อควรทราบ','บทแนะนำจะไม่สร้างหรือส่งเนื้อหาแทนคุณ'] },
    vi: { pageGuide:'Hướng dẫn trang', later:'Để sau', start:'Bắt đầu', skip:'Bỏ qua', next:'Tiếp', done:'Đã hiểu', step:'{n}/{total}', locked:'Gói hiện tại chưa có tính năng này. Mở khóa từ {tier} trở lên.', included:'Gói {tier} của bạn có tính năng này. Hướng dẫn sẽ trình bày đầy đủ cách dùng.', genericTitle:'Chào mừng đến trang này', genericBody:'Các công cụ chính của trang được tập hợp tại đây. Hãy dành một phút để xem các khu vực quan trọng.', genericFeatures:['Tìm hiểu cấu trúc và lối vào chính','Hiểu thao tác thường dùng và lưu ý','Hướng dẫn không tự tạo hoặc gửi nội dung'] },
    id: { pageGuide:'Tur halaman', later:'Nanti', start:'Mulai tur', skip:'Lewati', next:'Berikutnya', done:'Mengerti', step:'{n}/{total}', locked:'Paket saat ini belum mencakup fitur ini. Buka dengan {tier} atau lebih tinggi.', included:'Paket {tier} Anda mencakup fitur ini. Tur akan menjelaskan alur lengkap.', genericTitle:'Selamat datang di halaman ini', genericBody:'Fitur utama halaman ini tersedia di sini. Luangkan satu menit untuk mengenali area penting.', genericFeatures:['Kenali struktur dan pintu masuk utama','Pahami tindakan umum dan catatan','Tur tidak membuat atau mengirim konten'] },
    fr: { pageGuide:'Visite de la page', later:'Plus tard', start:'Commencer', skip:'Passer', next:'Suivant', done:'Compris', step:'{n}/{total}', locked:'Votre offre actuelle n’inclut pas cette fonction. Disponible avec {tier} ou plus.', included:'Votre offre {tier} inclut cette fonction. La visite présente le parcours complet.', genericTitle:'Bienvenue sur cette page', genericBody:'Les fonctions principales sont réunies ici. Prenez une minute pour découvrir les zones essentielles.', genericFeatures:['Découvrir la structure et les accès principaux','Comprendre les actions et précautions','La visite ne crée ni ne publie de contenu'] },
    es: { pageGuide:'Guía de la página', later:'Más tarde', start:'Iniciar guía', skip:'Omitir', next:'Siguiente', done:'Entendido', step:'{n}/{total}', locked:'Tu plan actual no incluye esta función. Se desbloquea con {tier} o superior.', included:'Tu plan {tier} incluye esta función. La guía mostrará el flujo completo.', genericTitle:'Bienvenido a esta página', genericBody:'Aquí se reúnen las funciones principales. Dedica un minuto a conocer las zonas clave.', genericFeatures:['Conoce la estructura y accesos principales','Comprende acciones y avisos habituales','La guía no crea ni envía contenido por ti'] },
    pt: { pageGuide:'Guia da página', later:'Mais tarde', start:'Iniciar guia', skip:'Pular', next:'Próximo', done:'Entendi', step:'{n}/{total}', locked:'Seu plano atual não inclui este recurso. Desbloqueie com {tier} ou superior.', included:'Seu plano {tier} inclui este recurso. O guia mostrará o fluxo completo.', genericTitle:'Bem-vindo a esta página', genericBody:'As principais funções estão reunidas aqui. Reserve um minuto para conhecer as áreas essenciais.', genericFeatures:['Conheça a estrutura e os acessos principais','Entenda ações comuns e cuidados','O guia não cria nem envia conteúdo por você'] }
  };

  var PAGES = {
    home: {
      version: 1,
      intro: {
        zh: ['欢迎使用 M.NationWorld','从首页进入你的微国家、创作、社区与消息。教学只介绍功能，不会强制你创建内容。',['快速找到创作与管理入口','查看动态、文章与自己的世界','搜索内容并处理平台通知']],
        'zh-Hant': ['歡迎使用 M.NationWorld','從首頁進入你的微國家、創作、社群與訊息。教學只介紹功能，不會強制建立內容。',['快速找到創作與管理入口','查看動態、文章與自己的世界','搜尋內容並處理平台通知']],
        en: ['Welcome to M.NationWorld','Use the home page to reach your micronations, creation tools, community, and messages. The tour explains; it never forces you to create.', ['Find creation and management entry points','Review activity, articles, and your worlds','Search content and handle notifications']]
      },
      steps: [
        { target:'#slati-sidebar', translation:'home.tour.nav', title:{zh:'全站导航',en:'Global navigation'}, body:{zh:'从这里前往首页、社区、FluidCanvas、消息、订阅和设置。移动端会对应到底部导航。',en:'Use this navigation to reach Home, Community, FluidCanvas, Messages, subscriptions, and Settings.'} },
        { target:'.home-workspace-actions, .home-intro-actions', translation:'home.tour.create', title:{zh:'开始创作',en:'Start creating'}, body:{zh:'从一篇文章、一个世界或一份模板开始。可以先打开示例画布体验。',en:'Start with an article, a world, or a template. You can also try the example canvas.'} },
        { target:'.home-member-search, .home-intro .home-search', translation:'home.tour.search', title:{zh:'搜索百科',en:'Search the encyclopedia'}, body:{zh:'输入关键词，查找百科里的世界和文章。登录后，可以从通知按钮查看相关动态。',en:'Search for worlds and articles in the encyclopedia. When signed in, use the bell to view related updates.'} },
        { target:'#homeProjects, #homeNewWorkspace, #homeShowcase', translation:'home.tour.resume', title:{zh:'继续创作',en:'Pick up where you left off'}, body:{zh:'最近编辑区可以直接打开草稿。有需要时，可以先打开示例或查看快速入门。',en:'Open a draft directly from your recent projects. Use the examples or quick start when you need a hand.'} },
        { target:'#homeGuide', translation:'home.tour.guide', title:{zh:'快速入门',en:'Quick start'}, body:{zh:'这里可以随时查阅如何添加第一张卡片、自动保存、预览和发布。',en:'Return here any time for tips on adding your first card, autosave, previews, and publishing.'} }
      ]
    },
    premium: {
      version: 1,
      intro: {
        zh: ['了解订阅与当前权限','教学会根据当前账号方案调整：已订阅时详细说明已有权限；未订阅时只简要标出解锁等级。',['比较各等级，而不是强迫购买','查看当前方案已包含的能力','付款前仍会显示价格与确认步骤']],
        'zh-Hant': ['了解訂閱與目前權限','教學會依目前帳號方案調整：已訂閱時詳細說明現有權限；未訂閱時只簡要標出解鎖等級。',['比較各等級，而不是強迫購買','查看目前方案已包含的能力','付款前仍會顯示價格與確認步驟']],
        en: ['Understand plans and access','The tour adapts to your account: subscribers see details for active permissions, while free accounts only see the tier needed to unlock a feature.',['Compare tiers without being pushed to buy','Review what your current plan includes','See pricing and confirmation before any payment']]
      },
      steps: [
        { target:'#subStatus', title:{zh:'你的当前方案',en:'Your current plan'}, body:{zh:'这里显示当前方案、有效期和管理入口。订阅权益以服务端确认的状态为准。',en:'This area shows the active plan, expiry, and management entry. Server-confirmed subscription state is authoritative.'}, subscriptionOverview:true },
        { target:'[data-plan-card="basic"], [data-plan-card="plus"]', title:{zh:'Plus 入门方案',en:'Plus entry plan'}, body:{zh:'Plus 面向需要基础创作与上传能力的用户。选择月付或年付后，付款前仍会显示完整费用。',en:'Plus is the entry tier for core creation and upload capabilities. Monthly or yearly pricing is confirmed before payment.'}, minTier:'plus', unlockTier:'Plus' },
        { target:'[data-plan-card="premium"]', title:{zh:'Premium 创作者方案',en:'Premium creator plan'}, body:{zh:'Premium 包含 Plus 权限，并提供进阶创作、AI 智能搜索与更高规格的内容能力。',en:'Premium includes Plus access and adds advanced creation, AI Smart Search, and higher content limits.'}, minTier:'premium', unlockTier:'Premium' },
        { target:'[data-plan-card="ultra"], [data-plan-card="super"]', title:{zh:'Super 完整方案',en:'Super complete plan'}, body:{zh:'Super 面向需要完整创作者工具与最高发布规格的用户。升级时会先显示抵扣与实际应付金额。',en:'Super is for the complete creator toolkit and highest publishing limits. Upgrades show credits and the net amount due first.'}, minTier:'super', unlockTier:'Super' }
      ]
    },
    'community-hub': {
      version: 1,
      intro: {
        zh: ['认识社区','在这里浏览推荐内容、关注动态与主题频道，也可以搜索和发现新的讨论。教学不会替你发布内容。',['切换推荐、关注与主题信息流','搜索帖子、文章与团队内容','从发现区找到热门主题和创作者']],
        'zh-Hant': ['認識社群','在這裡瀏覽推薦內容、關注動態與主題頻道，也可以搜尋和發現新的討論。教學不會替你發佈內容。',['切換推薦、關注與主題動態','搜尋貼文、文章與團隊內容','從探索區找到熱門主題和創作者']],
        en: ['Explore the community','Browse recommendations, followed activity, and topic channels, then search or discover new discussions. The tour never posts for you.',['Switch between recommended, following, and topics','Search posts, articles, and team content','Find trending topics and creators in Discovery']]
      },
      steps: [
        { target:'#communitySubnav', title:{zh:'选择信息流',en:'Choose a feed'}, body:{zh:'在推荐、关注和主题之间切换。每个选项都会保留自己的内容上下文。',en:'Switch between Recommended, Following, and Topics. Each view keeps its own content context.'} },
        { target:'#communitySearch', title:{zh:'搜索社区内容',en:'Search the community'}, body:{zh:'输入关键词查找帖子、文章、主题与公开团队内容；搜索不会自动发布或修改任何内容。',en:'Find posts, articles, topics, and public team content without changing or publishing anything.'} },
        { target:'#feedContent', title:{zh:'浏览与互动',en:'Browse and interact'}, body:{zh:'主要内容会显示在这里。打开内容后可查看详情，再由你决定是否点赞、收藏、评论或转发。',en:'The main feed appears here. Open an item first, then decide whether to like, save, comment, or share.'} },
        { target:'#discoveryHub', title:{zh:'发现更多内容',en:'Discover more'}, body:{zh:'发现区汇总热门主题、近期讨论和推荐对象，适合从一个新领域开始探索。',en:'Discovery groups trending topics, recent discussions, and recommended people or teams.'} }
      ]
    },
    messages: {
      version: 1,
      intro: {
        zh: ['认识消息中心','私信、群组与平台公告都集中在这里。教学只介绍入口，不会发送消息。',['在私信、群组和公告之间切换','搜索并打开已有会话','从浮动按钮开始新的会话']],
        'zh-Hant': ['認識訊息中心','私訊、群組與平台公告都集中在這裡。教學只介紹入口，不會傳送訊息。',['在私訊、群組和公告之間切換','搜尋並開啟現有對話','從浮動按鈕開始新的對話']],
        en: ['Meet Messages','Private messages, groups, and platform announcements live here. The tour explains the controls and never sends a message.',['Move between private, group, and announcement views','Search and open existing conversations','Start a new conversation from the action button']]
      },
      steps: [
        { target:'#msgSubnav, #mnPhoneTabs', title:{zh:'三类消息',en:'Three message views'}, body:{zh:'桌面顶部或手机标签可切换私信、群组与公告，未读状态会跟随对应分类。',en:'Use the desktop or mobile tabs to switch between private messages, groups, and announcements.'} },
        { target:'#searchCapsule, #mnPhoneSearch', title:{zh:'查找会话',en:'Find a conversation'}, body:{zh:'搜索联系人、群组或已有会话。结果只用于定位，不会自动打开或发送内容。',en:'Search contacts, groups, or existing conversations. Results help you navigate and never send anything.'} },
        { target:'#conversationList, #privatePanel', title:{zh:'会话列表',en:'Conversation list'}, body:{zh:'这里按最近活动显示会话和未读状态。选择一项后，右侧或下一屏才会打开对话。',en:'Conversations and unread states are ordered by recent activity. Select one to open the thread.'} },
        { target:'#chatArea', title:{zh:'对话内容',en:'Conversation area'}, body:{zh:'打开会话后可查看历史记录、附件和输入栏；发送前仍由你确认内容。',en:'Open a thread to review history, attachments, and the composer. You confirm every message before sending.'} },
        { target:'#fabBtn', title:{zh:'开始新会话',en:'Start a conversation'}, body:{zh:'使用浮动按钮新建私信或群组。教学不会点击它，也不会邀请任何人。',en:'Use the floating action button to start a private or group conversation. The tour never activates it.'} }
      ]
    },
    ticket: {
      version: 1,
      intro: {
        zh: ['提交与跟踪工单','工单用于需要人工协助的问题。提供准确分类、设备与复现信息，能让客服更快处理。',['选择正确的问题分类与联系方式','描述问题并附上必要证据','提交后在“我的工单”跟踪进度']],
        'zh-Hant': ['提交與追蹤工單','工單用於需要人工協助的問題。提供正確分類、裝置與重現資訊，可讓客服更快處理。',['選擇正確的問題分類與聯絡方式','描述問題並附上必要證據','提交後在「我的工單」追蹤進度']],
        en: ['Submit and track support tickets','Tickets are for issues that need human help. Accurate categories, device details, and reproduction steps help support respond faster.',['Choose the right issue category and contact method','Describe the issue and attach useful evidence','Track progress in My tickets after submission']]
      },
      steps: [
        { target:'main h1, .ticket-hero', title:{zh:'人工支持入口',en:'Human support'}, body:{zh:'先确认问题确实需要人工处理。常见说明可先查看 Help；紧急安全问题请不要在描述中粘贴密码或验证码。',en:'Use this route when human support is needed. Never include passwords, verification codes, or other secrets.'} },
        { target:'#tCat', title:{zh:'选择问题分类',en:'Choose a category'}, body:{zh:'分类会决定后续问题和需要的设备资料。与设备相关时，请按手机、平板、笔电或台式机填写对应信息。',en:'The category controls follow-up questions and device details for phone, tablet, laptop, or desktop issues.'} },
        { target:'#tContact', title:{zh:'确认联系方式',en:'Confirm contact method'}, body:{zh:'已注册用户可在平台内收到更新；使用邮箱联系时，客服回复也会发送到该地址。',en:'Registered users receive in-platform updates. Email-based tickets receive replies at the provided address.'} },
        { target:'#tDesc', title:{zh:'写清问题与复现步骤',en:'Describe and reproduce'}, body:{zh:'说明发生了什么、何时发生、预期结果和实际结果。不要提交密码、验证码、完整付款卡号或密钥。',en:'Explain what happened, when it happened, the expected result, and the actual result. Never submit secrets or full card details.'} },
        { target:'#ticketMediaZone', title:{zh:'附加图像或文件',en:'Attach supporting files'}, body:{zh:'可上传能帮助定位问题的截图或文件；提交前请检查其中没有敏感个人信息。',en:'Attach screenshots or files that help diagnose the issue, after checking them for sensitive personal information.'} },
        { target:'#ticketSubmitBtn', title:{zh:'提交并等待确认',en:'Submit and await confirmation'}, body:{zh:'提交成功后系统会给出确认，并通过平台或邮箱更新进度。教学不会替你提交。',en:'After a successful submission, the system confirms receipt and sends progress updates. The tour never submits the form.'} }
      ]
    },
    help: {
      version: 1,
      intro: {
        zh: ['使用 Help 中心','Help 汇集公开指南、常见问题、政策与人工支持入口；无需登录也可以阅读公开信息。',['搜索平台功能与错误说明','按分类浏览常见问题','需要人工协助时再提交工单']],
        'zh-Hant': ['使用 Help 中心','Help 匯集公開指南、常見問題、政策與人工支援入口；無需登入也可閱讀公開資訊。',['搜尋平台功能與錯誤說明','按分類瀏覽常見問題','需要人工協助時再提交工單']],
        en: ['Use the Help center','Help collects public guides, FAQs, policies, and paths to human support. Public information is available without signing in.',['Search features and error explanations','Browse common questions by category','Submit a ticket only when human help is needed']]
      },
      steps: [
        { target:'main h1, .help-hero', title:{zh:'公开帮助资料',en:'Public help resources'}, body:{zh:'指南与规则可公开查看。只有提交或跟踪工单等涉及账号的操作才需要登录。',en:'Guides and rules are public. Account access is required only for actions such as submitting or tracking a ticket.'} },
        { target:'#helpSearch', title:{zh:'搜索答案',en:'Search for answers'}, body:{zh:'使用功能名、错误提示或问题关键词搜索。先查看现有说明，通常能更快解决常见问题。',en:'Search by feature, error message, or symptom. Existing guidance often resolves common issues faster.'} },
        { target:'.faq-cat', title:{zh:'按主题浏览',en:'Browse by topic'}, body:{zh:'FAQ 按账号、安全、创作、社区、订阅和其他主题整理，展开后查看完整说明。',en:'FAQs are grouped by account, security, creation, community, subscriptions, and other topics.'} },
        { target:'a[href="ticket.html"]', title:{zh:'需要人工协助',en:'Get human help'}, body:{zh:'现有说明无法解决时再提交工单。登录后提交可附带账号上下文并在平台内查看进度。',en:'Submit a ticket when existing guidance is not enough. Signing in adds account context and in-platform tracking.'} },
        { target:'a[href="terms.html"], a[href="privacy.html"]', title:{zh:'条款与隐私',en:'Terms and privacy'}, body:{zh:'在这里查看平台规则、隐私处理方式和服务边界。重要变更会更新对应页面。',en:'Review platform rules, privacy handling, and service boundaries. Material changes are published on these pages.'} }
      ]
    },
    fluidcanvas: {
      version: 1,
      intro: {
        zh: ['认识 FluidCanvas 工作室','这里是 FluidCanvas 的内容与团队控制台：进入编辑器、管理作品、上传资源并查看频道。',['从工作室进入编辑器','切换个人与团队上下文','管理内容、上传与分析']],
        'zh-Hant': ['認識 FluidCanvas 工作室','這裡是 FluidCanvas 的內容與團隊控制台：進入編輯器、管理作品、上傳資源並查看頻道。',['從工作室進入編輯器','切換個人與團隊情境','管理內容、上傳與分析']],
        en: ['Meet FluidCanvas Studio','This is the FluidCanvas content and team console: open the editor, manage work, upload assets, and review channels.',['Open the editor from Studio','Switch between personal and team context','Manage content, uploads, and analytics']]
      },
      steps: [
        { target:'.fc-title-capsule', title:{zh:'FluidCanvas 工作室',en:'FluidCanvas Studio'}, body:{zh:'这里显示工作室名称、版本与产品身份。手机端标题卡固定在顶部，不会和抽屉菜单挤在一起。',en:'This card identifies the Studio, its version, and product context. On mobile it stays in the header instead of competing with the drawer.'} },
        { target:'#fcStudioMenuButton, #fcStudioNav', title:{zh:'工作室导航',en:'Studio navigation'}, body:{zh:'手机端点击左侧菜单按钮打开抽屉；桌面端直接使用左侧菜单。这里可以前往工作台、分析、内容、上传、文章和团队管理。',en:'On mobile, use the left menu button to open the drawer. On desktop, use the persistent side navigation for Dashboard, Analytics, Content, Uploads, Articles, and Team Management.'} },
        { target:'#openEditorCta', title:{zh:'进入编辑器',en:'Open the editor'}, body:{zh:'进入 FluidCanvas 编辑器创建或继续文章。编辑器会另行介绍比例、卡片、标签、迁移和发布。',en:'Open the FluidCanvas editor to create or continue an article. Its own tour covers ratios, cards, tags, migration, and publishing.'} },
        { target:'#accountBar', title:{zh:'选择发布上下文',en:'Choose your context'}, body:{zh:'在个人与有权限的团队之间切换。内容、草稿和团队频道会按当前身份显示。',en:'Switch between your personal account and teams you can publish for. Content, drafts, and channels follow this context.'} },
        { target:'#channelOverview', title:{zh:'频道与概览',en:'Channels and overview'}, body:{zh:'这里显示当前身份的频道、作品概况和快捷入口，帮助你继续最近的工作。',en:'Review channels, work summaries, and shortcuts for the currently selected identity.'} },
        { target:'#contentTabs, #slideTrack', title:{zh:'切换工作区',en:'Switch work areas'}, body:{zh:'在内容库、上传、数据分析、文章和团队管理之间切换。切换视图不会自动发布内容。',en:'Move between the content library, uploads, analytics, articles, and team management without publishing anything automatically.'} }
      ]
    },
    'fluidcanvas-team-manage': {
      version: 1,
      intro: {
        zh: ['管理 FluidCanvas 团队','在独立团队管理页查看成员、容量与权限。只有具备相应角色的成员才能执行管理操作。',['查看团队容量与订阅限制','搜索成员并理解角色权限','所有移除或权限变更都需要确认']],
        'zh-Hant': ['管理 FluidCanvas 團隊','在獨立團隊管理頁查看成員、容量與權限。只有具備對應角色的成員才能執行管理操作。',['查看團隊容量與訂閱限制','搜尋成員並理解角色權限','所有移除或權限變更都需要確認']],
        en: ['Manage a FluidCanvas team','Review members, capacity, and permissions in the dedicated team view. Only members with the required role can make management changes.',['Review capacity and subscription limits','Search members and understand roles','Removal and permission changes always require confirmation']]
      },
      steps: [
        { target:'#fcTeamManageTitle, #teamManageView', title:{zh:'当前团队',en:'Current team'}, body:{zh:'标题和说明会确认当前正在管理的团队，避免把操作应用到错误的团队身份。',en:'The title confirms which team you are managing so changes are never applied to the wrong context.'} },
        { target:'#fcTeamManageCapacity', title:{zh:'成员容量',en:'Member capacity'}, body:{zh:'这里显示已使用人数与当前容量。默认团队上限和订阅增值容量以服务端返回值为准。',en:'See used seats and current capacity. Default and subscription-based limits come from the server.'} },
        { target:'#fcTeamManagePageBody', title:{zh:'成员与角色',en:'Members and roles'}, body:{zh:'在这里搜索成员、查看角色并执行允许的管理操作。教学不会更改任何成员或权限。',en:'Search members, review roles, and perform allowed management actions. The tour never changes membership or permissions.'} }
      ]
    },
    'fluidcanvas-editor': {
      version: 2,
      intro: {
        zh: ['认识 FluidCanvas 编辑器','从画布比例开始，完整认识卡片编辑、图层、缩放与平移、草稿恢复、文章迁移、标签和发布。',['先理解画布比例与最终展示范围','用卡片、图层和对齐工具完成响应式排版','检查草稿、标签和各视口后再发布']],
        'zh-Hant': ['認識 FluidCanvas 編輯器','從畫布比例開始，完整認識卡片編輯、圖層、縮放與平移、草稿復原、文章遷移、標籤和發佈。',['先理解畫布比例與最終顯示範圍','用卡片、圖層和對齊工具完成響應式排版','檢查草稿、標籤和各視口後再發佈']],
        en: ['Meet the FluidCanvas editor','Start with canvas ratios, then learn card editing, layers, zoom and pan, draft recovery, article migration, tags, and publishing.', ['Understand ratios and the final visible area','Build responsive layouts with cards, layers, and alignment tools','Review drafts, tags, and every viewport before publishing']]
      },
      steps: [
        { target:'#viewportBtn', title:{zh:'画布比例与视口',en:'Canvas ratio and viewport'}, body:{zh:'先选择 16:9、半幅、平板或手机比例。比例决定编辑画布和文章发布后读者第一屏看到的构图范围。',en:'Choose 16:9, half, tablet, or mobile first. The ratio controls the editing canvas and the composition readers see after publishing.'} },
        { target:'#gridCanvas', title:{zh:'发布后的完整画面',en:'The published canvas'}, body:{zh:'这个画布就是文章的主要展示区域。发布后卡片会按当前比例与响应规则适配不同屏幕，不是只保存你眼前这一种尺寸。',en:'This canvas is the article’s main presentation area. Cards adapt across screen sizes using the selected ratio and responsive rules.'} },
        { target:'.editor-header', title:{zh:'工具栏与快捷操作',en:'Toolbar and shortcuts'}, body:{zh:'顶部集中撤回、恢复、历史、标签、迁移、设置、保存状态与发布。Ctrl+Z / Ctrl+Y 可快速撤回与恢复。',en:'The header contains undo, redo, history, tags, migration, settings, save status, and publish. Ctrl+Z / Ctrl+Y handle history quickly.'} },
        { target:'.asset-panel', title:{zh:'用卡片组织内容',en:'Build with cards'}, body:{zh:'从左侧拖入旗帜、地图、数据、时间线、图片和内容卡。卡片可调整位置、尺寸、层级与样式。',en:'Drag flags, maps, data, timelines, images, and content cards from the asset panel, then arrange and style them.'} },
        { target:'.grid-card, #gridCanvas', title:{zh:'选择、移动与调整卡片',en:'Select, move, and resize cards'}, body:{zh:'点选卡片后可拖动位置、使用控制点调整尺寸，并在卡片设置里修改内容与样式。先完成结构，再逐个视口检查文字、图片和卡片边界。',en:'Select a card to move it, resize it with its handles, and edit its content and style in card settings. Build the structure first, then check text, images, and boundaries in every viewport.'} },
        { target:'#layersBtn, .grid-controls', title:{zh:'图层顺序与可见性',en:'Layer order and visibility'}, body:{zh:'图层面板用于查看所有卡片、切换可见性和调整前后顺序。Ctrl+[ 可下移一层，Ctrl+] 可上移一层。',en:'Use Layers to inspect every card, toggle visibility, and change stacking order. Ctrl+[ moves down one layer and Ctrl+] moves up one layer.'} },
        { target:'#snapToggle, .grid-controls', title:{zh:'吸附开关',en:'Grid snapping'}, body:{zh:'开启时卡片会贴合网格，适合建立稳定节奏；关闭后可自由移动。手机版若收起按钮，会聚光到画布控制区。',en:'When enabled, cards snap to the grid for consistent rhythm. On mobile, a collapsed control is introduced through the canvas controls area.'} },
        { target:'#alignToggle, .grid-controls', title:{zh:'对齐与参考线',en:'Alignment guides'}, body:{zh:'开启后移动卡片会对齐其他卡片和页面中线，并显示参考线，适合精确排版。',en:'Enable alignment to snap against other cards and the page center while showing visual guides.'} },
        { target:'#zoomChip, .grid-controls', title:{zh:'缩放与平移画布',en:'Zoom and pan the canvas'}, body:{zh:'Ctrl+滚轮或 Ctrl+加减号可缩放，点击百分比可复位到 100%；按住鼠标中键拖动可平移视口。缩放只改变编辑视图，不会改变文章内容。',en:'Use Ctrl+wheel or Ctrl+plus/minus to zoom, click the percentage to reset to 100%, and hold the middle mouse button to pan. Zoom changes only the editing view, not the article.'} },
        { target:'#fcTourMigrateBtn, .editor-header', title:{zh:'把线性文章迁入 FluidCanvas',en:'Bring a linear article into FluidCanvas'}, body:{zh:'右上角“迁移”是免费功能，可把传统线性文章快速转换为 FluidCanvas 卡片化文章框架。提供原文链接、原始代码及相关图片或文件后，工具会拆分内容并适配各画布比例；结果先保存为草稿，不会自动发布，请检查顺序、图片和各视口。手机版入口收起时可从顶部工具区打开。',en:'Migration in the upper-right is free. It converts a traditional linear article into a FluidCanvas card-based framework. Provide the source URL, original code, and related images or files; the tool splits and adapts the content for each canvas ratio. The result is saved as a draft and is never auto-published, so review order, images, and every viewport.'} },
        { target:'#lastSavedLabel, #fcTourHistoryBtn, .editor-header', title:{zh:'草稿、自动记录与恢复',en:'Drafts, snapshots, and recovery'}, body:{zh:'编辑时会自动保存草稿，离线更改在重新连线后同步。打开“历史”可预览及恢复旧版本。文章发布需要另行确认。',en:'Drafts save automatically, and offline edits sync after reconnecting. Open History to preview and restore earlier versions. Publishing requires confirmation.'} },
        { target:'#gridCanvas', title:{zh:'AI 自定义卡片边缘',en:'AI custom card edges'}, bodyLocked:{zh:'选择卡片后可在外观设置中看到 AI 自定义边缘入口；Premium 及以上方案可解锁生成。',en:'Select a card to find AI custom edges in appearance settings. Premium and higher plans unlock generation.'}, bodyEntitled:{zh:'选择卡片后打开外观设置，在自定义边缘中用文字或参考图生成轮廓。生成结果会先供你预览，可替换或删除，不会自动发布。',en:'Select a card, open appearance settings, then generate a custom edge from text or a reference image. Results are previewed first and can be replaced or removed; they are never published automatically.'}, body:{zh:'AI 自定义边缘位于卡片外观设置中。',en:'AI custom edges are available in card appearance settings.'}, minTier:'premium', unlockTier:'Premium' },
        { target:'#fcTourTagsBtn', title:{zh:'标签与可发现性',en:'Tags and discovery'}, body:{zh:'发布前选择准确标签。搜索会协调简繁体与近似词，减少重复标签并帮助读者找到文章。',en:'Choose accurate tags before publishing. Search coordinates script variants and related terms to reduce duplicate tags.'} },
        { target:'#fcTourPublishBtn', title:{zh:'预览、检查与发布',en:'Review and publish'}, body:{zh:'等草稿完成同步，检查不同视口，再由你确认发布。',en:'Wait for the draft to sync and check each viewport before confirming publication.'} }
      ]
    }
  };

  function lang() {
    var value = 'zh';
    try { value = localStorage.getItem('slati_lang') || document.documentElement.lang || navigator.language || 'zh'; } catch (e) {}
    value = String(value);
    if (COPY[value]) return value;
    var base = value.toLowerCase().split('-')[0];
    return COPY[base] ? base : 'en';
  }

  function ui() { return COPY[lang()] || COPY.en; }
  function localized(value, key) {
    var translated = key && window.MN_I18N?.t(key);
    if (translated) return translated;
    if (value == null) return '';
    if (typeof value === 'string') return value;
    var l = lang();
    return value[l] || value[l.split('-')[0]] || value.en || value.zh || Object.keys(value).map(function (k) { return value[k]; })[0] || '';
  }

  function pageId() {
    var path = location.pathname.replace(/\/+$/, '');
    if (!path || /\/index(?:\.html)?$/i.test(path)) return 'home';
    var name = path.split('/').pop() || 'home';
    return name.replace(/\.html$/i, '').replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
  }

  function pageTourId() {
    var id = pageId();
    if (id === 'fluidcanvas') {
      try {
        if (new URLSearchParams(location.search).get('view') === 'team-manage') return 'fluidcanvas-team-manage';
      } catch (e) {}
    }
    return id;
  }

  function user() {
    try {
      if (window.SlatiDB && SlatiDB.getUser) {
        var storedUser = SlatiDB.getUser() || {};
        if (storedUser.id || storedUser.userId || storedUser.email) return storedUser;
      }
      var localUser = JSON.parse(localStorage.getItem('slati_user') || '{}') || {};
      return (localUser.id || localUser.email) ? localUser : (remoteUser || {});
    } catch (e) { return remoteUser || {}; }
  }

  function userKey() {
    var u = user();
    return String(u.id || u.userId || u.email || 'device').toLowerCase().replace(/[^a-z0-9@._-]/g, '_').slice(0, 96);
  }

  function tierInfo() {
    var u = user();
    var raw = String((u.subscription && (u.subscription.tier || u.subscription.plan)) || u.tier || 'free').toLowerCase().replace(/[\s+_-]/g, '');
    var aliases = { basic:'plus', plus:'plus', premium:'premium', ultra:'super', super:'super', premiumplus:'premiumplus', superplus:'superplus', free:'free' };
    var key = aliases[raw] || 'free';
    var names = { free:'Free', plus:'Plus', premium:'Premium', super:'Super', premiumplus:'Premium+', superplus:'Super+' };
    var ranks = { free:0, plus:1, premium:2, super:3, premiumplus:4, superplus:5 };
    return { key:key, name:names[key], rank:ranks[key] };
  }

  function entitled(required) {
    if (!required) return true;
    var ranks = { free:0, plus:1, premium:2, super:3, premiumplus:4, superplus:5 };
    return tierInfo().rank >= (ranks[String(required).replace(/[\s+_-]/g, '').toLowerCase()] || 0);
  }

  function state() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function writeStatus(id, version, status) {
    var all = state();
    var key = userKey();
    if (!all[key]) all[key] = {};
    all[key][id] = { version:version, status:status, at:new Date().toISOString() };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(all)); } catch (e) {}
  }

  function alreadySeen(id, version) {
    var record = state()[userKey()];
    record = record && record[id];
    return !!(record && record.version >= version && (record.status === 'completed' || record.status === 'skipped'));
  }

  function isLoggedIn() {
    try { if (window.SlatiDB && SlatiDB.isLoggedIn) return !!SlatiDB.isLoggedIn(); } catch (e) {}
    try {
      var session = JSON.parse(localStorage.getItem('slati_session') || '{}');
      if (session && session.loggedIn) return true;
    } catch (e) {}
    return remoteAuthenticated || !!(user().id || user().email);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>'"]/g, function (c) { return ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'})[c]; });
  }

  function configFor(id) {
    if (PAGES[id]) return PAGES[id];
    var c = ui();
    var title = (document.querySelector('main h1, .app-main h1, h1') || {}).textContent || document.title.split('|')[0].trim();
    var genericIntro = {};
    genericIntro[lang()] = [title || c.genericTitle, c.genericBody, c.genericFeatures];
    return {
      version: PAGE_VERSION,
      intro: genericIntro,
      steps: [
        { target:'#slati-sidebar, .app-sidebar', title:{zh:'页面导航',en:'Page navigation'}, body:{zh:'使用导航在平台主要功能之间切换；移动端会使用对应的底部入口。',en:'Use navigation to move between the platform’s main areas. Mobile uses equivalent bottom navigation.'} },
        { target:'main h1, .app-main h1, header h1, main', title:{zh:'本页主要内容',en:'Main content'}, body:{zh:'这里是本页的核心工作区。页面会保留你的操作状态，不会因为教学自动提交。',en:'This is the page’s main workspace. The tour never submits actions on your behalf.'} },
        { target:'main button:not([disabled]), main a.btn, .app-main button:not([disabled])', title:{zh:'主要操作',en:'Primary action'}, body:{zh:'从这里开始本页最常用的操作。执行前仍会由你确认。',en:'Start the page’s most common action here. You remain in control before anything is submitted.'} }
      ]
    };
  }

  function introCopy(config) {
    var c = ui();
    var source = config.intro && (config.intro[lang()] || config.intro[lang().split('-')[0]] || config.intro.en || config.intro.zh);
    if (config === PAGES.home && window.MN_I18N?.t('home.tour.welcome')) {
      var home = function (key) { return window.MN_I18N.t('home.tour.' + key); };
      return [home('welcome'), home('intro'), ['featureCreate', 'featureWorks', 'featureSearch'].map(home)];
    }
    return source || [c.genericTitle, c.genericBody, c.genericFeatures];
  }

  function createRoot() {
    close(false);
    previousFocus = document.activeElement;
    root = document.createElement('div');
    root.className = 'mn-tour-root';
    root.setAttribute('role', 'presentation');
    document.body.appendChild(root);
    inerted = [];
    Array.prototype.forEach.call(document.body.children, function (child) {
      if (child === root || child.tagName === 'SCRIPT' || child.tagName === 'STYLE') return;
      inerted.push({ el:child, inert:child.inert, aria:child.getAttribute('aria-hidden') });
      child.inert = true;
      child.setAttribute('aria-hidden', 'true');
    });
  }

  function restorePage() {
    inerted.forEach(function (x) {
      x.el.inert = x.inert;
      if (x.aria == null) x.el.removeAttribute('aria-hidden'); else x.el.setAttribute('aria-hidden', x.aria);
    });
    inerted = [];
  }

  function focusables() {
    return root ? Array.prototype.slice.call(root.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')) : [];
  }

  function trap(e) {
    if (!root) return;
    if (e.key === 'Escape') { e.preventDefault(); finish('skipped'); return; }
    if (e.key !== 'Tab') return;
    var f = focusables();
    if (!f.length) return;
    var first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function close(animate) {
    if (!root) return;
    var old = root;
    root = null;
    document.removeEventListener('keydown', trap, true);
    window.removeEventListener('resize', refreshPosition);
    window.removeEventListener('scroll', refreshPosition, true);
    restorePage();
    if (animate !== false && !reduceMotion) {
      old.classList.add('is-leaving');
      setTimeout(function () { if (old.parentNode) old.parentNode.removeChild(old); }, 190);
    } else if (old.parentNode) old.parentNode.removeChild(old);
    try { if (previousFocus && previousFocus.focus) previousFocus.focus({ preventScroll:true }); } catch (e) {}
  }

  function intro(config, id, force) {
    var version = config.version || PAGE_VERSION;
    if (!force && alreadySeen(id, version)) return;
    createRoot();
    current = { id:id, version:version, config:config };
    var c = ui(), text = introCopy(config);
    var features = (text[2] || c.genericFeatures).map(function (x) { return '<li>' + escapeHtml(x) + '</li>'; }).join('');
    root.innerHTML = '<div class="mn-tour-scrim"></div><section class="mn-tour-intro" role="dialog" aria-modal="true" aria-labelledby="mnTourIntroTitle">' +
      '<span class="mn-tour-kicker">' + escapeHtml(c.pageGuide) + '</span>' +
      '<h2 id="mnTourIntroTitle">' + escapeHtml(text[0]) + '</h2><p>' + escapeHtml(text[1]) + '</p>' +
      '<ul class="mn-tour-feature-list">' + features + '</ul>' +
      '<div class="mn-tour-actions"><button class="mn-tour-btn" data-tour-later>' + escapeHtml(c.later) + '</button><button class="mn-tour-btn mn-tour-btn-primary" data-tour-start>' + escapeHtml(c.start) + '</button></div></section>';
    root.querySelector('[data-tour-later]').addEventListener('click', function () { close(true); });
    root.querySelector('[data-tour-start]').addEventListener('click', function () { startSteps(); });
    document.addEventListener('keydown', trap, true);
    setTimeout(function () { var b = root && root.querySelector('[data-tour-start]'); if (b) b.focus(); }, 0);
  }

  function targetFor(step) {
    if (!step || !step.target) return null;
    var list = String(step.target).split(',');
    for (var i=0;i<list.length;i++) {
      var el = document.querySelector(list[i].trim());
      if (el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden') return el;
    }
    return null;
  }

  function usableSteps() {
    return current.config.steps.filter(function (s) { return !!targetFor(s); });
  }

  function startSteps() {
    var steps = usableSteps();
    if (!steps.length) { finish('completed'); return; }
    current.steps = steps;
    index = 0;
    root.innerHTML = '<div class="mn-tour-stage" role="dialog" aria-modal="true" aria-label="' + escapeHtml(ui().pageGuide) + '"><button class="mn-tour-skip" data-tour-skip>' + escapeHtml(ui().skip) + '</button><div class="mn-tour-spotlight"></div><section class="mn-tour-callout" aria-live="polite"><h2></h2><p></p><div class="mn-tour-tier-note" hidden></div><div class="mn-tour-footer"><span class="mn-tour-count"></span><button class="mn-tour-btn mn-tour-btn-primary mn-tour-next"></button></div></section></div>';
    root.querySelector('[data-tour-skip]').addEventListener('click', function () { finish('skipped'); });
    root.querySelector('.mn-tour-next').addEventListener('click', next);
    window.addEventListener('resize', refreshPosition);
    window.addEventListener('scroll', refreshPosition, true);
    showStep(false);
  }

  function rectWithPadding(el) {
    var r = el.getBoundingClientRect();
    var pad = Math.min(12, Math.max(7, Math.min(r.width, r.height) * .08));
    /* Keep the target centered even when it sits against a viewport edge. */
    var padX = Math.max(0, Math.min(pad, r.left-2, innerWidth-r.right-2));
    var padY = Math.max(0, Math.min(pad, r.top-2, innerHeight-r.bottom-2));
    return {
      left:r.left-padX, top:r.top-padY,
      width:r.width+padX*2, height:r.height+padY*2,
      radius:Math.min(24, Math.max(12, parseFloat(getComputedStyle(el).borderRadius) || 14))
    };
  }

  function placeCallout(callout, r) {
    var gap = 18, margin = 12, w = Math.min(342, innerWidth-24);
    callout.style.width = w + 'px';
    // Keep Skip and the bottom edge reachable on short landscape screens.
    var minTop = Math.max(margin, (root.querySelector('.mn-tour-skip')?.getBoundingClientRect().bottom || 0) + margin);
    callout.style.maxHeight = Math.max(0, innerHeight - minTop - margin) + 'px';
    var scrollable = callout.scrollHeight > callout.clientHeight + 1;
    callout.dataset.scrollable = String(scrollable);
    var h = callout.offsetHeight;
    var below = innerHeight - (r.top+r.height) - gap;
    var above = r.top-gap-minTop;
    var side, top;
    if (!scrollable && below >= h+margin) { side='bottom'; top=Math.max(minTop, r.top+r.height+gap); }
    else if (!scrollable && above >= h) { side='top'; top=r.top-h-gap; }
    else { side='center'; top=Math.max(minTop, Math.min(innerHeight-h-margin, below >= above ? r.top+r.height+gap : r.top-h-gap)); }
    var left = Math.max(margin, Math.min(innerWidth-w-margin, r.left+r.width/2-w/2));
    var arrow = Math.max(22, Math.min(w-22, r.left+r.width/2-left));
    callout.dataset.side = side;
    callout.style.setProperty('--mn-tour-arrow-x', arrow+'px');
    callout.style.left = left+'px';
    callout.style.top = top+'px';
  }

  function stepBody(step) {
    var c = ui(), own = tierInfo();
    if (step.subscriptionOverview) {
      if (own.rank === 0) {
        return { body:localized({zh:'你目前没有有效订阅。教学只会简要介绍各等级；Plus 可解锁入门订阅功能。',en:'You do not have an active subscription. This tour keeps plan descriptions brief; Plus unlocks entry subscription features.'}), note:'' };
      }
      var detail = {
        plus:{zh:'你的 Plus 已启用基础创作与对应上传权限。后续步骤只详细讲解 Plus 已包含的功能。',en:'Your Plus plan enables core creation and its upload allowance. Later steps detail only features already included in Plus.'},
        premium:{zh:'你的 Premium 已包含 Plus 全部权限，并解锁进阶创作与 AI 智能搜索。相关步骤会给出完整操作说明。',en:'Your Premium plan includes all Plus access and unlocks advanced creation and AI Smart Search. Relevant steps show the full workflow.'},
        super:{zh:'你的 Super 已解锁完整创作者工具与更高发布规格。教学会详细说明这些已拥有的权限。',en:'Your Super plan unlocks the complete creator toolkit and higher publishing limits. The tour explains those active permissions in detail.'},
        premiumplus:{zh:'你的 Premium+ 已包含进阶订阅与组合权益。教学会按已生效权限提供完整说明。',en:'Your Premium+ includes advanced subscription and bundle access. The tour explains the permissions active on your account.'},
        superplus:{zh:'你的 Super+ 已包含当前最高等级的组合权益。教学会按已生效权限提供完整说明。',en:'Your Super+ includes the highest current bundle access. The tour explains every permission active on your account.'}
      };
      return { body:localized(detail[own.key] || detail.plus), note:'' };
    }
    if (!step.minTier) return { body:localized(step.body, step.translation && step.translation + 'Body'), note:'' };
    if (entitled(step.minTier)) return { body:localized(step.bodyEntitled || step.body), note:c.included.replace('{tier}', own.name) };
    return { body:localized(step.bodyLocked || ''), note:c.locked.replace('{tier}', step.unlockTier || step.minTier) };
  }

  function showStep(morph) {
    var step = current.steps[index], el = targetFor(step);
    if (!el) { next(); return; }
    var r0 = el.getBoundingClientRect();
    if (r0.bottom < 48 || r0.top > innerHeight-48) {
      try { el.scrollIntoView({ behavior:reduceMotion?'auto':'smooth', block:'center', inline:'nearest' }); } catch (e) { el.scrollIntoView(); }
    }
    setTimeout(function () {
      if (!root) return;
      var spotlight = root.querySelector('.mn-tour-spotlight');
      var callout = root.querySelector('.mn-tour-callout');
      var oldSpot = spotlight.getBoundingClientRect();
      var oldCall = callout.getBoundingClientRect();
      var r = rectWithPadding(el);
      spotlight.style.left=r.left+'px'; spotlight.style.top=r.top+'px'; spotlight.style.width=r.width+'px'; spotlight.style.height=r.height+'px'; spotlight.style.borderRadius=r.radius+'px';
      var detail = stepBody(step), note = callout.querySelector('.mn-tour-tier-note');
      callout.querySelector('h2').textContent = localized(step.title, step.translation && step.translation + 'Title');
      callout.querySelector('p').textContent = detail.body || (entitled(step.minTier) ? localized(step.body) : localized({zh:'此功能不在当前方案内，先认识入口即可。',en:'This feature is not in your current plan; this step only identifies where it lives.'}));
      note.hidden = !detail.note; note.textContent = detail.note || '';
      callout.querySelector('.mn-tour-count').textContent = ui().step.replace('{n}', index+1).replace('{total}', current.steps.length);
      callout.querySelector('.mn-tour-next').textContent = index === current.steps.length-1 ? ui().done : ui().next;
      placeCallout(callout, r);
      spotlight.dataset.ready = 'true';
      callout.dataset.ready = 'true';
      if (!reduceMotion && morph && oldSpot.width > 2) {
        var dx=oldSpot.left-r.left, dy=oldSpot.top-r.top, sx=oldSpot.width/r.width, sy=oldSpot.height/r.height;
        spotlight.animate([{transform:'translate('+dx+'px,'+dy+'px) scale('+sx+','+sy+')'},{transform:'none'}], {duration:MORPH_MS,easing:'cubic-bezier(0.77,0,0.175,1)'});
        var newCall = callout.getBoundingClientRect();
        callout.animate([{transform:'translate('+(oldCall.left-newCall.left)+'px,'+(oldCall.top-newCall.top)+'px)',opacity:.72},{transform:'none',opacity:1}], {duration:MORPH_MS,easing:'cubic-bezier(0.77,0,0.175,1)'});
      } else if (!reduceMotion) {
        callout.animate([{transform:'scale(.96)',opacity:0},{transform:'scale(1)',opacity:1}], {duration:220,easing:'cubic-bezier(0.23,1,0.32,1)'});
      } else {
        callout.animate([{opacity:.25},{opacity:1}], {duration:120,easing:'linear'});
      }
      setTimeout(function () { var b=root&&root.querySelector('.mn-tour-next'); if(b)b.focus({preventScroll:true}); }, reduceMotion?0:60);
    }, (r0.bottom < 48 || r0.top > innerHeight-48) && !reduceMotion ? 360 : 0);
  }

  function refreshPosition() { if (root && current && current.steps) showStep(false); }
  function next() { if (!current || !current.steps) return; if (index >= current.steps.length-1) finish('completed'); else { index++; showStep(true); } }
  function finish(status) { if (current) writeStatus(current.id, current.version, status); close(true); }

  function boot(force) {
    var id=pageTourId(), config=configFor(id);
    if (!force && !isLoggedIn()) return;
    intro(config,id,!!force);
  }

  window.MNPageTour = {
    boot:boot,
    replay:function () { boot(true); },
    reset:function () { try { localStorage.removeItem(STORAGE_KEY); } catch(e){} },
    tier:tierInfo,
    stateKey:STORAGE_KEY
  };

  function ready() {
    if (document.body?.classList.contains('fc-viewmode') || document.body?.dataset.mnTourManual === 'true') return;
    setTimeout(function () {
      if (isLoggedIn()) { boot(false); return; }
      /* Cookie-only sessions (including a fresh device) still receive the tour. */
      fetch('/api/auth/session', { credentials:'include', headers:{ Accept:'application/json' } })
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (payload) {
          if (!payload || !payload.authenticated || !payload.user) return;
          remoteAuthenticated = true;
          remoteUser = payload.user;
          boot(false);
        })
        .catch(function () {});
    }, 520);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, {once:true}); else ready();
})();

