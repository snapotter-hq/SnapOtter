import { ArrowLeft, ChevronLeft, ChevronRight, Crown, Search } from "lucide-react";
import { useTranslation } from "@/contexts/i18n-context";
import { formatFileSize } from "@/lib/download";
import { format } from "@/lib/format";
import type { DuplicateFileInfo } from "@/stores/duplicate-store";
import { useDuplicateStore } from "@/stores/duplicate-store";

function getBestIndex(
  files: DuplicateFileInfo[],
  groupIndex: number,
  overrides: Record<number, number>,
): number {
  if (groupIndex in overrides) return overrides[groupIndex];
  return files.findIndex((f) => f.isBest);
}

function OverviewGrid() {
  const { t } = useTranslation();
  const { results, setSelectedGroup } = useDuplicateStore();
  if (!results) return null;

  return (
    <div className="w-full h-full overflow-y-auto p-4 space-y-3">
      {/* Summary bar */}
      <div className="flex flex-wrap gap-4 px-4 py-3 bg-muted rounded-lg text-xs items-center">
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">
            {t.toolSettings["find-duplicates-results"].scanned}
          </span>
          <span className="text-foreground font-semibold">{results.totalImages}</span>
        </div>
        <div className="w-px h-4 bg-border" />
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">
            {t.toolSettings["find-duplicates-results"].duplicateGroups}
          </span>
          <span
            data-testid="find-duplicates-group-count"
            className="text-amber-700 dark:text-amber-400 font-semibold"
          >
            {results.duplicateGroups.length}
          </span>
        </div>
        <div className="w-px h-4 bg-border" />
        <div className="flex items-center gap-1.5">
          <span className="text-muted-foreground">
            {t.toolSettings["find-duplicates-results"].unique}
          </span>
          <span
            data-testid="find-duplicates-unique-count"
            className="text-success-ink font-semibold"
          >
            {results.uniqueImages}
          </span>
        </div>
        {results.spaceSaveable > 0 && (
          <>
            <div className="w-px h-4 bg-border" />
            <div className="flex items-center gap-1.5">
              <span className="text-muted-foreground">
                {t.toolSettings["find-duplicates-results"].spaceSaveable}
              </span>
              <span className="text-primary-ink font-semibold">
                {formatFileSize(results.spaceSaveable)}
              </span>
            </div>
          </>
        )}
      </div>

      {results.duplicateGroups.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 gap-3">
          <div className="w-12 h-12 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center">
            <Search className="h-6 w-6 text-success-ink" />
          </div>
          <p className="text-sm font-medium text-foreground">
            {t.toolSettings["find-duplicates-results"].noDuplicatesFound}
          </p>
          <p className="text-xs text-muted-foreground">
            {format(t.toolSettings["find-duplicates-results"].allImagesUnique, {
              count: results.totalImages,
            })}
          </p>
        </div>
      ) : (
        results.duplicateGroups.map((group, gi) => (
          <button
            key={group.groupId}
            type="button"
            onClick={() => setSelectedGroup(gi)}
            className="w-full text-start p-3 rounded-lg bg-muted/50 border border-border hover:border-primary/50 transition-colors"
          >
            <div className="flex justify-between items-center mb-2.5">
              <div className="flex items-center gap-2">
                <span className="bg-yellow-500 text-yellow-950 text-[10px] px-2 py-0.5 rounded font-bold">
                  {format(t.toolSettings["find-duplicates-results"].groupBadge, {
                    id: group.groupId,
                  })}
                </span>
                <span className="text-xs font-medium text-foreground">
                  {format(t.toolSettings["find-duplicates-results"].percentSimilar, {
                    percent: Math.max(...group.files.map((f) => f.similarity)),
                  })}
                </span>
              </div>
              <span className="text-[11px] text-muted-foreground">
                {format(t.toolSettings["find-duplicates-results"].imagesClickToCompare, {
                  count: group.files.length,
                })}
              </span>
            </div>
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {group.files.map((file) => (
                <div key={file.filename} className="shrink-0 w-[140px]">
                  <div
                    className={`relative rounded-md h-[90px] bg-background border-2 overflow-hidden flex items-center justify-center ${
                      file.isBest ? "border-green-500" : "border-transparent"
                    }`}
                  >
                    {file.thumbnail ? (
                      <img
                        src={file.thumbnail}
                        alt={file.filename}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {t.toolSettings["find-duplicates-results"].noPreview}
                      </span>
                    )}
                    {file.isBest && (
                      <span className="absolute top-1 left-1 bg-green-500 text-green-950 text-[9px] px-1.5 py-0.5 rounded font-bold">
                        {t.toolSettings["find-duplicates-results"].bestBadge}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5">
                    <p className="text-[11px] text-foreground truncate">{file.filename}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {file.width}x{file.height} &middot; {formatFileSize(file.fileSize)} &middot;{" "}
                      {file.format.toUpperCase()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </button>
        ))
      )}
    </div>
  );
}

function DetailComparison() {
  const { t } = useTranslation();
  const {
    results,
    selectedGroupIndex,
    bestOverrides,
    setViewMode,
    setSelectedGroup,
    overrideBest,
  } = useDuplicateStore();
  if (!results || results.duplicateGroups.length === 0) return null;

  const group = results.duplicateGroups[selectedGroupIndex];
  const totalGroups = results.duplicateGroups.length;
  const bestIdx = getBestIndex(group.files, selectedGroupIndex, bestOverrides);

  const goPrev = () => {
    if (selectedGroupIndex > 0) setSelectedGroup(selectedGroupIndex - 1);
  };
  const goNext = () => {
    if (selectedGroupIndex < totalGroups - 1) setSelectedGroup(selectedGroupIndex + 1);
  };

  return (
    <div className="w-full h-full overflow-y-auto p-4 space-y-3">
      {/* Navigation bar */}
      <div className="flex justify-between items-center">
        <button
          type="button"
          onClick={() => setViewMode("overview")}
          className="flex items-center gap-1 text-xs text-primary-ink hover:text-primary-ink-strong"
        >
          <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" />
          {t.toolSettings["find-duplicates-results"].backToOverview}
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={goPrev}
            disabled={selectedGroupIndex === 0}
            className="p-1 rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            <ChevronLeft className="h-3.5 w-3.5 rtl:rotate-180" />
          </button>
          <span className="text-xs text-foreground">
            {format(t.toolSettings["find-duplicates-results"].groupOf, {
              current: selectedGroupIndex + 1,
              total: totalGroups,
            })}
          </span>
          <button
            type="button"
            onClick={goNext}
            disabled={selectedGroupIndex === totalGroups - 1}
            className="p-1 rounded border border-border text-muted-foreground hover:text-foreground disabled:opacity-30"
          >
            <ChevronRight className="h-3.5 w-3.5 rtl:rotate-180" />
          </button>
        </div>
        <span className="text-xs font-medium text-amber-700 dark:text-amber-400">
          {format(t.toolSettings["find-duplicates-results"].percentSimilar, {
            percent: Math.max(...group.files.map((f) => f.similarity)),
          })}
        </span>
      </div>

      {/* Large side-by-side images */}
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: `repeat(${Math.min(group.files.length, 3)}, 1fr)` }}
      >
        {group.files.map((file, fi) => {
          const isCurrentBest = fi === bestIdx;
          return (
            <button
              key={file.filename}
              type="button"
              onClick={() => overrideBest(selectedGroupIndex, fi)}
              className="text-start"
              title={
                isCurrentBest
                  ? t.toolSettings["find-duplicates-results"].selectedAsBest
                  : t.toolSettings["find-duplicates-results"].clickToMarkAsBest
              }
            >
              <div
                className={`rounded-lg overflow-hidden border-2 bg-background aspect-[4/3] flex items-center justify-center relative ${
                  isCurrentBest ? "border-green-500" : "border-border hover:border-primary/50"
                }`}
              >
                {file.thumbnail ? (
                  <img
                    src={file.thumbnail}
                    alt={file.filename}
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {t.toolSettings["find-duplicates-results"].noPreview}
                  </span>
                )}
                {isCurrentBest && (
                  <span className="absolute top-2 left-2 bg-green-500 text-green-950 text-[10px] px-2 py-0.5 rounded font-bold flex items-center gap-1">
                    <Crown className="h-3 w-3" />
                    {t.toolSettings["find-duplicates-results"].bestBadge}
                  </span>
                )}
              </div>
              {/* Metadata card */}
              <div className="mt-2 p-2.5 rounded-lg bg-muted border border-border text-xs space-y-1.5">
                <p className="font-medium text-foreground truncate">{file.filename}</p>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1">
                  <span className="text-muted-foreground">
                    {t.toolSettings["find-duplicates-results"].dimensions}
                  </span>
                  <span className="text-foreground text-end">
                    {file.width} x {file.height}
                  </span>
                  <span className="text-muted-foreground">
                    {t.toolSettings["find-duplicates-results"].fileSize}
                  </span>
                  <span className="text-foreground text-end">{formatFileSize(file.fileSize)}</span>
                  <span className="text-muted-foreground">
                    {t.toolSettings["find-duplicates-results"].format}
                  </span>
                  <span className="text-foreground text-end">{file.format.toUpperCase()}</span>
                  <span className="text-muted-foreground">
                    {t.toolSettings["find-duplicates-results"].similarity}
                  </span>
                  <span
                    className={`text-end font-medium ${file.similarity === 100 ? "text-success-ink" : "text-amber-700 dark:text-amber-400"}`}
                  >
                    {file.similarity}%
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {group.files.length > 3 && (
        <p className="text-[10px] text-muted-foreground text-center">
          {format(t.toolSettings["find-duplicates-results"].showingAllImagesInGroup, {
            count: group.files.length,
          })}
        </p>
      )}
    </div>
  );
}

export function FindDuplicatesResults() {
  const { t } = useTranslation();
  const { results, scanning, viewMode } = useDuplicateStore();

  if (scanning) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3">
        <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        <p className="text-sm text-muted-foreground">
          {t.toolSettings["find-duplicates-results"].scanningForDuplicates}
        </p>
      </div>
    );
  }

  if (!results) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3 text-center px-4">
        <Search className="h-10 w-10 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">
          {t.toolSettings["find-duplicates-results"].chooseADetectionModeAnd}
        </p>
      </div>
    );
  }

  return viewMode === "detail" ? <DetailComparison /> : <OverviewGrid />;
}
