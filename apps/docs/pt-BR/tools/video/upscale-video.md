---
description: "Amplia um vídeo em 2x ou 4x com Real-ESRGAN, quadro a quadro, mantendo o áudio original."
i18n_source_hash: 0ffb265e39f3
i18n_provenance: machine
i18n_output_hash: fde668722b4b
i18n_hash_version: 2
---

# Ampliar vídeo {#upscale-video}

Amplia um vídeo para 2x ou 4x do tamanho original. Cada quadro passa pelo mesmo modelo Real-ESRGAN da ferramenta de imagem [Ampliar imagem](/pt-BR/tools/image/upscale), e o vídeo é remontado na taxa de quadros original, com o áudio original copiado. Requer uma GPU.

## Requisitos {#requirements}

- O recurso de IA Upscale & Enhance, instalado em Configurações > Recursos de IA.
- Uma GPU NVIDIA disponível para o sidecar de IA. Em um servidor só com CPU, a ferramenta se recusa a iniciar (HTTP 400) em vez de começar um job que levaria horas por clipe. A página web avisa isso antes do envio. A ferramenta de imagem Ampliar imagem continua funcionando na CPU.
- A ampliação de vídeo sempre roda no sidecar do próprio servidor, nunca em um [worker de IA remoto](/pt-BR/guide/configuration).

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/video/upscale-video`

Aceita dados multipart com um arquivo de vídeo e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| scale | number | Não | `2` | Fator de ampliação, `2` ou `4` |

## Exemplo de requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/upscale-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"scale": 2}'
```

## Exemplo de resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_upscaled.mp4",
  "originalSize": 12500000,
  "processedSize": 48200000
}
```

## Limites {#limits}

Todo limite é uma variável de ambiente, e `0` desativa esse limite.

| Variável | Padrão | Limita |
|----------|---------|--------|
| `VIDEO_UPSCALE_MAX_DURATION_S` | `30` | Duração do clipe em segundos |
| `VIDEO_UPSCALE_MAX_FRAMES` | `900` | Total de quadros após a decodificação |
| `VIDEO_UPSCALE_MAX_OUTPUT_PIXELS` | `8847360` | Largura vezes altura de cada quadro de saída (cerca de 4K) |

Um clipe acima de um limite recebe 400 antes de qualquer job começar. Os quadros ficam no disco como arquivos PNG enquanto o job roda, então ao aumentar esses limites considere o espaço livre em disco do diretório temporário. `MAX_VIDEO_DURATION_S` e o tempo limite do job continuam valendo além disso.

## Observações {#notes}

- A saída mantém o contêiner e a taxa de quadros da origem. Todas as faixas de áudio são copiadas sem recodificação, então a sincronia não muda. Faixas de legenda e de dados não são mantidas.
- A saída é H.264 de 8 bits (ou o codec nativo do contêiner). Origens HDR e de 10 bits saem como SDR de 8 bits.
- O progresso é informado por quadro. O modelo é carregado uma vez por clipe, e um sidecar aquecido o mantém carregado para o próximo.
- Uma origem sem taxa de quadros legível recebe 400.
