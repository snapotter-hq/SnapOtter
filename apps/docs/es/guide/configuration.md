---
description: "Todas las variables de entorno de SnapOtter con sus valores predeterminados. Configura autenticación, almacenamiento, modelos de IA, analítica y más."
i18n_source_hash: f3ba5485485e
i18n_provenance: human
i18n_output_hash: a2d235e4e28d
i18n_hash_version: 2
---

# Configuración {#configuration}

Toda la configuración se realiza mediante variables de entorno. Cada variable tiene un valor predeterminado sensato, por lo que SnapOtter funciona de inmediato sin necesidad de establecer ninguna de ellas.

## Variables de entorno {#environment-variables}

### Servidor {#server}

| Variable | Predeterminado | Descripción |
|---|---|---|
| `PORT` | `1349` | Puerto en el que escucha el servidor. |
| `HOST` | `0.0.0.0` | Dirección IP en la que escucha el servidor. En una red bridge (la predeterminada para `docker run` y Compose), mantén `0.0.0.0` (o `::`), o los puertos publicados dejarán de funcionar. En una instalación nativa o en un contenedor en la red del host, `127.0.0.1` mantiene la API fuera de la red; coloca un proxy inverso delante para el acceso remoto. El [modo embebido](#embedded-mode) solo funciona con `0.0.0.0`, `::` o `127.0.0.1`, porque su comprobación de inicio llama a `127.0.0.1`. Con cualquier otra dirección, incluida `::1`, el contenedor nunca se considera iniciado, y un fallo posterior lo detiene en lugar de reiniciar el servidor. Cualquier valor que no sea una dirección IP, incluido `localhost`, detiene el servidor al iniciarse. |
| `BASE_PATH` | (vacío) | Ruta pública de despliegue, por ejemplo `/snapotter`. Vacío o `/` sirve en la raíz del dominio. Se aplica en tiempo de ejecución; no hace falta reconstruir la imagen. |
| `RATE_LIMIT_PER_MIN` | `1000` | Máximo de solicitudes por minuto por IP. Ponlo a 0 para desactivar la limitación de tasa. |
| `API_KEYS_RATE_LIMIT_PER_MIN` | `30` | Máximo de solicitudes por minuto por IP a los endpoints de gestión de claves de API (listar, crear, revocar). Las claves en uso para llamadas a herramientas no se ven afectadas. Ponlo a `0` para que no haya límite. |
| `BATCH_RATE_LIMIT_PER_MIN` | `20` | Máximo de solicitudes por lotes por minuto por IP a `/api/v1/tools/{section}/{toolId}/batch`. Un lote contiene muchos archivos, así que tiene su propio límite. Ponlo a `0` para que no haya límite. |
| `CORS_ORIGIN` | (vacío) | Orígenes permitidos para CORS separados por comas, o vacío para solo el mismo origen. |
| `LOG_LEVEL` | `info` | Verbosidad del registro. Uno de: `fatal`, `error`, `warn`, `info`, `debug`, `trace`. |
| `TRUST_PROXY` | `loopback,linklocal,uniquelocal` | Qué pares pueden establecer la IP del cliente mediante `X-Forwarded-For`. El valor predeterminado solo cree a un par de una red privada, así que un proxy inverso en una red de Docker o en una LAN sí es de confianza y la cabecera falsificada de un cliente público no. Pon `true` solo cuando delante haya un proxy bajo tu control en una dirección pública. |
| `SNAPOTTER_ANALYTICS_DEFAULT` | `on` | Establécela en `off` para iniciar una instancia nueva con «Analítica de producto anónima» desactivada, de modo que no envíe nada desde su primer arranque. Solo rellena el ajuste mientras nadie haya elegido uno. Una vez guardado el ajuste, por un administrador o por esta variable, cambiar la variable no tiene ningún efecto; un administrador aún puede activar la analítica en Configuración > Sistema > Privacidad. |

### Autenticación {#authentication}

Los valores booleanos de abajo solo aceptan `true` y `false`, salvo `AUTH_ENABLED`, que también admite `optional`, `sso`. Cualquier otra cosa, ya sea `1`, `yes` u `on`, no supera la validación y el servidor termina antes de ponerse a escuchar.

| Variable | Predeterminado | Descripción |
|---|---|---|
| `AUTH_ENABLED` | `true` | Exige un inicio de sesión. Ponlo a `false` para funcionar sin ninguna cuenta. El visitante pasa a ejecutarse con el rol anónimo configurado, que por defecto es admin, así que reserva ese valor para una red de confianza. Ponlo a `optional` para mantener la aplicación abierta sin inicio de sesión y que una entrada en la barra superior siga permitiendo a un administrador entrar y salir. Combínalo con un `ANONYMOUS_ROLE` restringido, como user, para que los visitantes anónimos no puedan cambiar la configuración de la instancia.  Establece `sso` para desactivar el inicio de sesión local con contraseña y enviar la página de inicio de sesión directamente al proveedor OIDC o SAML configurado; requiere que `OIDC_ENABLED` o `SAML_ENABLED` sea true, y la variable de acceso de emergencia limitada en el tiempo de abajo es la única forma de volver a entrar si el proveedor falla. |
| `SSO_BREAK_GLASS_UNTIL` | (vacío) | Ventana de recuperación para `AUTH_ENABLED=sso`. Establézcala en una marca de tiempo ISO 8601 futura con zona horaria, como `2026-12-31T18:00:00Z`, para que las cuentas de administrador puedan iniciar sesión con una contraseña local hasta ese momento en `/login?local=1`. Las cuentas que no son de administrador siguen bloqueadas. La ventana caduca sola, requiere un reinicio para cambiar y registra una advertencia al arrancar y en cada uso, así que no puede convertirse en un bypass permanente silencioso. Déjela vacía cuando el proveedor funcione. |
| `ANONYMOUS_ROLE` | `admin` | Rol que recibe el usuario anónimo sintético mientras la autenticación está desactivada. El valor predeterminado `admin` conserva el acceso total en cada solicitud, el comportamiento histórico. Un rol restringido como `user` puede ejecutar herramientas, pero no cambiar la configuración de la instancia ni gestionar usuarios. Una instancia sin inicio de sesión es un único usuario compartido, así que la biblioteca de archivos compartida, las canalizaciones guardadas, las programaciones, las claves de API, el historial de trabajos y la cancelación de trabajos quedan retenidos. Las preferencias siguen siendo una misma fila compartida. Quien necesite canalizaciones guardadas, programaciones, claves de API, historial de trabajos o cancelación de trabajos debe activar la autenticación. El rol debe existir y conservar `tools:use` y `files:own`, o los visitantes no podrán ejecutar nada. |
| `DEFAULT_USERNAME` | `admin` | Nombre de usuario de la cuenta de administrador inicial. Solo se usa en la primera ejecución. |
| `DEFAULT_PASSWORD` | `admin` | Contraseña de la cuenta de administrador inicial. Cámbiala tras el primer inicio de sesión. |
| `MAX_USERS` | `0` (ilimitado) | Número máximo de cuentas de usuario registradas. Ponlo a 0 para ilimitado. |
| `SESSION_DURATION_HOURS` | `168` | Duración de la sesión de inicio de sesión en horas (el valor predeterminado es 7 días). |
| `SKIP_MUST_CHANGE_PASSWORD` | `false` | Ponlo a `true` para omitir el aviso obligatorio de cambio de contraseña en el primer inicio de sesión. |
| `LOGIN_ATTEMPT_LIMIT` | `30` | Máximo de solicitudes de inicio de sesión por minuto por IP. Los intentos adicionales reciben un `429` hasta que termina el minuto. Los fallos repetidos de un mismo usuario suelen alcanzar antes `LOGIN_THROTTLE_MAX_FAILURES`. Un administrador puede anularlo en Ajustes > Sistema. Ponlo a `0` para que no haya límite. Una compilación desde el código fuente empieza en 10. |
| `LOGIN_THROTTLE_MAX_FAILURES` | `10` | Inicios de sesión con contraseña fallidos que puede tener un usuario dentro de `LOGIN_THROTTLE_WINDOW_S` antes de que los intentos posteriores reciban un `429`, sea cual sea la IP de origen. Vuelven a permitirse a medida que los fallos más antiguos salen de la ventana. Ponlo a 0 para desactivar la limitación. |
| `LOGIN_THROTTLE_WINDOW_S` | `900` | Duración de esa ventana, en segundos. Debe ser al menos 1; el servidor se niega a arrancar con 0. |

### Almacenamiento {#storage}

| Variable | Predeterminado | Descripción |
|---|---|---|
| `STORAGE_MODE` | `local` | `local` o `s3`. S3 y MinIO necesitan una licencia con la función s3_storage, además de las variables `S3_*` de abajo. |
| `DATABASE_URL` | `postgres://snapotter:snapotter@localhost:5432/snapotter` | Cadena de conexión de PostgreSQL. Es también la conexión con la que se atiende cada solicitud; a partir de la 2.3.0, si estableces también `DATABASE_MIGRATION_URL`, esta pasa a ser el rol de ejecución con privilegios mínimos, con DML sobre las tablas de la app y nada más. La pila de Compose la apunta a su servicio `postgres`; déjala sin establecer para que se inicie el PostgreSQL del contenedor; `REDIS_URL` decide Redis por separado. Para conectar por un socket unix, indica el directorio del socket en `host`, como en `postgres://user:pass@localhost/snapotter?host=/var/run/postgresql`, y monta ese directorio en el contenedor. |
| `DATABASE_MIGRATION_URL` | (vacío) | Conexión privilegiada, usada solo durante el arranque para ejecutar las migraciones y conceder los permisos al rol de ejecución, y luego se cierra antes de la primera solicitud. Déjala vacía y SnapOtter funciona con un solo rol, con `DATABASE_URL` haciendo ambas tareas. Consulta [Roles de privilegio mínimo](/es/guide/database#least-privilege-roles). |
| `REDIS_URL` | `redis://localhost:6379` | Cadena de conexión de Redis (usada para las colas de tareas de BullMQ). Compose la apunta a su servicio `redis`. Para un socket unix, usa `unix:///run/redis/redis.sock?db=5` (añade `&password=...` si Redis lo necesita) y monta el socket en el contenedor. |
| `WORKSPACE_PATH` | `./tmp/workspace` | Directorio para archivos temporales durante el procesamiento. Se limpia automáticamente. La imagen establece `/tmp/workspace`. |
| `FILES_STORAGE_PATH` | `./data/files` | Directorio para archivos de usuario persistentes (imágenes subidas, resultados guardados). La imagen establece `/data/files`. |
| `MAX_STORAGE_PER_USER_MB` | `5000` | Límite en megabytes de lo que cada usuario conserva en la biblioteca de Archivos. Un guardado que lo superaría se rechaza indicando la cantidad usada y el límite. Una cuota definida en el usuario lo anula. Ponlo a 0 para ilimitado. |

### Almacenamiento de objetos S3 {#s3-object-storage}

Solo se leen cuando `STORAGE_MODE=s3`. Si falta alguna de las tres obligatorias, el arranque falla indicando el nombre de la variable que omitiste.

| Variable | Predeterminado | Descripción |
|---|---|---|
| `S3_BUCKET` | (vacío) | Bucket que contiene las subidas y las salidas. Obligatorio. |
| `S3_ACCESS_KEY_ID` | (vacío) | Clave de acceso. Obligatoria. En el contenedor puedes montarla en su lugar, mediante `S3_ACCESS_KEY_ID_FILE`. |
| `S3_SECRET_ACCESS_KEY` | (vacío) | Clave secreta. Obligatoria. Misma convención de archivo: `S3_SECRET_ACCESS_KEY_FILE`. |
| `S3_REGION` | `us-east-1` | Región del bucket. |
| `S3_ENDPOINT` | (vacío) | Endpoint personalizado para MinIO, R2, Backblaze y otros almacenes compatibles con S3. Vacío significa AWS. |
| `S3_FORCE_PATH_STYLE` | `false` | Ponlo a `true` para MinIO y para cualquier otro que espere `endpoint/bucket/key` en lugar del direccionamiento por host virtual. |
| `S3_PREFIX` | (vacío) | Prefijo de clave, para que un mismo bucket pueda alojar varias instancias. |

### Cifrado en reposo {#encryption-at-rest}

| Variable | Predeterminado | Descripción |
|---|---|---|
| `DATA_ENCRYPTION_KEY` | (vacío) | 64 caracteres hexadecimales (32 bytes). Cifra los ajustes sensibles almacenados en la base de datos. Cualquier cosa que no sean 64 caracteres hexadecimales se rechaza al arrancar. |
| `DATA_ENCRYPTION_KEY_PREVIOUS` | (vacío) | La clave que estás dejando atrás en una rotación, con el mismo formato. Establece ambas durante la rotación para que las filas existentes se sigan descifrando, y luego elimina esta. |

### Modo embebido {#embedded-mode}

Ejecuta la imagen sin `DATABASE_URL` ni `REDIS_URL` y arrancará sus propios PostgreSQL 17 y Redis dentro del contenedor, enlazados a loopback, con todos los datos en el volumen `/data`. Cada servicio sigue su propia variable: apunta `DATABASE_URL` a un PostgreSQL gestionado y deja `REDIS_URL` sin establecer para que solo Redis quede en el contenedor, o al revés. Es la forma que necesita una plataforma con volúmenes SMB, como Azure Container Apps, donde PostgreSQL no puede poner su directorio de datos pero Redis no tiene ese límite; el arranque rechaza un directorio de datos en SMB/CIFS con un error que nombra `DATABASE_URL`. Esto restaura la experiencia de un solo comando `docker run` para el inicio rápido, el homelab y las actualizaciones desde la 1.x. Es una vía de conveniencia, no un despliegue de producción: para producción, ejecuta la pila de Compose de 3 contenedores con PostgreSQL y Redis separados. El modo embebido requiere ejecutar el contenedor como root y es incompatible con los tiempos de ejecución de UID arbitrario (OpenShift, Kubernetes `runAsNonRoot`); usa Compose en esos casos.

| Variable | Predeterminado | Descripción |
|---|---|---|
| `EMBEDDED` | `auto` | Inicia la base de datos del contenedor cuyo URL no está establecido: sin ninguno de los dos, arrancan ambos, y con uno establecido el otro servicio se queda aquí. Ponlo a `0` para desactivarlo (la app entonces falla rápido si no hay `DATABASE_URL`/`REDIS_URL` externo establecido, en lugar de arrancar silenciosamente una base de datos dentro del contenedor). |
| `REDIS_MAXMEMORY` | `512mb` | Límite de memoria para el Redis embebido (solo en modo embebido). Redúcelo en hosts con memoria limitada, como una Raspberry Pi. |
| `EMBEDDED_PG_PORT` | `5432` | Puerto de loopback para el PostgreSQL embebido (solo en modo embebido). Cámbialo solo cuando el contenedor comparta una red en la que el 5432 esté ocupado, como con `--network host`. Debe ser distinto de `EMBEDDED_REDIS_PORT` y mayor que 1023, porque PostgreSQL se ejecuta como un usuario sin privilegios que no puede enlazar un puerto privilegiado en la red del host. |
| `EMBEDDED_REDIS_PORT` | `6379` | Lo mismo, para el Redis embebido, que también se ejecuta como un usuario sin privilegios. |
| `EMBEDDED_DB_PASSWORDS` | (vacío) | Ponlo a `1` para generar en el siguiente arranque contraseñas aleatorias para los roles del PostgreSQL embebido y para Redis, guardadas en `/data/.embedded-db-secrets`. A partir de entonces, los inicios de sesión por TCP las necesitan. En un volumen creado por primera vez con 2.3.0 o posterior, el superusuario de PostgreSQL no puede iniciar sesión por TCP en absoluto; en un volumen más antiguo, el propietario de la base de datos es el superusuario, y su contraseña es lo que lo protege. Úsalo siempre que otros programas compartan la red del contenedor, como con `--network host`. Permanece activado para ese volumen: las contraseñas se usan en cada arranque aunque elimines esta variable, y borrar `/data/.embedded-db-secrets` solo te da contraseñas nuevas, o un arranque que falla si la variable no está definida. Si el contenedor no se inicia porque uno de esos archivos está dañado, elimina ese archivo con `docker run --rm -v <volume>:/data --entrypoint rm snapotter/snapotter:<your tag> -r /data/.embedded-db-secrets/<name>` e inicia el contenedor de nuevo; el siguiente arranque crea uno nuevo. La variable admite `1`, `0` o vacío, y cualquier otro valor detiene el arranque. |
| `EMBEDDED_REDIS_TIMEOUT_S` | `180` | Segundos que el arranque espera a que el Redis embebido responda a `PING` antes de rendirse. Al agotarse el tiempo, el contenedor se detiene y registra el motivo, en lugar de quedarse colgado. Segundos enteros de 1 a 999999; no hay valor ilimitado, porque esperar para siempre es justo el fallo que este límite existe para evitar. Súbelo solo si un host lento lo agota. |
| `EMBEDDED_POSTGRES_TIMEOUT_S` | `600` | Lo mismo, para el PostgreSQL embebido. El reloj empieza cuando termina el `initdb` del primer arranque, así que cubre el inicio del servidor y la recuperación tras un fallo, no la creación inicial de la base de datos. |

Actualizar desde la 1.x: coloca tu antiguo `snapotter.db` en `/data/snapotter.db` dentro del volumen y el modo embebido lo importa al PostgreSQL embebido en el primer arranque. La importación se ejecuta una vez; los arranques posteriores la omiten.

Nota sobre telemetría: el modo embebido hereda el valor predeterminado de analítica de la imagen como cualquier otra configuración. La imagen publicada se entrega con la analítica activada; para desactivarla, compila con `--build-arg SNAPOTTER_ANALYTICS=off`, establece `SNAPOTTER_ANALYTICS_DEFAULT=off` antes del primer arranque o usa la exclusión voluntaria de administrador dentro de la app.

### Límites de procesamiento {#processing-limits}

| Variable | Predeterminado | Descripción |
|---|---|---|
| `MAX_UPLOAD_SIZE_MB` | `0` (ilimitado) | Tamaño máximo de archivo por subida en megabytes. Ponlo a 0 para ilimitado. La imagen publicada se distribuye con `0`; una compilación desde el código fuente empieza en 100. |
| `MAX_BATCH_SIZE` | `0` (ilimitado) | Número máximo de archivos en una sola solicitud por lotes. Ponlo a 0 para ilimitado. La imagen publicada se distribuye con `0`; una compilación desde el código fuente empieza en 100. |
| `MAX_URLS_PER_REQUEST` | `50` | Número máximo de URLs que una solicitud de importación por URL (`/api/v1/fetch-urls`) puede obtener. Una solicitud que lo supere recibe un `400` que indica el límite. Ponlo a 0 para ilimitado. |
| `AUDIT_LOG_MAX_LIMIT` | `100` | La página más grande que acepta `GET /api/v1/audit-log`. Una solicitud que la supere recibe un `400` que nombra el límite. Aumenta el valor para una exportación masiva o ponlo a 0 para no tener límite. |
| `CONCURRENT_JOBS` | `0` (automático) | Número de tareas por lotes que se ejecutan en paralelo. Ponlo a 0 para detectarlo automáticamente según los núcleos de CPU disponibles. |
| `MAX_MEGAPIXELS` | `0` (sin límite propio) | Resolución máxima de imagen permitida en megapíxeles. Ponlo a 0 para quitar el límite propio de SnapOtter. El decodificador de imágenes sigue rechazando todo lo que supere unos 268 MP (16383 x 16383 píxeles), así que un valor superior a 268 no tiene ningún efecto adicional. |
| `MAX_OCR_INPUT_PIXELS` | `40000000` | Imagen más grande, en píxeles, que acepta el OCR de imágenes. Una carga mayor recibe un `400` antes de encolar el trabajo, y el error indica el límite y las dimensiones de la imagen. Ponlo a 0 para quitar el límite propio del OCR; el decodificador de imágenes sigue rechazando todo lo que supere unos 268 MP. |
| `MAX_INPAINT_INPUT_PIXELS` | `40000000` | Imagen o máscara más grande, en píxeles, que Object Eraser acepta para inpainting. Una carga mayor recibe un `400` con `IMAGE_TOO_LARGE` antes de encolar el trabajo, y el worker rechaza un trabajo encolado que supere el límite. Ponlo a 0 para quitar el límite propio del inpainting; el decodificador de imágenes sigue rechazando todo lo que supere unos 268 MP. |
| `MAX_OCR_PDF_PAGES` | `50` | Número máximo de páginas que una solicitud de OCR de PDF puede seleccionar. Una selección mayor recibe un `400` que nombra el límite. Establézcalo en 0 para no tener límite de páginas; el tope de bytes de salida y el plazo del trabajo siguen aplicándose. |
| `PDF_EDITOR_MAX_PAGES` | `2000` | Número máximo de páginas que PDF Editor abre o guarda. Un documento mayor recibe un `413`. Establézcalo en 0 para no tener límite de páginas. |
| `PDF_EDITOR_MAX_OBJECTS` | `20000` | Número máximo de objetos de edición (cuadros de texto, anotaciones, censuras, etc.) que puede incluir un guardado de PDF Editor. Establézcalo en 0 para no tener límite. |
| `PDF_EDITOR_MAX_ASSET_MB` | `50` | Archivo más grande, en MB, que puede añadir a una sesión de PDF Editor: una imagen, un PDF para insertar o un adjunto. Los certificados de firma siempre están limitados a 100 KB. Establézcalo en 0 para no tener límite. |
| `PDF_EDITOR_MAX_OPS_MB` | `16` | Documento de edición más grande, en MB, que puede enviar un guardado de PDF Editor. Uno mayor recibe un `413`. Como mínimo 1. |
| `PDF_EDITOR_MAX_SESSIONS_PER_USER` | `10` | Número máximo de sesiones de PDF Editor que un usuario puede mantener abiertas a la vez. Abrir otra recibe un `429` hasta que se cierre una o caduque. Con la autenticación desactivada, el tope se aplica a todos en conjunto. Establézcalo en 0 para no tener límite. |
| `PDF_EDITOR_MAX_ASSETS_PER_SESSION` | `200` | Número máximo de archivos (imágenes, PDF, adjuntos, certificados) que puede contener una sesión de PDF Editor. Establézcalo en 0 para no tener límite. |
| `PDF_EDITOR_SESSION_TTL_HOURS` | `24` | Cuánto tiempo conserva una sesión inactiva de PDF Editor su copia subida y los archivos añadidos. Cada acción en el editor la prolonga. |
| `PDF_EDITOR_FONT_DIRS` | `/usr/share/fonts/truetype/noto:/usr/share/fonts/opentype/noto` | Directorios separados por dos puntos donde PDF Editor busca sus fuentes Noto. Una fuente que no está instalada se sustituye por la fuente estándar más parecida y el editor lo advierte. |
| `MAX_CPU_UPSCALE_MP` | `4` | Entrada más grande, en megapíxeles, que admite el escalado con IA en un host sin GPU. La salida escalada también está limitada a 16 veces este valor (64 MP por defecto), de modo que un factor de escala alto reduce aún más el límite de entrada. Una imagen mayor se reduce para que quepa antes de escalarla; si eso dejara el resultado sin ser mayor que el original, la solicitud se rechaza. Lanczos omite el límite de entrada pero no el de salida. Ponlo a 0 para que no haya límite, lo que requiere mucha RAM: RealESRGAN siempre construye internamente un búfer 4x. |
| `MAX_WORKSPACE_SIZE_GB` | `0` (ilimitado) | Límite en GB del tamaño combinado de las subidas y los resultados almacenados en el espacio de trabajo. Una vez superado, las subidas y las solicitudes de herramientas reciben un 503 hasta que los archivos caducan tras `FILE_MAX_AGE_HOURS`. Ponlo a 0 para ilimitado; el almacenamiento local sigue rechazando escrituras con un 503 cuando al disco le quedan menos de 0,5 GB libres. La imagen publicada se distribuye con `0`; una compilación desde el código fuente empieza en 10. |
| `MAX_WORKER_THREADS` | `0` (automático) | Máximo de hilos de trabajo para el procesamiento de imágenes. Ponlo a 0 para detectarlo automáticamente según los núcleos de CPU disponibles. |
| `PROCESSING_TIMEOUT_S` | `0` (sin límite) | Tiempo de espera de cada llamada al sidecar de Python que ejecuta las herramientas de IA, en segundos. Ponlo a 0 para que no haya límite. No limita los trabajos de imagen, PDF ni multimedia; de eso se encargan `JOB_TIMEOUT_FAST_S` y `JOB_TIMEOUT_LONG_S`. |
| `AI_SIDECAR_IDLE_TIMEOUT` | `600` | Segundos que el sidecar de IA de Python y el entorno de OCR preciso permanecen inactivos antes de cerrarse y liberar su memoria (unos 1,3 GB y 0,7 GB una vez en caliente). El proceso de Python de las herramientas de documentos usa la misma ventana. Cada uno se inicia de nuevo con la siguiente solicitud, por lo que la primera llamada tras un cierre por inactividad paga el coste de inicio de las bibliotecas, unos segundos. Ponlo a 0 para mantenerlos en ejecución. El valor predeterminado coincide con `AI_SESSION_IDLE_TIMEOUT`, de modo que los modelos cargados no se descartan antes de lo que indica ese ajuste. Si aumentas `AI_SESSION_IDLE_TIMEOUT`, aumenta este valor en la misma medida. |
| `AI_SESSION_IDLE_TIMEOUT` | `0` (automático) | Segundos que un modelo de IA cargado permanece en caché en el sidecar tras su último uso. En automático son 600. Lo lee el sidecar de Python, que también descarta todos los modelos en caché cuando termina por `AI_SIDECAR_IDLE_TIMEOUT`. |
| `AI_SESSION_CACHE_BYTES` | `0` (automático) | Presupuesto de memoria para los modelos de IA en caché, en bytes. En automático es el 40 % de la memoria de la GPU, y no hay caché en absoluto en un host solo con CPU. Defínelo en un host con CPU para almacenar modelos en caché en la RAM; ponlo a 1 para desactivar la caché en un host con GPU. Lo lee el sidecar de Python. |
| `MAX_AI_JOBS_PER_USER` | `5` | Trabajos de IA de un solo archivo que un usuario puede tener en cola o en ejecución a la vez. Los demás reciben un `429` hasta que termine uno. El grupo de IA ejecuta un trabajo cada vez, así que esto evita que un usuario lo acapare. Las ejecuciones de IA por lotes y en canalizaciones no cuentan. Ponlo a 0 para ilimitado. |
| `JOB_TIMEOUT_FAST_S` | `120` | Plazo máximo para un trabajo en los pools rápidos (herramientas de imagen y de documentos), en segundos. Un trabajo que dura más falla con un error de tiempo de espera agotado. Ponlo a 0 para que no haya límite. |
| `JOB_TIMEOUT_LONG_S` | `7200` | Plazo máximo para un trabajo en los pools largos (herramientas de IA y multimedia, además de cualquier herramienta marcada como de larga duración), en segundos. Ponlo a 0 para que no haya límite. El OCR de PDF en los modos Balanced y Best amplía su propio plazo según el número de páginas (2 y 5 minutos por página), hasta 6 horas, por lo que un PDF grande no requiere aumentar este valor. |
| `SYNC_WAIT_MS` | `8000` | Cuánto tiempo espera una solicitud de herramienta a su trabajo antes de que la API deje de esperar y devuelva `202` con un id de trabajo que se puede seguir por SSE, en milisegundos. No detiene el trabajo. Ponlo a 0 para esperar al trabajo todo lo que tarde. |
| `MAX_PIPELINE_STEPS` | `20` | Número máximo de pasos en una canalización. Ponlo a 0 para que no haya límite. |
| `MAX_PIPELINE_STEP_PIXELS` | `67108864` | Salida más grande que puede pedir un paso de canalización, como ancho por alto en píxeles (el valor predeterminado es 8192 x 8192). Un paso cuyos ajustes piden más se rechaza antes de que se ejecute la canalización. Ponlo a 0 para que no haya límite. |
| `MAX_CANVAS_PIXELS` | `0` (sin límite) | Tamaño máximo del lienzo en píxeles para las imágenes de salida. Ponlo a 0 para que no haya límite. |
| `MAX_RESIZE_OUTPUT_PIXELS` | `67108864` | Salida más grande que puede producir la herramienta Resize, como ancho por alto en píxeles (el valor predeterminado es 8192 x 8192). Una salida mayor recibe un `400` que nombra el límite. Ponlo a 0 para que no haya límite de píxeles; el techo de 16383 por lado sigue aplicándose, así que 0 llega como máximo a unos 268 MP. Una ejecución de canalización también comprueba `MAX_PIPELINE_STEP_PIXELS`, así que sube ambos cuando un paso pida más. |
| `CONTENT_AWARE_MAX_PIXELS` | `25000000` | Anchura por altura máxima, en píxeles, que el redimensionado con reconocimiento de contenido acepta como entrada o salida (25 MP por defecto). Una entrada o un destino mayor recibe un `400` que indica el límite configurado. El recorte de costuras es mucho más costoso que un redimensionado simple, por eso este valor es menor que `MAX_RESIZE_OUTPUT_PIXELS`. Pon 0 para no limitar los píxeles; el límite de 16383 por lado y el de ampliación de 2x siguen aplicándose. |
| `CONTENT_AWARE_TIMEOUT_S_PER_MP` | `80` | Segundos añadidos al tiempo de espera del redimensionado con reconocimiento de contenido por cada megapíxel de origen, con un mínimo de 120 s. El mensaje de tiempo agotado indica los megapíxeles de la imagen, el presupuesto resultante y este ajuste. Pon 0 para no tener tiempo de espera por imagen; el plazo de los trabajos largos (`JOB_TIMEOUT_LONG_S`) sigue aplicándose. |
| `MAX_SVG_SIZE_MB` | `50` | El SVG más grande que se acepta antes de sanearlo, en megabytes. Aquí `0` se comporta de forma distinta que en las filas de alrededor. Elimina por completo el límite de tamaño previo al análisis en lugar de subirlo, así que deja esta variable con un valor. |
| `MAX_LOGO_SIZE_KB` | `2048` | La imagen de marca de agua más grande que acepta Watermark Image, en kilobytes. Un archivo mayor recibe un `400` que indica su tamaño y el límite. Ponlo en 0 para no tener límite. |
| `MAX_SPLIT_GRID` | `100` | El mayor número de columnas o filas que acepta Image Split en cada eje. Una cuadrícula mayor recibe un `400` que indica el límite. Una solicitud sigue limitada a 400 teselas sea cual sea este valor. Ponlo en 0 para no limitar los ejes. |
| `MAX_PDF_PAGES` | `0` (ilimitado) | Número máximo de páginas de PDF para la conversión de PDF a imagen. Ponlo a 0 para ilimitado. |
| `MAX_VIDEO_DURATION_S` | `0` (ilimitado) | Vídeo más largo que aceptan las herramientas de vídeo, en segundos. Los archivos más largos se rechazan antes de procesarse, con la duración y el límite en el error. Ponlo a 0 para ilimitado. |
| `MAX_AUDIO_DURATION_S` | `0` (ilimitado) | Lo mismo, para las herramientas de audio. |
| `STEM_MAX_DURATION_S` | `1200` | Pista más larga que acepta la separación de stems, en segundos (20 minutos por defecto). Demucs mantiene la pista completa en memoria varias veces, así que el uso de memoria crece con la duración. Una pista más larga recibe un `400` que indica el límite. Ponlo en 0 para no tener límite y asegúrate de que el contenedor tenga memoria suficiente. |
| `MAX_VIDEO_BITRATE_KBPS` | `0` (ilimitado) | Mayor tasa de bits total que aceptan las herramientas de vídeo, en kilobits por segundo. Ponlo a 0 para ilimitado. |
| `REVERSE_VIDEO_MAX_DURATION_S` | `300` | Clip más largo que acepta Invertir vídeo, en segundos. El filtro de inversión almacena en búfer todo el clip antes de escribir fotogramas, así que una subida larga consume memoria muy por encima de su tamaño. Un clip más largo recibe un `400` que indica la duración del clip y el límite configurado. Ponlo a 0 para no tener límite específico de inversión; `MAX_VIDEO_DURATION_S` y el plazo del trabajo siguen aplicándose. |
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Clip más largo que acepta Escalar video, en segundos. Cada fotograma pasa por el escalador de IA, así que el coste crece con la duración del clip. Un clip más largo recibe un `400` que indica su duración y el límite. Con 0 no hay límite; `MAX_VIDEO_DURATION_S` y el plazo del trabajo se siguen aplicando. |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Máximo de fotogramas que Escalar video acepta en un clip, contados tras la decodificación. Los fotogramas permanecen en disco como archivos PNG mientras el trabajo se ejecuta. Con 0 no hay límite. |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Fotograma de salida más grande que produce Escalar video, como ancho por alto (el valor predeterminado equivale a unos 4K). Un factor que lo superase recibe un `400`. Con 0 no hay límite. |
| `PREVIEW_TIMEOUT_S` | `300` | Límite de tiempo para codificar un clip de vista previa en el navegador de un archivo de vídeo o audio, en segundos. Las vistas previas de documentos usan en su lugar `LIBREOFFICE_TIMEOUT_S`. Ponlo a 0 para que no haya límite. |
| `LIBREOFFICE_TIMEOUT_S` | `120` | Límite de tiempo para una conversión de LibreOffice (Word, Excel y PowerPoint a PDF, los convertidores de documentos y las vistas previas de documentos), en segundos. Ponlo a `0` para que no haya límite. |
| `GS_TIMEOUT_S` | `120` | Límite de tiempo para una pasada de Ghostscript durante la conversión de PDF en Grayscale PDF, PDF/A Convert y Compress PDF, en segundos. Ponlo a `0` para que no haya límite. El plazo del trabajo también se aplica (`JOB_TIMEOUT_FAST_S` para Grayscale PDF y PDF/A Convert). |
| `GIF_BG_MAX_FRAMES` | `150` | Máximo de fotogramas que acepta Quitar fondo de GIF en una animación. Las animaciones más largas reciben un `400` que indica el número de fotogramas. Ponlo a 0 para que no haya límite de fotogramas; sigue aplicándose un presupuesto de píxeles aparte. |
| `SUBPROCESS_MEMORY_LIMIT_MB` | `0` (desactivado) | Límite de espacio de direcciones, en megabytes, para cada uno de estos procesos auxiliares: ffmpeg, ffprobe, Ghostscript, qpdf, LibreOffice, pandoc y pdfcpu en los motores de medios y documentos, además, para las imágenes, exiftool, los decodificadores y codificadores de HEIF, JPEG XL y JPEG 2000, el decodificador RAW y el decodificador alternativo de ffmpeg. ImageMagick no tiene límite, porque ya tiene sus propios límites de memoria, y el sidecar de IA tampoco. Un proceso que supera el límite se termina en lugar de llevar todo el contenedor al asesino por falta de memoria. Limita la memoria virtual, no la residente, así que fíjalo muy por encima de lo que un proceso usa realmente. El codificador JPEG XL es el que más necesita: una imagen de 24 MP requirió unos 1,8 GB y falló con 1 GB, y más hilos o CPU no cambian mucho eso. Mientras el límite esté definido, el codificador HEIF queda restringido a dos hilos de trabajo, lo que reduce una codificación de 24 MP a unos 0,8 GB a costa de una codificación más lenta. Empieza en `2048` y redúcelo solo después de probar tus archivos más grandes. Ponlo a 0 para desactivarlo y confiar en el límite de memoria del contenedor. |
| `MAX_SETTINGS_PAYLOAD_KB` | `64` | Tamaño máximo del campo `settings` que puede incluir una solicitud de herramienta, en kilobytes, contado en bytes UTF-8. Las solicitudes que superan el límite reciben un `400`. Ponlo a 0 para que no haya límite. Los ajustes reales de las herramientas son mucho menores de 64 KB, así que auméntalo solo si un cliente envía ajustes inusualmente grandes. |
| `MAX_SUBTITLE_SIZE_MB` | `1` | Archivo de subtítulos más grande (`.srt`, `.vtt`, `.ass`) que aceptan Grabar subtítulos e Incrustar subtítulos, en megabytes. Los archivos mayores reciben un `400` que indica el tamaño del archivo y el límite. Ponlo a 0 para que no haya límite. Un archivo de subtítulos de una película suele quedar muy por debajo de 1 MB. |
| `MAX_CONVERSION_INPUT_SIZE_MB` | `10` | Mayor entrada que aceptan YAML a JSON, JSON a YAML y XML a CSV, en megabytes. Los archivos mayores reciben un `400` que indica el límite configurado. Ponlo a 0 para que no haya límite específico de conversión; el límite de subida compartido (`MAX_UPLOAD_SIZE_MB`) sigue aplicándose. |
| `MAX_CHART_DATA_POINTS` | `100` | Máximo de puntos de datos que Chart Maker dibuja de una entrada CSV o JSON. Una entrada mayor recibe un `400` que indica el límite configurado. Ponlo a 0 para que no haya límite; el SVG crece con el número de puntos, así que súbelo solo hasta donde tu servidor pueda generar el PNG. |
| `MAX_METADATA_TAG_LENGTH` | `10000` | Valor más largo que Editar metadatos escribe en una sola etiqueta (artista, descripción, palabras clave, etc.), en caracteres. Los valores más largos reciben un `400` que indica la etiqueta y el límite. Ponlo a 0 para que no haya límite. Súbelo si guardas pies de foto o descripciones largos. El valor de una etiqueta también tiene que caber en `MAX_SETTINGS_PAYLOAD_KB` y en el límite por argumento del sistema operativo (128 KB en Linux). |

### Herramientas de IA {#ai-tools}

Las lee el sidecar de Python. Defínelas en el entorno del contenedor (o en `.env` para los archivos Compose publicados) y reinicia.

| Variable | Predeterminado | Descripción |
|---|---|---|
| `SNAPOTTER_GPU` | (vacío) | Establécela en `0`, `false` o `no` para mantener todas las herramientas de IA en la CPU aunque haya una GPU. Cualquier otro valor, o dejarla vacía, permite que SnapOtter use la GPU que detecte. Úsala cuando una GPU pequeña se quede sin memoria a mitad de un trabajo, o cuando un problema del controlador haga fallar las ejecuciones en GPU. Es más probable que importe en instalaciones nativas y LXC, que ahora usan la GPU cuando está presente la rueda pip de cuDNN. Las ejecuciones en CPU son más lentas, y `MAX_CPU_UPSCALE_MP` se aplica al escalado. |
| `SD15_INPAINT_DIR` | `$MODELS_PATH/sd15-inpainting` | Carpeta que contiene el modelo de inpainting Stable Diffusion 1.5 (formato diffusers) que Borrador de objetos usa en su modo de alta calidad. El paquete de funciones `inpaint-hq` lo coloca aquí, así que cámbiala solo si guardas el modelo en otro lugar. `MODELS_PATH` lo establece SnapOtter en `ai/models` dentro del directorio de datos. |
| `SD15_INPAINT_STEPS` | `28` | Pasos de eliminación de ruido por borrado. Más pasos pueden añadir detalle y tardan proporcionalmente más. |
| `SD15_INPAINT_STRENGTH` | `0.95` | Cuánto puede repintar el modelo el área enmascarada, de 0 a 1. Los valores bajos conservan más píxeles originales (el área se rellena primero a partir de su entorno y luego se refina ligeramente). Los valores altos dejan que el modelo repinte con más libertad, y `1` ignora el entorno y pinta a partir de ruido, lo que hace más probable que invente un objeto nuevo. |
| `SD15_INPAINT_GUIDANCE` | `7.0` | Con qué fuerza sigue el modelo los prompts. Los valores altos los siguen de forma más literal; los muy altos pueden verse duros. |
| `SD15_INPAINT_PROMPT` | (vacío) | Texto que describe qué pintar en el área borrada. Vacío funciona mejor para eliminar, porque entonces el modelo continúa el entorno. |
| `SD15_INPAINT_NEGATIVE` | `object, person, text, watermark, artifact, blurry, distorted, extra limbs` | Texto que describe qué mantener fuera del área borrada. El valor predeterminado evita que se pinte un objeto nuevo en el hueco. |
| `SD15_INPAINT_SEED` | `0` | Semilla aleatoria. Una semilla fija hace que la misma imagen y la misma máscara se borren siempre de la misma manera. Cámbiala para obtener un resultado distinto. |
| `AI_PRELOAD_BUNDLES` | (vacío) | Instala estos paquetes de funciones de IA al arrancar, sin iniciar sesión como administrador. Usa `all` o una lista de ids separados por comas de la [tabla de paquetes](/es/api/ai#feature-bundles). Un id desconocido detiene el arranque, y un paquete ya instalado no hace nada en el siguiente arranque. Para una instalación puntual en un servidor en marcha, ejecuta `snapotter-features preload --bundles all` dentro del contenedor. |

### Worker de IA remoto {#remote-ai-worker}

Un servidor pequeño, como un NAS o un mini PC, puede delegar la inferencia de IA en otra máquina con GPU. Esa máquina ejecuta la imagen de SnapOtter como worker de IA: sirve las herramientas de IA por HTTP y mantiene en memoria los modelos cargados entre solicitudes. No ejecuta interfaz web, Postgres ni Redis. Los archivos solo salen de tu servidor SnapOtter mientras dura un trabajo y se eliminan en el worker antes de devolver el resultado. Las herramientas de documentos siempre se ejecutan en el propio servidor SnapOtter. El OCR preciso también se ejecuta en el worker cuando este tiene instalado su propio runtime de OCR preciso para la misma versión de SnapOtter.

Define estas variables en el servidor SnapOtter que envía trabajos al worker:

| Variable | Predeterminado | Descripción |
|---|---|---|
| `AI_REMOTE_URL` | (vacío) | Dirección del worker de IA, por ejemplo `http://gpu-box.lan:13590`. Vacío ejecuta todas las herramientas de IA en este servidor. Solo se aceptan URL http y https sin credenciales, cadena de consulta ni fragmento. Las herramientas de IA cuyos bundles están instalados en el worker aparecen como instaladas aquí, así que no hace falta instalar también los bundles en este servidor. |
| `AI_REMOTE_TOKEN` | (vacío) | Secreto compartido que se envía al worker con cada solicitud. Obligatorio cuando `AI_REMOTE_URL` apunta a algo distinto de la dirección de loopback. Usa el mismo valor que en el worker, por ejemplo uno generado con `openssl rand -hex 32`. También se acepta como `AI_REMOTE_TOKEN_FILE` para secretos de Docker y Kubernetes. |
| `AI_REMOTE_CONNECT_TIMEOUT_MS` | `15000` | Cuánto esperar, en milisegundos, a que el worker acepte una conexión antes de desistir para ese trabajo. El valor predeterminado da tiempo a un worker que despierta de la suspensión mediante Wake-on-LAN. |
| `AI_REMOTE_FALLBACK` | `local` | Qué ocurre cuando el worker no responde a tiempo. `local` ejecuta el trabajo en este servidor si su bundle está instalado aquí. `none` hace fallar el trabajo con un error 503. Con cualquiera de los dos, un trabajo cuyo bundle solo está instalado en el worker falla mientras el worker no esté accesible. |

Define estas variables en el worker:

| Variable | Predeterminado | Descripción |
|---|---|---|
| `SNAPOTTER_ROLE` | (vacío) | Establécela en `ai-worker` para iniciar el contenedor como worker de IA en lugar de la aplicación SnapOtter. El worker omite la configuración de la base de datos, sigue aplicando `PUID` y `PGID`, prepara el entorno de IA y luego inicia el servidor del worker. Cualquier otro valor detiene el contenedor con un error. |
| `AI_REMOTE_TOKEN` | (vacío) | El mismo secreto compartido que en el servidor SnapOtter. El worker se niega a iniciar sin él, porque escucha en todas las interfaces de red. |
| `AI_REMOTE_PORT` | `13590` | Puerto en el que escucha el worker. |
| `AI_REMOTE_HOST` | `0.0.0.0` | Dirección en la que escucha el worker dentro del contenedor. Establece `127.0.0.1` para aceptar solo conexiones de la misma máquina, lo que también elimina el requisito del token. |
| `AI_REMOTE_MAX_REQUEST_BYTES` | `536870912` | Tamaño máximo de solicitud, en bytes, que acepta el worker, incluidos los archivos de entrada. Las solicitudes más grandes reciben un error 413. |
| `AI_REMOTE_MAX_OCR_QUEUE` | `8` | Solicitudes de Accurate OCR que pueden esperar detrás de la que se está ejecutando en el worker. Superado este número, el worker responde `503` antes de preparar la subida y el servidor recurre a su propio runtime cuando `AI_REMOTE_FALLBACK` lo permite. Usa 0 para no limitar la cola. |
| `AI_PRELOAD_BUNDLES` | (vacío) | Instala estos bundles de funciones de IA en el worker antes de que acepte solicitudes, sin base de datos ni inicio de sesión de administrador. Indica `all` o una lista de ID separados por comas de la [tabla de bundles](/es/api/ai#feature-bundles). Los bundles ya instalados se omiten. El worker omite `ocr`, porque el runtime de OCR preciso tiene su propio instalador, que este ajuste no ejecuta. |

Para iniciar un worker en una máquina con GPU NVIDIA, descarga `docker/docker-compose-ai-worker.yml` de la versión que ejecutas, pon `AI_REMOTE_TOKEN` y `AI_PRELOAD_BUNDLES` en un archivo `.env` junto a él e inícialo con `docker compose -f docker-compose-ai-worker.yml up -d`. Después define `AI_REMOTE_URL` y el mismo `AI_REMOTE_TOKEN` en tu servidor SnapOtter y reinícialo. El worker responde a `GET /livez` sin token, que es lo que usa su comprobación de estado.

**OCR preciso en un worker.** El `AI_PRELOAD_BUNDLES` del worker omite `ocr`, porque el paquete preciso tiene su propio instalador firmado. Instálalo una vez con la imagen de SnapOtter de la misma versión que el worker, sobre el volumen de datos del worker, con el worker detenido:

```bash
docker compose -f docker-compose-ai-worker.yml --profile ocr-install up -d --wait ocr-install
docker exec SnapOtter-ai-worker-ocr snapotter-features preload --bundles ocr
docker compose -f docker-compose-ai-worker.yml --profile ocr-install rm -sf ocr-install
```

El contenedor puntual ejecuta la aplicación normal con sus bases de datos integradas mientras trabaja el instalador, y el paquete permanece en el volumen de datos compartido. Vuelve a iniciar el worker cuando termine la instalación; `/v1/capabilities` informará de `ocrRuntime.available: true`. El runtime está ligado a la versión de SnapOtter, así que repite este paso después de actualizar el worker.

El worker habla HTTP sin cifrar. Mantenlo en una red de confianza o una VPN, o pon delante un proxy inverso con TLS, y nunca publiques su puerto en Internet.

**Wake-on-LAN.** Un worker que se suspende entre trabajos puede despertarse con la primera solicitud. Activa Wake-on-LAN en el firmware y el sistema operativo del worker, y haz que tu router o una pequeña utilidad envíe el paquete mágico cuando llegue tráfico para la dirección del worker. SnapOtter espera hasta `AI_REMOTE_CONNECT_TIMEOUT_MS` a que el worker responda. Auméntalo si tu máquina tarda más en despertar, y deja `AI_REMOTE_FALLBACK` en `local` si los trabajos deben seguir ejecutándose mientras el worker está suspendido o apagado.

### Motores {#engines}

SnapOtter busca cada binario de procesamiento en `$PATH` dentro del contenedor, así que estos quedan vacíos a menos que montes una compilación propia.

| Variable | Predeterminado | Descripción |
|---|---|---|
| `FFMPEG_PATH` | (vacío) | Ruta al binario `ffmpeg` que hay detrás de las herramientas de vídeo y audio. |
| `FFPROBE_PATH` | (vacío) | Ruta a `ffprobe`, que lee los archivos multimedia antes de procesarlos. Apúntalo a la misma compilación que `FFMPEG_PATH`. |
| `QPDF_PATH` | (vacío) | Ruta a `qpdf`, usado por las herramientas de PDF y para comprobar los PDF subidos. |
| `SOFFICE_PATH` | (vacío) | Ruta a `soffice` de LibreOffice, usado para las conversiones de documentos de ofimática. |
| `PDFCPU_PATH` | (vacío) | Ruta a `pdfcpu`, usado por algunas herramientas de PDF. |
| `GS_PATH` | (vacío) | Ruta a `gs` de Ghostscript, usado por las herramientas de PDF y el OCR de PDF. |
| `PANDOC_PATH` | (vacío) | Ruta a `pandoc`, usado en las conversiones de documentos. |
| `TESSERACT_PATH` | (vacío) | Ruta a `tesseract`, usado por las herramientas de OCR y el OCR de PDF. |
| `CAIRE_PATH` | (vacío) | Ruta a `caire`, usado en el redimensionado según el contenido. |
| `SNAPOTTER_FONT_FILE` | (vacío) | Archivo de fuente para el texto dibujado sobre el vídeo (incrustar subtítulos, marca de agua de vídeo). Vacío usa la primera fuente que encuentra la imagen. |
| `SNAPOTTER_FONT_FAMILY` | (vacío) | Nombre de familia de `SNAPOTTER_FONT_FILE`. Vacío significa `Sans`. |
| `SNAPOTTER_HW_ACCEL` | (vacío) | Familia de codificador de vídeo por hardware, `nvenc` o `vaapi`. Vacío codifica por software. |

`SNAPOTTER_HW_ACCEL` necesita un ffmpeg compilado con esa familia de codificadores, y el ffmpeg de la imagen no tiene ninguna de las dos. Con el binario propio de la imagen, el ajuste recurre a la codificación por software y lo indica en el registro de arranque. Para usarlo, monta tu propia compilación de ffmpeg, apunta `FFMPEG_PATH` y `FFPROBE_PATH` a ella, y da al contenedor el dispositivo GPU. Para `nvenc`, establece también `NVIDIA_DRIVER_CAPABILITIES=compute,utility,video`: la imagen pide solo `compute,utility`, y sin `video` el tiempo de ejecución de NVIDIA no monta la biblioteca de codificación, así que el codificador aparece en la lista pero todas las codificaciones fallan. Una ruta de anulación que no existe o no es ejecutable también se nombra en el registro de arranque, y todas las tareas que necesiten ese binario fallan hasta que corrijas la ruta o la quites.

Los archivos Compose publicados pasan todas ellas desde `.env`, así que basta con establecerlas allí.

### Limpieza {#cleanup}

| Variable | Predeterminado | Descripción |
|---|---|---|
| `FILE_MAX_AGE_HOURS` | `72` | Cuánto tiempo se conservan los resultados de procesamiento no guardados (subidas en bruto y salidas de herramientas) antes de su eliminación automática. Los archivos que guardas explícitamente en la biblioteca de Archivos no se ven afectados y persisten hasta que los eliminas. |
| `CLEANUP_INTERVAL_MINUTES` | `60` | Con qué frecuencia se ejecuta la tarea de limpieza. |
| `JOBS_RETENTION_DAYS` | `30` | Días que se conserva el registro de un trabajo terminado (completado, fallido o cancelado) antes de que la limpieza de retención, que se ejecuta cada 6 horas, lo elimine. Un administrador puede anularlo en Ajustes > Sistema. Los usuarios y equipos con retención legal conservan los suyos. Ponlo a 0 para conservarlos para siempre. |
| `AUDIT_RETENTION_DAYS` | `0` (para siempre) | Días que se conservan las entradas del registro de auditoría. Se aplican las mismas reglas de anulación y retención legal. No se elimina nada mientras el registro de auditoría a prueba de manipulaciones esté activado. Ponlo a 0 para conservarlas para siempre. |

### Licencia empresarial {#enterprise-license}

| Variable | Predeterminado | Descripción |
|---|---|---|
| `SNAPOTTER_LICENSE_KEY` | (vacío) | Clave de licencia que desbloquea las funciones empresariales, como SAML, SCIM y el almacenamiento S3. Se lee al arrancar, así que reinicia tras cambiarla. Una clave no válida o caducada registra una advertencia y el servidor funciona sin ellas. En el contenedor puedes montarla en su lugar mediante `SNAPOTTER_LICENSE_KEY_FILE` (consulta [Secretos de Docker](/es/guide/security#docker-secrets)). |

### Apariencia {#appearance}

| Variable | Predeterminado | Descripción |
|---|---|---|
| `DEFAULT_THEME` | `light` | Tema predeterminado para las sesiones nuevas. `light`, `dark` o `system`. |
| `DEFAULT_LOCALE` | `en` | Idioma predeterminado de la interfaz. |
| `DEFAULT_TOOL_VIEW` | `sidebar` | Diseño de herramienta predeterminado. `sidebar` o `fullscreen`. |
| `DISABLED_TOOLS` | (vacío) | IDs de herramientas separados por comas que se ocultan en el primer arranque, por ejemplo `resize,crop,convert`. Solo establece el valor de Ajustes > Herramientas en el primer arranque, así que un cambio posterior del administrador prevalece; vacío no desactiva nada. Los IDs desconocidos se ignoran con una advertencia al iniciar. Desactivar una herramienta base también desactiva sus presets de conversión y compresión. |
| `DISABLE_AI_TOOLS` | `false` | Establecer en `true` para ocultar todas las herramientas de AI de la cuadrícula y la búsqueda, rechazar su ruta de API y omitirla en pipelines y lotes. Se lee al inicio, así que reinicia después de cambiarla. Configuración > Funciones de AI deja de ofrecer instalaciones mientras está activa; un administrador no puede anularla desde Configuración > Herramientas. |

### Permisos de Docker {#docker-permissions}

| Variable | Predeterminado | Descripción |
|---|---|---|
| `PUID` | `999` | Ejecuta el proceso del contenedor con este UID. Ponlo para que coincida con tu usuario del host en los montajes de enlace (`id -u`). Requiere un sistema de archivos raíz escribible; consulta la [guía de seguridad](/es/guide/security#why-read-only-is-not-set). Si no se puede aplicar el ID, el contenedor se detiene con un error en lugar de arrancar como 999. |
| `PGID` | `999` | Ejecuta el proceso del contenedor con este GID. Ponlo para que coincida con tu grupo del host en los montajes de enlace (`id -g`). Requiere un sistema de archivos raíz escribible; consulta la [guía de seguridad](/es/guide/security#why-read-only-is-not-set). Si no se puede aplicar el ID, el contenedor se detiene con un error en lugar de arrancar como 999. |

## Ejemplo de Docker {#docker-example}

```yaml
services:
  SnapOtter:
    image: snapotter/snapotter:latest
    ports:
      - "1349:1349"
    volumes:
      - SnapOtter-data:/data
      - SnapOtter-workspace:/tmp/workspace
    environment:
      - AUTH_ENABLED=true
      - DEFAULT_USERNAME=admin
      - DEFAULT_PASSWORD=changeme
      - DATABASE_URL=postgres://snapotter:snapotter@postgres:5432/snapotter
      - REDIS_URL=redis://redis:6379
      - MAX_UPLOAD_SIZE_MB=200
      - CONCURRENT_JOBS=4
      - FILE_MAX_AGE_HOURS=12
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  postgres:
    image: postgres:17-alpine
    environment:
      POSTGRES_USER: snapotter
      POSTGRES_PASSWORD: snapotter     # Change this for non-local deployments
      POSTGRES_DB: snapotter
    volumes:
      - SnapOtter-pgdata:/var/lib/postgresql/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U snapotter -d snapotter"]
      interval: 10s
      timeout: 5s
      retries: 12

  redis:
    image: redis:8-alpine
    command: ["redis-server", "--maxmemory-policy", "noeviction", "--appendonly", "yes"]
    volumes:
      - SnapOtter-redisdata:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 5s
      retries: 12

volumes:
  SnapOtter-data:
  SnapOtter-workspace:
  SnapOtter-pgdata:
  SnapOtter-redisdata:
```

## Volúmenes {#volumes}

La pila de Docker Compose usa cuatro volúmenes:

- `/data` (app) - Modelos de IA, entorno virtual de Python y archivos de usuario. Móntalo para conservar los archivos subidos y los paquetes de IA instalados entre reinicios.
- `/tmp/workspace` (app) - Almacenamiento temporal para los archivos que se están procesando. Puede ser efímero, pero montarlo evita llenar la capa escribible del contenedor.
- `SnapOtter-pgdata` (postgres) - Directorio de datos de PostgreSQL. Contiene todos los datos relacionales (usuarios, ajustes, canalizaciones, tareas, registro de auditoría). Haz copia de seguridad mediante `pg_dump` o una instantánea del volumen.
- `SnapOtter-redisdata` (redis) - Archivo de solo anexado de Redis para colas de tareas duraderas.
