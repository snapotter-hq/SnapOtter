import { create } from "zustand";

/** One handoff makes a pair, so the prompt only appears from the second step on. */
export const AUTOMATION_PROMPT_MIN_STEPS = 2;

interface ToolChainState {
  /**
   * Tool ids handed from one result to the next in this tab, in order. Kept
   * outside `useFileStore` because the handoff calls `setFiles`, which resets
   * that store; the chain has to outlive it.
   */
  steps: string[];
  /**
   * The prompt was accepted or dismissed. One prompt per session is enough;
   * it's an offer, not a nag.
   */
  promptDismissed: boolean;

  /** Count a handoff from one finished result to the next tool. */
  recordHandoff: (sourceToolId: string, targetToolId: string) => void;
  dismissPrompt: () => void;
  reset: () => void;
}

export const useToolChainStore = create<ToolChainState>()((set, get) => ({
  steps: [],
  promptDismissed: false,

  recordHandoff: (sourceToolId, targetToolId) => {
    const { steps } = get();
    // A handoff from a tool that isn't the last step starts a new chain: the
    // person is no longer continuing this sequence. Repeating the last tool
    // (Adjust settings then rerun, then hand off again) does not add a step.
    const base = steps.at(-1) === sourceToolId ? steps : [sourceToolId];
    const next = [...base];
    if (next.at(-1) !== targetToolId) next.push(targetToolId);
    set({ steps: next });
  },

  dismissPrompt: () => set({ promptDismissed: true }),

  reset: () => set({ steps: [], promptDismissed: false }),
}));
