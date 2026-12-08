---
description: Create bar, line, or pie charts from CSV or JSON data.
---

# Chart Maker {#chart-maker}

Create bar, line, or pie charts from CSV or JSON data. Returns a PNG image of the rendered chart.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/chart-maker`

Accepts multipart form data with a CSV or JSON file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| kind | string | No | `"bar"` | Chart type: `bar`, `line`, `pie` |
| title | string | No | - | Chart title (max 120 characters) |
| width | integer | No | `960` | Chart width in pixels (320-2048) |
| height | integer | No | `540` | Chart height in pixels (240-1536) |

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

- Upload a `.csv` or `.json` file. The data format is read from the file's content, so a CSV file named `.json` still parses.
- The value column is the rightmost column that holds numbers in more than half its rows. A rightmost column of negative values is passed over, since chart values cannot be negative.
- The label column is the leftmost column that does not hold numbers in more than half its rows.
- When every column is numeric, the first column is used for labels and the last for values.
- A single column of numbers charts with the rows numbered 1, 2, 3.
- The first row is treated as a header when none of its cells is a number.
- JSON input can be an array of objects (`label` and `value` when present, otherwise the columns are detected as for CSV), an object of name to number, or an array wrapped in one property such as `{"data": [...]}`.
- Numbers written for display, such as `"1,200"` and `$40`, are read as numbers.
- Up to 100 data points by default, raised with `MAX_CHART_DATA_POINTS` (0 removes the cap). All values must be zero or greater.
- Output is always a PNG image regardless of input format.
