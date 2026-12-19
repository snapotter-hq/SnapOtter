/**
 * Government exam and portal photo/signature specs (#1073).
 *
 * Every row is a size a portal publishes and checks. A rejected upload is
 * usually a few KB over the ceiling, so the numbers here are copied from the
 * authority's own instructions rather than derived, and each row carries the
 * page it came from plus the date someone last read it. Numbers go stale:
 * re-read the source and bump `lastChecked` before trusting a row.
 *
 * The resize panel applies the pixel box. The KB band is shown, not enforced:
 * acting on the ceiling is compress's target size, and the floor needs the
 * minimum-size work in #1065.
 */

export type ExamPresetKind = "photo" | "signature";

/** A box the portal states in pixels, or a physical box rendered at a DPI. */
export type ExamPresetTarget =
  | { widthPx: number; heightPx: number }
  | { widthMm: number; heightMm: number; dpi: number };

export interface ExamPreset {
  id: string;
  /** The authority's short name, shown as-is: SSC, IBPS, U.S. visa. */
  authority: string;
  kind: ExamPresetKind;
  /** Absent when the portal publishes no pixel size, only a KB band. */
  target?: ExamPresetTarget;
  /** Absent when the portal sets only a ceiling. */
  minKb?: number;
  maxKb: number;
  source: {
    label: string;
    url: string;
    /** ISO date the spec was last read at `url`. */
    lastChecked: string;
  };
}

const MM_PER_INCH = 25.4;

function mmToPx(mm: number, dpi: number): number {
  return Math.round((mm / MM_PER_INCH) * dpi);
}

/** The pixel box to produce for a preset, or null when it publishes no size. */
export function examPresetPixels(preset: ExamPreset): { width: number; height: number } | null {
  const target = preset.target;
  if (!target) return null;
  if ("widthPx" in target) return { width: target.widthPx, height: target.heightPx };
  return {
    width: mmToPx(target.widthMm, target.dpi),
    height: mmToPx(target.heightMm, target.dpi),
  };
}

// The cm-based portals publish a physical box, not pixels. Rendering the box
// at 300 DPI gives the pixels the panel fills in, and the results sit inside
// the pixel windows the same portals publish: SSC's 3.5 x 4.5 cm is 413 x 531,
// within GATE's 200 x 260 to 530 x 690.
const DPI = 300;

// Some sources are cycle-scoped: IBPS serves the guidelines from a per-exam
// upload path, and the GATE page names the exam year. Repoint the URL and bump
// `lastChecked` when a new cycle opens rather than editing the numbers alone.
export const EXAM_PRESETS: ExamPreset[] = [
  {
    id: "ssc-photo",
    authority: "SSC",
    kind: "photo",
    target: { widthMm: 35, heightMm: 45, dpi: DPI },
    minKb: 20,
    maxKb: 50,
    source: {
      label: "SSC notice, Junior Engineer Examination 2023",
      url: "https://ssc.nic.in/SSCFileServer/PortalManagement/UploadedFiles/NOTICE_JE_2023_26072023.pdf",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "ssc-signature",
    authority: "SSC",
    kind: "signature",
    target: { widthMm: 40, heightMm: 20, dpi: DPI },
    minKb: 10,
    maxKb: 20,
    source: {
      label: "SSC notice, Junior Engineer Examination 2023",
      url: "https://ssc.nic.in/SSCFileServer/PortalManagement/UploadedFiles/NOTICE_JE_2023_26072023.pdf",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "ibps-photo",
    authority: "IBPS",
    kind: "photo",
    target: { widthPx: 200, heightPx: 230 },
    minKb: 20,
    maxKb: 50,
    source: {
      label: "IBPS guidelines for scanning the photograph and signature",
      url: "https://ibpsreg.ibps.in/idbiesofeb26/uploads/loadpdf.php?file=k7m5p%2BfQ15exvs3cxtzU0M7InJt9sc%2FKYaao1bWrpok%3D",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "ibps-signature",
    authority: "IBPS",
    kind: "signature",
    target: { widthPx: 140, heightPx: 60 },
    minKb: 10,
    maxKb: 20,
    source: {
      label: "IBPS guidelines for scanning the photograph and signature",
      url: "https://ibpsreg.ibps.in/idbiesofeb26/uploads/loadpdf.php?file=k7m5p%2BfQ15exvs3cxtzU0M7InJt9sc%2FKYaao1bWrpok%3D",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "upsc-photo",
    authority: "UPSC",
    kind: "photo",
    minKb: 20,
    maxKb: 200,
    source: {
      label: "UPSC instructions for uploading photo and signature",
      url: "https://upsconline.nic.in/caf/assets/PDF/instruction-photo-signature-upload-upsc.pdf",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "upsc-signature",
    authority: "UPSC",
    kind: "signature",
    target: { widthPx: 350, heightPx: 350 },
    minKb: 20,
    maxKb: 100,
    source: {
      label: "UPSC instructions for uploading photo and signature",
      url: "https://upsconline.nic.in/caf/assets/PDF/instruction-photo-signature-upload-upsc.pdf",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "neet-photo",
    authority: "NEET",
    kind: "photo",
    minKb: 10,
    maxKb: 200,
    source: {
      label: "NEET (UG) 2026 Information Bulletin",
      url: "https://neet.nta.nic.in/document/information-bulletin-english/",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "neet-signature",
    authority: "NEET",
    kind: "signature",
    minKb: 10,
    maxKb: 100,
    source: {
      label: "NEET (UG) 2026 Information Bulletin",
      url: "https://neet.nta.nic.in/document/information-bulletin-english/",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "gate-photo",
    authority: "GATE",
    kind: "photo",
    target: { widthMm: 35, heightMm: 45, dpi: DPI },
    minKb: 5,
    maxKb: 600,
    source: {
      label: "GATE 2026 photograph and signature requirements",
      url: "https://gate2026.iitg.ac.in/photograph-and-signature.html",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "gate-signature",
    authority: "GATE",
    kind: "signature",
    target: { widthPx: 250, heightPx: 80 },
    minKb: 3,
    maxKb: 300,
    source: {
      label: "GATE 2026 photograph and signature requirements",
      url: "https://gate2026.iitg.ac.in/photograph-and-signature.html",
      lastChecked: "2026-12-10",
    },
  },
  {
    id: "us-visa-photo",
    authority: "U.S. visa",
    kind: "photo",
    target: { widthPx: 600, heightPx: 600 },
    maxKb: 240,
    source: {
      label: "U.S. Department of State digital image requirements",
      url: "https://travel.state.gov/content/travel/en/us-visas/visa-information-resources/photos/digital-image-requirements.html",
      lastChecked: "2026-12-10",
    },
  },
];
