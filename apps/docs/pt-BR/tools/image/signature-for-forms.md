---
description: "Recorte uma assinatura rente à tinta, defina a caixa exata em pixels e mantenha-a abaixo de um limite em KB."
i18n_source_hash: 5fefbe282325
i18n_provenance: machine
i18n_output_hash: e077fa4c9b44
i18n_hash_version: 2
---

# Assinatura para Formulários {#signature-for-forms}

Transforme uma foto ou digitalização de uma assinatura em uma imagem limpa e com o tamanho correto para um formulário online. A ferramenta aplica um limiar à digitalização para separar tinta e papel, remove a margem vazia, ajusta a tinta dentro de uma caixa de sua escolha e comprime o resultado abaixo de um limite de tamanho.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/signature-for-forms`

Aceita dados de formulário multipart com um arquivo de imagem e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| width | integer | Não | `140` | Largura da caixa da assinatura em pixels |
| height | integer | Não | `60` | Altura da caixa da assinatura em pixels |
| background | string | Não | `"white"` | `white` mantém um fundo branco opaco; `transparent` mantém apenas a tinta e força a saída em PNG |
| format | string | Não | `"png"` | `png` ou `jpeg`. Um fundo transparente sempre retorna PNG |
| maxSizeKb | number | Não | `10` | Maior tamanho de arquivo que a ferramenta pode retornar, em KB (1 KB = 1000 bytes), até 10240 |
| threshold | integer | Não | `180` | Ponto de corte de 1 a 254. Pixels mais escuros que isso contam como tinta |

### O que a Ferramenta Faz {#what-the-tool-does}

- Achata a transparência sobre o branco, converte a imagem em tons de cinza e aplica um limiar em `threshold`.
- Encontra a caixa da tinta e remove o papel ao redor.
- Ajusta a tinta recortada dentro da caixa `width` x `height` sem esticá-la, de modo que a proporção seja mantida. O restante da caixa permanece branco ou transparente.
- Comprime o resultado abaixo de `maxSizeKb` sem reduzir a caixa.

## Exemplo de Requisição {#example-request}

Um PNG transparente em uma caixa de 140 x 60, abaixo de 10 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/signature-for-forms \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@signature-scan.jpg" \
  -F 'settings={"width": 140, "height": 60, "background": "transparent", "maxSizeKb": 10}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/signature-scan_signature.png",
  "originalSize": 1840000,
  "processedSize": 6800,
  "width": 140,
  "height": 60,
  "background": "transparent",
  "format": "png",
  "formatChanged": false,
  "maxSizeKb": 10,
  "byteSize": 6800,
  "trimmedTo": { "width": 812, "height": 304 }
}
```

- `trimmedTo` informa a caixa da tinta antes de ela ser ajustada à saída.
- `formatChanged` é `true` quando uma requisição de JPEG foi substituída por PNG devido a um fundo transparente.

## Notas {#notes}

- Se nenhum pixel for escuro o bastante em `threshold`, a requisição falha com `NO_SIGNATURE_INK`. Aumente o limiar ou envie uma digitalização mais escura.
- Se a caixa não conseguir ficar abaixo de `maxSizeKb` sem encolher, a requisição falha com `TARGET_SIZE_UNREACHABLE`. Aumente `maxSizeKb` ou use uma caixa menor.
- Uma requisição `jpeg` com `background: "transparent"` retorna PNG e define `formatChanged` como `true`.
