import type { EditObject, InspectLink, PageRef, Rect } from "@snapotter/shared";
import { Link as LinkIcon } from "lucide-react";
import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { useFocusTrap } from "@/hooks/use-focus-trap";
import { format } from "@/lib/format";
import { isAbortError } from "@/lib/pdf-editor/api";
import { newId } from "@/lib/pdf-editor/ids";
import { inspectForRef } from "@/lib/pdf-editor/inspect-pages";
import {
  existingLinks,
  existingLinkTarget,
  type LinkTarget,
  normalizeLinkUrl,
} from "@/lib/pdf-editor/links";
import { displayRotation } from "@/lib/pdf-editor/page-geometry";
import { renderThumbnail } from "@/lib/pdf-editor/pdfjs-doc";
import { cn } from "@/lib/utils";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { type LinkDialogRequest, useEditingStore } from "./editing-store";
import { type LoadedPdf, usePdfDocuments } from "./pdf-documents-context";

const THUMB_WIDTH = 72;

const PageChoice = memo(function PageChoice({
  pageRef,
  index,
  rotation,
  pdf,
  chosen,
  onChoose,
}: {
  pageRef: PageRef;
  index: number;
  rotation: number;
  pdf: LoadedPdf | undefined;
  chosen: boolean;
  onChoose: (pageId: string) => void;
}) {
  const { t } = useTranslation();
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!pdf || pageRef.kind !== "source") return;
    const controller = new AbortController();
    pdf.proxy
      .getPage(pageRef.index + 1)
      .then((page) =>
        renderThumbnail(page, { rotation, width: THUMB_WIDTH * 2, signal: controller.signal }),
      )
      .then((thumb) => setSrc(thumb.dataUrl))
      .catch((err: unknown) => {
        if (!isAbortError(err)) setSrc(null);
      });
    return () => controller.abort();
  }, [pdf, pageRef, rotation]);

  return (
    <button
      type="button"
      aria-pressed={chosen}
      aria-label={format(t.pdfEditor.panels.pageThumbnail, { page: index + 1 })}
      data-testid={`pe-link-page-${index + 1}`}
      onClick={() => onChoose(pageRef.id)}
      className={cn(
        "flex flex-col items-center gap-1 rounded-md p-1.5 hover:bg-muted",
        chosen && "bg-primary/10",
      )}
    >
      <span
        className={cn(
          "block h-24 overflow-hidden rounded-sm bg-white ring-1",
          chosen ? "ring-2 ring-primary" : "ring-black/10",
        )}
        style={{ width: THUMB_WIDTH }}
      >
        {src && <img src={src} alt="" className="h-full w-full object-contain" draggable={false} />}
      </span>
      <span className="text-xs tabular-nums text-muted-foreground">{index + 1}</span>
    </button>
  );
});

type Kind = LinkTarget["kind"];

interface Resolved {
  pageId: string;
  rect: Rect;
  target: LinkTarget | null;
  /** The object being edited, for "edit". */
  object?: Extract<EditObject, { type: "link" }>;
  /** The original link, for "existing". */
  original?: InspectLink;
}

function resolve(request: LinkDialogRequest): Resolved | null {
  const state = usePdfEditorStore.getState();
  if (request.mode === "create")
    return { pageId: request.pageId, rect: request.rect, target: null };
  if (request.mode === "edit") {
    const object = state.doc.objects.find((o) => o.id === request.objectId);
    if (object?.type !== "link") return null;
    return { pageId: object.pageId, rect: object.rect, target: object.target, object };
  }
  const pageRef = state.doc.pages.find((p) => p.id === request.pageId);
  if (pageRef?.kind !== "source") return null;
  const original = existingLinks(
    pageRef,
    inspectForRef(pageRef, state.inspect.pages),
    state.doc.objects,
  ).find((link) => link.xref === request.xref);
  if (!original) return null;
  return {
    pageId: request.pageId,
    rect: original.rect,
    target: existingLinkTarget(state.doc.pages, original, pageRef.source),
    original,
  };
}

