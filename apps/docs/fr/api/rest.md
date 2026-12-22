---
description: "Référence complète de l'API REST. Points de terminaison des outils, traitement par lots, pipelines, bibliothèque de fichiers, authentification, équipes et opérations d'administration."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: ab61e042eaaf
i18n_hash_version: 2
---

# Référence de l'API REST {#rest-api-reference}

La documentation interactive de l'API, avec des exemples de requête et de réponse, est disponible sur [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

Spécifications lisibles par machine :
- `/api/v1/openapi.yaml` - spécification OpenAPI 3.1
- `/llms.txt` - résumé adapté aux LLM
- `/llms-full.txt` - documentation complète adaptée aux LLM

## Limites de débit {#rate-limits}

Toutes les opérations passent par le limiteur global, donc n'importe quel endpoint peut renvoyer `429` lorsqu'un client dépasse sa fenêtre, même si l'opération ne définit pas sa propre limite. Les opérations qui ont leur propre limite indiquent aussi `429` dans leurs réponses. L'en-tête `Retry-After` indique quand réessayer.

## Authentification {#authentication}

Tous les points de terminaison exigent une authentification, sauf lorsque `AUTH_ENABLED=false`.

### Jeton de session {#session-token}

Sur une nouvelle installation, le compte par défaut `admin` doit changer son mot de passe avant que l'appel d'outil ci-dessous fonctionne. Voir [Première connexion](#first-login).

```bash
# Login
curl -X POST http://localhost:1349/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin"}'
# Returns: {"token":"<session-token>"}

# Use token (tool routes are POST multipart)
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <session-token>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

Les sessions expirent au bout de 7 jours (configurable via `SESSION_DURATION_HOURS`).

### Première connexion {#first-login}

Tant que le compte par défaut `admin` n'a pas changé son mot de passe, son jeton de session reçoit `403` avec le code d'erreur `MUST_CHANGE_PASSWORD` sur la plupart des endpoints, y compris les appels d'outils et la création de clés API. Il en va de même pour tout compte dont un administrateur a réinitialisé le mot de passe. La réponse de connexion le signale avec `user.mustChangePassword: true`. Changez le mot de passe avec le jeton de session obtenu à la connexion :

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

La session qui a envoyé la requête reste valide. Toutes les autres sessions du compte sont déconnectées et toutes ses clés API sont révoquées. Définir `SKIP_MUST_CHANGE_PASSWORD=true` désactive cette exigence ; c'est prévu pour la CI et le développement.

### Clés d'API {#api-keys}

```bash
# Create a key (returns key once - store it)
curl -X POST http://localhost:1349/api/v1/api-keys \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"my-script"}'
# Returns: {"key":"si_<96 hex chars>","id":"...","name":"my-script"}

# Use the key
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_<your-key>" \
  -F "file=@photo.jpg" \
  -F 'settings={"width":800}'
```

Les clés sont préfixées par `si_` et stockées sous forme de hachages scrypt : la clé brute est affichée une seule fois et ne peut plus jamais être récupérée.

### Points de terminaison d'authentification {#auth-endpoints}

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Public | Connexion, obtention d'un jeton de session |
| `POST` | `/api/auth/logout` | Auth | Détruire la session actuelle |
| `GET` | `/api/auth/session` | Auth | Valider la session actuelle |
| `POST` | `/api/auth/change-password` | Auth | Changer son propre mot de passe (invalide toutes les autres sessions et clés d'API) |
| `GET` | `/api/auth/users` | Admin | Lister tous les utilisateurs |
| `POST` | `/api/auth/register` | Admin (`users:manage` ; autorité sur le rôle proposé) | Créer un nouvel utilisateur |
| `PUT` | `/api/auth/users/:id` | Admin (`users:manage` ; autorité sur la cible) | Mettre à jour le rôle ou l'équipe d'un utilisateur |
| `POST` | `/api/auth/users/:id/reset-password` | Admin (`users:manage` ; autorité sur la cible) | Réinitialiser le mot de passe d'un utilisateur |
| `DELETE` | `/api/auth/users/:id` | Admin (`users:manage` ; autorité sur la cible) | Supprimer un utilisateur |
| `GET` | `/api/v1/config/auth` | Public | Vérifier si l'authentification est activée et quelles méthodes SSO sont proposées |
| `POST` | `/api/auth/mfa/enroll` | Auth | Démarrer l'inscription à l'authentification multifacteur TOTP. Nécessite la fonctionnalité entreprise `mfa` |
| `POST` | `/api/auth/mfa/verify` | Auth | Confirmer l'inscription à l'authentification multifacteur avec un code TOTP |
| `POST` | `/api/auth/mfa/complete` | Public | Terminer un défi de connexion multifacteur en attente |
| `POST` | `/api/auth/mfa/disable` | Auth | Désactiver l'authentification multifacteur pour l'utilisateur actuel |
| `POST` | `/api/auth/users/:id/mfa/reset` | Admin (`users:manage` ; autorité sur la cible) | Réinitialiser l'authentification multifacteur d'un utilisateur |
| `GET` | `/api/auth/oidc/login` | Public | Démarrer la connexion OIDC lorsque OIDC est activé |
| `GET` | `/api/auth/oidc/callback` | Public | Rappel d'autorisation OIDC |
| `GET` | `/api/auth/saml/metadata` | Public | XML de métadonnées SP SAML lorsque SAML est activé |
| `GET` | `/api/auth/saml/login` | Public | Démarrer la connexion SAML |
| `POST` | `/api/auth/saml/callback` | Public | Service consommateur d'assertions SAML |

Lorsque l'authentification multifacteur est activée pour un utilisateur, `POST /api/auth/login` renvoie `{"requiresMfa":true,"mfaToken":"..."}` au lieu d'un jeton de session. Envoyez ce `mfaToken` accompagné d'un code TOTP ou d'un code de récupération à `/api/auth/mfa/complete`.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### Autorisations {#permissions}

| Autorisation | Admin | Utilisateur |
|-----------|:-----:|:----:|
| Utiliser les outils | ✓ | ✓ |
| Ses propres fichiers/pipelines/clés d'API | ✓ | ✓ |
| Voir les fichiers/pipelines/clés de tous les utilisateurs | ✓ | - |
| Écrire les paramètres | ✓ | - |
| Gérer les utilisateurs et les équipes | ✓ | - |
| Gérer l'image de marque | ✓ | - |

## Vérification de l'état {#health-check}

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Public | Vérification de base de l'état. Renvoie `{"status":"healthy","version":"..."}` avec 200, ou `{"status":"unhealthy"}` avec 503 si la base de données est inaccessible. |
| `GET` | `/api/v1/readyz` | Public | Sonde de disponibilité. Vérifie PostgreSQL, Redis, l'espace disque et S3 lorsqu'il est configuré. Renvoie 503 lorsque l'instance ne doit pas recevoir de trafic. |
| `GET` | `/api/v1/admin/health` | Admin (`system:health`) | Diagnostics détaillés incluant la durée de fonctionnement, le mode de stockage, l'état de la base de données, l'état de la file d'attente et la disponibilité du GPU. |

## Utilisation des outils {#using-tools}

Chaque outil suit le même schéma :

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'settings={"width":800,"height":600}'

# Batch (returns ZIP)
curl -X POST http://localhost:1349/api/v1/tools/image/resize/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'settings={"width":800}'
```

`<section>` est l'un de `image`, `video`, `audio`, `pdf`, ou `files`.

- Le téléversement est `multipart/form-data`.
- `settings` est une chaîne JSON contenant des options spécifiques à l'outil.
- `clientJobId` est un champ de formulaire optionnel pour la corrélation de progression fournie par l'appelant.
- `fileId` est un champ de formulaire optionnel référençant un élément existant de la bibliothèque de fichiers. Lorsqu'il est présent, la sortie traitée est enregistrée comme nouvelle version et la réponse inclut `savedFileId`.
- **Les outils rapides** renvoient généralement du JSON en 200 : `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. Récupérez le fichier traité depuis `downloadUrl`.
- **Tout outil mis en file d'attente** peut renvoyer du JSON en 202 s'il est de longue durée ou dépasse la fenêtre d'attente synchrone : `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. L'en-tête `Location` porte la même `statusUrl`. Connectez-vous au SSE pour suivre la progression, ou interrogez le [statut d'une tâche](#job-status), puis téléchargez une fois terminé (voir [Suivi de la progression](#progress-tracking)).
- **Les routes par lots** renvoient une archive ZIP diffusée directement (avec l'en-tête `X-Job-Id`) pour les outils enregistrés dans le registre générique de traitement par lots.

## Référence des outils {#tools-reference}

### Préréglages de conversion {#conversion-presets}

Le catalogue partagé inclut 121 points de terminaison de préréglages de conversion dédiés, tels que `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg`, et `excel-to-csv`. Les préréglages sont des routes d'outils de première classe :

`POST /api/v1/tools/<section>/<presetId>`

Chaque préréglage verrouille le format de sortie et délègue à un outil de base tel que `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster`, ou `convert-spreadsheet`. Consultez [Préréglages de conversion](/fr/tools/conversion-presets) pour le tableau complet des routes et les paramètres optionnels.

Les préréglages de compression fonctionnent de la même manière. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` et `compress-image-to-500kb` exécutent `compress` ; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` et `compress-pdf-to-2mb` exécutent `compress-pdf`. Chacun verrouille `mode` sur `targetSize` et `targetSizeKb` sur la taille indiquée dans son nom. Les cinq chemins `compress-image-to-*kb` sont obsolètes mais fonctionnent toujours. Appelez plutôt `compress` avec `{"mode":"targetSize","targetSizeKb":N}`.

### Essentiels {#essentials}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `resize` | Redimensionner | `width`, `height` (en pixels, ou une taille physique lorsque `unit` vaut `cm`/`mm`/`in`), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, 300 par défaut), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 identifiants de canevas de réseaux sociaux), `background` (couleur de remplissage hexadécimale pour contain) |
| `crop` | Rogner | `left`, `top`, `width`, `height`, `unit` (px/pourcentage) |
| `document-scanner` | Scanner un document | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | Pivoter et retourner | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool ; PNG/WebP/AVIF/TIFF/JXL uniquement, JPEG/GIF restent noirs) |
| `convert` | Convertir | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | Compresser | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | Signature pour formulaires | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### Optimisation {#optimization}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `optimize-for-web` | Optimiser pour le Web | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | Optimiser un SVG | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | Supprimer les métadonnées | - |
| `edit-metadata` | Modifier les métadonnées | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (lat/lon), `dateTime` |
| `image-dpi` | Définir la résolution DPI | `dpi` (1-2400, préréglages 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | Renommage en masse | `pattern` (prend en charge `{n}`, `{date}`, `{original}`), `startIndex`, `padding` |
| `image-to-pdf` | Image vers PDF | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | Générateur de favicon | `padding`, `backgroundColor`, `borderRadius` - génère toutes les tailles standard |

### Réglages {#adjustments}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `adjust-colors` | Ajuster les couleurs | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | Accentuation | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | Remplacer une couleur | `sourceColor`, `targetColor` (remplacement), `makeTransparent`, `tolerance` |
| `color-blindness` | Simulation de daltonisme | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, par défaut \"deuteranomaly\") |
| `duotone` | Duotone | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | Pixelliser | `blockSize` (2-128), `region` ({left, top, width, height} pour une pixellisation partielle) |
| `vignette` | Vignettage | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### Outils d'IA {#ai-tools}

Tous les outils d'IA s'exécutent sur votre matériel : CPU par défaut, ou NVIDIA CUDA lorsqu'un GPU NVIDIA compatible est disponible. L'accélération via iGPU Intel/AMD par VA-API, Quick Sync ou OpenCL n'est pas prise en charge aujourd'hui pour l'inférence d'IA. Aucune connexion Internet requise.

| ID de l'outil | Nom | Modèle d'IA | Paramètres principaux |
|---------|------|---------|-------------|
| `remove-background` | Supprimer l'arrière-plan | rembg (BiRefNet / U2-Net) | Phase 1 : `model`, `edgeRefine` (0-3), `decontaminate`. Phase 2 (`/api/v1/tools/image/remove-background/effects`), `/batch` et pipelines : `backgroundType` (transparent/color/gradient/blur, plus image sur `/effects`), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | Supprimer l'arrière-plan d'un GIF | rembg, image par image | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | Agrandissement d'image | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | Gomme d'objets | LaMa (ONNX) | Le masque est envoyé comme deuxième partie de fichier (nom de champ `mask`), `format`, `quality` |
| `ocr` | OCR / Extraction de texte | Tesseract (rapide) ; RapidOCR + PP-OCR ONNX (équilibré/meilleur) | `quality` (rapide/équilibré/meilleur), `language`, `enhance` |
| `blur-faces` | Floutage des visages / données personnelles | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | Rognage intelligent | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | Supprimer le filigrane texte | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | Finition photo produit | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | Amélioration d'image | Basé sur l'analyse | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | Amélioration des visages | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | Colorisation par IA | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | Suppression du bruit | Débruitage à plusieurs niveaux | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | Suppression des yeux rouges | Points de repère du visage + analyse des couleurs | `sensitivity`, `strength` |
| `restore-photo` | Restauration de photos | Pipeline multi-étapes | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | Photo d'identité | Points de repère MediaPipe | Flux en deux phases. L'analyse utilise le multipart `file` ; la génération utilise du JSON avec `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), points de repère, dimensions de l'image |
| `content-aware-resize` | Redimensionnement adaptatif au contenu | Découpe par coutures (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | Correcteur de transparence PNG | Détourage HR BiRefNet | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | Remplacer l'arrière-plan | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | Flouter l'arrière-plan | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | Extension de canevas par IA | LaMa (outpainting) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### Filigrane et superposition {#watermark-overlay}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `watermark-text` | Filigrane de texte | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | Filigrane d'image | `opacity`, `position`, `scale` - le deuxième fichier est le filigrane |
| `text-overlay` | Superposition de texte | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | Composition d'images | `x`, `y`, `opacity`, `blend` - le deuxième fichier est superposé par-dessus |
| `meme-generator` | Générateur de mèmes | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. Prend en charge le mode modèle (corps JSON avec `templateId`) ou le mode image personnalisée (multipart avec fichier). |
| `annotate` | Annoter une image | Second fichier `file` transparent PNG facultatif ou `annotations` déclaratives (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### Utilitaires {#utilities}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `info` | Infos sur l'image | - (renvoie width, height, format, size, channels, hasAlpha, DPI, EXIF) |
| `compare` | Comparer des images | `mode` (side-by-side/overlay/diff), `diffThreshold` - le deuxième fichier est la cible de comparaison |
| `find-duplicates` | Trouver les doublons | `threshold` (distance de hachage perceptuel, par défaut 8) - multi-fichiers |
| `color-palette` | Palette de couleurs | `count` (nombre de couleurs dominantes), `format` (hex/rgb) |
| `qr-generate` | Générateur de code QR | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (fichier optionnel) |
| `barcode-read` | Lecteur de code-barres | - (détecte automatiquement QR, EAN, Code128, DataMatrix, etc.) |
| `image-to-base64` | Image vers Base64 | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML vers image | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | Histogramme | `scale` (linear/log) - renvoie un graphique d'histogramme RGB + statistiques par canal |
| `lqip-placeholder` | Espace réservé LQIP | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | Générateur de code-barres | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool). Corps JSON, aucun téléversement de fichier. |
| `aspect-ratio-calculator` | Calculateur de format d'image | `width`, `height`, `newWidth`, `newHeight`, `round` (bool). Corps JSON, aucun téléversement de fichier ; renvoie la valeur manquante. |

### Mise en page et composition {#layout-composition}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `collage` | Collage / Grille | `template`, `gap`, `backgroundColor`, `borderRadius` - multi-fichiers |
| `stitch` | Assembler / Combiner | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - multi-fichiers |
| `split` | Découpe d'image | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | Extraire les photos | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | Bordure et cadre | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | Embellir une capture d'écran | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | Générateur de maquettes | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | Rognage circulaire | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | Recadrage arrondi | `shape` (rounded-square/squircle), `cornerRadius` (0-50, en pourcentage du plus petit côté), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | Marges d'image | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | Feuille de sprites | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - multi-fichiers (2-64 images) |

### Format et conversion {#format-conversion}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `svg-to-raster` | SVG vers matriciel | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | Image vers SVG | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | Outils GIF | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | Convertisseur GIF/WebP | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### Outils vidéo {#video-tools}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `convert-video` | Convertir une vidéo | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | Compresser une vidéo | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | Découper une vidéo | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, coupe précise à l'image près) |
| `mute-video` | Couper le son d'une vidéo | - |
| `video-to-gif` | Vidéo vers GIF | `fps` (1-30), `width`, `startS`, `durationS` (max 60 s) |
| `resize-video` | Redimensionner une vidéo | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | Rogner une vidéo | `width`, `height`, `x`, `y` |
| `rotate-video` | Pivoter une vidéo | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | Modifier les images par seconde | `fps` (1-120) |
| `interpolate-video` | Interpoler une vidéo | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | Agrandir une vidéo | `scale` (2/4) |
| `video-color` | Couleur de la vidéo | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | Vitesse de la vidéo | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | Inverser une vidéo | - (max 5 minutes par défaut ; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | Normaliser l'audio | - (EBU R128) |
| `aspect-pad` | Marges au format | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | Marges floutées | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | Filigrane sur vidéo | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | Stabiliser une vidéo | `smoothing` (5-60, en images) |
| `gif-to-video` | GIF vers vidéo | `format` (mp4/webm/mov) |
| `video-to-webp` | Vidéo vers WebP | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | Vidéo vers AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (max 60 s), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | Vidéo vers images | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | Fusionner des vidéos | - (multi-fichiers, normalisées à la résolution de la première vidéo) |
| `replace-audio` | Remplacer l'audio | - (vidéo + fichier audio, deux fichiers) |
| `burn-subtitles` | Incruster des sous-titres | `fontSize` (8-72) - vidéo + fichier de sous-titres |
| `embed-subtitles` | Intégrer des sous-titres | `language` (code ISO 639-2/B) - vidéo + fichier de sous-titres |
| `extract-subtitles` | Extraire des sous-titres | - (produit du SRT) |
| `convert-subtitles` | Convertir les sous-titres | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | Images vers vidéo | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/square), `fps` - multi-fichiers |
| `video-metadata` | Nettoyer les métadonnées vidéo | - |
| `auto-subtitles` | Sous-titres automatiques (IA) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | Extraire l'audio | `format` (mp3/wav/m4a/ogg) |

### Outils audio {#audio-tools}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `convert-audio` | Convertir l'audio | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | Découper l'audio | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | Ajuster le volume | `gainDb` (-30 à 30) |
| `normalize-audio` | Normaliser l'audio | - (EBU R128, -16 LUFS) |
| `fade-audio` | Fondu audio | `fadeInS` (0-30), `fadeOutS` (0-30) ; au moins l'un des deux doit être supérieur à 0 |
| `reverse-audio` | Inverser l'audio | - |
| `audio-speed` | Vitesse de l'audio | `factor` (0.25-4) |
| `pitch-shift` | Décalage de hauteur | `semitones` (-12 à 12) |
| `audio-channels` | Canaux audio | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | Suppression des silences | `thresholdDb` (-80 à -20), `minSilenceS` (0.1-5) |
| `noise-reduction` | Réduction du bruit | `strength` (light/medium/strong) |
| `merge-audio` | Fusionner l'audio | `format` (mp3/wav/flac/m4a) - multi-fichiers |
| `split-audio` | Diviser l'audio | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | Créateur de sonnerie | `startS`, `durationS` (1-30) |
| `waveform-image` | Image de forme d'onde | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | Forme d'onde vers audio | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | Métadonnées audio | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | Transcrire l'audio (IA) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | Séparation des stems (IA) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### Outils de documents {#document-tools}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `merge-pdf` | Fusionner des PDF | - (multi-fichiers, jusqu'à 20 PDF) |
| `split-pdf` | Diviser un PDF | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | Compresser un PDF | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | Pivoter un PDF | `angle` (90/180/270), `range` (plage de pages) |
| `extract-pages` | Extraire des pages | `range` (syntaxe qpdf, par exemple \"1-5,8,10-z\") |
| `remove-pages` | Supprimer des pages | `pages` (plage qpdf à supprimer) |
| `organize-pdf` | Organiser un PDF | `order` (ordre des pages qpdf, par exemple \"3,1,2,5-z\") |
| `multi-tool-pdf` | Outil multifonction PDF | `items` (plan des pages, `[{doc, page, rot}]`, jusqu'à 1200 pages), `pageCounts` - multi-fichiers (jusqu'à 20 PDF) |
| `protect-pdf` | Protéger un PDF | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | Déverrouiller un PDF | `password` |
| `repair-pdf` | Réparer un PDF | - |
| `linearize-pdf` | Optimiser un PDF pour le Web | - (linéariser pour un affichage web rapide) |
| `grayscale-pdf` | PDF en niveaux de gris | - |
| `pdfa-convert` | Convertir en PDF/A | - (PDF/A-2 d'archivage) |
| `crop-pdf` | Rogner un PDF | `mode` (uniform/sides/region), `margin` (0-2000 points), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | Redimensionner les pages PDF | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | PDF N pages par feuille | `perSheet` (2/3/4/8/9/12/16), `border` (par défaut : true), `margin` (points, 0-72, par défaut : 0) |
| `booklet-pdf` | PDF en livret | `perSheet` (2/4/6/8) |
| `watermark-pdf` | Filigrane sur PDF | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | Numéros de page du PDF | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | Aplatir un PDF | - (intègre les formulaires et les annotations) |
| `fill-pdf-form` | Remplir un formulaire PDF | `fields` (object), `flatten` (bool) |
| `redact-pdf` | Caviarder un PDF | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | Annoter un PDF | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | Route multipart personnalisée avec le PDF `file` (et `password` s'il est chiffré) ou un `sessionId` d'éditeur, plus un document d'édition JSON `ops` |
| `sign-pdf` | Signer un PDF | Route multipart personnalisée avec le PDF `file`, les fichiers de signature `sig0`, `sig1`, et le tableau JSON `placements` |
| `pdf-to-text` | PDF vers texte | - |
| `pdf-to-excel` | PDF vers Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF vers Word | - |
| `extract-pdf-images` | Extraire les images d'un PDF | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF vers Markdown | - (produit un fichier `.md`) |
| `pdf-metadata` | Métadonnées du PDF | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | Convertir un document | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | Convertir une présentation | `format` (pptx/odp) |
| `convert-spreadsheet` | Convertir une feuille de calcul | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel vers PDF | - |
| `word-to-pdf` | Word vers PDF | - |
| `unlock-office` | Déverrouiller un fichier Office | `password` (facultatif) |
| `powerpoint-to-pdf` | PowerPoint vers PDF | - |
| `html-to-pdf` | HTML vers PDF | - (ressources distantes désactivées) |
| `docx-to-markdown` | Word vers Markdown | - (ZIP lorsque le document contient des images) |
| `markdown-to-docx` | Markdown vers Word | - |
| `markdown-to-html` | Markdown vers HTML | - |
| `markdown-to-pdf` | Markdown vers PDF | - (ressources distantes désactivées) |
| `epub-convert` | Convertir un EPUB | `format` (pdf/docx/html/md) |
| `to-epub` | Convertir en EPUB | - (accepte .docx, .md, .html, .txt) |
| `ocr-pdf` | OCR de PDF (IA) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF vers image | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF vers JPG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF vers PNG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF vers TIFF | `pages`, `dpi`, `quality`, `colorMode` |

### Outils de fichiers {#file-tools}

| ID de l'outil | Nom | Paramètres principaux |
|---------|------|-------------|
| `chart-maker` | Créateur de graphiques | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV vers Excel | `sheet` (numéro de feuille de calcul pour l'entrée XLSX) - bidirectionnel |
| `csv-json` | CSV vers JSON | `pretty` (bool) - bidirectionnel |
| `csv-to-sql` | CSV / Excel vers SQL | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (feuille XLSX) |
| `json-xml` | JSON vers XML | `pretty` (bool) - bidirectionnel |
| `split-csv` | Diviser un CSV | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | Fusionner des CSV | - (multi-fichiers, colonnes correspondantes) |
| `merge-text` | Fusionner des fichiers texte | `separator` (blank-line/rule/filename-heading) - multi-fichiers, 2-50 fichiers |
| `yaml-json` | YAML / JSON | - (bidirectionnel) |
| `xml-to-csv` | XML vers CSV | - (trouve automatiquement les éléments répétés) |
| `convert-font` | Convertir une police | `format` (ttf, otf, woff, woff2) |
| `convert-case` | Changer la casse | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (balise BCP 47). Corps JSON, aucun téléversement de fichier ; renvoie le texte converti. |
| `proportion-calculator` | Calculateur de proportions | `a`, `b`, `c`, `mode` (direct/inverse). Corps JSON, aucun téléversement de fichier ; renvoie la valeur manquante. |
| `base64` | Encoder / décoder en Base64 | `text`, `mode` (encode/decode), `urlSafe` (bool). Corps JSON, aucun téléversement de fichier ; renvoie le texte converti. |
| `excel-to-csv` | Excel vers CSV | préréglage de conversion dédié adossé à `convert-spreadsheet` |
| `otf-to-ttf` | OTF vers TTF | préréglage de conversion dédié adossé à `convert-font` |
| `woff-to-ttf` | WOFF vers TTF | préréglage de conversion dédié adossé à `convert-font` |
| `woff2-to-ttf` | WOFF2 vers TTF | préréglage de conversion dédié adossé à `convert-font` |
| `ttf-to-woff2` | TTF vers WOFF2 | préréglage de conversion dédié adossé à `convert-font` |
| `create-zip` | Créer un ZIP | - (multi-fichiers, 2-50 fichiers) |
| `extract-zip` | Extraire un ZIP | - (protégé contre les bombes) |

### HTML vers image {#html-to-image}

Capturez une page web sous forme d'image. Contrairement aux autres outils, ce point de terminaison accepte `application/json` au lieu de données de formulaire multipart (aucun téléversement de fichier nécessaire).

**Point de terminaison :** `POST /api/v1/tools/image/html-to-image`

**Content-Type :** `application/json`

| Paramètre | Type | Par défaut | Description |
|-----------|------|---------|-------------|
| `url` | string | (requis) | URL à capturer (http/https uniquement) |
| `format` | string | `"png"` | Format de sortie : `jpg`, `png`, `webp` |
| `quality` | number | `90` | Qualité 1-100 (JPG/WebP uniquement) |
| `fullPage` | boolean | `false` | Capturer la page entière défilable |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | Largeur personnalisée de la fenêtre d'affichage 320-3840 |
| `viewportHeight` | number | `720` | Hauteur personnalisée de la fenêtre d'affichage 320-2160 |
| `clientJobId` | string | (généré) | Votre propre identifiant de tâche, pour ouvrir le flux de progression avant l'arrivée de la réponse |

**Exemple :**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**Réponse :**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

La capture s'exécute comme une tâche en file d'attente. Si elle se termine dans la fenêtre d'attente synchrone, vous obtenez le résultat ci-dessus avec `200`. Une capture plus lente répond `202` avec `{"jobId":"...","async":true}` ; suivez-la comme décrit dans [Suivi de la progression](#progress-tracking). Jusqu'à la version 2.3.0, ce point de terminaison attendait toujours et répondait `200` : les scripts qui ne gèrent que `200` doivent aussi gérer `202`.

### Sous-routes des outils {#tool-sub-routes}

Certains outils exposent des points de terminaison supplémentaires au-delà du `POST /api/v1/tools/<section>/<toolId>` standard :

| Méthode | Chemin | Description |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | Renvoie les ID d'outils populaires, en se rabattant sur une liste par défaut sélectionnée lorsque les données d'utilisation sont rares |
| `POST` | `/api/v1/tools/image/remove-background/effects` | Applique des effets d'arrière-plan (couleur/dégradé/flou/ombre) sans réexécuter l'IA. Utilise le masque mis en cache lors de la suppression initiale. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | Lit les métadonnées EXIF/IPTC/XMP existantes d'une image |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | Inspecte les champs de métadonnées avant leur suppression |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | Phase 1 : détection de visage par IA + suppression de l'arrière-plan. Renvoie les points de repère du visage et les données mises en cache. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | Phase 2 : rognage, redimensionnement et disposition en mosaïque à partir de l'analyse mise en cache. Aucune réexécution de l'IA. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | Récupère les métadonnées du GIF (nombre d'images, dimensions, durée) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | Récupère les métadonnées du PDF (nombre de pages, dimensions) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | Génère un aperçu d'une page PDF spécifique |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | Récupère les métadonnées du PDF pour le préréglage JPG dédié |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | Génère un aperçu de page PDF au format préréglé JPG |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | Récupère les métadonnées du PDF pour le préréglage PNG dédié |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | Génère un aperçu de page PDF au format préréglé PNG |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | Récupère les métadonnées du PDF pour le préréglage TIFF dédié |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | Génère un aperçu de page PDF au format préréglé TIFF |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | Convertit en lot plusieurs SVG vers du matriciel |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | Analyse la qualité de l'image et renvoie des recommandations d'amélioration |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | Aperçu léger pour l'ajustement en direct des paramètres. Renvoie une image optimisée avec des en-têtes de taille. |

## Traitement par lots {#batch-processing}

Appliquez un outil générique compatible avec le traitement par lots à plusieurs fichiers à la fois. Renvoie une archive ZIP. Les routes personnalisées multi-fichiers ou multi-étapes, telles que la signature de PDF et les routes de préréglage PDF vers image, utilisent leur propre contrat de point de terminaison au lieu de la route générique `/batch`.

L'outil `ocr-pdf` prend en charge cette route générique `/batch`.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

La concurrence est contrôlée par `CONCURRENT_JOBS` (par défaut : détecté automatiquement à partir des cœurs CPU). `MAX_BATCH_SIZE` limite le nombre de fichiers par lot (par défaut : 100 ; définissez 0 pour illimité).

## Pipelines {#pipelines}

### Exécuter un pipeline {#execute-a-pipeline}

```bash example
# Single file
curl -X POST http://localhost:1349/api/v1/pipeline/execute \
  -H "Authorization: Bearer <token>" \
  -F "file=@input.jpg" \
  -F 'pipeline={"steps":[
    {"toolId":"resize","settings":{"width":1200}},
    {"toolId":"compress","settings":{"quality":80}},
    {"toolId":"watermark-text","settings":{"text":"© 2025"}}
  ]}'

