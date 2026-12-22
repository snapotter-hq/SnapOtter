---
i18n_source_hash: 6ff747a11a98
i18n_provenance: human
i18n_output_hash: 5400ad48c82b
i18n_hash_version: 2
---
# SnapOtter para Windows {#snapotter-for-windows}

La aplicación de escritorio de SnapOtter ejecuta las mismas herramientas que la imagen de Docker en tu propio PC, sin Docker. Ejecuta SnapOtter dentro de WSL 2, el Subsistema de Windows para Linux que viene con Windows, y solo la ventana de SnapOtter puede comunicarse con él. Está compilada para PC de 64 bits con Intel y AMD y probada en Windows 10 22H2 (compilación 19045).

## Requisitos {#requirements}

- Windows 11, o Windows 10 versión 2004 (compilación 19041) o posterior, en un PC x64. Windows en Arm todavía no es compatible.
- WSL 2. Si no está instalado, SnapOtter se ofrece a instalarlo por ti (consulta [Primera ejecución](#first-run)).
- Virtualización por hardware activada (Intel VT-x o AMD-V). La mayoría de los PC ya la tienen activada.
- Unos 16 GB de espacio libre en disco para la primera configuración: una descarga de 2,7 GB, los 8,4 GB que ocupa al descomprimirse y 5 GB de margen para trabajar.
- 8 GB de RAM o más. El reconocimiento de texto (OCR) y las herramientas de IA necesitan que WSL tenga al menos 4,5 GB.

## Instalación {#install}

1. Descarga el instalador desde la [página de descargas](https://snapotter.com/download) (enlace directo: `https://dl.snapotter.com/latest/SnapOtter-Setup.exe`) y ábrelo. Se instala solo para tu usuario y no pide derechos de administrador.
2. Abre SnapOtter desde el menú Inicio.

### SmartScreen {#smartscreen}

El instalador está firmado con Azure Artifact Signing. Windows SmartScreen genera reputación por editor y por archivo, así que mientras una versión nueva es reciente, puede seguir mostrando "Windows protegió su PC" o "aplicación no reconocida". Si lo hace, haz clic con el botón derecho en el instalador, abre **Properties** y comprueba en la pestaña **Digital Signatures** que la firma es válida y que el firmante es CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. Después selecciona **More info** y **Run anyway**. Para asegurarte de que el archivo es el que publicamos, [verifica la descarga](#verify) primero.

### Verifica tu descarga {#verify}

Cada versión incluye un archivo `SHA256SUMS` junto a los instaladores. La página de descargas enlaza el instalador con versión, cuyo nombre coincide con el del archivo de sumas de verificación. En PowerShell:

```powershell
(Get-FileHash .\SnapOtter-Setup-<version>.exe -Algorithm SHA256).Hash
```

Compara el resultado con la línea de ese archivo en `SHA256SUMS`. El archivo de sumas de verificación también está firmado con [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); la clave pública es la segunda línea del valor `current` decodificado de base64 en [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) del repositorio.

## Primera ejecución {#first-run}

El primer inicio comprueba tu PC, descarga el entorno de ejecución de SnapOtter (unos 2,7 GB), comprueba su firma y su suma de verificación, y lo descomprime. En nuestro portátil de pruebas (un Intel Core i7-8550U con 16 GB de RAM), la primera ejecución completa tardó unos 4 minutos en una red local rápida. La velocidad de tu descarga determina la mayor parte de ese tiempo.

La aplicación busca versiones nuevas. Puedes desactivarlo en el menú de SnapOtter (consulta [Actualizaciones](#updates)).

La pantalla de configuración tiene una casilla **Share anonymous usage and crash reports**. No envía nombres de archivo, contenido de archivos ni datos personales, y puedes cambiarla más tarde en Settings.

Si WSL todavía no está instalado, SnapOtter muestra una tarjeta **Install WSL**. La instalación pide permiso de administrador y después necesita un reinicio. Elige **Restart now**, o **Later** para reiniciar tú mismo. Cuando vuelvas a iniciar sesión, SnapOtter se abre de nuevo y continúa donde lo dejó.

## Inicio y cierre {#startup-and-shutdown}

Tras la configuración, SnapOtter está listo en unos 30 segundos en el portátil de pruebas. Cerrar la ventana lo detiene todo de forma limpia en unos 5 segundos.

## Abrir archivos {#open-files}

SnapOtter aparece en el menú **Open With** de Windows para los tipos de archivo que aceptan sus herramientas. Abrir un archivo compatible de esa forma trae la ventana de SnapOtter al frente y carga el archivo en una herramienta compatible, incluso cuando SnapOtter ya está en ejecución. Arrastrar un archivo a la ventana de SnapOtter lo suelta en el área de subida de la herramienta abierta.

## Memoria y herramientas de IA {#memory-and-ai}

WSL tiene un único límite de memoria, compartido por todas tus distribuciones de Linux y Docker Desktop. Se define en `%USERPROFILE%\.wslconfig` y, por defecto, es la mitad de tu RAM. Si WSL tiene menos de 4,5 GB, SnapOtter muestra una tarjeta que dice que el OCR y las herramientas de IA no funcionarán. Puedes:

- **Let WSL use more memory.** SnapOtter modifica `.wslconfig` solo si marcas la casilla que dice que entiendes que reinicia WSL. Ese reinicio detiene brevemente tus otras distribuciones de Linux y Docker Desktop. Antes, SnapOtter guarda una copia de seguridad del archivo a su lado (`.wslconfig.snapotter-<time>.bak`).
- **Continue without OCR and AI.** Todo lo demás funciona.

Para cambiarlo tú mismo, define `memory=` en `[wsl2]` de `%USERPROFILE%\.wslconfig` y luego ejecuta `wsl --shutdown`:

```ini
[wsl2]
memory=6GB
```

El OCR funcionó en el portátil de pruebas de 16 GB, donde WSL podía usar 12 GB.

## Qué verás en Windows {#what-youll-see}

- Una distribución de Linux llamada **SnapOtter** aparece en la lista de perfiles de Windows Terminal y en **Linux** del Explorador de archivos. Contiene el entorno de ejecución de SnapOtter y tus archivos. Déjala donde está: si la eliminas, se borra tu biblioteca de SnapOtter.
- SnapOtter solo toca su propia distribución. No inicia, detiene ni modifica tus otras distribuciones, salvo el reinicio de WSL que aceptas en la tarjeta de memoria.
- La distribución no puede acceder a tu unidad C: ni iniciar programas de Windows. SnapOtter desactiva ambas cosas para ella.

## Espacio en disco {#disk-space}

La distribución de SnapOtter guarda todo en un único disco virtual, `%LOCALAPPDATA%\SnapOtter\wsl\ext4.vhdx`, que crece a medida que usas SnapOtter. SnapOtter marca ese disco como disperso (sparse), de modo que Windows recupera espacio cuando se eliminan archivos dentro de él. WSL solo lo permite mientras el disco no está en uso, así que si otra distribución o Docker Desktop mantiene WSL en ejecución, ocurre la primera vez que WSL queda inactivo. WSL califica los discos dispersos de experimentales.

## Actualizaciones {#updates}

SnapOtter consulta `dl.snapotter.com` para ver si hay una versión nueva un minuto después de iniciarse y, después, una vez al día. La solicitud no lleva ningún identificador y es independiente de las analíticas: desactívala con **Check for Updates Automatically** en el menú de SnapOtter y usa **Check for Updates…** cuando quieras. Cuando hay una versión nueva, SnapOtter pregunta antes de descargar nada. Comprueba la firma de la descarga, ejecuta el instalador y SnapOtter se inicia de nuevo al terminar. Si todavía hay algo en ejecución, como un trabajo o una subida, vuelve a preguntar antes. Tu biblioteca permanece en la distribución de SnapOtter.

## Poco espacio en disco {#low-disk}

SnapOtter comprueba el espacio libre de la unidad que contiene sus datos. Por debajo de 5 GB muestra una advertencia. Por debajo de 2 GB detiene el entorno de ejecución antes de que empiecen a fallar las escrituras, y lo vuelve a iniciar cuando has liberado espacio y eliges **Try again**.

## Dónde se guarda cada cosa {#where-things-live}

| Qué | Dónde |
|---|---|
| La aplicación, los registros y los ajustes | `%LOCALAPPDATA%\SnapOtter\` |
| Entorno de ejecución y tus archivos | el disco de WSL en `%LOCALAPPDATA%\SnapOtter\wsl\` |
| Archivos que descargas desde la aplicación | tu carpeta de Descargas |

## Qué protege y qué no {#security-limits}

- Solo la propia ventana de SnapOtter puede usar la aplicación. Escucha únicamente en `127.0.0.1`, rechaza las solicitudes de páginas web de tu navegador y recibe una clave de sesión nueva en cada inicio.
- Otras cuentas de usuario de Windows del PC no pueden usarla sin esa clave, y las distribuciones de WSL pertenecen al usuario que las creó.
- No protege frente a otros programas que ejecutes con tu propio usuario. Esos ya pueden leer tus archivos y pueden abrir la distribución de SnapOtter con `wsl -d SnapOtter`, lo que les da acceso al entorno de ejecución, tu biblioteca, la clave de sesión de la aplicación en ejecución y las contraseñas de la base de datos.

## Solución de problemas {#troubleshooting}

- **"Windows protected your PC"** al abrir el instalador: consulta [SmartScreen](#smartscreen).
- **"Update Windows to run SnapOtter"**: SnapOtter necesita Windows 10 versión 2004 (compilación 19041) o posterior. Instala las últimas actualizaciones de Windows y abre SnapOtter de nuevo.
- **"SnapOtter doesn't run on Windows on Arm yet"**: la aplicación necesita un PC x64. Aun así, puedes ejecutar SnapOtter con [Docker](/es/guide/getting-started) en otro equipo.
- **"Turn on virtualization to run SnapOtter"**: reinicia y entra en la configuración del firmware de tu PC (a menudo F2, F10, Supr o Esc justo después de encenderlo), activa Intel Virtualization Technology (VT-x), AMD-V o SVM Mode, y luego abre SnapOtter de nuevo. Si ya está activada, abre "Activar o desactivar las características de Windows" y comprueba Plataforma de máquina virtual.
- **"WSL still isn't ready"** después del reinicio: abre PowerShell como administrador, ejecuta `wsl --install --no-distribution`, reinicia si Windows te lo pide y abre SnapOtter de nuevo.
- **"WSL localhost forwarding is off"**: tu `%USERPROFILE%\.wslconfig` tiene `localhostForwarding=false`, así que la ventana no puede acceder a SnapOtter dentro de WSL. Cámbialo por las líneas siguientes, ejecuta `wsl --shutdown` y elige **Check again**.

  ```ini
  [wsl2]
  localhostForwarding=true
  ```

- **"WSL has less memory than OCR and AI tools need"**: consulta [Memoria y herramientas de IA](#memory-and-ai).
- **"Port 1349 is in use"**: cierra el programa que lo usa y haz clic en **Try again**, o haz clic en **Use a different port**. Un puerto nuevo restablece las preferencias que guarda la ventana, como el tema, el idioma, las firmas guardadas y el autoguardado del editor.
- **Cualquier otro problema**: la tarjeta de error tiene **Copy diagnostics**, que omite tu nombre de usuario y tu carpeta personal, y **Repair runtime**, que vuelve a descargar el entorno de ejecución y conserva tus archivos.

## Desinstalación {#uninstall}

Para eliminar el entorno de ejecución, los archivos y los ajustes mientras la aplicación está instalada, elige **Eliminar datos de SnapOtter…** en el menú de SnapOtter. Pide confirmación, detiene SnapOtter, elimina la distribución de SnapOtter y su disco, y vuelve a abrir la pantalla de configuración. Tus otras distribuciones no se tocan.

Abre **Settings > Apps**, selecciona **SnapOtter** y elige **Uninstall**. El desinstalador pregunta si quieres eliminar los datos de la aplicación:

- Deja la casilla sin marcar para conservar tu biblioteca. La distribución de SnapOtter y su disco permanecen, y al reinstalar SnapOtter se recuperan.
- Márcala para eliminarlo todo, incluida la distribución de SnapOtter y su disco. Tus otras distribuciones no se tocan.
