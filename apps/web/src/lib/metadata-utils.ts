import type { TranslationKeys } from "@snapotter/shared";
import { currentTranslations } from "@/lib/current-translations";
import { format } from "@/lib/format";

type ExifLabelKey = keyof TranslationKeys["commonUi"]["metadataGrid"]["fields"];

/** Which translated label each common EXIF, IPTC or XMP key shows. */
const EXIF_LABEL_KEYS: Record<string, ExifLabelKey> = {
  Make: "cameraMake",
  Model: "cameraModel",
  Software: "software",
  DateTime: "dateTime",
  ModifyDate: "dateModified",
  DateTimeOriginal: "dateTaken",
  CreateDate: "dateCreated",
  DateTimeDigitized: "dateDigitized",
  ExposureTime: "exposureTime",
  FNumber: "fNumber",
  FocalLength: "focalLength",
  FocalLengthIn35mmFormat: "focalLength35mm",
  FocalLengthIn35mmFilm: "focalLength35mm",
  ExposureCompensation: "exposureBias",
  ExposureBiasValue: "exposureBias",
  MeteringMode: "meteringMode",
  Flash: "flash",
  WhiteBalance: "whiteBalance",
  ExposureMode: "exposureMode",
  SceneCaptureType: "sceneType",
  Contrast: "contrast",
  Saturation: "saturation",
  Sharpness: "sharpness",
  DigitalZoomRatio: "digitalZoom",
  ImageWidth: "width",
  ImageHeight: "height",
  ImageLength: "height",
  Orientation: "orientation",
  XResolution: "xResolution",
  YResolution: "yResolution",
  ResolutionUnit: "resolutionUnit",
  ColorSpace: "colorSpace",
  ExifImageWidth: "pixelWidth",
  ExifImageHeight: "pixelHeight",
  PixelXDimension: "pixelWidth",
  PixelYDimension: "pixelHeight",
  Artist: "artist",
  Copyright: "copyright",
  ImageDescription: "description",
  LensMake: "lensMake",
  LensModel: "lensModel",
  LensInfo: "lensInfo",
  BodySerialNumber: "bodySerial",
  CameraOwnerName: "cameraOwner",
  // IPTC
  ObjectName: "title",
  Headline: "headline",
  Keywords: "keywords",
  City: "city",
  "Province-State": "stateProvince",
  "Country-PrimaryLocationName": "country",
  CopyrightNotice: "copyrightNotice",
  "By-line": "creator",
  Caption: "caption",
  // XMP
  Subject: "subjectKeywords",
  Title: "title",
  Description: "description",
  Creator: "creator",
  Rights: "rights",
};

/** The label for a metadata key, or the key itself when it has no friendly name. */
export function exifLabel(t: TranslationKeys, key: string): string {
  if (key === "ISOSpeedRatings") return "ISO";
  const labelKey = EXIF_LABEL_KEYS[key];
  return labelKey ? t.commonUi.metadataGrid.fields[labelKey] : key;
}

/** Keys to skip in display (internal/binary/redundant) */
export const SKIP_KEYS = new Set([
  "ExifToolVersion",
  "FileName",
  "Directory",
  "FileSize",
  "FileModifyDate",
  "FileAccessDate",
  "FileInodeChangeDate",
  "FilePermissions",
  "FileType",
  "FileTypeExtension",
  "MIMEType",
  "SourceFile",
  "ExifByteOrder",
  "ThumbnailImage",
  "ThumbnailOffset",
  "ThumbnailLength",
  "PreviewImage",
  "MakerNote",
  "PrintImageMatching",
]);

export function isDisplayableMetadataEntry(key: string, value: unknown): boolean {
  return (
    !SKIP_KEYS.has(key) &&
    !key.startsWith("_") &&
    value !== undefined &&
    value !== null &&
    String(value) !== ""
  );
}

export function countDisplayableMetadata(data: Record<string, unknown> | null | undefined): number {
  if (!data) return 0;
  let count = 0;
  for (const [k, v] of Object.entries(data)) {
    if (isDisplayableMetadataEntry(k, v)) count++;
  }
  return count;
}

export function formatExifValue(
  key: string,
  value: unknown,
  t: TranslationKeys = currentTranslations(),
): string {
  if (value === null || value === undefined) return "N/A";
  if (typeof value === "string") return value;
  if (typeof value === "number") {
    if (key === "ExposureTime" && value > 0 && value < 1) {
      return `1/${Math.round(1 / value)}s`;
    }
    if (key === "FNumber") return `f/${value}`;
    if (key === "FocalLength" || key === "FocalLengthIn35mmFormat") return `${value}mm`;
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length <= 6) {
      return value.map(String).join(", ");
    }
    return format(t.commonUi.metadataGrid.valueList, { count: value.length });
  }
  return String(value);
}

export function exifStr(exif: Record<string, unknown> | null | undefined, key: string): string {
  const v = exif?.[key];
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  return "";
}
