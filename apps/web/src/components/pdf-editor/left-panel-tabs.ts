import type { TranslationKeys } from "@snapotter/shared";
import {
  Bookmark,
  Layers,
  LayoutGrid,
  type LucideIcon,
  MessageSquare,
  Paperclip,
  Search,
  Signature,
  SquareX,
} from "lucide-react";
import type { ComponentType } from "react";
import type { PdfEditorLeftPanel } from "@/stores/pdf-editor-store";
import { AttachmentsPanel } from "./panels/attachments-panel";
import { CommentsPanel } from "./panels/comments-panel";
import { LayersPanel } from "./panels/layers-panel";
import { OutlinePanel } from "./panels/outline-panel";
import { PagesPanel } from "./panels/pages-panel";
import { RedactionsPanel } from "./panels/redactions-panel";
import { SearchPanel } from "./panels/search-panel";
import { SignaturesPanel } from "./panels/signatures-panel";

export interface LeftPanelTabProps {
  /**
   * Scroll the viewport to a page by its position in doc.pages (closes the
   * phone sheet); `y` is a U-space point down that page to bring to the top.
   */
  onSelectPage: (index: number, y?: number) => void;
}

export interface LeftPanelTab {
  id: PdfEditorLeftPanel;
  icon: LucideIcon;
  /** Key under t.pdfEditor.panels for the tab's tooltip and heading. */
  labelKey: keyof TranslationKeys["pdfEditor"]["panels"];
  /** Absent until the panel is built; the tab then shows the "not available yet" note. */
  component?: ComponentType<LeftPanelTabProps>;
}

/**
 * Side panel tabs, in display order, shared by the desktop column and the
 * phone panels sheet. A task building a panel sets its `component`; the
 * component fills the panel body (h-full, its own scrolling) and receives
 * LeftPanelTabProps.
 */
export const LEFT_PANEL_TABS: readonly LeftPanelTab[] = [
  { id: "pages", icon: LayoutGrid, labelKey: "pages", component: PagesPanel },
  { id: "outline", icon: Bookmark, labelKey: "outline", component: OutlinePanel },
  { id: "search", icon: Search, labelKey: "search", component: SearchPanel },
  { id: "comments", icon: MessageSquare, labelKey: "comments", component: CommentsPanel },
  { id: "attachments", icon: Paperclip, labelKey: "attachments", component: AttachmentsPanel },
  { id: "layers", icon: Layers, labelKey: "layers", component: LayersPanel },
  { id: "signatures", icon: Signature, labelKey: "signatures", component: SignaturesPanel },
  { id: "redactions", icon: SquareX, labelKey: "redactions", component: RedactionsPanel },
];
