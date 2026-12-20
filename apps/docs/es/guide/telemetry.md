---
description: "Qué datos de uso anónimos recopila SnapOtter, cuándo se envían, cómo funciona la elección de la configuración inicial de escritorio y cómo desactiva un administrador las analíticas de producto de toda la instancia."
i18n_source_hash: 0a99bee4b394
i18n_provenance: human
i18n_output_hash: ab2dcf51674e
i18n_hash_version: 2
---

# Qué recopila SnapOtter {#what-snapotter-collects}

Anonymous Product Analytics está activado por defecto en todas las instancias. Una instalación de servidor no muestra aviso en la primera ejecución: un administrador puede desactivarlo para toda la instancia en Settings > System > Privacy, y con eso se detiene todo el tráfico de analíticas e informes de fallos hacia PostHog y Sentry. La aplicación de escritorio pregunta durante la configuración inicial con una casilla premarcada **Compartir informes anónimos de uso y fallos**. Déjala marcada o desmárcala antes de iniciar la configuración; al desmarcarla, el entorno de ejecución arranca con `SNAPOTTER_ANALYTICS_DEFAULT=off`, así que las analíticas empiezan desactivadas y no se envía nada a PostHog ni a Sentry hasta que vuelvas a activarlas en Ajustes.

Cuando las analíticas están activadas, SnapOtter envía a PostHog qué herramientas y pipelines se ejecutan, cuánto tardan, si terminan con éxito, los códigos de error y el número de archivos, junto con el ID anónimo de la instancia, su versión, la arquitectura de CPU, el sistema operativo, el tipo de instalación y si tiene GPU. Los informes de fallos van a Sentry sin nombres de archivo, rutas, correos electrónicos ni valores entre comillas. Nunca envía tus archivos, sus nombres o rutas, su contenido, el resultado del OCR ni el texto extraído, los metadatos de imagen ni la identidad de tu cuenta. PostHog y Sentry son los únicos destinos de las analíticas y los informes de fallos, y con las analíticas desactivadas el servidor no envía nada a ninguno de los dos. Las solicitudes fuera de las analíticas son aparte: la comprobación de actualizaciones de escritorio descrita abajo, el entorno de ejecución y las actualizaciones que elijas descargar, los modelos y paquetes de IA opcionales que se descargan de Hugging Face y los sitios públicos de SnapOtter incluidos en la lista de eventos.

## Eventos que enviamos (cuando están activados) {#events-we-send-when-enabled}

- instance_started: una vez por arranque, la versión de la aplicación, la arquitectura de CPU, el sistema operativo, el modo de despliegue (`embedded`, `external`, `native` o `desktop`) y si hay GPU. En escritorio también envía los datos del equipo que informa el shell de la aplicación: sistema operativo del host (`host_os`), formato de instalación (`install_format`: `exe-nsis`, `dmg`, `appimage` o `deb`), backend de ejecución (`runtime_backend`: `wsl2`, `vz-vfkit` o `bwrap`), RAM en GB enteros (`host_ram_gb`) y número de CPU (`host_cpus`), y espacio libre en disco (`host_free_disk_gb`) como el límite inferior de un tramo (0, 10, 25, 50, 100, 250, 500, 1000 o 2000 GB).
- auth_login y auth_login_failed: si un inicio de sesión con contraseña u OIDC tuvo éxito o falló, además de un motivo fijo en los fallos de contraseña (nunca un nombre de usuario o correo electrónico).
- tool_used: id de la herramienta, estado, duración, categoría, si es una herramienta de IA, un código de error en caso de fallo y el nombre del paso cuando una herramienta informa de una etapa por separado (el paso de análisis de Passport Photo).
- pipeline_executed: número de pasos, ids de herramientas, indicador de lote, número de archivos, duración, estado.
- ai_bundle_action: id del paquete, acción (`install_started`, `installed`, `install_failed`, `uninstalled`, `reset_environment` o `imported`), duración y, si la instalación falla, una categoría de fallo de una lista fija (`oom`, `network`, `disk`, `checksum`, `cpu_unsupported`, `timeout` u `other`). Nunca se envían la salida del instalador, rutas ni mensajes de error.
- feedback_submitted y onboarding_survey_submitted: comentarios enviados y respuestas de la encuesta de configuración inicial, con la fuente, el id de la encuesta y la variante del aviso. El nombre de contacto, el correo electrónico y la empresa solo se envían si marcas la casilla de permiso de contacto.
- Uso del frontend: qué páginas de herramientas se abren (`tool_opened`), archivos añadidos (`file_added`, solo recuentos), herramienta iniciada (`tool_started`), descargas (`result_downloaded`), guardados (`result_saved`), búsqueda (`search`, solo el número de resultados), lotes procesados (`batch_processed`), avisos y solicitudes de paquetes de IA (`ai_bundle_prompted`, `ai_bundle_requested`), fallos de React atrapados por el límite de errores (`tool_client_error`), editor abierto, herramienta del editor usada, estado y motivo de fallo de la exportación del editor (`editor_opened`, `editor_tool_used`, `editor_exported`), pipeline abierto, paso añadido, guardado y plantilla elegida (`pipeline_opened`, `pipeline_step_added`, `pipeline_saved`, `pipeline_template_selected`), clics en trabajos de inicio (`starter_job_clicked`) y sugerencias de herramientas, soltar archivos (`home_file_dropped`) y sugerencias de herramientas (`home_tool_suggestion_clicked`) en la página de inicio, aviso de automatización mostrado y aceptado, y clics en patrocinadores.
- Avisos de comentarios: cuando se muestra o descarta un aviso (`feedback_prompt_shown`, `feedback_prompt_dismissed`), con su fuente, id de encuesta, variante y tipo de descarte (`close`, `dont_ask_again` o `snooze`).
- Ejecuciones degradadas: `tool_run_degraded` cuando la respuesta síncrona de una ejecución falla tras terminar la subida y el navegador pasa a streaming asíncrono, con id de herramienta, indicador de lote, desencadenante (`socket`, `timeout` o `http-<status>` como `http-502`) y si ya se había visto progreso.
- Vistas de página: `$pageview`, `$pageleave` y `$web_vitals` al cambiar de ruta. Las cadenas de consulta, fragmentos, parámetros de campaña e ids de clic en anuncios se eliminan antes de enviar.
- Sitios públicos de SnapOtter: snapotter.com, docs.snapotter.com y demo.snapotter.com son nuestros propios sitios de marketing y documentación, separados de tu instancia. Los sitios de presentación y documentación usan PostHog para vistas de página, clics, repeticiones de sesión enmascaradas, mapas de calor, clics muertos y métricas web, con una cookie de primera parte y sin banner de consentimiento; los tres usan también Cloudflare Web Analytics sin cookies. La página de presentación registra `landing_cta_clicked` con qué botón se hizo clic, dónde está, su enlace y el idioma de la página.
- Informes de fallos: tipo de error, un mensaje de error depurado (sin nombres de archivo, rutas, correos electrónicos ni valores entre comillas), una pila de origen con los nombres base de los archivos y, para las herramientas de IA, un traceback de Python solo con los nombres base de los archivos.

