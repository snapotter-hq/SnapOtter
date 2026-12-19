---
description: "Référence du moteur d'IA avec tous les outils de ML locaux. Suppression d'arrière-plan, agrandissement, OCR, détection de visages, restauration de photos, et plus encore."
i18n_source_hash: f061640f805e
i18n_provenance: machine
i18n_output_hash: 191cc366cc8c
i18n_hash_version: 2
---

# Référence du moteur d'IA {#ai-engine-reference}

Le package `@snapotter/ai` coordonne les outils natifs et les environnements d'exécution Python pour les opérations ML locales. La plupart des outils ML utilisent un Python sidecar persistant pour des démarrages à chaud rapides. OCR est intentionnellement séparé : `fast` invoque le binaire natif Tesseract, tandis que `balanced` et `best` utilisent un JSONL persistant dédié dispatcher épinglé à la génération RapidOCR active et immuable sous `/data/ai/v3`. Chaque requête contient un generation lease. Lors d'une mise à niveau, SnapOtter exécute un smoke test sur le candidat avant l'activation, passe atomiquement au nouveau dispatcher, puis draine l'ancienne génération avant garbage collection.

NVIDIA CUDA est détecté automatiquement et utilisé par les environnements d'exécution qui le prennent en charge. OCR utilise CPU sur chaque hôte, y compris les systèmes dotés de GPU NVIDIA, évitant ainsi CUDA et le couplage de pilotes pour cet outil.

L'accélération par iGPU Intel/AMD via VA-API, Quick Sync ou OpenCL n'est pas prise en charge pour l'inférence d'IA aujourd'hui. Le mappage de `/dev/dri` dans un conteneur n'accélère pas ces outils du sidecar Python à moins qu'un GPU NVIDIA compatible CUDA ne soit disponible.

21 outils d'IA du sidecar Python répartis sur quatre modalités (image, audio, vidéo, document), plus 2 outils avec des capacités d'IA optionnelles. Tous les modèles s'exécutent localement : aucune connexion Internet requise après le téléchargement initial des modèles.


## Architecture {#architecture}

```
Node.js Tool Route
      |
      v
 @snapotter/ai bridge.ts
      | (stdin/stdout JSON + stderr progress events)
      v
 +-- Native Tesseract + Ghostscript (fast image/PDF OCR)
 |
 +-- Isolated OCR runtime (persistent JSONL dispatcher)
 |     `-- RapidOCR + ONNX Runtime CPU + pinned PP-OCR models
 |
 `-- Python dispatcher (persistent process, "ai" profile)
      |
      |-- remove_bg.py        (rembg / BiRefNet)
      |-- upscale.py          (RealESRGAN)
      |-- inpaint.py          (LaMa ONNX)
      |-- outpaint.py         (LaMa canvas expansion)
      |-- detect_faces.py     (MediaPipe)
      |-- face_landmarks.py   (MediaPipe landmarks)
      |-- enhance_faces.py    (GFPGAN / CodeFormer)
      |-- colorize.py         (DDColor)
      |-- alt_text.py         (BLIP image captioning)
      |-- noise_removal.py    (SCUNet / tiered denoising)
      |-- red_eye_removal.py  (landmark + color analysis)
      |-- restore.py          (scratch repair + enhancement + denoising)
      |-- transcribe.py       (faster-whisper speech-to-text)
      |-- stem_separation.py  (Demucs music stem separation)
      +-- install_feature.py  (on-demand bundle installer)
```

Un profil de répartiteur « docs » distinct remplace la liste d'autorisation d'IA par des scripts de traitement de documents (`doc_pagecount`, `doc_health`, `doc_flatten`, `doc_redact`, `doc_text`, `doc_to_word`, `doc_metadata`, `doc_html_pdf`) et ignore les lourdes importations de ML.

**Délais d'expiration :** 300 s par défaut ; l'OCR et la suppression d'arrière-plan BiRefNet disposent de 600 s.

## Groupes de fonctionnalités {#feature-bundles}

Les modèles d'IA sont regroupés par pile de dépendances partagée, et non par une archive par outil. Un groupe de fonctionnalités peut activer plusieurs outils lorsqu'ils utilisent la même famille de modèles, les mêmes wheels Python ou les mêmes bibliothèques natives. Cela permet de réduire la taille de l'image Docker publiée et d'éviter de stocker des copies en double des mêmes modèles de détourage d'arrière-plan, de détection de visages, d'OCR, de restauration et de reconnaissance vocale.

L'image Docker contient l'application ainsi que l'environnement d'exécution commun. Les grandes archives de modèles sont téléchargées à la demande dans le volume persistant `/data/ai`, puis réutilisées par chaque outil qui en a besoin. Si un groupe est déjà installé parce qu'un autre outil en avait besoin, l'activation d'un nouvel outil dépendant ne télécharge pas ce groupe à nouveau.

