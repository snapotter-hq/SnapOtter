import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtures, readFixture } from "../../../fixtures/index.js";
import {
  buildTestApp,
  createMultipartPayload,
  loginAsAdmin,
  type TestApp,
} from "../../test-server.js";

const CSV = readFixture(fixtures.data.csv);
const TSV = readFixture(fixtures.data.tsv);
const JSON_FIXTURE = readFixture(fixtures.data.json);

let testApp: TestApp;
let adminToken: string;

beforeAll(async () => {
  testApp = await buildTestApp();
  adminToken = await loginAsAdmin(testApp.app);
});

afterAll(async () => {
  await testApp.cleanup();
});

async function runTool(filename: string, content: Buffer, settings: Record<string, unknown> = {}) {
  const { body, contentType } = createMultipartPayload([
    { name: "file", filename, contentType: "application/octet-stream", content },
    { name: "settings", content: JSON.stringify(settings) },
  ]);
  return testApp.app.inject({
    method: "POST",
    url: "/api/v1/tools/files/csv-json",
    headers: { authorization: `Bearer ${adminToken}`, "content-type": contentType },
    body,
  });
}

async function csvToJson(
  filename: string,
  content: Buffer,
  settings: Record<string, unknown> = {},
): Promise<Record<string, unknown>[]> {
  const res = await runTool(filename, content, settings);
  expect(res.statusCode).toBe(200);
  const dl = await testApp.app.inject({
    method: "GET",
    url: JSON.parse(res.body).downloadUrl,
  });
  expect(dl.statusCode).toBe(200);
  return JSON.parse(dl.payload);
}

const TYPED_CSV = Buffer.from(
  "name,age,active,code,big,note,ratio\nAda,36,true,007,9007199254740993,,3.5\n",
);

