import { afterEach, describe, expect, it } from "vitest";
import {
  isVaapiEncoder,
  rateControlArgs,
  setEncoderInventoryForTests,
  VAAPI_DEVICE,
  VAAPI_FILTER,
  videoBitrateArgs,
  videoCodecArgs,
  withVaapiEncodeArgs,
} from "../../../packages/media-engine/src/encoders.js";

/**
 * #1090: every H.264 call site used to hardcode `-crf N -preset medium` next
 * to resolveEncoder("h264"). `-crf` is a libx264 option. h264_nvenc has no
 * crf (ffmpeg logs "Codec AVOption crf has not been used for any stream" and
 * encodes at its default VBR), so on an NVENC host the quality the user chose
 * did nothing and compress-video's three levels produced the same file. The
 * rate-control arguments are now a property of the resolved encoder.
 *
 * Assertions are exact arrays: the option names are the whole point, and an
 * existence-only check would pass with `-crf` still in the list.
 */

const ORIGINAL_ACCEL = process.env.SNAPOTTER_HW_ACCEL;

afterEach(() => {
  if (ORIGINAL_ACCEL === undefined) delete process.env.SNAPOTTER_HW_ACCEL;
  else process.env.SNAPOTTER_HW_ACCEL = ORIGINAL_ACCEL;
  setEncoderInventoryForTests(undefined);
});

const ALL_ENCODERS = new Set([
  "h264_nvenc",
  "hevc_nvenc",
  "av1_nvenc",
  "h264_vaapi",
  "hevc_vaapi",
  "libx264",
  "libx265",
  "libsvtav1",
  "libvpx-vp9",
  "aac",
  "libopus",
  "libmp3lame",
]);

describe("rateControlArgs: software", () => {
  it("keeps crf and the medium preset for libx264", () => {
    expect(rateControlArgs("libx264", 20)).toEqual(["-crf", "20", "-preset", "medium"]);
  });

  it("keeps crf and the medium preset for libx265", () => {
    expect(rateControlArgs("libx265", 28)).toEqual(["-crf", "28", "-preset", "medium"]);
  });

  it("passes crf 0 through: lossless is a real libx264 setting", () => {
    expect(rateControlArgs("libx264", 0)).toEqual(["-crf", "0", "-preset", "medium"]);
  });

  it("passes crf 51 through", () => {
    expect(rateControlArgs("libx264", 51)).toEqual(["-crf", "51", "-preset", "medium"]);
  });
});

describe("rateControlArgs: NVENC", () => {
  it("uses constant-quality VBR and a p-preset for h264_nvenc", () => {
    expect(rateControlArgs("h264_nvenc", 20)).toEqual([
      "-rc",
      "vbr",
      "-cq",
      "20",
      "-b:v",
      "0",
      "-preset",
      "p5",
    ]);
  });

  it("uses the same dialect for hevc_nvenc", () => {
    expect(rateControlArgs("hevc_nvenc", 28)).toEqual([
      "-rc",
      "vbr",
      "-cq",
      "28",
      "-b:v",
      "0",
      "-preset",
      "p5",
    ]);
  });

  it("never lets crf 0 turn into NVENC's 'automatic' cq", () => {
    // -cq 0 means "let the driver pick", which is the very bug this replaces.
    expect(rateControlArgs("h264_nvenc", 0)).toEqual([
      "-rc",
      "vbr",
      "-cq",
      "1",
      "-b:v",
      "0",
      "-preset",
      "p5",
    ]);
  });
});

describe("rateControlArgs: VAAPI", () => {
  it("uses constant-QP rate control for h264_vaapi", () => {
    expect(rateControlArgs("h264_vaapi", 20)).toEqual(["-rc_mode", "CQP", "-qp", "20"]);
  });

  it("uses constant-QP rate control for hevc_vaapi", () => {
    expect(rateControlArgs("hevc_vaapi", 28)).toEqual(["-rc_mode", "CQP", "-qp", "28"]);
  });

  it("never lets crf 0 turn into VAAPI's 'unset' qp", () => {
    // -qp 0 is read as "not set" and the driver default (20) is used instead.
    expect(rateControlArgs("h264_vaapi", 0)).toEqual(["-rc_mode", "CQP", "-qp", "1"]);
  });
});

