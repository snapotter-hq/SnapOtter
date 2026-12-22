"""AcroForm editing for the pdf editor: fill values, create, replace and delete fields.

Appearances are regenerated (Widget.update) so values show in viewers that
ignore /NeedAppearances; that flag is never set here.

PyMuPDF has no radio GROUP API (it writes one top-level field per button and a
bad string /V), and it names every on-state "Yes". Buttons are therefore
restructured by hand after creation: a radio group becomes one parent field
(/T name, /Kids) whose kids are bare widgets, and each checkbox or radio kid has
its on-state renamed to its exportValue in /AP /N. Button values are written
straight into /V and /AS rather than through Widget.update(), which would
regenerate the appearance under the default "Yes" name.

Field names containing dots stay one flat /T (no intermediate parents); that
reads back identically through PyMuPDF and pdf.js.

Pages are expected at rotation 0 when fields are created. Filling derotates
temporarily on its own.
"""

import re

from pdfedit_common import (
    InputError,
    choice_options,
    decode_name,
    hex_to_rgb,
    load_fitz,
    rect,
    require_unrotated,
    warning,
)

FLAG_READONLY = 1
FLAG_REQUIRED = 2
FLAG_MULTILINE = 4096
FLAG_COMB = 1 << 24
FLAG_PASSWORD = 1 << 13
FLAG_EDIT = 1 << 18
FLAG_MULTISELECT = 1 << 21
FLAG_RADIO_GROUP = (1 << 15) | (1 << 14)  # Radio + NoToggleToOff, as Acrobat writes it
_TRUTHY = {"true", "on", "yes", "1"}
_OFF = "Off"


def _pdf_name(value):
    """A PDF name object for `value`, with #XX escapes for everything outside the safe set."""
    out = ["/"]
    for byte in value.encode("utf-8"):
        char = chr(byte)
        safe = 0x21 <= byte <= 0x7E and char not in "#()<>[]{}/%"
        out.append(char if safe else f"#{byte:02X}")
    return "".join(out)


def _ref_list(xrefs):
    return "[" + " ".join(f"{x} 0 R" for x in xrefs) + "]"


def _parse_refs(text):
    return [int(n) for n in re.findall(r"(\d+) 0 R", text or "")]


def _del_keys(doc, xref, *keys):
    """Remove dictionary keys. xref_set_key(..., "null") would store a null
    object instead, which pdf.js reads as a present key that blocks inheritance."""
    fitz = load_fitz()
    obj = fitz.mupdf.pdf_load_object(fitz._as_pdf_document(doc), xref)
    for key in keys:
        fitz.mupdf.pdf_dict_dels(obj, key)


def _catalog(doc):
    return doc.pdf_catalog()


def _read_fields(doc):
    """The /AcroForm /Fields xrefs (empty when the document has no AcroForm)."""
    kind, value = doc.xref_get_key(_catalog(doc), "AcroForm/Fields")
    if kind == "xref":
        return _parse_refs(doc.xref_object(int(value.split()[0]), compressed=True))
    return _parse_refs(value) if kind == "array" else []


def _write_fields(doc, xrefs):
    """Write /AcroForm /Fields. A path-style xref_set_key through an indirect
    AcroForm stores the array as a string, so the AcroForm object is addressed
    directly when it is indirect."""
    cat = _catalog(doc)
    kind, value = doc.xref_get_key(cat, "AcroForm")
    owner, path = (
        (int(value.split()[0]), "Fields")
        if kind == "xref"
        else (cat, "AcroForm/Fields")
    )
    fkind, fvalue = doc.xref_get_key(owner, path)
    if fkind == "xref":
        doc.update_object(int(fvalue.split()[0]), _ref_list(xrefs))
    else:
        doc.xref_set_key(owner, path, _ref_list(xrefs))


def _add_to_fields(doc, xref):
    fields = _read_fields(doc)
    if xref not in fields:
        _write_fields(doc, [*fields, xref])


def _remove_from_fields(doc, xref):
    fields = _read_fields(doc)
    if xref in fields:
        _write_fields(doc, [x for x in fields if x != xref])


def _parent_xref(doc, xref):
    kind, value = doc.xref_get_key(xref, "Parent")
    return int(value.split()[0]) if kind == "xref" else None


def _kids(doc, xref):
    kind, value = doc.xref_get_key(xref, "Kids")
    return _parse_refs(value) if kind == "array" else []


