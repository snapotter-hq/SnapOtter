import { describe, expect, it } from "vitest";
import {
  desktopHostProperties,
  desktopSentryTags,
} from "../../../apps/api/src/lib/desktop-host-info.js";

const DESKTOP = {
  SNAPOTTER_DESKTOP: "1",
  SNAPOTTER_HOST_OS: "win32",
  SNAPOTTER_INSTALL_FORMAT: "exe-nsis",
  SNAPOTTER_RUNTIME_BACKEND: "wsl2",
  SNAPOTTER_HOST_RAM_GB: "16",
  SNAPOTTER_HOST_CPUS: "8",
  SNAPOTTER_HOST_FREE_DISK_GB: "212",
};

describe("desktopHostProperties", () => {
  it("reports nothing outside the desktop app, even if the variables leak in", () => {
    expect(desktopHostProperties({ ...DESKTOP, SNAPOTTER_DESKTOP: "0" })).toEqual({});
  });

  it("reports the machine the shell described", () => {
    expect(desktopHostProperties(DESKTOP)).toEqual({
      host_os: "win32",
      install_format: "exe-nsis",
      runtime_backend: "wsl2",
      host_ram_gb: 16,
      host_cpus: 8,
      host_free_disk_gb: 212,
    });
  });

  it("drops values outside the fixed vocabularies instead of passing them through", () => {
    expect(
      desktopHostProperties({
        SNAPOTTER_DESKTOP: "1",
        SNAPOTTER_HOST_OS: "Windows 11 Pro (alice-laptop)",
        SNAPOTTER_INSTALL_FORMAT: "msi",
        SNAPOTTER_RUNTIME_BACKEND: "docker",
        SNAPOTTER_HOST_RAM_GB: "lots",
        SNAPOTTER_HOST_CPUS: "-2",
        SNAPOTTER_HOST_FREE_DISK_GB: "",
      }),
    ).toEqual({});
  });

  it("drops numbers written any way but plain decimal", () => {
    expect(
      desktopHostProperties({
        SNAPOTTER_DESKTOP: "1",
        SNAPOTTER_HOST_RAM_GB: "0x10",
        SNAPOTTER_HOST_CPUS: "1e3",
        SNAPOTTER_HOST_FREE_DISK_GB: " 212 ",
      }),
    ).toEqual({});
  });

  it("validates each fact on its own, so one bad value never drops the others", () => {
    expect(
      desktopHostProperties({
        ...DESKTOP,
        SNAPOTTER_INSTALL_FORMAT: "msi",
        SNAPOTTER_HOST_RAM_GB: "lots",
      }),
    ).toEqual({
      host_os: "win32",
      runtime_backend: "wsl2",
      host_cpus: 8,
      host_free_disk_gb: 212,
    });
  });

  it("rounds the numbers to whole units and caps outliers", () => {
    expect(
      desktopHostProperties({
        SNAPOTTER_DESKTOP: "1",
        SNAPOTTER_HOST_RAM_GB: "15.6",
        SNAPOTTER_HOST_CPUS: "99999",
        SNAPOTTER_HOST_FREE_DISK_GB: "212.5",
      }),
    ).toEqual({ host_ram_gb: 16, host_cpus: 1024, host_free_disk_gb: 213 });
  });
});

describe("desktopSentryTags", () => {
  it("tags errors with the three low-cardinality strings only", () => {
    expect(desktopSentryTags(DESKTOP)).toEqual({
      host_os: "win32",
      install_format: "exe-nsis",
      runtime_backend: "wsl2",
    });
  });

  it("adds nothing outside the desktop app", () => {
    expect(desktopSentryTags({})).toEqual({});
  });
});
