---
description: "Normalize o volume do áudio do vídeo para uma meta de streaming de -16 LUFS."
i18n_source_hash: 29e0d52b3f79
i18n_provenance: human
i18n_output_hash: 5424bbc273f3
---

# Normalizar Áudio do Vídeo {#normalize-audio}

Normalize o volume do áudio do vídeo para -16 LUFS, uma meta para streaming e podcasts, usando a medição de loudness EBU R128.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/video/video-loudnorm`

Aceita dados de formulário multipart com um arquivo de vídeo. Esta ferramenta não tem configurações ajustáveis.

## Parâmetros {#parameters}

Esta ferramenta não tem parâmetros. Ela aplica a normalização de loudness EBU R128 em -16 LUFS à faixa de áudio.

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/video-loudnorm \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4"
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip.mp4",
  "originalSize": 12500000,
  "processedSize": 12500000
}
```

## Notas {#notes}

- Usa o filtro `loudnorm` do FFmpeg, com alvo de -16 LUFS de loudness integrado, -1.5 dBTP de pico verdadeiro e 11 LU de faixa de loudness. EBU R128 é a medição de loudness; -16 LUFS é uma meta para streaming e podcasts.
- A taxa de amostragem do áudio de origem é preservada na saída.
- Se o vídeo não tiver faixa de áudio, a requisição retorna um erro 400.
