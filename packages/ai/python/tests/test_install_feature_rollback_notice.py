"""A failed venv rollback must not promise a reseed the install cannot do.

The installer's stderr is captured into lastStderrLines and pushed to the admin
UI as the install error, so this line is user-facing. A native install keeps its
shared venv across restarts, and says so after a reset (#796), so promising a
reseed there sends the operator back around the same loop (#1137).
"""

import importlib.util
import os


def load_installer():
    script_path = os.path.join(os.path.dirname(__file__), "..", "install_feature.py")
    spec = importlib.util.spec_from_file_location(
        "install_feature_rollback_under_test", script_path
    )
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def test_a_failed_rollback_does_not_promise_a_reseed(tmp_path, capsys, monkeypatch):
    installer = load_installer()

    def broken_rollback(*_args, **_kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(installer, "rollback_reconciliation", broken_rollback)
    installer.abandon_merge(
        str(tmp_path / "site-packages"),
        [{"name": "pkg"}],
        str(tmp_path / "quarantine"),
        str(tmp_path / "venv.writing"),
        "ocr",
    )

    stderr = capsys.readouterr().err
    assert "disk full" in stderr
    assert "may need repairing on next restart" in stderr
    assert "reseeded on next restart" not in stderr


def test_no_install_message_promises_an_automatic_reseed():
    script_path = os.path.join(os.path.dirname(__file__), "..", "install_feature.py")
    with open(script_path, encoding="utf-8") as handle:
        source = handle.read()
    assert "will be reseeded on next restart" not in source
