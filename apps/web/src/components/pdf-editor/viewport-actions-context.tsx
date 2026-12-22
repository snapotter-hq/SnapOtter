import { createContext, useContext } from "react";

/** What page-level layers may ask of the scrolling viewport. */
export interface ViewportActions {
  scrollBy: (dx: number, dy: number) => void;
}

const NOOP: ViewportActions = { scrollBy: () => {} };

const ViewportActionsContext = createContext<ViewportActions>(NOOP);

export const ViewportActionsProvider = ViewportActionsContext.Provider;

export function useViewportActions(): ViewportActions {
  return useContext(ViewportActionsContext);
}
