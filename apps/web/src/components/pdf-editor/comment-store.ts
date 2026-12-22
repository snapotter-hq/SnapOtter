import { create } from "zustand";
import { type CommentFilter, NO_FILTER } from "@/lib/pdf-editor/comments";

/*
 * View state of commenting: the comment popup open on one annotation object,
 * the thread open in the comments panel, and the panel's filter. Document
 * changes go through the editor store (comment-actions.ts).
 */

interface CommentState {
  /** The annotation object whose comment popup is open. */
  popupId: string | null;
  /** Key (comments.ts targetKey) of the thread the comments panel shows. */
  thread: string | null;
  filter: CommentFilter;
  /** The signed-in user's name, which the server records as the author of new comments. */
  author: string;
  setAuthor: (author: string) => void;
  openPopup: (objectId: string) => void;
  closePopup: () => void;
  openThread: (key: string | null) => void;
  setFilter: (patch: Partial<CommentFilter>) => void;
  reset: () => void;
}

export const useCommentStore = create<CommentState>()((set) => ({
  popupId: null,
  thread: null,
  filter: NO_FILTER,
  author: "",
  setAuthor: (author) => set({ author }),
  openPopup: (popupId) => set({ popupId }),
  closePopup: () => set({ popupId: null }),
  openThread: (thread) => set({ thread }),
  setFilter: (patch) => set((state) => ({ filter: { ...state.filter, ...patch } })),
  reset: () => set({ popupId: null, thread: null, filter: NO_FILTER }),
}));
