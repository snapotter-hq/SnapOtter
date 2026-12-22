---
title: "Códigos de error"
description: "La estructura del cuerpo de error, los códigos estables y qué hacer ante cada uno."
i18n_source_hash: e2f577a43708
i18n_provenance: machine
i18n_output_hash: 826725bd0d49
i18n_hash_version: 2
---

# Códigos de error {#error-codes}

Toda respuesta de error JSON tiene la misma estructura:

```json
{
  "error": "Job not found",
  "code": "NOT_FOUND",
  "requestId": "req-42"
}
```

| Campo | Siempre presente | Significado |
|-------|----------------|---------|
| `error` | Sí | Un mensaje legible para personas. Es seguro mostrarlo a los usuarios. No lo analice. |
| `code` | Sí | Un código estable y legible por máquina. Base su lógica en este valor. |
| `requestId` | Sí | El ID que el servidor asigna a esta solicitud. Cítelo cuando reporte un problema; coincide con el registro del servidor. |
| `details` | A veces | Más contexto para algunos errores 4xx, como el mensaje de validación. |

Los mensajes pueden cambiar entre versiones. Los códigos no, así que escriba la lógica del cliente en torno a `code`.

## Códigos derivados del estado HTTP {#status-codes}

Cuando una ruta no define su propio código, el servidor lo deriva del estado:

