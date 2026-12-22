---
description: "Hapus proteksi sheet dan workbook dari file Office, atau dekripsi file dengan kata sandi yang diketahui."
i18n_source_hash: bcf4e9fd1c0a
i18n_provenance: machine
i18n_output_hash: 6064925e7fc9
i18n_hash_version: 2
---

# Buka kunci file Office {#unlock-office}

Hapus proteksi sheet dan workbook dari file Excel, atau dekripsi file .xlsx, .docx, atau .pptx saat Anda mengetahui kata sandinya.

## Endpoint API {#api-endpoint}

`POST /api/v1/tools/files/unlock-office`

Menerima data formulir multipart dengan file Office dan kolom JSON `settings`.

## Parameter {#parameters}

| Parameter | Tipe | Wajib | Default | Deskripsi |
|-----------|------|----------|---------|-------------|
| password | string | Tidak | - | Kata sandi untuk mendekripsi file terenkripsi (1-256 karakter) |

## Contoh Permintaan {#example-request}

```bash
curl -X POST http://localhost:1349/api/v1/tools/files/unlock-office \
  -H "Authorization: Bearer si_your-api-key" \
  -F "file=@budget.xlsx" \
  -F 'settings={}'
```

## Contoh Respons {#example-response}

```json
{
  "jobId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "downloadUrl": "/api/v1/download/a1b2c3d4-e5f6-7890-abcd-ef1234567890/budget_unlocked.xlsx",
  "originalSize": 18200,
  "processedSize": 18140
}
```

## Catatan {#notes}

- Proteksi sheet dan workbook bukan enkripsi. Biarkan kata sandi kosong untuk menghapusnya tanpa kata sandi.
- Untuk file yang dienkripsi dengan kata sandi buka, masukkan kata sandi itu di kolom pengaturan.
- Hanya elemen proteksi yang dihapus. Nilai, rumus, gaya, dan relasi tetap seperti semula.
- Kata sandi yang salah mengembalikan error 400 dan tidak menghasilkan file.
- File .xls, .doc, dan .ppt lama memakai format biner berbeda dan tidak didukung.