# Batch (multiple files → ZIP)
curl -X POST http://localhost:1349/api/v1/pipeline/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F 'pipeline={"steps":[{"toolId":"resize","settings":{"width":800}}]}'
```

La sortie de chaque étape constitue l'entrée de l'étape suivante. Les pipelines autorisent 20 étapes par défaut, configurable via `MAX_PIPELINE_STEPS`. Définissez `MAX_PIPELINE_STEPS=0` pour supprimer la limite.

### Enregistrer et gérer les pipelines {#save-and-manage-pipelines}

| Méthode | Chemin | Description |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | Enregistre un pipeline nommé (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | Liste les pipelines enregistrés (les administrateurs voient tout ; les utilisateurs voient les leurs) |
| `GET` | `/api/v1/pipeline/:id` | Lire un pipeline enregistré (propriétaire, administrateur ou pipeline hérité sans propriétaire) |
| `PUT` | `/api/v1/pipeline/:id` | Mettre à jour le nom, la description et les étapes d'un pipeline (propriétaire ou administrateur) |
| `DELETE` | `/api/v1/pipeline/:id` | Supprime (propriétaire ou administrateur) |
| `GET` | `/api/v1/pipeline/tools` | Liste les ID d'outils valides pour les étapes de pipeline, avec le nom, la modalité et les entrées acceptées lorsque l'outil possède des métadonnées de catalogue |

## Suivi de la progression {#progress-tracking}

Les tâches de longue durée, les outils mis en file d'attente, les tâches par lots et les pipelines émettent une progression en temps réel via Server-Sent Events. Le flux exige une authentification comme tout autre endpoint : envoyez un jeton de session ou une clé API dans l'en-tête `Authorization` (un navigateur peut s'appuyer sur le cookie de session). Seuls le propriétaire de la tâche, un utilisateur disposant de `files:all` ou, pour une tâche d'installation de fonctionnalité, un utilisateur disposant de `features:manage` peuvent le lire. Tout autre appelant reçoit `404`.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

Format des événements :
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

Lorsqu'un lot est annulé après que certains fichiers ont terminé, le worker empaquette les fichiers terminés et ferme le flux par une trame terminale `status: "completed"` qui porte le ZIP partiel dans `result`. La même tâche se relit comme `status: "canceled"` via `GET /api/v1/jobs/:jobId`. Cet écart est délibéré : le flux réutilise le vocabulaire « completed » pour que les clients qui attendent un résultat terminal téléchargent tout de même ce qui a été produit, et le point de terminaison des tâches est le seul endroit qui distingue un lot annulé d'un lot allé au bout. Traitez une trame `completed` comme « terminé, téléchargez `result` s'il est présent », et non comme « tous les fichiers ont terminé ».

Vous pouvez demander l'annulation d'une tâche en file d'attente ou en cours d'exécution avec `POST /api/v1/jobs/:jobId/cancel`. La réponse est `{"canceled":true|false}`.

### Statut d'une tâche {#job-status}

`GET /api/v1/jobs/:jobId` renvoie l'état enregistré d'une tâche sans garder de connexion ouverte. Interrogez-le après une réponse `202`, ou rabattez-vous dessus quand le flux se coupe. Il suit les mêmes règles d'accès que le flux de progression.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` vaut `queued`, `processing`, `completed`, `failed` ou `canceled`. Une tâche en échec inclut `error.message` et, s'il existe, `error.code`. Une tâche annulée peut tout de même porter un `result` partiel, par exemple un ZIP des fichiers terminés, lisez donc `result` dès qu'il est présent. Le flux de progression signale cette même tâche comme `status: "completed"` avec le même `result` (voir [Suivi de la progression](#progress-tracking)), donc lisez `status` ici, pas dans le flux, lorsque vous devez savoir si le lot a été annulé.

## Transfert de signature {#signature-handoff}

L'outil `sign-pdf` peut prendre une signature à partir d'un téléphone. Créez une session de transfert pour la tâche de signature, affichez `/sign/<token>` sous forme de code QR et interrogez jusqu'à ce que le téléphone télécharge un PNG. Les routes de bureau ont besoin du jeton de session ; les deux routes publiques n'empruntent que le jeton de transfert.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Auth | Créez une session à partir d'un `jobId`. Renvoie l'ID de session, le jeton, le chemin mobile et l'expiration avec `201`. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Auth | Vérifiez la séance. Renvoie un statut pending, ou ready avec la signature. Seul le créateur vérifiant le même travail peut le lire. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Public | Le téléphone vérifie le lien. Renvoie le statut pending ou used et l'expiration. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Public | Téléchargez une signature PNG, jusqu'à 1 Mo. Renvoie `{"ok":true}`. |

Le jeton représente l’ensemble des capacités dont dispose le téléphone. Il est valide une fois, expire au bout de cinq minutes et n'atteint aucun document, ligne de tâche ou donnée utilisateur. Un lien accepte un téléchargement ; le premier sondage qui trouve la signature la consomme. `404` signifie que le lien n'a jamais existé, `409` signifie qu'il a déjà été utilisé et `410` signifie qu'il a expiré. Un téléchargement non PNG obtient `415`, une image manquante ou invalide obtient `400` et un téléchargement de plus de 1 Mo obtient `413`. Ces itinéraires ne fixent aucune limite de tarif par itinéraire ; le limiteur global s'applique toujours.

```bash
# Desktop: create the session, then poll it
curl -X POST http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"jobId":"<signing-job-id>"}'

curl "http://localhost:1349/api/v1/tools/pdf/sign-pdf/handoff/<sessionId>?jobId=<signing-job-id>" \
  -H "Authorization: Bearer <token>"

# Phone: upload the captured signature to the public link
curl -X POST http://localhost:1349/api/v1/sign-pdf-handoff/<token>/signature \
  -F "file=@signature.png"
```


## PDF Editor {#pdf-editor}

L'[éditeur de PDF](/fr/guide/pdf-editor) travaille à partir d'un document d'édition : un seul objet JSON qui liste l'ordre des pages et chaque modification. Le serveur l'applique au PDF et renvoie le résultat. Vous pouvez utiliser les mêmes routes que l'éditeur web. Chaque route exige la même authentification que les autres outils et se trouve sous `/api/v1/tools/pdf/edit-pdf`.

Pour une modification ponctuelle sans images, PDF insérés ni certificats, vous pouvez vous passer de session et envoyer `file` et `ops` à `POST /api/v1/tools/pdf/edit-pdf` en une seule requête.

### Déroulement d'une session {#pdf-editor-session-flow}

Les chemins ci-dessous sont relatifs à `/api/v1/tools/pdf/edit-pdf`.

| Méthode | Chemin | Description |
|---------|--------|-------------|
| `POST` | `/session` | Multipart avec `file`, et en option `password` et `fileId` (un fichier de la bibliothèque). Renvoie `{"sessionId", "inspect"}` avec les pages du document, les segments de texte, les annotations, les champs de formulaire et le plan des premières pages. Un gros fichier renvoie `202` avec un `jobId` ; lisez le même corps à `/session/:id/inspect-result/:jobId` quand la tâche se termine. |
| `GET` | `/session/:id/inspect?from=0&to=19` | Détails des pages pour une plage commençant à zéro, 20 pages au plus par appel. |
| `POST` | `/session/:id/assets` | Multipart avec `kind` en premier, puis `file`. `kind` vaut `image`, `pdf` (pages à insérer), `cert` (un `.p12` ou `.pfx`, 100 Ko au plus) ou `attachment`. Renvoie `{"assetId"}` ; un `pdf` renvoie aussi son `inspect`. Référencez l'identifiant dans le document d'édition. |
| `GET` | `/session/:id/signatures` | Signatures numériques déjà présentes dans le fichier : signataire, date, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted` vaut toujours `false` ; rien n'est vérifié en ligne. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. Lance l'OCR, remplace le PDF de la session par le résultat interrogeable et renvoie `{"ocr", "inspect"}`. |
| `GET` | `/session/:id/source` | Le PDF actuel de la session (déchiffré si vous avez fourni le mot de passe). |
| `GET` | `/fonts/:fontId/:style` | Un fichier de police fourni avec l'éditeur. |
| `POST` | `/` | Enregistrement : `sessionId` (ou `file` et `password`), `ops`, et en option `clientJobId`, `fileId` et `saveMode`. Renvoie la charge utile habituelle de l'outil, plus `warnings`, `replaceSkipped` et `readOnlyFilled` ; un enregistrement plus long renvoie `202` et les mêmes champs arrivent dans le `result` de fin de la tâche. |
| `DELETE` | `/session/:id` | Termine la session et supprime ses fichiers. |

Les sessions appartiennent à l'utilisateur qui les a créées et expirent après `PDF_EDITOR_SESSION_TTL_HOURS` d'inactivité. Les appels de session, d'inspection, d'OCR et de signatures comptent dans `MAX_AI_JOBS_PER_USER` : exécutez-les donc un à la fois. Consultez les [codes d'erreur de l'éditeur de PDF](/fr/api/errors#pdf-editor-codes) pour savoir ce que renvoient les routes en cas de problème.

```bash
# 1. Open a session
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf/session \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf"
# {"sessionId":"<id>","inspect":{...}}

# 2. Save edits
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "sessionId=<id>" \
  -F "ops=<edit.json"

# 3. Close the session
curl -X DELETE http://localhost:1349/api/v1/tools/pdf/edit-pdf/session/<id> \
  -H "Authorization: Bearer si_your-api-key"
```

### Le document d'édition {#pdf-editor-ops}

Le serveur valide `ops` selon le schéma de `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) et répond `400` avec le code `INVALID_OPS` et une chaîne `details` qui nomme les premiers problèmes. Les champs facultatifs prennent leurs valeurs par défaut.

| Champ | Contenu |
|-------|---------|
| `version` | Toujours `1`. |
| `pages` | La liste des pages de sortie, dans l'ordre. Chaque entrée a un `id` unique et un `rotate` de `0`, `90`, `180` ou `270`, et correspond à l'un des cas suivants : `{"kind":"source","source":"base","index":N}` (la page N, en partant de zéro, du PDF de la session, ou `source` défini sur l'identifiant de ressource d'un PDF inséré), `{"kind":"blank","width","height"}` (en points) ou `{"kind":"image","assetId","width","height"}`. Un `cropBox` facultatif définit un recadrage. Une page source absente de la liste est supprimée. |
| `objects` | Tout ce qui est ajouté ou modifié. Chacun a un `id` unique, un `pageId` issu de `pages` et un `type`. |
| `document` | `formValues` (par nom de champ), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark` et `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (mots de passe et autorisations) et `digitalSignature` (une ressource `cert`, son mot de passe, un champ, et en option un motif, un lieu et un contact). |

La géométrie est exprimée en points PDF dans l'espace de page non pivoté, avec l'origine en haut à gauche. Les couleurs sont au format `#rrggbb`. La réponse `inspect` vous donne les segments, les cadres et les xrefs à partir desquels construire.

Valeurs de `type` des objets :

| `type` | Rôle |
|--------|------|
| `textEdit` | Remplace un segment de texte existant : `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | Nouveau texte : `rect`, `text`, `font`, `size`, `color`, plus alignement, arrière-plan, bordure, rotation et opacité. `mode` vaut `content` ou `annotation`. |
| `image` | Une image placée : `rect`, `assetId`, rotation, opacité, recadrage. |
| `whiteout` | Un rectangle rempli. Recouvre le contenu sans le supprimer. |
| `link` | Un `rect` cliquable avec une `url` (`http`, `https`, `mailto`) ou une cible `page`. |
| `markup` | `highlight`, `underline`, `strikeout` ou `squiggly` sur des `quads`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | Annotations natives : note adhésive, tracés à main levée, formes (rect, ellipse, line, arrow, polyline, polygon, cloud), tampons et mesures. Les annotations acceptent un `meta` facultatif avec le texte du commentaire, les réponses et l'état de la relecture. |
| `redaction` | Suppression définitive sous `rects`, avec `fill` et un `overlayText` facultatif. |
| `formField` | Un champ de formulaire nouveau ou remplacé : texte, case à cocher, radio, liste déroulante, liste, signature ou bouton. |
| `annotPatch`, `annotDelete`, `widgetDelete` | Modifie ou supprime une annotation ou un widget existant par `xref`. |

Les polices se choisissent par `family` : un identifiant du catalogue comme `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times` ou `courier`, une famille CJK ou d'écriture, ou `original` pour réutiliser la police intégrée d'un segment quand elle couvre le texte. Des limites s'appliquent aux pages, aux objets, à la taille du document d'édition et aux fichiers ajoutés ; consultez les variables `PDF_EDITOR_*` dans [Configuration](/fr/guide/configuration#processing-limits).

Ce document ajoute une zone de texte, surligne une ligne, caviarde un rectangle et remplit un champ de formulaire sur la page 1 :

```json
{
  "version": 1,
  "pages": [{ "id": "p1", "kind": "source", "source": "base", "index": 0, "rotate": 0 }],
  "objects": [
    {
      "id": "t1",
      "pageId": "p1",
      "type": "textBox",
      "rect": { "x0": 72, "y0": 72, "x1": 300, "y1": 100 },
      "text": "Reviewed",
      "font": { "family": "noto-sans" },
      "size": 14,
      "color": "#1f2937"
    },
    {
      "id": "h1",
      "pageId": "p1",
      "type": "markup",
      "subtype": "highlight",
      "quads": [[{ "x": 72, "y": 200 }, { "x": 300, "y": 200 }, { "x": 72, "y": 214 }, { "x": 300, "y": 214 }]],
      "color": "#ffd400",
      "opacity": 0.5
    },
    {
      "id": "r1",
      "pageId": "p1",
      "type": "redaction",
      "rects": [{ "x0": 72, "y0": 300, "x1": 240, "y1": 320 }]
    }
  ],
  "document": { "formValues": { "fullName": "Ada Lovelace" } },
  "export": { "scrubMetadata": true }
}
```

Les résultats d'enregistrement peuvent inclure des `warnings` : des objets avec un `code` (par exemple `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), l'`objectId` concerné et un message. Un avertissement ne fait pas échouer l'enregistrement. `replaceSkipped` compte les correspondances de recherche et remplacement qui traversaient du texte de styles différents, et `readOnlyFilled` nomme les champs en lecture seule qui ont été remplis malgré tout.