La plupart des outils d'IA nécessitent un ou plusieurs ensembles de fonctionnalités avant de pouvoir s'exécuter. L'interface utilisateur d'administration les installe par outil via `POST /api/v1/admin/tools/:toolId/features/install`, qui résout la liste complète des bundles, ignore les bundles déjà installés et met en file d'attente uniquement les téléchargements manquants. Par exemple, l'activation de Passport Photo sur une nouvelle instance met en file d'attente `background-removal` et `face-detection` ; l'activer une fois la suppression de l'arrière-plan déjà installée ne met en file d'attente que `face-detection`. OCR est l'exception car `fast` n'a pas besoin de pack ; installez son environnement d'exécution précis en option via l'interface utilisateur ou `POST /api/v1/admin/features/ocr/install`.

| Groupe | Taille | Plancher de mémoire CPU | Groupe de dépendances partagé | Outils qui l'utilisent |
|--------|------|------------------|-------------------------|-------------------|
| `background-removal` | 4-5 Go | 4 Go de RAM (~2,5 Go libres) | détourage d'arrière-plan rembg / BiRefNet | remove-background, passport-photo, transparency-fixer, background-replace, blur-background |
| `face-detection` | 30-60 Mo | 2 Go de RAM (~0,5 Go libres) | détection de visages et points de repère MediaPipe | blur-faces, red-eye-removal, smart-crop |
| `object-eraser-colorize` | 1-2 Go | 4 Go de RAM (~2 Go libres) | remplissage/extension par LaMa et DDColor | erase-object, colorize, ai-canvas-expand |
| `inpaint-hq` | 5-7 Go | 8 Go de RAM (~6 Go libres) | remplissage de haute qualité par Stable Diffusion 1.5 | erase-object (`qualityMode: "hq"`) |
| `upscale-enhance` | 5-6 Go | 4 Go de RAM (~2,5 Go libres) | RealESRGAN, GFPGAN / CodeFormer, débruitage | upscale, enhance-faces, noise-removal |
| `blip-image-captioning` | 2-3 GB | 4 Go de RAM (~3 Go libres) | Salesforce BLIP image captioning | alt-text |
| `photo-restoration` | 4-5 Go | 4 Go de RAM (~3 Go libres) | pipeline de réparation des rayures et de restauration | restore-photo |
| `ocr` | ~208-234 MiB téléchargé / ~409-488 MiB installé | 4 GiB de mémoire effective configurée (`fast` fonctionne avec 2 Go) | Modèles RapidOCR 3.9.1, ONNX Runtime 1.20.1 et PP-OCR épinglés en option | ocr, ocr-pdf (`balanced` et `best` uniquement) |
| `transcription` | 800-900 Mo | 4 Go de RAM (~2 Go libres) | modèles de reconnaissance vocale faster-whisper | transcribe-audio, auto-subtitles |
| `stem-separation` | 2-3 GB | 4 Go de RAM (~4 Go libres) | Demucs htdemucs and htdemucs_ft music stem separation | stem-separation |

Outils avec des dépendances multi-groupes :

| Outil | Groupes requis | Pourquoi |
|------|------------------|-----|
| `passport-photo` | `background-removal`, `face-detection` | Supprime l'arrière-plan, puis utilise les points de repère du visage pour cadrer le recadrage selon les règles des photos de passeport et de pièce d'identité. |
| `enhance-faces` | `upscale-enhance`, `face-detection` | Détecte les visages avant d'exécuter l'amélioration GFPGAN ou CodeFormer sur les régions de visage sélectionnées. |

Un outil n'est disponible que lorsque tous ses bundles requis sont installés. Deux bundles sont facultatifs plutôt que requis : le niveau `fast` intégré d'OCR reste disponible sans le pack OCR, et `erase-object` fonctionne sur le modèle LaMa de `object-eraser-colorize` que `inpaint-hq` soit installé ou non ; le pack `inpaint-hq` facultatif ne fait que le passer au mode haute qualité basé sur la diffusion. Les installations partielles sont valides et sont gérées de manière incrémentielle : les bundles installés sont réutilisés, les bundles manquants sont affichés sous forme de téléchargements et les installations en file d'attente s'exécutent une par une afin que l'environnement Python partagé ne soit pas modifié simultanément.

### Téléchargement via un miroir {#downloading-through-a-mirror}

