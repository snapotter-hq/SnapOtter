---
description: "Coloca un diseño sobre una plantilla de teléfono, portátil, póster, taza o camiseta con una deformación de perspectiva, o sobre su propia imagen de plantilla."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: df00348a46ec
i18n_hash_version: 2
---

# Generador de mockups {#mockup-generator}

Coloque un diseño sobre una plantilla de producto. El diseño se deforma sobre la pantalla o el área de impresión de la plantilla con una transformación de perspectiva y después se compone con una sombra y un fondo opcionales. Las plantillas integradas incluyen teléfonos, tabletas, portátiles, un monitor, pósteres, una taza y una camiseta. El modo personalizado admite su propia imagen de plantilla y las cuatro esquinas del área de impresión.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Acepta datos de formulario multipart con un archivo de imagen (el diseño) y un campo JSON `settings`. En modo personalizado, envíe dos archivos de imagen: primero el diseño y después su imagen de plantilla.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|-----------|-----------|-----------|-----------|
| template | string | No | `"iphone"` | Id de plantilla integrada, o `"custom"` |
| customCorners | array | No | rectángulo con sangría del 10 % | Cuatro puntos `{x, y}`, cada uno de 0 a 1, como fracciones de la imagen de plantilla, en sentido horario desde la esquina superior izquierda. Solo en modo personalizado |
| fit | string | No | `"cover"` | Cómo llena el diseño el área de impresión: `cover`, `contain` o `stretch` |
| backgroundType | string | No | `"transparent"` | `transparent`, `solid`, `linear-gradient` o `radial-gradient` |
| backgroundColor | string | No | `"#f3f4f6"` | Color hexadecimal del fondo sólido |
| gradientStops | array | No | degradado morado | Dos o más paradas `{color, position}` (posición 0-100) |
| gradientAngle | number | No | `135` | Ángulo del degradado lineal (0-360) |
| padding | integer | No | `0` | Espacio alrededor del mockup en píxeles (0-256) |
| shadowPreset | string | No | `"none"` | `none`, `subtle`, `medium` o `dramatic` |
| outputFormat | string | No | `"png"` | `png`, `jpeg` o `webp` |

Ids de plantillas integradas: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Plantilla personalizada:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Notas {#notes}

- `designCorners` indica la posición en píxeles de las cuatro esquinas del diseño en la salida (superior izquierda, superior derecha, inferior derecha, inferior izquierda), una vez aplicados el relleno y la sombra.
- Las cuatro esquinas personalizadas deben formar una figura convexa en ese orden. Una figura en forma de pajarita o cóncava se rechaza con un 400.
- Las plantillas de taza y camiseta usan un área de impresión plana con sombreado ligero. El diseño no se curva siguiendo la forma de la taza.
- Con `contain`, cualquier parte sin cubrir de la pantalla de un dispositivo permanece en negro y cualquier parte sin cubrir de un área de impresión muestra el producto.
- El tamaño de salida sigue la plantilla (o su imagen de plantilla) más el relleno y la sombra, y está sujeto a los mismos límites de salida que Redimensionar.
