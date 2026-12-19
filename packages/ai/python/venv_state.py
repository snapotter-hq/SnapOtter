"""What this install can do about a broken AI Python environment.

Reset AI Environment only rebuilds the venv on the official image, where the
image bakes /opt/venv and /usr/local/bin/reseed-ai-venv.sh. A native install has
no baked base, so since #796 a reset keeps the shared Python environment: a
stale or conflicting package inside it survives, and the tool that failed on it
fails the same way afterwards. Anything that tells a user what to try next
reads can_reseed_venv() instead of assuming the image's remedy works.
"""
import os

RESEED_SCRIPT = "/usr/local/bin/reseed-ai-venv.sh"
BAKED_VENV = "/opt/venv"


def can_reseed_venv() -> bool:
    """True only when the official image's baked /opt/venv and reseed script exist."""
    return os.path.exists(RESEED_SCRIPT) and os.path.exists(BAKED_VENV)


def broken_install_remedy(reinstall_clause: str) -> str:
    """The recovery advice for an installed feature whose libraries will not load.

    `reinstall_clause` is the tool-specific reinstall advice with no trailing
    punctuation, for example "Reinstall it from Settings > AI Features".
    Reinstalling is right on both installs; only the fallback differs, because
    a reset cannot rebuild a native install's shared environment.
    """
    if can_reseed_venv():
        return f"{reinstall_clause}, or use Reset AI Environment if that does not help"
    return (
        f"{reinstall_clause}. If that does not help, the AI Python environment "
        "needs rebuilding"
    )