## Bibliothèque de fichiers {#file-library}

Stockage de fichiers persistant avec historique des versions.

| Méthode | Chemin | Description |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | Téléverse des fichiers dans l'espace de travail (traitement temporaire) |
| `POST` | `/api/v1/files/upload` | Téléverse des fichiers dans la bibliothèque de fichiers persistante |
| `POST` | `/api/v1/files/save-result` | Enregistre le résultat du traitement d'un outil comme nouvelle version de fichier |
| `GET` | `/api/v1/files` | Liste les fichiers enregistrés (paginé, avec recherche) |
| `GET` | `/api/v1/files/:id` | Récupère les métadonnées du fichier + la chaîne de versions |
| `GET` | `/api/v1/files/:id/download` | Télécharge un fichier |
| `GET` | `/api/v1/files/:id/thumbnail` | Récupère une miniature JPEG de 300 px |
| `DELETE` | `/api/v1/files` | Supprime en masse des fichiers et leurs chaînes de versions (corps : `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | Télécharge plusieurs fichiers dans un seul ZIP (corps : `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | Restaure les fichiers supprimés et leurs chaînes de versions dans l'heure suivant la suppression (corps : `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | Récupère des URL distantes dans l'espace de travail pour les imports basés sur URL |
| `POST` | `/api/v1/preview` | Génère un aperçu WebP compatible avec le navigateur (pour les formats HEIC/HEIF/RAW) |
| `GET` | `/api/v1/files/:id/preview` | Diffuse un aperçu mis en cache ou généré, compatible avec le navigateur, pour un PDF, un document bureautique, une vidéo ou un fichier audio enregistré |
| `POST` | `/api/v1/preview/generate` | Génère à la demande un aperçu MP4 ou MP3 pour un fichier multimédia téléversé sans l'enregistrer au préalable |
| `GET` | `/api/v1/download/:jobId/:filename` | Télécharge un fichier traité depuis un espace de travail |

Pour enregistrer automatiquement le résultat d'un outil dans la bibliothèque, incluez `fileId` comme champ de formulaire multipart référençant un fichier existant de la bibliothèque. Le résultat traité sera enregistré comme nouvelle version.

## Partage des résultats {#result-sharing}

Le résultat d'un outil fini peut être partagé avec un lien public. Le lien ouvre la page `/s/<token>`, qui n'a pas de shell d'application et ne nécessite aucun compte : le jeton dans l'URL est le seul identifiant. Les jetons sont des valeurs base64url de 43 caractères, renvoyées une fois lors de la création et stockées sous forme de résumés SHA-256, de sorte qu'une lecture de base de données ne peut pas relire un lien.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Auth | Créez un lien pour une sortie terminée que possède l'appelant. Corps `{jobId,filename,expiresIn,password?}` ; `201` renvoie `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | Auth | Révoquer un lien. Un lien révoqué cesse de se résoudre immédiatement |
| `GET` | `/api/v1/shares/:token` | Public | Résolvez les métadonnées, ou `{requiresPassword,expiresAt}` jusqu'à ce que le lien soit déverrouillé |
| `POST` | `/api/v1/shares/:token/unlock` | Public | Vérifiez le mot de passe et définissez une allocation horaire du navigateur |
| `GET` | `/api/v1/shares/:token/content` | Public | Flux d'octets pour l'aperçu. Images raster en ligne, autres types forcés à une pièce jointe |
| `GET` | `/api/v1/shares/:token/download` | Public | Diffusez des octets en pièce jointe |

`expiresIn` est `1h`, `24h` ou `7d`. L'expiration ne dépasse jamais le délai de conservation du résultat, et `clamped: true` indique que le délai l'a raccourci. Le mot de passe facultatif comprend 4 à 128 caractères. Cinq tentatives erronées verrouillent le lien pendant quinze minutes et répondent `429` par `Retry-After` ; un mot de passe correct définit une allocation horaire plafonnée par l'expiration du lien.

Create répond par `404` lorsque la tâche, la sortie ou la rétention restante a disparu, et `403` lorsque le partage est désactivé. Cela se produit sur une instance dont chaque visiteur est le même utilisateur anonyme restreint (#778) et sur des instances à authentification facultative jusqu'à ce que quelqu'un se connecte (#132). Les liens inconnus, révoqués, expirés et balayés répondent tous par `404`, jamais un statut différent qui confirmerait l'existence d'un jeton. Un lien protégé par mot de passe répond par `401` à partir du contenu et des itinéraires de téléchargement jusqu'à ce que `unlock` réussisse. `unlock` répond par `401` pour un mot de passe erroné, `400` pour un corps mal formé et `404` pour un lien mort. Revoke répond avec `404` pour un lien manquant ou étranger.

Les métadonnées, le contenu et les itinéraires de téléchargement envoient `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` et `X-Robots-Tag: noindex, nofollow`. La page `/s/<token>` définit également les balises méta `robots` et `referrer`. Aucune limite de tarif par itinéraire n'est définie, le limiteur global s'applique donc.


## Gestion des clés d'API {#api-key-management}

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Auth | Génère une nouvelle clé - affichée une seule fois |
| `GET` | `/api/v1/api-keys` | Auth | Liste les clés (name, id, lastUsedAt - pas la clé brute) |
| `DELETE` | `/api/v1/api-keys/:id` | Auth | Supprime une clé |

## Équipes {#teams}

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Admin (`teams:manage`) | Liste les équipes |
| `POST` | `/api/v1/teams` | Admin (`teams:manage`) | Crée une équipe |
| `PUT` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Met à jour une équipe (au moins un champ requis) |
| `DELETE` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Supprime une équipe (impossible de supprimer l'équipe par défaut ou les équipes ayant des membres) |

## Paramètres {#settings}

La configuration d'exécution utilise un ensemble fermé de clés reconnues. La lecture nécessite `settings:read` et l'écriture `settings:write` ; les clés de sécurité et de conformité nécessitent en plus, respectivement, `security:manage` ou `compliance:manage`. Les paramètres secrets nécessitent les droits d'un administrateur complet, tandis que les identifiants et l'état gérés par des endpoints dédiés sont ici en lecture seule. Les mises à jour groupées sont validées avant l'écriture de toute valeur.

| Méthode | Chemin | Description |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | Récupère tous les paramètres |
| `PUT` | `/api/v1/settings` | Met à jour en masse les paramètres (corps JSON avec des paires clé-valeur) |
| `GET` | `/api/v1/settings/:key` | Récupère un paramètre spécifique par clé |

Clés représentatives : `disabledTools` (tableau JSON d'ID d'outils), `enableExperimentalTools` (booléen), `loginAttemptLimit` (politique de sécurité) et `auditRetentionDays` (politique de conformité). Les clés inconnues sont rejetées.

## Préférences {#preferences}

Les préférences par utilisateur sont distinctes des paramètres de l'instance. Tout utilisateur authentifié peut lire et mettre à jour sa propre carte de préférences.

| Méthode | Chemin | Description |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | Récupère les préférences de l'utilisateur actuel sous forme de `{ "preferences": { ... } }` |
| `PUT` | `/api/v1/preferences` | Insère ou met à jour une ou plusieurs clés de préférence pour l'utilisateur actuel |

## Préréglages d'outils enregistrés {#saved-tool-presets}

Un préréglage est un objet de paramètres nommé pour un outil, dont la portée est la même que celle de la bibliothèque de fichiers : les utilisateurs voient et modifient leurs propres lignes, et `files:all` atteint chaque propriétaire. Une page d'outil enregistre les paramètres dont elle dispose et les charge dans le même formulaire, donc `settings` est le même objet JSON que la demande d'outil accepte. Il est limité à 16 Ko.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Auth | Répertoriez les préréglages de l'utilisateur pour un outil, le plus récent en premier |
| `POST` | `/api/v1/tool-presets` | Auth | Enregistrez `{toolId,name,settings}` et renvoyez `{preset}` avec `201` |
| `PATCH` | `/api/v1/tool-presets/:id` | Auth | Renommez le préréglage, remplacez ses paramètres, ou les deux |
| `DELETE` | `/api/v1/tool-presets/:id` | Auth | Supprimer un préréglage et renvoyer `{ok:true}` |

Les noms sont uniques par utilisateur et par outil ; un double répond `409` par `CONFLICT`. Un préréglage manquant, étranger ou déjà supprimé répond `404` par `NOT_FOUND`, jamais `403`. La validation rejette un ID d'outil inconnu, un nom vide ou comportant plus de 80 caractères et une charge utile de paramètres non-objet ou supérieure à 16 Ko avec `400` et `VALIDATION_ERROR`. Ces itinéraires utilisent le limiteur global et ne fixent aucune limite par itinéraire.


## Rôles {#roles}

Gestion de rôles personnalisés avec des autorisations granulaires.

La création et la modification de rôles sont soumises au confinement d'autorité : le rôle proposé ou actuel ne peut pas surpasser l'acteur en rang, dépasser ses permissions effectives ni élargir sa portée d'outils. Les portées de clés API participent à cette vérification. La suppression d'un rôle personnalisé nécessite également l'autorité d'attribuer le rôle intégré de repli `user` utilisé pour ses membres.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Admin (`audit:read`) | Liste tous les rôles avec le nombre d'utilisateurs |
| `POST` | `/api/v1/roles` | Admin (`security:manage`) | Crée un rôle personnalisé (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | Admin (`security:manage`) | Met à jour un rôle personnalisé (impossible de modifier les rôles intégrés) |
| `DELETE` | `/api/v1/roles/:id` | Admin (`security:manage`) | Supprime un rôle personnalisé (impossible de supprimer les rôles intégrés ; les utilisateurs concernés reviennent au rôle `user`) |

Autorisations disponibles (17) : `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## Journal d'audit {#audit-log}

Point de terminaison réservé aux administrateurs pour examiner les actions pertinentes en matière de sécurité.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Admin (`audit:read`) | Journal d'audit paginé avec filtres optionnels |

Paramètres de requête :

| Paramètre | Description |
|-----------|-------------|
| `page` | Numéro de page (par défaut : 1) |
| `limit` | Entrées par page (par défaut : 50, max : 100) |
| `action` | Filtre par type d'action (par exemple `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | Filtre par adresse IP source |
| `from` | Filtre les entrées postérieures à cette date ISO 8601 |
| `to` | Filtre les entrées antérieures à cette date ISO 8601 |

## Analytique {#analytics}

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Public | Récupère la configuration d'analytique effective (clé PostHog, DSN Sentry, taux d'échantillonnage). Les clés, le DSN et l'ID d'instance sont vides lorsque l'analytique est désactivée, que ce soit par la compilation ou par le paramètre d'instance `analyticsEnabled`. |
| `POST` | `/api/v1/feedback` | Auth | Soumet un retour utilisateur explicite au projet PostHog configuré sous forme de `feedback_submitted`. La route respecte le verrou d'analytique, limite le débit des soumissions, retire les champs de contact sauf si `contactOk` est vrai, et n'accepte jamais le contenu des fichiers, les noms de fichiers, les chemins de téléversement ni le texte d'erreur privé brut. Lorsque l'analytique est désactivée, elle renvoie `{ "ok": true, "accepted": false }`. |
| `PUT` | `/api/v1/settings` | Admin (`settings:write`) | Définit le refus à l'échelle de l'instance. Envoyez un corps JSON `{ "analyticsEnabled": "false" }` pour désactiver l'analytique pour tout le monde, ou `"true"` pour la réactiver. |

