import { describe, expect, it } from "vitest";
import { auditRowsToCsv } from "../../../apps/api/src/routes/enterprise/audit-export.js";

const row = {
  id: "1",
  actorId: "u1",
  actorUsername: "alice",
  action: "login",
  targetType: "",
  targetId: "",
  details: "",
  ipAddress: "",
  requestId: "",
  createdAt: "2026-12-12T00:00:00.000Z",
};

describe("auditRowsToCsv", () => {
  it("writes the header and a plain row unchanged", () => {
    expect(auditRowsToCsv([row])).toBe(
      "id,actorId,actorUsername,action,targetType,targetId,details,ipAddress,requestId,createdAt\n1,u1,alice,login,,,,,,2026-12-12T00:00:00.000Z",
    );
  });

  it("keeps attacker-controlled cells from running as formulas (#6022)", () => {
    const csv = auditRowsToCsv([
      { ...row, actorUsername: '=HYPERLINK("http://evil.test","x")', targetId: "@SUM(A1)" },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.test"",""x"")"`);
    expect(csv).toContain(`"'@SUM(A1)"`);
  });

  it("quotes commas, quotes, newlines and a bare CR in details", () => {
    const csv = auditRowsToCsv([{ ...row, details: '{"a":"x,y"}\r\nz' }]);
    expect(csv).toContain(`"{""a"":""x,y""}\r\nz"`);
  });
});
