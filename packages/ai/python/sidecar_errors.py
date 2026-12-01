"""
Structured error envelope for the sidecar. Mirrors the Node redactMessage so a
Python failure reaches Sentry with its type, a redacted message, and our own
stack frames (basename only) instead of a bare "Error: Error".

redact() is a port of packages/shared/src/analytics/redact-message.ts. Both
sides run the same vectors in tests/fixtures/redact/redact-message-vectors.json, so
a change on one side that the other does not make fails a test. The port keeps
the JavaScript meanings the Node patterns rely on: \\s is the JS whitespace set,
\\b and \\w are ASCII, and lengths count UTF-16 code units.
"""
import os
import re
import traceback

_WS_CHARS = "".join(
    [chr(c) for c in (9, 10, 11, 12, 13, 32, 0xA0, 0x1680)]
    + [chr(c) for c in range(0x2000, 0x200B)]
    + [chr(c) for c in (0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF)]
)
_WS = "[" + re.escape(_WS_CHARS) + "]"
_NOT_WS = "[^" + re.escape(_WS_CHARS) + "]"
# A path or URL token ends at whitespace or a quote or closing paren.
_UNTIL = "[^" + re.escape(_WS_CHARS) + "\"')]"

_CTRL = re.compile(r"[\x00-\x1f\x7f]")
_BLOB = re.compile("blob:" + _UNTIL + "+")
_DATA = re.compile("data:" + _UNTIL + "+")
_URL = re.compile("https?://" + _UNTIL + "+")
# Mirrors UNIX_ROOTS in redact-message.ts. Keep the two lists in sync.
_UNIX_ROOTS = (
    "Users|home|root|data|tmp|var|app|opt|mnt|srv|Volumes|private|media|run|"
    "storage|scratch|workspace|volume[0-9]+"
)
_PATH = re.compile("(?:/(?:" + _UNIX_ROOTS + r")|[A-Za-z]:\\)" + _UNTIL + "*")
_RELKEY = re.compile(r"(?<![A-Za-z0-9_])(?:uploads|outputs|previews)/" + _UNTIL + "+")
_IP = re.compile(r"(?<![A-Za-z0-9_])[0-9]{1,3}(?:\.[0-9]{1,3}){3}(?![A-Za-z0-9_])")
_IPV6 = re.compile(
    r"(?<![A-Za-z0-9_:])"
    r"(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|"
    r"(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4})*)?::(?:[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4})*)?)"
    r"(?![A-Za-z0-9_:])"
)
_EMAIL = re.compile(r"(?a:\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b)")
_HEX = re.compile(r"(?a:\b[0-9a-fA-F]{16,}\b)")

