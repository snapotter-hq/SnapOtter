---
description: "Crie gráficos de barras, de linhas ou de pizza a partir de dados CSV ou JSON."
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 8c8f7d335eab
i18n_hash_version: 2
---

# Criador de Gráficos {#chart-maker}

Crie gráficos de barras, de linhas ou de pizza a partir de dados CSV ou JSON. Retorna uma imagem PNG do gráfico renderizado.

## Endpoint da API {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Aceita dados de formulário multipart com um arquivo CSV ou JSON e um campo JSON `settings`.

## Parâmetros {#parameters}

| Parâmetro | Tipo | Obrigatório | Padrão | Descrição |
|-----------|------|----------|---------|-------------|
| kind | string | Não | `"bar"` | Tipo de gráfico: `bar`, `line`, `pie` |
| title | string | Não | - | Título do gráfico (máximo 120 caracteres) |
| width | integer | Não | `960` | Largura do gráfico em pixels (320-2048) |
| height | integer | Não | `540` | Altura do gráfico em pixels (240-1536) |

## Exemplo de Requisição {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Exemplo de Resposta {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Notas {#notes}

- Envie um arquivo `.csv` ou `.json`. O formato dos dados é lido do conteúdo do arquivo, então um arquivo CSV chamado `.json` ainda é processado.
- A coluna de valores é a coluna mais à direita que contém números em mais da metade das linhas. Uma coluna mais à direita com valores negativos é ignorada, já que os valores do gráfico não podem ser negativos.
- A coluna de rótulos é a coluna mais à esquerda que não contém números em mais da metade das linhas.
- Quando todas as colunas são numéricas, a primeira coluna é usada para rótulos e a última para valores.
- Uma única coluna de números é exibida em gráfico com as linhas numeradas 1, 2, 3.
- A primeira linha é tratada como cabeçalho quando nenhuma de suas células é um número.
- A entrada JSON pode ser um array de objetos (`label` e `value` quando presentes; caso contrário, as colunas são detectadas como em CSV), um objeto de nome para número, ou um array envolvido em uma propriedade, como `{"data": [...]}`.
- Números escritos para exibição, como `"1,200"` e `$40`, são lidos como números.
- Até 100 pontos de dados por padrão, ampliado com `MAX_CHART_DATA_POINTS` (0 remove o limite). Todos os valores devem ser zero ou maiores.
- A saída é sempre uma imagem PNG, independentemente do formato de entrada.
