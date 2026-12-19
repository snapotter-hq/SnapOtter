/**
 * A tool route's catch-all must not answer a storage 5xx as 422.
 *
 * putObject() and getObjectBuffer() report a storage outage as an error carrying
 * a 5xx statusCode. A catch that answers reply.status(422) for every failure
 * blames the user's file for it and keeps the error away from the global error
 * handler, so nothing is reported to Sentry. #1667 and #1671 added
 * `if (hasServerErrorStatus(err)) throw err;` to 17 of these catches by hand,
 * one route at a time; this is the guard that keeps the next one honest.
 *
 * The check walks every TryStatement in apps/api/src/routes/tools/*.ts with the
 * TypeScript compiler API (a regex scan is brittle across formatting) and flags
 * a catch that answers 422 when its try calls putObject() or getObjectBuffer(),
 * unless the catch also lets server faults through. Two shapes count:
 *
 * - a conditional rethrow that tests hasServerErrorStatus(), and
 * - a rethrow outside any input-error branch (collage.ts: answer 422 for input
 *   errors only, `throw err` for everything else).
 *
 * Deliberately scoped to storage calls. About two dozen other routes answer 422
 * for decode-only work whose errors carry no status, and flagging those would
 * need a large allowlist. sign-pdf.ts is out of scope for the same reason: its
 * 422 catch wraps waitForJob(), not a storage call, and it reports the job's own
 * status since #3668.
 *
 * Known limits: it matches names rather than resolving types, so it follows an
 * aliased import of putObject from the file's import clause but not one
 * re-exported through another module, and it does not see a 422 written into a
 * constant. It walks nested functions inside a try, because a putObject() in a
 * map() awaited by that try still reaches the catch.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROUTES = join(__dirname, "../../../apps/api/src/routes/tools");

const STORAGE_CALLS = ["putObject", "getObjectBuffer"];

interface Finding {
  file: string;
  line: number;
  what: string;
}

function parse(name: string, src: string): ts.SourceFile {
  return ts.createSourceFile(name, src, ts.ScriptTarget.Latest, true);
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function walk(node: ts.Node, visit: (node: ts.Node) => void): void {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

/** The local names a file binds the storage helpers to. */
function storageNames(sf: ts.SourceFile): Set<string> {
  const names = new Set(STORAGE_CALLS);
  for (const statement of sf.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }
    if (!statement.moduleSpecifier.text.endsWith("object-storage.js")) continue;
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const element of bindings.elements) {
      if (STORAGE_CALLS.includes((element.propertyName ?? element.name).text)) {
        names.add(element.name.text);
      }
    }
  }
  return names;
}

function callsAny(node: ts.Node, names: Set<string>): boolean {
  let found = false;
  walk(node, (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && names.has(n.expression.text)) {
      found = true;
    }
  });
  return found;
}

/** `something.status(422)` or `something.code(422)`, the reply shapes. */
function answersUnprocessable(node: ts.Node): boolean {
  let found = false;
  walk(node, (n) => {
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      ["status", "code"].includes(n.expression.name.text) &&
      n.arguments.length === 1 &&
      ts.isNumericLiteral(n.arguments[0]) &&
      n.arguments[0].text === "422"
    ) {
      found = true;
    }
  });
  return found;
}

function throwsSomewhere(node: ts.Node): boolean {
  let found = false;
  walk(node, (n) => {
    if (ts.isThrowStatement(n)) found = true;
  });
  return found;
}

/**
 * A branch that lets server faults reach the global error handler:
 * `if (hasServerErrorStatus(err)) throw err;`, including the
 * `isDecoderUnavailable(err) || hasServerErrorStatus(err)` form.
 */
function rethrowsServerFaults(catchClause: ts.CatchClause): boolean {
  let found = false;
  walk(catchClause.block, (n) => {
    if (
      ts.isIfStatement(n) &&
      callsAny(n.expression, new Set(["hasServerErrorStatus"])) &&
      throwsSomewhere(n.thenStatement)
    ) {
      found = true;
    }
  });
  return found;
}

