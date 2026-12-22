import type { STAMP_PRESETS } from "@snapotter/shared";
import { PRESET_STAMP_COLOR, PRESET_STAMP_SIZE, STAMP_ARTWORK } from "@/lib/pdf-editor/stamps";

type StampPreset = (typeof STAMP_PRESETS)[number];

const { width: W, height: H } = PRESET_STAMP_SIZE;

/**
 * A preset stamp as the saved file draws it: a red bordered box with the
 * stamp's name in bold capitals. One or two lines, as PyMuPDF breaks them.
 */
export function StampBadge({
  name,
  className,
  testId,
}: {
  name: StampPreset;
  className?: string;
  testId?: string;
}) {
  const lines = STAMP_ARTWORK[name];
  const size = lines.length > 1 ? 17 : 24;
  return (
    <svg
      aria-hidden="true"
      data-testid={testId}
      className={className}
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid meet"
    >
      <rect
        x={2}
        y={2}
        width={W - 4}
        height={H - 4}
        rx={2}
        fill="none"
        stroke={PRESET_STAMP_COLOR}
        strokeWidth={3}
      />
      <text
        textAnchor="middle"
        fontFamily='"Times New Roman", Times, serif'
        fontWeight={700}
        fontSize={size}
        fill={PRESET_STAMP_COLOR}
      >
        {lines.map((line, i) => (
          <tspan
            key={line}
            x={W / 2}
            y={H / 2 + size * 0.35 + (i - (lines.length - 1) / 2) * (size + 1)}
          >
            {line}
          </tspan>
        ))}
      </text>
    </svg>
  );
}
