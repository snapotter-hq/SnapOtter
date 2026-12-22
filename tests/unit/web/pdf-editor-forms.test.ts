import {
  type EditDocument,
  editObjectSchema,
  emptyEditDocument,
  type InspectPage,
  type InspectWidget,
  type PageRef,
} from "@snapotter/shared";
import { describe, expect, it } from "vitest";
import {
  checkboxChecked,
  choiceList,
  choiceOptions,
  contentBox,
  deleteField,
  deleteWidget,
  displayFontSize,
  type FieldView,
  type FormFieldObject,
  fieldDraftErrors,
  fieldFromWidget,
  fieldNameError,
  formsBanner,
  groupExportValues,
  knownFields,
  listValue,
  nextExportValue,
  objectView,
  pageFieldViews,
  radioGroups,
  saveField,
  selectedRadio,
  setFormValue,
  tabOrder,
  textValue,
  widgetView,
} from "../../../apps/web/src/lib/pdf-editor/forms.js";

const PAGE: PageRef = {
  id: "p1",
  kind: "source",
  source: "base",
  index: 0,
  rotate: 0,
  cropBox: null,
};

function widget(
  over: Partial<InspectWidget> & Pick<InspectWidget, "xref" | "name">,
): InspectWidget {
  return {
    fieldType: "text",
    rect: { x0: 0, y0: 0, x1: 100, y1: 20 },
    value: "",
    options: [],
    onState: null,
    required: false,
    readOnly: false,
    multiline: false,
    comb: false,
    password: false,
    maxLength: 0,
    fontSize: 0,
    textColor: "#000000",
    tooltip: "",
    ...over,
  };
}

function inspectPage(widgets: InspectWidget[]): InspectPage {
  return {
    index: 0,
    rotation: 0,
    rect: { x0: 0, y0: 0, x1: 612, y1: 792 },
    mediabox: { x0: 0, y0: 0, x1: 612, y1: 792 },
    cropbox: { x0: 0, y0: 0, x1: 612, y1: 792 },
    transform: [1, 0, 0, -1, 0, 792],
    label: "",
    spans: [],
    widgets,
    annots: [],
    links: [],
  };
}

function field(
  over: Partial<FormFieldObject> & Pick<FormFieldObject, "id" | "name">,
): FormFieldObject {
  return editObjectSchema.parse({
    pageId: "p1",
    type: "formField",
    fieldType: "text",
    rect: { x0: 10, y0: 10, x1: 110, y1: 30 },
    ...over,
  }) as FormFieldObject;
}

function view(name: string, x: number, y: number, extra: Partial<FieldView> = {}): FieldView {
  return {
    ...widgetView("p1", widget({ xref: Math.round(x * 1000 + y), name })),
    rect: { x0: x, y0: y, x1: x + 50, y1: y + 20 },
    ...extra,
  };
}

const doc = (): EditDocument => emptyEditDocument([PAGE]);

describe("pageFieldViews", () => {
  it("lists the file's widgets, then this session's fields", () => {
    const views = pageFieldViews(
      PAGE,
      inspectPage([widget({ xref: 5, name: "a" })]),
      [field({ id: "n1", name: "b" })],
      [],
    );
    expect(views.map((v) => [v.key, v.name])).toEqual([
      ["w5", "a"],
      ["on1", "b"],
    ]);
  });

  it("hides widgets a field replaces and fields queued for deletion", () => {
    const views = pageFieldViews(
      PAGE,
      inspectPage([widget({ xref: 5, name: "a" }), widget({ xref: 6, name: "gone" })]),
      [field({ id: "n1", name: "a", replacesXref: 5 }), field({ id: "n2", name: "gone2" })],
      ["gone", "gone2"],
    );
    expect(views.map((v) => v.key)).toEqual(["on1"]);
  });

  it("gives a non-base page only its own fields", () => {
    const blank: PageRef = {
      id: "p1",
      kind: "blank",
      width: 612,
      height: 792,
      rotate: 0,
      cropBox: null,
    };
    const views = pageFieldViews(blank, undefined, [field({ id: "n1", name: "b" })], []);
    expect(views.map((v) => v.key)).toEqual(["on1"]);
  });
});

describe("tabOrder", () => {
  it("goes top to bottom, then left to right, treating near tops as one row", () => {
    const views = [view("c", 10, 100), view("b", 200, 11), view("a", 10, 10), view("d", 300, 100)];
    expect(tabOrder(views, 0).map((v) => v.name)).toEqual(["a", "b", "c", "d"]);
  });

  it("follows the displayed page when it is turned", () => {
    // Turned 90 degrees clockwise, U x runs down the screen and U y runs right to left.
    const views = [view("top", 10, 500), view("second", 300, 500), view("left", 10, 600)];
    expect(tabOrder(views, 90).map((v) => v.name)).toEqual(["left", "top", "second"]);
    expect(tabOrder(views, 180).map((v) => v.name)).toEqual(["left", "second", "top"]);
    expect(tabOrder(views, 270).map((v) => v.name)).toEqual(["second", "top", "left"]);
  });
});

