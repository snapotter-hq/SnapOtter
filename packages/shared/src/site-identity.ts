// Shared entity identity for structured data on the landing site and docs.
// Keep this in one place so both surfaces emit the same Organization @id,
// canonical repo casing, and sameAs links.
export const SITE_IDENTITY = {
  organizationId: "https://snapotter.com/#organization",
  name: "SnapOtter",
  legalName: "Chocolate Wafers General Trading Pte. Ltd.",
  url: "https://snapotter.com",
  logo: "https://snapotter.com/logo.png",
  sameAs: [
    "https://github.com/snapotter-hq/SnapOtter",
    "https://x.com/SnapOtterHQ",
    "https://discord.gg/hr3s7HPUsr",
    "https://hub.docker.com/r/snapotter/snapotter",
    "https://docs.snapotter.com/",
    "https://github.com/snapotter-hq/SnapOtter/pkgs/container/snapotter",
  ],
} as const;
