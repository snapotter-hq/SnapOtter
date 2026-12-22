---
description: "Aumenta a taxa de quadros de um vídeo gerando novos quadros intermediários."
i18n_source_hash: 2c574cf3a950
i18n_provenance: machine
i18n_output_hash: 5d0a97b688ff
i18n_hash_version: 2
---

# Interpolar vídeo {#interpolate-video}

Aumenta a taxa de quadros de um vídeo gerando quadros intermediários com estimativa de movimento. Um clipe de 30 fps vira 60 fps de verdade em vez de duplicar cada quadro. Consome muita CPU e é bem mais lento que [Alterar FPS](/pt-BR/tools/video/change-fps).

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/video/interpolate-video`

Aceita dados multipart com um arquivo de vídeo e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| mode | string | Não | `fps` | `fps` define uma taxa alvo absoluta. `multiplier` multiplica a taxa de origem |
| fps | number | Não | `60` | Taxa de quadros alvo (1-240), usada quando `mode` é `fps` |
| multiplier | number | Não | `2` | Multiplicador da taxa de origem, `2` ou `4`, usado quando `mode` é `multiplier` |
| quality | string | Não | `standard` | `standard` ou `high`. `high` amplia a busca de movimento e custa bem mais CPU |

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/video/interpolate-video \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@clip.mp4" \
  -F 'settings={"mode": "multiplier", "multiplier": 2}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/clip_interpolated.mp4",
  "originalSize": 12500000,
  "processedSize": 18400000
}
```

## Notas {#notes}

- A saída mantém o contêiner e o áudio da origem. A faixa de áudio é copiada, então duração e sincronia não mudam.
- A estimativa de movimento sofre em oclusões e cortes secos, o que pode borrar bordas. A qualidade `high` busca mais, mas não elimina isso.
- Um multiplicador precisa de uma taxa de origem legível. Um arquivo sem taxa ou com taxa `0/0` responde 400 e pede uma taxa alvo.
- Esta ferramenta roda como tarefa longa. Um clipe 1080p de dez minutos em 2x pode levar muitos minutos.
