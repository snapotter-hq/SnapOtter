---
description: "Dedizierte Konvertierungs-Preset-Endpunkte, generiert aus dem SnapOtter-Tool-Katalog."
i18n_source_hash: 0dcd6c6c61d5
i18n_provenance: human
i18n_output_hash: 6bd1f1c78dc6
i18n_hash_version: 2
---

# Konvertierungs-Presets {#conversion-presets}

SnapOtter stellt zusätzlich zu den Basis-Konverter-Tools 121 dedizierte Konvertierungs-Preset-Endpunkte bereit. Jedes Preset legt das Ausgabeformat fest und delegiert an seine Basis-Verarbeitungspipeline, sodass Verhalten, Validierung und Ausgabekontrakt dem unten aufgeführten Basis-Tool entsprechen.

## Muster der API-Endpunkte {#api-endpoint-pattern}

`POST /api/v1/tools/<section>/<presetId>`

Sende `multipart/form-data` mit einem `file`-Teil und einem optionalen JSON-String `settings`. Presets folgen dem Antwortkontrakt des Basis-Tools. Schnelle Presets geben in der Regel `200` mit einer `downloadUrl` zurück, können aber `202` zurückgeben, wenn sie das synchrone Wartefenster überschreiten. Video-Presets und lange Datei-/Dokument-Presets geben `202` zurück und streamen den Fortschritt von `/api/v1/jobs/<jobId>/progress`. PDF-zu-Bild-Presets geben Download-URLs für die Seiten plus eine ZIP-URL zurück.

## Bild-Voreinstellungen {#image-presets}

