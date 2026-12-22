---
description: "Combine vários arquivos de texto, Markdown ou e-mail em um só, na ordem que você escolher."
i18n_source_hash: 8d6dfe233283
i18n_provenance: machine
i18n_output_hash: 855ae5b7b05f
i18n_hash_version: 2
---

# Mesclar arquivos de texto {#merge-text}

Combine vários arquivos de texto, Markdown ou e-mail em um único arquivo. Os arquivos são unidos na ordem em que são enviados, então reordene-os na lista antes de executar se a ordem importar.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/files/merge-text`

Aceita dados de formulário multipart com dois ou mais arquivos de texto e uma string JSON `settings` opcional.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Padrão | Descrição |
|-----------|------|---------|-------------|
| `separator` | string | `"blank-line"` | O que fica entre os arquivos: `"blank-line"`, `"rule"` (uma linha `---`) ou `"filename-heading"` (o nome de cada arquivo como título) |

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/merge-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@chapter-1.md" \
  -F "file=@chapter-2.md" \
  -F 'settings={"separator":"filename-heading"}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/merged.md",
  "originalSize": 8200,
  "processedSize": 8240
}
```

## Observações {#notes}

- Aceita arquivos `.txt`, `.md`, `.markdown`, `.csv`, `.log` e `.eml`, entre 2 e 50 por solicitação.
- Cada arquivo de texto deve ser texto UTF-8. Um arquivo binário ou que não seja UTF-8 é rejeitado e o nome dele aparece no erro.
- Cada arquivo `.eml` é achatado antes da junção: um bloco curto de `From`, `To`, `Date` e `Subject` apenas com os cabeçalhos que a mensagem traz, uma linha `Attachments` com os nomes dos anexos quando houver, e depois o corpo da mensagem. O conteúdo dos anexos não é incluído.
- A parte `text/plain` de um e-mail tem prioridade; uma mensagem só com HTML é convertida em texto legível. Um arquivo `.eml` que não pode ser lido é rejeitado e o nome dele aparece no erro.
- Quando todas as entradas têm a mesma extensão, a saída a mantém (`merged.md`, `merged.log`). Entradas mistas, e qualquer envio que inclua um `.eml`, produzem `merged.txt`.
- Com `filename-heading`, a saída Markdown usa títulos `# name.md`; a saída em texto simples usa linhas marcadoras `==> name.txt <==`.
- As linhas em branco no final de cada arquivo são removidas para que o separador fique limpo entre os documentos. Uma marca de ordem de bytes no início é descartada.
- Arquivos CSV são unidos como texto simples. Use [Mesclar CSVs](./merge-csvs) para combinar tabelas com uma única linha de cabeçalho.
