---
description: "Remova permanentemente texto, ou qualquer área desenhada, de um PDF (redação verdadeira verificada)."
i18n_source_hash: 786c1fd9f36e
i18n_provenance: machine
i18n_output_hash: 72aa964477cb
i18n_hash_version: 2
---

# Tarjar PDF {#redact-pdf}

Remova permanentemente texto especificado, ou qualquer região de uma página que você marcar, de um PDF usando redação verdadeira verificada. O conteúdo redigido é completamente removido do arquivo, não apenas coberto com uma caixa preta.

No aplicativo, clique em **Draw areas** para abrir as páginas e arrastar caixas sobre tudo o que precisa sumir: texto, imagens, conteúdo digitalizado, assinaturas. Arraste uma caixa para movê-la, ou o canto dela para redimensionar. As áreas marcadas valem para um arquivo por vez.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/pdf/redact-pdf`

Aceita dados de formulário multipart com um arquivo PDF e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| terms | string[] | Um de `terms` ou `areas` | `[]` | Strings de texto a redigir (até 50 termos, cada um com até 200 caracteres) |
| areas | object[] | Um de `terms` ou `areas` | `[]` | Regiões a redigir, até 200. Cada uma é `{page, x, y, w, h}`: `page` começa em 0, e `x`, `y`, `w`, `h` são frações da página como exibida (origem no canto superior esquerdo, com rotação da página e caixa de corte aplicadas) |
| fill | string | Não | `"black"` | Cor da caixa deixada no lugar: `black` ou `white` |
| caseSensitive | boolean | Não | `false` | Se a correspondência diferencia maiúsculas de minúsculas |

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"terms": ["John Doe", "555-0123"], "caseSensitive": false}'
```

Oculte uma região por posição (aqui, uma caixa perto do topo da página 1):

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/redact-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"areas": [{"page": 0, "x": 0.1, "y": 0.08, "w": 0.35, "h": 0.04}], "fill": "black"}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract.pdf",
  "originalSize": 245000,
  "processedSize": 243000,
  "found": 7,
  "areas": 1
}
```

## Notas {#notes}

- Formato de entrada aceito: `.pdf`.
- Esta é uma ferramenta rápida (síncrona) que retorna o resultado diretamente.
- Isto executa uma redação verdadeira: o texto correspondente é removido do fluxo de conteúdo do PDF, não apenas ocultado visualmente.
- O campo `found` na resposta indica quantas ocorrências de termos foram redigidas; `areas` é quantas regiões foram aplicadas.
- O texto e as imagens sob uma região são removidos: o texto na área é excluído da página e os pixels das imagens ali são apagados. O resultado é reaberto e verificado, e a requisição falha se algum texto em uma região ainda puder ser extraído.
- Você pode redigir até 50 termos e 200 áreas em uma única requisição. A requisição precisa de pelo menos um dos dois.
