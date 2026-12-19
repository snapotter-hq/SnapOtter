export interface CropBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Padding grows the box by that percent of its own size, half on each side, as
// in subject and face modes. Each edge stops at the image border on its own, so
// an object touching the frame keeps its margin on the other sides rather than
// being shifted off centre the way clampRegion would. Smart Crop's trim mode
// (#1194) and Product Photo Finish (#1195) share it so a margin means the same
// thing in both.
export function growBoxByPercent(
  box: CropBox,
  percent: number,
  imgW: number,
  imgH: number,
): CropBox {
  const marginX = Math.round((box.width * percent) / 200);
  const marginY = Math.round((box.height * percent) / 200);
  const left = Math.max(0, box.left - marginX);
  const top = Math.max(0, box.top - marginY);
  const right = Math.min(imgW, box.left + box.width + marginX);
  const bottom = Math.min(imgH, box.top + box.height + marginY);
  return { left, top, width: right - left, height: bottom - top };
}