## Lo que nunca recopilamos {#what-we-never-collect}

- Nombres o rutas de archivo
- Contenido de los archivos
- Texto resultante del OCR
- Metadatos de imagen (EXIF)
- Texto extraído de documentos
- La identidad de tu cuenta

PostHog ve la dirección IP desde la que llega cada solicitud, como cualquier servidor. Las analíticas del navegador pasan por el proxy `/ingest` de tu propia instancia, así que PostHog ve la dirección de la instancia y no la del usuario final; los eventos del servidor envían un marcador de posición en su lugar. Nuestro proyecto de PostHog descarta la dirección que ve en lugar de almacenarla.

## Avisos de actualización {#update-notices}

Mientras las analíticas están activadas, el servidor pregunta a PostHog cada pocas horas cuál es la versión más reciente de SnapOtter, usando el ID anónimo de la instancia y su versión. Cuando existe una versión más reciente, los administradores ven un aviso con un enlace a las notas de la versión. Si lo descartas, permanece oculto hasta la siguiente versión. No se instala ni se descarga nada por ti, y con las analíticas desactivadas el servidor nunca pregunta.

La aplicación de escritorio funciona de otra manera. Nunca consulta a PostHog. En su lugar, comprueba `dl.snapotter.com` en busca de una versión más reciente un minuto después de iniciarse y luego una vez al día, con una solicitud simple que no lleva ningún identificador. Esa comprobación tiene su propio interruptor, **Check for Updates Automatically** en el menú de SnapOtter, que viene activado por defecto y es independiente del interruptor de analíticas. Si lo desactiva, SnapOtter solo comprueba cuando elige **Check for Updates…**. No se descarga ni se instala nada hasta que usted lo indique.

## Cómo desactivarlo {#turning-it-off}

Administradores: Settings > System > Privacy, desactiva "Anonymous Product Analytics". Se detiene de inmediato, en toda la instancia, y no se envía nada más a PostHog ni a Sentry. En la aplicación de escritorio, desmarcar la casilla **Compartir informes anónimos de uso y fallos** durante la configuración inicial hace lo mismo antes de que arranque el entorno de ejecución. Para crear una imagen que nunca pueda emitir datos, define el argumento de compilación `SNAPOTTER_ANALYTICS=off`. `SNAPOTTER_TELEMETRY=off` en el entorno del servidor hace lo mismo en tiempo de ejecución, sin recompilar. Desactivar las analíticas no detiene la comprobación de actualizaciones de escritorio descrita arriba ni las descargas que inicies tú, como actualizaciones y modelos o paquetes de IA opcionales de Hugging Face.

Para iniciar una instancia nueva con las analíticas ya desactivadas, añade `SNAPOTTER_ANALYTICS_DEFAULT=off` al entorno del servidor antes de su primer arranque. Con Docker Compose, ponlo en `environment:` del servicio de la aplicación, porque definirlo solo en `.env` no llega al contenedor.
