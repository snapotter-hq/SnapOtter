---
description: "根据 CSV 或 JSON 数据创建柱状图、折线图或饼图。"
i18n_source_hash: 91941b1e86f7
i18n_provenance: machine
i18n_output_hash: 0ec127054e4a
i18n_hash_version: 2
---

# Chart Maker {#chart-maker}

根据 CSV 或 JSON 数据创建柱状图、折线图或饼图。返回渲染图表的 PNG 图片。

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

接受包含 CSV 或 JSON 文件和 JSON `settings` 字段的 multipart 表单数据。

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| kind | string | No | `"bar"` | 图表类型：`bar`、`line`、`pie` |
| title | string | No | - | 图表标题（最多 120 个字符） |
| width | integer | No | `960` | 图表宽度（单位像素，320-2048） |
| height | integer | No | `540` | 图表高度（单位像素，240-1536） |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/chart-maker \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@sales.csv" \
  -F 'settings={"kind": "line", "title": "Monthly Sales", "width": 960, "height": 540}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/sales_chart.png",
  "originalSize": 1024,
  "processedSize": 48500
}
```

## Notes {#notes}

- 上传 `.csv` 或 `.json` 文件。数据格式从文件内容读取，因此名为 `.json` 的 CSV 文件仍会被解析。
- 数值列是行中超过一半含有数字的最右侧列。最右侧的列若含负值会被跳过，因为图表值不能为负。
- 标签列是行中超过一半不含数字的最左侧列。
- 当所有列都是数值时，第一列用于标签，最后一列用于数值。
- 单列数字会以编号 1、2、3 的行绘制图表。
- 当第一行没有任何单元格是数字时，该行被视为表头。
- JSON 输入可以是对象数组（存在 `label` 和 `value` 时使用它们，否则按 CSV 的方式检测列）、名称到数值的对象，或包裹在单个属性中的数组，例如 `{"data": [...]}`。
- 为显示而写的数字，例如 `"1,200"` 和 `$40`，会作为数字读取。
- 默认最多 100 个数据点，可通过 `MAX_CHART_DATA_POINTS` 提高（0 表示取消上限）。所有值必须大于或等于零。
- 无论输入格式如何，输出始终是 PNG 图片。