describe("radio groups and values", () => {
  const red = view("color", 10, 10, { fieldType: "radio", onState: "Red", initial: false });
  const green = view("color", 60, 10, { fieldType: "radio", onState: "Green", initial: true });
  const box = view("ok", 10, 50, { fieldType: "checkbox", onState: "On", initial: false });

  it("groups radio buttons by name", () => {
    const groups = radioGroups([red, box, green]);
    expect([...groups.keys()]).toEqual(["color"]);
    expect(groups.get("color")?.map((v) => v.onState)).toEqual(["Red", "Green"]);
  });

  it("selects the file's choice until a value is set", () => {
    expect(selectedRadio("color", [red, green], {})).toBe("Green");
    expect(selectedRadio("color", [red, green], { color: "Red" })).toBe("Red");
    expect(selectedRadio("color", [red, green], { color: "Off" })).toBeNull();
  });

  it("reads checkbox, text and list values with formValues taking precedence", () => {
    expect(checkboxChecked(box, {})).toBe(false);
    expect(checkboxChecked(box, { ok: true })).toBe(true);
    expect(checkboxChecked(box, { ok: "On" })).toBe(true);
    const text = view("t", 0, 0, { initial: "from file" });
    expect(textValue(text, {})).toBe("from file");
    expect(textValue(text, { t: "typed" })).toBe("typed");
    const list = view("l", 0, 0, { fieldType: "list", initial: ["a"] });
    expect(listValue(list, {})).toEqual(["a"]);
    expect(listValue(list, { l: ["b", "c"] })).toEqual(["b", "c"]);
    expect(listValue(list, { l: "" })).toEqual([]);
  });

  it("collects a group's export values from the file and the session", () => {
    const pages = [PAGE];
    const inspect = new Map([
      [
        "base:0",
        inspectPage([widget({ xref: 7, name: "color", fieldType: "radio", onState: "Red" })]),
      ],
    ]);
    const objects = [field({ id: "n1", name: "color", fieldType: "radio", exportValue: "Blue" })];
    expect(groupExportValues("color", pages, inspect, objects)).toEqual(["Red", "Blue"]);
    expect(nextExportValue(["Choice1", "Choice2"])).toBe("Choice3");
  });
});

describe("fieldNameError", () => {
  const known = new Map<string, InspectWidget["fieldType"]>([
    ["name", "text"],
    ["color", "radio"],
  ]);
  const check = (name: string, extra: Partial<Parameters<typeof fieldNameError>[1]> = {}) =>
    fieldNameError(name, { known, deleted: ["old"], ...extra });

  it("rejects empty, malformed and taken names", () => {
    expect(check("")).toBe("empty");
    expect(check("  ")).toBe("empty");
    expect(check(".a")).toBe("invalid");
    expect(check("a..b")).toBe("invalid");
    expect(check("a.")).toBe("invalid");
    expect(check("x".repeat(257))).toBe("invalid");
    expect(check("name")).toBe("taken");
    expect(check("old")).toBe("deleted");
    expect(check("address.street")).toBeNull();
  });

  it("lets a field keep its own name and radio buttons join a group", () => {
    expect(check("name", { ownName: "name" })).toBeNull();
    expect(check("color", { joinRadioGroup: true })).toBeNull();
    expect(check("name", { joinRadioGroup: true })).toBe("notRadio");
    expect(check("color")).toBe("taken");
  });

  it("knows names from the file and from this session", () => {
    const names = knownFields(
      { fieldNames: [{ name: "far", fieldType: "radio" }] },
      [PAGE],
      new Map([["base:0", inspectPage([widget({ xref: 1, name: "a" })])]]),
      [field({ id: "n1", name: "b", fieldType: "checkbox" })],
    );
    expect([...names]).toEqual([
      ["far", "radio"],
      ["a", "text"],
      ["b", "checkbox"],
    ]);
    // A field on a page not inspected yet still blocks its name.
    expect(fieldNameError("far", { known: names, deleted: [] })).toBe("taken");
    expect(knownFields(null, [PAGE], new Map(), []).size).toBe(0);
  });
});