## Fonctionnalités / Bundles d'IA {#features-ai-bundles}

Gérez les bundles de fonctionnalités d'IA (installez/désinstallez des packages de modèles d'IA dans l'environnement Docker). Préférez le point de terminaison d'installation au niveau de l'outil lorsque vous activez un outil depuis une automatisation personnalisée : certains outils d'IA nécessitent plus d'un bundle partagé, et ce point de terminaison ignore les bundles déjà installés en ne mettant en file d'attente que ceux qui manquent.

OCR est une amélioration facultative plutôt qu’une dépendance matérielle. Son niveau `fast` Tesseract fonctionne sans pack ; `POST /api/v1/admin/features/ocr/install` installe le pack RapidOCR signé pour `balanced` et `best` sur Linux amd64 ou arm64. Le runtime OCR précis utilise CPU sur les hôtes CPU uniquement et NVIDIA et nécessite au moins 4 GiB de mémoire effective (la limite cgroup du conteneur configuré, sinon la mémoire hôte). SnapOtter signale `requiredMemoryBytes`, `effectiveMemoryBytes` et une raison de compatibilité `insufficient-memory`, et rejette une installation incompatible avant le téléchargement. Cette exigence de mémoire ne s'applique pas à `fast`. Le pack contient environ 208-234 MiB à télécharger et 409-488 MiB installés, selon la cible ; l'index signé lie les tailles exactes appliquées lors de l'installation.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Auth | Liste tous les bundles de fonctionnalités et leur état d'installation |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Admin (`features:manage`) | Installe un bundle de fonctionnalités (asynchrone, renvoie `jobId` pour le suivi de la progression) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Admin (`features:manage`) | Installe chaque bundle requis par un outil ; renvoie l'état par bundle (mis en file d'attente/ignoré) |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Admin (`features:manage`) | Désinstalle un bundle de fonctionnalités et nettoie les fichiers de modèle |
| `GET` | `/api/v1/admin/features/disk-usage` | Admin (`features:manage`) | Récupère l'utilisation totale du disque par les modèles d'IA |
| `POST` | `/api/v1/admin/features/import` | Administrateur (`features:manage`) | Importez un ensemble d'IA hérité (`file`) ou une version OCR hors ligne signée (`index` plus `archive`) |

