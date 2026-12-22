---
description: "Crea gráficos de barras, líneas o circulares a partir de datos CSV o JSON."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: c90dec70235c
i18n_hash_version: 2
---

# Creador de gráficos {#chart-maker}

Crea gráficos de barras, líneas o circulares a partir de datos CSV o JSON. Devuelve una imagen PNG del gráfico renderizado.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Acepta datos de formulario multipart con un archivo CSV o JSON y un campo JSON `settings`.

## Parámetros {#parameters}

| Parámetro | Tipo | Obligatorio | Predeterminado | Descripción |
|-----------|------|----------|---------|-------------|
| kind | string | No | `"bar"` | Tipo de gráfico: `bar`, `line`, `pie` |
| title | string | No | - | Título del gráfico (máximo 120 caracteres) |
| width | integer | No | `960` | Ancho del gráfico en píxeles (320-2048) |
| height | integer | No | `540` | Alto del gráfico en píxeles (240-1536) |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Ejemplo de respuesta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Notas {#notes}

- Sube un archivo `.csv` o `.json`. El formato de datos se lee del contenido del archivo, así que un archivo CSV llamado `.json` se sigue procesando.
- La columna de valores es la columna más a la derecha que contiene números en más de la mitad de sus filas. Una columna más a la derecha con valores negativos se omite, ya que los valores del gráfico no pueden ser negativos.
- La columna de etiquetas es la columna más a la izquierda que no contiene números en más de la mitad de sus filas.
- Cuando todas las columnas son numéricas, la primera columna se usa para etiquetas y la última para valores.
- Una sola columna de números se grafica con las filas numeradas 1, 2, 3.
- La primera fila se trata como encabezado cuando ninguna de sus celdas es un número.
- La entrada JSON puede ser un arreglo de objetos (`label` y `value` si están presentes; de lo contrario, las columnas se detectan como en CSV), un objeto de nombre a número, o un arreglo envuelto en una propiedad, como `{"data": [...]}`.
- Los números escritos para mostrarse, como `"1,200"` y `$40`, se leen como números.
- Hasta 100 puntos de datos por defecto, ampliable con `MAX_CHART_DATA_POINTS` (0 quita el límite). Todos los valores deben ser cero o mayores.
- La salida siempre es una imagen PNG, independientemente del formato de entrada.