# Extension list mirrors USER_FILE_EXT in redact-message.ts, same sync rule.
_USER_FILE_EXT = (
    "jpe?g|png|gif|webp|avif|hei[cf]|tiff?|bmp|svg|raw|psd|jxl|mp4|mov|avi|mkv|webm|"
    "flv|wmv|m4v|3gp|3g2|vob|m2ts|ogv|rmvb|asf|f4v|mxf|wtv|mp3|wav|flac|aac|ogg|m4a|"
    "opus|wma|amr|ape|ac3|aiff|aif|wv|tta|dsf|dff|mka|caf|pdf|docx?|xlsx?|pptx?|odt|"
    "ods|odp|txt|csv|epub|zip"
)
_USER_FILE_EXT_RE = re.compile(r"\.(?:" + _USER_FILE_EXT + r")\Z", re.IGNORECASE)
_GENERIC_EXT_RE = re.compile(r"\.[A-Za-z][A-Za-z0-9]{1,7}\Z")
# Matches up to 5 preceding words, so an unquoted filename with spaces is masked.
# [\w-] is the Unicode letter, digit, underscore and hyphen class of the Node regex.
_FILE = re.compile(
    r"((?:[\w-]+" + _WS + r"+){0,5})([\w-]+\.(?:" + _USER_FILE_EXT + r"))(?a:\b)",
    re.IGNORECASE,
)
# .md is not in _USER_FILE_EXT (see redact-message.ts): a spaced name with a word
# in front of it is masked, a bare README.md or /docs/guide.md route is not.
_SPACED_MD = re.compile(
    r"((?:[\w-]+" + _WS + r"+){1,5})([\w-]+\.md)(?a:\b)",
    re.IGNORECASE,
)
_ROUTE_PREFIXES = ("/api/", "/assets/", "/static/", "/docs/")
_ROUTE_EXACT = ("/health", "/metrics", "/openapi")
_REL_KEY_PREFIX = re.compile(r"(?:uploads|outputs|previews)/")
_QUOTED_PATH = re.compile(
    r"(^|[" + re.escape(_WS_CHARS) + r"(\[{=:,])"
    r"(['\"`])"
    r"((?:/|\\\\|[A-Za-z]:[\\/]|\.{1,2}/|(?:uploads|outputs|previews)/)[^'\"`]{0,240})"
    r"\2"
)
_QUOTED = re.compile(r"(['\"])([^\n\r\u2028\u2029]{24,}?)\1")
_LEAD_PUNCT = re.compile(r"^(?:[A-Za-z_][A-Za-z0-9_]*=)?[(\[{=:,]*")
_TRAILING_CHARS = ".,;:!?)]}"
_PATH_DELIM = re.compile(r"[\"<>]")
_MAX_PATH_TOKENS = 16
_MAX_PATH_CHARS = 1024
_MAX_LEN = 300
_TOKEN = re.compile(_NOT_WS + "+")
_WORD = re.compile(r"[\w-]+")
_DIGITS = "0123456789"

_BOUNDARY_WORDS = frozenset(
    [
        "read", "write", "failed", "for", "in", "of", "with", "to", "from", "on", "at",
        "open", "stat", "unlink", "processing", "loading", "uploading", "parsing",
        "invalid", "bad", "missing", "found", "error", "enoent", "eacces", "eperm",
        "cannot", "could", "not", "fail", "fails", "warning", "info", "debug", "fatal",
        "critical", "trace", "copy", "move", "uploaded", "download", "downloading",
        "downloaded", "processed", "loaded", "parse", "parsed", "unexpected", "eof",
        "a", "an", "the", "is", "was", "are", "were", "by", "as",
    ]
)  # fmt: skip
_SOFT_PATH_WORDS = frozenset(
    [
        "and", "or", "then", "but", "because", "while", "when", "which", "that", "for",
        "in", "of", "with", "to", "from", "on", "at", "by", "as", "the", "a", "an",
    ]
)  # fmt: skip
_PATH_BOUNDARY_WORDS = frozenset(
    (_BOUNDARY_WORDS - _SOFT_PATH_WORDS)
    | {
        "returned", "exited", "spawned", "happened", "occurred", "refused", "timed", "out",
        "via", "after", "before", "during", "into", "onto", "over", "under", "again",
        "still", "already", "no", "permission", "denied", "exists", "exist", "timeout",
        "forbidden", "unavailable", "too", "many",
    }
)  # fmt: skip


def _u16len(s):
    """JavaScript's string length: UTF-16 code units, not code points."""
    return len(s.encode("utf-16-le", "surrogatepass")) // 2


def _truncate_u16(s, limit):
    raw = s.encode("utf-16-le", "surrogatepass")
    return raw[: limit * 2].decode("utf-16-le", "surrogatepass")


def _strip_lead(token):
    return _LEAD_PUNCT.sub("", token, count=1)


def _strip_trailing_punct(s):
    end = len(s)
    while end > 0 and s[end - 1] in _TRAILING_CHARS:
        end -= 1
    return s[:end]


def _strip_trailing_path_suffix(s):
    """Drops punctuation and a :line or :line:col suffix from a path span."""
    end = len(_strip_trailing_punct(s))
    for _ in range(2):
        i = end
        while i > 0 and s[i - 1] in _DIGITS:
            i -= 1
        if i == end or i == 0 or s[i - 1] != ":":
            break
        end = i - 1
    return s[:end]


