---
description: "Recorte fotos de produto de estúdio em torno do objeto e eleve a exposição de cada imagem, usando remoção de fundo por IA para o recorte."
i18n_source_hash: b14198dcf003
i18n_provenance: machine
i18n_output_hash: 24ce3f4fc55a
i18n_hash_version: 2
---

# Acabamento de foto de produto {#product-photo-finish}

Encontra o objeto em uma foto de produto de estúdio, recorta ao redor dele com uma margem e eleva a exposição de cada imagem. Foi feita para qualquer coisa fotografada em fundo infinito liso: o recorte segue o objeto, não o fundo, então fundos em degradê, sombras suaves e adereços tocando a borda do quadro não o atrapalham como podem atrapalhar o Auto Trim do Smart Crop.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/product-photo-finish`

**Processamento:** assíncrono (retorna 202, consulte `/api/v1/jobs/{jobId}/progress` para o status via SSE)

**Pacote de modelo:** `background-removal` (4-5 GB), necessário para toda imagem

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| file | file | Sim | - | Arquivo de imagem (multipart) |
| margin | integer | Não | `6` | Espaço mantido ao redor do objeto, como porcentagem do tamanho do objeto, dividido entre os dois lados (0-50). O padrão deixa 3% de cada lado. Mesmo significado da margem no modo trim do Smart Crop |
| liftStrength | number | Não | `1` | Multiplicador do ganho de exposição (0-2). `0` deixa a exposição como está e `1` é a regra calibrada |
| backdrop | string | Não | `"keep"` | `keep` mantém o fundo original no recorte. `color` achata o objeto sobre `backgroundColor` |
| backgroundColor | string | Não | `"#ffffff"` | Cor hexadecimal de seis dígitos usada quando `backdrop` é `color` |
| outputFormat | string | Não | `"png"` | `png`, `jpeg`, `webp` ou `avif` |
| quality | integer | Não | `95` | Qualidade de saída para `jpeg`, `webp` e `avif` (1-100). PNG é sempre sem perdas |

## Exemplo de requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/product-photo-finish \
  -F "file=@teapot.jpg" \
  -F 'settings={"margin":6,"backdrop":"color","backgroundColor":"#ffffff","outputFormat":"jpeg"}'
```

## Resposta {#response}

### Resposta inicial (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### Resultado final (via SSE) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/teapot_finished.jpg",
    "originalSize": 2400000,
    "processedSize": 910000
  }
}
```

## Como funciona {#how-it-works}

1. A remoção de fundo gera uma máscara em resolução total. A caixa ao redor de todo pixel com alfa de 40 ou mais é o objeto. Pixels mais suaves, como uma sombra, ficam fora dela.
2. A caixa cresce em `margin` e é recortada da foto original, então a margem é fundo real e não uma tela preenchida.
3. A mediana da borda e a luminância média do centro são medidas em uma versão reduzida.
4. Um ganho de gama é aplicado em resolução total: `g = clamp(0.62 + 0.0011 * centreLuminance, 0.66, 0.88)`. Objetos escuros recebem o ganho mais forte e porcelana clara quase não muda. `liftStrength` escala o quanto a gama se afasta de 1.
5. Um fundo com mediana de borda abaixo de 60 é tratado como preto e nunca é clareado. Um pequeno ajuste do ponto preto, um quarto do caminho até o nível do fundo e nunca mais que 20, aprofunda os pretos mantendo um pouco de cinza.
6. Com `backdrop` definido como `color`, o objeto é achatado sobre a cor escolhida.

## Observações {#notes}

- Requer o pacote de recurso **background-removal**. Retorna `409` com o código `FEATURE_NOT_INSTALLED` se ele não estiver instalado.
- O job falha com um erro de entrada quando nenhum objeto é encontrado na imagem.
- Arquivos GIF, WebP e APNG animados e TIFFs de várias páginas são recusados com um `400` e o código `MULTI_FRAME_UNSUPPORTED`, porque a ferramenta finaliza uma imagem por vez. Divida o arquivo em imagens separadas antes.
- Um PNG ou TIFF de 16 bits continua com 16 bits quando o formato de saída é PNG e `backdrop` é `keep`. Com um fundo colorido, ou com saída JPEG, WebP ou AVIF, o resultado tem 8 bits.
- Tudo, exceto margem, intensidade do ganho, fundo e formato de saída, é derivado por imagem. Os padrões foram calibrados com um conjunto de fotos de estúdio editadas à mão, então ajuste `liftStrength` ao seu gosto.