Les archives des bundles et le runtime OCR précis se téléchargent depuis huggingface.co. Lorsque cet hôte est bloqué ou lent, définissez `HF_ENDPOINT` sur le conteneur de l'application avec un miroir Hugging Face, par exemple `HF_ENDPOINT=https://hf-mirror.com`. Chaque téléchargement de bundle et le runtime OCR l'utilisent, y compris le téléchargeur de secours et le lien de téléchargement manuel dans une erreur d'installation. Utilisez une URL `https` sans identifiants ; l'installation du runtime OCR refuse tout le reste. L'intégrité ne dépend pas du miroir : chaque archive de bundle est vérifiée par rapport à son SHA-256 et l'index du runtime OCR est signé, donc un miroir qui sert des fichiers altérés fait échouer l'installation. L'exception est `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1` : les téléchargements du runtime qui comblent un poids de modèle manquant utilisent aussi `HF_ENDPOINT`, et ces poids ne sont pas vérifiés par somme de contrôle, donc ne combinez les deux qu'avec un miroir de confiance. Si le serveur accède plutôt à Internet via un proxy, consultez [Proxy sortant et autorité de certification privée](/fr/guide/deployment#outbound-proxy-and-private-ca).

### Installer tous les bundles d'un coup {#installing-every-bundle-at-once}

Dans **Paramètres → Fonctionnalités IA**, le bouton **Tout installer** met en file d'attente tous les bundles que l'hôte peut exécuter. Il ignore tout ce qui est déjà installé, ignore les bundles signalés comme incompatibles avec l'hôte et réessaie une fois un bundle en échec avant de passer au suivant. Pour une instance normale, ce bouton est la réponse complète, et rien de ce qui suit n'est nécessaire.

Prévoyez d'abord l'espace disque. Ensemble, les bundles occupent environ 24 à 30 Go une fois installés, et ils sont stockés dans `/data/ai` sur le volume de données plutôt que dans l'image, si bien qu'ils survivent à un `docker compose down` et à la recréation du conteneur. Vous les installez une fois par hôte, pas une fois par mise à niveau.

Pour un provisionnement sans surveillance, où personne ne cliquera sur quoi que ce soit, envoyez chaque bundle au point de terminaison d'installation avec une clé d'API d'administration. Le serveur les met en file d'attente, vous pouvez donc envoyer les dix sans attendre :

```bash
KEY=si_your_admin_key
for b in background-removal face-detection object-eraser-colorize inpaint-hq \
         upscale-enhance blip-image-captioning photo-restoration ocr transcription \
         stem-separation; do
  curl -sX POST -H "Authorization: Bearer $KEY" \
    http://localhost:1349/api/v1/admin/features/$b/install
done
```

Chaque appel renvoie `202` avec un `jobId` et un indicateur `queued` : `false` pour celui qui démarre immédiatement, `true` pour les autres. Un bundle déjà installé renvoie `409` et peut être ignoré sans risque, ce qui rend la boucle rejouable. Interrogez `GET /api/v1/features` pour suivre la progression ; une fois l'exécution terminée, chaque bundle affiche `installed`.

