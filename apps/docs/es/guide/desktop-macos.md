---
i18n_source_hash: 62bbbc7af468
i18n_provenance: human
i18n_output_hash: bcebb877ae41
i18n_hash_version: 2
---
# SnapOtter para Mac {#snapotter-for-mac}

La aplicación de escritorio de SnapOtter ejecuta las mismas herramientas que la imagen de Docker en tu propio Mac, sin Docker. Ejecuta SnapOtter dentro de una pequeña máquina virtual Linux que proporciona el framework de virtualización de Apple, y solo la ventana de SnapOtter puede comunicarse con ella. Está compilada para Apple silicon (M1 o posterior) y requiere macOS 14 o posterior. Está probada en macOS 26. Los Mac con Intel no son compatibles.

## Instalación {#install}

1. Descarga la imagen de disco desde la [página de descargas](https://snapotter.com/download) (enlace directo: `https://dl.snapotter.com/latest/SnapOtter.dmg`), ábrela y arrastra SnapOtter a Aplicaciones.
2. Abre SnapOtter. El primer inicio descarga el entorno de ejecución (aproximadamente 0,9 GB), comprueba su firma y su suma de verificación, y lo descomprime hasta ocupar unos 5,1 GB. En nuestros Mac de prueba, esa descompresión tardó 24 segundos en un M2 Max y 39 segundos en un MacBook Air M4, después de la descarga. Ten unos 11 GB de espacio libre en disco.

La aplicación busca versiones nuevas. Puedes desactivarlo en el menú de SnapOtter (consulta [Actualizaciones](#updates)).

La pantalla de configuración tiene una casilla **Share anonymous usage and crash reports**. No envía nombres de archivo, contenido de archivos ni datos personales, y puedes cambiarla más tarde en Settings.

### Gatekeeper {#gatekeeper}

La aplicación está firmada con un Apple Developer ID y notarizada por Apple, así que se abre como cualquier otra aplicación de Mac. La identidad de firma es "Developer ID Application: CHOCOLATE WAFERS GENERAL TRADING PTE. LTD. (6RJ37RU586)". Para comprobarla, ejecuta `codesign -dv --verbose=2 /Applications/SnapOtter.app` y lee las líneas `Authority` y `TeamIdentifier`. Es posible que macOS te pida confirmar una vez que quieres abrir una aplicación descargada de internet. Si dice que no puede verificar la aplicación, lo más probable es que la descarga esté dañada o alterada. Elimínala, descárgala de nuevo y [verifícala](#verify).

### Verifica tu descarga {#verify}

Cada versión incluye un archivo `SHA256SUMS` junto a los instaladores. Usa el enlace con versión de la página de descargas, para que el nombre del archivo coincida con el del archivo de sumas de verificación:

```bash
shasum -a 256 SnapOtter-<version>.dmg
```

Compara el resultado con la línea de ese archivo en `SHA256SUMS`. El archivo de sumas de verificación también está firmado con [minisign](https://jedisct1.github.io/minisign/) (`SHA256SUMS.minisig`); la clave pública es la segunda línea del valor `current` decodificado de base64 en [`docker/desktop/release-keys.json`](https://github.com/snapotter-hq/SnapOtter/blob/main/docker/desktop/release-keys.json) del repositorio. La notarización es una comprobación propia de Apple, así que la imagen de disco en sí no tiene firma de minisign.

## Inicio y cierre {#startup-and-shutdown}

Tras la configuración, SnapOtter está listo en unos 6 o 7 segundos desde un arranque en frío en un M2 Max (11 segundos en el Air M4), y en unos 5 o 6 segundos (8 segundos en el Air) si se ha ejecutado hace poco. Salir con Cmd+Q lo detiene todo de forma limpia en unos 3 segundos. Apagar o reiniciar el Mac hace lo mismo.

Si se corta la luz o fuerzas un reinicio, puedes perder los cambios de los últimos segundos. Los archivos que terminaste hace un rato están a salvo.

## Abrir archivos {#open-files}

SnapOtter aparece en el menú **Open With** del Finder para los tipos de archivo que aceptan sus herramientas. Abrir un archivo compatible de esa forma, con `open -a SnapOtter.app <file>`, o arrastrarlo al icono de SnapOtter en el Dock trae la ventana al frente y carga el archivo en una herramienta compatible. Arrastrar un archivo a la ventana de SnapOtter usa en su lugar el área de soltar de la herramienta.

## Memoria y herramientas de IA {#memory-and-ai}

SnapOtter asigna a su máquina virtual la mitad de la memoria de tu Mac, con un mínimo de 4,5 GB y un máximo de 8 GB:

| Tu Mac | VM de SnapOtter |
|---|---|
| 8 GB | 4,5 GB |
| 16 GB o más | 8 GB |

La memoria que ha usado la VM se queda con ella hasta que sales de SnapOtter. En un Mac de 8 GB, sal de SnapOtter cuando termines de usarlo.

Las herramientas de IA se ejecutan en el procesador de tu Mac. Apple no da a las máquinas virtuales acceso a la GPU, así que funcionan, pero van más lentas que en una tarjeta gráfica. El reconocimiento de texto (OCR) con su máxima calidad funciona con el tamaño de 4,5 GB, así que funciona en todos los Mac compatibles.

## Espacio en disco {#disk-space}

Tus archivos y modelos de IA viven en una sola imagen de disco, `~/Library/Application Support/SnapOtter/vm/data.img`. Finder la muestra como de 256 GB, pero solo ocupa el espacio que SnapOtter ha escrito. Usa Obtener información y mira "en disco". Tras el primer inicio ocupa unos 430 MiB, y instalar los modelos de OCR la lleva a unos 860 MiB. Al eliminar archivos en SnapOtter, el espacio se devuelve a tu Mac. Los ajustes de la interfaz de SnapOtter, como los puertos guardados y las comprobaciones de actualizaciones, viven en `~/Library/Application Support/SnapOtter/shell.json`, y los datos guardados del navegador (firmas, plantillas y autoguardado del editor) viven en `~/Library/WebKit/com.snapotter.desktop`.

SnapOtter comprueba el espacio libre de tu Mac, no el de la imagen de disco, porque ese es el número que se agota. Por debajo de 5 GB libres muestra una advertencia. Por debajo de 2 GB detiene la VM antes de que empiecen a fallar las escrituras, y la vuelve a iniciar cuando has liberado espacio y eliges **Try again**.

## Copias de seguridad {#backups}

SnapOtter excluye su carpeta `vm/` de Time Machine, así que tu biblioteca guardada no se incluye en la copia. Descarga todo lo que quieras conservar o cópialo por otro medio.

## Red {#network}

La máquina virtual puede acceder a internet, lo que necesita para descargar modelos de IA. Nada fuera de tu Mac puede acceder a SnapOtter.

## Actualizaciones {#updates}

SnapOtter consulta `dl.snapotter.com` para ver si hay una versión nueva un minuto después de iniciarse y, después, una vez al día. La solicitud no lleva ningún identificador y es independiente de las analíticas: desactívala con **Check for Updates Automatically** en el menú de SnapOtter y usa **Check for Updates…** cuando quieras. Cuando hay una versión nueva, SnapOtter pregunta antes de descargar nada. Comprueba la firma de la descarga, reemplaza la aplicación y se reinicia. Si todavía hay algo en ejecución, como un trabajo o una subida, vuelve a preguntar antes del reinicio.

## Dónde se guarda cada cosa {#where-things-live}

| Qué | Dónde |
|---|---|
| La aplicación | `/Applications/SnapOtter.app` |
| Entorno de ejecución, tus archivos, ajustes | `~/Library/Application Support/SnapOtter/` (la imagen de disco está en su carpeta `vm/`) |
| Registros | `~/Library/Application Support/SnapOtter/logs/` |

## Solución de problemas {#troubleshooting}

- **"SnapOtter can't be opened"** en el primer inicio: consulta [Gatekeeper](#gatekeeper).
- **"Port 1349 is in use"**: cierra el programa que lo usa y haz clic en **Try again**, o haz clic en **Use a different port**. Un puerto nuevo restablece las preferencias que guarda la ventana, como el tema, el idioma, las firmas guardadas y el autoguardado del editor.
- **Cualquier otro problema**: la tarjeta de error tiene **Copy diagnostics**, que omite tu nombre de usuario y tu carpeta personal, y **Repair runtime**, que vuelve a descargar el entorno de ejecución y conserva tus archivos.

## Desinstalación {#uninstall}

1. Sal de SnapOtter.
2. Arrastra SnapOtter desde Aplicaciones a la Papelera.
3. Para eliminar también tus datos, elige **Eliminar datos de SnapOtter…** en el menú de SnapOtter antes de arrastrar la aplicación a la Papelera, o borra `~/Library/Application Support/SnapOtter`, `~/Library/WebKit/com.snapotter.desktop`, `~/Library/Caches/com.snapotter.desktop` y `~/Library/Preferences/com.snapotter.desktop.plist` después de salir. Si solo arrastras la aplicación a la Papelera, esos datos se quedan donde están.
