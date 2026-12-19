---
description: "Genera un texto alternativo de una frase para una imagen con un modelo BLIP local."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: 65b343ec30b9
i18n_hash_version: 2
---

# Texto alternativo con IA {#ai-alt-text}

Describe una imagen en una frase que puedas pegar en un atributo `alt`. La descripción se ejecuta en tu servidor con un modelo local Salesforce BLIP, así que la imagen nunca sale de tu red.

## Endpoint de la API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Acepta datos de formulario multipart con una imagen y una cadena JSON `settings` opcional.

## Parámetros {#parameters}

| Ajuste | Valores | Predeterminado | Efecto |
|--------|---------|----------------|--------|
| `length` | `short`, `medium`, `detailed` | `short` | Limita el texto a unos 80, 140 o 220 caracteres. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutro da una descripción sencilla. Descriptivo pide una escena más completa. |

## Ejemplo de solicitud {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## Qué obtienes {#what-you-get-back}

El resultado es un archivo `.txt` de texto plano con la descripción. El resultado del trabajo también incluye los campos `caption`, `length`, `style` y `truncated`.

## Notas {#notes}

- Las descripciones las genera un modelo. Revísalas y edítalas antes de publicarlas.
- Requiere el paquete `blip-image-captioning`. Sin él, la ruta responde `409 FEATURE_NOT_INSTALLED`.
- La primera solicitud carga el modelo y puede tardar más.
- Las imágenes animadas se describen desde su primer fotograma.