describe("form commands", () => {
  it("sets a value and skips a no-op", () => {
    const d = doc();
    const command = setFormValue(d, "a", "x");
    expect(command).not.toBeNull();
    const next = command?.apply(d) as EditDocument;
    expect(next.document.formValues).toEqual({ a: "x" });
    expect(setFormValue(next, "a", "x")).toBeNull();
  });

  it("deletes a field's objects, value and file field in one step", () => {
    const start = doc();
    const withField = {
      ...start,
      objects: [field({ id: "n1", name: "a", replacesXref: 4 })],
      document: { ...start.document, formValues: { a: "typed" } },
    };
    const command = deleteField(withField, "a", true);
    const next = command?.apply(withField) as EditDocument;
    expect(next.objects).toEqual([]);
    expect(next.document.formValues).toEqual({});
    expect(next.document.deleteFields).toEqual(["a"]);
    expect(command?.revert(next)).toEqual(withField);
  });

  it("adds a field, then renames it carrying its value", () => {
    const start = doc();
    const created = field({ id: "n1", name: "a" });
    const added = saveField(start, created)?.apply(start) as EditDocument;
    expect(added.objects).toEqual([created]);
    const filled = setFormValue(added, "a", "hi")?.apply(added) as EditDocument;
    const renamed = { ...created, name: "b" };
    const command = saveField(filled, renamed, "a");
    const next = command?.apply(filled) as EditDocument;
    expect(next.objects).toEqual([renamed]);
    expect(next.document.formValues).toEqual({ b: "hi" });
    expect(command?.revert(next)).toEqual(filled);
  });

  it("turns a file widget into a replacing field that keeps its value", () => {
    const checkbox = widgetView(
      "p1",
      widget({ xref: 9, name: "ok", fieldType: "checkbox", onState: "On", value: true }),
    );
    const object = fieldFromWidget(checkbox, "n1");
    expect(object).toMatchObject({
      replacesXref: 9,
      name: "ok",
      fieldType: "checkbox",
      exportValue: "On",
      defaultValue: "On",
    });
    expect(editObjectSchema.safeParse(object).success).toBe(true);
  });

  it("carries labelled options and text style through an edit", () => {
    const combo = widgetView(
      "p1",
      widget({
        xref: 4,
        name: "country",
        fieldType: "combo",
        value: "us",
        options: [
          { value: "us", label: "United States" },
          { value: "ca", label: "ca" },
        ],
        editable: true,
        alignment: "center",
        fontFamily: "tiro",
        textColor: "#ff0000",
      }),
    );
    expect(fieldFromWidget(combo, "n2")).toMatchObject({
      options: [{ value: "us", label: "United States" }, "ca"],
      defaultValue: "us",
      editable: true,
      alignment: "center",
      fontFamily: "tiro",
      textColor: "#ff0000",
    });
    const secret = widgetView("p1", widget({ xref: 5, name: "pin", password: true }));
    const plain = fieldFromWidget(secret, "n3");
    expect(plain).toMatchObject({ password: true });
    expect(plain && "alignment" in plain).toBe(false);
    expect(plain && "textColor" in plain).toBe(false);
  });

  it("deletes one radio button of the file by xref, or one made here", () => {
    const start = doc();
    const kid = view("color", 10, 10, { fieldType: "radio", xref: 7, onState: "Red" });
    const marked = deleteWidget(start, kid, "d1")?.apply(start) as EditDocument;
    expect(marked.objects).toEqual([{ id: "d1", pageId: "p1", type: "widgetDelete", xref: 7 }]);
    expect(
      pageFieldViews(
        PAGE,
        inspectPage([widget({ xref: 7, name: "color", fieldType: "radio" })]),
        marked.objects,
        [],
      ),
    ).toEqual([]);

    const made = field({ id: "n1", name: "size", fieldType: "radio", replacesXref: 8 });
    const withMade = { ...start, objects: [made] };
    const command = deleteWidget(withMade, objectView(made), "d2");
    const next = command?.apply(withMade) as EditDocument;
    expect(next.objects).toEqual([{ id: "d2", pageId: "p1", type: "widgetDelete", xref: 8 }]);
    expect(command?.revert(next)).toEqual(withMade);
  });
});

