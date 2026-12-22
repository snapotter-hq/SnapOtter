---
description: "Remova a proteção de planilha e pasta de trabalho de arquivos do Office, ou descriptografe um arquivo com uma senha conhecida."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 617232804712
i18n_hash_version: 2
---

# Desbloquear arquivo do Office {#unlock-office}

Remova a proteção de planilha e pasta de trabalho de um arquivo do Excel, ou descriptografe um arquivo .xlsx, .docx ou .pptx quando souber a senha.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Aceita dados de formulário multipart com um arquivo do Office e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| password | string | Não | - | Senha para descriptografar um arquivo criptografado (1 a 256 caracteres) |

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notas {#notes}

- A proteção de planilha e pasta de trabalho não é criptografia. Deixe a senha em branco para removê-la sem senha.
- Para um arquivo criptografado com senha de abertura, informe essa senha no campo de configurações.
- Apenas os elementos de proteção são removidos. Valores, fórmulas, estilos e relações permanecem iguais.
- Uma senha errada retorna um erro 400 e nenhum arquivo de saída.
- Arquivos .xls, .doc e .ppt antigos usam outro formato binário e não são compatíveis.
