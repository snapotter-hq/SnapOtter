---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 9ba3b066768d
i18n_hash_version: 2
---
# Linux के लिए SnapOtter {#snapotter-for-linux}

SnapOtter का डेस्कटॉप ऐप वही टूल आपके अपने कंप्यूटर पर चलाता है जो Docker इमेज में मिलते हैं, और इसके लिए Docker की ज़रूरत नहीं पड़ती। यह 64-बिट Intel और AMD Linux के लिए बना है और Ubuntu 24.04 पर टेस्ट किया गया है।

## इंस्टॉल करें {#install}

इंस्टॉल करने के तीन तरीके हैं, और तीनों में ऐप एक ही है। `.deb` और AppImage [डाउनलोड पेज](https://snapotter.com/download) से मिलते हैं, और सीधे लिंक `https://dl.snapotter.com/latest/snapotter_amd64.deb` और `https://dl.snapotter.com/latest/SnapOtter.AppImage` हैं। नीचे के उदाहरणों में वर्शन नंबर दिखते हैं; आपने जो फ़ाइल सेव की है, उसका नाम इस्तेमाल करें।

- **`.deb` (अनुशंसित)** Ubuntu, Debian और उनसे मिलते-जुलते डिस्ट्रो के लिए:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **apt repository** अगर आप चाहते हैं कि `apt upgrade` SnapOtter को अप-टू-डेट रखे। यह वैकल्पिक है: `.deb` इंस्टॉल करने पर यह अपने आप नहीं जुड़ता। Ubuntu 24.04, Debian 12 और उसके बाद के वर्शन पर:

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

  यह की (key) सिर्फ़ इसी repository की गवाही देती है, क्योंकि `Signed-By` इसे इसी एक स्रोत से बाँध देता है। repository का इस्तेमाल बंद करने के लिए `/etc/apt/sources.list.d/snapotter.sources` और `/etc/apt/keyrings/snapotter.asc` हटा दें।

- **AppImage** दूसरे डिस्ट्रो के लिए। इसे executable बनाएँ और चलाएँ:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  अगर यह `No suitable fusermount binary found` कहे, तो FUSE 3 इंस्टॉल करें (Ubuntu पर `sudo apt install fuse3`)। या इसे `--appimage-extract-and-run` के साथ चलाएँ, जो हर बार शुरू करने पर लगभग 270 MB `/tmp` में अनपैक करता है।

## पहली बार चलाना {#first-run}

पहली बार खोलने पर SnapOtter का रनटाइम (लगभग 2.5 GB) डाउनलोड होता है, उसका सिग्नेचर और चेकसम जाँचा जाता है, और उसे अनपैक करके लगभग 7.5 GB किया जाता है। लगभग 15 GB जगह खाली रखें। बाद में खोलने में कुछ सेकंड लगते हैं और नेटवर्क की ज़रूरत नहीं पड़ती।

ऐप नए वर्शन की जाँच करता है। आप इसे SnapOtter मेनू में बंद कर सकते हैं ([अपडेट](#updates) देखें)।

सेटअप स्क्रीन पर **Share anonymous usage and crash reports** चेकबॉक्स है। यह कोई फ़ाइल नाम, फ़ाइल की सामग्री या निजी जानकारी नहीं भेजता, और आप इसे बाद में सेटिंग में बदल सकते हैं।

### एक बार की अनुमति (Ubuntu 24.04 और उसके बाद पर AppImage) {#sandbox-permission}

SnapOtter आपकी फ़ाइलों को एक सैंडबॉक्स (bubblewrap प्रोजेक्ट का `bwrap`) के अंदर प्रोसेस करता है। Ubuntu 24.04 और उसके बाद के वर्शन इस तरह के सैंडबॉक्स पर पाबंदी लगाते हैं, इसलिए किसी को इसकी अनुमति देनी पड़ती है।

- `.deb` अपने साथ `bwrap` की अपनी कॉपी `/usr/lib/snapotter/bwrap` पर और एक AppArmor प्रोफ़ाइल `/usr/share/snapotter/snapotter-bwrap.apparmor` पर लाता है। जिन सिस्टम पर सैंडबॉक्स प्रतिबंधित होता है (Ubuntu 24.04 और बाद के संस्करण), वहाँ पैकेज प्रोफ़ाइल को `/etc/apparmor.d/snapotter-bwrap` पर कॉपी करके आपके लिए लोड कर देता है।
- AppImage खुद सिस्टम-स्तर पर फ़ाइलें इंस्टॉल नहीं कर सकता, इसलिए वह एक बार पूछता है। **Add the permission** पर क्लिक करें और अपना पासवर्ड डालें। टर्मिनल से यही काम इस तरह किया जा सकता है:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  यह `pkexec` का इस्तेमाल करके `bwrap` की एक कॉपी `/usr/local/lib/snapotter/bwrap` पर रखता है और जब इस सिस्टम का AppArmor प्रोफ़ाइल स्वीकार करता है, तो उसे `/etc/apparmor.d/snapotter-bwrap-local` पर इंस्टॉल करता है। प्रोफ़ाइल सिर्फ़ उसी एक फ़ाइल का नाम लेती है, इसलिए `/usr/bin/bwrap` उतना ही प्रतिबंधित रहता है जितना पहले था।

जिन डिस्ट्रो में सैंडबॉक्स पर पाबंदी नहीं है, वहाँ इनमें से किसी कदम की ज़रूरत नहीं।

## फ़ाइलें खोलना {#open-files}

SnapOtter उन फ़ाइल प्रकारों के लिए आपके फ़ाइल प्रबंधक के **Open With** मेन्यू में दिखता है जिन्हें उसके टूल स्वीकार करते हैं। किसी समर्थित फ़ाइल को इस तरह खोलने पर, या उसे कमांड लाइन पर `snapotter <file>` या `./SnapOtter-<version>.AppImage <file>` के साथ देने पर चल रही विंडो सामने आती है और फ़ाइल किसी मेल खाते टूल में लोड होती है। SnapOtter विंडो पर फ़ाइल खींचने पर वह खुले टूल के अपलोड क्षेत्र में चली जाती है।

## अपना डाउनलोड सत्यापित करें {#verify}

हर रिलीज़ में इंस्टॉलरों के साथ एक `SHA256SUMS` फ़ाइल होती है, और `.deb` तथा AppImage के minisign सिग्नेचर होते हैं। [डाउनलोड पेज](https://snapotter.com/download) के वर्शन वाले लिंक इस्तेमाल करें, क्योंकि चेकसम फ़ाइल में वर्शन वाले फ़ाइल नाम दर्ज होते हैं (`snapotter_<version>_amd64.deb`, न कि `latest/` उपनाम)।

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

चेकसम फ़ाइल को खुद जाँचने के लिए [minisign](https://jedisct1.github.io/minisign/) इंस्टॉल करें और चलाएँ:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

पब्लिक की रिपॉज़िटरी में [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) में `current` के base64-डिकोड किए गए मान की दूसरी पंक्ति है। ऐप अपना रनटाइम और अपडेट जाँचने के लिए यही की इस्तेमाल करता है। आप `.deb` या AppImage को भी सीधे इसी तरह सत्यापित कर सकते हैं, `<file>.minisig` के साथ।

## अपडेट {#updates}

SnapOtter शुरू होने के एक मिनट बाद और फिर दिन में एक बार `dl.snapotter.com` पर नए वर्शन की जाँच करता है। अनुरोध में कोई पहचानकर्ता नहीं होता, और यह एनालिटिक्स से अलग है: SnapOtter मेनू में **Check for Updates Automatically** से इसे बंद करें, और जब चाहें **Check for Updates…** इस्तेमाल करें। नया वर्शन मिलने पर SnapOtter कुछ भी डाउनलोड करने से पहले पूछता है। AppImage खुद को अपडेट कर लेता है: SnapOtter डाउनलोड का सिग्नेचर जाँचता है, AppImage फ़ाइल बदलता है और रीस्टार्ट करता है, और अगर कुछ चल रहा हो तो पहले फिर से पूछता है। `.deb` से किया गया इंस्टॉल root के बिना खुद को नहीं बदल सकता, इसलिए SnapOtter आपको नए वर्शन की सूचना देता है और डाउनलोड पेज खोल देता है।

## चीज़ें कहाँ रहती हैं {#where-things-live}

| क्या | कहाँ |
|---|---|
| रनटाइम, आपकी फ़ाइलें, सेटिंग | `~/.local/share/snapotter/` (आपकी फ़ाइलें और डेटाबेस इसके `data/` फ़ोल्डर में हैं) |
| लॉग | `~/.local/share/snapotter/logs/` |
| ऐप से डाउनलोड की गई फ़ाइलें | आपका Downloads फ़ोल्डर |

अगर `XDG_DATA_HOME` सेट है, तो फ़ोल्डर इसके बजाय `$XDG_DATA_HOME/snapotter/` होता है।

## कम डिस्क स्पेस {#low-disk}

SnapOtter उस जगह की खाली स्पेस पर नज़र रखता है जहाँ आपका डेटा है। 5 GB से कम होने पर वह चेतावनी दिखाता है। 2 GB से कम होने पर वह लिखने में गड़बड़ी शुरू होने से पहले रनटाइम बंद कर देता है, और जगह खाली करके **Try again** चुनने पर उसे फिर शुरू करता है।

## GPU {#gpu}

GPU का इस्तेमाल डिफ़ॉल्ट रूप से चालू है। NVIDIA ड्राइवर इंस्टॉल होने पर SnapOtter अपने AI टूल को अपने आप GPU देता है, और ड्राइवर न हो तो उन्हें CPU पर चलाता है। CPU पर ही चलाने के लिए SnapOtter बंद करें, `~/.local/share/snapotter/shell.json` में `"gpu": "off"` सेट करें, और उसे फिर शुरू करें।

## सैंडबॉक्स क्या बचाता है, और क्या नहीं {#sandbox-limits}

- सिर्फ़ SnapOtter की अपनी विंडो ही ऐप का इस्तेमाल कर सकती है। यह सिर्फ़ `127.0.0.1` पर सुनता है, आपके ब्राउज़र के वेब पेजों के अनुरोध ठुकरा देता है, और हर बार शुरू होने पर नई सेशन की (key) बनाता है।
- सैंडबॉक्स के अंदर रनटाइम रीड-ओनली है, इसलिए कोई हानिकारक फ़ाइल उन प्रोग्रामों को नहीं बदल सकती जो बाद की फ़ाइलें खोलते हैं।
- यह उन दूसरे प्रोग्रामों से नहीं बचाता जिन्हें आप अपने ही यूज़र के रूप में चलाते हैं। वे आपकी फ़ाइलें पहले से पढ़ सकते हैं। वे चल रहे ऐप की सेशन की (`/proc/<pid>/environ` से) और `~/.local/share/snapotter/data/.embedded-db-secrets` में रखे डेटाबेस पासवर्ड भी पढ़ सकते हैं।
- सैंडबॉक्स की प्रोसेस आपके यूज़र की ग्रुप सदस्यताएँ बनाए रखती हैं। यह सिर्फ़ `/sys` और `resolv.conf` के उन रीड-ओनली व्यू के लिए मायने रखता है जिन्हें सैंडबॉक्स होस्ट के साथ साझा करता है।

## समस्या निवारण {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` चलाएँ, या पैकेज फिर से इंस्टॉल करें।
- **"The permission couldn't be added"** (AppImage): फिर से कोशिश करें, और जाँचें कि polkit authentication agent चल रहा है। इसके बिना `pkexec` आपसे पासवर्ड नहीं माँग सकता।
- **"Port 1349 is in use"**: इस पोर्ट का इस्तेमाल कर रहे प्रोग्राम को बंद करें और **Try again** पर क्लिक करें, या **Use a different port** पर क्लिक करें। नया पोर्ट उन पसंदों को रीसेट कर देता है जो विंडो सँभालकर रखती है, जैसे थीम, भाषा, सेव किए गए सिग्नेचर और एडिटर का ऑटोसेव।
- **बाकी सब कुछ**: एरर कार्ड में **Copy diagnostics** है, जो आपका यूज़रनेम और होम फ़ोल्डर छोड़ देता है, और **Repair runtime** है, जो रनटाइम फिर से डाउनलोड करता है और आपकी फ़ाइलें रखता है।

## अनइंस्टॉल करें {#uninstall}

ऐप के अंदर से SnapOtter का रनटाइम, अपनी फ़ाइलें और सेटिंग्स हटाने के लिए SnapOtter मेनू में **SnapOtter डेटा हटाएँ…** चुनें। यह निश्चित करने के लिए पूछता है, SnapOtter रोकता है, उसका डेटा और विंडो स्टोरेज हटाता है, और सेटअप स्क्रीन फिर से खोलता है।

नीचे दिए गए किसी भी तरीके से ऐप हटाने पर आपकी फ़ाइलें `~/.local/share/snapotter/` में रहती हैं। अगर आपको वे नहीं चाहिए तो वह फ़ोल्डर हटा दें।

- **`.deb`:** पैकेज का नाम `snapotter` है (डाउनलोड की गई फ़ाइल `snapotter_<version>_amd64.deb` है)। चलाएँ:

  ```bash
  sudo apt remove snapotter
  ```

  इससे ऐप, उसकी `bwrap` कॉपी और उसकी AppArmor प्रोफ़ाइल हट जाती है।
- **AppImage:** इसे एक बार `--remove-sandbox-helper` के साथ चलाएँ। यह आपका पासवर्ड माँगता है, फिर `/usr/local/lib/snapotter/bwrap` और `/etc/apparmor.d/snapotter-bwrap-local` हटा देता है। इसके बाद AppImage फ़ाइल हटा दें। फ़ाइल को पहले हटाने पर ये दोनों रह जाते हैं, क्योंकि इन्हें कोई और नहीं हटाता।

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