def _holder(doc, xref):
    """The field object that owns /V for a widget: the widget itself when it
    carries its own /T (or has no parent), else the nearest ancestor that does."""
    while doc.xref_get_key(xref, "T")[0] == "null":
        parent = _parent_xref(doc, xref)
        if parent is None:
            break
        xref = parent
    return xref


def _detach(doc, xref):
    """Remove a field or widget object from /Fields or from its parent's /Kids,
    pruning ancestors left without kids."""
    parent = _parent_xref(doc, xref)
    if parent is None:
        _remove_from_fields(doc, xref)
        return
    remaining = [k for k in _kids(doc, parent) if k != xref]
    if remaining:
        doc.xref_set_key(parent, "Kids", _ref_list(remaining))
    else:
        _detach(doc, parent)


def _on_state(widget):
    """The name that selects a checkbox or radio widget, or None."""
    state = widget.on_state()
    if not isinstance(state, str):
        names = [n for n in (widget.button_states().get("normal") or []) if n != _OFF]
        state = names[0] if names else None
    return decode_name(state) if state else None


def _rename_on_state(doc, xref, export_value):
    """Rename the 'Yes' appearance state PyMuPDF wrote to the export value."""
    if export_value == "Yes":
        return
    off = doc.xref_get_key(xref, "AP/N/Off")[1]
    on = doc.xref_get_key(xref, "AP/N/Yes")[1]
    doc.xref_set_key(xref, "AP/N", f"<</Off {off} {_pdf_name(export_value)} {on}>>")


def _set_button_state(doc, widgets_xrefs, holder, on_name):
    """Select the kid whose on-state is `on_name` (None clears the group)."""
    for xref, state in widgets_xrefs:
        doc.xref_set_key(xref, "AS", _pdf_name(state) if state == on_name else "/Off")
    doc.xref_set_key(holder, "V", _pdf_name(on_name) if on_name else "/Off")


def _all_widgets(doc):
    for page in doc:
        for widget in page.widgets() or []:
            yield page, widget


def _field_flags(fitz, obj):
    flags = 0
    if obj.get("readOnly"):
        flags |= FLAG_READONLY
    if obj.get("required"):
        flags |= FLAG_REQUIRED
    kind = obj["fieldType"]
    if kind == "text":
        if obj.get("multiline"):
            flags |= FLAG_MULTILINE
        if obj.get("comb") and int(obj.get("maxLength") or 0) > 0:
            flags |= FLAG_COMB
        if obj.get("password"):
            flags |= FLAG_PASSWORD
    elif kind == "combo" and obj.get("editable"):
        flags |= FLAG_EDIT
    elif kind == "list" and obj.get("multiSelect"):
        flags |= FLAG_MULTISELECT
    return flags


_FONTS = {"helv": "Helv", "tiro": "TiRo", "cour": "Cour"}
_ALIGNMENT = {"left": 0, "center": 1, "right": 2}
_TEXT_KINDS = ("text", "combo", "list")


_WIDGET_TYPES = {
    "text": "PDF_WIDGET_TYPE_TEXT",
    "checkbox": "PDF_WIDGET_TYPE_CHECKBOX",
    "radio": "PDF_WIDGET_TYPE_RADIOBUTTON",
    "combo": "PDF_WIDGET_TYPE_COMBOBOX",
    "list": "PDF_WIDGET_TYPE_LISTBOX",
    "signature": "PDF_WIDGET_TYPE_SIGNATURE",
    "button": "PDF_WIDGET_TYPE_BUTTON",
}


def _new_widget(fitz, obj, rotation=0):
    widget = fitz.Widget()
    widget.field_type = getattr(fitz, _WIDGET_TYPES[obj["fieldType"]])
    widget.field_name = obj["name"]
    widget.rect = _swapped(rect(obj["rect"]), rotation)
    widget.field_label = obj.get("tooltip") or ""
    widget.field_flags = _field_flags(fitz, obj)
    kind = obj["fieldType"]
    if kind in ("checkbox", "radio"):
        # PyMuPDF rejects a button added while its value is unset or already on.
        widget.field_value = False
    if kind in (*_TEXT_KINDS, "button"):
        if obj.get("textColor"):
            widget.text_color = hex_to_rgb(obj["textColor"])
        widget.text_font = _FONTS.get(obj.get("fontFamily") or "helv", "Helv")
    if kind == "text":
        widget.text_maxlen = int(obj.get("maxLength") or 0)
        widget.text_fontsize = float(obj.get("fontSize") or 0)
        if obj.get("defaultValue"):
            widget.field_value = obj["defaultValue"]
    elif kind in ("combo", "list"):
        widget.choice_values = _choice_entries(obj.get("options") or [])
        widget.text_fontsize = float(obj.get("fontSize") or 0)
        default = obj.get("defaultValue")
        if default:
            widget.field_value = default
    elif kind == "button":
        widget.button_caption = obj.get("buttonLabel") or ""
    return widget


