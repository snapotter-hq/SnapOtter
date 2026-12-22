import { CalendarDays, FileKey, PenLine, Signature } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "@/contexts/i18n-context";
import { usePdfEditorStore } from "@/stores/pdf-editor-store";
import { SIGN_MODE_OPTION, type SignMode, signMode } from "../sign-actions";
import { useSignUi } from "../sign-store";
import { ActionButton, Section, SectionStack, ToggleButton } from "./controls";

/** The Sign tool's options: what a click places, the chosen picture, and certificate signing. */
export function SignToolProperties() {
  const { t } = useTranslation();
  const labels = t.pdfEditor.sign;
  const mode = usePdfEditorStore((s) => signMode(s.toolOptions));
  const chosen = useSignUi((s) => (mode === "date" ? null : s.chosen[mode]));
  const modes: Array<{ id: SignMode; icon: ReactNode; label: string }> = [
    { id: "signature", icon: <Signature />, label: labels.signature },
    { id: "initials", icon: <PenLine />, label: labels.initials },
    { id: "date", icon: <CalendarDays />, label: labels.date },
  ];

  return (
    <SectionStack testId="pe-properties-sign-tool">
      <Section title={labels.modeLabel}>
        <div className="flex gap-1">
          {modes.map((entry) => (
            <ToggleButton
              key={entry.id}
              label={entry.label}
              pressed={mode === entry.id}
              testId={`pe-sign-mode-${entry.id}`}
              onClick={() =>
                usePdfEditorStore.getState().setToolOptions({ [SIGN_MODE_OPTION]: entry.id })
              }
            >
              {entry.icon}
            </ToggleButton>
          ))}
        </div>
      </Section>
      {mode === "date" ? (
        <p className="text-xs text-muted-foreground">{labels.dateHint}</p>
      ) : (
        <>
          <Section title={mode === "signature" ? labels.current : labels.currentInitials}>
            {chosen ? (
              <div className="flex h-16 items-center justify-center rounded-md border border-border bg-white px-2">
                <img
                  src={chosen}
                  alt=""
                  data-testid="pe-sign-chosen"
                  className="max-h-12 max-w-full object-contain"
                />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">{labels.none}</p>
            )}
            <ActionButton
              testId="pe-sign-choose"
              onClick={() => useSignUi.getState().openDialog(mode)}
            >
              <PenLine />
              {chosen
                ? labels.change
                : mode === "signature"
                  ? labels.choose
                  : labels.chooseInitials}
            </ActionButton>
          </Section>
          <p className="text-xs text-muted-foreground">{labels.hint}</p>
          <p className="text-xs text-muted-foreground">{labels.visualNote}</p>
        </>
      )}
      <Section title={labels.certificateTitle}>
        <p className="text-xs text-muted-foreground">{labels.certificateHint}</p>
        <ActionButton testId="pe-sign-certificate" onClick={() => useSignUi.getState().openCert()}>
          <FileKey />
          {labels.certificate}
        </ActionButton>
      </Section>
    </SectionStack>
  );
}