| Preset-ID | Konvertiert | Route | Basis-Tool | Akzeptierte Eingaben | Optionale Einstellungen |
|-----------|----------|-------|-----------|-----------------|-------------------|
| `jpg-to-png` | JPG zu PNG | `/api/v1/tools/image/jpg-to-png` | `convert` | `.jpg`, `.jpeg` | quality |
| `png-to-jpg` | PNG zu JPG | `/api/v1/tools/image/png-to-jpg` | `convert` | `.png` | quality |
| `jpg-to-webp` | JPG zu WebP | `/api/v1/tools/image/jpg-to-webp` | `convert` | `.jpg`, `.jpeg` | quality |
| `png-to-webp` | PNG zu WebP | `/api/v1/tools/image/png-to-webp` | `convert` | `.png` | quality |
| `webp-to-jpg` | WebP zu JPG | `/api/v1/tools/image/webp-to-jpg` | `convert` | `.webp` | quality |
| `webp-to-png` | WebP zu PNG | `/api/v1/tools/image/webp-to-png` | `convert` | `.webp` | quality |
| `jpg-to-avif` | JPG zu AVIF | `/api/v1/tools/image/jpg-to-avif` | `convert` | `.jpg`, `.jpeg` | quality |
| `png-to-avif` | PNG zu AVIF | `/api/v1/tools/image/png-to-avif` | `convert` | `.png` | quality |
| `webp-to-avif` | WebP zu AVIF | `/api/v1/tools/image/webp-to-avif` | `convert` | `.webp` | quality |
| `heic-to-jpg` | HEIC zu JPG | `/api/v1/tools/image/heic-to-jpg` | `convert` | `.heic`, `.heif`, `.hif` | quality |
| `heic-to-png` | HEIC zu PNG | `/api/v1/tools/image/heic-to-png` | `convert` | `.heic`, `.heif`, `.hif` | quality |
| `heic-to-avif` | HEIC zu AVIF | `/api/v1/tools/image/heic-to-avif` | `convert` | `.heic`, `.heif`, `.hif` | quality |
| `jpg-to-gif` | JPG zu GIF | `/api/v1/tools/image/jpg-to-gif` | `convert` | `.jpg`, `.jpeg` | quality |
| `png-to-gif` | PNG zu GIF | `/api/v1/tools/image/png-to-gif` | `convert` | `.png` | quality |
| `gif-to-jpg` | GIF zu JPG | `/api/v1/tools/image/gif-to-jpg` | `convert` | `.gif` | quality |
| `gif-to-png` | GIF zu PNG | `/api/v1/tools/image/gif-to-png` | `convert` | `.gif` | quality |
| `webp-to-gif` | WebP zu GIF | `/api/v1/tools/image/webp-to-gif` | `convert` | `.webp` | quality |
| `jpg-to-tiff` | JPG zu TIFF | `/api/v1/tools/image/jpg-to-tiff` | `convert` | `.jpg`, `.jpeg` | quality |
| `png-to-tiff` | PNG zu TIFF | `/api/v1/tools/image/png-to-tiff` | `convert` | `.png` | quality |
| `tiff-to-jpg` | TIFF zu JPG | `/api/v1/tools/image/tiff-to-jpg` | `convert` | `.tiff`, `.tif` | quality |
| `tiff-to-png` | TIFF zu PNG | `/api/v1/tools/image/tiff-to-png` | `convert` | `.tiff`, `.tif` | quality |
| `psd-to-jpg` | PSD zu JPG | `/api/v1/tools/image/psd-to-jpg` | `convert` | `.psd` | quality |
| `psd-to-png` | PSD zu PNG | `/api/v1/tools/image/psd-to-png` | `convert` | `.psd` | quality |
| `png-to-eps` | PNG zu EPS | `/api/v1/tools/image/png-to-eps` | `convert` | `.png` | quality |
| `jpg-to-eps` | JPG zu EPS | `/api/v1/tools/image/jpg-to-eps` | `convert` | `.jpg`, `.jpeg` | quality |
| `eps-to-png` | EPS zu PNG | `/api/v1/tools/image/eps-to-png` | `convert` | `.eps` | quality |
| `eps-to-jpg` | EPS zu JPG | `/api/v1/tools/image/eps-to-jpg` | `convert` | `.eps` | quality |
| `png-to-svg` | PNG zu SVG | `/api/v1/tools/image/png-to-svg` | `vectorize` | `.png` | keine |
| `jpg-to-svg` | JPG zu SVG | `/api/v1/tools/image/jpg-to-svg` | `vectorize` | `.jpg`, `.jpeg` | keine |
| `tiff-to-svg` | TIFF zu SVG | `/api/v1/tools/image/tiff-to-svg` | `vectorize` | `.tiff`, `.tif` | keine |
| `psd-to-svg` | PSD zu SVG | `/api/v1/tools/image/psd-to-svg` | `vectorize` | `.psd` | keine |
| `eps-to-svg` | EPS zu SVG | `/api/v1/tools/image/eps-to-svg` | `vectorize` | `.eps` | keine |
| `svg-to-png` | SVG zu PNG | `/api/v1/tools/image/svg-to-png` | `svg-to-raster` | `.svg`, `.svgz` | quality, width, height, dpi, backgroundColor |
| `svg-to-jpg` | SVG zu JPG | `/api/v1/tools/image/svg-to-jpg` | `svg-to-raster` | `.svg`, `.svgz` | quality, width, height, dpi, backgroundColor |
| `jpg-to-pdf` | JPG zu PDF | `/api/v1/tools/image/jpg-to-pdf` | `image-to-pdf` | `.jpg`, `.jpeg` | pageSize, orientation, margin, targetSize, collate |
| `png-to-pdf` | PNG zu PDF | `/api/v1/tools/image/png-to-pdf` | `image-to-pdf` | `.png` | pageSize, orientation, margin, targetSize, collate |
| `heic-to-pdf` | HEIC zu PDF | `/api/v1/tools/image/heic-to-pdf` | `image-to-pdf` | `.heic`, `.heif`, `.hif` | pageSize, orientation, margin, targetSize, collate |
| `tiff-to-pdf` | TIFF zu PDF | `/api/v1/tools/image/tiff-to-pdf` | `image-to-pdf` | `.tiff`, `.tif` | pageSize, orientation, margin, targetSize, collate |
| `webp-to-pdf` | WebP zu PDF | `/api/v1/tools/image/webp-to-pdf` | `image-to-pdf` | `.webp` | pageSize, orientation, margin, targetSize, collate |
| `gif-to-pdf` | GIF zu PDF | `/api/v1/tools/image/gif-to-pdf` | `image-to-pdf` | `.gif` | pageSize, orientation, margin, targetSize, collate |
| `eps-to-pdf` | EPS zu PDF | `/api/v1/tools/image/eps-to-pdf` | `image-to-pdf` | `.eps` | pageSize, orientation, margin, targetSize, collate |

## Video-Voreinstellungen {#video-presets}