| Estado HTTP | `code` |
|-------------|--------|
| 400 | `BAD_REQUEST` |
| 401 | `AUTH_REQUIRED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | `UNPROCESSABLE_ENTITY` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |
| 501 | `NOT_IMPLEMENTED` |
| 503 | `SERVICE_UNAVAILABLE` |
| 507 | `INSUFFICIENT_STORAGE` |

Cualquier otro 4xx recurre a `BAD_REQUEST`, y cualquier otro 5xx a `INTERNAL_ERROR`.

Una ruta puede definir un código más específico, y entonces la respuesta lleva ese código en su lugar. Por ejemplo, una herramienta que no puede ejecutarse porque falta su paquete de IA devuelve un código propio de la función. Esos códigos se describen junto con la función que los genera.

## Autenticación y acceso {#auth-codes}

| `code` | Estado | Qué hacer |
|--------|--------|------------|
| `AUTH_REQUIRED` | 401 | Envíe `Authorization: Bearer <token>` con un token de sesión o una clave de API (`si_...`). |
| `FORBIDDEN` | 403 | La credencial es válida pero carece del permiso. Pida el permiso a un administrador. |
| `MUST_CHANGE_PASSWORD` | 403 | La cuenta debe cambiar su contraseña antes de poder llamar a otros endpoints. Llame a `POST /api/auth/change-password` con el token de sesión y vuelva a intentarlo. |
| `USER_DISABLED` | 403 | La cuenta está deshabilitada. Un administrador debe volver a habilitarla. |
| `LOGIN_THROTTLED` | 429 | Demasiados intentos fallidos de inicio de sesión. Espere antes de volver a intentarlo. |
| `VALIDATION_ERROR` | 400 | El cuerpo o los parámetros de la solicitud no superaron la validación. `details` indica el problema. |

La cuenta de administrador de la primera ejecución es `admin` con la contraseña `admin`, a menos que `DEFAULT_USERNAME` o `DEFAULT_PASSWORD` la hayan cambiado. A menos que `SKIP_MUST_CHANGE_PASSWORD` esté definido, esa cuenta recibe `MUST_CHANGE_PASSWORD` en cada llamada hasta que se cambie la contraseña.

## Trabajos {#job-codes}

Un trabajo que falla informa su motivo en el propio trabajo, no en el error HTTP. Lea `error.code` y `error.message` desde `GET /api/v1/jobs/{jobId}`. Consulte [Seguimiento del progreso](/es/api/rest#progress-tracking).

Un trabajo fallido conserva `error.code` y `error.httpStatus` cuando el worker generó el fallo: un error de entrada de la herramienta (400), una entrada desaparecida (`INPUT_MISSING`, 410), un tiempo de procesamiento agotado (`PROCESSING_TIMEOUT`, 422), un nombre de archivo guardado rechazado (`INVALID_STORED_NAME`, 400) o una falla del servidor (5xx). La ruta que espera el trabajo también responde con ese estado y código. Los demás fallos solo llevan el mensaje, y la ruta responde `422 Processing failed`.

::: info Nota de actualización
Antes de este cambio, un worker que fallaba con un error 4xx solo conservaba el mensaje, así que `INPUT_MISSING`, `PROCESSING_TIMEOUT` e `INVALID_STORED_NAME` se devolvían como `422 Processing failed` sin `code`. Ramifique por `code`, no por el estado: ahora se transmite el estado definido y, con él, el código.
:::

| `code` | Significado | Qué hacer |
|--------|---------|------------|
| `CANCELED` | Un usuario canceló el trabajo. No es un estado HTTP. Los eventos de progreso llevan `phase: failed` con este código. | Trátelo como una cancelación del usuario. No lo reintente automáticamente. |
| `INPUT_MISSING` | La entrada se eliminó antes de que se ejecutara el trabajo. | Suba el archivo de nuevo. |
| `ENGINE_UNAVAILABLE` | Un motor necesario no pudo iniciarse en el servidor. | Reintente cuando un administrador repare la instalación. |
| `JOB_STALLED` | No se devuelve a los clientes; etiqueta el informe de errores del servidor. El worker perdió el bloqueo del trabajo más veces de las que permite la cola, normalmente porque el servidor se reinició o se quedó sin memoria o CPU. El trabajo falla con un mensaje que indica que fue interrumpido. | Reintente. Si sigue ocurriendo, dé más memoria al servidor o reduzca `CONCURRENT_JOBS`. |

## Autenticación y MFA {#mfa-codes}

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `MFA_ENROLLMENT_REQUIRED` | 403 | La política de MFA exige el registro, y esta instancia no puede registrar al usuario (sin licencia enterprise). Las instancias con licencia devuelven 200 con `requiresMfaEnrollment: true` y guían al usuario durante el registro. | No reintente. Un administrador debe cambiar la política o usar la CLI de recuperación sin conexión. |
| `MFA_POLICY_UNAVAILABLE` | 503 | El servidor no pudo leer la política de MFA durante el inicio de sesión. | Reintente el inicio de sesión en breve. |
| `INVALID_CODE` | 401 | El código TOTP o de recuperación es incorrecto. | Pida al usuario un código nuevo y reintente. Los fallos repetidos terminan en `MFA_ATTEMPTS_EXHAUSTED`. |
| `MFA_ATTEMPTS_EXHAUSTED` | 401 | Demasiados códigos incorrectos. El desafío se descarta. | Inicie sesión de nuevo para obtener un desafío nuevo. |
| `MFA_EXPIRED` | 401 | El desafío de MFA o de registro expiró o no coincide. | Inicie sesión de nuevo. |
| `MFA_NOT_CONFIGURED` | 401 | La cuenta no tiene secreto TOTP, por lo que no se puede comprobar un código. | Registre MFA antes de iniciar sesión con un código. |
| `MFA_ALREADY_ENABLED` | 409 | MFA ya está activo en la cuenta. | No vuelva a registrarlo. |
| `NO_PHOTOS_FOUND` | 400 | No se detectaron fotos separadas en la página. | Baja el umbral de fondo o el tamaño mínimo de foto e inténtalo de nuevo. |
| `NO_PENDING_ENROLLMENT` | 400 | Llegó una confirmación de registro sin un registro pendiente. | Llame primero al endpoint de registro. |
| `MFA_NOT_ENABLED` | 400 | La acción requiere que MFA esté activado, y está desactivado para este usuario. | Omita la acción o active MFA primero. |
| `MFA_DECRYPTION_FAILED` | 500 | El secreto TOTP almacenado no se puede descifrar. | Acción del operador. Normalmente significa que la clave de cifrado cambió. Revise `DATA_ENCRYPTION_KEY` y `DATA_ENCRYPTION_KEY_PREVIOUS`. |
| `DECRYPTION_FAILED` | 500 | Un valor almacenado (una configuración, un encabezado de autenticación de webhook o un secreto TOTP) no se puede descifrar. | Acción del operador, como arriba. No reintente. |
| `IDLE_TIMEOUT` | 401 | La sesión expiró tras un período de inactividad. | Inicie sesión de nuevo. |
| `INVALID_PASSWORD` | 401 | La contraseña actual es incorrecta en un cambio de contraseña. | Pida al usuario la contraseña actual. |
| `PASSWORD_CHANGED` | 409 | La contraseña cambió en otra sesión, o un administrador la restableció, mientras se ejecutaba esta solicitud. | Inicie sesión de nuevo. |
| `OIDC_NO_PASSWORD` | 400 | Se solicitó un cambio o restablecimiento de contraseña para una cuenta creada mediante SSO. | Dirija al usuario al proveedor de identidad. |

## OIDC {#oidc-codes}

Los fallos de OIDC durante el inicio de sesión no devuelven un cuerpo JSON. La ruta de inicio de sesión redirige a la página de inicio de sesión con un motivo genérico, y el registro de auditoría guarda el código. La ruta de cierre de sesión sigue finalizando la sesión local cuando no se puede contactar con el proveedor de identidad.

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `OIDC_ISSUER_SCHEME_MISMATCH` | Ninguno (redirección) | La URL del emisor es `http`, pero `EXTERNAL_URL` es `https`, por lo que el cliente rechaza el descubrimiento. | Administrador: sirva el emisor mediante `https`, o ejecute la instancia mediante `http`. |
| `OIDC_DISCOVERY_TIMEOUT` | Ninguno (redirección) | El descubrimiento del emisor agotó el tiempo de espera. | Compruebe que el servidor pueda llegar al emisor y reintente. |
| `OIDC_DISCOVERY_FAILED` | Ninguno (redirección) | El descubrimiento falló por otro motivo. | Revise la URL del emisor y el acceso saliente del servidor. |
| `OIDC_END_SESSION_INVALID` | Ninguno (el cierre de sesión continúa) | El `end_session_endpoint` del proveedor de identidad no es una URL válida. La sesión local se borra igualmente. | Administrador: corrija los metadatos del proveedor. |
| `OIDC_END_SESSION_SCHEME` | Ninguno (el cierre de sesión continúa) | El `end_session_endpoint` usa un esquema que el servidor no permite. La sesión local se borra igualmente. | Administrador: corrija los metadatos del proveedor. |

## SAML {#saml-codes}

Los fallos de SAML no definen un `code`. Una aserción fallida redirige a la página de inicio de sesión con `saml_auth_failed`, y el evento de auditoría `SAML_LOGIN_FAILED` registra el motivo.

## SCIM {#scim-codes}

Las rutas SCIM responden con el sobre de error de RFC 7644 (`schemas`, `detail`, `status` y a veces `scimType`). La mayoría de los fallos no establecen `code`; una denegación por licencia añade `ENTERPRISE_REQUIRED`. Bifurque según el estado HTTP y, cuando exista, según `code`.

## Equipos, roles y usuarios {#team-role-codes}

Los nombres de equipo o de rol duplicados devuelven el `CONFLICT` genérico, y un equipo o rol inexistente devuelve `NOT_FOUND`.

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `ESCALATION_DENIED` | 403 | El rol de quien llama no permite el cambio. El objetivo está por encima de su autoridad, el rol es integrado o la solicitud otorga permisos que quien llama no posee. | No reintente. Pídalo a un usuario con más autoridad. |
| `UNKNOWN_ROLE` | 400 | El ID de rol no coincide con ningún rol existente. | Corrija el ID de rol. Liste los roles para encontrarlo. |
| `UNKNOWN_TEAM` | 400 | El ID de equipo no coincide con ningún equipo existente. | Corrija el ID de equipo. |
| `SELF_DEMOTE` | 400 | Un administrador intentó quitarse su propio rol de administrador. | Pida a otro administrador que haga el cambio. |
| `SELF_DELETE` | 400 | Un administrador intentó eliminar su propia cuenta. | Pida a otro administrador que la elimine. |
| `LAST_ADMIN` | 400 en rutas de usuarios, 409 en rutas de purga GDPR | El cambio dejaría sin administradores, o purgaría un equipo que contiene a todos los administradores. | Convierta primero a otro usuario en administrador. |
| `USER_LIMIT_REACHED` | 403 | La instancia alcanzó su límite de `MAX_USERS`. | Elimine un usuario o aumente `MAX_USERS`. |

## Pipelines programados {#schedule-codes}

Las rutas `/api/v1/schedules` usan estos códigos. Las rutas de carpeta son relativas al `WATCH_FOLDERS_ROOT` del operador.

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `WATCH_FOLDERS_DISABLED` | 409 | El servidor no tiene `WATCH_FOLDERS_ROOT`, así que no se pueden crear, editar ni ejecutar programaciones. Listar y pausar siguen funcionando. | Pide a un administrador que defina `WATCH_FOLDERS_ROOT` y reinicie. |
| `INVALID_CRON` | 400 | La expresión cron no tiene cinco campos válidos o indica una fecha que nunca ocurre. | Usa `minute hour day-of-month month day-of-week`, por ejemplo `0 2 * * *`. |
| `INVALID_TIMEZONE` | 400 | La zona horaria no es un nombre IANA. | Usa un nombre como `Europe/Berlin` o `UTC`. |
| `INVALID_WATCH_FOLDER` | 400 | Una carpeta está vacía, es absoluta, está oculta, contiene `..` o no es un directorio. | Envía una ruta relativa simple como `incoming`. |
| `WATCH_FOLDERS_OVERLAP` | 400 | Las carpetas de entrada y salida son la misma, o una está dentro de la otra. | Elige dos carpetas distintas. |
| `WATCH_FOLDER_ESCAPE` | 400 | Una carpeta se resuelve fuera de `WATCH_FOLDERS_ROOT`. | Mantén las carpetas dentro de la raíz. |
| `WATCH_FOLDER_SYMLINK` | 400 | Una carpeta, o `.processed`, es un enlace simbólico. | Usa un directorio real. |
| `WATCH_FOLDER_NOT_FOUND` | 400 | Una carpeta no existe y no se pudo crear. | Revisa la ruta y los permisos de la raíz. |
| `WATCH_FOLDERS_UNAVAILABLE` | 503 | `WATCH_FOLDERS_ROOT` no se puede crear, no existe o no es un directorio. | Pide a un administrador que corrija la ruta y los permisos de la raíz. |
| `SCHEDULE_RUNNING` | 409 | Ya hay una ejecución de esta programación en curso. | Espera a que termine y vuelve a ejecutarla. |
| `LIMIT_REACHED` | 400 | El usuario ya tiene el número máximo de programaciones. | Elimina una que ya no uses. |

## Funciones y paquetes de IA {#feature-codes}

Las herramientas, ejecuciones por lotes y pipelines que necesitan un paquete de IA opcional usan estos códigos.

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `FEATURE_NOT_INSTALLED` | 409, o 400 desde el modo de rostros de Smart Crop | La herramienta, o un paso de un pipeline o lote, necesita un paquete que no está instalado. El cuerpo incluye `feature` (el ID del paquete) y `featureName`. | Instale el paquete en Configuración y reintente. |
| `FEATURE_CPU_UNSUPPORTED` | 409 | Se rechazó una instalación o importación sin conexión porque las bibliotecas x86-64 del paquete necesitan AVX y la CPU de este servidor no lo tiene. No se descargó ni se instaló nada. El cuerpo incluye `feature` (el ID del paquete) y `reason` (`cpu-no-avx`). `GET /api/v1/features` informa del mismo paquete con `compatibility: "incompatible"` y `compatibilityReason: "cpu-no-avx"`. | Ejecute SnapOtter en una CPU con AVX, o en arm64. Los demás paquetes se siguen instalando. |
| `FEATURE_INSTALL_BUSY` | 409 | Se rechazó una cancelación porque el instalador está escribiendo en el entorno de IA compartido, y detenerlo en ese punto dejaría inservibles todas las herramientas de IA instaladas. | Espere a que termine la instalación y luego desinstale el paquete si no lo quiere. |
| `install-lock-perms` | 503 | El archivo de bloqueo de la instalación de IA en el volumen de datos pertenece a otro usuario y es accesible para todos, así que el instalador no toma el bloqueo. | Un administrador corrige la propiedad del volumen de datos para que `PUID` y `PGID` coincidan con el usuario de la aplicación, o elimina `<data>/ai/install.flock`, y luego reintenta. |
| `FEATURE_INCOMPATIBLE` | 501, o 400 cuando Fast OCR recibe un idioma que no puede leer | La función instalada no puede ofrecer la calidad o el idioma solicitados. | Cambie la configuración o instale un paquete que lo admita. |
| `ENGINE_UNAVAILABLE` | 503 | Un motor necesario no pudo iniciarse, o se eliminó un runtime de OCR después de validar la solicitud. | Reintente cuando un administrador repare o reinstale la función. |
| `BROWSER_NOT_AVAILABLE` | 503 | Chromium no está instalado, por lo que HTML a imagen no puede ejecutarse. | Pida a un administrador que instale el navegador. |
| `BROWSER_CRASHED` | 503 | El navegador de capturas falló durante el renderizado. | Reintente la solicitud. |

## Herramientas {#tool-codes}

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `INPUT_MISSING` | 410 | La entrada subida se eliminó antes de que se ejecutara el trabajo. | Suba el archivo de nuevo y envíe el trabajo. |
| `ANALYSIS_EXPIRED` | 410 | El análisis de la foto de pasaporte expiró antes de la generación. | Analice la foto de nuevo y luego genere. |
| `BACKGROUND_REMOVAL_EXPIRED` | 410 | El resultado de la eliminación de fondo expiró antes del paso siguiente. | Elimine el fondo de nuevo. |
| `NOT_ANIMATED` | 400 | Remove GIF Background recibió una imagen fija. | Use Remove Background para imágenes fijas. |
| `TOO_MANY_FRAMES` | 400 | La animación tiene más fotogramas de los que permite el servidor (`GIF_BG_MAX_FRAMES`). | Envíe una animación más corta o pida a un administrador que aumente el límite. |
| `TOO_MANY_PIXELS` | 400 | El lienzo de la animación multiplicado por su número de fotogramas supera el límite del servidor: 268,402,689 píxeles (16383 x 16383) para Remove GIF Background, o el tope de carga de trabajo GIF para otras herramientas animadas. | Envíe menos fotogramas o una animación más pequeña. |
| `MULTI_FRAME_UNSUPPORTED` | 400 | Una herramienta de imagen con IA recibió un TIFF de varias páginas o un GIF o WebP animado, y el formato de salida conservaría todos los fotogramas. Estas herramientas ejecutan su modelo sobre una sola imagen a la vez. | Divida el archivo en imágenes separadas. Si la herramienta tiene una opción de formato de salida, un formato fijo como PNG procesa solo el primer fotograma. |
| `IMAGE_TOO_LARGE` | 400 | La imagen tiene más píxeles de los que acepta el decodificador. | Envíe una imagen más pequeña. |
| `SVG_TOO_COMPLEX` | 400 | El SVG no terminó de rasterizarse dentro de `JOB_TIMEOUT_FAST_S`. Lo habitual es que la causa sean filtros sobre formas que `<use>` repite, ya que cada copia vuelve a pintar el filtro. | Simplifique los filtros o las formas repetidas, o pida a un administrador que aumente el límite. |
| `RESULT_TOO_LARGE` | 400 | La configuración produciría una imagen mayor de lo que permite el codificador o el límite de píxeles. | Use una imagen más pequeña o una configuración que genere un resultado menor. |
| `DPI_UNSUPPORTED_FORMAT` | 400 | Definir DPI de la imagen recibió un archivo WebP, GIF, AVIF o JXL, y esos contenedores no pueden guardar una resolución de impresión. | Convierte primero la imagen a PNG, JPEG o TIFF y luego define la DPI. |
| `PROCESSING_TIMEOUT` | 422 | Content-aware resize superó el límite de tiempo del motor para esta imagen. | Pruebe con una imagen más pequeña o un tamaño objetivo mayor. |
| `DOCUMENT_UNREADABLE` | 400 | LibreOffice o pandoc no pudo abrir el documento. Puede estar dañado, protegido con contraseña o no ser del formato que indica su extensión. | Compruebe que el archivo se abre en una aplicación ofimática y envíelo de nuevo. |
| `PDF_DAMAGED` | 400 | El motor de PDF encontró una estructura de documento rota. | Pase el archivo por Repair PDF y reintente. |
| `PDF_PASSWORD_PROTECTED` | 400 | El PDF está cifrado y esta herramienta no puede abrirlo. | Desbloquéelo primero con Unlock PDF. |
| `PASSWORD_REQUIRED` | 400 | El archivo de Office está cifrado y no se proporcionó ninguna contraseña. | Introduce la contraseña con la que se abre el archivo y vuelve a intentarlo. |
| `NOT_OFFICE_PACKAGE` | 400 | El archivo no es un paquete .xlsx, .docx o .pptx válido, o sus entradas están dañadas. | Comprueba que el archivo se abre en una aplicación de Office, conserva su extensión original y vuelve a subirlo. |
| `OFFICE_PACKAGE_TOO_LARGE` | 400 | El paquete de Office supera el límite de 512 MB sin comprimir. | Envía un archivo más pequeño o elimina los medios incrustados y vuelve a intentarlo. |
| `ENCRYPTION_UNSUPPORTED` | 400 | El esquema de cifrado de este archivo de Office no es compatible. | Vuelve a guardarlo como .xlsx, .docx o .pptx moderno en una aplicación de Office y reinténtalo. |
| `NO_AUDIO_TRACK` | 400 | El archivo no tiene flujo de audio que pueda usar una herramienta de audio. | Envíe un archivo que tenga audio. |
| `MEDIA_UNDECODABLE` | 400 | ffmpeg no pudo leer el audio o el video: no encontró paquetes, ni parámetros del códec, ni el átomo `moov`, o encontró datos que no puede analizar. | Compruebe que el archivo se reproduce en un reproductor multimedia, o expórtelo de nuevo, y reintente. |
| `UPSCALE_VIDEO_GPU_REQUIRED` | 400 | Escalar video necesita una GPU y este servidor no tiene ninguna disponible para el sidecar de IA. | Ejecuta SnapOtter en un host con una GPU NVIDIA o usa la herramienta Escalar imagen con fotogramas sueltos. |
| `UPSCALE_VIDEO_LIMIT` | 400 | El clip supera `VIDEO_UPSCALE_MAX_DURATION_S`, `VIDEO_UPSCALE_MAX_FRAMES` o `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS`. El mensaje indica cuál. | Recorta el clip, elige 2x o pide a un administrador que suba el límite. |
| `VIDEO_FRAMES_UNREADABLE` | 400 | Escalar video no pudo leer la tasa de fotogramas del video ni decodificar ningún fotograma. | Vuelve a exportar el clip e inténtalo de nuevo. |
| `SOURCE_FPS_UNKNOWN` | 400 | No se pudo leer la tasa de fotogramas de origen, así que no se pudo resolver un multiplicador. | Elige una tasa de destino en lugar de un multiplicador, o vuelve a exportar el clip con una tasa legible. |
| `AUDIO_DURATION_UNKNOWN` | 400 | No se pudo leer la duración del audio, así que no se puede planificar un tamaño de archivo objetivo. | Use el modo de tasa de bits, o vuelva a exportar el archivo y reintente. |
| `AUDIO_TARGET_FORMAT_UNSUPPORTED` | 400 | Se pidió un tamaño objetivo para un formato de salida cuyo tamaño de archivo no sigue su tasa de bits: Vorbis es VBR aquí, y FLAC y WAV no tienen pérdida. | Elija salida MP3 o M4A, o cambie al modo de tasa de bits. |
| `AUDIO_TARGET_UNREACHABLE` | 400 | El objetivo es más pequeño de lo que el audio puede alcanzar con la tasa de bits más baja compatible. | Elija un objetivo mayor, o recorte el clip primero. |
| `ENCODED_TEXT_INVALID` | 400 | Base64 Encode / Decode recibió una entrada que no es Base64. Se ignoran los espacios en blanco y se aceptan tanto el alfabeto estándar como el seguro para URL. | Revise el texto en busca de caracteres sueltos o de un final cortado. |
| `DECODED_DATA_NOT_TEXT` | 400 | El Base64 es válido, pero se decodifica a datos binarios, no a texto UTF-8. | Decodifíquelo con una herramienta que guarde un archivo en lugar de mostrar texto. |
| `PAGE_OUT_OF_RANGE` | 400 | El rango de páginas nombra una página que el PDF no tiene. | Revise el número de páginas y envíe un rango que esté dentro de él. |
| `INVALID_PAGE_RANGE` | 400 | El rango de páginas no tiene una sintaxis válida. | Use números de página como `1-3,5`. |
| `CANNOT_REMOVE_ALL_PAGES` | 400 | Se pidió a Remove Pages que eliminara todas las páginas. | Conserve al menos una página. |
| `NESTING_TOO_DEEP` | 400 | El JSON o XML está anidado a más de 100 niveles de profundidad. | Aplane el documento y luego conviértalo. |
| `IMAGE_UNDECODABLE` | 400 | No se puede decodificar la imagen, o no se pueden leer sus dimensiones. El archivo puede estar dañado o usar una codificación que el decodificador no admite. | Exporte la imagen de nuevo desde otra aplicación, o conviértala primero a PNG o JPEG. |
| `INVALID_SETTINGS` | 400 | Una configuración está fuera de rango o no se ajusta a este archivo: un recorte fuera de la imagen, un cambio de tamaño a cero, un fotograma GIF que la animación no tiene, una especificación de pasaporte que no existe. El texto de `error` nombra la configuración. | Corrija la configuración indicada en `error` y reintente. |
| `CHART_DATA_INVALID` | 400 | Chart Maker no pudo leer los datos del gráfico del archivo: el CSV o JSON no se analiza, no tiene columna numérica, tiene más filas que el límite de puntos de datos del servidor o tiene un valor negativo. El texto de `error` indica cuál. | Envíe un CSV o JSON con filas por debajo del límite, cada una con una etiqueta y un número mayor o igual a cero. |
| `NO_FACE_DETECTED` | 400 | Passport Photo no encontró ningún rostro en la imagen. | Envíe una foto nítida, de frente y con buena iluminación. |
| `TARGET_SIZE_UNREACHABLE` | 400 | La compresión, o el límite de tamaño de una foto de pasaporte, no puede dejar el archivo por debajo del tamaño solicitado, ni siquiera reduciendo su escala. | Pida un tamaño objetivo mayor o recorte primero la imagen. |
| `TOO_MANY_PAGES` | 400 | Se pidió a OCR más páginas de las que procesa en un solo trabajo. | Seleccione menos páginas con el rango de páginas. |
| `OCR_OUTPUT_TOO_LARGE` | 500 | El OCR de un TIFF de varias páginas leyó más de 1,000,000 de bytes de texto entre sus páginas, más de lo que puede almacenar un solo resultado. | Divida el TIFF en archivos más pequeños y ejecute OCR en cada uno. |
| `OCR_QUEUE_FAILED` | 503 | El servidor no pudo añadir el trabajo de OCR a su cola, normalmente porque Redis o el servicio de colas no es accesible. | Vuelva a intentarlo en breve. Si persiste, compruebe que Redis esté en ejecución y sea accesible. |
| `METADATA_DAMAGED` | 400 | Edit Metadata encontró dañados los datos EXIF existentes de la imagen, por lo que no puede reescribirlos de forma segura. | Elimine primero los metadatos con Remove Image Metadata y luego edite. |
| `REMOTE_RESOURCES_DISABLED` | 400 | HTML o Markdown a PDF encontró una referencia a una imagen, hoja de estilos o fuente en la red, que el servidor no descarga. | Incruste el recurso en el archivo (por ejemplo como URI `data:`) y reintente. |

## Editor de PDF {#pdf-editor-codes}

Estos provienen de las rutas edit-pdf bajo `/api/v1/tools/pdf/edit-pdf`.

| `code` | Estado | Significado | Qué hacer |
|--------|--------|-------------|-----------|
| `SESSION_NOT_FOUND` | 404 | La sesión de edición no existe, ha caducado o pertenece a otro usuario. | Abra el PDF de nuevo para iniciar una sesión nueva. |
| `SESSION_LIMIT` | 429 | Ya tiene el número máximo de sesiones del editor abiertas. | Cierre una sesión con `DELETE /session/:id` y reintente. |
| `NO_SOURCE` | 400 | Un guardado sin sesión no incluía ningún archivo PDF. | Envíe el PDF como la parte `file` o pase un `sessionId`. |
| `INVALID_RANGE` | 400 | El rango de páginas `from` y `to` de una solicitud de inspección no es válido. El campo `details` explica el motivo. | Envíe un rango dentro del documento, de 20 páginas como máximo por vez. |
| `INVALID_OPS` | 400 | Falta el documento de edición o no coincide con el esquema. El campo `details` nombra el problema. | Envíe un documento de edición que siga el esquema. |
| `OPS_TOO_LARGE` | 413 | El documento de edición supera el límite de tamaño (`PDF_EDITOR_MAX_OPS_MB`). | Envíe menos ediciones o pida a un administrador que suba el límite. |
| `OPS_MISSING` | 400 | El documento de edición almacenado para este guardado se eliminó antes de que se ejecutara el trabajo. | Repita las ediciones y guarde. |
| `TOO_MANY_OBJECTS` | 400 | La edición contiene más objetos de los que permite el servidor. | Divida el trabajo en varios guardados o pida a un administrador que suba el límite. |
| `ASSET_KIND_REQUIRED` | 400 | La subida de un recurso envió su archivo antes del campo `kind`. | Envíe `kind` antes de la parte del archivo. |
| `INVALID_ASSET_KIND` | 400 | `kind` no es uno de los tipos de recurso aceptados. | Use un tipo de los que nombra el texto de `error`. |
| `INVALID_ASSET` | 400 | El recurso subido está vacío, no es una imagen PNG o JPEG válida o es un certificado que no es un archivo `.p12` ni `.pfx`. | Suba un archivo válido del tipo correcto. |
| `ASSET_TOO_LARGE` | 413 | Un archivo de certificado supera los 100 KB. | Suba un archivo `.p12` o `.pfx` más pequeño. |
| `TOO_MANY_ASSETS` | 413 | La sesión ya contiene el número máximo de archivos subidos. | Inicie una sesión nueva o quite los recursos que ya no necesite. |
| `ASSET_MISSING` | 400 | Las ediciones usan un archivo subido que no está en esta sesión o que se eliminó antes de que se ejecutara el trabajo. | Suba el archivo de nuevo y luego guarde. |
| `ASSET_NOT_FOUND` | 404 | El PDF insertado que pidió inspeccionar no está en esta sesión. | Súbalo de nuevo con `POST /session/:id/assets` y reintente. |

## Archivos {#file-codes}

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `STORAGE_QUOTA_EXCEEDED` | 413 | Guardar en Archivos o restaurar un archivo eliminado superaría la cuota de almacenamiento del usuario. | Elimine archivos o pida más espacio a un administrador. |
| `INVALID_STORED_NAME` | 400 | El servidor rechazó el nombre de un archivo almacenado. | Suba el archivo de nuevo. |

## Fuentes remotas {#remote-source-codes}

Las rutas de `/api/v1/remote-sources` exploran un almacén Nextcloud, WebDAV o S3 que ha configurado un administrador y descargan un archivo de él. Un archivo que supere `MAX_UPLOAD_SIZE_MB` devuelve `PAYLOAD_TOO_LARGE` con estado 413. Explorar una fuente S3 en una instancia sin la función de licencia `s3_storage` devuelve `ENTERPRISE_REQUIRED`.

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `INVALID_REMOTE_PATH` | 400 | La ruta no es una ruta relativa simple dentro de la fuente, por ejemplo porque contiene `..`, una barra invertida o un carácter de control, o porque nombra un archivo donde se esperaba una carpeta. El cursor de paginación también puede estar mal formado. | Envía una ruta tomada de una respuesta de exploración, sin modificarla. |
| `REMOTE_NOT_FOUND` | 404 | La fuente no está configurada en esta instancia, o la carpeta o el archivo no existe en ella. | Vuelve a listar las fuentes y explora de nuevo hasta el archivo. |
| `REMOTE_UPSTREAM_ERROR` | 502 | El almacén remoto rechazó la solicitud, rechazó las credenciales configuradas, redirigió fuera de la carpeta configurada o envió un listado que el servidor no puede leer. | Reintenta. Si sigue fallando, un administrador revisa la URL de la fuente y las credenciales en el entorno del servidor. |
| `REMOTE_UPSTREAM_TIMEOUT` | 504 | El almacén remoto no respondió a tiempo. | Reintenta tras una breve espera. |

## Almacenamiento {#storage-codes}

Una ruta de herramienta o de subida responde 503 cuando el servidor no puede almacenar la subida o el resultado. `code` indica la condición de almacenamiento. Una respuesta 503 también puede llevar `ENGINE_UNAVAILABLE`, que figura en [Funciones y paquetes de IA](#feature-codes).

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `workspace-cap` | 503 | Las subidas y resultados almacenados han alcanzado `MAX_WORKSPACE_SIZE_GB`. Cuentan para el límite hasta que caducan tras `FILE_MAX_AGE_HOURS`, así que terminar un trabajo no devuelve el espacio. | Elimine archivos almacenados, o pida a un administrador que aumente `MAX_WORKSPACE_SIZE_GB`. El valor `0` elimina el límite. |
| `disk-free-floor` | 503 | El disco del servidor tiene menos espacio libre que su umbral, así que rechaza las escrituras nuevas antes de intentarlas. | Libere espacio en el volumen de almacenamiento del servidor y reintente. |
| `storage-full` | 503 | La escritura local falló porque el almacenamiento informó de que está lleno: `ENOSPC` o `EDQUOT`. | Libere espacio en el volumen de almacenamiento del servidor y reintente. |
| `storage-not-writable` | 503 | La escritura local falló porque el almacenamiento es de solo lectura o el servidor no puede escribir allí: `EROFS`, `EACCES` o `EPERM`. | Pida a un administrador que corrija el montaje o los permisos del volumen y reintente. |
| `storage-write-failed` | 503 | Otra escritura local falló, por ejemplo por un tiempo de espera agotado o un error que no es ninguna de las condiciones anteriores. | Reintente. Si sigue fallando, un administrador revisa el volumen de almacenamiento. |
| `storage-unavailable` | 503 | No se puede acceder al servicio de almacenamiento. El sistema de archivos local devolvió un error de E/S, o el punto de enlace de S3 no respondió. | Reintente tras una breve espera. Si sigue fallando, un administrador revisa el punto de enlace y las credenciales de S3. |

## Pipelines y lotes {#pipeline-codes}

Las solicitudes de pipeline y de lote devuelven los códigos de función anteriores para cada paso que necesita un paquete. Un ID de trabajo que ya está en uso devuelve `CONFLICT` con estado 409. Envíe un ID de trabajo nuevo.

Un lote que termina pero no encuentra uno de sus archivos procesados al empaquetar hace fallar el trabajo final, y no se produce ningún ZIP.

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `batch-output-missing` | 500 | Un archivo procesado desapareció antes de empaquetar el lote, normalmente porque se eliminó mientras el lote seguía en ejecución. | Vuelve a ejecutar el lote. |

## Configuración {#settings-codes}

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `UNKNOWN_SETTING` | 400 | La clave no es una configuración conocida. | Revise el nombre de la clave. |
| `READONLY_SETTING` | 400 | La configuración no se puede cambiar mediante la API. | Cámbiela mediante el entorno o la interfaz de administración. |
| `DEPENDENCY_VALIDATION_FAILED` | 400 | El nuevo valor entra en conflicto con otras configuraciones. El cuerpo nombra la configuración en `setting` y enumera los problemas en `validationErrors`. | Corrija las configuraciones indicadas y reintente. |
| `SETTING_DECRYPTION_FAILED` | 500 | Una configuración almacenada no se puede descifrar. | Acción del operador, como con `DECRYPTION_FAILED`. |

Para `VALIDATION_ERROR` en una configuración, `details` contiene los problemas del esquema.

## Enterprise {#enterprise-codes}

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `FEATURE_NOT_LICENSED` | 403 | La configuración o política necesita una licencia enterprise, como la imposición de SSO o la política de MFA. | Use una instancia con licencia o deje la configuración desactivada. |
| `ENTERPRISE_REQUIRED` | 403 | El endpoint necesita una función de licencia enterprise para la que esta instancia no tiene licencia. El mensaje de `error` indica cuál es. | Active la función en una instancia con licencia o use un endpoint que cubra su licencia. |
| `IP_NOT_ALLOWED` | 403 | La dirección IP de la solicitud no está en la lista de permitidos. | Conéctese desde una red permitida. |
| `INVALID_CIDR` | 400 | Una entrada de la lista de permitidos no es un CIDR válido. El mensaje enumera las entradas incorrectas. | Corrija las entradas y guarde de nuevo. |
| `SELF_LOCKOUT` | 400 | Guardar la lista de permitidos bloquearía la IP actual de quien llama. | Agregue primero su IP actual a la lista. |

Las rutas de purga GDPR devuelven un `CONFLICT` simple con estado 409 cuando un usuario o equipo está bajo retención legal.

## Aplicación de escritorio {#desktop-codes}

Solo el entorno de ejecución de la aplicación de escritorio genera estos códigos. Sirve su propia ventana, así que cualquier otro cliente recibe uno de ellos en todo salvo en las comprobaciones de estado.

| `code` | Estado | Significado | Qué hacer |
|--------|--------|---------|------------|
| `DESKTOP_HOST_REJECTED` | 403 | La cabecera `Host` no es el origen de la propia ventana, es decir, `127.0.0.1` o `localhost` en el puerto de la aplicación. Una página de DNS rebinding recibe este código. | Use la ventana de la aplicación. |
| `DESKTOP_TOKEN_REQUIRED` | 401 | La solicitud no tiene la cookie de sesión de este inicio. Cada inicio genera un token nuevo, por lo que una cookie de un inicio anterior también falla. | Use la ventana de la aplicación, que vuelve a iniciar sesión en cada inicio. |
| `DESKTOP_TOKEN_INVALID` | 403 | El enlace de inicio de sesión de la ventana llevaba un token incorrecto o no llevaba ninguno. | Reinicie la aplicación. |

## Códigos que los clientes no reciben {#internal-codes}

Estos códigos existen en el código fuente del servidor para registros, telemetría o los propios errores de Fastify. Un cliente no los recibe en el cuerpo de una respuesta ni en una fila de trabajo, así que no escriba lógica de cliente en torno a ellos.

| `code` | Adónde va |
|--------|---------------|
| `ALERT_DECRYPTION_FAILED` | Se informa al seguimiento de errores desde el evaluador de alertas. No se puede descifrar el encabezado de autenticación de un webhook de alertas. |
| `SIEM_DECRYPTION_FAILED` | Se informa al seguimiento de errores desde el reenvío a SIEM. No se puede descifrar el encabezado de autenticación del SIEM. |
| `WEBHOOK_DECRYPTION_FAILED` | Se informa al seguimiento de errores. La solicitud que sufrió el mismo fallo responde con `DECRYPTION_FAILED`. |
| `STAGED_DISCARD_FAILED` | Se informa al seguimiento de errores cuando no se puede eliminar una subida en preparación. |
| `RETENTION_DEADLINE_BACKFILLED` | Se informa al seguimiento de errores desde la limpieza TTL del almacenamiento cuando completa el plazo de retención del equipo que falta en un trabajo terminado. Los archivos del trabajo pasan entonces a seguir la retención del equipo. |
| `USERNAME_RACE_EXHAUSTED` | Se genera cuando la creación automática de SSO pierde la carrera por el nombre de usuario en cada reintento. La página de inicio de sesión muestra un error en su lugar. |
| `ERR_OUT_OF_RANGE` | Lo lanza el lector de almacenamiento de objetos para un rango de bytes no válido. |
| `ETIMEDOUT` | Se define en el error de tiempo de espera de una exportación GDPR. La exportación falla y se puede solicitar de nuevo. |
| `FST_REQ_FILE_TOO_LARGE` | Código de Fastify para una subida que supera el límite. Los clientes reciben un 413 con `PAYLOAD_TOO_LARGE`, o el propio mensaje 413 de la ruta. |
| `TARGET_SIZE_EXCEEDED` | Se lanza cuando una compresión con tamaño objetivo no alcanza su objetivo. El error no tiene estado ni código, así que los clientes reciben un fallo genérico. |
| `OCR_CACHE_PERMISSIONS` | Se informa al seguimiento de errores como fallo operativo cuando el volumen de datos de IA deja el caché del runtime de OCR con permisos de escritura para todos. El trabajo de instalación falla con un mensaje que nombra el problema de almacenamiento. |
| `OCR_RUNTIME_UNREACHABLE` | Se informa al seguimiento de errores como fallo operativo cuando el servidor nunca llegó a huggingface.co para descargar el runtime de OCR. El trabajo de instalación falla con un mensaje sobre el acceso a la red, `HTTPS_PROXY`, `HF_ENDPOINT` y la importación sin conexión. |