def _choice_entries(options):
    """/Opt entries: a plain string when the label is the export value, else an
    [export, display] pair, which viewers show by its label and store by export."""
    entries = []
    for option in options:
        if isinstance(option, dict):
            value, label = (
                str(option["value"]),
                str(option.get("label", option["value"])),
            )
            entries.append(value if label == value else [value, label])
        else:
            entries.append(str(option))
    return entries


def _choice_export(choice):
    """The export value of a Widget.choice_values entry (a string or a pair)."""
    return str(choice[0]) if isinstance(choice, (list, tuple)) else str(choice)


def _set_default(doc, xref, value):
    """/DV mirrors the initial value so a form reset returns to it."""
    if value not in (None, ""):
        doc.xref_set_key(
            xref, "DV", value if value.startswith("/") else _pdf_string(value)
        )


def _pdf_string(value):
    fitz = load_fitz()
    return fitz.get_pdf_str(value)


def _apply_button_action(doc, xref, action):
    kind = (action or {}).get("kind", "none")
    if kind == "reset":
        doc.xref_set_key(xref, "A", "<</S/ResetForm>>")
    elif kind == "url":
        doc.xref_set_key(xref, "A", f"<</S/URI/URI{_pdf_string(action['url'])}>>")


def _is_on(obj, export_value):
    default = str(obj.get("defaultValue") or "")
    return default == export_value or default.lower() in _TRUTHY


def _create_single(fitz, page, obj, rotation=0):
    """Create one non-radio field; returns the widget annot's xref."""
    kind = obj["fieldType"]
    if kind == "checkbox":
        _check_export(obj.get("exportValue") or "Yes")
    annot = page.add_widget(_new_widget(fitz, obj, rotation))
    doc = page.parent
    xref = annot.xref
    if kind in _TEXT_KINDS:
        _align(page, xref, obj.get("alignment"))
    if kind == "checkbox":
        export = obj.get("exportValue") or "Yes"
        _rename_on_state(doc, xref, export)
        _set_default(doc, xref, _pdf_name(export) if _is_on(obj, export) else None)
        _set_button_state(
            doc, [(xref, export)], xref, export if _is_on(obj, export) else None
        )
    elif kind == "button":
        _apply_button_action(doc, xref, obj.get("buttonAction"))
    elif kind in ("text", "combo", "list"):
        _set_default(doc, xref, obj.get("defaultValue"))
    _set_rotation(page, xref, rect(obj["rect"]), rotation)
    return xref


def _swapped(box, rotation):
    """The box a widget is laid out in: turned a quarter, its width and height trade places."""
    fitz = load_fitz()
    if rotation in (90, 270):
        return fitz.Rect(box.x0, box.y0, box.x0 + box.height, box.y0 + box.width)
    return box


_AP_MATRIX = {
    90: "[0 1 -1 0 {w} 0]",
    180: "[-1 0 0 -1 {w} {h}]",
    270: "[0 -1 1 0 0 {h}]",
}


def fitz_rect(box):
    return load_fitz().Rect(box)


def _mk_rotation(doc, xref):
    kind, value = doc.xref_get_key(xref, "MK/R")
    return int(value) % 360 if kind == "int" else 0


