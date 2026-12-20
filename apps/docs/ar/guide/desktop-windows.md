---
i18n_source_hash: dca1667bc6d4
i18n_provenance: machine
i18n_output_hash: b83dde6341a6
i18n_hash_version: 2
---
# SnapOtter لنظام Windows {#snapotter-for-windows}

يشغّل تطبيق سطح المكتب من SnapOtter الأدوات نفسها الموجودة في صورة Docker على حاسوبك الشخصي، دون الحاجة إلى Docker. وهو يشغّل SnapOtter داخل WSL 2، نظام Windows الفرعي لـ Linux المرفق مع Windows، ولا تستطيع التحدث إليه إلا نافذة SnapOtter. وهو مبني لحواسيب Intel وAMD بعمارة 64 بت ومُختبَر على Windows 10 22H2 (الإصدار 19045).

## المتطلبات {#requirements}

- Windows 11، أو Windows 10 الإصدار 2004 (البنية 19041) أو أحدث، على حاسوب x64. نظام Windows على معالجات Arm غير مدعوم بعد.
- WSL 2. إذا لم يكن مثبّتًا، يعرض SnapOtter تثبيته لك (راجع [التشغيل الأول](#first-run)).
- تفعيل المحاكاة الافتراضية للعتاد (Intel VT-x أو AMD-V). تكون مفعّلة أصلًا في معظم الحواسيب.
- نحو 15 غيغابايت من مساحة القرص الحرة للإعداد الأول: تنزيل بحجم 2 غيغابايت، و7 غيغابايت بعد الفك، و5 غيغابايت متاحة للعمل.
- ذاكرة RAM بحجم 8 غيغابايت أو أكثر. يحتاج التعرّف على النص (OCR) وأدوات الذكاء الاصطناعي إلى ألا تقل ذاكرة WSL عن 4.5 غيغابايت.

## التثبيت {#install}

1. نزّل المثبّت من [صفحة التنزيل](https://snapotter.com/download) (الرابط المباشر: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) وافتحه. يُثبَّت لمستخدمك فقط ولا يطلب صلاحيات المسؤول.
2. افتح SnapOtter من قائمة Start.

### SmartScreen {#smartscreen}

المثبّت موقَّع عبر Azure Artifact Signing. يبني Windows SmartScreen السمعة لكل ناشر ولكل ملف، لذا فبينما يكون الإصدار الجديد حديثًا قد يظهر "Windows protected your PC" أو "unrecognized app". إذا حدث ذلك، فانقر بزر الفأرة الأيمن على المثبّت، وافتح **Properties**، وتحقق في تبويب **Digital Signatures** من أن التوقيع صالح وأن الموقِّع هو CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. ثم اختر **More info** و**Run anyway**. وللتأكد من أن الملف هو ما نشرناه فعلًا، [تحقق من التنزيل](#verify) أولًا.

### التحقق من التنزيل {#verify}

لكل إصدار ملف `SHA256SUMS` بجانب المثبّتات. تربط صفحة التنزيل بالمثبّت المُرقَّم بالإصدار، وهو الذي يطابق اسمه ملف المجاميع الاختبارية. في PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

قارن النتيجة بالسطر الخاص بذلك الملف في `SHA256SUMS`. ملف المجاميع الاختبارية موقَّع أيضًا بـ[minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`)؛ والمفتاح العام هو السطر الثاني من قيمة `current` بعد فك ترميز base64 في [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) داخل المستودع.

## التشغيل الأول {#first-run}

عند أول تشغيل يفحص التطبيق حاسوبك، ثم ينزّل بيئة تشغيل SnapOtter (نحو 2 غيغابايت)، ويتحقق من توقيعها ومجموعها الاختباري، ويفكها. على حاسوبنا المحمول الذي اختبرنا عليه (Intel Core i7-8550U بذاكرة 16 غيغابايت) استغرق التشغيل الأول كله نحو 4 دقائق على شبكة محلية سريعة. وتحدد سرعة التنزيل لديك معظم ذلك.

يتحقق التطبيق من وجود إصدارات جديدة. يمكنك إيقاف ذلك من قائمة SnapOtter (راجع [التحديثات](#updates)).

تتضمن شاشة الإعداد خانة **Share anonymous usage and crash reports**. وهي لا ترسل أسماء ملفات ولا محتوياتها ولا أي بيانات شخصية، ويمكنك تغييرها لاحقًا من Settings.

إذا لم يكن WSL مثبّتًا بعد، يعرض SnapOtter بطاقة **Install WSL**. يتطلب التثبيت إذن المسؤول ثم إعادة تشغيل. اختر **Restart now**، أو **Later** لتعيد التشغيل بنفسك. بعد تسجيل الدخول مجددًا يُفتح SnapOtter من جديد ويكمل من حيث توقف.

## بدء التشغيل والإيقاف {#startup-and-shutdown}

بعد الإعداد يكون SnapOtter جاهزًا خلال نحو 30 ثانية على الحاسوب المحمول المستخدم في الاختبار. وإغلاق النافذة يوقف كل شيء بسلاسة خلال نحو 5 ثوانٍ.

## الذاكرة وأدوات الذكاء الاصطناعي {#memory-and-ai}

لدى WSL حد واحد للذاكرة، تتشاركه كل توزيعات Linux لديك وDocker Desktop. يُضبط في `%USERPROFILE%\.wslconfig`، وهو افتراضيًا نصف ذاكرة RAM. إذا كانت ذاكرة WSL أقل من 4.5 غيغابايت، يعرض SnapOtter بطاقة تقول إن OCR وأدوات الذكاء الاصطناعي لن تعمل. ويمكنك:

- **السماح لـ WSL باستخدام ذاكرة أكبر.** لا يغيّر SnapOtter الملف `.wslconfig` إلا إذا حددت الخانة التي تقول إنك تفهم أن ذلك يعيد تشغيل WSL. يوقف إعادة التشغيل هذه توزيعات Linux الأخرى لديك وDocker Desktop لوقت قصير. ويحفظ SnapOtter نسخة احتياطية من الملف بجواره أولًا (`.wslconfig.snapotter-<time>.bak`).
- **المتابعة دون OCR والذكاء الاصطناعي.** كل ما عدا ذلك يعمل.

لتغييرها بنفسك، عيّن `memory=` ضمن `[wsl2]` في `%USERPROFILE%\.wslconfig`، ثم شغّل `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

عمل OCR على الحاسوب المحمول ذي 16 غيغابايت الذي اختبرنا عليه، حيث استطاع WSL استخدام 12 غيغابايت.

## ما ستراه في Windows {#what-youll-see}

- يظهر توزيع Linux باسم **SnapOtter** في قائمة ملفات تعريف Windows Terminal وتحت **Linux** في File Explorer. وهو يحتوي على بيئة تشغيل SnapOtter وملفاتك. اتركه في مكانه: إزالته تحذف مكتبة SnapOtter لديك.
- لا يلمس SnapOtter إلا توزيعته الخاصة. فلا يشغّل توزيعاتك الأخرى ولا يوقفها ولا يغيّرها، باستثناء إعادة تشغيل WSL التي توافق عليها في بطاقة الذاكرة.
- لا تستطيع التوزيعة الوصول إلى محرك الأقراص C: ولا تشغيل برامج Windows. يعطّل SnapOtter كليهما لها.

## مساحة القرص {#disk-space}

تحتفظ توزيعة SnapOtter بكل شيء على قرص افتراضي واحد، `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`، ويكبر مع استخدامك لـ SnapOtter. يضع SnapOtter علامة "متفرّق" (sparse) على هذا القرص، فيستعيد Windows المساحة عند حذف الملفات داخله. لا يسمح WSL بذلك إلا والقرص غير مستخدم، لذا إذا كانت توزيعة أخرى أو Docker Desktop تُبقي WSL قيد التشغيل، فيحدث ذلك في أول مرة يكون فيها WSL خاملًا. ويصف WSL الأقراص المتفرقة بأنها تجريبية.

## التحديثات {#updates}

يتحقق SnapOtter من `dl.snapotter.com` بحثًا عن إصدار جديد بعد دقيقة من بدء التشغيل ثم مرة واحدة كل يوم. لا يحمل الطلب أي معرّف، وهو منفصل عن التحليلات: أوقفه عبر **Check for Updates Automatically** في قائمة SnapOtter، واستخدم **Check for Updates…** متى شئت. عند توفر إصدار جديد يسألك SnapOtter قبل أن ينزّل أي شيء. ثم يتحقق من توقيع التنزيل ويشغّل المثبّت، ويبدأ SnapOtter من جديد عند الانتهاء. وإذا كان هناك ما يزال قيد التشغيل، مثل مهمة أو عملية رفع، فإنه يسألك مجددًا أولًا. تبقى مكتبتك في توزيعة SnapOtter.

## مساحة القرص المنخفضة {#low-disk}

يفحص SnapOtter المساحة الحرة في المحرك الذي يحتوي بياناته. دون 5 غيغابايت يعرض تحذيرًا. ودون 2 غيغابايت يوقف بيئة التشغيل قبل أن تبدأ عمليات الكتابة بالفشل، ويعيد تشغيلها بعد أن تفرغ مساحة وتختار **Try again**.

## أين توجد الأشياء {#where-things-live}

| ماذا | أين |
|---|---|
| التطبيق والسجلات والإعدادات | `%LOCALAPPDATA%\SnapOtter\` |
| بيئة التشغيل وملفاتك | قرص WSL في `%LOCALAPPDATA%\SnapOtter\wsl\` |
| الملفات التي تنزّلها من التطبيق | مجلد التنزيلات لديك |

## ما الذي يحميه وما الذي لا يحميه {#security-limits}

- نافذة SnapOtter نفسها وحدها تستطيع استخدام التطبيق. فهو يستمع على `127.0.0.1` فقط، ويرفض الطلبات القادمة من صفحات الويب في متصفحك، ويحصل على مفتاح جلسة جديد عند كل تشغيل.
- لا تستطيع حسابات مستخدمي Windows الأخرى على الحاسوب استخدامه دون ذلك المفتاح، وتعود توزيعات WSL إلى المستخدم الذي أنشأها.
- لا يحميك من البرامج الأخرى التي تشغّلها بصفتك المستخدم نفسه. فهي تستطيع أصلًا قراءة ملفاتك، ويمكنها فتح توزيعة SnapOtter باستخدام `wsl -d SnapOtter`، مما يتيح لها بيئة التشغيل ومكتبتك ومفتاح جلسة التطبيق الجاري وكلمات مرور قاعدة البيانات.

## استكشاف الأخطاء وإصلاحها {#troubleshooting}

- **"Windows protected your PC"** عند فتح المثبّت: راجع [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: يحتاج SnapOtter إلى Windows 10 الإصدار 2004 (البنية 19041) أو أحدث. ثبّت أحدث تحديثات Windows، ثم افتح SnapOtter مجددًا.
- **"SnapOtter doesn't run on Windows on Arm yet"**: يحتاج التطبيق إلى حاسوب x64. ما زال بإمكانك تشغيل SnapOtter باستخدام [Docker](/ar/guide/getting-started) على حاسوب آخر.
- **"Turn on virtualization to run SnapOtter"**: أعد التشغيل إلى إعدادات البرنامج الثابت (firmware) في حاسوبك (غالبًا F2 أو F10 أو Del أو Esc مباشرة بعد التشغيل)، وفعّل Intel Virtualization Technology (VT-x) أو AMD-V أو SVM Mode، ثم افتح SnapOtter مجددًا. وإذا كانت مفعّلة أصلًا، فافتح "Turn Windows features on or off" وتحقق من Virtual Machine Platform.
- **"WSL still isn't ready"** بعد إعادة التشغيل: افتح PowerShell بصفة مسؤول، وشغّل `wsl --install --no-distribution`، وأعد التشغيل إذا طلب Windows ذلك، ثم افتح SnapOtter مجددًا.
- **"WSL localhost forwarding is off"**: الملف `%USERPROFILE%\.wslconfig` لديك يحتوي `localhostForwarding=false`، فلا تستطيع النافذة الوصول إلى SnapOtter داخل WSL. غيّره إلى الأسطر أدناه، وشغّل `wsl --shutdown`، ثم اختر **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: راجع [الذاكرة وأدوات الذكاء الاصطناعي](#memory-and-ai).
- **"Port 1349 is in use"**: أغلق البرنامج الذي يستخدمه وانقر **Try again**، أو انقر **Use a different port**. المنفذ الجديد يعيد ضبط التفضيلات التي تحفظها النافذة، مثل السمة واللغة والتوقيعات المحفوظة والحفظ التلقائي في المحرر.
- **أي شيء آخر**: تتضمن بطاقة الخطأ **Copy diagnostics**، التي تستثني اسم المستخدم ومجلد المنزل، و**Repair runtime**، التي تنزّل بيئة التشغيل مجددًا وتبقي ملفاتك.

## إلغاء التثبيت {#uninstall}

افتح **Settings > Apps**، وحدد **SnapOtter** واختر **Uninstall**. يسأل برنامج إلغاء التثبيت إن كان سيحذف بيانات التطبيق:

- اترك الخانة غير محددة للاحتفاظ بمكتبتك. تبقى توزيعة SnapOtter وقرصها، وإعادة تثبيت SnapOtter تلتقطهما من جديد.
- حدّدها لإزالة كل شيء، بما في ذلك توزيعة SnapOtter وقرصها. لا تُمس توزيعاتك الأخرى.
