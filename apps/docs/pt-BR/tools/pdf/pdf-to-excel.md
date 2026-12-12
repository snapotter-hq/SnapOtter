---
description: "Extraia as tabelas de um PDF para uma pasta de trabalho do Excel ou arquivos CSV."
i18n_source_hash: 1f892d38c233
i18n_provenance: machine
i18n_output_hash: ff4633fe9fb1
i18n_hash_version: 2
---

# PDF para Excel {#pdf-to-excel}

Traga as tabelas de um PDF para uma planilha. Por padrão, cada tabela detectada vira uma aba própria em uma pasta de trabalho `.xlsx`, nomeada conforme a página de origem (por exemplo, `Page 3 Table 1`).

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/pdf/pdf-to-excel`

Aceita dados de formulário multipart com um arquivo PDF e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Padrão | Descrição |
| --- | --- | --- | --- |
| `mode` | `tables` \| `text` | `tables` | `tables` extrai apenas as tabelas detectadas. `text` grava uma aba por página com uma linha por linha de texto. |
| `output` | `xlsx` \| `csv` | `xlsx` | `xlsx` retorna uma pasta de trabalho com uma aba por tabela ou página. `csv` retorna um único `.csv` quando há uma aba, e um `.zip` com um arquivo por aba caso contrário. |
| `pages` | string | todas as páginas | Páginas a ler, na mesma sintaxe das outras ferramentas de página: `1-3, 5, 8-10`. `z` é a última página. |

## Exemplo de requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/pdf-to-excel \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@statement.pdf" \
  -F 'settings={"mode":"tables","output":"xlsx","pages":"1-5"}'
```

## Exemplo de resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/statement.xlsx",
  "originalSize": 480000,
  "processedSize": 9200,
  "sheets": 3,
  "pages": 5,
  "tables": 3
}
```

## Observações {#notes}

- Formato de entrada aceito: `.pdf`.
- É uma ferramenta de longa duração: um único arquivo retorna `202` com um `jobId`, e o progresso vem de `/api/v1/jobs/{jobId}/progress`.
- A detecção de tabelas lê as linhas que o PDF desenha ao redor das células. Uma tabela separada apenas por espaços pode voltar com células unidas ou divididas, ou não voltar; o modo `text` é a alternativa honesta para essas páginas. O OCR não faz parte desta ferramenta, então uma página digitalizada precisa passar antes pelo [PDF OCR](./ocr-pdf).
- As células são gravadas como texto, para que zeros à esquerda e números de conta longos sobrevivam. O Excel pode oferecer converter células que parecem números depois de abrir o arquivo.
- Na saída `csv`, uma célula que começa com `=`, `+`, `-` ou `@` é escrita com um apóstrofo na frente, para que o Excel e o LibreOffice a mostrem como texto em vez de executá-la como fórmula. Números simples como `-3` ficam como estão. A saída `xlsx` já guarda cada célula como texto.
- Só viram abas as páginas com camada de texto e tabelas detectadas. Quando toda página é digitalizada, a requisição falha com um 422 `NO_TEXT_LAYER` que oferece OCR; quando as páginas têm texto mas nenhuma tabela com linhas, falha com um 422 que cita o modo `text`. Páginas ignoradas em um documento misto são contadas no campo `scannedPages`.
- Os campos `sheets`, `tables` e `pages` da resposta dizem quanto foi extraído.
