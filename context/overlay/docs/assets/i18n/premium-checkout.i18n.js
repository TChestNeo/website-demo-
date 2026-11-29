/** Platform-owned Stripe payment shell — 12 locale copy. */
(function (I) {
  'use strict';
  var copy = {
    zh: ['完成购买','确认所选方案并在 M.NationWorld 内安全完成付款。','由 Stripe 提供安全付款服务','付款方式','付款资料会加密并由 Stripe 安全处理。','完成付费','付款成功，感谢你支持 M.NationWorld。','完成','已认证','无法载入安全付款表单，请重试。'],
    en: ['Complete your purchase','Review your plan and pay securely without leaving M.NationWorld.','Secure payment powered by Stripe','Payment method','Your payment details are encrypted and handled securely by Stripe.','Payment complete','Your payment was successful. Thank you for supporting M.NationWorld.','Done','Verified','The secure payment form could not be loaded. Please try again.'],
    de: ['Kauf abschließen','Prüfe deinen Tarif und bezahle sicher innerhalb von M.NationWorld.','Sichere Zahlung mit Stripe','Zahlungsmethode','Deine Zahlungsdaten werden verschlüsselt und sicher von Stripe verarbeitet.','Zahlung abgeschlossen','Deine Zahlung war erfolgreich. Danke für deine Unterstützung von M.NationWorld.','Fertig','Verifiziert','Das sichere Zahlungsformular konnte nicht geladen werden. Bitte erneut versuchen.'],
    ru: ['Завершить покупку','Проверьте тариф и безопасно оплатите, не покидая M.NationWorld.','Безопасная оплата через Stripe','Способ оплаты','Платёжные данные шифруются и безопасно обрабатываются Stripe.','Оплата завершена','Платёж прошёл успешно. Спасибо за поддержку M.NationWorld.','Готово','Подтверждено','Не удалось загрузить безопасную форму оплаты. Повторите попытку.'],
    ms: ['Lengkapkan pembelian','Semak pelan dan bayar dengan selamat tanpa meninggalkan M.NationWorld.','Pembayaran selamat dikuasakan oleh Stripe','Kaedah pembayaran','Butiran pembayaran anda disulitkan dan dikendalikan dengan selamat oleh Stripe.','Pembayaran selesai','Pembayaran berjaya. Terima kasih kerana menyokong M.NationWorld.','Selesai','Disahkan','Borang pembayaran selamat tidak dapat dimuatkan. Cuba lagi.'],
    th: ['ดำเนินการซื้อให้เสร็จ','ตรวจสอบแพ็กเกจและชำระอย่างปลอดภัยโดยไม่ออกจาก M.NationWorld','การชำระเงินที่ปลอดภัยโดย Stripe','วิธีการชำระเงิน','ข้อมูลการชำระเงินจะถูกเข้ารหัสและจัดการอย่างปลอดภัยโดย Stripe','ชำระเงินสำเร็จ','ชำระเงินสำเร็จแล้ว ขอบคุณที่สนับสนุน M.NationWorld','เสร็จสิ้น','ยืนยันแล้ว','ไม่สามารถโหลดแบบฟอร์มชำระเงินที่ปลอดภัยได้ โปรดลองอีกครั้ง'],
    vi: ['Hoàn tất giao dịch','Kiểm tra gói và thanh toán an toàn ngay trong M.NationWorld.','Thanh toán an toàn qua Stripe','Phương thức thanh toán','Thông tin thanh toán được mã hóa và xử lý an toàn bởi Stripe.','Thanh toán hoàn tất','Thanh toán thành công. Cảm ơn bạn đã ủng hộ M.NationWorld.','Xong','Đã xác minh','Không thể tải biểu mẫu thanh toán an toàn. Vui lòng thử lại.'],
    id: ['Selesaikan pembelian','Tinjau paket dan bayar dengan aman tanpa meninggalkan M.NationWorld.','Pembayaran aman didukung Stripe','Metode pembayaran','Detail pembayaran dienkripsi dan ditangani dengan aman oleh Stripe.','Pembayaran selesai','Pembayaran berhasil. Terima kasih telah mendukung M.NationWorld.','Selesai','Terverifikasi','Formulir pembayaran aman tidak dapat dimuat. Coba lagi.'],
    fr: ['Finaliser l’achat','Vérifiez votre offre et payez en toute sécurité sans quitter M.NationWorld.','Paiement sécurisé par Stripe','Mode de paiement','Vos informations de paiement sont chiffrées et traitées en toute sécurité par Stripe.','Paiement terminé','Votre paiement a réussi. Merci de soutenir M.NationWorld.','Terminé','Vérifié','Impossible de charger le formulaire de paiement sécurisé. Réessayez.'],
    es: ['Completar compra','Revisa el plan y paga de forma segura sin salir de M.NationWorld.','Pago seguro con Stripe','Método de pago','Tus datos de pago se cifran y Stripe los procesa de forma segura.','Pago completado','El pago se realizó correctamente. Gracias por apoyar M.NationWorld.','Listo','Verificado','No se pudo cargar el formulario de pago seguro. Inténtalo de nuevo.'],
    pt: ['Concluir compra','Confira o plano e pague com segurança sem sair do M.NationWorld.','Pagamento seguro com Stripe','Forma de pagamento','Seus dados de pagamento são criptografados e processados com segurança pela Stripe.','Pagamento concluído','Pagamento realizado com sucesso. Obrigado por apoiar o M.NationWorld.','Concluir','Verificado','Não foi possível carregar o formulário seguro. Tente novamente.'],
    'zh-Hant': ['完成購買','確認所選方案並在 M.NationWorld 內安全完成付款。','由 Stripe 提供安全付款服務','付款方式','付款資料會加密並由 Stripe 安全處理。','完成付款','付款成功，感謝你支持 M.NationWorld。','完成','已驗證','無法載入安全付款表單，請重試。']
  };
  var keys = ['title','desc','secure','method','methodDesc','successTitle','successMessage','done','verified','loadFailed'];
  var giftCopy = {
    zh: ['确认付费订阅','你当前的订阅由官方赠予，并未发生付款，因此没有可抵扣金额。付款前会显示完整价格。','新的付费订阅','当前订阅 · 官方赠予','未付款 · 不抵扣','官方赠予 · 未发生付款，升级时不产生旧方案付款抵扣'],
    en: ['Confirm paid subscription','Your current subscription was officially gifted and was not paid, so it has no monetary credit. The full price is shown before payment.','New paid subscription','Current subscription · official gift','Not paid · no credit','Official gift · No payment was made, so an upgrade has no old-plan payment credit'],
    de: ['Kostenpflichtiges Abo bestätigen','Dein aktuelles Abo wurde offiziell geschenkt und nicht bezahlt. Daher gibt es kein anrechenbares Guthaben. Der vollständige Preis wird vor der Zahlung angezeigt.','Neues kostenpflichtiges Abo','Aktuelles Abo · offizielles Geschenk','Nicht bezahlt · keine Gutschrift','Offizielles Geschenk · Keine Zahlung, daher beim Upgrade keine Gutschrift des alten Tarifs'],
    ru: ['Подтвердить платную подписку','Текущая подписка предоставлена официально в подарок и не была оплачена, поэтому денежного зачёта нет. Полная цена показана до оплаты.','Новая платная подписка','Текущая подписка · официальный подарок','Не оплачено · без зачёта','Официальный подарок · Оплаты не было, поэтому при улучшении нет зачёта старого плана'],
    ms: ['Sahkan langganan berbayar','Langganan semasa anda diberikan secara rasmi dan tidak dibayar, jadi tiada kredit kewangan. Harga penuh ditunjukkan sebelum pembayaran.','Langganan berbayar baharu','Langganan semasa · hadiah rasmi','Tidak dibayar · tiada kredit','Hadiah rasmi · Tiada bayaran dibuat, jadi naik taraf tidak mempunyai kredit bayaran pelan lama'],
    th: ['ยืนยันการสมัครสมาชิกแบบชำระเงิน','การสมัครสมาชิกปัจจุบันเป็นของขวัญอย่างเป็นทางการและไม่มีการชำระเงิน จึงไม่มีเครดิตเงิน ราคาทั้งหมดจะแสดงก่อนชำระ','การสมัครสมาชิกแบบชำระเงินใหม่','การสมัครสมาชิกปัจจุบัน · ของขวัญอย่างเป็นทางการ','ไม่ได้ชำระ · ไม่มีเครดิต','ของขวัญอย่างเป็นทางการ · ไม่มีการชำระเงิน จึงไม่มีเครดิตจากแพ็กเกจเดิมเมื่ออัปเกรด'],
    vi: ['Xác nhận gói trả phí','Gói hiện tại được tặng chính thức và chưa phát sinh thanh toán nên không có khoản tiền để khấu trừ. Giá đầy đủ được hiển thị trước khi thanh toán.','Gói trả phí mới','Gói hiện tại · quà tặng chính thức','Chưa thanh toán · không khấu trừ','Quà tặng chính thức · Chưa phát sinh thanh toán nên không có khoản phí gói cũ để khấu trừ khi nâng cấp'],
    id: ['Konfirmasi langganan berbayar','Langganan saat ini diberikan secara resmi dan tidak dibayar, sehingga tidak ada kredit uang. Harga penuh ditampilkan sebelum pembayaran.','Langganan berbayar baru','Langganan saat ini · hadiah resmi','Tidak dibayar · tanpa kredit','Hadiah resmi · Tidak ada pembayaran, jadi upgrade tidak memiliki kredit pembayaran paket lama'],
    fr: ['Confirmer l’abonnement payant','Votre abonnement actuel a été offert officiellement et n’a pas été payé ; il ne génère donc aucun crédit monétaire. Le prix complet est affiché avant le paiement.','Nouvel abonnement payant','Abonnement actuel · cadeau officiel','Non payé · aucun crédit','Cadeau officiel · Aucun paiement effectué, donc aucun crédit de l’ancien forfait lors du surclassement'],
    es: ['Confirmar suscripción de pago','Tu suscripción actual fue otorgada oficialmente y no se pagó, por lo que no genera crédito monetario. El precio completo se muestra antes del pago.','Nueva suscripción de pago','Suscripción actual · regalo oficial','Sin pago · sin crédito','Regalo oficial · No hubo pago, por lo que la mejora no tiene crédito del plan anterior'],
    pt: ['Confirmar assinatura paga','A sua assinatura atual foi oferecida oficialmente e não foi paga, por isso não gera crédito monetário. O preço completo é mostrado antes do pagamento.','Nova assinatura paga','Assinatura atual · oferta oficial','Não pago · sem crédito','Oferta oficial · Não houve pagamento, portanto a atualização não tem crédito do plano anterior'],
    'zh-Hant': ['確認付費訂閱','你目前的訂閱由官方贈予，並未發生付款，因此沒有可抵扣金額。付款前會顯示完整價格。','新的付費訂閱','目前訂閱 · 官方贈予','未付款 · 不抵扣','官方贈予 · 未發生付款，升級時不產生舊方案付款抵扣']
  };
  var giftKeys = ['title','desc','newCharge','credit','noCredit','status'];
  var sliderKeys = ['slideConfirm','keyboardConfirm','slideDone','monthlyRenewal','renewsAt','subscriptionTerms'];
  var sliderCopy = {
    zh: ['滑动确认订阅','确认订阅','订阅成功','每月自动续订，直至取消。','每月按 {amount} 自动续订，直至取消。','订阅条款'],
    'zh-Hant': ['滑動確認訂閱','確認訂閱','訂閱成功','每月自動續訂，直至取消。','每月按 {amount} 自動續訂，直至取消。','訂閱條款'],
    en: ['Slide to subscribe','Confirm subscription','Subscription confirmed','Renews monthly until canceled.','Renews monthly at {amount} until canceled.','Subscription terms'],
    de: ['Zum Abonnieren schieben','Abo bestätigen','Abo bestätigt','Verlängert sich monatlich bis zur Kündigung.','Verlängert sich bis zur Kündigung monatlich für {amount}.','Abobedingungen'],
    ru: ['Сдвиньте для подписки','Подтвердить подписку','Подписка подтверждена','Подписка продлевается ежемесячно до отмены.','Подписка продлевается ежемесячно за {amount} до отмены.','Условия подписки'],
    ms: ['Leret untuk melanggan','Sahkan langganan','Langganan disahkan','Diperbaharui setiap bulan sehingga dibatalkan.','Diperbaharui setiap bulan pada {amount} sehingga dibatalkan.','Terma langganan'],
    th: ['เลื่อนเพื่อสมัครสมาชิก','ยืนยันการสมัครสมาชิก','ยืนยันการสมัครสมาชิกแล้ว','ต่ออายุรายเดือนจนกว่าจะยกเลิก','ต่ออายุรายเดือนในราคา {amount} จนกว่าจะยกเลิก','ข้อกำหนดการสมัครสมาชิก'],
    vi: ['Trượt để đăng ký','Xác nhận đăng ký','Đã xác nhận đăng ký','Tự động gia hạn hằng tháng cho đến khi hủy.','Tự động gia hạn hằng tháng với giá {amount} cho đến khi hủy.','Điều khoản đăng ký'],
    id: ['Geser untuk berlangganan','Konfirmasi langganan','Langganan dikonfirmasi','Diperpanjang setiap bulan sampai dibatalkan.','Diperpanjang setiap bulan seharga {amount} sampai dibatalkan.','Ketentuan langganan'],
    fr: ['Glissez pour vous abonner','Confirmer l’abonnement','Abonnement confirmé','Renouvellement mensuel jusqu’à résiliation.','Renouvellement mensuel à {amount} jusqu’à résiliation.','Conditions d’abonnement'],
    es: ['Desliza para suscribirte','Confirmar suscripción','Suscripción confirmada','Se renueva cada mes hasta que la canceles.','Se renueva cada mes por {amount} hasta que la canceles.','Condiciones de suscripción'],
    pt: ['Deslize para assinar','Confirmar assinatura','Assinatura confirmada','Renova mensalmente até ao cancelamento.','Renova mensalmente por {amount} até ao cancelamento.','Termos da assinatura']
  };
  var formKeys = ['or','email','recurringAuthorization','subscribeTo'];
  var formCopy = {
    zh: ['或','邮箱','订阅即表示你授权 Slati Studio 按照{terms}向你扣费，直到你取消订阅。','订阅 {plan}'],
    'zh-Hant': ['或','電子郵件','訂閱即表示你授權 Slati Studio 依照{terms}向你收費，直至你取消訂閱。','訂閱 {plan}'],
    en: ['or','Email','By subscribing, you authorize Slati Studio to charge you under the {terms} until you cancel.','Subscribe to {plan}'],
    de: ['oder','E-Mail','Mit dem Abonnement erlaubst du Slati Studio, dir gemäß den {terms} bis zur Kündigung Beträge in Rechnung zu stellen.','{plan} abonnieren'],
    ru: ['или','Электронная почта','Оформляя подписку, вы разрешаете Slati Studio списывать оплату согласно {terms} до отмены подписки.','Подписка на {plan}'],
    ms: ['atau','E-mel','Dengan melanggan, anda membenarkan Slati Studio mengenakan caj mengikut {terms} sehingga anda membatalkannya.','Langgan {plan}'],
    th: ['หรือ','อีเมล','เมื่อสมัครสมาชิก คุณอนุญาตให้ Slati Studio เรียกเก็บเงินตาม{terms}จนกว่าคุณจะยกเลิก','สมัคร {plan}'],
    vi: ['hoặc','Email','Khi đăng ký, bạn cho phép Slati Studio thu phí theo {terms} cho đến khi bạn hủy.','Đăng ký {plan}'],
    id: ['atau','Email','Dengan berlangganan, Anda mengizinkan Slati Studio menagih Anda sesuai {terms} sampai Anda membatalkannya.','Berlangganan {plan}'],
    fr: ['ou','E-mail','En vous abonnant, vous autorisez Slati Studio à vous facturer selon les {terms} jusqu’à résiliation.','S’abonner à {plan}'],
    es: ['o','Correo electrónico','Al suscribirte, autorizas a Slati Studio a cobrarte según los {terms} hasta que canceles.','Suscribirse a {plan}'],
    pt: ['ou','E-mail','Ao assinar, você autoriza a Slati Studio a cobrar de acordo com os {terms} até o cancelamento.','Assinar {plan}']
  };
  Object.keys(copy).forEach(function (locale) {
    var out = {};
    keys.forEach(function (key, index) { out['premium.pay.' + key] = copy[locale][index]; });
    giftKeys.forEach(function (key, index) { out['premium.gift.' + key] = giftCopy[locale][index]; });
    sliderKeys.forEach(function (key, index) { out['premium.pay.' + key] = sliderCopy[locale][index]; });
    formKeys.forEach(function (key, index) { out['premium.pay.' + key] = formCopy[locale][index]; });
    I.add(locale, out);
  });
})(window.MN_I18N);