Une importation OCR isolée doit inclure le `ocr-runtime-index.json` signé de la version et l'archive de plate-forme correspondante. SnapOtter applique les mêmes vérifications de signature Ed25519, de hachage d'artefact, de compatibilité, d'extraction et de test de fumée que celles utilisées par l'installation en ligne :

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

Utilisez l'archive `linux-arm64-cpu-py312` sur arm64. Un artefact signé pour une autre cible est rejeté plutôt qu'installé.

## Opérations d'administration {#admin-operations}

Points de terminaison opérationnels pour l'observabilité, l'assistance, les rapports d'utilisation et l'état des sauvegardes.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Lit le niveau de journalisation d'exécution actuel |
| `POST` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Change le niveau de journalisation d'exécution (`fatal`, `error`, `warn`, `info`, `debug`, `trace`, ou `silent`) |
| `GET` | `/api/v1/metrics` | Admin (`system:health`) | Métriques Prometheus au format texte |
| `GET` | `/api/v1/admin/support-bundle` | Admin (`system:health`) | Télécharge un ZIP de bundle de diagnostic d'assistance caviardé |
| `GET` | `/api/v1/admin/usage` | Admin (`audit:read`) | Données du tableau de bord d'utilisation, avec un paramètre de requête `days` optionnel |
| `GET` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Lit les métadonnées de la dernière sauvegarde et l'état de fraîcheur |
| `POST` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Enregistre une sauvegarde terminée (`type`, `sizeBytes` optionnel, `notes` optionnel) |

