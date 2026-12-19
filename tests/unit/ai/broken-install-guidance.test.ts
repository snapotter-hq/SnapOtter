import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { hasPython, pythonBin } from "../../helpers/python-gate.js";

const pyDir = resolve(dirname(fileURLToPath(import.meta.url)), "../../../packages/ai/python");

/**
 * Ask the tool scripts what they tell a user whose libraries are installed but
 * will not load, for each kind of install. `can_reseed_venv` is the same probe
 * the installer uses, patched here instead of depending on /opt/venv.
 */
function failureMessages(canReseed: boolean): Record<string, string> {
  const script = `
import importlib.util, json, os, sys, types

py_dir = ${JSON.stringify(pyDir)}
sys.path.insert(0, py_dir)
import venv_state

venv_state.can_reseed_venv = lambda: ${canReseed ? "True" : "False"}

# colorize.py imports these at module load; stubs keep the module importable
# on hosts without them.
sys.modules["cv2"] = types.ModuleType("cv2")
sys.modules["numpy"] = types.ModuleType("numpy")
fake_pil = types.ModuleType("PIL")
fake_pil.Image = types.SimpleNamespace()
sys.modules["PIL"] = fake_pil

def load(name):
    spec = importlib.util.spec_from_file_location(name + "_under_test", os.path.join(py_dir, name + ".py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

upscale = load("upscale")
colorize = load("colorize")
remove_bg = load("remove_bg")
print(json.dumps({
    "upscale": upscale.realesrgan_failure_message(RuntimeError("CUDA error: no kernel image")),
    "colorize": colorize.ddcolor_failure_message(RuntimeError("InvalidGraph: node input missing")),
    "background": remove_bg.background_removal_import_message("No module named 'rembg'"),
}))
`;

  const res = spawnSync(pythonBin as string, ["-c", script], {
    encoding: "utf8",
    timeout: 30_000,
  });
  expect(res.status, res.stderr).toBe(0);
  return JSON.parse(res.stdout) as Record<string, string>;
}

describe.skipIf(!hasPython)("broken AI install guidance", () => {
  it("points the official image at Reset AI Environment", () => {
    const messages = failureMessages(true);

    for (const message of Object.values(messages)) {
      expect(message).toContain("Reset AI Environment");
      expect(message).not.toContain("needs rebuilding");
    }
    expect(messages.upscale).toContain("Reinstall it from Settings > AI Features");
    expect(messages.colorize).toContain("Reinstall it from Settings > AI Features");
    expect(messages.background).toContain(
      "Reinstall Background Removal from Settings > AI Features",
    );
  });

  it("tells a native install to rebuild the environment instead of resetting it", () => {
    const messages = failureMessages(false);

    for (const message of Object.values(messages)) {
      // A native reset keeps the shared venv, so the stale package survives and
      // the tool fails the same way (#796).
      expect(message).not.toContain("Reset AI Environment");
      expect(message).toContain("AI Python environment needs rebuilding");
    }
    expect(messages.upscale).toContain("Reinstall it from Settings > AI Features");
    expect(messages.colorize).toContain("Reinstall it from Settings > AI Features");
    expect(messages.background).toContain(
      "Reinstall Background Removal from Settings > AI Features",
    );
  });

  it("keeps the per-tool fallback after the repair advice", () => {
    const messages = failureMessages(false);

    expect(messages.upscale).toContain("model=lanczos");
    expect(messages.colorize).toContain("model=opencv");
  });

  it("keeps the reseed capability defined once", () => {
    // The tool scripts need only the wording; the installer and the feature
    // status route need the probe. A second copy is how the two drift apart.
    const installer = readFileSync(join(pyDir, "install_feature.py"), "utf8");
    expect(installer).toContain("from venv_state import can_reseed_venv");
    expect(installer).not.toMatch(/^def can_reseed_venv\(/mu);

    for (const script of ["upscale.py", "colorize.py", "remove_bg.py"]) {
      const source = readFileSync(join(pyDir, script), "utf8");
      expect(source).toContain("from venv_state import broken_install_remedy");
      expect(source).not.toMatch(/^def can_reseed_venv\(/mu);
    }
  });
});