def _set_rotation(page, xref, box, rotation):
    """Turn a widget made for a rotated page upright for the viewer.

    The appearance was laid out for the swapped box (_new_widget), /Rect holds
    the real one, and /MK /R plus the AP /Matrix rotate the stream back. Once /MK /R
    is set, a later Widget.update() lays the appearance out rotated by itself.
    """
    if rotation not in _AP_MATRIX:
        return
    doc = page.parent
    if rotation in (90, 270):
        pdf_box = fitz_rect(box) * ~page.transformation_matrix
        pdf_box.normalize()
        doc.xref_set_key(
            xref,
            "Rect",
            f"[{pdf_box.x0:g} {pdf_box.y0:g} {pdf_box.x1:g} {pdf_box.y1:g}]",
        )
    if doc.xref_get_key(xref, "MK")[0] == "null":
        doc.xref_set_key(xref, "MK", f"<</R {rotation}>>")
    else:
        doc.xref_set_key(xref, "MK/R", str(rotation))
    matrix = _AP_MATRIX[rotation].format(w=round(box.width, 4), h=round(box.height, 4))
    kind, value = doc.xref_get_key(xref, "AP/N")
    streams = [int(value.split()[0])] if kind == "xref" else _parse_refs(value)
    # update() keeps the BBox an appearance already had, so it is set as well.
    bw, bh = (
        (box.height, box.width) if rotation in (90, 270) else (box.width, box.height)
    )
    bbox = f"[0 0 {round(bw, 4):g} {round(bh, 4):g}]"
    for stream in streams:
        doc.xref_set_key(stream, "Matrix", matrix)
        doc.xref_set_key(stream, "BBox", bbox)


def _align(page, xref, alignment):
    """/Q, then the appearance is rebuilt because MuPDF reads it when drawing the text."""
    quad = _ALIGNMENT.get(alignment or "left", 0)
    if quad == 0:
        return
    page.parent.xref_set_key(xref, "Q", str(quad))
    for widget in page.widgets():
        if widget.xref == xref:
            widget.update()
            return


def _check_export(value):
    if value == _OFF:
        raise InputError("exportValue cannot be 'Off'", "INVALID_SETTINGS")


def _existing_radio_parent(doc, name, skip=()):
    for _page, widget in _all_widgets(doc):
        if widget.xref in skip or widget.field_name != name:
            continue
        if widget.field_type != load_fitz().PDF_WIDGET_TYPE_RADIOBUTTON:
            continue
        parent = _parent_xref(doc, widget.xref)
        if parent is not None:
            return parent
    return None


def _create_radio_group(fitz, page, objs, rotation=0):
    """Create the kids of one radio group (same name on one page); returns
    {objectId: xref}. Joins an existing group of that name when there is one."""
    doc = page.parent
    exports = [(o.get("exportValue") or "Yes") for o in objs]
    for export in exports:
        _check_export(export)
    if len(set(exports)) != len(exports):
        raise InputError(
            f"radio group '{objs[0]['name']}' repeats an exportValue",
            "INVALID_SETTINGS",
        )
    name = objs[0]["name"]
    parent = _existing_radio_parent(doc, name)
    created = []
    for obj, export in zip(objs, exports):
        xref = page.add_widget(_new_widget(fitz, obj, rotation)).xref
        _rename_on_state(doc, xref, export)
        created.append((obj, export, xref))
    # add_widget wrote each kid as its own top-level field.
    for _obj, _export, xref in created:
        _remove_from_fields(doc, xref)
    first = objs[0]
    if parent is None:
        parent = doc.get_new_xref()
        flags = FLAG_RADIO_GROUP
        if first.get("readOnly"):
            flags |= FLAG_READONLY
        if first.get("required"):
            flags |= FLAG_REQUIRED
        doc.update_object(parent, f"<</FT/Btn/Ff {flags}/T{_pdf_string(name)}/V/Off>>")
        _add_to_fields(doc, parent)
    siblings = _kids(doc, parent)
    for _obj, _export, xref in created:
        _del_keys(doc, xref, "T", "FT", "Ff", "V", "TU")
        doc.xref_set_key(xref, "Parent", f"{parent} 0 R")
        siblings.append(xref)
    doc.xref_set_key(parent, "Kids", _ref_list(siblings))
    if first.get("tooltip"):
        doc.xref_set_key(parent, "TU", _pdf_string(first["tooltip"]))
    selected = next(
        (export for obj, export, _x in created if _is_on(obj, export)), None
    )
    if selected is not None:
        states = [(x, _state_name(doc, x)) for x in siblings]
        _set_button_state(doc, states, parent, selected)
        _set_default(doc, parent, _pdf_name(selected))
    else:
        for _obj, _export, xref in created:
            doc.xref_set_key(xref, "AS", "/Off")
    for obj, _export, xref in created:
        _set_rotation(page, xref, rect(obj["rect"]), rotation)
    return {obj.get("id"): xref for obj, _export, xref in created}


