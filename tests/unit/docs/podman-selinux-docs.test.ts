import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const docs = join(root, "apps/docs");

const locales = ["", "ar", "de", "es", "fr", "hi", "id", "it", "ja", "ko", "nl", "pl"]
  .concat(["pt-BR", "ru", "sv", "th", "tr", "uk", "vi", "zh-CN", "zh-TW"])
  .map((l) => (l === "" ? "guide" : `${l}/guide`));

const read = (dir: string, file: string) => readFileSync(join(docs, dir, file), "utf8");

// #4823: the single-container Compose file works as written on Podman with
// SELinux enforcing only if bind mounts carry :Z, and the page that links to it
// must keep the anchor in every locale.
describe("Podman and SELinux docs (#4823)", () => {
  test("deployment has the section between Volumes and Environment Variables in every locale", () => {
    for (const dir of locales) {
      const page = read(dir, "deployment.md");
      const podman = page.indexOf("{#podman-selinux}");
      expect(podman, `${dir}: missing {#podman-selinux}`).toBeGreaterThan(-1);
      expect(podman, `${dir}: after storage-permissions`).toBeGreaterThan(
        page.indexOf("{#storage-permissions}"),
      );
      expect(podman, `${dir}: before environment-variables`).toBeLessThan(
        page.indexOf("{#environment-variables}"),
      );
    }
  });

  test("the section carries the tested commands and options in every locale", () => {
    for (const dir of locales) {
      const page = read(dir, "deployment.md");
      const section = page.slice(
        page.indexOf("{#podman-selinux}"),
        page.indexOf("{#environment-variables}"),
      );
      for (const needle of [
        "./data:/data:Z",
        "./workspace:/tmp/workspace:Z",
        "docker.io/snapotter/snapotter:latest",
        "userns_mode: keep-id",
        'user: "0:0"',
        "podman unshare",
        "issues/5392",
      ]) {
        expect(section, `${dir}: ${needle}`).toContain(needle);
      }
    }
  });

  test("getting-started links to the section in every locale", () => {
    for (const dir of locales) {
      const prefix = dir === "guide" ? "" : `/${dir.split("/")[0]}`;
      expect(read(dir, "getting-started.md"), dir).toContain(
        `](${prefix}/guide/deployment#podman-selinux)`,
      );
    }
  });
});
