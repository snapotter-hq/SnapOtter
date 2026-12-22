---
description: "Preencha os campos de formulário de um PDF e achate o resultado."
i18n_source_hash: 09c02da16165
i18n_provenance: machine
i18n_output_hash: eba727cc59da
i18n_hash_version: 2
---

# Preencher formulário PDF {#fill-pdf-form}

Digite valores nos campos AcroForm de um PDF e, por padrão, grave-os na página para que o download não seja mais um formulário editável.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Aceita dados de formulário multipart com um arquivo PDF e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| fields | object | Não | `{}` | Nome do campo para valor. As chaves são os nomes dos campos AcroForm do formulário, com até 500 caracteres cada, e o mapa contém no máximo 200 entradas. |
| flatten | boolean | Não | `true` | Grava os widgets preenchidos no conteúdo da página. Defina como `false` para manter o formulário editável. |

### Tipos de campo {#field-values}

| Tipo de campo | Valor |
|------------|-------|
| Texto e texto multilinha | string, com até 20.000 caracteres |
| Caixa de seleção | booleano (`true` a marca) |
| Grupo de botões de opção | string que nomeia a opção escolhida, como `"Yes"` |
| Caixa de combinação | string que nomeia a opção escolhida |
| Caixa de listagem | string, ou uma matriz de strings para uma lista de seleção múltipla (até 100 valores, cada um com até 2.000 caracteres) |

Os nomes vêm do próprio PDF. Um nome compartilhado por vários widgets trata o grupo inteiro: um grupo de botões de opção aceita a opção cujo estado ativo você nomear, e um campo repetido em várias páginas é preenchido em todas elas. Um campo que o documento marca como somente leitura é deixado intacto e listado em `readOnly`. Um nome solicitado para o qual o documento não tem widget é listado em `unmatched`. Campos de assinatura não podem ser preenchidos, então um nome de assinatura solicitado é ignorado e relatado como não correspondido.

O aplicativo web lê os mesmos nomes quando você envia um PDF: ele mostra todos os campos, deixa os somente leitura desativados, pula as assinaturas e envia os valores editáveis como `fields`.

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notas {#notes}

- Formato de entrada aceito: `.pdf`.
- Esta é uma ferramenta rápida (síncrona) que retorna o resultado diretamente.
- `flatten` é `true` por padrão. Os valores gravados permanecem visíveis como texto estático e a saída não tem campos interativos. Com `flatten: false`, os valores permanecem editáveis em um leitor de PDF.
- `filled` conta os nomes de campo definidos pela solicitação. `unmatched` e `readOnly` listam os nomes solicitados que não foram gravados.
- Formulários XFA são um formato diferente e não podem ser preenchidos aqui; a solicitação falha com `XFA_FORM_UNSUPPORTED`.
- Um PDF sem campos preenchíveis, incluindo uma digitalização sem camada de texto, falha com `NO_FORM_FIELDS`.
- O preenchimento requer PyMuPDF. Quando ele não está instalado, a solicitação falha com `ENGINE_UNAVAILABLE` (503).
