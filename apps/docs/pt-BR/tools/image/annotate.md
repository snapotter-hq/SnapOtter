---
description: "Desenhe setas, formas, textos, destaques e áreas desfocadas em uma imagem."
i18n_source_hash: 4f89f3a0faaa
i18n_provenance: machine
i18n_output_hash: af28e24849bf
i18n_hash_version: 2
---

# Anotar imagem {#annotate}

Marque uma imagem com setas, retângulos, círculos, linhas, texto, traços à mão livre, destaques e áreas desfocadas. A ferramenta abre direto em uma tela de desenho, com uma seta vermelha como padrão, para que uma captura de tela seja anotada em poucos segundos.

## Usando a tela {#using-the-canvas}

Envie uma imagem, escolha uma ferramenta e arraste sobre a imagem para desenhar. A tela reaproveita a área de desenho do editor de imagens, então os objetos continuam editáveis até você aplicá-los.

| Ferramenta | Atalho | O que desenha |
|------|----------|---------------|
| Seta | `A` | Uma seta do ponto em que você pressiona até onde solta |
| Retângulo | `R` | Um retângulo |
| Círculo | `O` ou `E` | Uma elipse. Segure Shift para um círculo perfeito |
| Linha | `L` | Uma linha reta. Segure Shift para alinhá-la |
| Texto | `T` | Clique e digite |
| Desenhar | `D` | Um traço à mão livre |
| Destacar | `H` | Um traço de marcador translúcido |
| Desfocar | `B` | Uma área desfocada, para ocultar detalhes sensíveis |
| Selecionar | `V` | Seleciona, move e redimensiona os objetos inseridos |

Desfazer é `Ctrl+Z` (`Cmd+Z` no macOS) e refazer é `Ctrl+Shift+Z` ou `Ctrl+Y`. `Delete` ou `Backspace` remove os objetos selecionados. Os atalhos são ignorados enquanto você digita em um campo de texto.

### Controles do painel {#panel-controls}

- **Cor:** uma fileira de amostras e um seletor de cor personalizada. O padrão é vermelho (`#EF4444`).
- **Preenchimento:** `Outline`, `Tint` ou `Solid`, para retângulos e círculos.
- **Espessura do traço:** a espessura da linha. O padrão é 4 px.
- **Tamanho da fonte:** para a ferramenta Texto.
- **Tamanho do desfoque** e **Força do desfoque:** para a ferramenta Desfocar.
- **Desfazer**, **Refazer**, **Excluir selecionado**, **Limpar tudo** e **Ajustar à tela**.
- **Formato de saída:** `Same as original`, PNG, JPEG, WebP, AVIF ou TIFF, com um controle deslizante de **Qualidade** para os formatos com perdas.

**Aplicar anotações** fica desativado até você desenhar pelo menos uma anotação.

### Depois de aplicar {#after-you-apply}

O servidor renderiza as anotações sobre a imagem original na resolução total, e o resultado abre em uma comparação de antes e depois. Clique em **Ajustar configurações** para voltar à tela com seus objetos ainda no lugar, altere-os e aplique de novo. Sair da ferramenta limpa a tela.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/annotate`

Aceita dados de formulário multipart com uma imagem `file` e um campo JSON `settings`. Você pode enviar mais uma parte `file`: um PNG transparente que é composto sobre a imagem (veja [Modo de sobreposição](#overlay-mode)).

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| annotations | array | Não | `[]` | Até 200 anotações, desenhadas em ordem (veja abaixo) |
| format | string | Não | `"auto"` | `auto` mantém o formato de entrada. Caso contrário `png`, `jpeg`, `jpg`, `webp`, `avif` ou `tiff` |
| quality | number | Não | `95` | Qualidade de saída para formatos com perdas (1 a 100) |

### Itens de anotação {#annotation-items}

Coordenadas e tamanhos são em pixels da imagem de origem.

| Campo | Tipo | Padrão | Descrição |
|-------|------|---------|-------------|
| type | string | - | Obrigatório. `arrow`, `rect`, `ellipse`, `line`, `text` ou `blur` |
| x, y | number | `0` | Canto superior esquerdo (ponto inicial para `arrow` e `line`; origem do texto para `text`). De 0 a 50000 |
| width, height | number | `100` | Tamanho da forma ou da área desfocada. De 1 a 50000 |
| x2, y2 | number | - | Ponto final para `arrow` e `line`. Quando omitido, o fim é `x + width`, `y` |
| points | number[] | - | Lista simples de coordenadas. Para `arrow` e `line`, os quatro primeiros valores (`x1, y1, x2, y2`) substituem os outros campos de posição. Até 2000 valores |
| text | string | - | Texto de um item `text`, até 1000 caracteres |
| color | string | `"#EF4444"` | Cor do traço, da seta ou do texto em formato hexadecimal (`#RRGGBB`) |
| fill | string | - | Cor de preenchimento para `rect` e `ellipse`. Quando omitido, a forma tem apenas contorno. Em setas, colore somente a ponta |
| strokeWidth | number | `4` | Espessura da linha (1 a 100) |
| fontSize | number | `28` | Tamanho do texto em pixels (8 a 300) |
| opacity | number | `1` | De `0.05` a `1` |
| blurSigma | number | `12` | Força do desfoque para itens `blur` (1 a 100) |

## Exemplo de requisição {#example-request}

Uma seta, uma região com caixa e uma legenda:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [
    {"type": "arrow", "x": 80, "y": 420, "x2": 300, "y2": 260, "color": "#EF4444", "strokeWidth": 6},
    {"type": "rect", "x": 280, "y": 200, "width": 240, "height": 90, "color": "#EF4444"},
    {"type": "text", "x": 280, "y": 160, "text": "Click here", "fontSize": 32, "color": "#EF4444"}
  ]}'
```

Desfocar uma região, como um endereço de e-mail:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@screenshot.png" \
  -F 'settings={"annotations": [{"type": "blur", "x": 120, "y": 64, "width": 320, "height": 36, "blurSigma": 16}], "format": "png"}'
```

### Modo de sobreposição {#overlay-mode}

Envie uma segunda parte `file` com um PNG transparente para compor sua própria camada de desenho sobre a imagem. A sobreposição é esticada até o tamanho da imagem, então deve ter a mesma proporção. É assim que a tela web envia o desenho. Você pode combiná-la com `annotations`.

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/annotate \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F "file=@markup-layer.png" \
  -F 'settings={"format": "jpeg", "quality": 90}'
```

## Exemplo de resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/screenshot.png",
  "originalSize": 812000,
  "processedSize": 845000
}
```

## Observações {#notes}

- Os itens são desenhados na ordem informada: as áreas desfocadas são aplicadas primeiro aos pixels originais, e os demais itens são desenhados por cima. Um desfoque nunca suaviza uma seta ou um texto colocado sobre ele.
- Entradas GIF, WebP e APNG animadas mantêm todos os quadros, e cada quadro recebe as mesmas anotações.
- O texto usa a fonte sans-serif padrão do servidor e quebra linha na borda direita da imagem. Um texto que ficaria grande demais é recusado com um erro 400. Use um tamanho de fonte menor ou um texto mais curto.
- O desfoque é destrutivo no arquivo de saída: os pixels cobertos não podem ser recuperados a partir do resultado.
- Com `format` definido como `auto`, a saída mantém o formato de entrada. Entradas HEIC, RAW, PSD e SVG são decodificadas antes do processamento.
