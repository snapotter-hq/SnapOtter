---
i18n_source_hash: 7c9891aa3509
i18n_provenance: human
i18n_output_hash: 629044fb9af8
i18n_hash_version: 2
---
# SnapOtter para Linux {#snapotter-for-linux}

La aplicación de escritorio de SnapOtter ejecuta las mismas herramientas que la imagen de Docker en tu propio equipo, sin Docker. Está compilada para Linux de 64 bits con Intel y AMD y probada en Ubuntu 24.04.

## Instalación {#install}

Hay tres formas de instalarla, y todas son la misma aplicación. El `.deb` y el AppImage están en la [página de descargas](https://snapotter.com/download), y los enlaces directos son `https://dl.snapotter.com/latest/snapotter_amd64.deb` y `https://dl.snapotter.com/latest/SnapOtter.AppImage`. En los ejemplos siguientes aparecen números de versión; usa el nombre del archivo que guardaste.

- **`.deb` (recomendado)** para Ubuntu, Debian y derivadas:

  ```bash
  sudo apt install ./snapotter_<version>_amd64.deb
  ```

- **Repositorio apt** si quieres que `apt upgrade` mantenga SnapOtter al día. Es opcional: instalar el `.deb` no lo añade. En Ubuntu 24.04, Debian 12 y posteriores:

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

  La clave solo avala este repositorio, porque `Signed-By` la vincula a esta única fuente. Para dejar de usar el repositorio, elimina `/etc/apt/sources.list.d/snapotter.sources` y `/etc/apt/keyrings/snapotter.asc`.

- **AppImage** para otras distribuciones. Hazlo ejecutable y lánzalo:

  ```bash
  chmod +x SnapOtter-<version>.AppImage
  ./SnapOtter-<version>.AppImage
  ```

  Si muestra `No suitable fusermount binary found`, instala FUSE 3 (`sudo apt install fuse3` en Ubuntu). También puedes ejecutarlo con `--appimage-extract-and-run`, que descomprime unos 270 MB en `/tmp` cada vez que lo inicias.

## Primera ejecución {#first-run}

El primer inicio descarga el entorno de ejecución de SnapOtter (unos 2,5 GB), comprueba su firma y su suma de verificación, y lo descomprime hasta ocupar unos 7,5 GB. Ten unos 15 GB libres. Los inicios posteriores tardan unos segundos y no necesitan red.

La aplicación busca versiones nuevas. Puedes desactivarlo en el menú de SnapOtter (consulta [Actualizaciones](#updates)).

La pantalla de configuración tiene una casilla **Share anonymous usage and crash reports**. No envía nombres de archivo, contenido de archivos ni datos personales, y puedes cambiarla más tarde en Settings.

### El permiso único (AppImage en Ubuntu 24.04 y posteriores) {#sandbox-permission}

SnapOtter procesa tus archivos dentro de un sandbox (`bwrap`, del proyecto bubblewrap). Ubuntu 24.04 y posteriores restringen el tipo de sandbox que necesita, así que algo tiene que concederlo.

- El `.deb` incluye su propia copia de `bwrap` en `/usr/lib/snapotter/bwrap` y un perfil de AppArmor en `/usr/share/snapotter/snapotter-bwrap.apparmor`. En los sistemas que restringen el sandbox (Ubuntu 24.04 y posteriores), el paquete copia el perfil a `/etc/apparmor.d/snapotter-bwrap` y lo carga por ti.
- El AppImage no puede instalar archivos en todo el sistema por sí solo, así que lo pide una vez. Haz clic en **Add the permission** e introduce tu contraseña. Desde una terminal puedes hacer lo mismo con:

  ```bash
  ./SnapOtter-<version>.AppImage --install-sandbox-helper
  ```

  Usa `pkexec` para colocar una copia de `bwrap` en `/usr/local/lib/snapotter/bwrap` y, cuando el AppArmor del sistema admite el perfil, lo instala en `/etc/apparmor.d/snapotter-bwrap-local`. El perfil nombra ese único archivo, de modo que `/usr/bin/bwrap` sigue tan restringido como antes.

En las distribuciones que no restringen el sandbox, no hace falta ninguno de los dos pasos.

## Abrir archivos {#open-files}

SnapOtter aparece en el menú **Open With** de tu gestor de archivos para los tipos de archivo que aceptan sus herramientas. Abrir un archivo compatible de esa forma, o pasarlo en la línea de comandos con `snapotter <file>` o `./SnapOtter-<version>.AppImage <file>`, trae la ventana en ejecución al frente y carga el archivo en una herramienta compatible. Arrastrar un archivo a la ventana de SnapOtter lo suelta en el área de subida de la herramienta abierta.

## Verifica tu descarga {#verify}

Cada versión incluye un archivo `SHA256SUMS` junto a los instaladores, y el `.deb` y el AppImage tienen firmas de minisign. Usa los enlaces con versión de la [página de descargas](https://snapotter.com/download), porque el archivo de sumas de verificación lista nombres de archivo con versión (`snapotter_<version>_amd64.deb`, no el alias `latest/`).

```bash
sha256sum -c --ignore-missing SHA256SUMS
```

Para comprobar el propio archivo de sumas de verificación, instala [minisign](https://jedisct1.github.io/minisign/) y ejecuta:

```bash
minisign -Vm SHA256SUMS -x SHA256SUMS.minisig -P <public key>
```

La clave pública es la segunda línea del valor `current` decodificado de base64 en [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) del repositorio. La aplicación usa la misma clave para comprobar su entorno de ejecución y sus actualizaciones. Puedes verificar el `.deb` o el AppImage directamente de la misma manera, usando `<file>.minisig`.

## Actualizaciones {#updates}

SnapOtter consulta `dl.snapotter.com` para ver si hay una versión nueva un minuto después de iniciarse y, después, una vez al día. La solicitud no lleva ningún identificador y es independiente de las analíticas: desactívala con **Check for Updates Automatically** en el menú de SnapOtter y usa **Check for Updates…** cuando quieras. Cuando hay una versión nueva, SnapOtter pregunta antes de descargar nada. El AppImage se actualiza solo: SnapOtter comprueba la firma de la descarga, reemplaza el archivo AppImage y se reinicia, preguntando de nuevo antes si todavía hay algo en ejecución. Una instalación con `.deb` no puede reemplazarse a sí misma sin root, así que SnapOtter te avisa de la nueva versión y abre la página de descargas.

## Dónde se guarda cada cosa {#where-things-live}

| Qué | Dónde |
|---|---|
| Entorno de ejecución, tus archivos, ajustes | `~/.local/share/snapotter/` (tus archivos y la base de datos están en su carpeta `data/`) |
| Registros | `~/.local/share/snapotter/logs/` |
| Archivos que descargas desde la aplicación | tu carpeta de Descargas |

Si `XDG_DATA_HOME` está definida, la carpeta es `$XDG_DATA_HOME/snapotter/`.

## Poco espacio en disco {#low-disk}

SnapOtter vigila el espacio libre donde viven tus datos. Por debajo de 5 GB muestra una advertencia. Por debajo de 2 GB detiene el entorno de ejecución antes de que empiecen a fallar las escrituras, y lo vuelve a iniciar cuando has liberado espacio y eliges **Try again**.

## GPU {#gpu}

El uso de la GPU está activado por defecto. Con un controlador de NVIDIA instalado, SnapOtter entrega la GPU a sus herramientas de IA automáticamente, y sin él las ejecuta en la CPU. Para forzar la CPU, cierra SnapOtter, define `"gpu": "off"` en `~/.local/share/snapotter/shell.json` y vuelve a iniciarlo.

## Qué protege el sandbox y qué no {#sandbox-limits}

- Solo la propia ventana de SnapOtter puede usar la aplicación. Escucha únicamente en `127.0.0.1`, rechaza las solicitudes de páginas web de tu navegador y recibe una clave de sesión nueva en cada inicio.
- El entorno de ejecución es de solo lectura dentro del sandbox, así que un archivo hostil no puede modificar los programas que abren los archivos posteriores.
- No protege frente a otros programas que ejecutes con tu propio usuario. Esos ya pueden leer tus archivos. También pueden leer la clave de sesión de la aplicación en ejecución (desde `/proc/<pid>/environ`) y las contraseñas de la base de datos en `~/.local/share/snapotter/data/.embedded-db-secrets`.
- Los procesos del sandbox conservan las pertenencias a grupos de tu usuario. Eso solo importa para las vistas de solo lectura de `/sys` y `resolv.conf` que el sandbox comparte con el sistema anfitrión.

## Solución de problemas {#troubleshooting}

- **"The sandbox permission is missing"** (`.deb`): ejecuta `sudo install -m 0644 /usr/share/snapotter/snapotter-bwrap.apparmor /etc/apparmor.d/snapotter-bwrap && sudo apparmor_parser -r /etc/apparmor.d/snapotter-bwrap` o reinstala el paquete.
- **"The permission couldn't be added"** (AppImage): inténtalo de nuevo y comprueba que haya un agente de autenticación de polkit en ejecución. `pkexec` no puede pedirte la contraseña sin uno.
- **"Port 1349 is in use"**: cierra el programa que lo usa y haz clic en **Try again**, o haz clic en **Use a different port**. Un puerto nuevo restablece las preferencias que guarda la ventana, como el tema, el idioma, las firmas guardadas y el autoguardado del editor.
- **Cualquier otro problema**: la tarjeta de error tiene **Copy diagnostics**, que omite tu nombre de usuario y tu carpeta personal, y **Repair runtime**, que vuelve a descargar el entorno de ejecución y conserva tus archivos.

## Desinstalación {#uninstall}

Para eliminar el entorno de ejecución, tus archivos y ajustes desde la propia aplicación, elige **Eliminar datos de SnapOtter…** en el menú de SnapOtter. Pide confirmación, detiene SnapOtter, elimina sus datos y el almacenamiento de la ventana, y vuelve a abrir la pantalla de configuración.

Si eliminas la aplicación por cualquiera de las dos vías de abajo, tus archivos permanecen en `~/.local/share/snapotter/`. Elimina esa carpeta si no los quieres.

- **`.deb`:** el paquete se llama `snapotter` (el archivo descargado es `snapotter_<version>_amd64.deb`). Ejecuta:

  ```bash
  sudo apt remove snapotter
  ```

  Esto elimina la aplicación, su copia de `bwrap` y su perfil de AppArmor.
- **AppImage:** ejecútalo una vez con `--remove-sandbox-helper`. Te pide la contraseña y luego elimina `/usr/local/lib/snapotter/bwrap` y `/etc/apparmor.d/snapotter-bwrap-local`. Después, elimina el archivo AppImage. Si borras primero el archivo, esos dos se quedan, porque nada más los elimina.

  ```bash
  ./SnapOtter-<version>.AppImage --remove-sandbox-helper
  ```