def _state_name(doc, xref):
    """The on-state name of a radio/checkbox widget by xref (its non-Off /AP /N key)."""
    kind, value = doc.xref_get_key(xref, "AP/N")
    names = re.findall(r"/([^\s/<>\[\]()]+)\s+\d+ 0 R", value) if kind == "dict" else []
    for raw in names:
        if raw != _OFF:
            return decode_name(raw)
    return None


def delete_widget_by_xref(page, xref):
    """Delete one widget from the page and from the field tree. False when the
    xref is not a widget of this page."""
    for widget in page.widgets() or []:
        if widget.xref == xref:
            _delete_widget(page, widget)
            return True
    return False


def _delete_widget(page, widget):
    doc = page.parent
    xref = widget.xref
    parent = _parent_xref(doc, xref)
    page.delete_widget(widget)
    if parent is not None:
        _detach(doc, xref)
    else:
        _remove_from_fields(doc, xref)


def create_fields(page, objs, warnings, rotation=0):
    """Create the formField objects of one page; returns {objectId: xref}.

    `replacesXref` is an OUTPUT xref (the orchestrator translates source xrefs
    through build_document's xref_map). The old widget is deleted first, so
    editing a field is delete + recreate under the same name.

    `page` is at rotation 0 while fields are made; `rotation` is the page's
    final /Rotate, so the new widgets read upright once it is restored.
    """
    rotation = int(rotation) % 360
    fitz = load_fitz()
    require_unrotated(page, "pdfedit_forms")
    result = {}
    for obj in objs:
        old = obj.get("replacesXref")
        if old and not delete_widget_by_xref(page, old):
            warnings.append(
                warning(
                    "ANNOT_NOT_FOUND",
                    obj.get("id"),
                    "the form field to replace was not found",
                )
            )
    existing = _field_types(page.parent)
    groups = {}
    for obj in objs:
        name = obj["name"]
        # A radio joins a radio group of its name on purpose; anything else
        # sharing a name shares the value, which is rarely what was meant.
        if name in existing and not (
            obj["fieldType"] == "radio" and existing[name] == "radio"
        ):
            warnings.append(
                warning(
                    "FIELD_NAME_CONFLICT",
                    obj.get("id"),
                    f"a form field named '{name}' already exists; the two share one value",
                )
            )
        existing.setdefault(name, "radio" if obj["fieldType"] == "radio" else "other")
        if obj["fieldType"] == "radio":
            groups.setdefault(name, []).append(obj)
        else:
            result[obj.get("id")] = _create_single(fitz, page, obj, rotation)
    for group in groups.values():
        result.update(_create_radio_group(fitz, page, group, rotation))
    return result


def _field_types(doc):
    """{field name: "radio" or "other"} for every widget in the document."""
    radio = load_fitz().PDF_WIDGET_TYPE_RADIOBUTTON
    return {
        widget.field_name: "radio" if widget.field_type == radio else "other"
        for _page, widget in _all_widgets(doc)
        if widget.field_name
    }


def _fill_buttons(doc, widgets, value, name, warnings):
    """widgets: [(widget)] sharing one field name, all checkbox or radio."""
    states = [(w.xref, _on_state(w)) for w in widgets]
    holder = _holder(doc, widgets[0].xref)
    if isinstance(value, bool):
        on_name = states[0][1] if value else None
    elif isinstance(value, list):
        on_name = value[0] if value else None
    else:
        text = str(value)
        on_name = text if text in {s for _x, s in states} else None
        if on_name is None and len(states) == 1 and text.lower() in _TRUTHY:
            on_name = states[0][1]
        if (
            on_name is None
            and text not in ("", _OFF)
            and text.lower() not in ("false", "off", "no", "0")
        ):
            warnings.append(
                warning("FIELD_NOT_FOUND", None, f"'{name}' has no option '{text}'")
            )
            return
    if len(states) > 1 and holder == widgets[0].xref:
        # Same-named top-level buttons (not a real group): each owns its own /V.
        for xref, state in states:
            _set_button_state(
                doc, [(xref, state)], xref, on_name if state == on_name else None
            )
        return
    _set_button_state(doc, states, holder, on_name)


