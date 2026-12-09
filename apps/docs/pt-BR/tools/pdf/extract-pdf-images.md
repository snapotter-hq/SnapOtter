---
description: "Extraia as imagens que um PDF incorpora na resolução original."
i18n_source_hash: 693018f3567b
i18n_provenance: machine
i18n_output_hash: ea4cc48a8cb9
i18n_hash_version: 2
---

# Extrair imagens do PDF {#extract-pdf-images}

Tire os objetos de imagem guardados dentro de um PDF como arquivos de imagem separados, na resolução em que o editor os incorporou. É diferente de [PDF para imagem](/pt-BR/tools/pdf/pdf-to-image): aquela ferramenta rasteriza páginas inteiras no DPI que você escolher, enquanto esta devolve as imagens originais e deixa o layout da página de lado.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/pdf/extract-pdf-images`

Aceita dados de formulário multipart com um arquivo PDF e um campo JSON `settings` opcional.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| pages | string | Não | `"all"` | Páginas a ler: `all` ou uma lista como `1-3, 5, 8-10` |
| minSize | integer | Não | `0` | Ignora imagens mais estreitas ou mais baixas que esta quantidade de pixels (0-16383). 0 mantém todos os tamanhos |
| format | string | Não | `"original"` | `original` mantém os bytes gravados no PDF. `png` ou `jpg` recodifica cada imagem |

## Exemplo de requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/extract-pdf-images \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.pdf" \
  -F 'settings={"minSize": 64}'
```

## Exemplo de resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report_images.zip",
  "originalSize": 2400000,
  "processedSize": 810000,
  "count": 3,
  "pages": 4,
  "format": "original",
  "images": [
    { "page": 1, "name": "page-1-img-1.jpg", "width": 1600, "height": 1200, "size": 420000, "ext": "jpg" }
  ],
  "skippedSmall": 2,
  "skippedLarge": 0,
  "duplicates": 1
}
```

## Observações {#notes}

- Uma imagem costuma ser vários objetos de imagem no arquivo, porque uma máscara suave (transparência) é um segundo objeto. As máscaras são mescladas no canal alfa da imagem, então cada imagem visível sai uma vez.
- Uma imagem colocada em mais de uma página é extraída uma vez. `duplicates` conta as repetições ignoradas.
- `original` mantém os bytes do editor quando eles servem sozinhos. Fluxos CMYK, cor indexada, máscaras suaves e formatos de fluxo que um visualizador não abre são decodificados e gravados como PNG.
- A saída é um ZIP quando mais de uma imagem é extraída. Uma única imagem volta como aquele arquivo de imagem.
- Cada imagem tem limite de 100 megapixels, e uma execução para em 1000 imagens ou 512 MB de dados de imagem.
- Esta ferramenta precisa do PyMuPDF na imagem do servidor. Ele vem na imagem oficial, e a API responde `503 ENGINE_UNAVAILABLE` quando uma compilação própria o deixa de fora.
