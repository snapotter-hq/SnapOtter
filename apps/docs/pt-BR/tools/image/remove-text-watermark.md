---
description: "Apague marcas d'água de texto de imagens automaticamente, a partir de regiões fixas salvas como predefinição ou detectando o texto com OCR, e depois preencha a lacuna com inpainting LaMa."
i18n_source_hash: 3d32ce063caa
i18n_provenance: human
i18n_output_hash: f02b579d608c
i18n_hash_version: 2
---

# Remover marca d'água de texto {#remove-text-watermark}

Cria a máscara de apagamento para você e a preenche com o mesmo inpainting LaMa usado pelo Apagador de Objetos. Não há nada para pintar à mão, então funciona em um lote inteiro e pela API.

Há duas formas de indicar onde está a marca d'água, e elas se combinam:

- **Regiões fixas.** Um retângulo dado em frações da imagem, como o canto inferior direito. A mesma região se ajusta a qualquer tamanho de foto, então uma única predefinição salva atende um fornecedor cuja marca d'água fica sempre no mesmo lugar.
- **Detecção.** O OCR encontra o texto e somente esse texto é apagado. Com regiões definidas, a detecção fica dentro delas, o que a mantém longe dos rótulos de produto em outras partes do quadro.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/remove-text-watermark`

**Processamento:** assíncrono (retorna 202, consulte `/api/v1/jobs/{jobId}/progress` para o status via SSE)

**Pacote de modelo:** `object-eraser-colorize` (1-2 GB), necessário. Os detectores `balanced` e `best` também precisam do pacote `ocr`. O detector `fast` usa o Tesseract que já vem na imagem.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| file | file | Sim | - | Arquivo de imagem (multipart) |
| regions | array | Não | `[]` | Até 8 retângulos `{x, y, width, height}`, cada valor uma fração de 0 a 1 da imagem, medida a partir do canto superior esquerdo. Necessário, a menos que `detect` esteja ativado |
| detect | boolean | Não | `false` | `false` apaga as regiões como desenhadas. `true` encontra texto com OCR e apaga somente ele, dentro das regiões quando houver alguma |
| sensitivity | integer | Não | `50` | 0-100. Valores mais altos também apagam texto de que o detector está menos certo. Vale para o detector `fast`, que informa uma confiança por palavra |
| padding | integer | Não | `20` | 0-100. Porcentagem da altura de cada caixa de texto adicionada em todos os lados antes de apagar, para cobrir bordas suaves e antisserrilhado |
| detector | string | Não | `"fast"` | `fast`, `balanced` ou `best` |
| language | string | Não | `"en"` | `auto`, `en`, `de`, `fr`, `es`, `zh`, `ja`, `ko` ou `ar`. `fast` aceita `en`, `de`, `fr`, `es`, `zh` e `ja` |
| outputFormat | string | Não | `"png"` | `png`, `jpeg`, `webp` ou `avif` |
| quality | integer | Não | `95` | Qualidade de saída para `jpeg`, `webp` e `avif` (1-100). PNG é sempre sem perdas |

## Exemplo de requisição {#example-request}

Uma marca d'água fixa no canto inferior direito de cada foto:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"regions":[{"x":0.6,"y":0.85,"width":0.4,"height":0.15}],"outputFormat":"jpeg"}'
```

Detecção limitada à faixa inferior:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/remove-text-watermark \
  -F "file=@product.jpg" \
  -F 'settings={"detect":true,"sensitivity":70,"regions":[{"x":0,"y":0.8,"width":1,"height":0.2}]}'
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
    "downloadUrl": "/api/v1/download/{jobId}/product_erased.jpg",
    "originalSize": 1800000,
    "processedSize": 640000
  }
}
```

## Predefinições e lotes {#presets-and-batches}

Na página da ferramenta, **Predefinições** salva as regiões e todas as outras configurações sob um nome. Como as regiões são frações da imagem, uma predefinição criada em uma foto serve para qualquer outro tamanho. Adicione vários arquivos para executá-los em lote, ou chame o endpoint uma vez por arquivo a partir de um fluxo de trabalho como o n8n.

## Observações {#notes}

- Requer o pacote de recursos **object-eraser-colorize**. Retorna `409` com o código `FEATURE_NOT_INSTALLED` se ele não estiver instalado. `balanced` e `best` retornam `503` quando o pacote de OCR está ausente.
- Quando a detecção não encontra texto, a imagem volta inalterada, com um `warning` no resultado.
- Uma caixa detectada conta como dentro de uma região quando pelo menos metade da sua área está dentro. Uma palavra que cruza a borda da região é mantida quando a maior parte fica dentro.
- A detecção lê a imagem inteira uma vez e filtra por região depois. Marcas d'água muito tênues ou muito estilizadas podem passar despercebidas pelo OCR, então reduza o limite de sensibilidade (aumente `sensitivity`) ou use regiões fixas nesses casos.
- Arquivos GIF, WebP e APNG animados e TIFFs de várias páginas são recusados com um `400` e o código `MULTI_FRAME_UNSUPPORTED`. Divida o arquivo em imagens separadas primeiro.
- Usa o inpainting rápido do LaMa. O modo de difusão de Alta Qualidade do Apagador de Objetos não é oferecido aqui.
