import { z } from "zod";

/**
 * A rect on a PDF page, in fractions of the page as displayed (top-left origin,
 * /Rotate and CropBox applied), the way pdf.js reports it in the browser. The
 * Python side maps it to PyMuPDF's unrotated space (doc_place.py). Off-page bleed
 * is tolerated in every direction (a box nudged past an edge or sized larger than
 * the page); PyMuPDF clips the rect to the page. Bounded to keep the rect sane.
 */
export const pagePlacementSchema = z.object({
  page: z.number().int().min(0),
  x: z.number().min(-2).max(2),
  y: z.number().min(-2).max(2),
  w: z.number().min(0).max(4),
  h: z.number().min(0).max(4),
});
