---
description: "Converta um documento Word em Markdown, com as imagens guardadas numa pasta media."
i18n_source_hash: 5914acfdd8cd
i18n_provenance: human
i18n_output_hash: 061f8fafa1df
i18n_hash_version: 2
---

# Word para Markdown {#word-to-markdown}

Transforme um documento Word (DOCX) em Markdown para guardar numa wiki, num site de documentação ou num repositório Git.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/files/docx-to-markdown`

Aceita dados de formulário multipart com um arquivo `.docx`.

## Parâmetros {#parameters}

Esta ferramenta não tem parâmetros configuráveis. Envie um documento Word e receba Markdown.

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/docx-to-markdown \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@report.docx"
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/report.zip",
  "originalSize": 240000,
  "processedSize": 118000
}
```

## O que você recebe {#what-you-get-back}

Um documento sem imagens volta como um único arquivo `.md`. Um documento com imagens volta como um `.zip` com `<name>.md` e uma pasta `media/`. Os links das imagens no Markdown são relativos, então mantenha a pasta ao lado do arquivo.

Títulos, listas, negrito, itálico, links, blocos de código e tabelas viram Markdown. A conversão roda no servidor no Pandoc.

## Notas {#notes}

- Formato de entrada aceito: `.docx`.
- Um DOCX corrompido ou ilegível é recusado com `400` e o código `DOCUMENT_UNREADABLE` em vez de devolver um arquivo vazio.
- Para o caminho de volta, [Markdown para Word](./markdown-to-docx) lê arquivos `.md`.
- [PDF para Markdown](../pdf/pdf-to-markdown) faz o mesmo para PDFs.
