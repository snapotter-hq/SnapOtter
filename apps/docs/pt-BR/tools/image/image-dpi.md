---
description: "Defina ou verifique a resolução de impressão (DPI) de uma imagem."
i18n_source_hash: 4c0dd13b499a
i18n_provenance: machine
i18n_output_hash: 13b7b72dc6f9
i18n_hash_version: 2
---

# Definir DPI da Imagem {#image-dpi}

Defina a resolução de impressão armazenada em uma imagem ou reamostre seus pixels para que ela mantenha o mesmo tamanho físico em uma nova resolução. A resposta também informa a densidade que o arquivo tinha antes da alteração.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/image-dpi`

Aceita dados de formulário multipart com um arquivo de imagem e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| dpi | integer | Não | `300` | Resolução de impressão em pontos por polegada (1-2400) |
| mode | string | Não | `"metadataOnly"` | `metadataOnly` altera apenas a tag; `resample` escala os pixels para que o tamanho de impressão continue o mesmo |

### Modos {#modes}

- `metadataOnly` grava uma nova tag de densidade e não mexe em nenhum pixel. O tamanho de impressão muda, a contagem de pixels não.
- `resample` escala os pixels para manter o tamanho físico na nova resolução. Se a entrada não tem densidade, não há tamanho físico a preservar, então a ferramenta grava a tag sem reamostrar.

Um JPEG de 3000 x 2000 com tag de 72 DPI é impresso em 41,7 x 27,8 polegadas. Reamostrá-lo para 300 DPI exigiria 12.500 x 8.333 pixels, acima do limite de 67.108.864 pixels, então a direção útil é para baixo. Reamostrar esse arquivo para 36 DPI resulta em 1.500 x 1.000 pixels e mantém o mesmo tamanho de impressão.

PNG, JPEG e TIFF armazenam uma densidade. WebP, GIF, AVIF e JXL descartam o valor silenciosamente, então a ferramenta os recusa com `DPI_UNSUPPORTED_FORMAT`.

Um TIFF de várias páginas mantém todas as páginas no modo `metadataOnly`. `resample` é recusado para uma pilha de páginas porque a tag de densidade é global, e a requisição falha com `INVALID_SETTINGS`.

Um APNG animado é recusado porque alterar sua densidade reduziria a animação a um único quadro. Converta-o primeiro em um PNG estático.

## Exemplo de Requisição {#example-request}

Defina a tag como 300 DPI sem tocar nos pixels:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/image-dpi \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"dpi": 300, "mode": "metadataOnly"}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2460000,
  "inputDpi": 72,
  "dpi": 300,
  "resampled": false,
  "width": 3000,
  "height": 2000,
  "sourceWidth": 3000,
  "sourceHeight": 2000
}
```

- `inputDpi` é `null` quando a entrada não tinha densidade.
- `resampled` é `true` somente quando `mode` era `resample` e os pixels foram escalados.

## Notas {#notes}

- `metadataOnly` é o padrão seguro: ele nunca altera pixels e nunca recomprime a imagem.
- A reamostragem também respeita o limite de 16.383 pixels por lado e o limite de pixels da saída, e falha com `RESULT_TOO_LARGE` quando a imagem escalada ultrapassaria qualquer um deles.
- A densidade máxima é 2400 DPI.
- A saída mantém o formato da entrada.
