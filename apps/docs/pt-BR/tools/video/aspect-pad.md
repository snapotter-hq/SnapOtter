---
description: "Ajuste um vídeo a uma proporção social com barras de cor sólida, preenchimento desfocado ou recorte."
i18n_source_hash: 85ecab94a80b
i18n_provenance: machine
i18n_output_hash: 0d7c58d7395d
i18n_hash_version: 2
---

# Preenchimento de Proporção {#aspect-pad}

Ajuste um vídeo a uma proporção alvo. A ferramenta pode adicionar barras de cor sólida, preencher o espaço extra com uma cópia desfocada do vídeo ou recortar o quadro para o formato alvo.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/video/aspect-pad`

Aceita dados de formulário multipart com um arquivo de vídeo e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| target | string | Não | `"9:16"` | Proporção alvo: `16:9`, `9:16`, `1:1`, `4:5`, `4:3`, `3:4` ou `custom` |
| ratioW | integer | Não | `1` | Largura da proporção personalizada (1-100), usada quando `target` é `custom` |
| ratioH | integer | Não | `1` | Altura da proporção personalizada (1-100), usada quando `target` é `custom` |
| fill | string | Não | `"pad"` | Como alcançar a proporção alvo: `pad`, `blur` ou `crop` |
| color | string | Não | `"#000000"` | Cor hexadecimal para as barras quando `fill` é `pad` (por exemplo `"#000000"` para preto) |
| blur | number | Não | `20` | Sigma do desfoque gaussiano do fundo quando `fill` é `blur` (2-50) |

## Predefinições e modos de preenchimento {#presets-and-fill-modes}

Quatro predefinições cobrem os formatos sociais comuns. A saída mantém a resolução da origem, então a tela cresce (ou é recortada) ao redor do vídeo em vez de ser renderizada em um tamanho de pixels fixo.

| Predefinição | Uso comum |
|--------|-------------|
| `9:16` | Reels, TikTok, Shorts, Stories |
| `4:5` | Posts do feed do Instagram |
| `1:1` | Posts quadrados do feed |
| `16:9` | YouTube e outros vídeos horizontais |

Para qualquer outro formato, defina `target` como `custom` e passe `ratioW` e `ratioH` como inteiros de 1 a 100. Por exemplo, `ratioW: 21` e `ratioH: 9` geram um quadro ultrawide 21:9.

A configuração `fill` decide o que acontece com o espaço entre o vídeo e a proporção alvo:

| Modo | Resultado |
|------|--------|
| `pad` | Mantém o quadro no tamanho nativo e adiciona barras de cor sólida em `color` ao redor. |
| `blur` | Mantém o quadro no tamanho nativo sobre uma cópia desfocada e redimensionada do vídeo. `blur` define a intensidade do desfoque, de 2 a 50. |
| `crop` | Redimensiona o vídeo para cobrir o formato alvo e recorta o excesso. A tela é a maior proporção alvo que cabe na origem, então o recorte nunca amplia o vídeo. |

Por exemplo, para recortar um clipe horizontal para um post do feed do Instagram:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "4:5", "fill": "crop"}'
```

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/aspect-pad \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"target": "1:1", "color": "#ffffff"}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 13200000
}
```

## Notas {#notes}

- Se a origem já corresponder à proporção alvo, não há barras a adicionar e a saída mantém as dimensões da origem.
- Use `9:16` para formatos verticais/retrato de mídias sociais (TikTok, Reels, Shorts) e `4:5` para posts do feed do Instagram, que mostram mais espaço vertical que 1:1 sem a altura de um Reel completo.
- A faixa de áudio é copiada sem recodificação e a saída mantém o contêiner de entrada.
- Para preenchimento desfocado em vez de cor sólida, defina `fill` como `blur`.
