---
description: Edit a PDF in the browser. Change text, add content, annotate, fill and create forms, sign, redact, rearrange pages and compare versions, all processed on your own server.
---

# PDF Editor {#pdf-editor}

The PDF Editor opens a PDF in a full editing workspace at `/pdf-editor`. You can change the text that's already on a page, add text and images, mark the document up, fill or build forms, sign it, permanently redact it and rearrange its pages. Like every SnapOtter tool, the file is processed on your server. The browser draws the pages and collects your edits, and the server makes the PDF you download.

For the HTTP interface, see [PDF Editor in the REST API reference](/api/rest#pdf-editor).

## Open a PDF {#open}

Any of these starts an editing session:

- **Top navigation**: choose **PDF Editor** (on a phone, the bottom bar), then drop a PDF on the page, choose one from your device, or use **Open from library** when the file library is enabled.
- **Tools**: open the **PDF Editor** tool and choose **Open PDF editor**.
- **Files**: select a PDF in the library and choose **Open in PDF Editor**. **Save to library** then adds a new version of that file instead of a separate copy, and the earlier version stays in its history.
- **A tool result**: after a PDF tool finishes with a single PDF (merge, compress, OCR and so on), choose **Edit in PDF Editor** to continue on its output. If the editor already holds unsaved edits, it asks before replacing them.

A password-protected PDF asks for its password and retries if you get it wrong. The editor uploads the file once and keeps a working copy on the server for the session, so a large PDF isn't sent again on every save.

## View and navigate {#view}

- Pages scroll continuously and render only when they come into view, so long documents stay light.
- Zoom with the toolbar, a pinch on a touch screen, or the keyboard. Fit width, fit page and actual size are in the zoom menu. **Rotate view** turns the display without changing the file.
- The status bar shows the page number and zoom. Type a number in it to jump to a page.
- Select and copy text straight from the page. **Search** (Ctrl/Cmd+F) lists every hit with case and whole-word options and highlights them on the page.
- The side panel has tabs for **Pages** (thumbnails), **Bookmarks**, **Search**, **Comments**, **Attachments**, **Layers**, **Signatures** and **Redactions**. Layers toggles optional content (view only).
- **Print** in the save menu prints the server-rendered current state, edits included.

## Edit existing text {#edit-text}

Choose **Edit text** and click a line of text. Type over it, then press Enter to apply or Esc to cancel. The properties panel changes the font, size, color, bold and italic of the edited span.

Editing works span by span, one run of text in one font and size. It doesn't reflow paragraphs: if your new text is longer than the original, it runs on and the editor warns that it overlaps whatever follows. For longer rewrites, delete the span and add a text box instead.

When you save, the server removes the original glyphs and writes the new text:

- It reuses the PDF's own embedded font when that font has every character you typed.
- Otherwise it picks the closest font from the bundled Noto set (sans, serif, mono) and shows a **font fallback** note on the span.
- Spans from an OCR text layer also repaint the scanned words underneath.

**Find and replace** (Ctrl/Cmd+H, or Cmd+Option+F on a Mac) runs the same edit across the whole document. A match that crosses differently styled text is skipped, and the save notes say how many.

## Add content {#add-content}

| Tool | What it adds |
|---|---|
| **Add text** | A text box with font, size, color, bold, italic, underline, alignment, line height, background, border, rotation and opacity. Right-to-left and CJK text is shaped correctly. |
| **Add image** | PNG, JPEG, WebP or SVG (rasterized). Move, resize, rotate, crop and set opacity. |
| **Whiteout** | A filled box over content. It hides what's under it on the page but does **not** remove it. Use [redaction](#redact) for anything sensitive. |
| **Link** | A clickable area pointing at a web address (`http`, `https`, `mailto`) or another page. Existing links can be edited or deleted. |
| **Crop pages** | Sets a crop box for one page, all pages or a range. Nothing is deleted: content outside the crop stays in the file. |

Text boxes can be saved as page content or as a FreeText annotation, which stays editable in other PDF readers.

## Annotate and comment {#annotate}

Every markup is a native PDF annotation, so other readers show it too.

- **Highlight, underline, strikethrough, squiggly**: select text, then pick the tool (or pick the tool first and select).
- **Sticky note**, **freehand** (pen and highlighter presets, an eraser for strokes), **shapes** (rectangle, ellipse, line, arrow, polyline, polygon, cloud), and **stamps** (presets such as Approved, Draft and Confidential, custom text, or an image).
- **Measure**: set a scale from a known distance, then measure distance, perimeter and area. The result is stored as a measurement annotation with its label.
- **Comments panel**: lists every annotation with author, date, status and replies, and jumps to it. Replies and status changes (accepted, rejected, completed, cancelled) are saved into the file.
- Annotations already in the PDF are selectable. Move, resize, restyle, edit or delete them like new ones.

## Fill and create forms {#forms}

A PDF with form fields shows a banner and highlights the fields. Click a field to fill it: text (single line, multiline, comb), checkboxes, radio buttons, dropdowns and list boxes. Values are saved by field name with the file's real export values.

The **Form** tool creates, edits and deletes fields: text, checkbox, radio group, dropdown, list box, signature placeholder and button. Each has a name, tooltip, required and read-only flags, a default value, options (shown label and saved value) and font settings. Deleting one button of a radio group removes only that button. A new field that reuses an existing name shares its value, and the editor warns you.

Field scripts and calculations don't run (see [limitations](#limits)).

## Sign {#sign}

There are two kinds of signature, and they are different things.

**Visual signature.** Draw, type or upload a signature, initials or today's date, then click the page to place it. It's a picture on the page, not a cryptographic signature. Saved signatures stay in this browser only. Clicking an empty signature field opens the signature pad for it.

**Certificate signature.** Choose **Sign with a certificate**, upload a `.p12` or `.pfx` file (up to 100 KB) and its password, then pick where it goes: an existing empty signature field, a new box you draw, or invisible. Reason, location and contact are optional. The signature is added as the last step of the save, so everything else in the document is final first. The certificate and its password are used for that one save and never stored, and they are never written to a recovery draft.

The **Signatures** panel lists the signatures already in a PDF: signer, signing time, whether the content is intact, whether anything changed after signing, and whether the signature covers the whole document. It reads the file's own data. It does not check that the certificate chains to a trusted authority and never makes a network request (no revocation or timestamp lookups).

Saving a PDF that already carries a digital signature rewrites the file, which invalidates that signature. The editor asks you to confirm first.

## Redact {#redact}

Redaction removes content permanently when you save. Mark what to remove, review the list in the **Redactions** panel, then save. The editor asks for confirmation once marks exist.

You can mark by:

- **Drawing an area.** Everything the box touches is removed.
- **Selecting text.** Only the selected characters are removed, so neighbouring lines at tight leading survive.
- **Redact all matches** in Search. The server searches the file again at save time and may find a few more or fewer matches than the editor's count showed.

What a redaction removes:

- Text, image pixels and vector line art under each mark. The box is filled with the color you choose, with optional overlay text.
- Annotations, form fields and links that touch a mark.
- For search redactions, every occurrence of the term in comments, link addresses, form values, bookmarks, attachments, and the document's properties and XMP metadata.

What it doesn't do:

- It doesn't clear metadata you didn't mention in a search. Turn on **Also remove document metadata** to clear title, author, subject and keywords of the saved file.
- It doesn't alter the original on your device or in your library. Save a copy and keep the original somewhere safe.
- A text edit inside a redacted area is dropped, and the save notes say so.

Use [Whiteout](#add-content) only for cosmetic cover-ups. Text under a whiteout box is still in the file.

## Pages {#pages}

The **Pages** panel works on thumbnails: drag to reorder, select several (click, Shift or Ctrl/Cmd, long-press on touch), rotate, delete, duplicate, insert a blank page (same size, A4, Letter or custom), insert pages from another PDF or an image, replace a page, or extract the selection to a new PDF. Deleting a page also removes its edits in the same undo step.

## Document settings {#document}

- **Bookmarks**: add from the current page, rename, drag to reorder and nest, delete.
- **Page labels** (roman numerals, prefixes and so on) and **metadata** (title, author, subject, keywords).
- **Attachments**: view and download embedded files, add files, remove them.

## Header, footer, Bates numbers and watermark {#page-marks}

Each has a dialog with a live preview and a page range.

- **Header and footer** with left, center and right text. The tokens `{page}`, `{pages}`, `{date}` and `{title}` fill in the page number, page count, save date and document title. Optionally skip the first page.
- **Bates numbering** with prefix, suffix, start number, digit count and one of six corner or edge positions.
- **Watermark** of text or an image: opacity, rotation, centered or tiled, over or under the page content.

These are drawn into the saved file as page content. They aren't removable annotations.

## Save and export {#export}

**Save** downloads the edited PDF. The menu next to it has **Save to library**, **Download** and **Print**. Saving to the library from a file you opened from Files adds a new version of that file.

Export options, applied while saving:

- **Flatten** annotations and form fields into page content.
- **Remove metadata**.
- **Linearize** for fast web viewing.
- **Password protect**: open password, owner password and permissions (print, copy, modify, annotate, fill forms).
- For PDF/A, use the [PDF/A Converter](/tools/pdf/pdfa-convert) on the result.

Notes from the last save (a font fallback, a skipped match, a signature that no longer validates) are listed from the warning count in the status bar.

## Scanned PDFs: make editable {#ocr}

When a PDF is a scan, the editor offers **Make editable**. Choose the OCR language and it recognizes the text and reloads the result as the new base document. Doing this resets your undo history, and the editor warns you before it starts. After that, the recognized words can be edited like any other text. OCR needs the OCR engine on your server, the same one the [OCR PDF](/tools/pdf/ocr-pdf) tool uses.

## Compare {#compare}

Choose **Compare with another PDF** in the top bar, then pick a second PDF from your device. It stays in your browser and is never uploaded, and a password-protected one asks for its password. The open document is compared as it was opened, without your unsaved edits. The two documents scroll and zoom together side by side, page by page. **Differences** overlays a pixel diff in red, and the **Changes** list shows the word-level text changes and jumps to each one. When the page counts differ, pages without a counterpart count as changed.

## Drafts and recovery {#drafts}

Your work is saved to the browser's IndexedDB about a second and a half after each change: the original file, the edits, and the images you added. If the tab closes, the browser crashes or the server session expires, the PDF Editor start page offers to restore it, and the editor restarts the session from the stored original on its own.

- Drafts live in this browser only, one per file, and the start page lists the five most recent.
- A document with more than 150 MB of original plus added files gets no draft.
- Certificates and certificate passwords are never written to a draft.
- Close without saving, and the draft is deleted.
- Sessions on the server are deleted when you close the tab, and expire after [`PDF_EDITOR_SESSION_TTL_HOURS`](/guide/configuration#processing-limits) of inactivity.

Undo and redo cover every action, and the history survives saves.

## Mobile {#mobile}

On a phone the same features sit behind a bottom bar that opens sheets for tools, pages, panels and properties. Pinch to zoom and drag with two fingers to pan. One finger draws when a drawing tool is active and scrolls otherwise. Touch selection has larger handles, and a long-press on an object opens its menu (copy, duplicate, delete, comment, order).

## Keyboard shortcuts {#shortcuts}

Ctrl is Cmd on a Mac. Shortcuts are ignored while you type in a field or while a dialog is open.

| Shortcut | Action |
|---|---|
| Ctrl+Z | Undo |
| Ctrl+Shift+Z or Ctrl+Y | Redo |
| Ctrl+F | Search the document |
| Ctrl+H (Cmd+Option+F on a Mac) | Find and replace |
| Page Down, Page Up | Next, previous page |
| Home, End | First, last page |
| `+` or `=`, `-` | Zoom in, zoom out |
| `0` | Fit page |
| Ctrl+Alt+1 | Actual size |
| Ctrl+Alt+2 | Fit width |
| Tab, Shift+Tab | Select the next, previous object on the page (Select tool) |
| Enter | Edit the selected object, such as a text box |
| Arrow keys | Move the selection by 1 point (10 with Shift) |
| Delete or Backspace | Delete the selection |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut, paste. Pasting a picture from the system clipboard adds it as an image |
| Ctrl+D | Duplicate the selection |
| Ctrl+A | Select all objects on the page (Select tool) |
| Esc | Clear the selection, close a menu, or cancel what you're drawing |
| Enter (while drawing a shape or measurement) | Finish the figure |
| Backspace (while drawing) | Remove the last point |
| Enter, Delete, Esc (Form tool) | Edit, delete or deselect the chosen field |
| Shift while dragging | Keep proportions, or snap rotation to 15 degrees |
| Ctrl while dragging | Turn snapping off |
| Alt while dragging (Select tool) | Force a selection box instead of selecting text |

## Limits and what isn't supported {#limits}

- **Text editing is span-level.** There is no paragraph reflow. Long edits mean a new text box.
- **Form JavaScript doesn't run.** Calculated fields, validation and actions stay in the file but are not executed. Values you type are saved as-is.
- **XFA forms can't be filled.** The editor shows the document's AcroForm fields when it has them, and says when only XFA is present.
- **Signature trust isn't verified.** The Signatures panel reports integrity and modification only, with no certificate-chain, revocation or timestamp checks, and no network access.
- **Some document features don't survive a save.** Document-level JavaScript, an `/OpenAction`, PDF portfolios and attachment dates are dropped. Named destinations are written as explicit page destinations. Bookmarks, page labels, metadata, XMP, optional content, viewer preferences and embedded files are carried through.
- **Tagged PDFs.** Structure tags may no longer match the edited pages, and the save notes say so. Accessibility remediation is out of scope.
- **Inserted text uses bundled fonts.** Text you add or retype can only use the original embedded font (for existing spans) or the fonts the server has: Noto Sans, Serif, Mono and Sans CJK, plus Arabic, Hebrew, Devanagari, Bengali and Thai, and the standard Helvetica, Times and Courier. A font that isn't installed falls back to the closest one with a notice.
- **Limits** on pages, objects, added-file size and open sessions are set by your administrator. Pages are capped at 2,000 by default.
- Real-time collaboration isn't supported.

## Self-hosting notes {#self-hosting}

- **Fonts.** The image includes the Noto font set the editor uses, installed under `/usr/share/fonts`. If you build your own image, install Noto Sans, Noto Serif, Noto Sans Mono, the CJK families and the script fonts above, or point `PDF_EDITOR_FONT_DIRS` at the directories that hold them. Missing fonts degrade to standard fonts with a warning, they don't fail a save.
- **Signing.** Certificate signing and signature validation run in the server's Python environment, which ships in the image.
- **OCR.** Make editable uses the same OCR engine as the OCR tools.
- **Limits and sessions.** The `PDF_EDITOR_*` variables in [Configuration](/guide/configuration#processing-limits) set page, object, added-file and edit-document limits, how many sessions one user may keep open, how long an idle session lasts, and where fonts are searched.
- **Permissions.** The editor sits behind the same tool access rules as the other PDF tools, so a role without access to the PDF Editor tool can't open or save.
- **Storage.** Sessions and their added files live in your configured object storage and are removed by the cleanup sweep once they expire.