describe("choices, rotation and layout", () => {
  it("converts options between strings, pairs and value/label lists", () => {
    const list = choiceList(["a", { value: "b", label: "Bee" }]);
    expect(list).toEqual([
      { value: "a", label: "a" },
      { value: "b", label: "Bee" },
    ]);
    expect(choiceOptions(list)).toEqual(["a", { value: "b", label: "Bee" }]);
  });

  it("turns a new field by its page's rotation and swaps its content box", () => {
    const made = field({ id: "n1", name: "t", rect: { x0: 0, y0: 0, x1: 20, y1: 100 } });
    const turned = objectView(made, 90);
    expect(turned.rotation).toBe(90);
    expect(contentBox(turned)).toEqual({ width: 100, height: 20 });
    expect(objectView(made, -90).rotation).toBe(270);
    expect(contentBox(objectView(made))).toEqual({ width: 20, height: 100 });
    const page: PageRef = { ...PAGE, rotate: 270 };
    expect(pageFieldViews(page, undefined, [made], [])[0].rotation).toBe(270);
    expect(widgetView("p1", widget({ xref: 2, name: "w", rotation: 180 })).rotation).toBe(180);
  });

  it("checks labelled options by their export values", () => {
    const known = new Map<string, InspectWidget["fieldType"]>();
    const context = { known, deleted: [], ownName: null, groupExports: [], urlValid: true };
    const combo = field({
      id: "n1",
      name: "plan",
      fieldType: "combo",
      options: [
        { value: "a", label: "Alpha" },
        { value: "a", label: "Again" },
      ],
    });
    expect(fieldDraftErrors(combo, context).options).toBe("duplicate");
    expect(
      fieldDraftErrors({ ...combo, options: [{ value: "a", label: " " }] }, context).options,
    ).toBe("empty");
    expect(
      fieldDraftErrors({ ...combo, options: [{ value: "a", label: "Alpha" }, "b"] }, context),
    ).toEqual({});
  });
});

it("sizes automatic text from the field height", () => {
  const box = (y1: number) => ({ x0: 0, y0: 0, x1: 100, y1 });
  expect(
    displayFontSize({
      fontSize: 9,
      rect: box(10),
      multiline: false,
      fieldType: "text",
      rotation: 0,
    }),
  ).toBe(9);
  expect(
    displayFontSize({
      fontSize: 0,
      rect: box(20),
      multiline: false,
      fieldType: "text",
      rotation: 0,
    }),
  ).toBe(12);
  expect(
    displayFontSize({
      fontSize: 0,
      rect: box(200),
      multiline: true,
      fieldType: "text",
      rotation: 0,
    }),
  ).toBe(12);
  expect(
    displayFontSize({
      fontSize: 0,
      rect: box(42),
      multiline: false,
      fieldType: "list",
      rotation: 0,
    }),
  ).toBe(12);
});

describe("fieldDraftErrors", () => {
  const known = new Map<string, InspectWidget["fieldType"]>([
    ["color", "radio"],
    ["name", "text"],
  ]);
  const context = { known, deleted: [], ownName: null, groupExports: ["Red"], urlValid: true };

  it("checks export values within a radio group", () => {
    const radio = field({ id: "n1", name: "color", fieldType: "radio", exportValue: "Red" });
    expect(fieldDraftErrors(radio, context)).toEqual({ exportValue: "taken" });
    expect(fieldDraftErrors({ ...radio, exportValue: "Blue" }, context)).toEqual({});
    expect(fieldDraftErrors({ ...radio, exportValue: "Off" }, context)).toEqual({
      exportValue: "off",
    });
    expect(fieldDraftErrors({ ...radio, name: "name", exportValue: "Blue" }, context)).toEqual({
      name: "taken",
    });
  });

  it("needs distinct, non-empty options for choice fields and a valid button URL", () => {
    const combo = field({ id: "n1", name: "plan", fieldType: "combo", options: [] });
    expect(fieldDraftErrors(combo, context).options).toBe("empty");
    expect(fieldDraftErrors({ ...combo, options: ["a", "a "] }, context).options).toBe("duplicate");
    expect(fieldDraftErrors({ ...combo, options: ["a", "b"] }, context)).toEqual({});
    const button = field({
      id: "n2",
      name: "go",
      fieldType: "button",
      buttonAction: { kind: "url", url: "https://example.com" },
    });
    expect(fieldDraftErrors(button, { ...context, urlValid: false })).toEqual({ url: "invalid" });
  });
});

describe("formsBanner", () => {
  it("shows for forms and XFA, with the scripts note until it was seen", () => {
    expect(formsBanner(null, false, false)).toBeNull();
    expect(formsBanner({ hasForms: false, xfa: false }, false, false)).toBeNull();
    expect(formsBanner({ hasForms: true, xfa: false }, false, false)).toEqual({
      xfa: false,
      scriptsNote: true,
    });
    expect(formsBanner({ hasForms: true, xfa: true }, false, true)).toEqual({
      xfa: true,
      scriptsNote: false,
    });
    expect(formsBanner({ hasForms: false, xfa: true }, false, true)?.xfa).toBe(true);
    expect(formsBanner({ hasForms: true, xfa: true }, true, false)).toBeNull();
  });
});