describe("csv-json (pure JS, no skipIf)", () => {
  it("converts CSV to JSON with the Ada row present", async () => {
    const res = await runTool("tiny.csv", CSV, { pretty: true });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({
      method: "GET",
      url: envelope.downloadUrl,
    });
    expect(dl.statusCode).toBe(200);

    const data = JSON.parse(dl.payload);
    expect(Array.isArray(data)).toBe(true);
    const ada = data.find((r: Record<string, string>) => r.name === "Ada");
    expect(ada).toBeDefined();
    expect(ada.age).toBe("36");
  }, 30_000);

  it("converts JSON to CSV containing name,age header", async () => {
    const res = await runTool("tiny.json", JSON_FIXTURE);
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({
      method: "GET",
      url: envelope.downloadUrl,
    });
    expect(dl.statusCode).toBe(200);

    const csvText = dl.payload;
    expect(csvText).toContain("name,age");
    expect(csvText).toContain("Ada");
  }, 30_000);

  it("converts TSV to JSON with the correct keys", async () => {
    const res = await runTool("tiny.tsv", TSV, { pretty: true });
    expect(res.statusCode).toBe(200);
    const envelope = JSON.parse(res.body);
    expect(envelope.downloadUrl).toBeDefined();

    const dl = await testApp.app.inject({
      method: "GET",
      url: envelope.downloadUrl,
    });
    expect(dl.statusCode).toBe(200);

    const data = JSON.parse(dl.payload);
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBe(2);
    const first = data[0] as Record<string, string>;
    expect(first.id).toBe("1");
    expect(first.name).toBe("alpha");
  }, 30_000);

  it("keeps every CSV cell a string by default (#4384)", async () => {
    const data = await csvToJson("typed.csv", TYPED_CSV, { pretty: false });
    expect(data).toEqual([
      {
        name: "Ada",
        age: "36",
        active: "true",
        code: "007",
        big: "9007199254740993",
        note: "",
        ratio: "3.5",
      },
    ]);
  }, 30_000);

  it("infers numbers, booleans, and null when typed is on (#4384)", async () => {
    const data = await csvToJson("typed.csv", TYPED_CSV, { pretty: false, typed: true });
    expect(data).toEqual([
      {
        name: "Ada",
        age: 36,
        active: true,
        code: "007",
        big: "9007199254740993",
        note: null,
        ratio: 3.5,
      },
    ]);
    expect(typeof data[0].age).toBe("number");
    expect(typeof data[0].active).toBe("boolean");
  }, 30_000);

  it("keeps leading-zero identifiers as strings when typed is on (#4384)", async () => {
    const data = await csvToJson("zips.csv", Buffer.from("zip,total\n007,10\n012,20\n"), {
      pretty: false,
      typed: true,
    });
    expect(data).toEqual([
      { zip: "007", total: 10 },
      { zip: "012", total: 20 },
    ]);
  }, 30_000);

  it("keeps integers beyond MAX_SAFE_INTEGER as strings when typed is on (#4384)", async () => {
    const data = await csvToJson(
      "big.csv",
      Buffer.from(
        "safe,tooBig,wayTooBig\n9007199254740991,9007199254740992,12345678901234567890\n",
      ),
      { pretty: false, typed: true },
    );
    expect(data).toEqual([
      {
        safe: 9007199254740991,
        tooBig: "9007199254740992",
        wayTooBig: "12345678901234567890",
      },
    ]);
  }, 30_000);

  it("applies typed inference to TSV input too (#4384)", async () => {
    const data = await csvToJson("typed.tsv", Buffer.from("id\tcount\tok\n1\t42\ttrue\n"), {
      pretty: false,
      typed: true,
    });
    expect(data).toEqual([{ id: 1, count: 42, ok: true }]);
  }, 30_000);

  it("unwraps a single-key {data: [...]} wrapper for JSON-to-CSV (#1159)", async () => {
    const wrapped = Buffer.from(JSON.stringify({ data: [{ name: "Ada", age: 36 }] }));
    const res = await runTool("wrapped.json", wrapped);
    expect(res.statusCode).toBe(200);
    const dl = await testApp.app.inject({
      method: "GET",
      url: JSON.parse(res.body).downloadUrl,
    });
    expect(dl.payload).toContain("name,age");
    expect(dl.payload).toContain("Ada,36");
  }, 30_000);

  it("emits key/value rows for a flat object of scalars (#1159)", async () => {
    const obj = Buffer.from(JSON.stringify({ key1: "value" }));
    const res = await runTool("obj.json", obj);
    expect(res.statusCode).toBe(200);
    const dl = await testApp.app.inject({
      method: "GET",
      url: JSON.parse(res.body).downloadUrl,
    });
    expect(dl.payload).toContain("key,value");
    expect(dl.payload).toContain("key1,value");
  }, 30_000);

  it("converts a single-column CSV instead of refusing it (#2099)", async () => {
    const res = await runTool("emails.csv", Buffer.from("email\r\na@x.io\r\nb@x.io"));
    expect(res.statusCode).toBe(200);
    const dl = await testApp.app.inject({
      method: "GET",
      url: JSON.parse(res.body).downloadUrl,
    });
    expect(JSON.parse(dl.payload)).toEqual([{ email: "a@x.io" }, { email: "b@x.io" }]);
  }, 30_000);

  it("keeps a column headed __proto__ in CSV-to-JSON (#2096)", async () => {
    const res = await runTool("proto.csv", Buffer.from("__proto__,x\r\n5,1"), { pretty: false });
    expect(res.statusCode).toBe(200);
    const dl = await testApp.app.inject({
      method: "GET",
      url: JSON.parse(res.body).downloadUrl,
    });
    expect(dl.payload).toBe('[{"__proto__":"5","x":"1"}]');
  }, 30_000);

  it("round-trips a __proto__ column through JSON-to-CSV and back (#2096)", async () => {
    const toCsv = await runTool("proto.json", Buffer.from('[{"__proto__": 5, "x": 1}]'));
    expect(toCsv.statusCode).toBe(200);
    const csv = (
      await testApp.app.inject({ method: "GET", url: JSON.parse(toCsv.body).downloadUrl })
    ).payload;
    expect(csv).toBe("__proto__,x\r\n5,1");

    const back = await runTool("proto.csv", Buffer.from(csv), { pretty: false });
    expect(back.statusCode).toBe(200);
    const json = (
      await testApp.app.inject({ method: "GET", url: JSON.parse(back.body).downloadUrl })
    ).payload;
    expect(json).toBe('[{"__proto__":"5","x":"1"}]');
  }, 30_000);

  it("refuses a CSV with no rows (#2099)", async () => {
    const res = await runTool("blank.csv", Buffer.from("\r\n\r\n"));
    expect(res.statusCode).toBe(400);
  }, 30_000);

  it("still refuses a CSV with a real parse error (#2099)", async () => {
    const res = await runTool("broken.csv", Buffer.from('a,b\r\n"unterminated,1'));
    expect(res.statusCode).toBe(400);
  }, 30_000);

  it("refuses a CSV with duplicate column headers and names the duplicate (#2229)", async () => {
    const res = await runTool("dup.csv", Buffer.from("a,a\r\n1,2"));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/duplicate column headers: a/i);
  }, 30_000);

  it("refuses a CSV with duplicate __proto__ column headers (#2229)", async () => {
    const res = await runTool("dup-proto.csv", Buffer.from("__proto__,__proto__\r\n1,2"));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toMatch(/duplicate column headers: __proto__/i);
  }, 30_000);

  it("keeps a __proto__ column in JSON-to-CSV (#2062)", async () => {
    const res = await runTool("proto.json", Buffer.from('[{"__proto__": {"a": 1}, "x": 1}]'));
    expect(res.statusCode).toBe(200);
    const dl = await testApp.app.inject({
      method: "GET",
      url: JSON.parse(res.body).downloadUrl,
    });
    expect(dl.payload).toBe('__proto__,x\r\n"{""a"":1}",1');
  }, 30_000);

  it("answers 400, not 422, for empty and field-less JSON rows (#1159)", async () => {
    for (const body of ['{"data": []}', "[]", "[{}]"]) {
      const res = await runTool("empty.json", Buffer.from(body));
      expect(res.statusCode, body).toBe(400);
    }
  }, 30_000);

  it("rejects ambiguous JSON input for JSON-to-CSV", async () => {
    const obj = Buffer.from(JSON.stringify({ users: [{ id: 1 }], meta: { total: 1 } }));
    const res = await runTool("ambiguous.json", obj);
    expect(res.statusCode).toBe(400);
  }, 30_000);
});
