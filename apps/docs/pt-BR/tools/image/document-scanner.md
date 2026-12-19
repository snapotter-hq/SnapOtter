---
description: "Encontre a borda da página em uma foto, corrija a perspectiva e salve a página como uma digitalização plana."
i18n_source_hash: a85fc7398ca0
i18n_provenance: machine
i18n_output_hash: b546383d3203
i18n_hash_version: 2
---

# Digitalizar documento {#document-scanner}

Transforme a foto de uma página tirada com o celular em uma digitalização plana. A ferramenta encontra a borda da página, remove a perspectiva e retorna a página como um retângulo reto. Você também pode definir os quatro cantos da página manualmente.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/document-scanner`

Aceita dados de formulário multipart com um arquivo de imagem e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| corners | array | Não | - | Quatro cantos da página. Cada canto é um objeto `{ "x": number, "y": number }` com valores de 0 a 100, como porcentagens do quadro. Quando você não define `corners`, a ferramenta encontra a borda da página |
| mode | string | Não | `"color"` | Cores de saída: `color`, `grayscale` ou `black-white` |
| maxDimension | integer | Não | `2400` | Lado mais longo da digitalização, em pixels (400-6000). Uma página menor mantém seu tamanho |

### Modos {#modes}

| Modo | Resultado |
|------|--------|
| `color` | Mantém as cores da foto |
| `grayscale` | Converte a página em tons de cinza |
| `black-white` | Converte cada pixel em preto ou branco. A ferramenta calcula o ponto de corte a partir da página, então o texto continua legível em um fundo cinza ou amarelo |

## Exemplo de Requisição {#example-request}

Encontrar a borda da página automaticamente:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@receipt.jpg" \
  -F 'settings={"mode": "black-white"}'
```

Definir os cantos da página manualmente, como porcentagens do quadro:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/document-scanner \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.jpg" \
  -F 'settings={"corners": [{"x": 12, "y": 8}, {"x": 88, "y": 10}, {"x": 92, "y": 94}, {"x": 6, "y": 90}], "mode": "grayscale", "maxDimension": 3000}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/receipt.jpg",
  "originalSize": 3150000,
  "processedSize": 410000,
  "width": 1700,
  "height": 2400,
  "detected": true,
  "corners": [
    { "x": 0.12, "y": 0.08 },
    { "x": 0.88, "y": 0.1 },
    { "x": 0.92, "y": 0.94 },
    { "x": 0.06, "y": 0.9 }
  ]
}
```

- `width` e `height` são as dimensões da digitalização, em pixels.
- `detected` é `true` quando a ferramenta encontrou a borda da página. É `false` quando a ferramenta não encontrou uma borda de página, e também quando você define `corners`.
- `corners` são os cantos que a ferramenta usou, na ordem superior esquerdo, superior direito, inferior direito, inferior esquerdo. Os valores são frações do quadro de 0 a 1, não porcentagens. Para usá-los novamente como a configuração `corners`, multiplique cada valor por 100.

## Notas {#notes}

- A detecção automática funciona melhor quando a página está na frente de um fundo liso com um brilho diferente, por exemplo, uma página branca sobre uma mesa escura.
- Quando a ferramenta não encontra uma borda de página, ela usa o quadro inteiro. A requisição não falha, e `detected` é `false`. Para obter um resultado melhor, defina `corners` manualmente.
- Você pode informar os quatro cantos em qualquer ordem. A ferramenta os coloca na ordem superior esquerdo, superior direito, inferior direito, inferior esquerdo.
- Os quatro cantos devem ser pontos diferentes e devem formar uma figura convexa. Cada lado deve ter pelo menos 2% do quadro, e a figura deve cobrir pelo menos 2% do quadro. Caso contrário, a requisição falha com um erro `400`.
- O tamanho de saída depende das bordas da página na foto. A ferramenta reduz a digitalização até que seu lado mais longo não seja maior que `maxDimension`. A ferramenta não amplia uma digitalização.
- Se a digitalização tiver mais pixels que [`MAX_RESIZE_OUTPUT_PIXELS`](/pt-BR/guide/configuration#env-max-resize-output-pixels), a requisição falha com um erro `400`.
- A orientação EXIF é aplicada antes da detecção, então os valores dos cantos se referem à foto na posição correta.
- Áreas transparentes ficam brancas. O formato de saída é o mesmo do formato de entrada.
