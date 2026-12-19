---
description: "Converta áudio entre os formatos MP3, WAV, OGG, FLAC e M4A, ou para um tamanho de arquivo alvo."
i18n_source_hash: 181f374ac8f1
i18n_provenance: human
i18n_output_hash: d5875d057951
i18n_hash_version: 2
---

# Converter Áudio {#convert-audio}

Converta arquivos de áudio entre formatos comuns, incluindo MP3, WAV, OGG, FLAC e M4A, com bitrate e taxa de amostragem configuráveis, ou comprima para um tamanho de arquivo alvo para caber em um limite de upload.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/audio/convert-audio`

Aceita dados de formulário multipart com um arquivo de áudio e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| format | string | Não | `"mp3"` | Formato de saída: `mp3`, `wav`, `ogg`, `flac`, `m4a` |
| mode | string | Não | `"bitrate"` | Modo de conversão: `bitrate` ou `targetSize` |
| bitrateKbps | integer | Não | `192` | Bitrate de saída em kbps (32 a 320). Usado quando o modo é `bitrate` |
| targetSizeKb | number | Não | - | Tamanho de arquivo alvo em KB (1 KB = 1000 bytes). Obrigatório quando o modo é `targetSize`. Apenas `mp3` e `m4a` podem cumpri-lo |
| sampleRate | integer | Não | taxa original | Taxa de amostragem de saída em Hz: `8000`, `16000`, `22050`, `32000`, `44100`, `48000` ou `96000`. 96000 está disponível para formatos diferentes de mp3; o mp3 vai até 48000. Omita para manter a taxa original |

## Exemplo de Requisição {#example-request}

Converter para MP3 a 192 kbps:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.mp3" \
  -F 'settings={"format": "mp3", "bitrateKbps": 192, "sampleRate": 44100}'
```

Comprimir para um alvo de 5 MB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/convert-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@audio.wav" \
  -F 'settings={"format": "mp3", "mode": "targetSize", "targetSizeKb": 5000}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/audio.mp3",
  "originalSize": 4500000,
  "processedSize": 2800000
}
```

## Notas {#notes}

- Os formatos de entrada suportados incluem MP3, WAV, OGG, FLAC, AAC, M4A, WMA, AIFF e OPUS.
- O bitrate só se aplica a formatos com perda (MP3, OGG, M4A). Formatos sem perda como WAV e FLAC ignoram essa configuração.
- A saída em MP3 suporta taxas de amostragem de até 48000 Hz. A opção de 96000 Hz só se aplica a WAV, OGG, FLAC e M4A.
- O bitrate do MP3 é limitado pela taxa de amostragem: no máximo 64 kbps a 8000 Hz e 160 kbps a 16000 ou 22050 Hz. Requisições acima do limite são rejeitadas em vez de serem reduzidas silenciosamente.
- O nome do arquivo de saída mantém o nome original com a nova extensão.
- No modo `targetSize`, a ferramenta calcula um bitrate constante a partir do alvo e da duração detectada do áudio, para que a saída fique no alvo ou abaixo. O resultado do job adiciona `targetKb`, `targetMet: true` e o `bitrateKbps` escolhido.
- O modo alvo exige saída `mp3` ou `m4a`: são os codificadores de bitrate constante cujo tamanho acompanha o bitrate. `wav`, `flac` e `ogg` são recusados com `AUDIO_TARGET_FORMAT_UNSUPPORTED`.
- O modo alvo nunca fica abaixo de 32 kbps. Um alvo pequeno demais para o clipe nesse piso é recusado com `AUDIO_TARGET_UNREACHABLE`, e a mensagem informa o menor tamanho que o áudio pode alcançar. Se a duração não puder ser detectada, a requisição falha com `AUDIO_DURATION_UNKNOWN`.
- No modo alvo de MP3, o bitrate calculado é reduzido ao limite do formato em taxas de amostragem de saída baixas (64 kbps a 8000 Hz, 160 kbps a 16000 ou 22050 Hz). O arquivo então só fica menor.