def _fill_text(widget, value, name, warnings):
    if isinstance(value, bool):
        warnings.append(
            warning("FIELD_NOT_FOUND", None, f"'{name}' does not take a boolean")
        )
        return False
    if isinstance(value, list):
        value = (
            "\n".join(value)
            if widget.field_flags & FLAG_MULTILINE
            else (value[0] if value else "")
        )
    widget.field_value = str(value)
    widget.update()
    return True


def _display_label(doc, widget, export):
    """The label of `export` when it differs from the export value, else None."""
    for option in choice_options(doc, widget.xref):
        if option["value"] == export:
            return option["label"] if option["label"] != export else None
    return None


def _fill_choice(doc, widget, kind, value, name, warnings):
    if isinstance(value, bool):
        warnings.append(
            warning("FIELD_NOT_FOUND", None, f"'{name}' does not take a boolean")
        )
        return
    values = (
        [str(v) for v in value]
        if isinstance(value, list)
        else ([str(value)] if value != "" else [])
    )
    # A value outside the options is written as is: PyMuPDF and viewers accept it
    # for editable combos and show it unselected otherwise.
    label = (
        _display_label(doc, widget, values[0]) if kind == "combo" and values else None
    )
    # PyMuPDF draws a combo's /V text as is, so the appearance is built from the
    # display label and /V is put back to the export value afterwards.
    widget.field_value = label if label is not None else (values[0] if values else "")
    widget.update()
    if label is not None:
        doc.xref_set_key(widget.xref, "V", _pdf_string(values[0]))
    multi = bool(widget.field_flags & FLAG_MULTISELECT)
    if kind == "list" and multi and len(values) > 1:
        options = [_choice_export(c) for c in (widget.choice_values or [])]
        picked = sorted(options.index(v) for v in values if v in options)
        arr = "[" + "".join(_pdf_string(v) for v in values) + "]"
        doc.xref_set_key(widget.xref, "V", arr)
        doc.xref_set_key(widget.xref, "I", "[" + " ".join(str(i) for i in picked) + "]")


def fill_values(doc, values, warnings):
    """Set field values by fully qualified name. Returns the read-only field
    names that were filled anyway (the document is the user's own)."""
    fitz = load_fitz()
    by_name = {}
    for page, widget in _all_widgets(doc):
        by_name.setdefault(widget.field_name, []).append((page, widget))
    readonly = []
    for name, value in values.items():
        entries = by_name.get(name)
        if not entries:
            warnings.append(
                warning("FIELD_NOT_FOUND", None, f"no form field named '{name}'")
            )
            continue
        kind = entries[0][1].field_type
        if kind in (
            fitz.PDF_WIDGET_TYPE_SIGNATURE,
            fitz.PDF_WIDGET_TYPE_BUTTON,
            fitz.PDF_WIDGET_TYPE_UNKNOWN,
        ):
            warnings.append(
                warning("FIELD_NOT_FOUND", None, f"'{name}' cannot be filled")
            )
            continue
        if any((w.field_flags or 0) & FLAG_READONLY for _p, w in entries):
            readonly.append(name)
        if kind in (fitz.PDF_WIDGET_TYPE_CHECKBOX, fitz.PDF_WIDGET_TYPE_RADIOBUTTON):
            _fill_buttons(doc, [w for _p, w in entries], value, name, warnings)
            continue
        for page, widget in entries:
            rotation = page.rotation
            if rotation:
                page.set_rotation(0)
                widget = next(w for w in page.widgets() if w.xref == widget.xref)
            try:
                if kind == fitz.PDF_WIDGET_TYPE_TEXT:
                    _fill_text(widget, value, name, warnings)
                else:
                    _fill_choice(
                        doc,
                        widget,
                        "combo" if kind == fitz.PDF_WIDGET_TYPE_COMBOBOX else "list",
                        value,
                        name,
                        warnings,
                    )
            finally:
                if rotation:
                    page.set_rotation(rotation)
    return readonly


def delete_fields(doc, names, warnings):
    """Delete every widget of each named field and the field objects themselves."""
    for name in names:
        found = False
        for page in doc:
            for widget in [w for w in (page.widgets() or []) if w.field_name == name]:
                found = True
                _delete_widget(page, widget)
        if not found:
            warnings.append(
                warning("FIELD_NOT_FOUND", None, f"no form field named '{name}'")
            )
