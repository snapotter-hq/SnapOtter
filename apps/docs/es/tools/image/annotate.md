---
description: "Dibuja flechas, formas, textos, resaltados y regiones borrosas sobre una imagen."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: a451715c4db9
i18n_hash_version: 2
---

# Anotar imagen {#annotate}

Marca una imagen con flechas, rectángulos, círculos, líneas, texto, trazos a mano alzada, resaltados y regiones borrosas. Se abre directamente sobre un lienzo de dibujo, con una flecha roja como opción predeterminada, así que puedes anotar una captura de pantalla en pocos segundos.

## Usar el lienzo {#using-the-canvas}

Sube una imagen, elige una herramienta y arrastra sobre la imagen para dibujar. El lienzo reutiliza el área de dibujo del editor de imágenes, por lo que los objetos siguen siendo editables hasta que los apliques.

| Herramienta | Atajo | Qué dibuja |
|------|----------|---------------|
| Flecha | `A` | Una flecha desde donde presionas hasta donde sueltas |
| Rectángulo | `R` | Un rectángulo |
| Círculo | `O` o `E` | Una elipse. Mantén Shift para un círculo perfecto |
| Línea | `L` | Una línea recta. Mantén Shift para ajustarla a una recta |
| Texto | `T` | Haz clic y escribe |
| Dibujar | `D` | Un trazo a mano alzada |
| Resaltar | `H` | Un trazo translúcido de marcador |
| Desenfocar | `B` | Una región desenfocada, para ocultar datos sensibles |
| Seleccionar | `V` | Selecciona, mueve y redimensiona los objetos colocados |

Deshacer es `Ctrl+Z` (`Cmd+Z` en macOS) y rehacer es `Ctrl+Shift+Z` o `Ctrl+Y`. `Delete` o `Backspace` elimina los objetos seleccionados. Los atajos se ignoran mientras escribes en un campo de texto.

### Controles del panel {#panel-controls}

- **Color:** una fila de muestras y un selector de color personalizado. El valor predeterminado es rojo (`#EF4444`).
- **Relleno de forma:** `Outline`, `Tint` o `Solid`, para rectángulos y círculos.
- **Grosor del trazo:** el grosor de la línea. El valor predeterminado es 4 px.
- **Tamaño de fuente:** para la herramienta Texto.
- **Tamaño del desenfoque** e **Intensidad del desenfoque:** para la herramienta Desenfocar.
- **Deshacer**, **Rehacer**, **Eliminar selección**, **Borrar todo** y **Ajustar a la vista**.
- **Formato de salida:** `Same as original`, PNG, JPEG, WebP, AVIF o TIFF, con un control deslizante de **Calidad** para los formatos con pérdida.

**Aplicar anotaciones** permanece desactivado hasta que hayas dibujado al menos una anotación.

### Después de aplicar {#after-you-apply}

El servidor renderiza las anotaciones sobre tu imagen original a su resolución completa, y el resultado se abre en una comparación de antes y después. Haz clic en **Ajustar configuración** para volver al lienzo con tus objetos en su sitio, cámbialos y aplica de nuevo. Al salir de la herramienta, el lienzo se borra.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Acepta datos de formulario multipart con una imagen `file` y un campo `settings` en JSON. Puedes enviar una parte `file` más: un PNG transparente que se compone sobre la imagen (consulta [Modo de superposición](#overlay-mode)).

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Valor predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| annotations | array | No | `[]` | Hasta 200 elementos de anotación, dibujados en orden (consulta más abajo) |
| format | string | No | `"auto"` | `auto` conserva el formato de entrada. En otro caso, `png`, `jpeg`, `jpg`, `webp`, `avif` o `tiff` |
| quality | number | No | `95` | Calidad de salida para formatos con pérdida (1 a 100) |

### Elementos de anotación {#annotation-items}

Las coordenadas y los tamaños están en píxeles de la imagen de origen.

| Campo | Tipo | Valor predeterminado | Descripción |
|-------|------|---------|-------------|
| type | string | - | Obligatorio. `arrow`, `rect`, `ellipse`, `line`, `text` o `blur` |
| x, y | number | `0` | Esquina superior izquierda (punto de inicio para `arrow` y `line`; origen del texto para `text`). De 0 a 50000 |
| width, height | number | `100` | Tamaño de la forma o de la región desenfocada. De 1 a 50000 |
| x2, y2 | number | - | Punto final para `arrow` y `line`. Si se omite, el final es `x + width`, `y` |
| points | number[] | - | Lista plana de coordenadas. Para `arrow` y `line`, los primeros cuatro valores (`x1, y1, x2, y2`) sustituyen a los demás campos de posición. Hasta 2000 valores |
| text | string | - | Texto de un elemento `text`, hasta 1000 caracteres |
| color | string | `"#EF4444"` | Color del trazo, la flecha o el texto en formato hexadecimal (`#RRGGBB`) |
| fill | string | - | Color de relleno para `rect` y `ellipse`. Si se omite, la forma solo tiene contorno. En las flechas, colorea solo la punta |
| strokeWidth | number | `4` | Grosor de la línea (1 a 100) |
| fontSize | number | `28` | Tamaño del texto en píxeles (8 a 300) |
| opacity | number | `1` | De `0.05` a `1` |
| blurSigma | number | `12` | Intensidad del desenfoque para elementos `blur` (1 a 100) |

## Ejemplo de solicitud {#example-request}

Una flecha, una región enmarcada y un pie de texto:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Desenfocar una región, como una dirección de correo electrónico:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Modo de superposición {#overlay-mode}

Envía una segunda parte `file` con un PNG transparente para componer tu propia capa de dibujo sobre la imagen. La superposición se estira al tamaño de la imagen, por lo que debe coincidir con su relación de aspecto. Así es como el lienzo web envía su dibujo. Puedes combinarlo con `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Notas {#notes}

- Los elementos se dibujan en el orden indicado: primero se aplican las regiones desenfocadas sobre los píxeles originales y después se dibujan encima los demás elementos. Un desenfoque nunca suaviza una flecha ni un texto colocado sobre él.
- Las entradas GIF animado, WebP y APNG conservan todos sus fotogramas, y cada fotograma recibe las mismas anotaciones.
- El texto usa la fuente sans-serif predeterminada del servidor y se ajusta en el borde derecho de la imagen. El texto que se renderizaría demasiado grande se rechaza con un 400. Usa un tamaño de fuente menor o un texto más corto.
- El desenfoque es destructivo en el archivo de salida: los píxeles cubiertos no se pueden recuperar a partir del resultado.
- Con `format` establecido en `auto`, la salida coincide con el formato de entrada. Las entradas HEIC, RAW, PSD y SVG se decodifican antes de procesarse.
