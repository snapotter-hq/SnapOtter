---
description: "Edite um PDF no navegador ou pela API: altere texto, anote, preencha formulários, assine, oculte conteúdo e reorganize páginas."
i18n_source_hash: 0d4cfb7c3b69
i18n_provenance: machine
i18n_output_hash: 8615b9d710f8
i18n_hash_version: 2
---

# PDF Editor {#edit-pdf}

Um editor de PDF completo. No aplicativo web, ele abre em `/pdf-editor` e cobre a edição de texto existente, a adição de texto e imagens, anotações e comentários, preenchimento e criação de formulários, assinaturas visuais e por certificado, redação (ocultação permanente), gerenciamento de páginas, marcadores, metadados, cabeçalhos, rodapés, numeração Bates, marcas d'água, opções de exportação e a comparação de dois PDFs. Consulte o [guia do PDF Editor](/pt-BR/guide/pdf-editor) para ver todos os recursos, os atalhos de teclado e os limites.

Cada salvamento é montado no servidor a partir de um documento de edição, então o PDF baixado nunca vem do navegador.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/pdf/edit-pdf`

Aceita dados de formulário multipart. Esta é uma rota personalizada: as edições vão em um campo JSON `ops` em vez do campo padrão `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| ops | string JSON ou parte de arquivo | Sim | - | O documento de edição (versão 1). Envie como parte de arquivo quando passar de 1 MB |
| sessionId | string | Um entre `sessionId` ou `file` | - | Uma sessão do editor criada com `POST /api/v1/tools/pdf/edit-pdf/session` |
| file | arquivo | Um entre `sessionId` ou `file` | - | Um PDF para uma edição pontual, sem sessão. Edições que precisam de imagens, PDFs ou certificados adicionados exigem uma sessão |
| password | string | Não | - | Senha de abertura de um `file` criptografado |
| clientJobId | string | Não | - | ID opcional para acompanhar o progresso via SSE |
| fileId | string | Não | - | ID opcional da biblioteca de arquivos para salvar o resultado editado |
| saveMode | string | Não | - | `new` ou `overwrite`, usado com `fileId` |

As rotas de sessão, o esquema completo do documento de edição e um exemplo estão na [referência da API REST](/pt-BR/api/rest#pdf-editor).

## Exemplo de requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/edit-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'ops={"version":1,"pages":[{"id":"p1","kind":"source","source":"base","index":0,"rotate":0}],"objects":[],"document":{},"export":{}}'
```

## Exemplo de resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 251000,
  "warnings": [],
  "replaceSkipped": 0,
  "readOnlyFilled": []
}
```

Um salvamento que não termina dentro da janela de espera síncrona retorna `202` com um `jobId` e `progressUrl`. Conecte-se a `/api/v1/jobs/<jobId>/progress` e leia os mesmos campos no resultado de conclusão.

## Observações {#notes}

- Formato de entrada aceito: `.pdf`.
- `warnings` lista o que o salvamento não conseguiu fazer com exatidão, como a substituição de uma fonte ou uma assinatura digital existente que as edições invalidam. Cada item tem um `code`, o `objectId` a que se refere e uma mensagem.
- Os limites (páginas, objetos, tamanho do documento de edição, arquivos adicionados, sessões abertas) vêm das variáveis `PDF_EDITOR_*` em [Configuração](/pt-BR/guide/configuration#processing-limits).