describe("rateControlArgs: contract", () => {
  it("distinct CRF levels stay distinct on every encoder", () => {
    // compress-video's light/balanced/strong (23/28/33) used to collapse on NVENC.
    for (const encoder of ["libx264", "h264_nvenc", "h264_vaapi"]) {
      const levels = [23, 28, 33].map((crf) => rateControlArgs(encoder, crf).join(" "));
      expect(new Set(levels).size).toBe(3);
    }
  });

  it("has a table for every encoder resolveEncoder can return for h264 and hevc", () => {
    const encoders = ["libx264", "libx265", "h264_nvenc", "hevc_nvenc", "h264_vaapi", "hevc_vaapi"];
    for (const encoder of encoders) {
      expect(() => rateControlArgs(encoder, 23)).not.toThrow();
    }
  });

  it("rejects encoders whose quality scale is not the H.264 one", () => {
    // av1_nvenc and libsvtav1 run 0..63, libvpx-vp9 wants -b:v 0 and no preset,
    // libtheora uses -q:v. Each needs its own row before a caller appears.
    for (const encoder of ["av1_nvenc", "libsvtav1", "libvpx-vp9", "libtheora", "aac"]) {
      expect(() => rateControlArgs(encoder, 20)).toThrow(encoder);
    }
  });

  it("rejects a crf outside 0..51 instead of clamping it quietly", () => {
    expect(() => rateControlArgs("libx264", -1)).toThrow(/-1/);
    expect(() => rateControlArgs("libx264", 52)).toThrow(/52/);
    expect(() => rateControlArgs("h264_nvenc", 60)).toThrow(/60/);
  });

  it("rejects a crf that is not an integer", () => {
    // A CRF map that drifted from its Zod enum yields undefined, and
    // Math.round(undefined) is NaN. ffmpeg must never see "-crf NaN".
    expect(() => rateControlArgs("libx264", Number.NaN)).toThrow(/NaN/);
    expect(() => rateControlArgs("libx264", undefined as unknown as number)).toThrow(/undefined/);
    expect(() => rateControlArgs("libx264", Number.POSITIVE_INFINITY)).toThrow(/Infinity/);
    expect(() => rateControlArgs("libx264", 23.5)).toThrow(/23\.5/);
  });
});

describe("videoCodecArgs", () => {
  it("pairs the resolved software encoder with libx264 options", () => {
    setEncoderInventoryForTests(ALL_ENCODERS);
    delete process.env.SNAPOTTER_HW_ACCEL;
    expect(videoCodecArgs("h264", 20)).toEqual([
      "-c:v",
      "libx264",
      "-crf",
      "20",
      "-preset",
      "medium",
    ]);
  });

  it("pairs the resolved NVENC encoder with NVENC options", () => {
    setEncoderInventoryForTests(ALL_ENCODERS);
    process.env.SNAPOTTER_HW_ACCEL = "nvenc";
    expect(videoCodecArgs("h264", 20)).toEqual([
      "-c:v",
      "h264_nvenc",
      "-rc",
      "vbr",
      "-cq",
      "20",
      "-b:v",
      "0",
      "-preset",
      "p5",
    ]);
  });

  it("pairs the resolved VAAPI encoder with VAAPI options", () => {
    setEncoderInventoryForTests(ALL_ENCODERS);
    process.env.SNAPOTTER_HW_ACCEL = "vaapi";
    expect(videoCodecArgs("hevc", 28)).toEqual([
      "-c:v",
      "hevc_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "28",
    ]);
  });

  it("falls back to libx264 options when the family is not in the build", () => {
    setEncoderInventoryForTests(new Set(["libx264", "aac"]));
    process.env.SNAPOTTER_HW_ACCEL = "nvenc";
    expect(videoCodecArgs("h264", 23)).toEqual([
      "-c:v",
      "libx264",
      "-crf",
      "23",
      "-preset",
      "medium",
    ]);
  });

  it("never throws for h264 or hevc under any family, with a full inventory", () => {
    setEncoderInventoryForTests(ALL_ENCODERS);
    for (const accel of [undefined, "nvenc", "vaapi"]) {
      if (accel === undefined) delete process.env.SNAPOTTER_HW_ACCEL;
      else process.env.SNAPOTTER_HW_ACCEL = accel;
      for (const target of ["h264", "hevc"] as const) {
        const args = videoCodecArgs(target, 23);
        expect(args[0]).toBe("-c:v");
        if (accel) expect(args).not.toContain("-crf");
      }
    }
  });
});

describe("videoBitrateArgs", () => {
  it("spends the bitrate as -b:v with -maxrate and a two-second -bufsize", () => {
    setEncoderInventoryForTests(ALL_ENCODERS);
    delete process.env.SNAPOTTER_HW_ACCEL;
    expect(videoBitrateArgs("h264", 1_000_000)).toEqual([
      "-c:v",
      "libx264",
      "-b:v",
      "1000000",
      "-maxrate",
      "1250000",
      "-bufsize",
      "2000000",
      "-preset",
      "medium",
    ]);
  });

  // #6008: a 141 MB target on a 1 s clip asked for ~1.07 Gbit/s, and the
  // doubled -bufsize overflowed ffmpeg's 32-bit buffer size, so the encode
  // failed instead of landing far under budget.
  it("caps a huge bitrate so -bufsize stays inside ffmpeg's int32 range", () => {
    setEncoderInventoryForTests(ALL_ENCODERS);
    delete process.env.SNAPOTTER_HW_ACCEL;
    const args = videoBitrateArgs("h264", 1_073_717_000);
    const value = (flag: string) => Number(args[args.indexOf(flag) + 1]);
    expect(value("-bufsize")).toBeLessThanOrEqual(2_147_483_647);
    expect(value("-b:v")).toBe(200_000_000);
    expect(value("-maxrate")).toBe(250_000_000);
    expect(value("-bufsize")).toBe(400_000_000);
  });

  it("rejects a bitrate that is not positive", () => {
    setEncoderInventoryForTests(ALL_ENCODERS);
    expect(() => videoBitrateArgs("h264", 0)).toThrow(/must be positive/);
    expect(() => videoBitrateArgs("h264", Number.NaN)).toThrow(/must be positive/);
  });
});

