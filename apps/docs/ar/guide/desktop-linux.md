---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 97e7e139093d
i18n_hash_version: 2
---
# SnapOtter لنظام Linux {#snapotter-for-linux}

يشغّل تطبيق سطح المكتب من SnapOtter الأدوات نفسها الموجودة في صورة Docker على حاسوبك، دون الحاجة إلى Docker. وهو مبني لأنظمة Linux بمعالجات Intel وAMD بعمارة 64 بت، ومُختبَر على Ubuntu 24.04.

## التثبيت {#install}

هناك ثلاث طرق للتثبيت، وكلها تعطي التطبيق نفسه. تأتي حزمة `.deb` وملف AppImage من [صفحة التنزيل](https://snapotter.com/download)، والروابط المباشرة هي `https://dl.snapotter.com/latest/snapotter_amd64.deb` و`https://dl.snapotter.com/latest/SnapOtter.AppImage`. تظهر أرقام الإصدارات في الأمثلة أدناه؛ استخدم اسم الملف الذي حفظته.

- **حزمة `.deb` (موصى بها)** لأنظمة Ubuntu وDebian وما يشبهها:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **مستودع apt** إذا أردت أن يُبقي `apt upgrade` تطبيق SnapOtter محدَّثًا. وهو اختياري: تثبيت حزمة `.deb` لا يضيفه. على Ubuntu 24.04 وDebian 12 وما بعدهما:

  ```bash
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL https://dl.snapotter.com/apt/snapotter.asc -o /etc/apt/keyrings/snapotter.asc
  sudo tee /etc/apt/sources.list.d/snapotter.sources >/dev/null <<'EOF'
  Types: deb
  URIs: https://dl.snapotter.com/apt
  Suites: stable
  Components: main
  Architectures: amd64
  Signed-By: /etc/apt/keyrings/snapotter.asc
  EOF
  sudo apt update
  sudo apt install snapotter
  ```

  يشهد المفتاح لهذا المستودع وحده، لأن `Signed-By` يربطه بهذا المصدر فقط. لإيقاف استخدام المستودع، احذف `/etc/apt/sources.list.d/snapotter.sources` و`/etc/apt/keyrings/snapotter.asc`.

- **AppImage** للتوزيعات الأخرى. اجعله قابلًا للتنفيذ ثم شغّله:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  إذا ظهرت الرسالة `No suitable fusermount binary found`، ثبّت FUSE 3 (`sudo apt install fuse3` على Ubuntu). أو شغّله باستخدام `--appimage-extract-and-run`، الذي يفك نحو 270 ميغابايت في `/tmp` في كل مرة تشغّله فيها.

## التشغيل الأول {#first-run}

عند أول تشغيل ينزّل التطبيق بيئة تشغيل SnapOtter (نحو 2.5 غيغابايت)، ويتحقق من توقيعها ومجموعها الاختباري، ثم يفكها إلى نحو 7.5 غيغابايت. احتفظ بنحو 15 غيغابايت من المساحة الحرة. تستغرق عمليات التشغيل اللاحقة بضع ثوانٍ ولا تحتاج إلى الشبكة.

يتحقق التطبيق من وجود إصدارات جديدة. يمكنك إيقاف ذلك من قائمة SnapOtter (راجع [التحديثات](#updates)).

تتضمن شاشة الإعداد خانة **Share anonymous usage and crash reports**. وهي لا ترسل أسماء ملفات ولا محتوياتها ولا أي بيانات شخصية، ويمكنك تغييرها لاحقًا من Settings.

### الإذن لمرة واحدة (AppImage على Ubuntu 24.04 وما بعده) {#sandbox-permission}

يعالج SnapOtter ملفاتك داخل بيئة معزولة (sandbox) (`bwrap`، من مشروع bubblewrap). يقيّد Ubuntu 24.04 وما بعده نوع العزل الذي يحتاجه، لذا لا بد من جهة تمنحه.

- تأتي حزمة `.deb` بنسختها الخاصة من `bwrap` في `/usr/lib/snapotter/bwrap`، مع ملف تعريف AppArmor في `/usr/share/snapotter/snapotter-bwrap.apparmor`. على الأنظمة التي تفرض قيودًا على البيئة المعزولة (Ubuntu 24.04 وما بعده)، تنسخ الحزمة ملف التعريف إلى `/etc/apparmor.d/snapotter-bwrap` وتحمّله نيابةً عنك.
- لا يستطيع AppImage تثبيت ملفات على مستوى النظام بنفسه، لذلك يطلب الإذن مرة واحدة. انقر **Add the permission** وأدخل كلمة المرور. ويمكنك فعل الشيء نفسه من الطرفية بالأمر:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  يستخدم `pkexec` لوضع نسخة من `bwrap` في `/usr/local/lib/snapotter/bwrap`، وعندما يدعم AppArmor في هذا النظام ملف التعريف يثبّته في `/etc/apparmor.d/snapotter-bwrap-local`. يسمّي ملف التعريف ذلك الملف وحده، فيبقى `/usr/bin/bwrap` مقيَّدًا كما كان.

في التوزيعات التي لا تقيّد البيئة المعزولة، لا حاجة إلى أي من الخطوتين.

## فتح الملفات {#open-files}

يظهر SnapOtter في قائمة **Open With** في مدير الملفات لأنواع الملفات التي تقبلها أدواته. فتح ملف مدعوم بهذه الطريقة، أو تمريره على سطر الأوامر باستخدام `snapotter <file>` أو `./SnapOtter-<version>.AppImage <file>`، ينقل النافذة قيد التشغيل إلى المقدمة ويحمّل الملف في أداة مناسبة. أما سحب ملف إلى نافذة SnapOtter فيضعه في منطقة رفع الأداة المفتوحة.

## التحقق من التنزيل {#verify}

لكل إصدار ملف `SHA256SUMS` بجانب المثبّتات، ولحزمة `.deb` وAppImage توقيعات minisign. استخدم الروابط المُرقَّمة بالإصدار من [صفحة التنزيل](https://snapotter.com/download)، لأن ملف المجاميع الاختبارية يسرد أسماء الملفات مع أرقام الإصدارات (`snapotter_<version>_amd64.deb`، وليس الاسم المستعار `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

للتحقق من ملف المجاميع الاختبارية نفسه، ثبّت [minisign](https://jedisct1.github.io/minisign/) وشغّل:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

المفتاح العام هو السطر الثاني من قيمة `current` بعد فك ترميز base64 في [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) داخل المستودع. يستخدم التطبيق المفتاح نفسه للتحقق من بيئة التشغيل ومن تحديثاته. ويمكنك التحقق من حزمة `.deb` أو AppImage مباشرةً بالطريقة نفسها، باستخدام `<file>.minisig`.

## التحديثات {#updates}

يتحقق SnapOtter من `dl.snapotter.com` بحثًا عن إصدار جديد بعد دقيقة من بدء التشغيل ثم مرة واحدة كل يوم. لا يحمل الطلب أي معرّف، وهو منفصل عن التحليلات: أوقفه عبر **Check for Updates Automatically** في قائمة SnapOtter، واستخدم **Check for Updates…** متى شئت. عند توفر إصدار جديد يسألك SnapOtter قبل أن ينزّل أي شيء. يحدّث AppImage نفسه بنفسه: يتحقق SnapOtter من توقيع التنزيل، ويستبدل ملف AppImage، ثم يعيد التشغيل، ويسألك مجددًا أولًا إذا كان هناك ما يزال قيد التشغيل. أما تثبيت `.deb` فلا يستطيع استبدال نفسه دون صلاحيات root، لذلك يخبرك SnapOtter بالإصدار الجديد ويفتح صفحة التنزيل بدلًا من ذلك.

## أين توجد الأشياء {#where-things-live}

| ماذا | أين |
|---|---|
| بيئة التشغيل وملفاتك والإعدادات | `~/.local/share/snapotter/` (ملفاتك وقاعدة البيانات في مجلد `data/` داخله) |
| السجلات | `~/.local/share/snapotter/logs/` |
| الملفات التي تنزّلها من التطبيق | مجلد التنزيلات لديك |

إذا كان `XDG_DATA_HOME` معيَّنًا، فسيكون المجلد `$XDG_DATA_HOME/snapotter/` بدلًا من ذلك.

## مساحة القرص المنخفضة {#low-disk}

يراقب SnapOtter المساحة الحرة حيث توجد بياناتك. دون 5 غيغابايت يعرض تحذيرًا. ودون 2 غيغابايت يوقف بيئة التشغيل قبل أن تبدأ عمليات الكتابة بالفشل، ويعيد تشغيلها بعد أن تفرغ مساحة وتختار **Try again**.

## وحدة معالجة الرسومات (GPU) {#gpu}

استخدام GPU مفعّل افتراضيًا. عند تثبيت تعريف NVIDIA يسلّم SnapOtter وحدة GPU إلى أدوات الذكاء الاصطناعي تلقائيًا، وبدونه يشغّلها على المعالج. لإجبار التشغيل على المعالج، أغلق SnapOtter، وعيّن `"gpu": "off"` في `~/.local/share/snapotter/shell.json`، ثم شغّله مجددًا.

## ما تحميه البيئة المعزولة وما لا تحميه {#sandbox-limits}

- نافذة SnapOtter نفسها وحدها تستطيع استخدام التطبيق. فهو يستمع على `127.0.0.1` فقط، ويرفض الطلبات القادمة من صفحات الويب في متصفحك، ويحصل على مفتاح جلسة جديد عند كل تشغيل.
- بيئة التشغيل للقراءة فقط داخل البيئة المعزولة، فلا يستطيع ملف خبيث تغيير البرامج التي تفتح الملفات اللاحقة.
- لا تحميك من البرامج الأخرى التي تشغّلها بصفتك المستخدم نفسه. فهي تستطيع أصلًا قراءة ملفاتك، كما تستطيع قراءة مفتاح جلسة التطبيق الجاري (من `/proc/<pid>/environ`) وكلمات مرور قاعدة البيانات في `~/.local/share/snapotter/data/.embedded-db-secrets`.
- تحتفظ عمليات البيئة المعزولة بعضويات مجموعات المستخدم. ولا يهم ذلك إلا في العرضين للقراءة فقط لـ`/sys` و`resolv.conf` اللذين تشاركهما البيئة المعزولة مع المضيف.

## استكشاف الأخطاء وإصلاحها {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): شغّل `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap`، أو أعد تثبيت الحزمة.
- **"The permission couldn't be added"** (AppImage): حاول مرة أخرى، وتأكد من أن وكيل مصادقة polkit يعمل. فلا يستطيع `pkexec` طلب كلمة المرور بدونه.
- **"Port 1349 is in use"**: أغلق البرنامج الذي يستخدمه وانقر **Try again**، أو انقر **Use a different port**. المنفذ الجديد يعيد ضبط التفضيلات التي تحفظها النافذة، مثل السمة واللغة والتوقيعات المحفوظة والحفظ التلقائي في المحرر.
- **أي شيء آخر**: تتضمن بطاقة الخطأ **Copy diagnostics**، التي تستثني اسم المستخدم ومجلد المنزل، و**Repair runtime**، التي تنزّل بيئة التشغيل مجددًا وتبقي ملفاتك.

## إلغاء التثبيت {#uninstall}

لحذف بيئة التشغيل وملفاتك وإعداداتك من داخل التطبيق، اختر **إزالة بيانات SnapOtter…** من قائمة SnapOtter. يطلب تأكيدًا، ويوقف SnapOtter، ويحذف بياناته وبيانات تخزين النافذة، ويعيد فتح شاشة الإعداد.

تؤدي إزالة التطبيق بأي من الطريقتين أدناه إلى ترك ملفاتك في `~/.local/share/snapotter/`. احذف ذلك المجلد إن لم تكن تريدها.

- **حزمة `.deb`:** اسم الحزمة `snapotter` (والملف المنزَّل هو `snapotter_<version>_amd64.deb`). شغّل:

  ```bash
  sudo apt remove snapotter
  ```

  يزيل هذا التطبيق ونسخته من `bwrap` وملف تعريف AppArmor الخاص به.
- **AppImage:** شغّله مرة واحدة باستخدام `--remove-sandbox-helper`. سيطلب كلمة المرور، ثم يحذف `/usr/local/lib/snapotter/bwrap` و`/etc/apparmor.d/snapotter-bwrap-local`. بعد ذلك احذف ملف AppImage. حذف الملف أولًا يترك الاثنين خلفه، لأن لا شيء آخر يزيلهما.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
