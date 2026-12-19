// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { en } from "@snapotter/shared";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiPost, apiGet } = vi.hoisted(() => ({ apiPost: vi.fn(), apiGet: vi.fn() }));

vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  apiPost: (...args: unknown[]) => apiPost(...args),
  apiGet: (...args: unknown[]) => apiGet(...args),
}));

// jsdom has no canvas, and none of these tests are about the QR drawing.
vi.mock("qr-code-styling", () => ({
  default: class {
    append(container: HTMLElement) {
      container.appendChild(document.createElement("canvas"));
    }
  },
}));

import { SignPdfHandoff } from "@/components/tools/sign-pdf-handoff";
import { I18nProvider } from "@/contexts/i18n-context";
import { ApiError } from "@/lib/api";

const copy = en.toolSettings["sign-pdf"].handoff;
const READY_SIGNATURE = "data:image/png;base64,AAAA";

const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const CREATED = {
  sessionId: SESSION_ID,
  token: "phone-token",
  mobilePath: "/sign/phone-token",
  expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
};

function renderHandoff(overrides: { onSignature?: () => void; onClose?: () => void } = {}) {
  const onSignature = overrides.onSignature ?? vi.fn();
  const onClose = overrides.onClose ?? vi.fn();
  render(
    <I18nProvider>
      <SignPdfHandoff jobId="entry-1" onSignature={onSignature} onClose={onClose} />
    </I18nProvider>,
  );
  return { onSignature, onClose };
}

beforeEach(() => {
  apiPost.mockReset();
  apiGet.mockReset();
  apiPost.mockResolvedValue(CREATED);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SignPdfHandoff (#1102)", () => {
  it("creates a session for the current document and shows the QR code", async () => {
    apiGet.mockResolvedValue({ status: "pending", expiresAt: CREATED.expiresAt });
    renderHandoff();

    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(1));
    expect(apiPost).toHaveBeenCalledWith("/v1/tools/pdf/sign-pdf/handoff", { jobId: "entry-1" });
    const qr = await screen.findByTestId("sign-pdf-handoff-qr");
    expect(qr.querySelector("canvas")).not.toBeNull();
    expect(screen.getByText(copy.scan)).toBeInTheDocument();
    expect(screen.getByText(copy.network)).toBeInTheDocument();
  });

  it("polls the authenticated session and hands the signature to the canvas once", async () => {
    apiGet.mockResolvedValue({
      status: "ready",
      signature: READY_SIGNATURE,
      jobId: "entry-1",
      expiresAt: CREATED.expiresAt,
    });
    const onSignature = vi.fn();
    renderHandoff({ onSignature });

    await waitFor(() => expect(onSignature).toHaveBeenCalledTimes(1));
    expect(apiGet).toHaveBeenCalledWith(
      `/v1/tools/pdf/sign-pdf/handoff/${SESSION_ID}?jobId=entry-1`,
    );
    expect(onSignature.mock.calls[0][0]).toMatchObject({ dataUrl: READY_SIGNATURE });
    expect(await screen.findByText(copy.received)).toBeInTheDocument();
  });

  it("waits for a slow poll instead of letting a later one lose the signature (#6475)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // The first poll claims the signature on the server but answers slowly; any
    // poll sent after it would only hear that the signature was already claimed.
    let answerFirst: (value: unknown) => void = () => {};
    apiGet.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerFirst = resolve;
        }),
    );
    apiGet.mockRejectedValue(new ApiError("Signature already delivered", 410, "NOT_FOUND", {}));
    const onSignature = vi.fn();
    renderHandoff({ onSignature });

    await waitFor(() => expect(apiGet).toHaveBeenCalledTimes(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(apiGet).toHaveBeenCalledTimes(1);

    await act(async () => {
      answerFirst({
        status: "ready",
        signature: READY_SIGNATURE,
        jobId: "entry-1",
        expiresAt: CREATED.expiresAt,
      });
    });

    await waitFor(() => expect(onSignature).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(copy.expired)).not.toBeInTheDocument();
    expect(await screen.findByText(copy.received)).toBeInTheDocument();
  });

  it("swaps to the expired state when the session is gone", async () => {
    apiGet.mockRejectedValue(new ApiError("gone", 410, "NOT_FOUND", {}));
    renderHandoff();

    expect(await screen.findByText(copy.expired)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.retry })).toBeInTheDocument();
  });

  it("reports a failed start instead of leaving an empty panel", async () => {
    apiPost.mockRejectedValue(new ApiError("failed", 500, undefined, {}));
    renderHandoff();

    expect(await screen.findByText(copy.startFailed)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: copy.retry })).toBeInTheDocument();
  });

  it("creates a new session when the retry button is used", async () => {
    apiPost.mockRejectedValueOnce(new ApiError("failed", 500, undefined, {}));
    renderHandoff();

    const retry = await screen.findByRole("button", { name: copy.retry });
    apiPost.mockResolvedValueOnce(CREATED);
    apiGet.mockResolvedValue({ status: "pending", expiresAt: CREATED.expiresAt });
    retry.click();

    await waitFor(() => expect(apiPost).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("sign-pdf-handoff-qr")).toBeInTheDocument();
  });

  it("closes from its own button", async () => {
    apiGet.mockResolvedValue({ status: "pending", expiresAt: CREATED.expiresAt });
    const onClose = vi.fn();
    renderHandoff({ onClose });

    await screen.findByTestId("sign-pdf-handoff-qr");
    screen.getByRole("button", { name: copy.close }).click();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
