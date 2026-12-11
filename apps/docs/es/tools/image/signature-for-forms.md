---
description: "Recorta una firma hasta su trazo, fija el recuadro exacto en píxeles y mantenla por debajo de un límite en KB."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: f58bd89c0228
i18n_hash_version: 2
---

# Firma para formularios {#signature-for-forms}

Convierte una foto o un escaneo de una firma en una imagen limpia y del tamaño correcto para un formulario en línea. La herramienta umbraliza el escaneo en tinta y papel, recorta el margen vacío, ajusta la tinta dentro de un recuadro que eliges y comprime el resultado por debajo de un límite de tamaño.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Acepta datos de formulario multipart con un archivo de imagen y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| width | integer | No | `140` | Ancho del recuadro de la firma en píxeles |
| height | integer | No | `60` | Alto del recuadro de la firma en píxeles |
| background | string | No | `"white"` | `white` mantiene un fondo blanco opaco; `transparent` conserva solo la tinta y fuerza la salida en PNG |
| format | string | No | `"png"` | `png` o `jpeg`. Un fondo transparente siempre devuelve PNG |
| maxSizeKb | number | No | `10` | Tamaño máximo de archivo que la herramienta puede devolver, en KB (1 KB = 1000 bytes), hasta 10240 |
| threshold | integer | No | `180` | Punto de corte de 1 a 254. Los píxeles más oscuros que este valor cuentan como tinta |

### Qué hace la herramienta {#what-the-tool-does}

- Aplana la transparencia sobre blanco, convierte la imagen a escala de grises y la umbraliza en `threshold`.
- Encuentra el recuadro de la tinta y recorta el papel que la rodea.
- Ajusta la tinta recortada dentro del recuadro de `width` x `height` sin estirarla, de modo que se conserva la relación de aspecto. El resto del recuadro queda blanco o transparente.
- Comprime el resultado por debajo de `maxSizeKb` sin reducir el recuadro.

## Ejemplo de solicitud {#example-request}

Un PNG transparente en un recuadro de 140 x 60, por debajo de 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` indica el recuadro de la tinta antes de ajustarla a la salida.
- `formatChanged` es `true` cuando una solicitud de JPEG se cambió a PNG por un fondo transparente.

## Notas {#notes}

- Si ningún píxel es lo bastante oscuro en `threshold`, la solicitud falla con `NO_SIGNATURE_INK`. Sube el umbral o carga un escaneo más oscuro.
- Si el recuadro no puede quedar por debajo de `maxSizeKb` sin reducirse, la solicitud falla con `TARGET_SIZE_UNREACHABLE`. Aumenta `maxSizeKb` o usa un recuadro más pequeño.
- Una solicitud `jpeg` con `background: "transparent"` devuelve PNG y establece `formatChanged` en `true`.
