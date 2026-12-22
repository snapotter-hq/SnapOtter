---
description: "बारीक विवरण को संरक्षित करते हुए Real-ESRGAN AI सुपर-रिज़ॉल्यूशन के साथ छवियों को 2x से 4x तक अपस्केल करें।"
i18n_source_hash: 71606aceeb50
i18n_provenance: human
i18n_output_hash: 7792eb9bd73d
i18n_hash_version: 2
---

# इमेज अपस्केलिंग {#image-upscaling}

Real-ESRGAN का उपयोग करके AI सुपर-रिज़ॉल्यूशन संवर्धन। विवरण को संरक्षित करते हुए छवियों को 2x-4x तक अपस्केल करता है।

## API एंडपॉइंट {#api-endpoint}

`POST /api/v1/tools/image/upscale`

**Processing:** असिंक्रोनस (202 लौटाता है, SSE के माध्यम से स्थिति के लिए `/api/v1/jobs/{jobId}/progress` को पोल करें)

**Model bundle:** `upscale-enhance` (5-6 GB)

## पैरामीटर {#parameters}

| पैरामीटर | प्रकार | आवश्यक | डिफ़ॉल्ट | विवरण |
|-----------|------|----------|---------|-------------|
| file | file | हाँ | - | Image फ़ाइल (multipart) |
| scale | number | नहीं | `2` | अपस्केल फ़ैक्टर (उदा., 2, 3, 4) |
| model | string | नहीं | `"auto"` | उपयोग करने के लिए मॉडल (उदा., `auto`, विशिष्ट मॉडल नाम) |
| faceEnhance | boolean | नहीं | `false` | अपस्केलिंग के दौरान फ़ेस एन्हांसमेंट लागू करें |
| denoise | number | नहीं | `0` | डीनॉइज़िंग स्ट्रेंथ (0 = बंद) |
| format | string | नहीं | `"auto"` | आउटपुट फ़ॉर्मेट: `auto`, `png`, `jpg`, `webp`, `tiff`, `gif`, `avif`, `heic`, `heif`, `jxl` |
| quality | number | नहीं | `95` | आउटपुट गुणवत्ता (1-100) |

## उदाहरण अनुरोध {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/image/upscale \
  -F "file=@photo.jpg" \
  -F 'settings={"scale":4,"model":"auto","faceEnhance":true,"format":"png"}'
```

## प्रतिक्रिया {#response}

### प्रारंभिक प्रतिक्रिया (202 Accepted) {#initial-response-202-accepted}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "async": true
}
```

### प्रगति (`/api/v1/jobs/{jobId}/progress` पर SSE) {#progress-sse-at-api-v1-jobs-jobid-progress}

```
event: progress
data: {"phase":"processing","stage":"Upscaling...","percent":60}
```

### अंतिम परिणाम (SSE के माध्यम से) {#final-result-via-sse}

```json
{
  "phase": "complete",
  "percent": 100,
  "result": {
    "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "downloadUrl": "/api/v1/download/{jobId}/photo_4x.png",
    "previewUrl": "/api/v1/download/{jobId}/preview.webp",
    "originalSize": 120000,
    "processedSize": 2400000,
    "width": 4096,
    "height": 4096,
    "method": "realesrgan-x4plus"
  }
}
```

## नोट्स {#notes}

- `upscale-enhance` मॉडल बंडल (5-6 GB) इंस्टॉल होना आवश्यक है।
- उपलब्ध होने पर Real-ESRGAN का उपयोग करता है; यदि AI मॉडल अनुपलब्ध है तो Lanczos इंटरपोलेशन पर वापस चला जाता है।
- GPU के बिना होस्ट पर, [`MAX_CPU_UPSCALE_MP`](/hi/guide/configuration#env-max-cpu-upscale-mp) (डिफ़ॉल्ट रूप से 4 MP) से बड़े इनपुट को पहले Lanczos से उस सबसे बड़े आकार तक घटाया जाता है जिसकी CPU सीमाएँ अनुमति देती हैं, फिर अपस्केल किया जाता है। परिणाम में तब `inputResizedTo` (`{"width":...,"height":...}`) शामिल होता है। यदि घटाया गया परिणाम मूल से बड़ा न होता, तो अनुरोध अस्वीकार कर दिया जाता है।
- बेहतर फ़ेस गुणवत्ता के लिए `faceEnhance` विकल्प अपस्केलिंग के दौरान GFPGAN फ़ेस रीस्टोरेशन लागू करता है।
- गैर-ब्राउज़र-पूर्वावलोकन योग्य आउटपुट फ़ॉर्मेट (HEIC, JXL, TIFF) के लिए, मुख्य आउटपुट के साथ एक WebP पूर्वावलोकन उत्पन्न किया जाता है।
- स्वचालित डिकोडिंग के माध्यम से HEIC/HEIF, RAW, TGA, PSD, EXR, और HDR इनपुट फ़ॉर्मेट का समर्थन करता है।
