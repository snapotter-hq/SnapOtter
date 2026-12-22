---
description: "Edite un PDF en el navegador. Cambie texto, añada contenido, anote, rellene y cree formularios, firme, censure, reordene páginas y compare versiones, todo procesado en su propio servidor."
i18n_source_hash: 3c9db1d2b295
i18n_provenance: machine
i18n_output_hash: bfbc4c84bc32
i18n_hash_version: 2
---

# PDF Editor {#pdf-editor}

PDF Editor abre un PDF en un espacio de edición completo en `/pdf-editor`. Puede cambiar el texto que ya hay en una página, añadir texto e imágenes, marcar el documento, rellenar o crear formularios, firmarlo, censurarlo de forma permanente y reordenar sus páginas. Como todas las herramientas de SnapOtter, el archivo se procesa en su servidor. El navegador dibuja las páginas y recoge sus ediciones, y el servidor genera el PDF que usted descarga.

Para la interfaz HTTP, consulte [PDF Editor en la referencia de la API REST](/es/api/rest#pdf-editor).

## Abrir un PDF {#open}

Cualquiera de estas opciones inicia una sesión de edición:

- **Navegación superior**: elija **PDF Editor** (en un teléfono, la barra inferior) y luego suelte un PDF en la página, elija uno desde su dispositivo o use **Abrir desde la biblioteca** cuando la biblioteca de archivos esté activada.
- **Herramientas**: abra la herramienta **PDF Editor** y elija **Abrir el editor de PDF**.
- **Archivos**: seleccione un PDF en la biblioteca y elija **Abrir en PDF Editor**. **Guardar en la biblioteca** añade entonces una versión nueva de ese archivo en lugar de una copia aparte, y la versión anterior queda en su historial.
- **El resultado de una herramienta**: cuando una herramienta de PDF termina con un único PDF (unir, comprimir, OCR, etc.), elija **Editar en PDF Editor** para continuar con su salida. Si el editor ya tiene ediciones sin guardar, pregunta antes de reemplazarlas.

Un PDF protegido con contraseña pide su contraseña y vuelve a intentarlo si se equivoca. El editor sube el archivo una sola vez y mantiene una copia de trabajo en el servidor durante la sesión, de modo que un PDF grande no se envía de nuevo en cada guardado.

## Ver y navegar {#view}

- Las páginas se desplazan de forma continua y solo se dibujan cuando entran en la vista, así que los documentos largos se mantienen ligeros.
- Haga zoom con la barra de herramientas, con un gesto de pellizco en una pantalla táctil o con el teclado. Ajustar al ancho, ajustar a la página y tamaño real están en el menú de zoom. **Girar vista** gira la pantalla sin cambiar el archivo.
- La barra de estado muestra el número de página y el zoom. Escriba un número en ella para saltar a una página.
- Seleccione y copie texto directamente de la página. **Buscar** (Ctrl/Cmd+F) enumera cada resultado con opciones de mayúsculas y palabra completa y los resalta en la página.
- El panel lateral tiene pestañas para **Páginas** (miniaturas), **Marcadores**, **Buscar**, **Comentarios**, **Adjuntos**, **Capas**, **Firmas** y **Censuras**. Capas activa o desactiva el contenido opcional (solo visualización).
- **Imprimir** en el menú de guardado imprime el estado actual renderizado por el servidor, con las ediciones incluidas.

## Editar el texto existente {#edit-text}

Elija **Editar texto** y haga clic en una línea de texto. Escriba encima y pulse Intro para aplicar o Esc para cancelar. El panel de propiedades cambia la fuente, el tamaño, el color, la negrita y la cursiva del fragmento editado.

La edición funciona fragmento por fragmento, es decir, una tirada de texto con una fuente y un tamaño. No reorganiza los párrafos: si su texto nuevo es más largo que el original, se desborda y el editor avisa de que se superpone con lo que sigue. Para reescrituras más largas, elimine el fragmento y añada un cuadro de texto.

Al guardar, el servidor elimina los glifos originales y escribe el texto nuevo:

- Reutiliza la fuente incrustada del propio PDF cuando esa fuente tiene todos los caracteres que escribió.
- En caso contrario, elige la fuente más parecida del conjunto Noto incluido (sans, serif, mono) y muestra una nota de **sustitución de fuente** en el fragmento.
- Los fragmentos de una capa de texto OCR también vuelven a pintar las palabras escaneadas que hay debajo.

**Buscar y reemplazar** (Ctrl/Cmd+H, o Cmd+Opción+F en un Mac) aplica la misma edición a todo el documento. Se omite una coincidencia que cruza texto con estilos distintos, y las notas del guardado indican cuántas hubo.

## Añadir contenido {#add-content}

| Herramienta | Qué añade |
|---|---|
| **Añadir texto** | Un cuadro de texto con fuente, tamaño, color, negrita, cursiva, subrayado, alineación, interlineado, fondo, borde, rotación y opacidad. El texto de derecha a izquierda y el CJK se maquetan correctamente. |
| **Añadir imagen** | PNG, JPEG, WebP o SVG (rasterizado). Mueva, cambie el tamaño, gire, recorte y ajuste la opacidad. |
| **Corrector** | Un cuadro relleno sobre el contenido. Oculta lo que hay debajo en la página, pero **no** lo elimina. Use la [censura](#redact) para cualquier dato sensible. |
| **Enlace** | Un área en la que se puede hacer clic que apunta a una dirección web (`http`, `https`, `mailto`) o a otra página. Los enlaces existentes se pueden editar o eliminar. |
| **Recortar páginas** | Define un cuadro de recorte para una página, todas las páginas o un rango. No se elimina nada: el contenido fuera del recorte permanece en el archivo. |

Los cuadros de texto se pueden guardar como contenido de la página o como anotación FreeText, que sigue siendo editable en otros lectores de PDF.

## Anotar y comentar {#annotate}

Cada marca es una anotación nativa de PDF, así que otros lectores también la muestran.

- **Resaltar, subrayar, tachar, ondulado**: seleccione el texto y elija la herramienta (o elija primero la herramienta y luego seleccione).
- **Nota adhesiva**, **dibujo a mano alzada** (preajustes de lápiz y de resaltador, y una goma para los trazos), **formas** (rectángulo, elipse, línea, flecha, polilínea, polígono, nube) y **sellos** (preajustes como Aprobado, Borrador y Confidencial, texto personalizado o una imagen).
- **Medir**: establezca una escala a partir de una distancia conocida y luego mida distancia, perímetro y área. El resultado se guarda como una anotación de medición con su etiqueta.
- **Panel de comentarios**: enumera todas las anotaciones con autor, fecha, estado y respuestas, y salta a la elegida. Las respuestas y los cambios de estado (aceptado, rechazado, completado, cancelado) se guardan en el archivo.
- Las anotaciones que ya están en el PDF se pueden seleccionar. Muévalas, cambie su tamaño, su estilo, edítelas o elimínelas como las nuevas.

## Rellenar y crear formularios {#forms}

Un PDF con campos de formulario muestra un aviso y resalta los campos. Haga clic en un campo para rellenarlo: texto (una línea, varias líneas, en peine), casillas de verificación, botones de opción, listas desplegables y cuadros de lista. Los valores se guardan por nombre de campo con los valores de exportación reales del archivo.

La herramienta **Formulario** crea, edita y elimina campos: texto, casilla de verificación, grupo de opciones, lista desplegable, cuadro de lista, marcador de firma y botón. Cada uno tiene un nombre, una descripción emergente, indicadores de obligatorio y de solo lectura, un valor predeterminado, opciones (etiqueta mostrada y valor guardado) y ajustes de fuente. Eliminar un botón de un grupo de opciones solo quita ese botón. Un campo nuevo que reutiliza un nombre existente comparte su valor, y el editor se lo advierte.

Los scripts y los cálculos de los campos no se ejecutan (consulte las [limitaciones](#limits)).

## Firmar {#sign}

Hay dos tipos de firma, y son cosas distintas.

**Firma visual.** Dibuje, escriba o suba una firma, unas iniciales o la fecha de hoy y luego haga clic en la página para colocarla. Es una imagen en la página, no una firma criptográfica. Las firmas guardadas permanecen solo en este navegador. Al hacer clic en un campo de firma vacío se abre el panel de firma para ese campo.

**Firma con certificado.** Elija **Firmar con un certificado**, suba un archivo `.p12` o `.pfx` (de hasta 100 KB) y su contraseña, y luego elija dónde va: un campo de firma vacío existente, un cuadro nuevo que usted dibuje o invisible. El motivo, la ubicación y el contacto son opcionales. La firma se añade como último paso del guardado, de modo que todo lo demás del documento queda definitivo antes. El certificado y su contraseña se usan solo para ese guardado, nunca se almacenan y nunca se escriben en un borrador de recuperación.

El panel **Firmas** enumera las firmas que ya hay en un PDF: firmante, hora de la firma, si el contenido está intacto, si algo cambió después de firmar y si la firma cubre todo el documento. Lee los datos del propio archivo. No comprueba que el certificado se encadene a una autoridad de confianza y nunca hace una solicitud de red (sin consultas de revocación ni de sellado de tiempo).

Guardar un PDF que ya lleva una firma digital reescribe el archivo, lo que invalida esa firma. El editor le pide que lo confirme antes.

## Censurar {#redact}

La censura elimina el contenido de forma permanente al guardar. Marque lo que quiere quitar, revise la lista en el panel **Censuras** y luego guarde. El editor pide confirmación una vez que existen marcas.

Puede marcar de estas formas:

- **Dibujando un área.** Se elimina todo lo que toca el cuadro.
- **Seleccionando texto.** Solo se eliminan los caracteres seleccionados, así que las líneas vecinas con interlineado ajustado se conservan.
- **Censurar todas las coincidencias** en Buscar. El servidor vuelve a buscar en el archivo al guardar y puede encontrar algunas coincidencias más o menos de las que mostraba el recuento del editor.

Lo que elimina una censura:

- El texto, los píxeles de imagen y el dibujo vectorial que hay bajo cada marca. El cuadro se rellena con el color que elija, con texto superpuesto opcional.
- Las anotaciones, los campos de formulario y los enlaces que tocan una marca.
- En las censuras por búsqueda, cada aparición del término en comentarios, direcciones de enlaces, valores de formulario, marcadores, adjuntos y en las propiedades y los metadatos XMP del documento.

Lo que no hace:

- No borra los metadatos que no mencionó en una búsqueda. Active **Eliminar también los metadatos del documento** para borrar el título, el autor, el asunto y las palabras clave del archivo guardado.
- No altera el original en su dispositivo ni en su biblioteca. Guarde una copia y conserve el original en un lugar seguro.
- Una edición de texto dentro de un área censurada se descarta, y las notas del guardado lo indican.

Use [Corrector](#add-content) solo para tapados cosméticos. El texto bajo un cuadro de corrector sigue estando en el archivo.

## Páginas {#pages}

El panel **Páginas** trabaja sobre miniaturas: arrastre para reordenar, seleccione varias (clic, Mayús o Ctrl/Cmd, pulsación larga en pantallas táctiles), gire, elimine, duplique, inserte una página en blanco (del mismo tamaño, A4, Carta o personalizada), inserte páginas de otro PDF o de una imagen, reemplace una página o extraiga la selección a un PDF nuevo. Eliminar una página también quita sus ediciones en el mismo paso de deshacer.

## Ajustes del documento {#document}

- **Marcadores**: añada desde la página actual, cambie el nombre, arrastre para reordenar y anidar, y elimine.
- **Etiquetas de página** (números romanos, prefijos, etc.) y **metadatos** (título, autor, asunto, palabras clave).
- **Adjuntos**: vea y descargue archivos incrustados, añada archivos y quítelos.

## Encabezado, pie de página, numeración Bates y marca de agua {#page-marks}

Cada uno tiene un cuadro de diálogo con vista previa en vivo y un rango de páginas.

- **Encabezado y pie de página** con texto a la izquierda, al centro y a la derecha. Los marcadores `{page}`, `{pages}`, `{date}` y `{title}` rellenan el número de página, el total de páginas, la fecha de guardado y el título del documento. Opcionalmente, omita la primera página.
- **Numeración Bates** con prefijo, sufijo, número inicial, cantidad de dígitos y una de seis posiciones de esquina o borde.
- **Marca de agua** de texto o imagen: opacidad, rotación, centrada o en mosaico, sobre o bajo el contenido de la página.

Se dibujan en el archivo guardado como contenido de la página. No son anotaciones que se puedan quitar.

## Guardar y exportar {#export}

**Guardar** descarga el PDF editado. El menú junto a él tiene **Guardar en la biblioteca**, **Descargar** e **Imprimir**. Al guardar en la biblioteca desde un archivo que abrió desde Archivos se añade una versión nueva de ese archivo.

Opciones de exportación, aplicadas al guardar:

- **Aplanar** las anotaciones y los campos de formulario en el contenido de la página.
- **Quitar metadatos**.
- **Linealizar** para una visualización web rápida.
- **Proteger con contraseña**: contraseña de apertura, contraseña de propietario y permisos (imprimir, copiar, modificar, anotar, rellenar formularios).
- Para PDF/A, use el [convertidor a PDF/A](/es/tools/pdf/pdfa-convert) sobre el resultado.

Las notas del último guardado (una sustitución de fuente, una coincidencia omitida, una firma que ya no valida) se enumeran a partir del recuento de avisos de la barra de estado.

## PDF escaneados: hacerlos editables {#ocr}

Cuando un PDF es un escaneo, el editor ofrece **Hacer editable**. Elija el idioma del OCR y reconoce el texto y recarga el resultado como el nuevo documento base. Al hacerlo se restablece su historial de deshacer, y el editor se lo advierte antes de empezar. Después, las palabras reconocidas se pueden editar como cualquier otro texto. El OCR necesita el motor de OCR en su servidor, el mismo que usa la herramienta [OCR de PDF](/es/tools/pdf/ocr-pdf).

## Comparar {#compare}

Elija **Comparar con otro PDF** en la barra superior y luego seleccione un segundo PDF de su dispositivo. Permanece en su navegador y nunca se sube, y uno protegido con contraseña pide su contraseña. El documento abierto se compara tal como se abrió, sin sus ediciones sin guardar. Los dos documentos se desplazan y hacen zoom a la vez, uno junto al otro, página por página. **Diferencias** superpone en rojo una diferencia de píxeles, y la lista **Cambios** muestra los cambios de texto palabra por palabra y salta a cada uno. Cuando el número de páginas difiere, las páginas sin equivalente cuentan como cambiadas.

## Borradores y recuperación {#drafts}

Su trabajo se guarda en el IndexedDB del navegador aproximadamente un segundo y medio después de cada cambio: el archivo original, las ediciones y las imágenes que añadió. Si la pestaña se cierra, el navegador falla o la sesión del servidor caduca, la página de inicio de PDF Editor ofrece restaurarlo, y el editor reinicia la sesión por sí solo a partir del original almacenado.

- Los borradores viven solo en este navegador, uno por archivo, y la página de inicio enumera los cinco más recientes.
- Un documento con más de 150 MB entre el original y los archivos añadidos no genera borrador.
- Los certificados y sus contraseñas nunca se escriben en un borrador.
- Si cierra sin guardar, el borrador se elimina.
- Las sesiones del servidor se eliminan al cerrar la pestaña y caducan tras [`PDF_EDITOR_SESSION_TTL_HOURS`](/es/guide/configuration#processing-limits) de inactividad.

Deshacer y rehacer cubren todas las acciones, y el historial se conserva tras los guardados.

## Móvil {#mobile}

En un teléfono, las mismas funciones están tras una barra inferior que abre paneles para herramientas, páginas, paneles y propiedades. Pellizque para hacer zoom y arrastre con dos dedos para desplazarse. Un dedo dibuja cuando hay una herramienta de dibujo activa y desplaza en caso contrario. La selección táctil tiene asas más grandes, y una pulsación larga sobre un objeto abre su menú (copiar, duplicar, eliminar, comentar, orden).

## Atajos de teclado {#shortcuts}

Ctrl es Cmd en un Mac. Los atajos se ignoran mientras escribe en un campo o mientras hay un cuadro de diálogo abierto.

| Atajo | Acción |
|---|---|
| Ctrl+Z | Deshacer |
| Ctrl+Mayús+Z o Ctrl+Y | Rehacer |
| Ctrl+F | Buscar en el documento |
| Ctrl+H (Cmd+Opción+F en un Mac) | Buscar y reemplazar |
| Av Pág, Re Pág | Página siguiente, anterior |
| Inicio, Fin | Primera, última página |
| `+` o `=`, `-` | Acercar, alejar |
| `0` | Ajustar a la página |
| Ctrl+Alt+1 | Tamaño real |
| Ctrl+Alt+2 | Ajustar al ancho |
| Tab, Mayús+Tab | Seleccionar el objeto siguiente, anterior de la página (herramienta Seleccionar) |
| Intro | Editar el objeto seleccionado, como un cuadro de texto |
| Teclas de flecha | Mover la selección 1 punto (10 con Mayús) |
| Supr o Retroceso | Eliminar la selección |
| Ctrl+C, Ctrl+X, Ctrl+V | Copiar, cortar, pegar. Pegar una imagen del portapapeles del sistema la añade como imagen |
| Ctrl+D | Duplicar la selección |
| Ctrl+A | Seleccionar todos los objetos de la página (herramienta Seleccionar) |
| Esc | Borrar la selección, cerrar un menú o cancelar lo que está dibujando |
| Intro (al dibujar una forma o una medición) | Terminar la figura |
| Retroceso (al dibujar) | Quitar el último punto |
| Intro, Supr, Esc (herramienta Formulario) | Editar, eliminar o deseleccionar el campo elegido |
| Mayús al arrastrar | Mantener las proporciones o ajustar la rotación a 15 grados |
| Ctrl al arrastrar | Desactivar el ajuste magnético |
| Alt al arrastrar (herramienta Seleccionar) | Forzar un cuadro de selección en lugar de seleccionar texto |

## Límites y lo que no se admite {#limits}

- **La edición de texto es por fragmentos.** No hay reorganización de párrafos. Las ediciones largas requieren un cuadro de texto nuevo.
- **El JavaScript de los formularios no se ejecuta.** Los campos calculados, la validación y las acciones permanecen en el archivo, pero no se ejecutan. Los valores que escribe se guardan tal cual.
- **Los formularios XFA no se pueden rellenar.** El editor muestra los campos AcroForm del documento cuando los tiene, e indica cuándo solo hay XFA.
- **No se verifica la confianza de las firmas.** El panel Firmas informa solo de la integridad y de las modificaciones, sin comprobaciones de cadena de certificados, de revocación ni de sellado de tiempo, y sin acceso a la red.
- **Algunas funciones del documento no sobreviven a un guardado.** Se descartan el JavaScript a nivel de documento, un `/OpenAction`, los portafolios PDF y las fechas de los adjuntos. Los destinos con nombre se escriben como destinos de página explícitos. Los marcadores, las etiquetas de página, los metadatos, el XMP, el contenido opcional, las preferencias del visor y los archivos incrustados se conservan.
- **PDF etiquetados.** Las etiquetas de estructura pueden dejar de coincidir con las páginas editadas, y las notas del guardado lo indican. La corrección de accesibilidad queda fuera del alcance.
- **El texto insertado usa las fuentes incluidas.** El texto que añade o vuelve a escribir solo puede usar la fuente incrustada original (para los fragmentos existentes) o las fuentes que tiene el servidor: Noto Sans, Serif, Mono y Sans CJK, además de árabe, hebreo, devanagari, bengalí y tailandés, y las estándar Helvetica, Times y Courier. Una fuente que no está instalada se sustituye por la más parecida con un aviso.
- **Los límites** de páginas, objetos, tamaño de los archivos añadidos y sesiones abiertas los define su administrador. Las páginas están limitadas a 2000 de forma predeterminada.
- No se admite la colaboración en tiempo real.

## Notas de autoalojamiento {#self-hosting}

- **Fuentes.** La imagen incluye el conjunto de fuentes Noto que usa el editor, instalado en `/usr/share/fonts`. Si compila su propia imagen, instale Noto Sans, Noto Serif, Noto Sans Mono, las familias CJK y las fuentes de escritura indicadas arriba, o apunte `PDF_EDITOR_FONT_DIRS` a los directorios que las contienen. Las fuentes que faltan se sustituyen por fuentes estándar con un aviso, y no hacen fallar un guardado.
- **Firma.** La firma con certificado y la validación de firmas se ejecutan en el entorno Python del servidor, que viene en la imagen.
- **OCR.** Hacer editable usa el mismo motor de OCR que las herramientas de OCR.
- **Límites y sesiones.** Las variables `PDF_EDITOR_*` de [Configuración](/es/guide/configuration#processing-limits) fijan los límites de páginas, objetos, archivos añadidos y documento de edición, cuántas sesiones puede mantener abiertas un usuario, cuánto dura una sesión inactiva y dónde se buscan las fuentes.
- **Permisos.** El editor está tras las mismas reglas de acceso a herramientas que las demás herramientas de PDF, así que un rol sin acceso a la herramienta PDF Editor no puede abrir ni guardar.
- **Almacenamiento.** Las sesiones y sus archivos añadidos viven en el almacenamiento de objetos configurado y la limpieza periódica los elimina cuando caducan.