## API d'entreprise {#enterprise-apis}

Ces routes sont verrouillées par licence selon leur fonctionnalité d'entreprise associée. Elles exigent toujours l'autorisation SnapOtter indiquée.

**Administrateur intégré complet** signifie que l'acteur authentifié possède le rôle `admin` et l'ensemble complet des permissions d'administrateur effectives. Une portée de clé API qui omet une permission d'administrateur n'est pas admissible.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Admin (`audit:read`) | Exporte les entrées d'audit au format JSON ou CSV avec des filtres |
| `GET` | `/api/v1/enterprise/config/export` | Administrateur intégré complet | Exporte la configuration d'instance caviardée, les rôles personnalisés et les équipes |
| `POST` | `/api/v1/enterprise/config/import` | Administrateur intégré complet | Importe une configuration, avec exécution à blanc optionnelle |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Lit la liste d'autorisation CIDR configurée |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Met à jour la liste d'autorisation CIDR avec prévention de l'auto-verrouillage |
| `GET` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Liste les blocages juridiques des utilisateurs et des équipes |
| `PUT` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Applique ou lève un blocage juridique sur un utilisateur ou une équipe |
| `POST` | `/api/v1/enterprise/scim/token` | Administrateur intégré complet | Génère un jeton bearer SCIM, renvoyé une seule fois |
| `DELETE` | `/api/v1/enterprise/scim/token` | Administrateur intégré complet | Révoque le jeton bearer SCIM actuel |
| `GET` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Lit la configuration de transfert SIEM |
| `PUT` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Met à jour la configuration de transfert SIEM |
| `GET` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Liste les destinations de webhook |
| `POST` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Crée une destination de webhook |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Met à jour une destination de webhook |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Supprime une destination de webhook |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Admin (`webhooks:manage`) | Envoie une charge utile de webhook de test |
| `POST` | `/api/v1/enterprise/users/:id/export` | Admin (`compliance:manage`) | Démarre une tâche d'export d'utilisateur RGPD |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Admin (`compliance:manage`) | Lit l'état de l'export RGPD et l'URL de téléchargement |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Admin (`compliance:manage` ; autorité sur la cible) | Purge définitivement les données d'un utilisateur après confirmation |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Admin (`compliance:manage` ; autorité sur tous les membres) | Purge définitivement les données d'une équipe après confirmation |
| `GET` | `/api/v1/admin/version` | Admin (`system:health`) | Lit les métadonnées de version de l'application, de la build, de Node et du schéma |
| `GET` | `/api/v1/admin/migrations/pending` | Admin (`system:health`) | Compare les migrations packagées avec les migrations appliquées |
| `GET` | `/api/v1/admin/upgrade-check` | Admin (`system:health`) | Exécute les vérifications de préparation à la mise à niveau |