def _is_public_route(path):
    return any(path.startswith(p) for p in _ROUTE_PREFIXES) or any(
        path == e or path.startswith(e + "/") or path.startswith(e + ".") for e in _ROUTE_EXACT
    )


def _is_absolute_path_start(token):
    return (
        token.startswith("/")
        or token.startswith("\\\\")
        or re.match(r"[A-Za-z]:[\\/]", token) is not None
    )


def _has_file_extension(token):
    return _USER_FILE_EXT_RE.search(token) is not None or _GENERIC_EXT_RE.search(token) is not None


def _segments(path):
    return [p for p in path.split("/") if p]


def _is_path_like(clean):
    if clean.startswith("\\\\"):
        return re.match(r"^\\\\[^\\/]+[\\/]", clean) is not None
    if re.match(r"[A-Za-z]:[\\/]", clean):
        return True
    if _REL_KEY_PREFIX.match(clean):
        return len(_segments(clean)) >= 2
    if not clean.startswith("/"):
        return False
    if _is_public_route(clean):
        return False
    return len(_segments(clean)) >= 2


def _is_path_boundary(token):
    word = _strip_trailing_punct(_strip_lead(token)).lower()
    return word in _PATH_BOUNDARY_WORDS


def _is_soft_path_word(token):
    word = _strip_trailing_punct(_strip_lead(token)).lower()
    return word in _SOFT_PATH_WORDS


def _is_path_continuation(token):
    t = _strip_lead(token)
    if len(t) == 0:
        return False
    # Flags are never path segments. A one-character segment is a real directory
    # name, so it continues the span, the same as the Node port.
    return not t.startswith("-")


def _redact_absolute_paths(s):
    """Masks absolute paths, UNC shares and storage keys, including paths whose
    directory or filename contains spaces. Works on whitespace-separated tokens
    and tries bounded spans, so a spaced path is not split at its first space.
    """
    tokens = list(_TOKEN.finditer(s))
    out = []
    cursor = 0
    for i, tok in enumerate(tokens):
        token_start = tok.start()
        if token_start < cursor:
            continue
        lead = _LEAD_PUNCT.match(tok.group(0))
        lead_len = len(lead.group(0)) if lead else 0
        start = token_start + lead_len
        first = tok.group(0)[lead_len:]
        if not _is_absolute_path_start(first) and not _REL_KEY_PREFIX.match(first):
            continue

        chosen_end = -1
        for n in range(i, min(len(tokens), i + _MAX_PATH_TOKENS)):
            if n > i:
                # Never merge two paths, or a path after a URL placeholder, into
                # one mask. Stop before a single-character or flag-like token.
                nxt = _strip_lead(tokens[n].group(0))
                if (
                    _is_absolute_path_start(nxt)
                    or _REL_KEY_PREFIX.match(nxt)
                    or not _is_path_continuation(tokens[n].group(0))
                ):
                    break
            raw = s[start : tokens[n].end()]
            if _u16len(raw) > _MAX_PATH_CHARS and n > i:
                break

            # Trailing sentence punctuation and a :line:col suffix stay outside.
            clean = _strip_trailing_path_suffix(raw)
            if _PATH_DELIM.search(clean):
                break
            if not _is_path_like(clean):
                continue

            nxt_tok = tokens[n + 1] if n + 1 < len(tokens) else None
            # A conjunction or preposition belongs to the path only when the next
            # token still looks like a path segment. Before a reason or a
            # placeholder it is prose.
            if nxt_tok is not None and _is_soft_path_word(tokens[n].group(0)):
                next_text = _strip_lead(nxt_tok.group(0))
                if next_text.startswith("<") or _is_path_boundary(nxt_tok.group(0)):
                    break
            chosen_end = start + len(clean)

            suffix = raw[len(clean) :]
            # "path: reason" ends the path. "path:10:5" is a line and column.
            colon_reason = suffix.startswith(":") and not (
                suffix[1:2] != "" and suffix[1] in _DIGITS
            )
            next_is_boundary = nxt_tok is not None and _is_path_boundary(nxt_tok.group(0))
            definite = (
                _has_file_extension(clean)
                or clean.endswith("/")
                or clean.endswith("\\")
                or colon_reason
                or (raw != clean and (nxt_tok is None or next_is_boundary))
            )
            if definite or nxt_tok is None or next_is_boundary:
                break

        if chosen_end == -1:
            continue
        out.append(s[cursor:start] + "<path>")
        cursor = chosen_end
    out.append(s[cursor:])
    return "".join(out)