describe("withVaapiEncodeArgs (#3977)", () => {
  it("identifies VAAPI encoders only", () => {
    expect(isVaapiEncoder("h264_vaapi")).toBe(true);
    expect(isVaapiEncoder("hevc_vaapi")).toBe(true);
    expect(isVaapiEncoder("h264_nvenc")).toBe(false);
    expect(isVaapiEncoder("libx264")).toBe(false);
    expect(isVaapiEncoder("copy")).toBe(false);
  });

  it("returns non-VAAPI command lines untouched", () => {
    const sw = ["-i", "in.mp4", "-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p", "out.mp4"];
    const nvenc = [
      "-i",
      "in.mp4",
      "-c:v",
      "h264_nvenc",
      "-rc",
      "vbr",
      "-cq",
      "20",
      "-pix_fmt",
      "yuv420p",
      "out.mp4",
    ];
    const copy = ["-i", "in.mp4", "-c:v", "copy", "out.mp4"];
    expect(withVaapiEncodeArgs(sw)).toBe(sw);
    expect(withVaapiEncodeArgs(nvenc)).toBe(nvenc);
    expect(withVaapiEncodeArgs(copy)).toBe(copy);
  });

  it("prepends -vaapi_device, inserts -vf format=nv12,hwupload, and strips -pix_fmt when no filter is present", () => {
    const input = [
      "-i",
      "in.mp4",
      "-c:v",
      "h264_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "20",
      "-pix_fmt",
      "yuv420p",
      "out.mp4",
    ];
    expect(withVaapiEncodeArgs(input)).toEqual([
      "-vaapi_device",
      VAAPI_DEVICE,
      "-i",
      "in.mp4",
      "-vf",
      VAAPI_FILTER,
      "-c:v",
      "h264_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "20",
      "out.mp4",
    ]);
  });

  it("appends format=nv12,hwupload to an existing -vf chain and is idempotent", () => {
    const input = [
      "-i",
      "in.mp4",
      "-vf",
      "scale=-2:720",
      "-c:v",
      "h264_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "28",
      "-pix_fmt",
      "yuv420p",
      "out.mp4",
    ];
    const once = withVaapiEncodeArgs(input);
    expect(once).toEqual([
      "-vaapi_device",
      VAAPI_DEVICE,
      "-i",
      "in.mp4",
      "-vf",
      `scale=-2:720,${VAAPI_FILTER}`,
      "-c:v",
      "h264_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "28",
      "out.mp4",
    ]);
    expect(withVaapiEncodeArgs(once)).toEqual(once);
  });

  it("appends ;[v]format=nv12,hwupload[v] to an existing -filter_complex graph and is idempotent", () => {
    const input = [
      "-i",
      "a.mp4",
      "-i",
      "b.mp4",
      "-filter_complex",
      "[0:v][1:v]concat=n=2:v=1:a=0[v]",
      "-map",
      "[v]",
      "-c:v",
      "hevc_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "20",
      "-pix_fmt",
      "yuv420p",
      "out.mp4",
    ];
    const once = withVaapiEncodeArgs(input);
    expect(once).toEqual([
      "-vaapi_device",
      VAAPI_DEVICE,
      "-i",
      "a.mp4",
      "-i",
      "b.mp4",
      "-filter_complex",
      `[0:v][1:v]concat=n=2:v=1:a=0[v];[v]${VAAPI_FILTER}[v]`,
      "-map",
      "[v]",
      "-c:v",
      "hevc_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "20",
      "out.mp4",
    ]);
    expect(withVaapiEncodeArgs(once)).toEqual(once);
  });

  it("throws when -filter_complex lacks a [v] video output pad instead of emitting a broken graph", () => {
    const input = [
      "-i",
      "a.mp4",
      "-filter_complex",
      "[0:v]scale=320:240[outv]",
      "-map",
      "[outv]",
      "-c:v",
      "h264_vaapi",
      "-rc_mode",
      "CQP",
      "-qp",
      "20",
      "out.mp4",
    ];
    expect(() => withVaapiEncodeArgs(input)).toThrow(/\[v\]/);
  });
});
