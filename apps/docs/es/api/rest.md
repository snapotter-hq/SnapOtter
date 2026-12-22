---
description: "Referencia completa de la API REST. Endpoints de herramientas, procesamiento por lotes, pipelines, biblioteca de archivos, autenticación, equipos y operaciones de administración."
i18n_source_hash: 2be5240e2303
i18n_provenance: human
i18n_output_hash: 843aac8442a2
i18n_hash_version: 2
---

# Referencia de la API REST {#rest-api-reference}

La documentación interactiva de la API con ejemplos de peticiones y respuestas está disponible en [http://localhost:1349/api/docs](http://localhost:1349/api/docs).

Especificaciones legibles por máquina:
- `/api/v1/openapi.yaml` - especificación OpenAPI 3.1
- `/llms.txt` - resumen apto para LLM
- `/llms-full.txt` - documentación completa apta para LLM

## Límites de peticiones {#rate-limits}

Todas las operaciones pasan por el limitador global, así que cualquier endpoint puede devolver `429` cuando un cliente supera su ventana, incluso si la operación no define un límite propio. Las operaciones con límite propio también indican `429` en sus respuestas. La cabecera `Retry-After` indica cuándo reintentar.

## Autenticación {#authentication}

Todos los endpoints requieren autenticación salvo que `AUTH_ENABLED=false`.

### Token de sesión {#session-token}

En una instalación nueva, la cuenta predeterminada `admin` debe cambiar su contraseña antes de que funcione la llamada a la herramienta de abajo. Consulta [Primer inicio de sesión](#first-login).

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

Las sesiones expiran después de 7 días (configurable mediante `SESSION_DURATION_HOURS`).

### Primer inicio de sesión {#first-login}

Hasta que la cuenta predeterminada `admin` cambie su contraseña, su token de sesión recibe `403` con el código de error `MUST_CHANGE_PASSWORD` en la mayoría de los endpoints, incluidas las llamadas a herramientas y la creación de claves de API. Lo mismo ocurre con cualquier cuenta cuya contraseña haya restablecido un administrador. La respuesta del login lo indica con `user.mustChangePassword: true`. Cambia la contraseña con el token de sesión del login:

```bash
curl -X POST http://localhost:1349/api/auth/change-password \
  -H "Authorization: Bearer <session-token>" \
  -H "Content-Type: application/json" \
  -d '{"currentPassword":"admin","newPassword":"<new-password>"}'
```

La sesión que envió la solicitud sigue siendo válida. Todas las demás sesiones de la cuenta se cierran y todas sus claves de API se revocan. Con `SKIP_MUST_CHANGE_PASSWORD=true` se desactiva el requisito; está pensado para CI y desarrollo.

### Claves de API {#api-keys}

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

Las claves llevan el prefijo `si_` y se almacenan como hashes scrypt; la clave en bruto se muestra una vez y ya no se puede recuperar.

### Endpoints de autenticación {#auth-endpoints}

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `POST` | `/api/auth/login` | Público | Iniciar sesión y obtener un token de sesión |
| `POST` | `/api/auth/logout` | Auth | Destruir la sesión actual |
| `GET` | `/api/auth/session` | Auth | Validar la sesión actual |
| `POST` | `/api/auth/change-password` | Auth | Cambiar la propia contraseña (invalida todas las demás sesiones y claves de API) |
| `GET` | `/api/auth/users` | Admin | Listar todos los usuarios |
| `POST` | `/api/auth/register` | Admin (`users:manage`; autoridad sobre el rol propuesto) | Crear un nuevo usuario |
| `PUT` | `/api/auth/users/:id` | Admin (`users:manage`; autoridad sobre el objetivo) | Actualizar el rol o el equipo de un usuario |
| `POST` | `/api/auth/users/:id/reset-password` | Admin (`users:manage`; autoridad sobre el objetivo) | Restablecer la contraseña de un usuario |
| `DELETE` | `/api/auth/users/:id` | Admin (`users:manage`; autoridad sobre el objetivo) | Eliminar un usuario |
| `GET` | `/api/v1/config/auth` | Público | Comprobar si la autenticación está habilitada y qué métodos SSO se ofrecen |
| `POST` | `/api/auth/mfa/enroll` | Auth | Iniciar la inscripción de MFA con TOTP. Requiere la función enterprise `mfa` |
| `POST` | `/api/auth/mfa/verify` | Auth | Confirmar la inscripción de MFA con un código TOTP |
| `POST` | `/api/auth/mfa/complete` | Público | Completar un desafío de inicio de sesión de MFA pendiente |
| `POST` | `/api/auth/mfa/disable` | Auth | Deshabilitar MFA para el usuario actual |
| `POST` | `/api/auth/users/:id/mfa/reset` | Admin (`users:manage`; autoridad sobre el objetivo) | Restablecer MFA para un usuario |
| `GET` | `/api/auth/oidc/login` | Público | Iniciar el inicio de sesión OIDC cuando OIDC está habilitado |
| `GET` | `/api/auth/oidc/callback` | Público | Callback de autorización OIDC |
| `GET` | `/api/auth/saml/metadata` | Público | XML de metadatos del SP SAML cuando SAML está habilitado |
| `GET` | `/api/auth/saml/login` | Público | Iniciar el inicio de sesión SAML |
| `POST` | `/api/auth/saml/callback` | Público | Servicio consumidor de aserciones SAML |

Cuando MFA está habilitado para un usuario, `POST /api/auth/login` devuelve `{"requiresMfa":true,"mfaToken":"..."}` en lugar de un token de sesión. Envía ese `mfaToken` junto con un código TOTP o de recuperación a `/api/auth/mfa/complete`.

`GET /api/v1/config/auth` returns `authEnabled`, `authMode`, `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled`, `toolPresetsEnabled` and `ssoEnforced` on every instance. `authMode` is `required`, `optional`, `disabled` or `sso`, and `breakGlassActive` reports whether an SSO-only instance has its time-limited local recovery window open. `libraryEnabled`, `pipelinesEnabled`, `apiKeysEnabled`, `jobHistoryEnabled` and `toolPresetsEnabled` are false on a no-login instance whose restricted anonymous role withholds the shared file library, saved pipelines, API keys, job history and cancellation, or tool presets. `authOptional` is true when the app stays open without a login and still shows a sign-in entry. OIDC adds `oidcEnabled`, `oidcProviderName` (null when unset) and `oidcLoginUrl` only when OIDC is enabled. SAML adds `samlEnabled`, `samlProviderName` and `samlLoginUrl` only when SAML is enabled and licensed. `defaultCredentialsActive` is present only when authentication is enabled. When authentication is disabled, or when it is optional and nobody has signed in, `anonymousRole` and `anonymousPermissions` describe the synthetic user. `ssoEnforced` stays false unless the instance is licensed for SSO enforcement.

### Permisos {#permissions}

| Permiso | Admin | Usuario |
|-----------|:-----:|:----:|
| Usar herramientas | ✓ | ✓ |
| Archivos/pipelines/claves de API propios | ✓ | ✓ |
| Ver archivos/pipelines/claves de todos los usuarios | ✓ | - |
| Escribir ajustes | ✓ | - |
| Gestionar usuarios y equipos | ✓ | - |
| Gestionar la marca | ✓ | - |

## Comprobación de estado {#health-check}

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/health` | Público | Comprobación básica de estado. Devuelve `{"status":"healthy","version":"..."}` con 200, o `{"status":"unhealthy"}` con 503 si la base de datos no es accesible. |
| `GET` | `/api/v1/readyz` | Público | Sonda de disponibilidad. Comprueba PostgreSQL, Redis, el espacio en disco y S3 cuando está configurado. Devuelve 503 cuando la instancia no debería recibir tráfico. |
| `GET` | `/api/v1/admin/health` | Admin (`system:health`) | Diagnóstico detallado que incluye tiempo de actividad, modo de almacenamiento, estado de la base de datos, estado de la cola y disponibilidad de GPU. |

## Uso de herramientas {#using-tools}

Cada herramienta sigue el mismo patrón:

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

`<section>` es uno de `image`, `video`, `audio`, `pdf` o `files`.

- La subida es `multipart/form-data`.
- `settings` es una cadena JSON con opciones específicas de la herramienta.
- `clientJobId` es un campo de formulario opcional para la correlación de progreso proporcionada por quien llama.
- `fileId` es un campo de formulario opcional que referencia un elemento existente de la biblioteca de archivos. Cuando está presente, la salida procesada se guarda como una nueva versión y la respuesta incluye `savedFileId`.
- **Las herramientas rápidas** normalmente devuelven 200 JSON: `{"jobId":"...","downloadUrl":"/api/v1/download/<jobId>/<filename>","originalSize":1234,"processedSize":567}`. Obtén el archivo procesado desde `downloadUrl`.
- **Cualquier herramienta en cola** puede devolver 202 JSON si es de larga duración o supera la ventana de espera síncrona: `{"jobId":"...","async":true,"statusUrl":"/api/v1/jobs/<jobId>","progressUrl":"/api/v1/jobs/<jobId>/progress"}`. La cabecera `Location` lleva la misma `statusUrl`. Conéctate a SSE para el progreso, o consulta el [estado del trabajo](#job-status), y descarga cuando termine (consulta [Seguimiento del progreso](#progress-tracking)).
- **Las rutas por lotes** devuelven un archivo ZIP transmitido directamente (con la cabecera `X-Job-Id`) para las herramientas registradas en el registro genérico por lotes.

## Referencia de herramientas {#tools-reference}

### Preajustes de conversión {#conversion-presets}

El catálogo compartido incluye 121 endpoints de preajustes de conversión dedicados, como `jpg-to-png`, `mov-to-mp4`, `m4a-to-mp3`, `pdf-to-jpg` y `excel-to-csv`. Los preajustes son rutas de herramienta de primera clase:

`POST /api/v1/tools/<section>/<presetId>`

Cada preajuste fija el formato de salida y delega en una herramienta base como `convert`, `convert-video`, `extract-audio`, `convert-audio`, `image-to-pdf`, `pdf-to-image`, `svg-to-raster` o `convert-spreadsheet`. Consulta [Preajustes de conversión](/es/tools/conversion-presets) para ver la tabla de rutas completa y los ajustes opcionales.

Los ajustes preestablecidos de compresión funcionan igual. `compress-image-to-20kb`, `compress-image-to-50kb`, `compress-image-to-100kb`, `compress-image-to-200kb` y `compress-image-to-500kb` ejecutan `compress`; `compress-pdf-to-100kb`, `compress-pdf-to-200kb`, `compress-pdf-to-500kb`, `compress-pdf-to-1mb` y `compress-pdf-to-2mb` ejecutan `compress-pdf`. Cada uno fija `mode` en `targetSize` y `targetSizeKb` en el tamaño que aparece en su nombre. Las cinco rutas `compress-image-to-*kb` están obsoletas, pero siguen funcionando. Llama a `compress` con `{"mode":"targetSize","targetSizeKb":N}` en su lugar.

### Esenciales {#essentials}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `resize` | Redimensionar | `width`, `height` (píxeles, o un tamaño físico cuando `unit` es `cm`/`mm`/`in`), `unit` (`px`/`cm`/`mm`/`in`), `dpi` (1-2400, por defecto 300), `fit` (cover/contain/fill/inside/outside), `percentage`, `withoutEnlargement`, `preset` (23 ids de lienzo de redes sociales), `background` (color de relleno hexadecimal para contain) |
| `crop` | Recortar | `left`, `top`, `width`, `height`, `unit` (px/percent) |
| `document-scanner` | Escanear documento | `corners` (percent), `mode` (color/grayscale/black-white), `maxDimension` |
| `rotate` | Girar y voltear | `angle`, `horizontal` (bool), `vertical` (bool), `transparent` (bool; solo PNG/WebP/AVIF/TIFF/JXL, JPEG/GIF siguen en negro) |
| `convert` | Convertir | `format` (jpg/png/webp/avif/tiff/gif/heic/heif), `quality` |
| `compress` | Comprimir | `mode` (quality/targetSize), `quality` (1–100), `targetSizeKb` |
| `signature-for-forms` | Firma para formularios | `width`, `height`, `background` (white/transparent), `format` (png/jpeg), `maxSizeKb`, `threshold` (1-254) |

### Optimización {#optimization}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `optimize-for-web` | Optimizar para web | `format` (webp/jpeg/avif/png), `quality`, `maxWidth`, `maxHeight`, `progressive`, `stripMetadata` |
| `optimize-svg` | Optimizar SVG | `precision` (0-8), `multipass` (bool), `removeMetadata` (bool), `pretty` (bool) |
| `strip-metadata` | Eliminar metadatos | - |
| `edit-metadata` | Editar metadatos | `title`, `description`, `author`, `copyright`, `keywords`, `gps` (lat/lon), `dateTime` |
| `image-dpi` | Definir DPI de la imagen | `dpi` (1-2400, preajustes 72/96/150/300/600), `mode` (metadataOnly/resample) |
| `bulk-rename` | Renombrado masivo | `pattern` (admite `{n}`, `{date}`, `{original}`), `startIndex`, `padding` |
| `image-to-pdf` | Imagen a PDF | `pageSize` (A4/Letter/...), `orientation`, `margin`, `targetSize` ({value, unit}) |
| `favicon` | Generador de favicon | `padding`, `backgroundColor`, `borderRadius` - genera todos los tamaños estándar |

### Ajustes {#adjustments}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `adjust-colors` | Ajustar colores | `brightness`, `contrast`, `exposure`, `saturation`, `temperature`, `tint`, `hue`, `sharpness`, `red`, `green`, `blue`, `effect` (none/grayscale/sepia/invert) |
| `sharpening` | Enfoque | `method` (adaptive/unsharp-mask/high-pass), `sigma`, `m1`, `m2`, `x1`, `y2`, `y3`, `amount`, `radius`, `threshold`, `strength`, `kernelSize` (3/5), `denoise` (off/light/medium/strong) |
| `replace-color` | Reemplazar color | `sourceColor`, `targetColor` (reemplazo), `makeTransparent`, `tolerance` |
| `color-blindness` | Simulación de daltonismo | `simulationType` (protanopia/deuteranopia/tritanopia/protanomaly/deuteranomaly/tritanomaly/achromatopsia/blueConeMonochromacy, por defecto \"deuteranomaly\") |
| `duotone` | Duotono | `shadow` (hex), `highlight` (hex), `intensity` (0-100) |
| `pixelate` | Pixelar | `blockSize` (2-128), `region` ({left, top, width, height} para pixelado parcial) |
| `vignette` | Viñeta | `strength` (0.1-1), `color` (hex), `radius`, `softness`, `roundness`, `centerX`, `centerY` |

### Herramientas de IA {#ai-tools}

Todas las herramientas de IA se ejecutan en tu hardware: CPU por defecto, o NVIDIA CUDA cuando hay una GPU NVIDIA compatible disponible. La aceleración de iGPU Intel/AMD mediante VA-API, Quick Sync u OpenCL no es compatible hoy en día para la inferencia de IA. No se necesita internet.

| ID de herramienta | Nombre | Modelo de IA | Ajustes clave |
|---------|------|---------|-------------|
| `remove-background` | Eliminar fondo | rembg (BiRefNet / U2-Net) | Fase 1: `model`, `edgeRefine` (0-3), `decontaminate`. Fase 2 (`/api/v1/tools/image/remove-background/effects`), `/batch` y pipelines: `backgroundType` (transparent/color/gradient/blur, además de image en `/effects`), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurEnabled`, `blurIntensity`, `shadowEnabled`, `shadowOpacity`, `outputFormat` (png/webp/avif) |
| `remove-gif-background` | Eliminar fondo de GIF | rembg, fotograma a fotograma | `model`, `outputFormat` (webp/gif/apng), `backgroundType` (transparent/color/gradient/blur/image), `backgroundColor`, `gradientColor1`, `gradientColor2`, `gradientAngle`, `blurIntensity` (0-100), `shadowEnabled`, `shadowOpacity` (0-100), `edgeRefine` (0-3), `decontaminate` |
| `upscale` | Escalado de imagen | RealESRGAN | `scale` (2/4), `model`, `faceEnhance`, `denoise`, `format`, `quality` |
| `erase-object` | Borrador de objetos | LaMa (ONNX) | Máscara enviada como segunda parte de archivo (nombre de campo `mask`), `format`, `quality` |
| `ocr` | OCR / Extracción de texto | Tesseract (rápido); RapidOCR + PP-OCR ONNX (equilibrado/mejor) | `quality` (rápido/equilibrado/mejor), `language`, `enhance` |
| `blur-faces` | Difuminar rostro / PII | MediaPipe | `blurRadius`, `sensitivity` |
| `smart-crop` | Recorte inteligente | MediaPipe + Sharp | `mode` (subject/face/trim), `strategy` (attention/entropy), `width`, `height`, `padding`, `facePreset` (closeup/head-shoulders/upper-body/half-body), `sensitivity`, `threshold`, `padToSquare`, `padColor`, `targetSize`, `quality` |
| `remove-text-watermark` | Eliminar marca de agua de texto | LaMa (ONNX) + Tesseract / RapidOCR | `regions`, `detect`, `sensitivity`, `padding`, `detector` (fast/balanced/best), `language`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `product-photo-finish` | Acabado de foto de producto | rembg (BiRefNet) + Sharp | `margin`, `liftStrength`, `backdrop` (keep/color), `backgroundColor`, `outputFormat` (png/jpeg/webp/avif), `quality` |
| `image-enhancement` | Mejora de imagen | Basada en análisis | `mode` (auto/exposure/contrast/color/sharpness), `strength` |
| `enhance-faces` | Mejora de rostros | GFPGAN / CodeFormer | `model` (gfpgan/codeformer), `strength`, `sensitivity`, `centerFace` |
| `colorize` | Colorización con IA | DDColor | `intensity`, `model` |
| `alt-text` | AI Alt Text | Salesforce BLIP | `length` (short/medium/detailed), `style` (neutral/descriptive) |
| `noise-removal` | Eliminación de ruido | Reducción de ruido por niveles | `tier` (quick/balanced/quality/maximum), `strength`, `detailPreservation`, `colorNoise`, `format`, `quality` |
| `red-eye-removal` | Eliminación de ojos rojos | Puntos de referencia faciales + análisis de color | `sensitivity`, `strength` |
| `restore-photo` | Restauración de fotos | Pipeline de varios pasos | `mode` (auto/light/heavy), `scratchRemoval`, `faceEnhancement`, `fidelity`, `denoise`, `denoiseStrength`, `colorize` |
| `passport-photo` | Foto de pasaporte | Puntos de referencia de MediaPipe | Flujo en dos fases. El análisis usa multipart `file`; la generación usa JSON con `countryCode`, `bgColor`, `printLayout` (none/4x6/a4), puntos de referencia y dimensiones de la imagen |
| `content-aware-resize` | Redimensionado con reconocimiento de contenido | Seam carving (caire) | `width`, `height`, `protectFaces`, `blurRadius`, `sobelThreshold`, `square` |
| `transparency-fixer` | Corrector de transparencia PNG | BiRefNet HR-matting | `defringe` (0-100), `outputFormat` (png/webp) |
| `background-replace` | Reemplazar fondo | rembg (BiRefNet) | `backgroundType` (color/gradient), `color` (hex), `gradientColor1`, `gradientColor2`, `gradientAngle`, `feather` (0-20), `format` (png/webp) |
| `blur-background` | Difuminar fondo | rembg (BiRefNet) | `intensity` (1-100), `feather` (0-20), `format` (png/webp) |
| `ai-canvas-expand` | Expansión de lienzo con IA | LaMa (outpainting) | `extendTop`, `extendRight`, `extendBottom`, `extendLeft` (px), `tier` (fast/balanced/high), `format`, `quality` |

### Marca de agua y superposición {#watermark-overlay}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `watermark-text` | Marca de agua de texto | `text`, `font`, `fontSize`, `color`, `opacity`, `position`, `rotation`, `tile` |
| `watermark-image` | Marca de agua de imagen | `opacity`, `position`, `scale` - el segundo archivo es la marca de agua |
| `text-overlay` | Superposición de texto | `text`, `font`, `fontSize`, `color`, `x`, `y`, `background`, `padding`, `borderRadius` |
| `compose` | Composición de imagen | `x`, `y`, `opacity`, `blend` - el segundo archivo se superpone encima |
| `meme-generator` | Generador de memes | `templateId`, `textLayout` (top-bottom/top-only/bottom-only/center/side-by-side), `textBoxes` ([{id, text}]), `fontFamily` (anton/arial-black/comic-sans/montserrat/bebas-neue/permanent-marker/roboto), `fontSize`, `textColor`, `strokeColor`, `textAlign`, `allCaps`. Admite el modo plantilla (cuerpo JSON con `templateId`) o el modo de imagen personalizada (multipart con archivo). |
| `annotate` | Anotar imagen | Segunda `file` opcional como capa PNG transparente o `annotations` declarativas (`arrow`, `rect`, `ellipse`, `line`, `text`, `blur`), `format` (auto/png/jpeg/webp/avif/tiff), `quality` (1-100) |

### Utilidades {#utilities}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `info` | Información de imagen | - (devuelve ancho, alto, formato, tamaño, canales, hasAlpha, DPI, EXIF) |
| `compare` | Comparar imágenes | `mode` (side-by-side/overlay/diff), `diffThreshold` - el segundo archivo es el objetivo de la comparación |
| `find-duplicates` | Buscar duplicados | `threshold` (distancia de hash perceptual, por defecto 8) - multiarchivo |
| `color-palette` | Paleta de colores | `count` (número de colores dominantes), `format` (hex/rgb) |
| `qr-generate` | Generador de códigos QR | `data`, `size`, `margin`, `colorDark`, `colorLight`, `errorCorrectionLevel`, `dotStyle`, `cornerStyle`, `logo` (archivo opcional) |
| `barcode-read` | Lector de códigos de barras | - (detecta automáticamente QR, EAN, Code128, DataMatrix, etc.) |
| `image-to-base64` | Imagen a Base64 | `format` (data-uri/plain), `mimeType` |
| `html-to-image` | HTML a imagen | `url`, `format` (png/jpg/webp), `quality`, `fullPage`, `devicePreset` (desktop/tablet/mobile/custom), `viewportWidth`, `viewportHeight` |
| `histogram` | Histograma | `scale` (linear/log) - devuelve un gráfico de histograma RGB + estadísticas por canal |
| `lqip-placeholder` | Marcador de posición LQIP | `width` (4-64), `blur`, `strategy` (blur/pixelate/solid), `format` (webp/png/jpeg), `quality` |
| `barcode-generate` | Generador de códigos de barras | `text`, `type` (code128/ean13/upca/code39/itf14/datamatrix), `scale` (1-8), `includeText` (bool). Cuerpo JSON, sin subida de archivo. |
| `aspect-ratio-calculator` | Calculadora de relación de aspecto | `width`, `height`, `newWidth`, `newHeight`, `round` (bool). Cuerpo JSON, sin subida de archivo; devuelve el valor que falta. |

### Diseño y composición {#layout-composition}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `collage` | Collage / Cuadrícula | `template`, `gap`, `backgroundColor`, `borderRadius` - multiarchivo |
| `stitch` | Unir / Combinar | `direction` (horizontal/vertical/grid), `gap`, `backgroundColor`, `alignment` - multiarchivo |
| `split` | División de imagen | `mode` (grid/rows/cols), `rows`, `cols`, `tileWidth`, `tileHeight` |
| `multi-photo-extract` | Extraer fotos | `backgroundTolerance` (1-255), `minArea` (0.1-50, percent of page), `maxPhotos` (1-50), `padding` (0-200 px), `outputFormat` (png/jpg/webp), `quality` (1-100) |
| `border` | Borde y marco | `width`, `color`, `style` (solid/gradient/pattern), `borderRadius`, `padding`, `shadow` |
| `beautify` | Embellecer captura de pantalla | `backgroundType` (solid/linear-gradient/radial-gradient/image/transparent), `gradientStops`, `padding`, `borderRadius`, `shadowPreset`, `frame` (none/macos-light/macos-dark/windows-light/windows-dark/browser-light/browser-dark/iphone/macbook/ipad/...), `socialPreset` (none/twitter/linkedin/instagram-square/instagram-story/facebook/producthunt), `watermarkText`, `outputFormat` |
| `mockup-generator` | Generador de mockups | `template` (iphone/ipad/macbook/phone-tilted/monitor/poster-frame/poster-angled/mug/tshirt/custom), `customCorners`, `fit` (cover/contain/stretch), `backgroundType`, `padding`, `shadowPreset`, `outputFormat` |
| `circle-crop` | Recorte circular | `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `rounded-crop` | Recorte redondeado | `shape` (rounded-square/squircle), `cornerRadius` (0-50, porcentaje del lado más corto), `zoom` (1-5), `offsetX`, `offsetY`, `borderWidth`, `borderColor`, `background` (transparent/hex), `outputSize` |
| `image-pad` | Relleno de imagen | `target` (16:9/9:16/1:1/4:3/3:4/custom), `ratioW`, `ratioH`, `background` (color/transparent/blur), `color` (hex), `padding` (0-50%) |
| `sprite-sheet` | Hoja de sprites | `columns` (1-16), `padding`, `background` (hex), `format` (png/webp/jpeg), `quality` - multiarchivo (2-64 imágenes) |

### Formato y conversión {#format-conversion}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `svg-to-raster` | SVG a ráster | `format` (png/jpeg/webp/avif/tiff/gif/heif), `width`, `height`, `scale`, `dpi`, `background` |
| `vectorize` | Imagen a SVG | `colorMode` (bw/color), `threshold`, `colorPrecision`, `filterSpeckle`, `pathMode` (none/polygon/spline) |
| `gif-tools` | Herramientas GIF | `mode` (resize/optimize/speed/reverse/extract/rotate), `width`, `height`, `percentage`, `colors` (2/4/16/256), `dither`, `effort`, `speedFactor`, `extractMode` (single/range/all), `frameNumber`, `frameStart`, `frameEnd`, `extractFormat` (png/webp), `angle` (90/180/270), `flipH`, `flipV`, `loop` |
| `gif-webp` | Conversor GIF/WebP | `quality` (1-100), `lossless` (bool), `resizePercent` (10-100) |

### Herramientas de vídeo {#video-tools}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `convert-video` | Convertir vídeo | `format` (mp4/mov/webm/avi/mkv), `quality` (high/balanced/small) |
| `compress-video` | Comprimir vídeo | `mode` (quality/targetSize), `quality` (light/balanced/strong), `resolution` (original/1080p/720p/480p), `targetSizeKb` |
| `trim-video` | Recortar vídeo | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS`, `precise` (bool, corte con precisión de fotograma) |
| `mute-video` | Silenciar vídeo | - |
| `video-to-gif` | Vídeo a GIF | `fps` (1-30), `width`, `startS`, `durationS` (máx. 60 s) |
| `resize-video` | Redimensionar vídeo | `width`, `height`, `preset` (custom/2160p/1440p/1080p/720p/480p/360p) |
| `crop-video` | Recortar vídeo | `width`, `height`, `x`, `y` |
| `rotate-video` | Girar vídeo | `transform` (cw90/ccw90/180/hflip/vflip) |
| `change-fps` | Cambiar FPS | `fps` (1-120) |
| `interpolate-video` | Interpolar vídeo | `mode` (fps/multiplier), `fps` (1-240), `multiplier` (2/4), `quality` (standard/high) |
| `upscale-video` | Escalar video | `scale` (2/4) |
| `video-color` | Color de vídeo | `brightness`, `contrast`, `saturation`, `gamma` |
| `video-speed` | Velocidad de vídeo | `factor` (0.25-4), `keepPitch` (bool) |
| `reverse-video` | Invertir vídeo | - (máx. 5 minutos por defecto; `REVERSE_VIDEO_MAX_DURATION_S`) |
| `video-loudnorm` | Normalizar audio | - (EBU R128) |
| `aspect-pad` | Relleno de proporción | `target` (16:9/9:16/1:1/4:5/4:3/3:4/custom), `ratioW`, `ratioH`, `fill` (pad/blur/crop), `color` (hex), `blur` (2-50) |
| `blur-pad` | Relleno difuminado | `target` (16:9/9:16/1:1/4:3/3:4), `blur` (2-50) |
| `watermark-video` | Marca de agua en vídeo | `text`, `position`, `fontSize`, `opacity`, `color` |
| `stabilize-video` | Estabilizar vídeo | `smoothing` (5-60, en fotogramas) |
| `gif-to-video` | GIF a vídeo | `format` (mp4/webm/mov) |
| `video-to-webp` | Vídeo a WebP | `fps`, `width`, `quality`, `loop` (bool) |
| `video-to-avif` | Vídeo a AVIF | `fps` (1-30), `width` (64-1280), `startS`, `durationS` (máx. 60 s), `quality` (1-100), `loop` (bool) |
| `video-to-frames` | Vídeo a fotogramas | `mode` (all/nth/timestamps), `n`, `timestamps`, `format` (png/jpg) |
| `merge-videos` | Combinar vídeos | - (multiarchivo, normalizado a la resolución del primer vídeo) |
| `replace-audio` | Reemplazar audio | - (archivo de vídeo + audio, dos archivos) |
| `burn-subtitles` | Incrustar subtítulos | `fontSize` (8-72) - archivo de vídeo + subtítulos |
| `embed-subtitles` | Insertar subtítulos | `language` (código ISO 639-2/B) - archivo de vídeo + subtítulos |
| `extract-subtitles` | Extraer subtítulos | - (genera SRT) |
| `convert-subtitles` | Convertir subtítulos | `format` (srt/vtt/ass), `encoding` (auto/utf-8/windows-1252/windows-1250/windows-1251/windows-1256/iso-8859-2/gb18030/big5/shift_jis/euc-kr) |
| `images-to-video` | Imágenes a vídeo | `secondsPerImage` (0.5-10), `resolution` (1080p/720p/square), `fps` - multiarchivo |
| `video-metadata` | Limpiar metadatos de vídeo | - |
| `auto-subtitles` | Subtítulos automáticos (IA) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `format` (srt/vtt) |
| `extract-audio` | Extraer audio | `format` (mp3/wav/m4a/ogg) |

### Herramientas de audio {#audio-tools}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `convert-audio` | Convertir audio | `format` (mp3/wav/ogg/flac/m4a), `mode` (bitrate/targetSize), `bitrateKbps` (32-320), `targetSizeKb`, `sampleRate` |
| `trim-audio` | Recortar audio | `mode` (range/ends), `startS`, `endS`, `cutStartS`, `cutEndS` |
| `volume-adjust` | Ajustar volumen | `gainDb` (-30 a 30) |
| `normalize-audio` | Normalizar audio | - (EBU R128, -16 LUFS) |
| `fade-audio` | Fundido de audio | `fadeInS` (0-30), `fadeOutS` (0-30); al menos uno debe ser mayor que 0 |
| `reverse-audio` | Invertir audio | - |
| `audio-speed` | Velocidad de audio | `factor` (0.25-4) |
| `pitch-shift` | Cambio de tono | `semitones` (-12 a 12) |
| `audio-channels` | Canales de audio | `mode` (stereo-to-mono/mono-to-stereo/swap) |
| `silence-removal` | Eliminación de silencios | `thresholdDb` (-80 a -20), `minSilenceS` (0.1-5) |
| `noise-reduction` | Reducción de ruido | `strength` (light/medium/strong) |
| `merge-audio` | Combinar audio | `format` (mp3/wav/flac/m4a) - multiarchivo |
| `split-audio` | Dividir audio | `mode` (time/parts/silence), `segmentS`, `parts`, `thresholdDb`, `minSilenceS` |
| `ringtone-maker` | Creador de tonos de llamada | `startS`, `durationS` (1-30) |
| `waveform-image` | Imagen de forma de onda | `width`, `height`, `color` (hex) |
| `waveform-to-audio` | Forma de onda a audio | `duration` (0.5-120), `carrier` (tone/noise), `frequency` (40-12000), `gainDb` (-30 to 24), `channelMode` (mono/stereo) |
| `audio-metadata` | Metadatos de audio | `strip` (bool), `title`, `artist`, `album` |
| `transcribe-audio` | Transcribir audio (IA) | `language` (auto/en/de/fr/es/zh/ja/ko/id/th/vi), `outputFormat` (txt/srt/vtt) |
| `stem-separation` | Separación de stems (IA) | `mode` (two-stem/four-stem), `model` (htdemucs/htdemucs_ft), `outputFormat` (mp3/wav/flac) |

### Herramientas de documentos {#document-tools}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `merge-pdf` | Combinar PDF | - (multiarchivo, hasta 20 PDF) |
| `split-pdf` | Dividir PDF | `mode` (range/every), `range`, `everyN` (1-500) |
| `compress-pdf` | Comprimir PDF | `mode` (quality/targetSize), `quality` (1-100), `targetSizeKb` |
| `rotate-pdf` | Girar PDF | `angle` (90/180/270), `range` (rango de páginas) |
| `extract-pages` | Extraer páginas | `range` (sintaxis de qpdf, p. ej. \"1-5,8,10-z\") |
| `remove-pages` | Eliminar páginas | `pages` (rango de qpdf a eliminar) |
| `organize-pdf` | Organizar PDF | `order` (orden de páginas de qpdf, p. ej. \"3,1,2,5-z\") |
| `multi-tool-pdf` | Herramienta multifunción PDF | `items` (plan de páginas, `[{doc, page, rot}]`, hasta 1200 páginas), `pageCounts` - multiarchivo (hasta 20 PDF) |
| `protect-pdf` | Proteger PDF | `userPassword`, `ownerPassword` (AES-256) |
| `unlock-pdf` | Desbloquear PDF | `password` |
| `repair-pdf` | Reparar PDF | - |
| `linearize-pdf` | Optimizar PDF para web | - (lineariza para una visualización web rápida) |
| `grayscale-pdf` | PDF en escala de grises | - |
| `pdfa-convert` | Convertir a PDF/A | - (PDF/A-2 de archivo) |
| `crop-pdf` | Recortar PDF | `mode` (uniform/sides/region), `margin` (0-2000 puntos), `top`/`right`/`bottom`/`left`, `x`/`y`/`width`/`height` |
| `resize-pdf-pages` | Cambiar tamaño de páginas PDF | `pageSize` (`4x6in`, `100x150mm`, `a4`, `a5`, `a6`, `letter`, `legal`, `custom`), `width`, `height`, `unit` (`in`, `mm`), `keepOrientation` |
| `nup-pdf` | PDF N-up | `perSheet` (2/3/4/8/9/12/16), `border` (predeterminado: true), `margin` (puntos, 0-72, predeterminado: 0) |
| `booklet-pdf` | Folleto PDF | `perSheet` (2/4/6/8) |
| `watermark-pdf` | Marca de agua en PDF | `text`, `position`, `fontSize`, `opacity`, `rotation` |
| `pdf-page-numbers` | Números de página de PDF | `position` (bl/bc/br/tl/tc/tr), `fontSize` |
| `flatten-pdf` | Aplanar PDF | - (fija formularios y anotaciones) |
| `fill-pdf-form` | Rellenar formulario PDF | `fields` (object), `flatten` (bool) |
| `redact-pdf` | Redactar PDF | `terms` (string[]), `areas` (`{page,x,y,w,h}[]`), `fill` (black/white), `caseSensitive` (bool) |
| `annotate-pdf` | Anotar PDF | `items` (`{page,x,y,w,h}`) |
| `edit-pdf` | PDF Editor | Ruta multipart personalizada con PDF `file` (y `password` si está cifrado) o un `sessionId` del editor, más un JSON `ops` con el documento de edición |
| `sign-pdf` | Firmar PDF | Ruta multipart personalizada con PDF `file`, archivos de firma `sig0`, `sig1` y el array JSON `placements` |
| `pdf-to-text` | PDF a texto | - |
| `pdf-to-excel` | PDF a Excel | `mode` (tables/text), `output` (xlsx/csv), `pages` |
| `pdf-to-word` | PDF a Word | - |
| `extract-pdf-images` | Extraer imágenes de PDF | `pages` (all/range), `minSize`, `format` (original/png/jpg) |
| `pdf-to-markdown` | PDF a Markdown | - (genera un archivo `.md`) |
| `pdf-metadata` | Metadatos de PDF | `title`, `author`, `subject`, `keywords`, `stripAll` |
| `convert-document` | Convertir documento | `format` (docx/odt/rtf/txt) |
| `convert-presentation` | Convertir presentación | `format` (pptx/odp) |
| `convert-spreadsheet` | Convertir hoja de cálculo | `format` (xlsx/ods/csv) |
| `excel-to-pdf` | Excel a PDF | - |
| `word-to-pdf` | Word a PDF | - |
| `unlock-office` | Desbloquear archivo de Office | `password` (opcional) |
| `powerpoint-to-pdf` | PowerPoint a PDF | - |
| `html-to-pdf` | HTML a PDF | - (recursos remotos deshabilitados) |
| `docx-to-markdown` | Word a Markdown | - (ZIP cuando el documento tiene imágenes) |
| `markdown-to-docx` | Markdown a Word | - |
| `markdown-to-html` | Markdown a HTML | - |
| `markdown-to-pdf` | Markdown a PDF | - (recursos remotos deshabilitados) |
| `epub-convert` | Convertir EPUB | `format` (pdf/docx/html/md) |
| `to-epub` | Convertir a EPUB | - (acepta .docx, .md, .html, .txt) |
| `ocr-pdf` | OCR de PDF (IA) | `quality` (fast/balanced/best), `language` (auto/en/de/fr/es/zh/ja/ko), `pages` |
| `pdf-to-image` | PDF a imagen | `pages` (all/range), `format`, `dpi`, `quality` |
| `pdf-to-jpg` | PDF a JPG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-png` | PDF a PNG | `pages`, `dpi`, `quality`, `colorMode` |
| `pdf-to-tiff` | PDF a TIFF | `pages`, `dpi`, `quality`, `colorMode` |

### Herramientas de archivos {#file-tools}

| ID de herramienta | Nombre | Ajustes clave |
|---------|------|-------------|
| `chart-maker` | Creador de gráficos | `kind` (bar/line/pie), `title`, `width`, `height` |
| `csv-excel` | CSV a Excel | `sheet` (número de hoja de cálculo para la entrada XLSX) - bidireccional |
| `csv-json` | CSV a JSON | `pretty` (bool) - bidireccional |
| `csv-to-sql` | CSV / Excel a SQL | `tableName`, `dialect` (postgres/mysql/sqlite), `createTable` (bool), `rowsPerInsert` (1-1000), `sheet` (hoja de XLSX) |
| `json-xml` | JSON a XML | `pretty` (bool) - bidireccional |
| `split-csv` | Dividir CSV | `rowsPerFile` (1-1000000), `keepHeader` (bool) |
| `merge-csvs` | Combinar CSV | - (multiarchivo, columnas coincidentes) |
| `merge-text` | Unir archivos de texto | `separator` (blank-line/rule/filename-heading) - multiarchivo, 2-50 archivos |
| `yaml-json` | YAML / JSON | - (bidireccional) |
| `xml-to-csv` | XML a CSV | - (encuentra automáticamente los elementos repetidos) |
| `convert-font` | Convertir fuente | `format` (ttf, otf, woff, woff2) |
| `convert-case` | Convertir mayúsculas y minúsculas | `text`, `mode` (upper/lower/sentence/title/capitalized/inverse/alternating/camel/pascal/snake/kebab), `locale` (etiqueta BCP 47). Cuerpo JSON, sin subida de archivo; devuelve el texto convertido. |
| `proportion-calculator` | Calculadora de proporciones | `a`, `b`, `c`, `mode` (direct/inverse). Cuerpo JSON, sin subida de archivo; devuelve el valor que falta. |
| `base64` | Codificar / decodificar Base64 | `text`, `mode` (encode/decode), `urlSafe` (bool). Cuerpo JSON, sin subida de archivo; devuelve el texto convertido. |
| `excel-to-csv` | Excel a CSV | preajuste de conversión dedicado respaldado por `convert-spreadsheet` |
| `otf-to-ttf` | OTF a TTF | preajuste de conversión dedicado respaldado por `convert-font` |
| `woff-to-ttf` | WOFF a TTF | preajuste de conversión dedicado respaldado por `convert-font` |
| `woff2-to-ttf` | WOFF2 a TTF | preajuste de conversión dedicado respaldado por `convert-font` |
| `ttf-to-woff2` | TTF a WOFF2 | preajuste de conversión dedicado respaldado por `convert-font` |
| `create-zip` | Crear ZIP | - (multiarchivo, 2-50 archivos) |
| `extract-zip` | Extraer ZIP | - (protegido contra bombas) |

### HTML a imagen {#html-to-image}

Captura una página web como imagen. A diferencia de otras herramientas, este endpoint acepta `application/json` en lugar de datos de formulario multipart (no hace falta subir archivos).

**Endpoint:** `POST /api/v1/tools/image/html-to-image`

**Content-Type:** `application/json`

| Parámetro | Tipo | Por defecto | Descripción |
|-----------|------|---------|-------------|
| `url` | string | (obligatorio) | URL a capturar (solo http/https) |
| `format` | string | `"png"` | Formato de salida: `jpg`, `png`, `webp` |
| `quality` | number | `90` | Calidad 1-100 (solo JPG/WebP) |
| `fullPage` | boolean | `false` | Capturar la página completa con desplazamiento |
| `devicePreset` | string | `"desktop"` | `desktop`, `tablet`, `mobile`, `custom` |
| `viewportWidth` | number | `1280` | Ancho personalizado del viewport 320-3840 |
| `viewportHeight` | number | `720` | Alto personalizado del viewport 320-2160 |
| `clientJobId` | string | (generado) | Tu propio ID de trabajo, para abrir el flujo de progreso antes de que llegue la respuesta |

**Ejemplo:**

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/html-to-image \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url": "https://snapotter.com", "format": "png", "devicePreset": "desktop"}'
```

**Respuesta:**

```json
{
  "jobId": "uuid",
  "downloadUrl": "/api/v1/download/{jobId}/screenshot.png",
  "originalSize": 0,
  "processedSize": 54321
}
```

La captura se ejecuta como un trabajo en cola. Si termina dentro de la ventana de espera síncrona, recibes el resultado anterior con `200`. Una captura más lenta responde `202` con `{"jobId":"...","async":true}`; síguela como se describe en [Seguimiento del progreso](#progress-tracking). Hasta la versión 2.3.0 este endpoint siempre esperaba y respondía `200`, así que los scripts que solo manejan `200` también deberían manejar `202`.

### Subrutas de herramientas {#tool-sub-routes}

Algunas herramientas exponen endpoints adicionales más allá del estándar `POST /api/v1/tools/<section>/<toolId>`:

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/api/v1/tools/popular` | Devuelve los ID de las herramientas populares, recurriendo a una lista predeterminada curada cuando los datos de uso son escasos |
| `POST` | `/api/v1/tools/image/remove-background/effects` | Aplica efectos de fondo (color/degradado/desenfoque/sombra) sin volver a ejecutar la IA. Usa la máscara en caché de la eliminación inicial. |
| `POST` | `/api/v1/tools/image/edit-metadata/inspect` | Leer los metadatos EXIF/IPTC/XMP existentes de una imagen |
| `POST` | `/api/v1/tools/image/strip-metadata/inspect` | Inspeccionar los campos de metadatos antes de eliminarlos |
| `POST` | `/api/v1/tools/image/passport-photo/analyze` | Fase 1: detección de rostros con IA + eliminación de fondo. Devuelve los puntos de referencia faciales y los datos en caché. |
| `POST` | `/api/v1/tools/image/passport-photo/generate` | Fase 2: recortar, redimensionar y crear mosaicos usando el análisis en caché. Sin volver a ejecutar la IA. |
| `POST` | `/api/v1/tools/image/gif-tools/info` | Obtener metadatos del GIF (número de fotogramas, dimensiones, duración) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/info` | Obtener metadatos del PDF (número de páginas, dimensiones) |
| `POST` | `/api/v1/tools/pdf/pdf-to-image/preview` | Generar una vista previa de una página específica del PDF |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/info` | Obtener metadatos del PDF para el preajuste JPG dedicado |
| `POST` | `/api/v1/tools/pdf/pdf-to-jpg/preview` | Generar una vista previa de página de PDF con el preajuste JPG |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/info` | Obtener metadatos del PDF para el preajuste PNG dedicado |
| `POST` | `/api/v1/tools/pdf/pdf-to-png/preview` | Generar una vista previa de página de PDF con el preajuste PNG |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/info` | Obtener metadatos del PDF para el preajuste TIFF dedicado |
| `POST` | `/api/v1/tools/pdf/pdf-to-tiff/preview` | Generar una vista previa de página de PDF con el preajuste TIFF |
| `POST` | `/api/v1/tools/image/svg-to-raster/batch` | Convertir por lotes varios SVG a ráster |
| `POST` | `/api/v1/tools/image/image-enhancement/analyze` | Analizar la calidad de la imagen y devolver recomendaciones de mejora |
| `POST` | `/api/v1/tools/image/optimize-for-web/preview` | Vista previa ligera para el ajuste de parámetros en vivo. Devuelve una imagen optimizada con cabeceras de tamaño. |

## Procesamiento por lotes {#batch-processing}

Aplica una herramienta genérica habilitada para lotes a varios archivos a la vez. Devuelve un archivo ZIP. Las rutas personalizadas multiarchivo o de varios pasos, como la firma de PDF y las rutas de preajuste de PDF a imagen, usan su propio contrato de endpoint en lugar de la ruta genérica `/batch`.

La herramienta `ocr-pdf` admite esta ruta genérica `/batch`.

```bash example
curl -X POST http://localhost:1349/api/v1/tools/image/compress/batch \
  -H "Authorization: Bearer <token>" \
  -F "files=@a.jpg" \
  -F "files=@b.jpg" \
  -F "files=@c.jpg" \
  -F 'settings={"quality":80}'
```

La concurrencia se controla mediante `CONCURRENT_JOBS` (por defecto: detectado automáticamente a partir de los núcleos de la CPU). `MAX_BATCH_SIZE` limita el número de archivos por lote (por defecto: 100; establece 0 para sin límite).

## Pipelines {#pipelines}

### Ejecutar un pipeline {#execute-a-pipeline}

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

La salida de cada paso es la entrada del siguiente paso. Los pipelines permiten 20 pasos por defecto, configurable mediante `MAX_PIPELINE_STEPS`. Establece `MAX_PIPELINE_STEPS=0` para eliminar el límite.

### Guardar y gestionar pipelines {#save-and-manage-pipelines}

| Método | Ruta | Descripción |
|--------|------|-------------|
| `POST` | `/api/v1/pipeline/save` | Guardar un pipeline con nombre (`name`, `description`, `steps[]`) |
| `GET` | `/api/v1/pipeline/list` | Listar los pipelines guardados (los administradores ven todos; los usuarios ven los propios) |
| `GET` | `/api/v1/pipeline/:id` | Leer un pipeline guardado (propietario, administrador o pipeline heredado sin propietario) |
| `PUT` | `/api/v1/pipeline/:id` | Actualizar el nombre, la descripción y los pasos de un pipeline (propietario o administrador) |
| `DELETE` | `/api/v1/pipeline/:id` | Eliminar (propietario o administrador) |
| `GET` | `/api/v1/pipeline/tools` | Listar los ID de herramienta válidos para los pasos del pipeline, con el nombre, la modalidad y las entradas aceptadas cuando la herramienta tiene metadatos de catálogo |

## Seguimiento del progreso {#progress-tracking}

Los trabajos de larga duración, las herramientas en cola, los trabajos por lotes y los pipelines emiten el progreso en tiempo real mediante Server-Sent Events. El flujo requiere autenticación como cualquier otro endpoint: envía un token de sesión o una clave de API en la cabecera `Authorization` (un navegador puede usar la cookie de sesión). Solo pueden leerlo el propietario del trabajo, un usuario con `files:all` o, en un trabajo de instalación de funciones, un usuario con `features:manage`. Cualquier otro recibe `404`.

```bash
# Connect to the SSE stream (jobId is in the JSON response body from the tool endpoint)
curl -N http://localhost:1349/api/v1/jobs/<jobId>/progress \
  -H "Authorization: Bearer <token>"
```

Formato del evento:
```
data: {"jobId":"...","type":"single","phase":"processing","stage":"Upscaling","percent":42}
data: {"jobId":"...","type":"single","phase":"complete","percent":100,"result":{"downloadUrl":"/api/v1/download/..."}}
data: {"jobId":"...","type":"batch","status":"processing","completedFiles":2,"totalFiles":5,"failedFiles":0,"errors":[]}
data: {"jobId":"...","type":"batch","status":"failed","completedFiles":0,"totalFiles":5,"failedFiles":5,"errors":[{"filename":"","error":"FFmpeg is not available: Check FFMPEG_PATH"}],"code":"ENGINE_UNAVAILABLE","details":"Check FFMPEG_PATH"}
data: {"jobId":"...","type":"batch","status":"completed","completedFiles":5,"totalFiles":5,"failedFiles":0,"errors":[],"result":{"downloadUrl":"/api/v1/download/...","fileResults":{}}}
```

Cuando se cancela un lote después de que algunos archivos hayan terminado, el worker empaqueta los archivos terminados y cierra el flujo con un frame terminal `status: "completed"` que lleva el ZIP parcial como `result`. El mismo trabajo se lee como `status: "canceled"` desde `GET /api/v1/jobs/:jobId`. Esa discrepancia es deliberada: el flujo reutiliza el vocabulario de completado para que los clientes que esperan un resultado terminal descarguen igualmente lo que se produjo, y el endpoint de trabajos es el único lugar donde se distingue un lote cancelado de uno que terminó por completo. Trata un frame `completed` como «hecho, descarga `result` si está presente», no como «todos los archivos terminaron».

Puedes solicitar la cancelación de un trabajo en cola o en ejecución con `POST /api/v1/jobs/:jobId/cancel`. La respuesta es `{"canceled":true|false}`.

### Estado del trabajo {#job-status}

`GET /api/v1/jobs/:jobId` devuelve el estado guardado de un trabajo sin mantener una conexión abierta. Consúltalo tras una respuesta `202` o úsalo como alternativa cuando se corte el flujo. Sigue las mismas reglas de acceso que el flujo de progreso.

On a restricted no-login instance, job history (`GET /api/v1/jobs`), job status, cancellation, restore, input download, and the progress stream (`GET /api/v1/jobs/:jobId/progress`) return `403` with code `JOB_CONTROL_DISABLED`. A `202` answer carries a per-job token in its `progressUrl`; following that URL keeps the visitor's own run streaming without sharing another visitor's job. The output download (`GET /api/v1/download/:jobId/:filename`) stays open by its unguessable job id.

```bash
curl http://localhost:1349/api/v1/jobs/<jobId> \
  -H "Authorization: Bearer <token>"
# Returns: {"jobId":"...","status":"completed","createdAt":"...","progress":{"percent":100},"result":{"downloadUrl":"/api/v1/download/..."},"progressUrl":"/api/v1/jobs/.../progress"}
```

`status` es uno de `queued`, `processing`, `completed`, `failed` o `canceled`. Un trabajo fallido incluye `error.message` y, cuando existe, `error.code`. Un trabajo cancelado puede incluir aun así un `result` parcial, como un ZIP de los archivos que terminaron, así que lee `result` siempre que esté presente. El flujo de progreso informa ese mismo trabajo como `status: "completed"` con el mismo `result` (consulta [Seguimiento del progreso](#progress-tracking)), así que lee `status` aquí, no en el flujo, cuando necesites saber si el lote se canceló.

## Entrega de firma {#signature-handoff}

La herramienta `sign-pdf` puede tomar una firma desde un teléfono. Cree una sesión de transferencia para el trabajo de firma, represente `/sign/<token>` como un código QR y realice una encuesta hasta que el teléfono cargue un PNG. Las rutas de escritorio necesitan el token de sesión; las dos rutas públicas sólo aceptan el token de transferencia.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `POST` | `/api/v1/tools/pdf/sign-pdf/handoff` | Auth | Crea una sesión desde un `jobId`. Devuelve el ID de sesión, el token, la ruta móvil y el vencimiento con `201`. |
| `GET` | `/api/v1/tools/pdf/sign-pdf/handoff/:sessionId?jobId=...` | Auth | Consulta la sesión. Devuelve un estado pending, o ready con la firma. Sólo el creador que verifica el mismo trabajo puede leerlo. |
| `GET` | `/api/v1/sign-pdf-handoff/:token` | Público | El teléfono comprueba el enlace. Devuelve el estado pending o used y el vencimiento. |
| `POST` | `/api/v1/sign-pdf-handoff/:token/signature` | Público | Cargue una firma PNG, hasta 1 MB. Devuelve `{"ok":true}`. |

El token es toda la capacidad que obtiene el teléfono. Es válido una vez, caduca después de cinco minutos y no llega a ningún documento, fila de trabajo o datos de usuario. Un enlace acepta una carga; la primera encuesta que encuentra la firma la consume. `404` significa que el vínculo nunca existió, `409` significa que ya se usó y `410` significa que expiró. Una carga que no sea PNG obtiene `415`, una imagen faltante o no válida obtiene `400` y una carga de más de 1 MB obtiene `413`. Estas rutas no establecen ningún límite de tarifa por ruta; el limitador global todavía se aplica.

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

El [PDF Editor](/es/guide/pdf-editor) trabaja a partir de un documento de edición: un único objeto JSON que enumera el orden de las páginas y cada cambio. El servidor lo aplica al PDF y devuelve el resultado. Puede usar las mismas rutas que usa el editor web. Todas las rutas necesitan la misma autenticación que las demás herramientas y cuelgan de `/api/v1/tools/pdf/edit-pdf`.

Para una edición puntual sin imágenes, PDF insertados ni certificados, omita la sesión y envíe `file` y `ops` a `POST /api/v1/tools/pdf/edit-pdf` en una sola solicitud.

### Flujo de sesión {#pdf-editor-session-flow}

Las rutas siguientes son relativas a `/api/v1/tools/pdf/edit-pdf`.

| Método | Ruta | Descripción |
|--------|------|-------------|
| `POST` | `/session` | Multipart con `file`, y opcionalmente `password` y `fileId` (un archivo de la biblioteca). Devuelve `{"sessionId", "inspect"}` con las páginas, los fragmentos de texto, las anotaciones, los campos de formulario y el esquema del documento para las primeras páginas. Un archivo grande devuelve `202` con un `jobId`; lea el mismo cuerpo en `/session/:id/inspect-result/:jobId` cuando termine el trabajo. |
| `GET` | `/session/:id/inspect?from=0&to=19` | Detalles de página para un rango que empieza en cero, de 20 páginas como máximo por llamada. |
| `POST` | `/session/:id/assets` | Multipart con `kind` primero y luego `file`. `kind` es `image`, `pdf` (páginas que se insertan), `cert` (un `.p12` o `.pfx`, de 100 KB como máximo) o `attachment`. Devuelve `{"assetId"}`; un `pdf` devuelve además su `inspect`. Haga referencia al id desde el documento de edición. |
| `GET` | `/session/:id/signatures` | Firmas digitales que ya hay en el archivo: firmante, hora, `intact`, `modifiedAfter`, `coversWholeDocument`. `trusted` es siempre `false`; no se comprueba nada en línea. |
| `POST` | `/session/:id/ocr` | JSON `{"language":"eng"}`. Ejecuta OCR, reemplaza el PDF de la sesión por el resultado con texto buscable y devuelve `{"ocr", "inspect"}`. |
| `GET` | `/session/:id/source` | El PDF actual de la sesión (descifrado si proporcionó la contraseña). |
| `GET` | `/fonts/:fontId/:style` | Un archivo de fuente del editor incluido. |
| `POST` | `/` | Guardar: `sessionId` (o `file` y `password`), `ops` y, opcionalmente, `clientJobId`, `fileId` y `saveMode`. Devuelve la carga habitual de la herramienta más `warnings`, `replaceSkipped` y `readOnlyFilled`; un guardado más largo devuelve `202` y los mismos campos llegan en el `result` de finalización del trabajo. |
| `DELETE` | `/session/:id` | Termina la sesión y elimina sus archivos. |

Las sesiones pertenecen al usuario que las creó y caducan tras `PDF_EDITOR_SESSION_TTL_HOURS` de inactividad. Las llamadas de sesión, inspección, OCR y firmas cuentan para `MAX_AI_JOBS_PER_USER`, así que ejecútelas de una en una. Consulte los [códigos de error del editor de PDF](/es/api/errors#pdf-editor-codes) para saber qué devuelven las rutas cuando algo falla.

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

### El documento de edición {#pdf-editor-ops}

El servidor valida `ops` con el esquema de `packages/shared/src/pdf-editor/ops.ts` (`editDocumentSchema`) y responde `400` con el código `INVALID_OPS` y una cadena `details` que nombra los primeros problemas. Los campos opcionales toman sus valores predeterminados.

| Campo | Contenido |
|-------|-----------|
| `version` | Siempre `1`. |
| `pages` | La lista de páginas de salida, en orden. Cada entrada tiene un `id` único y un `rotate` de `0`, `90`, `180` o `270`, y es una de: `{"kind":"source","source":"base","index":N}` (la página N, desde cero, del PDF de la sesión, o `source` con el id de recurso de un PDF insertado), `{"kind":"blank","width","height"}` (en puntos) o `{"kind":"image","assetId","width","height"}`. Un `cropBox` opcional define un recorte. Una página de origen que se omite de la lista se elimina. |
| `objects` | Todo lo añadido o cambiado. Cada uno tiene un `id` único, un `pageId` de `pages` y un `type`. |
| `document` | `formValues` (por nombre de campo), `deleteFields`, `redactSearch`, `replaceAll`, `bookmarks`, `metadata`, `pageLabels`, `headerFooter`, `bates`, `watermark` y `attachments`. |
| `export` | `flatten`, `scrubMetadata`, `linearize`, `encrypt` (contraseñas y permisos) y `digitalSignature` (un recurso `cert`, su contraseña, un campo y, opcionalmente, motivo, ubicación y contacto). |

La geometría está en puntos PDF en el espacio de página sin rotar, con el origen en la esquina superior izquierda. Los colores son `#rrggbb`. La respuesta de `inspect` le da los fragmentos, los cuadros y los xrefs sobre los que construir.

Valores de `type` de los objetos:

| `type` | Finalidad |
|--------|-----------|
| `textEdit` | Reemplazar un fragmento de texto existente: `bbox`, `origin`, `dir`, `originalText`, `text`, `font`, `originalFont`, `size`, `color`. |
| `textBox` | Texto nuevo: `rect`, `text`, `font`, `size`, `color`, además de alineación, fondo, borde, rotación y opacidad. `mode` es `content` o `annotation`. |
| `image` | Una imagen colocada: `rect`, `assetId`, rotación, opacidad, recorte. |
| `whiteout` | Un rectángulo relleno. Cubre el contenido sin eliminarlo. |
| `link` | Un `rect` en el que se puede hacer clic con una `url` (`http`, `https`, `mailto`) o un destino `page`. |
| `markup` | `highlight`, `underline`, `strikeout` o `squiggly` sobre `quads`. |
| `note`, `ink`, `shape`, `stamp`, `measure` | Anotaciones nativas: nota adhesiva, trazos a mano alzada, formas (rect, ellipse, line, arrow, polyline, polygon, cloud), sellos y mediciones. Las anotaciones aceptan un `meta` opcional con texto de comentario, respuestas y estado de revisión. |
| `redaction` | Eliminación permanente bajo `rects`, con `fill` y `overlayText` opcional. |
| `formField` | Un campo de formulario nuevo o reemplazado: texto, casilla de verificación, opción, lista combinada, lista, firma o botón. |
| `annotPatch`, `annotDelete`, `widgetDelete` | Cambiar o eliminar una anotación o un widget existente por `xref`. |

Las fuentes se eligen por `family`: un id del catálogo como `noto-sans`, `noto-serif`, `noto-sans-mono`, `helvetica`, `times` o `courier`, una familia CJK o de escritura, u `original` para reutilizar la fuente incrustada de un fragmento cuando cubre el texto. Se aplican límites a páginas, objetos, tamaño del documento de edición y archivos añadidos; consulte las variables `PDF_EDITOR_*` en [Configuración](/es/guide/configuration#processing-limits).

Este documento añade un cuadro de texto, resalta una línea, censura un rectángulo y rellena un campo de formulario en la página 1:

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

Los resultados del guardado pueden incluir `warnings`: objetos con un `code` (por ejemplo `FONT_FALLBACK`, `TEXT_OVERFLOW`, `SIGNATURE_INVALIDATED`, `REDACT_NO_MATCH`), el `objectId` al que se refiere y un mensaje. Un aviso no hace fallar el guardado. `replaceSkipped` cuenta las coincidencias de buscar y reemplazar que cruzaban texto con estilos distintos, y `readOnlyFilled` nombra los campos de solo lectura que se rellenaron de todos modos.

## Biblioteca de archivos {#file-library}

Almacenamiento persistente de archivos con historial de versiones.

| Método | Ruta | Descripción |
|--------|------|-------------|
| `POST` | `/api/v1/upload` | Subir archivos al espacio de trabajo (procesamiento temporal) |
| `POST` | `/api/v1/files/upload` | Subir archivos a la biblioteca de archivos persistente |
| `POST` | `/api/v1/files/save-result` | Guardar el resultado del procesamiento de una herramienta como una nueva versión de archivo |
| `GET` | `/api/v1/files` | Listar los archivos guardados (paginado, con búsqueda) |
| `GET` | `/api/v1/files/:id` | Obtener los metadatos del archivo + la cadena de versiones |
| `GET` | `/api/v1/files/:id/download` | Descargar archivo |
| `GET` | `/api/v1/files/:id/thumbnail` | Obtener una miniatura JPEG de 300px |
| `DELETE` | `/api/v1/files` | Eliminar en bloque archivos y sus cadenas de versiones (cuerpo: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/download` | Descargar varios archivos en un solo ZIP (cuerpo: `{ ids: [...] }`) |
| `POST` | `/api/v1/files/restore` | Restaurar archivos eliminados y sus cadenas de versiones dentro de la hora siguiente a la eliminación (cuerpo: `{ ids: [...] }`) |
| `POST` | `/api/v1/fetch-urls` | Obtener URL remotas en el espacio de trabajo para importaciones basadas en URL |
| `POST` | `/api/v1/preview` | Generar una vista previa WebP compatible con el navegador (para formatos HEIC/HEIF/RAW) |
| `GET` | `/api/v1/files/:id/preview` | Transmitir una vista previa en caché o generada compatible con el navegador para un PDF, documento de oficina, vídeo o archivo de audio guardado |
| `POST` | `/api/v1/preview/generate` | Generar una vista previa MP4 o MP3 bajo demanda para un archivo multimedia subido sin guardarlo primero |
| `GET` | `/api/v1/download/:jobId/:filename` | Descargar un archivo procesado de un espacio de trabajo |

Para guardar automáticamente el resultado de una herramienta en la biblioteca, incluye `fileId` como campo de formulario multipart que referencie un archivo existente de la biblioteca. El resultado procesado se guardará como una nueva versión.

## Compartir resultados {#result-sharing}

El resultado final de una herramienta se puede compartir mediante un enlace público. El enlace abre la página `/s/<token>`, que no tiene shell de aplicación y no necesita cuenta: el token en la URL es la única credencial. Los tokens son valores base64url de 43 caracteres, que se devuelven una vez en el momento de la creación y se almacenan como resúmenes SHA-256, por lo que una lectura de base de datos no puede reproducir un enlace.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `POST` | `/api/v1/result-shares` | Auth | Cree un enlace para una salida terminada que sea propiedad de la persona que llama. Cuerpo `{jobId,filename,expiresIn,password?}`; `201` devuelve `{id,token,path,expiresAt,passwordProtected,clamped}` |
| `DELETE` | `/api/v1/result-shares/:id` | Auth | Revocar un enlace. Un enlace revocado deja de resolverse inmediatamente |
| `GET` | `/api/v1/shares/:token` | Público | Resolver metadatos o `{requiresPassword,expiresAt}` hasta que se desbloquee el enlace. |
| `POST` | `/api/v1/shares/:token/unlock` | Público | Verifique la contraseña y establezca una concesión de navegador por hora |
| `GET` | `/api/v1/shares/:token/content` | Público | Transmita bytes para la vista previa. Imágenes rasterizadas en línea, otros tipos forzados a un archivo adjunto |
| `GET` | `/api/v1/shares/:token/download` | Público | Transmitir bytes como un archivo adjunto |

`expiresIn` es `1h`, `24h` o `7d`. El vencimiento nunca supera el plazo de retención del resultado y `clamped: true` dice que el plazo lo acortó. La contraseña opcional tiene entre 4 y 128 caracteres. Cinco intentos fallidos bloquean el enlace durante quince minutos y responden `429` con `Retry-After`; una contraseña correcta establece una concesión por hora limitada por la caducidad del enlace.

Crear responde con `404` cuando el trabajo, la salida o la retención restante desaparecen, y `403` cuando el uso compartido está deshabilitado. Esto sucede en una instancia en la que cada visitante es el mismo usuario anónimo restringido (#778) y en instancias de autenticación opcional hasta que alguien inicia sesión (#132). Los enlaces desconocidos, revocados, caducados y barridos responden con `404`, nunca un estado diferente que confirme la existencia de un token. Un enlace protegido con contraseña responde con `401` desde el contenido y las rutas de descarga hasta que `unlock` tenga éxito. `unlock` responde con `401` por una contraseña incorrecta, `400` por un cuerpo con formato incorrecto y `404` por un enlace inactivo. Revocar responde con `404` si falta un enlace o es externo.

Las rutas de metadatos, contenido y descarga envían `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` y `X-Robots-Tag: noindex, nofollow`. La página `/s/<token>` también establece metaetiquetas `robots` y `referrer`. No se establece ningún límite de tarifa por ruta, por lo que se aplica el limitador global.


## Gestión de claves de API {#api-key-management}

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `POST` | `/api/v1/api-keys` | Auth | Generar una nueva clave - se muestra una vez |
| `GET` | `/api/v1/api-keys` | Auth | Listar claves (nombre, id, lastUsedAt - no la clave en bruto) |
| `DELETE` | `/api/v1/api-keys/:id` | Auth | Eliminar clave |

## Equipos {#teams}

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/teams` | Admin (`teams:manage`) | Listar equipos |
| `POST` | `/api/v1/teams` | Admin (`teams:manage`) | Crear equipo |
| `PUT` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Actualizar equipo (se requiere al menos un campo) |
| `DELETE` | `/api/v1/teams/:id` | Admin (`teams:manage`) | Eliminar equipo (no se puede eliminar el equipo predeterminado ni los equipos con miembros) |

## Ajustes {#settings}

La configuración en tiempo de ejecución utiliza un conjunto cerrado de claves reconocidas. La lectura requiere `settings:read` y la escritura, `settings:write`; las claves de seguridad y cumplimiento requieren además `security:manage` o `compliance:manage`, respectivamente. Los ajustes secretos requieren autoridad de administrador pleno, mientras que las credenciales y el estado gestionados por endpoints específicos son aquí de solo lectura. Las actualizaciones en bloque se validan antes de escribir cualquier valor.

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/api/v1/settings` | Obtener todos los ajustes |
| `PUT` | `/api/v1/settings` | Actualizar ajustes en bloque (cuerpo JSON con pares clave-valor) |
| `GET` | `/api/v1/settings/:key` | Obtener un ajuste específico por clave |

Claves representativas: `disabledTools` (array JSON de ID de herramientas), `enableExperimentalTools` (booleano), `loginAttemptLimit` (política de seguridad) y `auditRetentionDays` (política de cumplimiento). Las claves desconocidas se rechazan.

## Preferencias {#preferences}

Las preferencias por usuario están separadas de los ajustes de la instancia. Cualquier usuario autenticado puede leer y actualizar su propio mapa de preferencias.

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/api/v1/preferences` | Obtener las preferencias del usuario actual como `{ "preferences": { ... } }` |
| `PUT` | `/api/v1/preferences` | Insertar o actualizar una o varias claves de preferencia para el usuario actual |

## Valores preestablecidos de herramientas guardadas {#saved-tool-presets}

Un ajuste preestablecido es un objeto de configuración con nombre para una herramienta, con un alcance similar al de la biblioteca de archivos: los usuarios ven y cambian sus propias filas, y `files:all` llega a todos los propietarios. Una página de herramienta guarda la configuración que tiene y la vuelve a cargar en el mismo formulario, por lo que `settings` es el mismo objeto JSON que acepta la solicitud de herramienta. Está limitado a 16 KB.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/tool-presets?toolId=<id>` | Auth | Enumere los ajustes preestablecidos del usuario para una herramienta, la más nueva primero |
| `POST` | `/api/v1/tool-presets` | Auth | Guarde `{toolId,name,settings}` y devuelva `{preset}` con `201` |
| `PATCH` | `/api/v1/tool-presets/:id` | Auth | Cambie el nombre del ajuste preestablecido, reemplace su configuración o ambas cosas |
| `DELETE` | `/api/v1/tool-presets/:id` | Auth | Eliminar un ajuste preestablecido y devolver `{ok:true}` |

Los nombres son únicos por usuario y herramienta; un duplicado responde `409` con `CONFLICT`. Un ajuste preestablecido faltante, extraño o ya eliminado responde `404` con `NOT_FOUND`, nunca `403`. La validación rechaza una ID de herramienta desconocida, un nombre en blanco o de más de 80 caracteres y una carga útil de configuración que no sea de objeto o de más de 16 KB con `400` y `VALIDATION_ERROR`. Estas rutas utilizan el limitador global y no establecen ningún límite por ruta.


## Roles {#roles}

Gestión de roles personalizados con permisos granulares.

La creación y modificación de roles están sujetas a la contención de autoridad: el rol propuesto o actual no puede superar en rango al actor, exceder sus permisos efectivos ni ampliar su alcance de herramientas. Los ámbitos de las claves de API participan en esta comprobación. Eliminar un rol personalizado también requiere autoridad para asignar el rol integrado de respaldo `user` utilizado para sus miembros.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/roles` | Admin (`audit:read`) | Listar todos los roles con el número de usuarios |
| `POST` | `/api/v1/roles` | Admin (`security:manage`) | Crear un rol personalizado (`name`, `description`, `permissions`) |
| `PUT` | `/api/v1/roles/:id` | Admin (`security:manage`) | Actualizar un rol personalizado (no se pueden modificar los roles integrados) |
| `DELETE` | `/api/v1/roles/:id` | Admin (`security:manage`) | Eliminar un rol personalizado (no se pueden eliminar los roles integrados; los usuarios afectados revierten al rol `user`) |

Permisos disponibles (17): `tools:use`, `files:own`, `files:all`, `apikeys:own`, `apikeys:all`, `pipelines:own`, `pipelines:all`, `settings:read`, `settings:write`, `users:manage`, `teams:manage`, `features:manage`, `system:health`, `audit:read`, `compliance:manage`, `webhooks:manage`, `security:manage`.

## Registro de auditoría {#audit-log}

Endpoint solo para administradores para revisar acciones relevantes de seguridad.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/audit-log` | Admin (`audit:read`) | Registro de auditoría paginado con filtros opcionales |

Parámetros de consulta:

| Parámetro | Descripción |
|-----------|-------------|
| `page` | Número de página (por defecto: 1) |
| `limit` | Entradas por página (por defecto: 50, máx.: 100) |
| `action` | Filtrar por tipo de acción (p. ej. `ROLE_CREATED`, `ROLE_DELETED`) |
| `ip` | Filtrar por dirección IP de origen |
| `from` | Filtrar las entradas posteriores a esta fecha ISO 8601 |
| `to` | Filtrar las entradas anteriores a esta fecha ISO 8601 |

## Analítica {#analytics}

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/config/analytics` | Público | Obtener la configuración de analítica efectiva (clave de PostHog, DSN de Sentry, tasa de muestreo). Las claves, el DSN y el ID de instancia quedan en blanco cuando la analítica está desactivada, ya sea por la compilación en tiempo de compilación o por el ajuste `analyticsEnabled` de la instancia. |
| `POST` | `/api/v1/feedback` | Auth | Enviar comentarios explícitos del usuario al proyecto de PostHog configurado como `feedback_submitted`. La ruta respeta la barrera de analítica, limita la tasa de envíos, elimina los campos de contacto salvo que `contactOk` sea true, y nunca acepta el contenido de archivos, nombres de archivos, rutas de subida ni texto de error privado en bruto. Cuando la analítica está desactivada, devuelve `{ "ok": true, "accepted": false }`. |
| `PUT` | `/api/v1/settings` | Admin (`settings:write`) | Establecer la exclusión voluntaria a nivel de toda la instancia. Envía un cuerpo JSON `{ "analyticsEnabled": "false" }` para desactivar la analítica para todos, o `"true"` para volver a activarla. |

## Funciones / Paquetes de IA {#features-ai-bundles}

Gestiona los paquetes de funciones de IA (instalar/desinstalar paquetes de modelos de IA en el entorno Docker). Prefiere el endpoint de instalación a nivel de herramienta cuando habilites una herramienta desde una automatización personalizada: algunas herramientas de IA necesitan más de un paquete compartido, y este endpoint omite los paquetes ya instalados y solo pone en cola los que faltan.

OCR es una mejora opcional en lugar de una dependencia estricta. Su nivel `fast` Tesseract funciona sin paquete; `POST /api/v1/admin/features/ocr/install` instala el paquete RapidOCR firmado para `balanced` y `best` en Linux amd64 o arm64. El tiempo de ejecución preciso de OCR utiliza CPU en hosts de solo CPU y NVIDIA y requiere al menos 4 GiB de memoria efectiva (el límite de cgroup del contenedor configurado; de lo contrario, memoria del host). SnapOtter informa `requiredMemoryBytes`, `effectiveMemoryBytes` y un motivo de compatibilidad con `insufficient-memory`, y rechaza una instalación incompatible antes de la descarga. Este requisito de memoria no se aplica a `fast`. El paquete cuesta aproximadamente 208-234 MiB para descargar y 409-488 MiB instalado, según el objetivo; el índice firmado vincula los tamaños exactos aplicados durante la instalación.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/features` | Auth | Listar todos los paquetes de funciones y su estado de instalación |
| `POST` | `/api/v1/admin/features/:bundleId/install` | Admin (`features:manage`) | Instalar un paquete de funciones (asíncrono, devuelve `jobId` para el seguimiento del progreso) |
| `POST` | `/api/v1/admin/tools/:toolId/features/install` | Admin (`features:manage`) | Instalar todos los paquetes que requiere una herramienta; devuelve el estado en cola/omitido por paquete |
| `POST` | `/api/v1/admin/features/:bundleId/uninstall` | Admin (`features:manage`) | Desinstalar un paquete de funciones y limpiar los archivos de modelos |
| `GET` | `/api/v1/admin/features/disk-usage` | Admin (`features:manage`) | Obtener el uso total de disco de los modelos de IA |
| `POST` | `/api/v1/admin/features/import` | Administrador (`features:manage`) | Importe un paquete de IA heredado (`file`) o una versión sin conexión firmada de OCR (`index` más `archive`) |

Una importación de OCR aislada debe incluir el `ocr-runtime-index.json` firmado de la versión y el archivo de plataforma correspondiente. SnapOtter aplica las mismas comprobaciones de firma, hash de artefactos, compatibilidad, extracción y prueba de humo de Ed25519 utilizadas en la instalación en línea:

```bash
curl -X POST http://localhost:1349/api/v1/admin/features/import \
  -H "Authorization: Bearer <admin-token>" \
  -F "index=@ocr-runtime-index.json" \
  -F "archive=@ocr-linux-amd64-cpu-py312.tar.gz"
```

Utilice el archivo `linux-arm64-cpu-py312` en arm64. Un artefacto firmado para otro destino se rechaza en lugar de instalarse.

## Operaciones de administración {#admin-operations}

Endpoints operativos para observabilidad, soporte, informes de uso y estado de las copias de seguridad.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Leer el nivel de log actual en tiempo de ejecución |
| `POST` | `/api/v1/admin/log-level` | Admin (`settings:write`) | Cambiar el nivel de log en tiempo de ejecución (`fatal`, `error`, `warn`, `info`, `debug`, `trace` o `silent`) |
| `GET` | `/api/v1/metrics` | Admin (`system:health`) | Métricas de Prometheus en formato de texto |
| `GET` | `/api/v1/admin/support-bundle` | Admin (`system:health`) | Descargar un ZIP de paquete de soporte de diagnóstico censurado |
| `GET` | `/api/v1/admin/usage` | Admin (`audit:read`) | Datos del panel de uso, con el parámetro de consulta opcional `days` |
| `GET` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Leer los metadatos de la última copia de seguridad y su estado de frescura |
| `POST` | `/api/v1/admin/backup-status` | Admin (`system:health`) | Registrar una copia de seguridad completada (`type`, `sizeBytes` opcional, `notes` opcional) |

## APIs de Enterprise {#enterprise-apis}

Estas rutas están limitadas por licencia según su función enterprise relacionada. Aun así requieren el permiso de SnapOtter indicado.

**Administrador integrado completo** significa que el actor autenticado tiene el rol `admin` y el conjunto efectivo completo de permisos de administrador. Un ámbito de clave de API que omita cualquier permiso de administrador no cumple el requisito.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/enterprise/audit/export` | Admin (`audit:read`) | Exportar entradas de auditoría como JSON o CSV con filtros |
| `GET` | `/api/v1/enterprise/config/export` | Administrador integrado completo | Exportar la configuración de instancia censurada, los roles personalizados y los equipos |
| `POST` | `/api/v1/enterprise/config/import` | Administrador integrado completo | Importar configuración, con ejecución de prueba opcional |
| `GET` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Leer la lista de permitidos CIDR configurada |
| `PUT` | `/api/v1/enterprise/ip-allowlist` | Admin (`security:manage`) | Actualizar la lista de permitidos CIDR con prevención de autobloqueo |
| `GET` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Listar las retenciones legales de usuarios y equipos |
| `PUT` | `/api/v1/enterprise/legal-hold` | Admin (`compliance:manage`) | Aplicar o liberar una retención legal sobre un usuario o equipo |
| `POST` | `/api/v1/enterprise/scim/token` | Administrador integrado completo | Generar un token bearer de SCIM, devuelto una vez |
| `DELETE` | `/api/v1/enterprise/scim/token` | Administrador integrado completo | Revocar el token bearer de SCIM actual |
| `GET` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Leer la configuración de reenvío SIEM |
| `PUT` | `/api/v1/enterprise/siem/config` | Admin (`webhooks:manage`) | Actualizar la configuración de reenvío SIEM |
| `GET` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Listar los destinos de webhook |
| `POST` | `/api/v1/enterprise/webhooks` | Admin (`webhooks:manage`) | Crear un destino de webhook |
| `PUT` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Actualizar un destino de webhook |
| `DELETE` | `/api/v1/enterprise/webhooks/:index` | Admin (`webhooks:manage`) | Eliminar un destino de webhook |
| `POST` | `/api/v1/enterprise/webhooks/:index/test` | Admin (`webhooks:manage`) | Enviar una carga útil de webhook de prueba |
| `POST` | `/api/v1/enterprise/users/:id/export` | Admin (`compliance:manage`) | Iniciar un trabajo de exportación de usuario según el RGPD |
| `GET` | `/api/v1/enterprise/users/:id/export/:jobId` | Admin (`compliance:manage`) | Leer el estado de la exportación RGPD y la URL de descarga |
| `DELETE` | `/api/v1/enterprise/users/:id/purge` | Admin (`compliance:manage`; autoridad sobre el objetivo) | Purgar permanentemente los datos de un usuario tras la confirmación |
| `DELETE` | `/api/v1/enterprise/teams/:id/purge` | Admin (`compliance:manage`; autoridad sobre todos los miembros) | Purgar permanentemente los datos de un equipo tras la confirmación |
| `GET` | `/api/v1/admin/version` | Admin (`system:health`) | Leer los metadatos de versión de la app, la compilación, Node y el esquema |
| `GET` | `/api/v1/admin/migrations/pending` | Admin (`system:health`) | Comparar las migraciones empaquetadas con las migraciones aplicadas |
| `GET` | `/api/v1/admin/upgrade-check` | Admin (`system:health`) | Ejecutar comprobaciones de preparación para la actualización |

### SCIM 2.0 {#scim-2-0}

Los endpoints de descubrimiento de SCIM son públicos. Los endpoints de usuarios y grupos requieren el token bearer de SCIM generado anteriormente. Los tokens heredados sin versión no son válidos y deben reemitirse como tokens `so_scim_v2_...` por un administrador integrado completo.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/scim/v2/ServiceProviderConfig` | Público | Capacidades del servidor SCIM |
| `GET` | `/api/v1/scim/v2/Schemas` | Público | Descubrimiento de esquemas SCIM |
| `GET` | `/api/v1/scim/v2/ResourceTypes` | Público | Descubrimiento de tipos de recursos SCIM |
| `GET` | `/api/v1/scim/v2/Users` | Token SCIM | Listar usuarios, con filtro SCIM opcional |
| `POST` | `/api/v1/scim/v2/Users` | Token SCIM | Crear un usuario |
| `GET` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Obtener un usuario |
| `PUT` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Reemplazar un usuario |
| `DELETE` | `/api/v1/scim/v2/Users/:id` | Token SCIM | Desactivar un usuario de forma reversible |
| `GET` | `/api/v1/scim/v2/Groups` | Token SCIM | Listar equipos como grupos SCIM |
| `POST` | `/api/v1/scim/v2/Groups` | Token SCIM | Crear un equipo |
| `GET` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Obtener un equipo |
| `PUT` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Reemplazar un equipo y la pertenencia al grupo |
| `DELETE` | `/api/v1/scim/v2/Groups/:id` | Token SCIM | Eliminar un equipo |

## Plantillas de memes {#meme-templates}

API de apoyo para la herramienta generadora de memes.

| Método | Ruta | Acceso | Descripción |
|--------|------|--------|-------------|
| `GET` | `/api/v1/meme-templates` | Auth | Listar todas las plantillas de memes disponibles con las posiciones de los cuadros de texto |
| `GET` | `/api/v1/meme-templates/full/:filename` | Auth | Servir la imagen de la plantilla a tamaño completo |
| `GET` | `/api/v1/meme-templates/thumbs/:filename` | Auth | Servir la miniatura de la plantilla |
| `GET` | `/api/v1/meme-templates/fonts/:filename` | Auth | Servir el archivo de fuente usado para renderizar el texto del meme |

## Respuestas de error {#error-responses}

Todos los errores devuelven JSON:

```json
{
  "error": "Human-readable message",
  "code": "MACHINE_READABLE_CODE"
}
```

| Estado | Significado |
|--------|---------|
| 400 | Petición no válida / validación fallida |
| 401 | No autenticado |
| 403 | Permisos insuficientes |
| 404 | Recurso no encontrado |
| 413 | Archivo demasiado grande (consulta `MAX_UPLOAD_SIZE_MB`) |
| 422 | Procesamiento fallido tras la validación |
| 429 | Límite de tasa alcanzado (consulta `RATE_LIMIT_PER_MIN`) |
| 409 | El paquete de funciones de IA requerido no está instalado (`FEATURE_NOT_INSTALLED`) |
| 500 | Error interno del servidor |
| 503 | El servidor no puede almacenar la subida o el resultado, o no puede ejecutar el motor que necesita. `code` indica cuál. Un fallo de almacenamiento es uno de `workspace-cap` (la subida no cabe en el espacio de trabajo restante), `disk-free-floor` (el disco está por debajo de su umbral de espacio libre), `storage-full`, `storage-not-writable`, `storage-write-failed` o `storage-unavailable` (no se puede acceder al sistema de archivos local ni al servicio S3). `ENGINE_UNAVAILABLE` significa que un decodificador, ffprobe o qpdf no pudo ejecutarse. Reinténtelo tras una breve espera. Un fallo de almacenamiento se resuelve cuando se libera espacio o se recupera el servicio de almacenamiento; `ENGINE_UNAVAILABLE` se resuelve cuando un administrador repara o reinstala el motor. |
