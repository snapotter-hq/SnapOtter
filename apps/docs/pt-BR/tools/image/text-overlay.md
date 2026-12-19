---
description: "Adiciona sobreposições de texto estilizadas com sombras projetadas e caixas de fundo."
i18n_source_hash: b4ee89d77bca
i18n_provenance: human
i18n_output_hash: f7bb1d5378b7
i18n_hash_version: 2
---

# Sobreposição de Texto (Text Overlay) {#text-overlay}

Adiciona texto estilizado a imagens, com sombra projetada e caixa de fundo semitransparente opcionais. Adequado para títulos, legendas ou anotações em fotos.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/text-overlay`

Aceita dados de formulário multipart com um arquivo de imagem e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| text | string | Sim | - | Texto a sobrepor. Não há limite fixo de comprimento; o tamanho do payload de configurações é o limite. |
| fontSize | number | Não | `48` | Tamanho da fonte em pixels (8 a 200) |
| color | string | Não | `"#FFFFFF"` | Cor do texto em formato hexadecimal (`#RRGGBB`) |
| position | string | Não | `"bottom"` | Posicionamento: `top`, `center`, `bottom` ou `custom` para colocar o texto em `x` e `y` |
| x | number | Não | `50` | Centro horizontal do bloco de texto como percentual da largura da imagem (0 a 100). Usado apenas quando `position` é `custom` |
| y | number | Não | `50` | Centro vertical do bloco de texto como percentual da altura da imagem (0 a 100). Usado apenas quando `position` é `custom` |
| wrap | boolean | Não | `true` | Quebrar textos longos em várias linhas |
| maxWidth | number | Não | `90` | Largura máxima de uma linha quebrada, como percentual da largura da imagem (10 a 100) |
| backgroundBox | boolean | Não | `false` | Exibe um retângulo de fundo semitransparente atrás do texto |
| backgroundColor | string | Não | `"#000000"` | Cor da caixa de fundo em formato hexadecimal (`#RRGGBB`) |
| shadow | boolean | Não | `true` | Aplica uma sombra projetada atrás do texto |

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Hello World", "fontSize": 64, "color": "#FFFFFF", "position": "bottom", "shadow": true}'
```

Em uma posição personalizada, com quebra na metade da largura da imagem:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "A longer caption that wraps", "fontSize": 40, "position": "custom", "x": 30, "y": 20, "maxWidth": 50}'
```

Com uma caixa de fundo:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/text-overlay \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"text": "Caption", "fontSize": 36, "position": "bottom", "backgroundBox": true, "backgroundColor": "#000000"}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 2470000
}
```

## Notas {#notes}

- Com `top`, `center` ou `bottom`, o texto fica centralizado na horizontal. `top` e `bottom` mantêm da borda uma margem igual ao tamanho da fonte.
- Com `custom`, o bloco é centralizado em `x` e `y` e mantido dentro da imagem quando cabe.
- As linhas quebradas são centralizadas. Uma única palavra mais larga que `maxWidth` é quebrada entre os caracteres.
- A sombra projetada usa deslocamento de 2px com desfoque de 3px a 70% de opacidade preta.
- A caixa de fundo ocupa toda a largura da imagem a 70% de opacidade e cobre o bloco de texto mais um preenchimento de 0,4 vez o tamanho da fonte acima e abaixo.
- O texto é renderizado com a fonte sans-serif padrão do servidor.
- Entradas GIF e WebP animadas recebem o texto em todos os quadros.
- Texto que seria renderizado com mais de 32767 pixels em qualquer lado é recusado com um 400. Use um tamanho de fonte menor ou um texto mais curto.
- O formato de saída corresponde ao formato de entrada. Entradas HEIC, RAW, PSD e SVG são decodificadas automaticamente antes do processamento.
