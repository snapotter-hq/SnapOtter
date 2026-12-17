"""Tests for the remote AI worker's DB-free bundle preload (issue #6352)."""

import contextlib
import fcntl
import json
import os
import signal
import sys
import threading

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import worker_preload  # noqa: E402

KNOWN = ["background-removal", "upscale-enhance", "ocr", "transcription"]


def _write_installed(directory, bundle_ids):
    os.makedirs(directory, exist_ok=True)
    with open(os.path.join(directory, "installed.json"), "w", encoding="utf-8") as f:
        json.dump({"bundles": {bundle_id: {"version": "1"} for bundle_id in bundle_ids}}, f)


def _write_manifest(monkeypatch, tmp_path, bundles):
    manifest = tmp_path / "manifest.json"
    manifest.write_text(json.dumps({"bundles": bundles}), encoding="utf-8")
    monkeypatch.setenv("FEATURE_MANIFEST_PATH", str(manifest))
    return str(manifest)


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
    def test_installs_missing_bundles_under_the_install_lock(self, tmp_path, monkeypatch):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["background-removal"])
        _write_manifest(monkeypatch, tmp_path, {"background-removal": {"models": []}})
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


class TestModelVerification:
    def test_missing_model_file_reinstalls_a_listed_bundle(self, tmp_path, monkeypatch, capsys):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["upscale-enhance"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "upscale-enhance": {
                    "models": [
                        {
                            "id": "realesrgan-x4plus",
                            "path": "realesrgan/RealESRGAN_x4plus.pth",
                            "minSize": 10,
                        }
                    ]
                }
            },
        )
        runner = FakeRunner(directory=directory)

        code = worker_preload.preload(["upscale-enhance"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == ["upscale-enhance"]
        assert runner.lock_held == [True]
        err = capsys.readouterr().err
        assert "Missing model file: realesrgan/RealESRGAN_x4plus.pth" in err
        assert "already installed" not in err

    def test_undersized_model_file_reinstalls_a_listed_bundle(self, tmp_path, monkeypatch, capsys):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["upscale-enhance"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "upscale-enhance": {
                    "models": [
                        {
                            "id": "realesrgan-x4plus",
                            "path": "realesrgan/RealESRGAN_x4plus.pth",
                            "minSize": 10,
                        }
                    ]
                }
            },
        )
        model_path = tmp_path / "ai" / "models" / "realesrgan" / "RealESRGAN_x4plus.pth"
        model_path.parent.mkdir(parents=True)
        model_path.write_bytes(b"123")
        runner = FakeRunner()

        code = worker_preload.preload(["upscale-enhance"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == ["upscale-enhance"]
        assert "undersized" in capsys.readouterr().err

    def test_healthy_model_file_skips_a_listed_bundle(self, tmp_path, monkeypatch, capsys):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["upscale-enhance"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "upscale-enhance": {
                    "models": [
                        {
                            "id": "realesrgan-x4plus",
                            "path": "realesrgan/RealESRGAN_x4plus.pth",
                            "minSize": 10,
                        }
                    ]
                }
            },
        )
        model_path = tmp_path / "ai" / "models" / "realesrgan" / "RealESRGAN_x4plus.pth"
        model_path.parent.mkdir(parents=True)
        model_path.write_bytes(b"x" * 10)
        runner = FakeRunner()

        code = worker_preload.preload(["upscale-enhance"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == []
        assert "already installed" in capsys.readouterr().err

    def test_missing_rembg_model_reinstalls_a_listed_bundle(self, tmp_path, monkeypatch, capsys):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["background-removal"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "background-removal": {
                    "models": [
                        {
                            "id": "rembg-u2net",
                            "downloadFn": "rembg_session",
                            "args": ["u2net"],
                        }
                    ]
                }
            },
        )
        runner = FakeRunner()

        code = worker_preload.preload(["background-removal"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == ["background-removal"]
        assert "Missing rembg model: u2net" in capsys.readouterr().err

    def test_present_rembg_model_skips_a_listed_bundle(self, tmp_path, monkeypatch):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["background-removal"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "background-removal": {
                    "models": [
                        {
                            "id": "rembg-u2net",
                            "downloadFn": "rembg_session",
                            "args": ["u2net"],
                        }
                    ]
                }
            },
        )
        model_path = tmp_path / "ai" / "models" / "rembg" / "u2net.onnx"
        model_path.parent.mkdir(parents=True)
        model_path.write_bytes(b"model")
        runner = FakeRunner()

        code = worker_preload.preload(["background-removal"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == []

    def test_missing_hf_snapshot_directory_reinstalls_a_listed_bundle(
        self, tmp_path, monkeypatch, capsys
    ):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["transcription"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "transcription": {
                    "models": [
                        {
                            "id": "faster-whisper-small",
                            "downloadFn": "hf_snapshot",
                            "args": ["Systran/faster-whisper-small", "faster-whisper-small"],
                        }
                    ]
                }
            },
        )
        runner = FakeRunner()

        code = worker_preload.preload(["transcription"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == ["transcription"]
        assert "Missing model directory: faster-whisper-small" in capsys.readouterr().err

    def test_present_hf_snapshot_directory_skips_a_listed_bundle(self, tmp_path, monkeypatch):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["transcription"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "transcription": {
                    "models": [
                        {
                            "id": "faster-whisper-small",
                            "downloadFn": "hf_snapshot",
                            "args": ["Systran/faster-whisper-small", "faster-whisper-small"],
                        }
                    ]
                }
            },
        )
        (tmp_path / "ai" / "models" / "faster-whisper-small").mkdir(parents=True)
        runner = FakeRunner()

        code = worker_preload.preload(["transcription"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == []

    def test_model_entries_without_a_path_or_download_are_skipped(self, tmp_path, monkeypatch):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["transcription"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {"transcription": {"models": [{"id": "metadata-only"}]}},
        )
        runner = FakeRunner()

        code = worker_preload.preload(["transcription"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == []

    def test_absolute_model_path_is_checked_under_models_dir(self, tmp_path, monkeypatch, capsys):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["upscale-enhance"])
        outside = tmp_path / "outside.onnx"
        outside.write_bytes(b"x" * 10)
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "upscale-enhance": {
                    "models": [{"id": "absolute", "path": str(outside), "minSize": 10}]
                }
            },
        )
        runner = FakeRunner()

        code = worker_preload.preload(["upscale-enhance"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == ["upscale-enhance"]
        assert f"Missing model file: {outside}" in capsys.readouterr().err

    def test_healthy_model_found_before_lock_skips_the_install(
        self, tmp_path, monkeypatch, capsys
    ):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["upscale-enhance"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "upscale-enhance": {
                    "models": [
                        {
                            "id": "realesrgan-x4plus",
                            "path": "realesrgan/RealESRGAN_x4plus.pth",
                            "minSize": 10,
                        }
                    ]
                }
            },
        )
        model_path = tmp_path / "ai" / "models" / "realesrgan" / "RealESRGAN_x4plus.pth"
        real_lock = worker_preload.install_lock

        @contextlib.contextmanager
        def lock_after_another_installer_heals_models(ai_directory):
            with real_lock(ai_directory):
                model_path.parent.mkdir(parents=True, exist_ok=True)
                model_path.write_bytes(b"x" * 10)
                yield

        monkeypatch.setattr(
            worker_preload, "install_lock", lock_after_another_installer_heals_models
        )
        runner = FakeRunner()

        code = worker_preload.preload(["upscale-enhance"], directory=directory, runner=runner)

        assert code == 0
        assert runner.calls == []
        err = capsys.readouterr().err
        assert "Missing model file: realesrgan/RealESRGAN_x4plus.pth" in err
        assert "already installed" in err
        assert err.count("reinstalling") == 1

    def test_dry_run_reports_a_listed_bundle_with_missing_models(self, tmp_path, monkeypatch, capsys):
        directory = str(tmp_path / "ai")
        _write_installed(directory, ["upscale-enhance"])
        _write_manifest(
            monkeypatch,
            tmp_path,
            {
                "upscale-enhance": {
                    "models": [
                        {
                            "id": "realesrgan-x4plus",
                            "path": "realesrgan/RealESRGAN_x4plus.pth",
                            "minSize": 10,
                        }
                    ]
                }
            },
        )
        runner = FakeRunner()

        code = worker_preload.preload(
            ["upscale-enhance"], directory=directory, dry_run=True, runner=runner
        )

        assert code == 0
        assert runner.calls == []
        assert not os.path.exists(os.path.join(directory, "install.flock"))
        err = capsys.readouterr().err
        assert "Missing model file: realesrgan/RealESRGAN_x4plus.pth" in err
        assert "would install" in err


class TestInstallerEnv:
    def test_drops_the_api_venv_lock_handshake(self, monkeypatch, tmp_path):
        monkeypatch.setenv("DATA_DIR", str(tmp_path))
        monkeypatch.setenv("SNAPOTTER_VENV_LOCK_HANDSHAKE", "1")
        monkeypatch.delenv("PIP_CACHE_DIR", raising=False)

        env = worker_preload.installer_env("upscale-enhance")

        assert "SNAPOTTER_VENV_LOCK_HANDSHAKE" not in env
        assert env["BUNDLE_ID"] == "upscale-enhance"
        assert env["PIP_CACHE_DIR"] == os.path.join(str(tmp_path), "ai", "pip-cache")
        assert env["PYTHON_VENV_PATH"] == os.path.join(str(tmp_path), "ai", "venv")

    def test_keeps_the_worker_secrets_away_from_the_installer(self, monkeypatch, tmp_path):
        monkeypatch.setenv("DATA_DIR", str(tmp_path))
        monkeypatch.setenv("AI_REMOTE_TOKEN", "worker-secret")
        monkeypatch.setenv("AI_REMOTE_TOKEN_FILE", "/run/secrets/token")
        monkeypatch.setenv("HF_TOKEN", "hf-secret")
        monkeypatch.setenv("OTEL_EXPORTER_OTLP_HEADERS", "authorization=Bearer otel-secret")
        monkeypatch.setenv("DATABASE_URL", "postgres://user:pass@db/app")
        monkeypatch.setenv("SOME_OPERATOR_VARIABLE", "anything")

        env = worker_preload.installer_env("upscale-enhance")

        for name in (
            "AI_REMOTE_TOKEN",
            "AI_REMOTE_TOKEN_FILE",
            "HF_TOKEN",
            "OTEL_EXPORTER_OTLP_HEADERS",
            "DATABASE_URL",
            "SOME_OPERATOR_VARIABLE",
        ):
            assert name not in env
        assert "worker-secret" not in env.values()

    def test_passes_what_the_installer_needs_to_reach_the_network(self, monkeypatch, tmp_path):
        wanted = {
            "DATA_DIR": str(tmp_path),
            "HTTPS_PROXY": "http://proxy.internal:3128",
            "no_proxy": "localhost",
            "SSL_CERT_FILE": "/etc/ssl/corp.pem",
            "PIP_INDEX_URL": "https://pypi.internal/simple",
            "HF_ENDPOINT": "https://hf.internal",
            "TMPDIR": str(tmp_path / "tmp"),
            "PIP_CACHE_DIR": str(tmp_path / "pip"),
            "PYTHON_VENV_PATH": str(tmp_path / "venv"),
            "SNAPOTTER_BUNDLE_LOCAL_PATH": str(tmp_path / "bundles"),
        }
        for name, value in wanted.items():
            monkeypatch.setenv(name, value)

        env = worker_preload.installer_env("upscale-enhance")

        assert {name: env.get(name) for name in wanted} == wanted
        assert env["PYTHONUNBUFFERED"] == "1"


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


# Stands in for install_feature.py: records each call under DATA_DIR, which
# is one of the few variables the installer is handed.
FAKE_INSTALLER_RECORD = (
    "import json, os, signal, sys\n"
    "data_dir = os.environ['DATA_DIR']\n"
    "with open(os.path.join(data_dir, 'calls.jsonl'), 'a') as f:\n"
    "    f.write(json.dumps({'argv': sys.argv[1:], 'env': dict(os.environ)}) + '\\n')\n"
)

FAKE_INSTALLER_FAILS = (
    FAKE_INSTALLER_RECORD
    + "sys.stderr.write(json.dumps({'progress': 5, 'stage': 'Downloading'}) + '\\n')\n"
    "sys.stderr.write(json.dumps({'error': 'boom'}) + '\\n')\n"
    "sys.exit(1)\n"
)

# install_feature.py turns SIGINT into a cleanup and exit 1. The alarm ends a
# child nobody signals, so a broken forward fails the test instead of hanging it.
FAKE_INSTALLER_WAITS_FOR_SIGINT = (
    FAKE_INSTALLER_RECORD
    + "signal.signal(signal.SIGINT, lambda *_: sys.exit(1))\n"
    "signal.alarm(60)\n"
    "with open(os.path.join(data_dir, 'ready.fifo'), 'w') as f:\n"
    "    f.write('ready')\n"
    "while True:\n"
    "    signal.pause()\n"
)


def _recorded_calls(data_dir):
    with open(os.path.join(str(data_dir), "calls.jsonl"), encoding="utf-8") as f:
        return [json.loads(line) for line in f]


def _interrupt_once_the_installer_is_ready(data_dir):
    """SIGINT this process as soon as the fake installer says it is running."""
    fifo = os.path.join(str(data_dir), "ready.fifo")
    os.mkfifo(fifo)

    def wait_then_interrupt():
        # Blocks until the child opens the FIFO, which it does after its own
        # SIGINT handler is in place.
        with open(fifo, encoding="utf-8") as f:
            f.read()
        os.kill(os.getpid(), signal.SIGINT)

    thread = threading.Thread(target=wait_then_interrupt, daemon=True)
    thread.start()
    return thread


class TestRunInstaller:
    def test_passes_the_api_arguments_and_reports_the_error(self, monkeypatch, tmp_path):
        script = tmp_path / "fake_install.py"
        script.write_text(FAKE_INSTALLER_FAILS)
        manifest = tmp_path / "manifest.json"
        monkeypatch.setattr(worker_preload, "INSTALL_SCRIPT", str(script))
        monkeypatch.setenv("FEATURE_MANIFEST_PATH", str(manifest))
        monkeypatch.setenv("DATA_DIR", str(tmp_path))
        monkeypatch.setenv("AI_REMOTE_TOKEN", "worker-secret")

        code, error = worker_preload.run_installer("transcription")

        assert (code, error) == (1, "boom")
        (call,) = _recorded_calls(tmp_path)
        assert call["argv"] == [
            "transcription",
            str(manifest),
            os.path.join(str(tmp_path), "ai", "models"),
        ]
        assert call["env"]["BUNDLE_ID"] == "transcription"
        assert "AI_REMOTE_TOKEN" not in call["env"]

    @pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="FIFOs are POSIX-only")
    def test_a_forwarded_sigint_is_reported_as_a_stop(self, monkeypatch, tmp_path):
        script = tmp_path / "fake_install.py"
        script.write_text(FAKE_INSTALLER_WAITS_FOR_SIGINT)
        monkeypatch.setattr(worker_preload, "INSTALL_SCRIPT", str(script))
        monkeypatch.setenv("DATA_DIR", str(tmp_path))
        before = signal.getsignal(signal.SIGINT)
        thread = _interrupt_once_the_installer_is_ready(tmp_path)

        code, error = worker_preload.run_installer("transcription")

        thread.join()
        assert (code, error) == (130, "stopped by SIGINT")
        assert signal.getsignal(signal.SIGINT) is before

    @pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="FIFOs are POSIX-only")
    def test_a_sigint_during_an_install_ends_the_preload(self, monkeypatch, tmp_path):
        script = tmp_path / "fake_install.py"
        script.write_text(FAKE_INSTALLER_WAITS_FOR_SIGINT)
        monkeypatch.setattr(worker_preload, "INSTALL_SCRIPT", str(script))
        monkeypatch.setenv("DATA_DIR", str(tmp_path))
        thread = _interrupt_once_the_installer_is_ready(tmp_path)

        code = worker_preload.preload(
            ["upscale-enhance", "transcription"],
            directory=str(tmp_path / "ai"),
            runner=worker_preload.run_installer,
        )

        thread.join()
        assert code == 1
        assert [call["argv"][0] for call in _recorded_calls(tmp_path)] == ["upscale-enhance"]
