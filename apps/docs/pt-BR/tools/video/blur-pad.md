---
description: "Preencha as barras com uma cópia desfocada do vídeo."
i18n_source_hash: e63392321f5e
i18n_provenance: machine
i18n_output_hash: ca7956d21a91
i18n_hash_version: 2
---

# Preenchimento Desfocado {#blur-pad}

Ajuste um vídeo a uma proporção alvo preenchendo a área de preenchimento com uma cópia desfocada e redimensionada do vídeo, em vez de barras de cor sólida.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/video/blur-pad`

Aceita dados de formulário multipart com um arquivo de vídeo e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| target | string | Não | `"16:9"` | Proporção alvo: `16:9`, `9:16`, `1:1`, `4:3`, `3:4` |
| blur | number | Não | `20` | Sigma de desfoque gaussiano para o plano de fundo (2-50) |

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/blur-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "16:9", "blur": 30}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 14100000
}
```

## Notas {#notes}

- Valores de desfoque mais altos produzem um plano de fundo mais suave e abstrato. Valores mais baixos mantêm mais detalhes visíveis.
- Se a origem já corresponder à proporção alvo, não há barras a preencher e a saída mantém as dimensões da origem.
- Para preenchimento de cor sólida, use a ferramenta Aspect Pad.
