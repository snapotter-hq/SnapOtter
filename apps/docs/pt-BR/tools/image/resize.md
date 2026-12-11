---
description: "Redimensione imagens por pixels, porcentagem ou com modos de ajuste."
i18n_source_hash: 156bd44896ea
i18n_provenance: human
i18n_output_hash: ee40dd9d26d0
i18n_hash_version: 2
---

# Redimensionar Imagem {#resize}

Redimensione imagens especificando dimensões exatas em pixels, um fator de escala em porcentagem ou um modo de ajuste que controla como a imagem se adapta às dimensões de destino.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/resize`

Aceita dados de formulário multipart com um arquivo de imagem e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| width | integer | Não | - | Largura de destino em pixels (máximo 16383) |
| height | integer | Não | - | Altura de destino em pixels (máximo 16383) |
| fit | string | Não | `"contain"` | Como a imagem se ajusta às dimensões: `contain`, `cover`, `fill`, `inside`, `outside` |
| withoutEnlargement | boolean | Não | `false` | Impedir o aumento de escala se a imagem for menor que o destino |
| percentage | number | Não | - | Escalonar por porcentagem (por exemplo, 50 para metade do tamanho) |
| preset | string | Não | - | ID de um canvas de rede social da lista abaixo. Define largura e altura e usa `cover` como padrão para `fit` |
| background | string | Não | - | Cor hexadecimal de seis dígitos para o preenchimento com `fit: "contain"` (por exemplo, `"#ffffff"`). Sem ela, formatos com alfa permanecem transparentes e o JPEG é preenchido com preto |

Pelo menos um de `width`, `height`, `percentage` ou `preset` deve ser fornecido. Um preset define o tamanho, então não o envie junto com `width`, `height` ou `percentage`.

### Modos de Ajuste {#fit-modes}

- **contain** - Redimensiona para caber dentro das dimensões, preservando a proporção (pode deixar espaço vazio)
- **cover** - Redimensiona para cobrir as dimensões, preservando a proporção (pode recortar)
- **fill** - Estica para corresponder exatamente às dimensões (ignora a proporção)
- **inside** - Como `contain`, mas apenas reduz a escala, nunca a aumenta
- **outside** - Como `cover`, mas apenas reduz a escala, nunca a aumenta

### Presets de Redes Sociais {#social-media-presets}

Um `preset` nomeia o canvas de uma plataforma e fornece sua largura e altura exatas, então você não precisa calcular os pixels. Um preset sozinho preenche o canvas recortando (`fit: "cover"`). Defina `fit: "contain"` para ajustar com faixas em vez disso e defina `background` para escolher a cor do preenchimento. A API rejeita um ID de preset desconhecido.

- Instagram: `instagram-post-square`, `instagram-story`, `instagram-profile`, `instagram-landscape-post`, `instagram-portrait-post`
- Twitter/X: `x-post-image`, `x-header`, `x-profile`
- Facebook: `facebook-post-image`, `facebook-cover`, `facebook-profile`, `facebook-event-cover`
- YouTube: `youtube-thumbnail`, `youtube-channel-banner`, `youtube-profile`
- LinkedIn: `linkedin-post-image`, `linkedin-banner`, `linkedin-profile`
- TikTok: `tiktok-video-cover`, `tiktok-profile`
- WhatsApp: `whatsapp-profile`
- Pinterest: `pinterest-pin`
- Threads: `threads-post-image`

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"width": 800, "height": 600, "fit": "contain"}'
```

Redimensionar por porcentagem:

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/resize \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"percentage": 50}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/photo.jpg",
  "originalSize": 2450000,
  "processedSize": 980000
}
```

## Notas {#notes}

- A dimensão máxima é de 16383 pixels em qualquer eixo (limite do Sharp/libvips).
- O formato de saída corresponde ao formato de entrada. Entradas HEIC, RAW, PSD e SVG são decodificadas automaticamente antes do processamento.
- A orientação EXIF é aplicada automaticamente antes do redimensionamento.
- O sinalizador `withoutEnlargement` é útil para processamento em lote, onde algumas imagens já podem ser menores que o destino.
