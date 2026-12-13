---
description: "Gere um texto alternativo de uma frase para uma imagem com um modelo BLIP local."
i18n_source_hash: 6f7fa36535d1
i18n_provenance: machine
i18n_output_hash: e80c9255b72d
i18n_hash_version: 2
---

# Texto alternativo com IA {#ai-alt-text}

Descreva uma imagem em uma frase que você possa colar em um atributo `alt`. A legenda roda no seu servidor com um modelo Salesforce BLIP local, então a imagem nunca sai da sua rede.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/image/alt-text`

Aceita dados de formulário multipart com uma imagem e uma string JSON `settings` opcional.

## Parâmetros {#parameters}

| Configuração | Valores | Padrão | Efeito |
|--------------|---------|--------|--------|
| `length` | `short`, `medium`, `detailed` | `short` | Limita o texto a cerca de 80, 140 ou 220 caracteres. |
| `style` | `neutral`, `descriptive` | `neutral` | Neutro traz uma descrição simples. Descritivo pede uma cena mais completa. |

## Exemplo de requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/alt-text \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@photo.jpg" \
  -F 'settings={"length":"short","style":"neutral"}'
```

## O que você recebe {#what-you-get-back}

O resultado é um arquivo `.txt` de texto simples com a legenda. O resultado do job também traz os campos `caption`, `length`, `style` e `truncated`.

## Observações {#notes}

- As legendas são geradas por um modelo. Revise e edite o texto antes de publicar.
- Requer o pacote `blip-image-captioning`. Sem ele, a rota responde `409 FEATURE_NOT_INSTALLED`.
- A primeira requisição carrega o modelo e pode demorar mais.
- Imagens animadas são descritas a partir do primeiro quadro.
