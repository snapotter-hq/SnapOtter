---
description: Fill a PDF's form fields and flatten the result.
---

# Fill PDF Form {#fill-pdf-form}

Type values into a PDF's AcroForm fields and, by default, bake them into the page so the download is no longer an editable form.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/pdf/fill-pdf-form`

Accepts multipart form data with a PDF file and a JSON `settings` field.

## Parameters {#parameters}

| Parameter | Type | Required | Default | Description |
|-----------|------|----------|---------|-------------|
| fields | object | No | `{}` | Field name to value. Keys are the form's AcroForm field names, up to 500 characters each, and the map holds at most 200 entries. |
| flatten | boolean | No | `true` | Bake the filled widgets into the page content. Set to `false` to keep the form editable. |

### Field Values {#field-values}

| Field type | Value |
|------------|-------|
| Text and multiline text | string, up to 20,000 characters |
| Checkbox | boolean (`true` checks it) |
| Radio group | string naming the chosen option, such as `"Yes"` |
| Combo box | string naming the chosen option |
| List box | string, or an array of strings for a multi-select list (up to 100 values, each up to 2,000 characters) |

Names come from the PDF itself. A name shared by several widgets sets the whole group: a radio group takes the option whose on-state you name, and a field repeated on several pages is filled on every page. A field the document marks read-only is left alone and listed in `readOnly`. A requested name the document has no widget for is listed in `unmatched`. Signature fields cannot be typed into, so a requested signature name is ignored and reported as unmatched.

The web app reads the same names when you upload a PDF: it shows every field, leaves read-only ones disabled, skips signatures, and sends the editable values as `fields`.

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/pdf/fill-pdf-form \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@application-form.pdf" \
  -F 'settings={"fields":{"full_name":"Jane Doe","subscribed":true,"plan":"Pro","color_pick":"Yes"},"flatten":true}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/application-form_filled.pdf",
  "originalSize": 185000,
  "processedSize": 172000,
  "filled": 4,
  "unmatched": [],
  "readOnly": []
}
```

## Notes {#notes}

- Accepted input format: `.pdf`.
- This is a fast (synchronous) tool that returns the result directly.
- `flatten` defaults to `true`. Baked values stay visible as static text and the output has no interactive fields. With `flatten: false`, the values stay editable in a PDF viewer.
- `filled` counts the field names the request set. `unmatched` and `readOnly` list requested names that were not written.
- XFA forms are a different format and cannot be filled here; the request fails with `XFA_FORM_UNSUPPORTED`.
- A PDF with no fillable fields, including a scan with no text layer, fails with `NO_FORM_FIELDS`.
- Filling requires PyMuPDF. When it is not installed, the request fails with `ENGINE_UNAVAILABLE` (503).
