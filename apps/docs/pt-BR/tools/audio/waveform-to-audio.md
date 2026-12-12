---
description: "Reconstrua um envelope de áudio a partir de uma imagem de forma de onda."
i18n_source_hash: eaf78e23892e
i18n_provenance: machine
i18n_output_hash: df1421600326
i18n_hash_version: 2
---

# Forma de onda para áudio {#waveform-to-audio}

Transforme uma imagem de forma de onda de volta em som. O resultado segue o envelope de amplitude da imagem, não a gravação original. Uma imagem de forma de onda guarda o volume ao longo do tempo e perde a fase e o conteúdo de frequência do original, então esta ferramenta escreve um novo tom ou ruído moldado por esse envelope.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/audio/waveform-to-audio`

Aceita dados de formulário multipart com um arquivo de imagem e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| duration | number | Não | `5` | Duração da saída em segundos (0.5 a 120) |
| carrier | string | Não | `"tone"` | `tone` ou `noise`; o sinal que o envelope molda |
| frequency | number | Não | `220` | Altura do tom em Hz (40 a 12000); ignorada no ruído |
| gainDb | number | Não | `0` | Ganho em dB (-30 a 24) |
| channelMode | string | Não | `"mono"` | `mono` lê uma forma de onda; `stereo` lê duas formas empilhadas, cima esquerda e baixo direita |

## Exemplo de requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/waveform-to-audio \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@waveform.png" \
  -F 'settings={"duration": 8, "carrier": "tone", "frequency": 180, "gainDb": -3}'
```

## Exemplo de resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/waveform_waveform.wav",
  "originalSize": 180000,
  "processedSize": 705644
}
```

## Notas {#notes}

- A ferramenta estima a linha de base como a linha com mais tinta, retira uma amplitude por coluna da imagem e distribui essas colunas pela duração da saída.
- Um fundo liso funciona melhor; a cor de fundo é lida dos cantos. Uma imagem sem forma de onda legível retorna 400 em vez de um arquivo silencioso.
- A saída é sempre WAV PCM de 16 bits a 44,1 kHz. Mono é um canal; estéreo espera duas formas de onda empilhadas.
- Isto é sonificação da imagem, não restauração. Use o arquivo de áudio original quando precisar do som original.
