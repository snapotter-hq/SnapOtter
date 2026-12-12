---
description: "Office dosyalarından sayfa ve çalışma kitabı korumasını kaldırın veya bir dosyayı bilinen parolayla şifresini çözün."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 5bc0357b28fe
i18n_hash_version: 2
---

# Office dosyasının kilidini aç {#unlock-office}

Bir Excel dosyasından sayfa ve çalışma kitabı korumasını kaldırın veya parolasını bildiğiniz .xlsx, .docx ya da .pptx dosyasının şifresini çözün.

## API Endpoint {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Bir Office dosyası ve JSON alanı içeren multipart form verisini kabul eder `settings` .

## Parameters {#parameters}

| Parametre | Tür | Gerekli | Varsayılan | Açıklama |
|-----------|------|----------|---------|-------------|
| password | string | No | - | Şifrelenmiş bir dosyanın şifresini çözmek için parola (1-256 karakter) |

## Example Request {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Example Response {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Notes {#notes}

- Sayfa ve çalışma kitabı koruması şifreleme değildir. Parolasız kaldırmak için parola alanını boş bırakın.
- Açılış parolasıyla şifrelenmiş bir dosya için o parolayı ayarlar alanına girin.
- Yalnızca koruma öğeleri kaldırılır. Hücre değerleri, formüller, stiller ve ilişkiler aynı kalır.
- Yanlış parola 400 hatası döndürür ve çıktı dosyası oluşturmaz.
- Eski .xls, .doc ve .ppt dosyaları farklı bir ikili biçim kullanır ve desteklenmez.
