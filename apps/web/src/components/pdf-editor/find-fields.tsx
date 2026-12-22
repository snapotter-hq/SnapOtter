import { CaseSensitive, ChevronDown, ChevronUp, Loader2, WholeWord } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "@/contexts/i18n-context";
import { format } from "@/lib/format";
import { cn } from "@/lib/utils";
import { replaceAllMatches, replaceHit } from "./search-actions";
import { type SearchSurface, selectActiveHit, useSearchStore } from "./search-store";

interface FindFieldsProps {
  /** Show the replacement field and the replace buttons. */
  replace: boolean;
  /** Scroll the viewport to a page by its position in doc.pages. */
  onShowPage: (index: number) => void;
  /** Which surface this is: field ids and focus requests are per surface. */
  surface: SearchSurface;
}

function OptionToggle({
  label,
  pressed,
  onClick,
  testId,
  children,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  testId: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      data-testid={testId}
      onClick={onClick}
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-border [&_svg]:h-4 [&_svg]:w-4",
        pressed ? "bg-primary/15 text-foreground" : "text-muted-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}

/**
 * The find (and optionally replace) fields shared by the search panel and the
 * find and replace dialog: query, match case, whole words, the match counter
 * with previous and next, and the replace actions.
 */
export function FindFields({ replace, onShowPage, surface }: FindFieldsProps) {
  const idPrefix = `pe-${surface}`;
  const { t } = useTranslation();
  const labels = t.pdfEditor.search;
  const query = useSearchStore((s) => s.query);
  const replacement = useSearchStore((s) => s.replacement);
  const caseSensitive = useSearchStore((s) => s.caseSensitive);
  const wholeWord = useSearchStore((s) => s.wholeWord);
  const status = useSearchStore((s) => s.status);
  const total = useSearchStore((s) => s.hits.length);
  const active = useSearchStore((s) => s.active);
  const focusRequest = useSearchStore((s) =>
    s.focusRequest.surface === surface ? s.focusRequest.n : 0,
  );
  const [busy, setBusy] = useState(false);
  const findRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (focusRequest === 0) return;
    findRef.current?.focus();
    findRef.current?.select();
  }, [focusRequest]);

  const step = (delta: 1 | -1) => {
    const store = useSearchStore.getState();
    store.step(delta);
    const hit = selectActiveHit(useSearchStore.getState());
    if (hit) onShowPage(hit.pageIndex);
  };

  const onFindKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    step(event.shiftKey ? -1 : 1);
  };

  const replaceOne = async () => {
    const hit = selectActiveHit(useSearchStore.getState());
    if (!hit || busy) return;
    setBusy(true);
    try {
      const ok = await replaceHit(hit).catch(() => false);
      if (!ok) toast.error(labels.replaceFailed, { id: "pdf-editor-replace" });
    } finally {
      setBusy(false);
    }
  };

  const counter =
    status === "searching"
      ? labels.searching
      : query.trim() === ""
        ? ""
        : total === 0
          ? labels.noResults
          : format(labels.counter, { current: active + 1, total });

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={`${idPrefix}-find`} className="sr-only">
        {labels.find}
      </label>
      <input
        ref={findRef}
        id={`${idPrefix}-find`}
        type="search"
        data-testid="pe-search-input"
        value={query}
        placeholder={labels.findPlaceholder}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => useSearchStore.getState().setQuery(event.target.value)}
        onKeyDown={onFindKey}
        className="h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground"
      />
      <div className="flex items-center gap-1">
        <OptionToggle
          label={labels.matchCase}
          testId="pe-search-case"
          pressed={caseSensitive}
          onClick={() => useSearchStore.getState().setOptions({ caseSensitive: !caseSensitive })}
        >
          <CaseSensitive />
        </OptionToggle>
        <OptionToggle
          label={labels.wholeWord}
          testId="pe-search-whole-word"
          pressed={wholeWord}
          onClick={() => useSearchStore.getState().setOptions({ wholeWord: !wholeWord })}
        >
          <WholeWord />
        </OptionToggle>
        <span
          data-testid="pe-search-counter"
          aria-live="polite"
          className="ms-1 flex flex-1 items-center gap-1 truncate text-xs tabular-nums text-muted-foreground"
        >
          {status === "searching" && (
            <Loader2 size={12} className="animate-spin" aria-hidden="true" />
          )}
          {counter}
        </span>
        <button
          type="button"
          aria-label={labels.previous}
          title={labels.previous}
          data-testid="pe-search-prev"
          disabled={total === 0}
          onClick={() => step(-1)}
          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-40"
        >
          <ChevronUp size={16} />
        </button>
        <button
          type="button"
          aria-label={labels.next}
          title={labels.next}
          data-testid="pe-search-next"
          disabled={total === 0}
          onClick={() => step(1)}
          className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted disabled:opacity-40"
        >
          <ChevronDown size={16} />
        </button>
      </div>
      {replace && (
        <>
          <label
            htmlFor={`${idPrefix}-replace`}
            className="text-xs font-medium text-muted-foreground"
          >
            {labels.replaceWith}
          </label>
          <input
            id={`${idPrefix}-replace`}
            type="text"
            data-testid="pe-replace-input"
            value={replacement}
            placeholder={labels.replacePlaceholder}
            autoComplete="off"
            onChange={(event) => useSearchStore.getState().setReplacement(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void replaceOne();
              }
            }}
            className="h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm text-foreground"
          />
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="pe-replace-one"
              disabled={total === 0 || active < 0 || busy}
              onClick={() => void replaceOne()}
              className="h-9 flex-1 rounded-md border border-border px-3 text-sm font-medium text-foreground hover:bg-muted disabled:opacity-40"
            >
              {labels.replace}
            </button>
            <button
              type="button"
              data-testid="pe-replace-all"
              disabled={total === 0}
              onClick={() => replaceAllMatches()}
              className="h-9 flex-1 rounded-md bg-primary px-3 text-sm font-medium text-foreground hover:bg-primary/90 disabled:opacity-40"
            >
              {labels.replaceAll}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
