"""The venv-capability probe and the guidance built from it (#5769)."""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import venv_state  # noqa: E402


def test_reseed_needs_both_the_baked_venv_and_the_script(monkeypatch):
    def exists_with(available):
        return lambda path: path in available

    monkeypatch.setattr(
        venv_state.os.path,
        "exists",
        exists_with({venv_state.RESEED_SCRIPT, venv_state.BAKED_VENV}),
    )
    assert venv_state.can_reseed_venv() is True

    for only in ({venv_state.RESEED_SCRIPT}, {venv_state.BAKED_VENV}, set()):
        monkeypatch.setattr(venv_state.os.path, "exists", exists_with(only))
        assert venv_state.can_reseed_venv() is False


def test_the_image_is_pointed_at_a_reset(monkeypatch):
    monkeypatch.setattr(venv_state, "can_reseed_venv", lambda: True)

    remedy = venv_state.broken_install_remedy("Reinstall it from Settings > AI Features")

    assert remedy == (
        "Reinstall it from Settings > AI Features, or use Reset AI Environment if that does not help"
    )


def test_a_native_install_is_told_the_environment_needs_rebuilding(monkeypatch):
    monkeypatch.setattr(venv_state, "can_reseed_venv", lambda: False)

    remedy = venv_state.broken_install_remedy("Reinstall it from Settings > AI Features")

    assert remedy == (
        "Reinstall it from Settings > AI Features. If that does not help, the AI "
        "Python environment needs rebuilding"
    )
    assert "Reset AI Environment" not in remedy
