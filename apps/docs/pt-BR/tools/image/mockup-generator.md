---
description: "Aplique um design sobre um modelo de celular, notebook, pôster, caneca ou camiseta com distorção de perspectiva, ou sobre sua própria imagem de modelo."
i18n_source_hash: fd56c74fd8d0
i18n_provenance: machine
i18n_output_hash: 5649bff3a638
i18n_hash_version: 2
---

# Gerador de Mockups {#mockup-generator}

Aplique um design sobre um modelo de produto. O design é distorcido sobre a tela ou a área de impressão do modelo com uma transformação de perspectiva e depois composto com sombra e fundo opcionais. Os modelos integrados cobrem celulares, tablets, notebooks, um monitor, pôsteres, uma caneca e uma camiseta. O modo custom aceita sua própria imagem de modelo e os quatro cantos da área de impressão.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/mockup-generator`

Aceita dados multipart form com um arquivo de imagem (o design) e um campo JSON `settings`. No modo custom, envie dois arquivos de imagem: primeiro o design, depois a imagem do modelo.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| template | string | Não | `"iphone"` | Id de modelo integrado, ou `"custom"` |
| customCorners | array | Não | retângulo com recuo de 10% | Quatro pontos `{x, y}`, cada valor de 0 a 1, como frações da imagem do modelo, no sentido horário a partir do canto superior esquerdo. Somente no modo custom |
| fit | string | Não | `"cover"` | Como o design preenche a área de impressão: `cover`, `contain` ou `stretch` |
| backgroundType | string | Não | `"transparent"` | `transparent`, `solid`, `linear-gradient` ou `radial-gradient` |
| backgroundColor | string | Não | `"#f3f4f6"` | Cor hexadecimal para o fundo sólido |
| gradientStops | array | Não | gradiente roxo | Duas ou mais paradas `{color, position}` (posição de 0 a 100) |
| gradientAngle | number | Não | `135` | Ângulo do gradiente linear (0 a 360) |
| padding | integer | Não | `0` | Espaço ao redor do mockup em pixels (0 a 256) |
| shadowPreset | string | Não | `"none"` | `none`, `subtle`, `medium` ou `dramatic` |
| outputFormat | string | Não | `"png"` | `png`, `jpeg` ou `webp` |

Ids de modelos integrados: `iphone`, `iphone-dark`, `ipad`, `ipad-dark`, `macbook`, `macbook-dark`, `phone-tilted`, `monitor`, `poster-frame`, `poster-angled`, `mug`, `tshirt`.

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F 'settings={"template": "phone-tilted", "backgroundType": "solid", "padding": 48, "shadowPreset": "medium"}'
```

Modelo personalizado:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/mockup-generator \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@design.png" \
  -F "file=@my-template.jpg" \
  -F 'settings={"template": "custom", "customCorners": [{"x":0.2,"y":0.25},{"x":0.78,"y":0.22},{"x":0.8,"y":0.7},{"x":0.19,"y":0.72}]}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/design-mockup.png",
  "originalSize": 48000,
  "processedSize": 210000,
  "template": "phone-tilted",
  "width": 1600,
  "height": 1600,
  "designCorners": [
    { "x": 470, "y": 300 },
    { "x": 970, "y": 240 },
    { "x": 1030, "y": 1200 },
    { "x": 420, "y": 1270 }
  ]
}
```

## Observações {#notes}

- `designCorners` informa a posição de saída em pixels dos quatro cantos do design (superior esquerdo, superior direito, inferior direito, inferior esquerdo), após a aplicação de espaçamento e sombra.
- Os quatro cantos personalizados devem formar uma forma convexa nessa ordem. Uma forma em gravata-borboleta ou côncava é rejeitada com um 400.
- Os modelos de caneca e camiseta usam uma área de impressão plana com sombreamento leve. O design não envolve a curva da caneca.
- Com `contain`, qualquer parte descoberta da tela do dispositivo permanece preta e qualquer parte descoberta da área de impressão mostra o produto.
- O tamanho de saída segue o modelo (ou sua imagem de modelo) mais espaçamento e sombra, e obedece aos mesmos limites de saída do Redimensionar.
