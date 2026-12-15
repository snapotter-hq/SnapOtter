"""Tests for the remote AI worker's DB-free bundle preload (issue #6352)."""

import fcntl
import json
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import worker_preload  # noqa: E402

KNOWN = ["background-removal", "upscale-enhance", "ocr", "transcription"]


def _write_installed(directory, bundle_ids):
    os.makedirs(directory, exist_ok=True)
    with open(os.path.join(directory, "installed.json"), "w", encoding="utf-8") as f:
        json.dump({"bundles": {bundle_id: {"version": "1"} for bundle_id in bundle_ids}}, f)


class FakeRunner:
    def __init__(self, results=None, directory=None):
        self.calls = []
        self.results = results or {}
        self.directory = directory
        self.lock_held = []

    def __call__(self, bundle_id):
        self.calls.append(bundle_id)
        if self.directory:
            fd = os.open(os.path.join(self.directory, "install.flock"), os.O_RDWR)
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                self.lock_held.append(False)
                fcntl.flock(fd, fcntl.LOCK_UN)
            except BlockingIOError:
                self.lock_held.append(True)
            finally:
                os.close(fd)
        return self.results.get(bundle_id, (0, None))


class TestParseBundleSpec:
    def test_empty_means_nothing(self):
        assert worker_preload.parse_bundle_spec("  ", KNOWN) == []

    def test_all_selects_every_manifest_bundle(self):
        assert worker_preload.parse_bundle_spec("ALL", KNOWN) == KNOWN

    def test_list_is_trimmed_and_deduplicated(self):
        spec = " upscale-enhance , transcription,upscale-enhance"
        assert worker_preload.parse_bundle_spec(spec, KNOWN) == ["upscale-enhance", "transcription"]

    def test_unknown_id_is_an_error(self):
        with pytest.raises(worker_preload.PreloadUsageError, match='"nope", ""'):
            worker_preload.parse_bundle_spec("upscale-enhance,nope,", KNOWN)


class TestPreload:
    def test_installs_missing_bundles_under_the_install_lock(self, tmp_path):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["background-removal"])
        runner = FakeRunner(directory=directory)

        code = worker_preload.preload(
            ["background-removal", "upscale-enhance", "transcription"],
            directory=directory,
            runner=runner,
        )

        assert code == 0
        assert runner.calls == ["upscale-enhance", "transcription"]
        assert runner.lock_held == [True, True]

    def test_skips_ocr_instead_of_failing_the_boot(self, tmp_path):
        directory = str(tmp_path / "ai")
        runner = FakeRunner()

        assert worker_preload.preload(["ocr"], directory=directory, runner=runner) == 0
        assert runner.calls == []

    def test_dry_run_installs_nothing(self, tmp_path):
        directory = str(tmp_path / "ai")
        runner = FakeRunner()

        code = worker_preload.preload(
            ["upscale-enhance"], directory=directory, dry_run=True, runner=runner
        )

        assert code == 0
        assert runner.calls == []
        assert not os.path.exists(os.path.join(directory, "install.flock"))

    def test_a_failed_install_fails_the_run_but_keeps_going(self, tmp_path):
        directory = str(tmp_path / "ai")
        runner = FakeRunner(results={"upscale-enhance": (1, "checksum mismatch")})

        code = worker_preload.preload(
            ["upscale-enhance", "transcription"], directory=directory, runner=runner
        )

        assert code == 1
        assert runner.calls == ["upscale-enhance", "transcription"]

    def test_a_stopped_install_ends_the_run(self, tmp_path):
        directory = str(tmp_path / "ai")
        runner = FakeRunner(results={"upscale-enhance": (-15, None)})

        code = worker_preload.preload(
            ["upscale-enhance", "transcription"], directory=directory, runner=runner
        )

        assert code == 1
        assert runner.calls == ["upscale-enhance"]

    def test_needs_no_database(self, tmp_path, monkeypatch):
        monkeypatch.delenv("DATABASE_URL", raising=False)
        monkeypatch.delenv("REDIS_URL", raising=False)
        directory = str(tmp_path / "ai")
        runner = FakeRunner()

        assert worker_preload.preload(["transcription"], directory=directory, runner=runner) == 0
        assert runner.calls == ["transcription"]


class TestInstallerEnv:
    def test_drops_the_api_venv_lock_handshake(self, monkeypatch, tmp_path):
        monkeypatch.setenv("DATA_DIR", str(tmp_path))
        monkeypatch.setenv("SNAPOTTER_VENV_LOCK_HANDSHAKE", "1")
        monkeypatch.delenv("PIP_CACHE_DIR", raising=False)

        env = worker_preload.installer_env("upscale-enhance")

        assert "SNAPOTTER_VENV_LOCK_HANDSHAKE" not in env
        assert env["BUNDLE_ID"] == "upscale-enhance"
        assert env["PIP_CACHE_DIR"] == os.path.join(str(tmp_path), "ai", "pip-cache")


class TestProgressLogger:
    def test_keeps_the_installer_error_and_thins_out_progress(self, capsys):
        progress = worker_preload.ProgressLogger("upscale-enhance")
        for percent in range(0, 30):
            progress.feed(json.dumps({"progress": percent, "stage": "Downloading"}) + "\n")
        progress.feed(json.dumps({"error": "disk full"}))

        lines = [line for line in capsys.readouterr().err.splitlines() if "upscale-enhance" in line]
        assert len(lines) == 3
        assert progress.error == "disk full"


class TestMain:
    def test_unknown_bundle_is_a_usage_error(self, monkeypatch, tmp_path):
        manifest = tmp_path / "manifest.json"
        manifest.write_text(json.dumps({"bundles": {bundle_id: {} for bundle_id in KNOWN}}))
        monkeypatch.setenv("FEATURE_MANIFEST_PATH", str(manifest))
        monkeypatch.setenv("DATA_DIR", str(tmp_path))
        monkeypatch.setenv("AI_PRELOAD_BUNDLES", "made-up")

        assert worker_preload.main([]) == 2

    def test_reads_the_shipped_manifest(self):
        ids = worker_preload.load_manifest_bundle_ids(worker_preload.DEFAULT_MANIFEST_PATH)
        assert "upscale-enhance" in ids
        assert "transcription" in ids


class TestRunInstaller:
    def test_passes_the_api_arguments_and_reports_the_error(self, monkeypatch, tmp_path):
        script = tmp_path / "fake_install.py"
        script.write_text(
            "import json, os, sys\n"
            "sys.stderr.write(json.dumps({'progress': 5, 'stage': 'Downloading'}) + '\\n')\n"
            "with open(os.environ['FAKE_ARGS_OUT'], 'w') as f:\n"
            "    json.dump({'argv': sys.argv[1:], 'bundle': os.environ['BUNDLE_ID']}, f)\n"
            "sys.stderr.write(json.dumps({'error': 'boom'}) + '\\n')\n"
            "sys.exit(1)\n"
        )
        args_out = tmp_path / "args.json"
        manifest = tmp_path / "manifest.json"
        monkeypatch.setattr(worker_preload, "INSTALL_SCRIPT", str(script))
        monkeypatch.setenv("FAKE_ARGS_OUT", str(args_out))
        monkeypatch.setenv("FEATURE_MANIFEST_PATH", str(manifest))
        monkeypatch.setenv("DATA_DIR", str(tmp_path))

        code, error = worker_preload.run_installer("transcription")

        assert (code, error) == (1, "boom")
        recorded = json.loads(args_out.read_text())
        assert recorded == {
            "argv": ["transcription", str(manifest), os.path.join(str(tmp_path), "ai", "models")],
            "bundle": "transcription",
        }
