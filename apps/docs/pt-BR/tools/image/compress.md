---
description: "Reduza o tamanho do arquivo de imagem por nível de qualidade ou para um tamanho de arquivo alvo."
i18n_source_hash: 78419f49d52c
i18n_provenance: human
i18n_output_hash: 6a1e5323c031
i18n_hash_version: 2
---

# Comprimir Imagem {#compress}

Reduza o tamanho do arquivo de imagem especificando um nível de qualidade ou um tamanho de arquivo alvo em kilobytes. A ferramenta usa busca binária iterativa para atingir os tamanhos alvo com precisão.

Os tamanhos alvo contam 1 KB como 1000 bytes, como fazem os formulários de upload, então um alvo de 20 KB nunca retorna mais de 20.000 bytes. Para formatos com ajuste de qualidade, a ferramenta reduz a qualidade primeiro e depois diminui a imagem passo a passo, informando a largura e a altura finais em `resizedTo`. O PNG animado (APNG) não possui ajuste de qualidade, portanto o modo de tamanho alvo mantém primeiro menos quadros (incorporando os atrasos descartados aos quadros mantidos para preservar a duração total) e só depois reduz os quadros; o GIF também não tem ajuste de qualidade e é reduzido diretamente. Se nem o menor passo alcançar o alvo, a requisição falha com uma mensagem dizendo isso.

O modo de tamanho mínimo funciona ao contrário. Alguns formulários de upload rejeitam um arquivo pequeno demais. Defina `mode` como `minSize` e `minSizeKb` como o piso: a ferramenta mantém um arquivo que já o alcança, depois aumenta a qualidade, em seguida amplia dentro dos limites de dimensão e, por fim, preenche um JPEG com um segmento de comentário. A resposta informa `minSizeAlreadyAbove` quando a entrada já era grande o bastante, `minSizeUpscaledTo` quando houve ampliação e `minSizePadded` quando houve preenchimento.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/compress`

Aceita dados de formulário multipart com um arquivo de imagem e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| mode | string | Não | `"quality"` | Modo de compressão: `quality`, `targetSize` ou `minSize` |
| quality | number | Não | `80` | Nível de qualidade (1-100). Usado quando o modo é `quality`. |
| targetSizeKb | number | Não | - | Tamanho de arquivo alvo em kilobytes. Usado quando o modo é `targetSize`. |
| minSizeKb | number | Não | - | Tamanho mínimo de arquivo em KB (1 KB = 1000 bytes). Obrigatório quando o modo é `minSize`. |

## Exemplo de Requisição {#example-request}

Comprimir para qualidade 60:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "quality", "quality": 60}'
```

Comprimir para um tamanho alvo de 200 KB:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/compress \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"mode": "targetSize", "targetSizeKb": 200}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 204800
}
```

## Notas {#notes}

- No modo `quality`, valores menores produzem arquivos menores com mais artefatos de compressão. Um valor de 80 é um bom padrão para uso na web.
- No modo `targetSize`, o mecanismo realiza compressão iterativa para chegar o mais perto possível do alvo sem excedê-lo. Para PNG animado (APNG), que não tem ajuste de qualidade, ele primeiro reduz a quantidade de quadros mantendo a duração total inalterada (incorporando os atrasos descartados aos quadros mantidos) e só depois reduz os quadros; `resizedTo` só é informado quando as dimensões são reduzidas.
- No modo `minSize`, a ferramenta aumenta o arquivo para pelo menos `minSizeKb`. Um arquivo que já está no piso ou acima dele é retornado sem alterações. Se nenhuma configuração conseguir alcançar o piso, a requisição falha com `MIN_SIZE_UNREACHABLE`.
- O formato de saída corresponde ao formato de entrada. A compressão se aplica à codificação nativa do formato (por exemplo, qualidade JPEG para arquivos JPEG, qualidade WebP para arquivos WebP).
- Se a qualidade padrão (80) for aceitável, você pode omitir o parâmetro `quality` inteiramente.