### SCIM 2.0 {#scim-2-0}

Les points de terminaison de découverte SCIM sont publics. Les points de terminaison d'utilisateurs et de groupes exigent le jeton bearer SCIM généré ci-dessus. Les anciens jetons non versionnés sont invalides et doivent être réémis sous forme de jetons `so_scim_v2_...` par un administrateur intégré complet.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Public | Capacités du serveur SCIM |
| `GET` | `/api/v1/scim/v2/Schemas` | Public | Découverte du schéma SCIM |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Public | Découverte des types de ressources SCIM |
| `GET` | `/api/v1/scim/v2/Users` | Jeton SCIM | Liste les utilisateurs, avec un filtre SCIM optionnel |
| `POST` | `/api/v1/scim/v2/Users` | Jeton SCIM | Crée un utilisateur |
| `GET` | `/api/v1/scim/v2/Users/:id` | Jeton SCIM | Récupère un utilisateur |
| `PUT` | `/api/v1/scim/v2/Users/:id` | Jeton SCIM | Remplace un utilisateur |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | Jeton SCIM | Désactive un utilisateur en douceur |
| `GET` | `/api/v1/scim/v2/Groups` | Jeton SCIM | Liste les équipes en tant que groupes SCIM |
| `POST` | `/api/v1/scim/v2/Groups` | Jeton SCIM | Crée une équipe |
| `GET` | `/api/v1/scim/v2/Groups/:id` | Jeton SCIM | Récupère une équipe |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | Jeton SCIM | Remplace une équipe et l'appartenance au groupe |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | Jeton SCIM | Supprime une équipe |