def _redact_filename_with_spaces(match):
    preceding = match.group(1)
    if not preceding:
        return "<file>"
    last_boundary_end = -1
    for word in _WORD.finditer(preceding):
        if word.group(0).lower() in _BOUNDARY_WORDS:
            last_boundary_end = word.end()
    if last_boundary_end == -1:
        return preceding + "<file>"
    space = re.match(_WS + "+", preceding[last_boundary_end:])
    split_index = last_boundary_end + (len(space.group(0)) if space else 0)
    return preceding[:split_index] + "<file>"


def _js_string(message):
    """String(message) as JavaScript renders it: booleans are lowercase."""
    if message is None:
        return ""
    if isinstance(message, bool):
        return "true" if message else "false"
    return str(message)


def redact(message):
    s = _CTRL.sub(" ", _js_string(message))
    s = _BLOB.sub("<blob>", s)
    s = _DATA.sub("<data>", s)
    s = _URL.sub("<url>", s)

    def _quoted_path(m):
        if _is_public_route(m.group(3)):
            return m.group(0)
        return m.group(1) + m.group(2) + "<path>" + m.group(2)

    s = _QUOTED_PATH.sub(_quoted_path, s)
    s = _redact_absolute_paths(s)
    s = _PATH.sub("<path>", s)
    s = _RELKEY.sub("<path>", s)
    s = _IP.sub("<ip>", s)
    s = _IPV6.sub("<ip>", s)
    s = _EMAIL.sub("<email>", s)
    s = _QUOTED.sub(lambda m: m.group(1) + "<value>" + m.group(1), s)
    s = _HEX.sub("<hex>", s)
    s = _FILE.sub(_redact_filename_with_spaces, s)
    s = _SPACED_MD.sub(_redact_filename_with_spaces, s)
    s = re.sub(_WS + "+", " ", s).strip(_WS_CHARS)
    if _u16len(s) > _MAX_LEN:
        return _truncate_u16(s, _MAX_LEN) + "…"
    return s


_SIDECAR_DIR = os.path.dirname(os.path.abspath(__file__))


def _our_frames(exc):
    frames = []
    for fr in traceback.extract_tb(exc.__traceback__):
        # Keep only our sidecar-script frames; drop stdlib and venv/site-packages.
        if os.path.dirname(os.path.abspath(fr.filename)) != _SIDECAR_DIR:
            continue
        base = os.path.basename(fr.filename)
        # Drop the dispatcher's own exec() plumbing frame so the traceback starts
        # at the failing script, not the infrastructure that ran it.
        if base == "dispatcher.py":
            continue
        frames.append({"file": base, "line": fr.lineno, "func": fr.name})
    return frames[-20:]


def describe_exception(exc):
    """A one-line reason for exc that still makes sense without its type.

    str() of a KeyError or IndexError is only the bad key ("'tile'"), which
    reads as nothing once it is the whole error message, so those keep their
    type name. An empty message falls back to the type name.
    """
    exc_type = type(exc).__name__
    detail = str(exc).strip()
    if not detail:
        return exc_type
    if isinstance(exc, LookupError):
        return f"{exc_type}: {detail}"
    return detail


def build_error_envelope(exc):
    """A JSON-serializable {type, message, frames} describing a caught exception."""
    exc_type = type(exc).__name__
    return {
        "type": exc_type,
        "message": redact(describe_exception(exc)) or exc_type,
        "frames": _our_frames(exc),
    }