/** `throw` in the catch body outside any input-error branch, the collage.ts shape. */
function rethrowsEverythingElse(catchClause: ts.CatchClause): boolean {
  const isNegatedInputTest = (condition: ts.Expression): boolean => {
    let expr = condition;
    while (ts.isParenthesizedExpression(expr)) expr = expr.expression;
    return (
      ts.isPrefixUnaryExpression(expr) &&
      expr.operator === ts.SyntaxKind.ExclamationToken &&
      /Input/.test(expr.operand.getText())
    );
  };

  return catchClause.block.statements.some((statement) => {
    if (ts.isThrowStatement(statement)) return true;
    return (
      ts.isIfStatement(statement) &&
      isNegatedInputTest(statement.expression) &&
      throwsSomewhere(statement.thenStatement)
    );
  });
}

interface Analysis {
  findings: Finding[];
  /** Catch-alls matching the rule, whether they pass or not. */
  checked: number;
}

/** Every 422 catch around a storage call in one file. */
function analyze(name: string, src: string): Analysis {
  const sf = parse(name, src);
  const storage = storageNames(sf);
  const findings: Finding[] = [];
  let checked = 0;

  walk(sf, (node) => {
    if (!ts.isTryStatement(node) || !node.catchClause) return;
    if (!callsAny(node.tryBlock, storage)) return;
    if (!answersUnprocessable(node.catchClause.block)) return;
    checked++;
    if (rethrowsServerFaults(node.catchClause)) return;
    if (rethrowsEverythingElse(node.catchClause)) return;
    findings.push({
      file: name,
      line: lineOf(sf, node),
      what: "answers 422 for a storage call's failure without letting a server fault through",
    });
  });

  return { findings, checked };
}

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

const files = routeFiles(ROUTES).map((path) => ({
  name: relative(ROUTES, path),
  src: readFileSync(path, "utf8"),
}));

const check = (name: string, src: string) => analyze(name, src).findings;

/**
 * Remove the server-fault rethrow from the first passing catch in a real file,
 * so the test can prove the guard flags that exact regression rather than only
 * a hand-written fixture.
 */
function dropServerGuard(name: string, src: string): string {
  const sf = parse(name, src);
  let guard: ts.IfStatement | undefined;
  walk(sf, (node) => {
    if (guard || !ts.isTryStatement(node) || !node.catchClause) return;
    if (!callsAny(node.tryBlock, storageNames(sf))) return;
    if (!answersUnprocessable(node.catchClause.block)) return;
    walk(node.catchClause.block, (n) => {
      if (
        !guard &&
        ts.isIfStatement(n) &&
        callsAny(n.expression, new Set(["hasServerErrorStatus"])) &&
        throwsSomewhere(n.thenStatement)
      ) {
        guard = n;
      }
    });
  });
  if (!guard) throw new Error(`${name} no longer has a guarded 422 catch to remove`);
  return src.slice(0, guard.getStart(sf)) + src.slice(guard.getEnd());
}