| Preset-ID | Konvertiert | Route | Basis-Tool | Akzeptierte Eingaben | Optionale Einstellungen |
|-----------|----------|-------|-----------|-----------------|-------------------|
| `mov-to-mp4` | MOV zu MP4 | `/api/v1/tools/video/mov-to-mp4` | `convert-video` | `.mov` | quality |
| `webm-to-mp4` | WEBM zu MP4 | `/api/v1/tools/video/webm-to-mp4` | `convert-video` | `.webm` | quality |
| `mkv-to-mp4` | MKV zu MP4 | `/api/v1/tools/video/mkv-to-mp4` | `convert-video` | `.mkv` | quality |
| `avi-to-mp4` | AVI zu MP4 | `/api/v1/tools/video/avi-to-mp4` | `convert-video` | `.avi` | quality |
| `mp4-to-mov` | MP4 zu MOV | `/api/v1/tools/video/mp4-to-mov` | `convert-video` | `.mp4` | quality |
| `mp4-to-webm` | MP4 zu WEBM | `/api/v1/tools/video/mp4-to-webm` | `convert-video` | `.mp4` | quality |
| `webm-to-mov` | WEBM zu MOV | `/api/v1/tools/video/webm-to-mov` | `convert-video` | `.webm` | quality |
| `mkv-to-mov` | MKV zu MOV | `/api/v1/tools/video/mkv-to-mov` | `convert-video` | `.mkv` | quality |
| `avi-to-mov` | AVI zu MOV | `/api/v1/tools/video/avi-to-mov` | `convert-video` | `.avi` | quality |
| `mp4-to-avi` | MP4 zu AVI | `/api/v1/tools/video/mp4-to-avi` | `convert-video` | `.mp4` | quality |
| `mov-to-avi` | MOV zu AVI | `/api/v1/tools/video/mov-to-avi` | `convert-video` | `.mov` | quality |
| `mkv-to-avi` | MKV zu AVI | `/api/v1/tools/video/mkv-to-avi` | `convert-video` | `.mkv` | quality |
| `avi-to-mkv` | AVI zu MKV | `/api/v1/tools/video/avi-to-mkv` | `convert-video` | `.avi` | quality |
| `mp4-to-gif` | MP4 zu GIF | `/api/v1/tools/video/mp4-to-gif` | `video-to-gif` | `.mp4` | fps, width, startS, durationS |
| `mov-to-gif` | MOV zu GIF | `/api/v1/tools/video/mov-to-gif` | `video-to-gif` | `.mov` | fps, width, startS, durationS |
| `mkv-to-gif` | MKV zu GIF | `/api/v1/tools/video/mkv-to-gif` | `video-to-gif` | `.mkv` | fps, width, startS, durationS |
| `avi-to-gif` | AVI zu GIF | `/api/v1/tools/video/avi-to-gif` | `video-to-gif` | `.avi` | fps, width, startS, durationS |
| `gif-to-mp4` | GIF zu MP4 | `/api/v1/tools/video/gif-to-mp4` | `gif-to-video` | `.gif` | keine |
| `gif-to-webm` | GIF zu WEBM | `/api/v1/tools/video/gif-to-webm` | `gif-to-video` | `.gif` | keine |
| `gif-to-mov` | GIF zu MOV | `/api/v1/tools/video/gif-to-mov` | `gif-to-video` | `.gif` | keine |
| `mp4-to-mp3` | MP4 zu MP3 | `/api/v1/tools/video/mp4-to-mp3` | `extract-audio` | `.mp4` | keine |
| `mov-to-mp3` | MOV zu MP3 | `/api/v1/tools/video/mov-to-mp3` | `extract-audio` | `.mov` | keine |
| `mkv-to-mp3` | MKV zu MP3 | `/api/v1/tools/video/mkv-to-mp3` | `extract-audio` | `.mkv` | keine |
| `webm-to-mp3` | WEBM zu MP3 | `/api/v1/tools/video/webm-to-mp3` | `extract-audio` | `.webm` | keine |
| `avi-to-mp3` | AVI zu MP3 | `/api/v1/tools/video/avi-to-mp3` | `extract-audio` | `.avi` | keine |
| `mp4-to-wav` | MP4 zu WAV | `/api/v1/tools/video/mp4-to-wav` | `extract-audio` | `.mp4` | keine |
| `mov-to-wav` | MOV zu WAV | `/api/v1/tools/video/mov-to-wav` | `extract-audio` | `.mov` | keine |
| `mp4-to-ogg` | MP4 zu OGG | `/api/v1/tools/video/mp4-to-ogg` | `extract-audio` | `.mp4` | keine |
| `srt-to-vtt` | SRT zu VTT | `/api/v1/tools/video/srt-to-vtt` | `convert-subtitles` | `.srt` | keine |
| `vtt-to-srt` | VTT zu SRT | `/api/v1/tools/video/vtt-to-srt` | `convert-subtitles` | `.vtt` | keine |
| `ass-to-srt` | ASS zu SRT | `/api/v1/tools/video/ass-to-srt` | `convert-subtitles` | `.ass` | keine |
| `srt-to-ass` | SRT zu ASS | `/api/v1/tools/video/srt-to-ass` | `convert-subtitles` | `.srt` | keine |

