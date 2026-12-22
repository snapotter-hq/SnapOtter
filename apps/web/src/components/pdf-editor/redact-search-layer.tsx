import { quadBounds } from "@/lib/pdf-editor/page-text";
import { RedactionBox } from "./objects/redaction-object";
import { usePageGeometry } from "./page-geometry-context";
import { selectPageRedactMarks, useRedactionUi } from "./redaction-store";

/**
 * Where pending "redact all matches" entries hit on one page, as the client
 * search finds them: drawn like marks (or filled, while redactions are
 * previewed). The save's own search decides what is removed.
 */
export function RedactSearchLayer() {
  const geometry = usePageGeometry();
  const marks = useRedactionUi(selectPageRedactMarks(geometry.pageId));
  const preview = useRedactionUi((s) => s.preview);
  if (marks.length === 0) return null;
  const hair = 1 / geometry.scale;
  return (
    <div
      aria-hidden="true"
      data-testid="pe-redact-search-layer"
      className="pointer-events-none absolute inset-0 z-[2]"
      style={{ width: geometry.width, height: geometry.height }}
    >
      <div
        className="absolute h-0 w-0"
        style={{
          left: 0,
          top: 0,
          transform: `matrix(${geometry.uToViewport.join(",")})`,
          transformOrigin: "0 0",
        }}
      >
        {marks.map((mark, index) => (
          <RedactionBox
            // biome-ignore lint/suspicious/noArrayIndexKey: matches are recomputed as a whole
            key={index}
            rect={quadBounds(mark.quad)}
            fill={mark.fill}
            overlayText=""
            filled={preview}
            hair={hair}
            testId="pe-redact-search-mark"
          />
        ))}
      </div>
    </div>
  );
}