describe("a storage failure is never answered as a bad file", () => {
  it("finds the tool routes", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("every 422 catch around a storage call lets server faults through", () => {
    const offenders = files.flatMap(({ name, src }) =>
      check(name, src).map((f) => `${f.file}:${f.line} ${f.what}`),
    );
    expect(offenders).toEqual([]);
  });

  it("still finds the catches it is meant to check", () => {
    // A guard that parses nothing passes everything.
    const checked = files.map(({ name, src }) => analyze(name, src).checked);
    expect(checked.reduce((a, b) => a + b, 0)).toBeGreaterThan(10);
  });

  it("flags a real route that loses its rethrow", () => {
    // qr-generate.ts: putObject, then a catch that answers 422 for the rest.
    const name = "qr-generate.ts";
    const real = files.find((f) => f.name === name)?.src ?? "";
    expect(check(name, real)).toEqual([]);
    const findings = check(name, dropServerGuard(name, real));
    expect(findings.map((f) => f.file)).toEqual([name]);
  });

  it("flags the collage shape losing its final rethrow", () => {
    // collage.ts answers 422 for input errors and throws the rest; drop the throw.
    const name = "collage.ts";
    const real = files.find((f) => f.name === name)?.src ?? "";
    expect(check(name, real)).toEqual([]);
    const sf = parse(name, real);
    let rethrow: ts.ThrowStatement | undefined;
    walk(sf, (node) => {
      if (rethrow || !ts.isTryStatement(node) || !node.catchClause) return;
      if (!callsAny(node.tryBlock, storageNames(sf))) return;
      const last = node.catchClause.block.statements.at(-1);
      if (last && ts.isThrowStatement(last)) rethrow = last;
    });
    if (!rethrow) throw new Error("collage.ts no longer rethrows at the end of its storage catch");
    const mutated = real.slice(0, rethrow.getStart(sf)) + real.slice(rethrow.getEnd());
    expect(check(name, mutated).map((f) => f.file)).toEqual([name]);
  });
});

describe("the storage-catch guard catches what the rule describes", () => {
  const route = (tryBody: string, catchBody: string) => `
    app.post("/r", async (request, reply) => {
      try { ${tryBody} } catch (err) { ${catchBody} }
    });
  `;
  const STORE = 'await putObject("outputs/job/out.png", buffer);';
  const ANSWER_422 =
    'request.log.warn({ err }, "failed"); return reply.status(422).send({ error: "Processing failed" });';

  it("passes a catch that rethrows server faults", () => {
    expect(
      check("r.ts", route(STORE, `if (hasServerErrorStatus(err)) throw err; ${ANSWER_422}`)),
    ).toEqual([]);
    expect(
      check(
        "r.ts",
        route(
          STORE,
          `if (isDecoderUnavailable(err) || hasServerErrorStatus(err)) throw err; ${ANSWER_422}`,
        ),
      ),
    ).toEqual([]);
  });

  it("passes a catch that rethrows everything outside its input branch", () => {
    const collage = `
      if (err instanceof InputValidationError || isToolInputError(err)) {
        return reply.status(422).send({ error: "Collage creation failed" });
      }
      throw err;
    `;
    expect(check("r.ts", route(STORE, collage))).toEqual([]);
    const negated = `
      if (!isToolInputError(err)) throw err;
      return reply.status(422).send({ error: "Processing failed" });
    `;
    expect(check("r.ts", route(STORE, negated))).toEqual([]);
  });

  it("flags a catch that answers 422 with no rethrow", () => {
    expect(check("r.ts", route(STORE, ANSWER_422))).toHaveLength(1);
  });

  it("flags the same shape around getObjectBuffer", () => {
    const read = "const buffer = await getObjectBuffer(key);";
    expect(check("r.ts", route(read, ANSWER_422))).toHaveLength(1);
  });

  it("follows an aliased import of the storage helper", () => {
    const src = `
      import { putObject as store } from "../../lib/object-storage.js";
      ${route('await store("outputs/job/out.png", buffer);', ANSWER_422)}
    `;
    expect(check("r.ts", src)).toHaveLength(1);
  });

  it("flags a putObject nested in a closure the try awaits", () => {
    const nested = "await Promise.all(parts.map(async (p) => putObject(p.key, p.buffer)));";
    expect(check("r.ts", route(nested, ANSWER_422))).toHaveLength(1);
  });

  it("does not flag a 422 catch whose try never touches storage", () => {
    expect(check("r.ts", route("await decode(input);", ANSWER_422))).toEqual([]);
  });

  it("does not flag a storage catch that answers another status", () => {
    const answer400 = 'return reply.status(400).send({ error: "Invalid input" });';
    expect(check("r.ts", route(STORE, answer400))).toEqual([]);
  });

  it("follows a try whose storage call sits in a nested blocked branch", () => {
    const inner = "if (needsWrite) { await putObject(key, buffer); }";
    expect(check("r.ts", route(inner, ANSWER_422))).toHaveLength(1);
  });
});