Deux choses à prévoir. Le bundle `ocr` exécute une vérification préalable de compatibilité avec l'hôte et refuse les hôtes en dessous de son minimum signé, si bien qu'il peut échouer alors que les sept autres réussissent (voir [Installation précise du runtime OCR](#accurate-ocr-runtime-installation)). Et `POST /api/v1/admin/features/reset` renvoie `409` tant qu'une installation est en cours : une exécution partielle doit donc aller au bout, ou le conteneur doit être redémarré, avant que l'environnement puisse être effacé.

`AI_PRELOAD_BUNDLES` sur le conteneur de l'application met les mêmes installations en file au démarrage, et `snapotter-features preload --bundles all` les exécute une fois dans un conteneur en marche, sans clé d'administrateur dans les deux cas (voir [Outils d'IA](/fr/guide/configuration#ai-tools)).

### Installation précise du runtime OCR {#accurate-ocr-runtime-installation}

Le pack OCR précis est un moteur d'exécution spécifique à la plate-forme pour le conteneur officiel Linux amd64 ou Linux arm64. Les deux versions utilisent Python 3.12. Les deux versions exécutent RapidOCR via `CPUExecutionProvider` de ONNX Runtime, de sorte que le même pack fonctionne sur les hôtes CPU uniquement et NVIDIA Docker. Le temps d'exécution précis nécessite au moins 4 GiB de mémoire effective : la limite cgroup du conteneur configuré, sinon la mémoire hôte. Un système inférieur au minimum de compatibilité signé est rejeté avant le téléchargement. Cette exigence ne s’applique pas au Fast OCR intégré. Les builds Bare-metal sont rejetées car leurs libc et Python ABI ne peuvent pas être déduits en toute sécurité ; Fast OCR reste disponible lorsque l'hôte fournit Tesseract et Ghostscript. Fast prend en charge `auto`, `en`, `de`, `es`, `fr`, `zh` et `ja`, mais pas le coréen (`ko`) ni l'arabe (`ar`). Le coréen et l'arabe nécessitent donc un runtime précis pris en charge et un niveau `balanced` ou `best` ; les hôtes non pris en charge reçoivent une réponse d'incompatibilité explicite plutôt qu'un repli silencieux vers Fast.

L'artefact facultatif correspond à environ 208 à 234 MiB compressés et 409 à 488 MiB extraits, selon l'architecture. L'index signé lie le nombre exact d'octets compressés et extraits appliqué par le programme d'installation. Tesseract intégré ajoute environ 25 MiB à l'image officielle et ne nécessite aucun fichier dans `/data/ai`.

L'installation en ligne récupère un index de version signé et l'artefact exact adressé au contenu pour la plate-forme actuelle. SnapOtter vérifie la signature d'index Ed25519, la taille de l'artefact, le résumé SHA-256, les résumés de modèle, les chemins, les modes de fichier et le smoke test intermédiaire avant d'activer atomiquement la nouvelle génération. Un échec d’installation laisse la génération saine précédente active.

Pour une installation isolée, téléchargez à la fois le `ocr-runtime-index.json` de la version et l'archive d'exécution OCR correspondante sur `POST /api/v1/admin/features/import` à l'aide de champs en plusieurs parties nommés `index` et `archive`. L'importation hors ligne applique les mêmes vérifications de signature, de hachage, d'extraction, de compatibilité et de test de fumée que l'installation en ligne ; une archive sans son index signé de confiance est rejetée.

---

## Suppression d'arrière-plan {#background-removal}

**Route de l'outil :** `remove-background`  
**Modèle :** rembg avec BiRefNet (par défaut) ou variantes U2-Net

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `model` | string | - | Variante du modèle (remplacement optionnel) |
| `backgroundType` | string | `"transparent"` | L'un de : `transparent`, `color`, `gradient`, `blur`, `image` |
| `backgroundColor` | string | - | Couleur hexadécimale pour un arrière-plan uni |
| `gradientColor1` | string | - | Première couleur du dégradé |
| `gradientColor2` | string | - | Deuxième couleur du dégradé |
| `gradientAngle` | number | - | Angle du dégradé en degrés |
| `blurEnabled` | boolean | - | Activer l'effet de flou d'arrière-plan |
| `blurIntensity` | number (0-100) | - | Intensité du flou |
| `shadowEnabled` | boolean | - | Activer l'ombre portée sur le sujet |
| `shadowOpacity` | number (0-100) | - | Opacité de l'ombre |
| `outputFormat` | string | - | Format de sortie : `png`, `webp`, ou `avif` |
| `edgeRefine` | integer (0-3) | - | Niveau d'affinement des bords |
| `decontaminate` | boolean | - | Supprimer le débordement de couleur sur les bords |

## Remplacement d'arrière-plan {#background-replace}

**Route de l'outil :** `background-replace`  
**Modèle :** rembg / BiRefNet (partagé avec remove-background)

Supprime l'arrière-plan et le remplace par une couleur unie ou un dégradé.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `backgroundType` | `"color"` \| `"gradient"` | `"color"` | Mode d'arrière-plan |
| `color` | string | `"#ffffff"` | Couleur hexadécimale de l'arrière-plan (lorsque `backgroundType` vaut `color`) |
| `gradientColor1` | string | - | Première couleur hexadécimale du dégradé |
| `gradientColor2` | string | - | Deuxième couleur hexadécimale du dégradé |
| `gradientAngle` | integer (0-360) | `180` | Angle du dégradé en degrés |
| `feather` | integer (0-20) | `0` | Rayon d'adoucissement des bords |
| `format` | `"png"` \| `"webp"` | `"png"` | Format de sortie |

## Flou d'arrière-plan {#blur-background}

**Route de l'outil :** `blur-background`  
**Modèle :** rembg / BiRefNet (partagé avec remove-background)

Applique un flou à l'arrière-plan tout en gardant le sujet net.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `intensity` | integer (1-100) | `50` | Intensité du flou |
| `feather` | integer (0-20) | `0` | Rayon d'adoucissement des bords |
| `format` | `"png"` \| `"webp"` | `"png"` | Format de sortie |

## Agrandissement d'image {#image-upscaling}

**Route de l'outil :** `upscale`  
**Modèle :** RealESRGAN (avec repli Lanczos lorsqu'il est indisponible)

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `scale` | number | `2` | Facteur d'agrandissement |
| `model` | string | `"auto"` | Variante du modèle |
| `faceEnhance` | boolean | `false` | Appliquer une passe d'amélioration des visages GFPGAN |
| `denoise` | number | `0` | Force du débruitage |
| `format` | string | `"auto"` | Remplacement du format de sortie |
| `quality` | number | `95` | Qualité de sortie (1-100) |

## OCR / Extraction de texte {#ocr-text-extraction}

**Route de l'outil :** `ocr`  
**Modèles :** Tesseract (`fast`) ; RapidOCR avec les petits modèles PP-OCRv6 (`balanced`) ; Modèles moyens PP-OCRv6 avec notation de variantes calibrée (`best`)

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `quality` | `"fast"` \| `"balanced"` \| `"best"` | Dynamique | Niveau de traitement. Une qualité omise sélectionne le niveau disponible le plus élevé dans cet ordre : `best`, `balanced`, `fast`. Le coréen et l'arabe ne sélectionnent jamais `fast` ; sans niveau précis, la requête renvoie l'erreur d'installation ou de compatibilité du runtime précis |
| `language` | string | `"auto"` | Langue : `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `ar`. Fast ne prend pas en charge `ko` ni `ar` |
| `enhance` | booléen | Dépend du niveau | Améliorer le contraste local. Fast l'applique directement ; les niveaux précis conservent la variante uniquement lorsque la notation calibrée améliore OCR. Activé par défaut pour le meilleur |
| `engine` | chaîne | - | Alias ​​de compatibilité obsolète. Mappe `tesseract` à `fast` et la valeur `paddleocr` héritée à `balanced` ; il ne charge pas PaddlePaddle |

Renvoie le texte extrait ainsi que les métadonnées de provenance : moteur, qualité demandée et réelle, appareil, fournisseur, état de dégradation, avertissements et versions d'exécution/modèle précises, le cas échéant. Les demandes de qualité explicites ne retombent jamais sur un autre niveau. Si `balanced` ou `best` n'est pas disponible, API renvoie `FEATURE_NOT_INSTALLED` ou `FEATURE_INCOMPATIBLE` au lieu d'exécuter silencieusement `fast`. Un Fast explicite, ou l'alias historique `tesseract`, avec le coréen ou l'arabe renvoie `FEATURE_INCOMPATIBLE`, `compatibilityReason`: `fast-korean-unsupported` ou `fast-arabic-unsupported` et des instructions sur le pack précis avant la mise en file de la tâche.

## OCR de PDF {#pdf-ocr}

**Route de l'outil :** `ocr-pdf`  
**Modèles :** Même système de niveaux que l'OCR d'image

Extrait le texte de documents PDF numérisés à l'aide d'un OCR alimenté par IA, page par page.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `quality` | `"fast"` \| `"balanced"` \| `"best"` | Dynamique | Niveau de traitement. Une qualité omise sélectionne le niveau disponible le plus élevé dans cet ordre : `best`, `balanced`, `fast`. Le coréen et l'arabe ne sélectionnent jamais `fast` ; sans niveau précis, la requête renvoie l'erreur d'installation ou de compatibilité du runtime précis |
| `language` | string | `"auto"` | Langue : `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `ar`. Fast ne prend pas en charge `ko` ni `ar` |
| `pages` | string | `"all"` | Sélection de pages : `"all"`, `"1-3"`, `"1,3,5"` |
| `enhance` | booléen | Dépend du niveau | Améliorer le contraste local. Fast l'applique directement ; les niveaux précis conservent la variante uniquement lorsque la notation calibrée améliore OCR. Activé par défaut pour le meilleur |
| `engine` | chaîne | - | Alias ​​de compatibilité obsolète. Mappe `tesseract` à `fast` et la valeur `paddleocr` héritée à `balanced` ; il ne charge pas PaddlePaddle |

Les mêmes règles de non-rétrogradation et de compatibilité pour le coréen et l'arabe s'appliquent à PDF OCR. Les pages PDF sont rastérisées avant la reconnaissance, et une requête peut sélectionner au maximum `MAX_OCR_PDF_PAGES` pages (50 par défaut ; 0 signifie illimité).

## Floutage de visages / PII {#face-pii-blur}

**Route de l'outil :** `blur-faces`  
**Modèle :** détection de visages MediaPipe

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `blurRadius` | number (1-100) | `30` | Rayon du flou gaussien |
| `sensitivity` | number (0-1) | `0.5` | Seuil de confiance de détection |

## Amélioration des visages {#face-enhancement}

**Route de l'outil :** `enhance-faces`  
**Modèles :** GFPGAN, CodeFormer

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `model` | `"auto"` \| `"gfpgan"` \| `"codeformer"` | `"auto"` | Modèle d'amélioration |
| `strength` | number (0-1) | `0.8` | Force de l'amélioration |
| `sensitivity` | number (0-1) | `0.5` | Seuil de détection de visages |
| `onlyCenterFace` | boolean | `false` | Améliorer uniquement le visage le plus central |

## Colorisation par IA {#ai-colorization}

**Route de l'outil :** `colorize`  
**Modèle :** DDColor (avec repli OpenCV DNN)

Convertit les photos en noir et blanc ou en niveaux de gris en couleur.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `intensity` | number (0-1) | `1.0` | Force de la saturation des couleurs |
| `model` | `"auto"` \| `"ddcolor"` \| `"opencv"` | `"auto"` | Variante du modèle |

## Suppression du bruit {#noise-removal}

**Route de l'outil :** `noise-removal`  
**Modèle :** SCUNet (pipeline de débruitage à plusieurs niveaux)

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `tier` | `"quick"` \| `"balanced"` \| `"quality"` \| `"maximum"` | `"balanced"` | Niveau de traitement |
| `strength` | number (0-100) | `50` | Force du débruitage |
| `detailPreservation` | number (0-100) | `50` | Quantité de détails à préserver ; une valeur plus élevée conserve plus de texture |
| `colorNoise` | number (0-100) | `30` | Force de réduction du bruit de couleur |
| `format` | string | `"original"` | Format de sortie : `original`, `png`, `jpeg`, `webp`, `avif`, `jxl` |
| `quality` | number (1-100) | `90` | Qualité d'encodage de sortie |

## Suppression des yeux rouges {#red-eye-removal}

**Route de l'outil :** `red-eye-removal`

Détecte les points de repère du visage, localise les régions des yeux et corrige la sursaturation du canal rouge.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `sensitivity` | number (0-100) | `50` | Seuil de détection des pixels rouges |
| `strength` | number (0-100) | `70` | Force de la correction |
| `format` | string | - | Remplacement du format de sortie (optionnel) |
| `quality` | number (1-100) | `90` | Qualité de sortie |

## Restauration de photos {#photo-restoration}

**Route de l'outil :** `restore-photo`

Pipeline en plusieurs étapes pour les photos anciennes ou endommagées : détection et réparation des rayures/déchirures, amélioration des visages, débruitage et colorisation optionnelle.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `scratchRemoval` | boolean | `true` | Détecter et réparer les rayures, les déchirures |
| `faceEnhancement` | boolean | `true` | Appliquer une passe d'amélioration des visages |
| `fidelity` | number (0-1) | `0.7` | Force de l'amélioration des visages (plus élevé = plus conservateur) |
| `denoise` | boolean | `true` | Appliquer une passe de débruitage |
| `denoiseStrength` | number (0-100) | `25` | Force du débruitage |
| `colorize` | boolean | `false` | Coloriser après la restauration |
| `colorizeStrength` | number (0-100) | `85` | Intensité de la colorisation |

## Photo d'identité {#passport-photo}

**Route de l'outil :** `passport-photo`  
**Modèles :** points de repère du visage MediaPipe + suppression d'arrière-plan BiRefNet

Flux de travail en deux phases : analyser (détecter le visage + supprimer l'arrière-plan) puis générer (recadrer, redimensionner, disposer en mosaïque). Prend en charge plus de 37 pays répartis sur 6 régions.

### Phase 1 : Analyser {#phase-1-analyze}

`POST /api/v1/tools/image/passport-photo/analyze`

Accepte un fichier image (multipart). Renvoie les données des points de repère du visage, un aperçu en base64 et les dimensions de l'image.

### Phase 2 : Générer {#phase-2-generate}

`POST /api/v1/tools/image/passport-photo/generate`

Accepte un corps JSON contenant les résultats de la Phase 1 ainsi que les paramètres de génération :

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `jobId` | string | (requis) | ID de tâche de la Phase 1 |
| `filename` | string | (requis) | Nom de fichier d'origine de la Phase 1 |
| `countryCode` | string | (requis) | Code de pays ISO (par ex., `US`, `GB`, `IN`) |
| `documentType` | string | `"passport"` | Type de document |
| `bgColor` | string | `"#FFFFFF"` | Couleur d'arrière-plan hexadécimale |
| `printLayout` | string | `"none"` | Disposition d'impression : `none`, `4x6`, `a4`, `letter` |
| `maxFileSizeKb` | number | `0` | Taille de fichier maximale en Ko (0 = aucune limite) |
| `dpi` | number (72-1200) | `300` | DPI de sortie |
| `customWidthMm` | number | - | Largeur personnalisée en mm (remplace la spécification du pays) |
| `customHeightMm` | number | - | Hauteur personnalisée en mm (remplace la spécification du pays) |
| `zoom` | number (0.5-3) | `1` | Facteur de zoom |
| `adjustX` | number | `0` | Ajustement de la position horizontale |
| `adjustY` | number | `0` | Ajustement de la position verticale |
| `landmarks` | object | (requis) | Points de repère de la Phase 1 |
| `imageWidth` | number | (requis) | Largeur de l'image de la Phase 1 |
| `imageHeight` | number | (requis) | Hauteur de l'image de la Phase 1 |
| `clientJobId` | string | (généré) | Votre propre identifiant de tâche pour le flux de progression |

La génération s'exécute comme une tâche en file d'attente : `200` avec le résultat dans la fenêtre d'attente synchrone, `202` avec un identifiant de tâche au-delà. Consultez [Photo d'identité](/fr/tools/image/passport-photo#phase-2-generate) pour les détails.

## Effacement d'objets (remplissage) {#object-erasing-inpainting}

**Route de l'outil :** `erase-object`  
**Modèle :** LaMa via ONNX Runtime

Le masque est envoyé en tant que **deuxième partie de fichier** (nom de champ `mask`), et non en base64. Les pixels blancs du masque indiquent les zones à effacer. Les paramètres `format` et `quality` sont envoyés en tant que champs de formulaire de premier niveau.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `file` | file | (requis) | Image source (multipart) |
| `mask` | file | (requis) | Image de masque (multipart, nom de champ `mask`, blanc = effacer) |
| `format` | string | `"auto"` | Format de sortie : `auto`, `png`, `jpg`, `jpeg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| `quality` | integer (1-100) | `95` | Qualité de sortie |

Accéléré par CUDA lorsqu'un GPU NVIDIA est disponible.

## Extension de canevas par IA {#ai-canvas-expand}

**Route de l'outil :** `ai-canvas-expand`  
**Modèle :** extension basée sur LaMa

Étend le canevas d'une image dans n'importe quelle direction et remplit les nouvelles zones avec un contenu généré par IA qui correspond à l'image existante.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `extendTop` | integer | `0` | Pixels à étendre en haut |
| `extendRight` | integer | `0` | Pixels à étendre à droite |
| `extendBottom` | integer | `0` | Pixels à étendre en bas |
| `extendLeft` | integer | `0` | Pixels à étendre à gauche |
| `tier` | `"fast"` \| `"balanced"` \| `"high"` | `"balanced"` | Niveau de qualité |
| `format` | string | `"auto"` | Format de sortie : `auto`, `png`, `jpg`, `jpeg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| `quality` | integer (1-100) | `95` | Qualité de sortie |

Au moins une direction d'extension doit être supérieure à 0.

## Recadrage intelligent {#smart-crop}

**Route de l'outil :** `smart-crop`  
**Modèle :** détection de visages MediaPipe (mode visage uniquement)

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `mode` | string | `"subject"` | Stratégie de recadrage : `subject`, `face`, `trim` |
| `strategy` | `"attention"` \| `"entropy"` | `"attention"` | Stratégie pour le mode sujet |
| `width` | integer | - | Largeur de sortie |
| `height` | integer | - | Hauteur de sortie |
| `padding` | integer (0-50) | `0` | Pourcentage de marge autour du sujet |
| `facePreset` | string | `"head-shoulders"` | Cadrage prédéfini lorsque `mode=face` |
| `sensitivity` | number (0-1) | `0.5` | Seuil de détection de visages |
| `threshold` | integer (0-255) | `30` | Seuil de détection de l'arrière-plan (mode rognage) |
| `padToSquare` | boolean | `false` | Compléter le résultat rogné pour obtenir un carré |
| `padColor` | string (`#rrggbb`) | `"#ffffff"` | Couleur d'arrière-plan pour le remplissage carré |
| `targetSize` | integer | - | Taille cible pour la sortie complétée (pixels) |
| `quality` | integer (1-100) | - | Qualité de sortie |

Les anciennes valeurs de `mode` `attention` et `content` sont acceptées et mises en correspondance avec `subject` et `trim` respectivement.

**Préréglages de visage :**

| Préréglage | Idéal pour |
|--------|---------|
| `closeup` | Portraits |
| `head-shoulders` | Photos de profil |
| `upper-body` | LinkedIn / formel |
| `half-body` | Buste complet |

## Transcrire un fichier audio {#transcribe-audio}

**Route de l'outil :** `transcribe-audio`  
**Modèle :** faster-whisper

Convertit la parole en texte. Prend en charge les formats de sortie texte brut, SRT et VTT.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `language` | string | `"auto"` | Langue : `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| `model` | `"tiny"` \| `"base"` \| `"small"` \| `"medium"` | `"small"` | Taille du modèle Whisper : `tiny`, `base`, `small`, `medium`. Seul `small` est fourni dans le bundle de transcription ; les autres tailles nécessitent un répertoire dans `<MODELS_PATH>/faster-whisper-<size>` ou `SNAPOTTER_ALLOW_MODEL_DOWNLOAD=1`, et sont plus lentes sur un CPU |
| `outputFormat` | `"txt"` \| `"srt"` \| `"vtt"` | `"txt"` | Format de sortie |

## Sous-titres automatiques {#auto-subtitles}

**Route de l'outil :** `auto-subtitles`  
**Modèle :** faster-whisper (extrait l'audio de la vidéo, puis le transcrit)

Génère des fichiers de sous-titres à partir de la piste audio d'une vidéo.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `language` | string | `"auto"` | Langue : `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko`, `id`, `th`, `vi` |
| `format` | `"srt"` \| `"vtt"` | `"srt"` | Format de sous-titre de sortie |

## Correcteur de transparence PNG {#png-transparency-fixer}

**Route de l'outil :** `transparency-fixer`  
**Modèle :** détourage HR BiRefNet (résolution 2048x2048)

Corrige les PNG « faussement transparents » où l'arrière-plan a été supprimé mais a laissé un liseré, des halos ou des artefacts semi-transparents. Utilise le modèle de détourage haute résolution de BiRefNet pour produire un canal alpha propre, puis applique un traitement de suppression de liseré configurable pour éliminer la contamination des couleurs le long des bords.

**Chaîne de repli en cas de OOM :** Si le détourage HR de BiRefNet dépasse la mémoire disponible, l'outil se rabat automatiquement sur `birefnet-general`, puis sur `u2net`.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `defringe` | number (0-100) | `30` | Force de suppression du liseré sur les bords pour éliminer la contamination des couleurs |
| `outputFormat` | `"png"` \| `"webp"` | `"png"` | Format de l'image de sortie |
| `removeWatermark` | boolean | `false` | Appliquer un prétraitement de suppression du filigrane (filtre médian) |

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/transparency-fixer \
  -H "Authorization: Bearer <token>" \
  -F "file=@fake-transparent.png" \
  -F 'settings={"defringe":30,"outputFormat":"png"}'
```

---

## Outils avec des capacités d'IA optionnelles {#tools-with-optional-ai-capabilities}

Les outils suivants ne sont pas des outils du sidecar Python mais utilisent des fonctionnalités d'IA lorsque certaines options sont activées.

### Amélioration d'image {#image-enhancement}

**Route de l'outil :** `image-enhancement`  
**Moteur :** basé sur l'analyse (histogramme et statistiques Sharp)

Analyse l'image et applique des corrections automatiques pour l'exposition, le contraste, la balance des blancs, la saturation, la netteté et le bruit. Prend en charge des modes spécifiques à la scène.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `mode` | `"auto"` \| `"portrait"` \| `"landscape"` \| `"low-light"` \| `"food"` \| `"document"` | `"auto"` | Mode de scène pour ajuster les corrections |
| `intensity` | number (0-100) | `50` | Force globale de la correction |
| `corrections.exposure` | boolean | `true` | Appliquer la correction de l'exposition |
| `corrections.contrast` | boolean | `true` | Appliquer la correction du contraste |
| `corrections.whiteBalance` | boolean | `true` | Appliquer la correction de la balance des blancs |
| `corrections.saturation` | boolean | `true` | Appliquer la correction de la saturation |
| `corrections.sharpness` | boolean | `true` | Appliquer la correction de la netteté |
| `corrections.denoise` | boolean | `true` | Appliquer le débruitage |
| `deepEnhance` | boolean | `false` | Activer la suppression du bruit par IA via SCUNet (nécessite le groupe `upscale-enhance`) |

Un point de terminaison d'analyse supplémentaire est disponible à `POST /api/v1/tools/image/image-enhancement/analyze` qui renvoie les corrections détectées sans les appliquer.

### Redimensionnement contextuel (découpe de coutures) {#content-aware-resize-seam-carving}

**Route de l'outil :** `content-aware-resize`  
**Moteur :** binaire Go `caire` (pas Python : aucun bénéfice GPU)

Redimensionne intelligemment les images en supprimant ou en insérant des coutures à faible énergie, en préservant le contenu important. Chaque côté peut atteindre au plus le double de sa taille d'origine.

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `width` | number | - | Largeur cible |
| `height` | number | - | Hauteur cible |
| `protectFaces` | boolean | `false` | Protéger les régions de visage détectées (nécessite le groupe `face-detection`) |
| `blurRadius` | number (0-20) | `4` | Pré-flou pour le calcul de l'énergie |
| `sobelThreshold` | number (1-20) | `2` | Seuil de sensibilité des bords |
| `square` | boolean | `false` | Forcer une sortie carrée |
