---
description: "Divida uma música em vocais, bateria, baixo e outros stems com o Demucs, como arquivos separados em um ZIP."
i18n_source_hash: 8b70b6e6b39f
i18n_provenance: machine
i18n_output_hash: b8bc38b03708
i18n_hash_version: 2
---

# Separação de stems {#stem-separation}

Divida uma música em stems que você pode remixar, usar como sample ou cantar por cima. O modo de dois stems entrega os vocais e todo o resto (um a cappella e um instrumental). O modo de quatro stems entrega bateria, baixo, outros e vocais. A separação roda no seu servidor com o Demucs, então a faixa nunca sai da sua rede.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/audio/stem-separation`

Aceita dados de formulário multipart com um arquivo de áudio e uma string JSON `settings` opcional.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| mode | string | Não | `"two-stem"` | `two-stem` retorna `vocals` e `accompaniment`. `four-stem` retorna `drums`, `bass`, `other` e `vocals`. |
| model | string | Não | `"htdemucs"` | `htdemucs` é o modelo padrão. `htdemucs_ft` executa quatro modelos ajustados, leva cerca de quatro vezes mais tempo e separa um pouco melhor. |
| outputFormat | string | Não | `"mp3"` | Formato de cada stem: `mp3` (320 kbps), `wav` (16 bits) ou `flac` (16 bits). |

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/audio/stem-separation \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@song.mp3" \
  -F 'settings={"mode": "four-stem", "outputFormat": "wav"}'
```

## Exemplo de Resposta {#example-response}

Esta é uma ferramenta assíncrona. A API retorna `202 Accepted` imediatamente:

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

Acompanhe o progresso via SSE em `GET /api/v1/jobs/{jobId}/progress`. Quando o job termina, o stream SSE entrega o resultado final com um `downloadUrl`. O download é um ZIP chamado `<file>_stems.zip` com um arquivo por stem, como `song_vocals.wav` e `song_drums.wav`. O resultado do job lista os nomes dos stems em `resultPayload.stems`.

## Observações {#notes}

- Requer que o bundle de recursos **stem-separation** esteja instalado. Se o bundle não estiver disponível, retorna `409` com o código `FEATURE_NOT_INSTALLED`, o `feature` ausente, `featureName` e `estimatedSize`. O bundle tem cerca de 2-3 GB e inclui os pesos dos dois modelos, então nada é baixado no momento da requisição.
- A separação é lenta em CPU: espere várias vezes a duração da música, e cerca de quatro vezes isso com `htdemucs_ft`. Uma GPU NVIDIA acelera muito o processo.
- Qualquer entrada que o servidor consiga decodificar funciona. A separação em si roda a 44,1 kHz em estéreo, então uma fonte mono gera dois canais idênticos por stem. Depois, cada stem é reamostrado para a taxa de amostragem da fonte (stems em MP3 chegam no máximo a 48 kHz).
- Faixas mais longas que `STEM_MAX_DURATION_S` (20 minutos por padrão) recebem um `400`, porque o modelo mantém a faixa inteira na memória várias vezes. Aumente o valor, ou defina 0 para não ter limite, somente se o contêiner tiver a memória necessária.
- Um stem pode conter vestígios leves de outros instrumentos. É assim que o modelo funciona, não é um defeito no arquivo.
- A separação de stems sempre roda no sidecar de IA local e não é delegada a um worker de IA remoto.