## Audio-Voreinstellungen {#audio-presets}

| Preset-ID | Konvertiert | Route | Basis-Tool | Akzeptierte Eingaben | Optionale Einstellungen |
|-----------|----------|-------|-----------|-----------------|-------------------|
| `m4a-to-mp3` | M4A zu MP3 | `/api/v1/tools/audio/m4a-to-mp3` | `convert-audio` | `.m4a` | keine |
| `m4a-to-wav` | M4A zu WAV | `/api/v1/tools/audio/m4a-to-wav` | `convert-audio` | `.m4a` | keine |
| `aac-to-mp3` | AAC zu MP3 | `/api/v1/tools/audio/aac-to-mp3` | `convert-audio` | `.aac` | keine |
| `aac-to-wav` | AAC zu WAV | `/api/v1/tools/audio/aac-to-wav` | `convert-audio` | `.aac` | keine |
| `aac-to-flac` | AAC zu FLAC | `/api/v1/tools/audio/aac-to-flac` | `convert-audio` | `.aac` | keine |
| `ogg-to-mp3` | OGG zu MP3 | `/api/v1/tools/audio/ogg-to-mp3` | `convert-audio` | `.ogg` | keine |
| `ogg-to-wav` | OGG zu WAV | `/api/v1/tools/audio/ogg-to-wav` | `convert-audio` | `.ogg` | keine |
| `wav-to-mp3` | WAV zu MP3 | `/api/v1/tools/audio/wav-to-mp3` | `convert-audio` | `.wav` | keine |
| `mp3-to-wav` | MP3 zu WAV | `/api/v1/tools/audio/mp3-to-wav` | `convert-audio` | `.mp3` | keine |
| `flac-to-mp3` | FLAC zu MP3 | `/api/v1/tools/audio/flac-to-mp3` | `convert-audio` | `.flac` | keine |
| `mp3-to-flac` | MP3 zu FLAC | `/api/v1/tools/audio/mp3-to-flac` | `convert-audio` | `.mp3` | keine |
| `mp3-to-ogg` | MP3 zu OGG | `/api/v1/tools/audio/mp3-to-ogg` | `convert-audio` | `.mp3` | keine |
| `mp3-to-m4a` | MP3 zu M4A | `/api/v1/tools/audio/mp3-to-m4a` | `convert-audio` | `.mp3` | keine |
| `wav-to-flac` | WAV zu FLAC | `/api/v1/tools/audio/wav-to-flac` | `convert-audio` | `.wav` | keine |
| `wav-to-ogg` | WAV zu OGG | `/api/v1/tools/audio/wav-to-ogg` | `convert-audio` | `.wav` | keine |
| `wav-to-m4a` | WAV zu M4A | `/api/v1/tools/audio/wav-to-m4a` | `convert-audio` | `.wav` | keine |
| `flac-to-wav` | FLAC zu WAV | `/api/v1/tools/audio/flac-to-wav` | `convert-audio` | `.flac` | keine |
| `flac-to-ogg` | FLAC zu OGG | `/api/v1/tools/audio/flac-to-ogg` | `convert-audio` | `.flac` | keine |
| `flac-to-m4a` | FLAC zu M4A | `/api/v1/tools/audio/flac-to-m4a` | `convert-audio` | `.flac` | keine |
| `ogg-to-flac` | OGG zu FLAC | `/api/v1/tools/audio/ogg-to-flac` | `convert-audio` | `.ogg` | keine |
| `ogg-to-m4a` | OGG zu M4A | `/api/v1/tools/audio/ogg-to-m4a` | `convert-audio` | `.ogg` | keine |
| `m4a-to-flac` | M4A zu FLAC | `/api/v1/tools/audio/m4a-to-flac` | `convert-audio` | `.m4a` | keine |
| `m4a-to-ogg` | M4A zu OGG | `/api/v1/tools/audio/m4a-to-ogg` | `convert-audio` | `.m4a` | keine |
| `aac-to-ogg` | AAC zu OGG | `/api/v1/tools/audio/aac-to-ogg` | `convert-audio` | `.aac` | keine |
| `aac-to-m4a` | AAC zu M4A | `/api/v1/tools/audio/aac-to-m4a` | `convert-audio` | `.aac` | keine |
| `opus-to-mp3` | Opus zu MP3 | `/api/v1/tools/audio/opus-to-mp3` | `convert-audio` | `.opus` | keine |
| `opus-to-wav` | Opus zu WAV | `/api/v1/tools/audio/opus-to-wav` | `convert-audio` | `.opus` | keine |
| `opus-to-flac` | Opus zu FLAC | `/api/v1/tools/audio/opus-to-flac` | `convert-audio` | `.opus` | keine |
| `opus-to-ogg` | Opus zu OGG | `/api/v1/tools/audio/opus-to-ogg` | `convert-audio` | `.opus` | keine |
| `opus-to-m4a` | Opus zu M4A | `/api/v1/tools/audio/opus-to-m4a` | `convert-audio` | `.opus` | keine |
| `wma-to-mp3` | WMA zu MP3 | `/api/v1/tools/audio/wma-to-mp3` | `convert-audio` | `.wma` | keine |
| `wma-to-wav` | WMA zu WAV | `/api/v1/tools/audio/wma-to-wav` | `convert-audio` | `.wma` | keine |
| `wma-to-flac` | WMA zu FLAC | `/api/v1/tools/audio/wma-to-flac` | `convert-audio` | `.wma` | keine |
| `wma-to-ogg` | WMA zu OGG | `/api/v1/tools/audio/wma-to-ogg` | `convert-audio` | `.wma` | keine |
| `wma-to-m4a` | WMA zu M4A | `/api/v1/tools/audio/wma-to-m4a` | `convert-audio` | `.wma` | keine |
| `aiff-to-mp3` | AIFF zu MP3 | `/api/v1/tools/audio/aiff-to-mp3` | `convert-audio` | `.aiff` | keine |
| `aiff-to-wav` | AIFF zu WAV | `/api/v1/tools/audio/aiff-to-wav` | `convert-audio` | `.aiff` | keine |
| `aiff-to-flac` | AIFF zu FLAC | `/api/v1/tools/audio/aiff-to-flac` | `convert-audio` | `.aiff` | keine |
| `aiff-to-ogg` | AIFF zu OGG | `/api/v1/tools/audio/aiff-to-ogg` | `convert-audio` | `.aiff` | keine |
| `aiff-to-m4a` | AIFF zu M4A | `/api/v1/tools/audio/aiff-to-m4a` | `convert-audio` | `.aiff` | keine |

