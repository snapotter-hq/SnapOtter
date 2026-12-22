---
description: "Reduza o tamanho do arquivo de vídeo com controle de qualidade ou para um tamanho de arquivo alvo."
i18n_source_hash: 6716a522c29c
i18n_provenance: human
i18n_output_hash: ad3176f3b5ff
i18n_hash_version: 2
---

# Comprimir Vídeo {#compress-video}

Reduza o tamanho de arquivos de vídeo com força de compressão configurável e redução opcional de resolução, ou comprima para um tamanho de arquivo alvo para caber em um limite de upload.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/video/compress-video`

Aceita dados de formulário multipart com um arquivo de vídeo e um campo JSON `settings`. Este é um endpoint assíncrono - ele retorna `202 Accepted` imediatamente e o progresso é transmitido via SSE em `GET /api/v1/jobs/{jobId}/progress`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| mode | string | Não | `"quality"` | Modo de compressão: `quality` ou `targetSize` |
| quality | string | Não | `"balanced"` | Força de compressão: `light`, `balanced`, `strong`. Usado quando o modo é `quality` |
| resolution | string | Não | `"original"` | Resolução de saída: `original`, `1080p`, `720p`, `480p` |
| targetSizeKb | number | Não | - | Tamanho de arquivo alvo em KB (1 KB = 1000 bytes). Obrigatório quando o modo é `targetSize` |

## Exemplo de Requisição {#example-request}

Comprimir com um nível de qualidade e uma resolução:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"quality": "strong", "resolution": "720p"}'
```

Comprimir para um alvo de 10 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/compress-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 10000}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

## Notas {#notes}

- O preset `light` preserva a qualidade quase original. O preset `strong` reduz o tamanho do arquivo de forma agressiva à custa da fidelidade visual.
- Reduzir a resolução (por exemplo, de 4K para 720p) se soma à compressão para uma redução significativa de tamanho.
- As atualizações de progresso ficam disponíveis via SSE em `GET /api/v1/jobs/{jobId}/progress` até que o job seja concluído.
- No modo `targetSize`, a ferramenta calcula um bitrate de vídeo a partir do alvo e da duração detectada do vídeo, subtrai a parcela da faixa de áudio e codifica em MP4 H.264. Ela mede o resultado e tenta novamente uma vez com um bitrate menor se o arquivo ainda estiver acima; o resultado do job então adiciona `targetKb` e `targetMet: true`.
- O modo alvo sempre grava MP4 H.264. `quality` é ignorado e `resolution` continua valendo.
- A interface web oferece presets Discord (10 MB), WhatsApp (16 MB) e e-mail (25 MB), que enviam `targetSizeKb` de 10000, 16000 e 25000.
- Um alvo pequeno demais para uma imagem assistível é recusado com `TARGET_SIZE_EXCEEDED` em vez de retornar uma apresentação de slides. Um vídeo cuja duração não pode ser detectada falha com `MEDIA_UNDECODABLE`.
