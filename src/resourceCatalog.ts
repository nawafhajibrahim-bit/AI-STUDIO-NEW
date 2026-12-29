export type Resource = {
  id: string
  name: string
  mark: string
  category: 'tool' | 'photo' | 'png'
  summary: string
  features: string[]
  access: string
  accessKind: 'free' | 'freemium' | 'open'
  rights: string
  url: string
  termsUrl: string
  verifiedAt: string
}

// Add or edit directory entries here. Keep each access/licensing note short and verify the linked official terms before changing it.
export const resources: Resource[] = [
  {
    id: 'photopea', name: 'Photopea', mark: 'P', category: 'tool', summary: 'محرر صور يعمل داخل المتصفح، يدعم الطبقات وملفات PSD وصيغاً كثيرة.',
    features: ['تحرير متعدد الطبقات', 'PSD وPNG وSVG وPDF', 'تعمل الملفات محلياً في المتصفح بحسب الموقع'],
    access: 'مجاني للاستخدام؛ قد تتغير خصائص العضوية والإعلانات.', accessKind: 'free', rights: 'محرّر وليس مكتبة صور؛ راجع حقوق الصور التي تفتحها بنفسك.',
    url: 'https://www.photopea.com/', termsUrl: 'https://www.photopea.com/learn/', verifiedAt: '2026-12-28'
  },
  {
    id: 'canva', name: 'Canva', mark: 'C', category: 'tool', summary: 'قوالب سريعة للملصقات والمنشورات والعروض، مع إخراج PDF وPNG وJPG.',
    features: ['قوالب ومقاسات جاهزة', 'خطة مجانية وأدوات مدفوعة', 'ميزات الذكاء الاصطناعي لها حدود استخدام'],
    access: 'خطة مجانية؛ Pro وBusiness مدفوعتان. الأسعار والميزات تختلف حسب البلد، وبدل AI يتغير حسب الأداة.', accessKind: 'freemium', rights: 'تحقق من ترخيص كل عنصر مميز ومن إعدادات PDF/CMYK قبل تسليم المطبعة.',
    url: 'https://www.canva.com/', termsUrl: 'https://www.canva.com/pricing/', verifiedAt: '2026-12-28'
  },
  {
    id: 'adobe-express', name: 'Adobe Express', mark: 'Ae', category: 'tool', summary: 'تصميم سريع وقوالب وتحرير صور من Adobe للمحتوى التسويقي.',
    features: ['قوالب ومواد Adobe Stock محدودة في بعض الأدوات', 'خطة مجانية وخطة Premium', 'إزالة الخلفية وتغيير المقاسات ضمن الميزات المدفوعة'],
    access: 'خطة مجانية؛ Premium مدفوعة. لا توجد حصة يومية ثابتة معلنة هنا؛ راجع الحساب والبلد.', accessKind: 'freemium', rights: 'تختلف حقوق عناصر Stock والميزات التجريبية؛ تحقّق من شروط العنصر قبل الطباعة التجارية.',
    url: 'https://www.adobe.com/express/', termsUrl: 'https://www.adobe.com/express/pricing', verifiedAt: '2026-12-28'
  },
  {
    id: 'krita', name: 'Krita', mark: 'K', category: 'tool', summary: 'برنامج رسم وطلاء رقمي مجاني ومفتوح المصدر، مناسب للرسوم والتوضيح.',
    features: ['فرش وطبقات ومثبتات رسم', 'برنامج سطح مكتب', 'مفتوح المصدر بترخيص GPL'],
    access: 'مجاني ومفتوح المصدر؛ يمكن دعم المشروع اختيارياً.', accessKind: 'open', rights: 'برنامج تصميم؛ لا يمنح ترخيصاً تلقائياً للأعمال أو الصور المستوردة.',
    url: 'https://krita.org/en/', termsUrl: 'https://krita.org/en/about/license/', verifiedAt: '2026-12-28'
  },
  {
    id: 'gimp', name: 'GIMP', mark: 'G', category: 'tool', summary: 'محرّر صور سطح مكتب مفتوح المصدر للتعديل والترميم والتصميم.',
    features: ['طبقات وأدوات معالجة صور', 'Windows وmacOS وLinux', 'إدارة ألوان لسير عمل رقمي ومطبوع'],
    access: 'مجاني ومفتوح المصدر؛ بترخيص GPL.', accessKind: 'open', rights: 'تحقق من حقوق الصورة والعناصر التي تعدّلها؛ GIMP أداة وليست ترخيصاً للمحتوى.',
    url: 'https://www.gimp.org/', termsUrl: 'https://www.gimp.org/about/COPYING', verifiedAt: '2026-12-28'
  },
  {
    id: 'upscayl', name: 'Upscayl / Real-ESRGAN', mark: 'AI', category: 'tool', summary: 'تكبير بالذكاء الاصطناعي على الجهاز؛ يتطلب بطاقة متوافقة مع Vulkan. في هذا البرنامج يُنزّل المحرك المفتوح اختياريًا.',
    features: ['تكبير 2× أو 4×', 'معالجة محلية بلا حصة يومية', 'الأفضل للصور منخفضة الدقة؛ لا يصلح كل ضبابية'],
    access: 'مجاني ومفتوح المصدر؛ يحتاج Vulkan GPU. تنزيل المكوّن من الإصدار الرسمي.', accessKind: 'open', rights: 'قد يستنتج النموذج تفاصيل غير مؤكدة؛ راجع الوجوه والنصوص قبل الطباعة.',
    url: 'https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan', termsUrl: 'https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan/releases', verifiedAt: '2026-12-28'
  },
  {
    id: 'pexels', name: 'Pexels', mark: 'Pe', category: 'photo', summary: 'صور وفيديوهات مجانية عالية الدقة للمشاريع والتصميم والطباعة.',
    features: ['صور وفيديو', 'رابط بحث جاهز', 'ترخيص يسمح بالاستخدام التجاري وفق القيود'],
    access: 'مجاني؛ لا يلزم إسناد عادةً. API للمطورين يحتاج مفتاحاً، وحدّه الافتراضي 200 طلب/ساعة و20,000/شهر.', accessKind: 'free', rights: 'لا تبيع الملف دون تعديل، ولا توحِ بتأييد الأشخاص/العلامات ولا تستخدمه علامة تجارية.',
    url: 'https://www.pexels.com/search/', termsUrl: 'https://www.pexels.com/license/', verifiedAt: '2026-12-28'
  },
  {
    id: 'unsplash', name: 'Unsplash', mark: 'U', category: 'photo', summary: 'مكتبة صور فوتوغرافية فنية كبيرة بدقة عالية.',
    features: ['صور مجانية قابلة للتعديل', 'الاستخدام التجاري مسموح وفق الترخيص', 'رابط بحث مباشر'],
    access: 'مجاني. API منفصل للمطورين: مفتاح وتطبيق مسجل؛ وضع التجربة الافتراضي 50 طلباً/ساعة.', accessKind: 'free', rights: 'لا تبع الصورة دون تعديل جوهري، ولا تجمع الصور لإنشاء خدمة منافسة؛ تحقّق من الحقوق الإضافية للأشخاص والعلامات.',
    url: 'https://unsplash.com/s/photos/', termsUrl: 'https://unsplash.com/license', verifiedAt: '2026-12-28'
  },
  {
    id: 'pixabay', name: 'Pixabay', mark: 'Pi', category: 'photo', summary: 'صور ورسوم وفيديو وصوت؛ يتضمن محتوى متجهات ويمكن البحث عن الشفاف.',
    features: ['صور ورسوم ومتجهات', 'مجاني من دون إسناد وفق ملخص الترخيص', 'API اختياري للمطورين بمفتاح'],
    access: 'مجاني. API: حتى 100 طلب/60 ثانية افتراضياً؛ يلزم تخزين الاستعلامات مؤقتاً 24 ساعة.', accessKind: 'free', rights: 'لا توزّع الملف منفرداً ولا تستخدم العلامات أو الشعارات الظاهرة على سلع تجارية دون إذن.',
    url: 'https://pixabay.com/images/search/', termsUrl: 'https://pixabay.com/service/license-summary/', verifiedAt: '2026-12-28'
  },
  {
    id: 'openverse', name: 'Openverse', mark: 'O', category: 'photo', summary: 'محرك بحث للصور والوسائط المفتوحة الترخيص، يجمع نتائج من مصادر متعددة.',
    features: ['ابحث عن أعمال مفتوحة أو ملكية عامة', 'مرشحات للترخيص والمصدر', 'افتح سجل العمل الأصلي'],
    access: 'مجاني للبحث؛ لا توجد حصة مستخدم يومية معروضة في موقع البحث.', accessKind: 'free', rights: 'ليس كل ملف CC0؛ تحقق من صفحة المصدر ونوع الترخيص والإسناد لكل نتيجة قبل الاستخدام.',
    url: 'https://openverse.org/', termsUrl: 'https://openverse.org/', verifiedAt: '2026-12-28'
  },
  {
    id: 'wikimedia', name: 'Wikimedia Commons', mark: 'W', category: 'photo', summary: 'مستودع للصور والرسوم والخرائط التاريخية والعلمية عالية الدقة.',
    features: ['ملفات أصلية بأحجام كبيرة', 'ترخيص مستقل لكل ملف', 'تتوفر أعمال ملكية عامة وCreative Commons'],
    access: 'مجاني للتصفح والتنزيل؛ ليست هناك حصة تنزيل يومية معلنة.', accessKind: 'free', rights: 'افتح صفحة الملف نفسه: قد يلزم إسناد أو رابط الترخيص أو ShareAlike؛ وافحص حقوق الأشخاص والعلامات.',
    url: 'https://commons.wikimedia.org/wiki/Special:MediaSearch', termsUrl: 'https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia', verifiedAt: '2026-12-28'
  },
  {
    id: 'freesvg', name: 'FreeSVG', mark: 'F', category: 'png', summary: 'رسوم متجهة SVG وصور PNG بخلفية شفافة، منها تصاميم جاهزة للقص والطباعة.',
    features: ['تنزيل SVG وPNG', 'الموقع يذكر CC0/ملكية عامة', 'ملفات قابلة للتحرير في Inkscape وIllustrator'],
    access: 'مجاني؛ يذكر الموقع أن موارده CC0 للاستخدام التجاري.', accessKind: 'open', rights: 'افحص صفحة الملف وتأكد من أصله وعناصر العلامات أو الشخصيات قبل الاستخدام التجاري.',
    url: 'https://freesvg.org/', termsUrl: 'https://freesvg.org/', verifiedAt: '2026-12-28'
  },
  {
    id: 'openclipart', name: 'Openclipart', mark: 'OC', category: 'png', summary: 'قصاصات ورسوم توضيحية بصيغ متجهة، نافعة للملصقات والمواد البسيطة.',
    features: ['رسوم Clipart قابلة للتنزيل', 'مناسبة للتعديل وإعادة التلوين', 'CC0 بحسب سياسة الموقع'],
    access: 'مجاني؛ يضع الموقع الأعمال ضمن CC0 ويمكن استخدامها تجارياً.', accessKind: 'open', rights: 'أعد فحص الصفحة لأي استثناءات محلية متعلقة بالعلامات أو حقوق الأشخاص.',
    url: 'https://openclipart.org/', termsUrl: 'https://openclipart.org/share', verifiedAt: '2026-12-28'
  },
  {
    id: 'svgrepo', name: 'SVG Repo', mark: 'SVG', category: 'png', summary: 'أيقونات ورسوم متجهة قابلة للتنزيل، مفيدة للواجهات والملصقات والعناصر الصغيرة.',
    features: ['بحث وتصفية للأيقونات', 'تنزيل وتحرير SVG', 'ترخيص قد يختلف بين الأصول'],
    access: 'كتالوج مجاني؛ راجع الترخيص المعروض لكل ملف، فبعض الملفات لها إسناد أو شروط أخرى.', accessKind: 'free', rights: 'لا تعِد بيع الملف كما هو؛ صفحة الترخيص تذكر استثناءات، خصوصاً أصول العلامات التجارية.',
    url: 'https://www.svgrepo.com/', termsUrl: 'https://www.svgrepo.com/page/licensing', verifiedAt: '2026-12-28'
  }
]