function LinkDialogBody({ request, onClose }: { request: LinkDialogRequest; onClose: () => void }) {
  const { t } = useTranslation();
  const labels = t.pdfEditor.link;
  const resolved = useMemo(() => resolve(request), [request]);
  const pages = usePdfEditorStore((s) => s.doc.pages);
  const viewRotation = usePdfEditorStore((s) => s.viewRotation);
  const documents = usePdfDocuments();
  const dialogRef = useRef<HTMLDivElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const errorId = useId();
  const initial = resolved?.target ?? null;
  const [kind, setKind] = useState<Kind>(initial?.kind ?? "url");
  const [url, setUrl] = useState(initial?.kind === "url" ? initial.url : "");
  const [pageId, setPageId] = useState<string | null>(
    initial?.kind === "page" ? initial.pageId : null,
  );
  const [showError, setShowError] = useState(false);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    if (kind === "url") urlRef.current?.focus();
  }, [kind]);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [onClose]);

  if (!resolved) return null;
  const normalized = normalizeLinkUrl(url);
  const target: LinkTarget | null =
    kind === "url"
      ? normalized
        ? { kind: "url", url: normalized }
        : null
      : pageId
        ? { kind: "page", pageId }
        : null;
  const deletable = request.mode !== "create";

  const save = () => {
    if (!target) {
      setShowError(true);
      return;
    }
    const store = usePdfEditorStore.getState();
    if (request.mode === "edit" && resolved.object) {
      store.updateObject(resolved.object.id, { target });
    } else {
      store.addObject(
        {
          id: newId(),
          pageId: resolved.pageId,
          type: "link",
          rect: resolved.rect,
          target,
          ...(resolved.original ? { replacesXref: resolved.original.xref } : {}),
        },
        { select: true },
      );
    }
    onClose();
  };

  const remove = () => {
    const store = usePdfEditorStore.getState();
    if (resolved.object) store.removeObjects([resolved.object.id]);
    else if (resolved.original) {
      store.addObject({
        id: newId(),
        pageId: resolved.pageId,
        type: "annotDelete",
        xref: resolved.original.xref,
      });
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div aria-hidden="true" className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="pe-link-dialog"
        className="relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col rounded-xl border border-border bg-background p-5 text-start shadow-xl"
      >
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
              <LinkIcon size={15} className="text-primary" aria-hidden="true" />
            </span>
            <h2 id={titleId} className="text-sm font-semibold text-foreground">
              {request.mode === "create" ? labels.addTitle : labels.editTitle}
            </h2>
          </div>
          <fieldset
            aria-label={labels.targetLabel}
            className="min-w-0 mt-4 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1"
          >
            {(["url", "page"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                data-testid={`pe-link-kind-${option}`}
                onClick={() => {
                  setKind(option);
                  setShowError(false);
                }}
                className={cn(
                  "rounded-md px-2 py-1.5 text-sm",
                  kind === option
                    ? "bg-background font-medium text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option === "url" ? labels.kindUrl : labels.kindPage}
              </button>
            ))}
          </fieldset>
          {kind === "url" ? (
            <label className="mt-4 block text-sm">
              <span className="mb-1 block font-medium text-foreground">{labels.urlLabel}</span>
              <input
                ref={urlRef}
                type="text"
                inputMode="url"
                autoComplete="url"
                spellCheck={false}
                data-testid="pe-link-url"
                value={url}
                placeholder="https://"
                aria-invalid={showError && !normalized}
                aria-describedby={showError && !normalized ? errorId : undefined}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setShowError(false);
                }}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              />
              {showError && !normalized && (
                <span id={errorId} role="alert" className="mt-1 block text-xs text-destructive">
                  {labels.urlInvalid}
                </span>
              )}
            </label>
          ) : (
            <div className="mt-4 flex min-h-0 flex-col">
              <span className="mb-1 block text-sm font-medium text-foreground">
                {labels.pageLabel}
              </span>
              <fieldset
                aria-label={labels.pageLabel}
                data-testid="pe-link-pages"
                className="min-w-0 grid max-h-72 grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-1 overflow-y-auto"
              >
                {pages.map((ref, index) => (
                  <PageChoice
                    key={ref.id}
                    pageRef={ref}
                    index={index}
                    rotation={displayRotation(ref.rotate, viewRotation)}
                    pdf={ref.kind === "source" ? documents.get(ref.source) : undefined}
                    chosen={ref.id === pageId}
                    onChoose={(id) => {
                      setPageId(id);
                      setShowError(false);
                    }}
                  />
                ))}
              </fieldset>
              {showError && !pageId && (
                <span role="alert" className="mt-1 block text-xs text-destructive">
                  {labels.pageMissing}
                </span>
              )}
            </div>
          )}
          <div className="mt-5 flex items-center gap-2">
            {deletable && (
              <button
                type="button"
                data-testid="pe-link-delete"
                onClick={remove}
                className="rounded-md px-3 py-2 text-sm text-destructive hover:bg-destructive/10"
              >
                {labels.remove}
              </button>
            )}
            <div className="ms-auto flex gap-2">
              <button
                type="button"
                data-testid="pe-link-cancel"
                onClick={onClose}
                className="rounded-md border border-border px-3 py-2 text-sm text-foreground hover:bg-muted"
              >
                {t.common.cancel}
              </button>
              <button
                type="submit"
                data-testid="pe-link-save"
                className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
              >
                {request.mode === "create" ? labels.add : labels.save}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

/** The link dialog, opened by the link tool, Enter on a link, or its properties. */
export function LinkDialog() {
  const request = useEditingStore((s) => s.linkDialog);
  const close = useEditingStore((s) => s.closeLinkDialog);
  if (!request) return null;
  return <LinkDialogBody request={request} onClose={close} />;
}