## PDF-Voreinstellungen {#pdf-presets}

| Preset-ID | Konvertiert | Route | Basis-Tool | Akzeptierte Eingaben | Optionale Einstellungen |
|-----------|----------|-------|-----------|-----------------|-------------------|
| `pdf-to-jpg` | PDF zu JPG | `/api/v1/tools/pdf/pdf-to-jpg` | `pdf-to-image` | `.pdf` | dpi, quality, colorMode, pages |
| `pdf-to-png` | PDF zu PNG | `/api/v1/tools/pdf/pdf-to-png` | `pdf-to-image` | `.pdf` | dpi, quality, colorMode, pages |
| `pdf-to-tiff` | PDF zu TIFF | `/api/v1/tools/pdf/pdf-to-tiff` | `pdf-to-image` | `.pdf` | dpi, quality, colorMode, pages |

## Datei-Voreinstellungen {#files-presets}

| Preset-ID | Konvertiert | Route | Basis-Tool | Akzeptierte Eingaben | Optionale Einstellungen |
|-----------|----------|-------|-----------|-----------------|-------------------|
| `excel-to-csv` | Excel zu CSV | `/api/v1/tools/files/excel-to-csv` | `convert-spreadsheet` | `.xlsx`, `.xls` | keine |
| `otf-to-ttf` | OTF zu TTF | `/api/v1/tools/files/otf-to-ttf` | `convert-font` | `.otf` | keine |
| `woff-to-ttf` | WOFF zu TTF | `/api/v1/tools/files/woff-to-ttf` | `convert-font` | `.woff` | keine |
| `woff2-to-ttf` | WOFF2 zu TTF | `/api/v1/tools/files/woff2-to-ttf` | `convert-font` | `.woff2` | keine |
| `ttf-to-woff2` | TTF zu WOFF2 | `/api/v1/tools/files/ttf-to-woff2` | `convert-font` | `.ttf`, `.otf` | keine |

## Hinweise {#notes}

- Presets sind vollwertige API-Endpunkte und auch in Batch-Anfragen gültig, sofern ihre Basis-Route die Batch-Verarbeitung unterstützt.
- Presets, die Videokonvertierung nutzen, können `202 Accepted` zurückgeben; verbinde dich mit dem SSE-Endpunkt für den Job-Fortschritt, bevor du das Ergebnis herunterlädst.
- Für erweiterte Optionen, die ein Preset nicht bereitstellt, rufe das Basis-Konverter-Tool direkt auf und lege das Ausgabeformat in `settings` fest.
