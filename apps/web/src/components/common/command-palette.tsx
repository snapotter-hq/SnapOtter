import { isToolDisabled, TOOLS } from "@snapotter/shared";
import { FileImage, Search } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { useFuseSearch } from "@/hooks/use-fuse-search";
import { ICON_MAP } from "@/lib/icon-map";
import { getToolDescription, getToolName } from "@/lib/tool-i18n";
import { routeOf } from "@/lib/tool-route";
import { cn } from "@/lib/utils";
import { useCommandPaletteStore } from "@/stores/command-palette-store";
import { useSettingsStore } from "@/stores/settings-store";

/**
 * The app-wide search palette. Mounted once in RootLayout, opened by Cmd/Ctrl+K
 * from any route (the home page keeps focusing its inline box) and by the top
 * nav's search button on touch devices. Picking a result is the first thing
 * that navigates, so the page underneath and any work on it survive the open.
 */
export function CommandPalette() {
  const { t, locale } = useTranslation();
  const navigate = useNavigate();
  const { open, closePalette } = useCommandPaletteStore();
  const disabledTools = useSettingsStore((s) => s.disabledTools);
  const experimentalEnabled = useSettingsStore((s) => s.experimentalEnabled);
  const fetchSettings = useSettingsStore((s) => s.fetch);

  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const listboxId = `${inputId}-listbox`;

  useFocusTrap(dialogRef, open);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    // Shares the store's in-flight request, so opening the palette never adds a
    // second /v1/settings call to what AppLayout already asked for.
    void fetchSettings();
  }, [open, fetchSettings]);

  const visibleTools = useMemo(
    () =>
      TOOLS.filter((tool) => {
        if (tool.disabled) return false;
        if (isToolDisabled(tool.id, disabledTools)) return false;
        if (tool.experimental && !experimentalEnabled) return false;
        return true;
      }),
    [disabledTools, experimentalEnabled],
  );

  const results = useFuseSearch(visibleTools, query, locale, t);
  const isSearching = query.length > 0;
  const activeTool = results[activeIndex];

  useEffect(() => {
    if (!activeTool) return;
    const option = document.getElementById(`${inputId}-option-${activeTool.id}`);
    option?.scrollIntoView?.({ block: "nearest" });
  }, [activeTool, inputId]);

  const select = useCallback(
    (toolId: string) => {
      closePalette();
      navigate(routeOf(toolId));
    },
    [closePalette, navigate],
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePalette();
        return;
      }
      if (!isSearching || results.length === 0) return;
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((index) => (index + 1) % results.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((index) => (index - 1 + results.length) % results.length);
      } else if (event.key === "Home") {
        event.preventDefault();
        setActiveIndex(0);
      } else if (event.key === "End") {
        event.preventDefault();
        setActiveIndex(results.length - 1);
      } else if (event.key === "Enter" && activeTool) {
        event.preventDefault();
        select(activeTool.id);
      }
    },
    [activeTool, closePalette, isSearching, results.length, select],
  );

  if (!open) return null;

  const placeholder = t.commandPalette.placeholder;

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center p-4 pt-[12vh]">
      <button
        type="button"
        tabIndex={-1}
        aria-label={t.common.close}
        onClick={closePalette}
        className="absolute inset-0 bg-black/50 cursor-default"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={placeholder}
        className="relative w-full max-w-xl overflow-hidden rounded-xl border border-border bg-card text-foreground shadow-2xl"
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            id={inputId}
            type="text"
            role="combobox"
            aria-expanded={isSearching && results.length > 0}
            aria-controls={isSearching && results.length > 0 ? listboxId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={
              activeTool && isSearching ? `${inputId}-option-${activeTool.id}` : undefined
            }
            aria-label={placeholder}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            data-testid="command-palette-input"
            className="h-12 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </div>

        {isSearching && results.length > 0 ? (
          <div
            id={listboxId}
            role="listbox"
            aria-label={placeholder}
            className="max-h-[min(60vh,24rem)] overflow-y-auto p-1.5"
          >
            {results.map((tool, index) => {
              const Icon =
                (ICON_MAP[tool.icon] as React.ComponentType<{ className?: string }>) ?? FileImage;
              const active = index === activeIndex;
              return (
                <div
                  key={tool.id}
                  id={`${inputId}-option-${tool.id}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={active}
                  data-testid={`command-palette-option-${tool.id}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    select(tool.id);
                  }}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg px-2.5 py-2 cursor-pointer",
                    active ? "bg-muted" : "hover:bg-muted/60",
                  )}
                >
                  <span className="rounded-md bg-muted p-1.5 shrink-0">
                    <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {getToolName(t, tool.id, tool.name)}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {getToolDescription(t, tool.id, tool.description)}
                    </span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {isSearching ? t.commandPalette.empty : t.commandPalette.hint}
          </p>
        )}
      </div>
    </div>
  );
}
