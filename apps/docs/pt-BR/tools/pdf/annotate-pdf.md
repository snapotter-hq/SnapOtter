---
description: "Adicione caixas de texto, retângulos e linhas em qualquer lugar de um PDF."
i18n_source_hash: 0bce56abc159
i18n_provenance: machine
i18n_output_hash: f80fbf668970
i18n_hash_version: 2
---

# Anotar PDF {#annotate-pdf}

Adicione novo texto, retângulos e linhas às páginas de um PDF. No aplicativo, clique em **Adicionar texto e formas**, escolha uma ferramenta e arraste sobre a página. Selecione um item para alterar seu texto, fonte, tamanho, cor, preenchimento ou espessura da linha.

Esta ferramenta apenas adiciona conteúdo novo. Editar o texto que já está no PDF não é compatível. Para remover texto existente, use [Redact PDF](/pt-BR/tools/pdf/redact-pdf).

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/pdf/annotate-pdf`

Aceita dados de formulário multipart com um arquivo PDF e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| items | object[] | Sim | - | 1-200 itens a desenhar. Cada um tem um `kind` igual a `text`, `rect` ou `line`, além dos campos de posicionamento abaixo |

Todo item tem um posicionamento, usando as mesmas frações de página que [Sign PDF](/pt-BR/tools/pdf/sign-pdf):

| Campo | Tipo | Descrição |
|-------|------|-------------|
| page | integer | Índice da página do PDF, começando em zero |
| x, y | number | Canto superior esquerdo como frações da página como exibida (rotação da página e caixa de recorte aplicadas) |
| w, h | number | Largura e altura como frações da página |

Itens de texto (`kind: "text"`):

| Campo | Tipo | Padrão | Descrição |
|-------|------|---------|-------------|
| text | string | - | Até 2000 caracteres. Apenas letras latinas, dígitos e pontuação comum |
| fontSize | number | `12` | Tamanho em pontos, 4-144. O texto que ultrapassaria sua caixa é reduzido até caber |
| font | string | `"helv"` | `helv` (sem serifa), `tiro` (com serifa) ou `cour` (monoespaçada) |
| bold | boolean | `false` | Usar a face em negrito |
| color | string | `"#000000"` | Cor hexadecimal |

Itens de retângulo (`kind: "rect"`): `color` (contorno, padrão `#000000`), `fill` (cor hexadecimal ou `null`, padrão `null`) e `strokeWidth` (pontos, 0-24, padrão `2`).

Itens de linha (`kind: "line"`): `color`, `strokeWidth` (pontos, 0.25-24, padrão `2`) e `flip`. Uma linha vai do canto superior esquerdo da caixa ao canto inferior direito; `flip: true` a faz ir do canto inferior esquerdo ao superior direito.

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/annotate-pdf \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@contract.pdf" \
  -F 'settings={"items": [
    {"kind": "text", "page": 0, "x": 0.1, "y": 0.05, "w": 0.4, "h": 0.05, "text": "Approved", "fontSize": 14, "color": "#0a7f2e"},
    {"kind": "rect", "page": 0, "x": 0.08, "y": 0.04, "w": 0.44, "h": 0.07, "color": "#0a7f2e"},
    {"kind": "line", "page": 0, "x": 0.1, "y": 0.9, "w": 0.3, "h": 0, "strokeWidth": 1}
  ]}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/contract_annotated.pdf",
  "originalSize": 245000,
  "processedSize": 247000,
  "placed": 3
}
```

## Notas {#notes}

- Formato de entrada aceito: `.pdf`.
- Esta é uma ferramenta rápida (síncrona) que retorna o resultado diretamente.
- Os itens são gravados no conteúdo da página, portanto não podem ser editados depois em um visualizador de PDF.
- O texto usa as fontes padrão do PDF, então nada depende de fontes instaladas no servidor. Caracteres fora do intervalo latino são rejeitados com um erro 400.
- Páginas giradas e páginas com caixa de recorte deslocada são tratadas: os posicionamentos são frações da página como um visualizador a mostra.
