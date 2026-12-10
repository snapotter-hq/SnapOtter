import { describe, expect, it } from "vitest";
import {
  annotationsToFormFields,
  type PdfJsWidgetAnnotation,
  pagesToFormFields,
} from "@/lib/pdf-form-fields";

function widget(overrides: PdfJsWidgetAnnotation): PdfJsWidgetAnnotation {
  return { subtype: "Widget", ...overrides };
}

describe("annotationsToFormFields", () => {
  it("maps text fields and keeps the value, multiline flag and read-only bit", () => {
    const fields = annotationsToFormFields(
      [
        widget({ fieldName: "full_name", fieldType: "Tx", fieldValue: "" }),
        widget({
          fieldName: "notes",
          fieldType: "Tx",
          fieldValue: "line one",
          multiLine: true,
          readOnly: true,
        }),
      ],
      0,
    );

    expect(fields).toEqual([
      {
        name: "full_name",
        type: "text",
        page: 0,
        value: "",
        readOnly: false,
        required: false,
        multiline: false,
      },
      {
        name: "notes",
        type: "text",
        page: 0,
        value: "line one",
        readOnly: true,
        required: false,
        multiline: true,
      },
    ]);
  });

  it("maps a checkbox by its on-state, not by truthiness", () => {
    const [off] = annotationsToFormFields(
      [
        widget({
          fieldName: "subscribed",
          fieldType: "Btn",
          checkBox: true,
          fieldValue: "Off",
          exportValue: "Yes",
        }),
      ],
      0,
    );
    const [on] = annotationsToFormFields(
      [
        widget({
          fieldName: "subscribed",
          fieldType: "Btn",
          checkBox: true,
          fieldValue: "Yes",
          exportValue: "Yes",
        }),
      ],
      0,
    );

    expect(off).toMatchObject({ type: "checkbox", value: false });
    expect(on).toMatchObject({ type: "checkbox", value: true });
  });

  it("merges a radio group's widgets into one field with every option", () => {
    const fields = annotationsToFormFields(
      [
        widget({
          fieldName: "color",
          fieldType: "Btn",
          radioButton: true,
          fieldValue: "Off",
          exportValue: "Yes",
        }),
        widget({
          fieldName: "color",
          fieldType: "Btn",
          radioButton: true,
          fieldValue: "No",
          exportValue: "No",
        }),
      ],
      0,
    );

    expect(fields).toEqual([
      {
        name: "color",
        type: "radio",
        page: 0,
        value: "No",
        readOnly: false,
        required: false,
        options: [
          { value: "Yes", label: "Yes" },
          { value: "No", label: "No" },
        ],
      },
    ]);
  });

  it("maps combo boxes and multi-select list boxes", () => {
    const fields = annotationsToFormFields(
      [
        widget({
          fieldName: "plan",
          fieldType: "Ch",
          fieldValue: ["Pro"],
          options: [
            { exportValue: "Free", displayValue: "Free" },
            { exportValue: "Pro", displayValue: "Pro" },
          ],
        }),
        widget({
          fieldName: "countries",
          fieldType: "Ch",
          fieldValue: ["US", "CA"],
          multiSelect: true,
          options: [
            { exportValue: "US", displayValue: "United States" },
            { exportValue: "CA", displayValue: "Canada" },
          ],
        }),
      ],
      1,
    );

    expect(fields[0]).toMatchObject({
      type: "choice",
      page: 1,
      value: "Pro",
      multiple: false,
      options: [
        { value: "Free", label: "Free" },
        { value: "Pro", label: "Pro" },
      ],
    });
    expect(fields[1]).toMatchObject({
      type: "choice",
      value: ["US", "CA"],
      multiple: true,
      options: [
        { value: "US", label: "United States" },
        { value: "CA", label: "Canada" },
      ],
    });
  });

  it("keeps signature fields out of the editable set and drops push buttons", () => {
    const fields = annotationsToFormFields(
      [
        widget({ fieldName: "sig", fieldType: "Sig", readOnly: true }),
        widget({ fieldName: "print", fieldType: "Btn", pushButton: true }),
      ],
      0,
    );

    expect(fields).toEqual([
      {
        name: "sig",
        type: "signature",
        page: 0,
        value: "",
        readOnly: true,
        required: false,
      },
    ]);
  });

  it("names the page each field lives on", () => {
    const fields = pagesToFormFields([
      [widget({ fieldName: "first", fieldType: "Tx" })],
      [widget({ fieldName: "second", fieldType: "Tx" })],
    ]);
    expect(fields.map((field) => [field.name, field.page])).toEqual([
      ["first", 0],
      ["second", 1],
    ]);
  });
});