## Modèles de mèmes {#meme-templates}

API d'appui pour l'outil de génération de mèmes.

| Méthode | Chemin | Accès | Description |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Auth | Liste tous les modèles de mèmes disponibles avec les positions des zones de texte |
| `GET` | `/api/v1/meme-templates/full/:filename` | Auth | Sert l'image du modèle en taille réelle |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Auth | Sert la miniature du modèle |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Auth | Sert le fichier de police utilisé pour le rendu du texte des mèmes |

## Réponses d'erreur {#error-responses}

Toutes les erreurs renvoient du JSON :

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| Statut | Signification |
|--------|---------|
| 400 | Requête invalide / échec de la validation |
| 401 | Non authentifié |
| 403 | Autorisations insuffisantes |
| 404 | Ressource introuvable |
| 413 | Fichier trop volumineux (voir `MAX_UPLOAD_SIZE_MB`) |
| 422 | Échec du traitement après validation |
| 429 | Débit limité (voir `RATE_LIMIT_PER_MIN`) |
| 409 | Le bundle de fonctionnalités d'IA requis n'est pas installé (`FEATURE_NOT_INSTALLED`) |
| 500 | Erreur interne du serveur |
| 503 | Le serveur ne peut pas stocker le téléversement ou le résultat, ou ne peut pas exécuter le moteur dont il a besoin. `code` indique lequel. Une panne de stockage est l'une des suivantes : `workspace-cap` (le téléversement ne tient pas dans l'espace de travail restant), `disk-free-floor` (le disque est sous son seuil d'espace libre), `storage-full`, `storage-not-writable`, `storage-write-failed` ou `storage-unavailable` (le système de fichiers local ou le service S3 est injoignable). `ENGINE_UNAVAILABLE` signifie qu'un décodeur, ffprobe ou qpdf n'a pas pu s'exécuter. Réessayez après un court délai. Une panne de stockage disparaît lorsque de l'espace est libéré ou que le service de stockage se rétablit ; `ENGINE_UNAVAILABLE` disparaît lorsqu'un administrateur répare ou réinstalle le moteur. |
