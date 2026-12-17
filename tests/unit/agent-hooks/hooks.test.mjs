// Tests for the shared agent hooks in scripts/agent-hooks/.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const HOOKS = path.resolve(import.meta.dirname, "../../../scripts/agent-hooks");
const { gitSubcommand, splitCommands, splitSegments, tokenize } = require(
  path.join(HOOKS, "input.cjs"),
);
const { envSecretVerdict, isSecretPath } = require(path.join(HOOKS, "env-secret-guard.cjs"));
const { protectedCommandVerdict, writeTargets } = require(path.join(HOOKS, "protect-config.cjs"));
const { publishTextVerdict } = require(path.join(HOOKS, "publish-text-guard.cjs"));
const { findCredential, secretContentVerdict } = require(
  path.join(HOOKS, "secret-content-guard.cjs"),
);
const { commandVerdict, hasCommitBypass } = require(path.join(HOOKS, "guard-command.cjs"));
const { parseStashInvocation, stashBranch, worktreeStashVerdict } = require(
  path.join(HOOKS, "worktree-stash-guard.cjs"),
);

const GUARD = path.join(HOOKS, "guard-command.cjs");
// The primary checkout, even when the tests run from a linked worktree.
const REPO_ROOT = path.dirname(
  execFileSync("git", ["-C", HOOKS, "rev-parse", "--path-format=absolute", "--git-common-dir"], {
    encoding: "utf8",
  }).trim(),
);

// Built from pieces so this file never holds a live-looking token.
const FAKE_GH_TOKEN = `ghp_${"1234567890abcdefghijklmnopqrstuvwxyz"}`;
const FAKE_PASSWORD = ["password=", "correct-horse-battery-9"].join("");

let scratch;
let repo;

function git(dir, args) {
  return execFileSync(
    "git",
    ["-C", dir, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
}

beforeAll(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), "agent-hooks-test-"));
  fs.writeFileSync(path.join(scratch, "body-ok.md"), "Summary of the change.\n");
  fs.writeFileSync(
    path.join(scratch, "body-session.md"),
    "Claude-Session: https://claude.ai/code/session_1\n",
  );
  fs.writeFileSync(path.join(scratch, "body-dash.md"), "Fixes a bug \u2014 see below.\n");
  fs.writeFileSync(path.join(scratch, "body-hyphens.md"), "Fixes a bug -- see below.\n");
  fs.writeFileSync(
    path.join(scratch, "body-flags.md"),
    "Pass `--body-file` and `pnpm test -- x`.\n\n```\nnode a.js -- b\n```\nAlso --flag and a--b are fine.\n",
  );
  fs.writeFileSync(path.join(scratch, "body-secret.md"), `Uses ${FAKE_GH_TOKEN} for auth.\n`);

  repo = path.join(scratch, "repo");
  fs.mkdirSync(repo);
  git(repo, ["init", "-q"]);
  fs.writeFileSync(path.join(repo, "seed.txt"), "seed\n");
  git(repo, ["add", "seed.txt"]);
  git(repo, ["commit", "-q", "-m", "seed"]);
});

afterAll(() => {
  fs.rmSync(scratch, { recursive: true, force: true });
});

// Runs the real guard the way the harness does: JSON on stdin.
function runGuard(command, cwd = scratch) {
  const result = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }),
    encoding: "utf8",
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("input helpers", () => {
  it("splits on chained operators and newlines", () => {
    expect(splitSegments("a && b || c; d | e\nf").map((s) => s.trim())).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
  });

  it("keeps quoted separators and heredoc bodies with their command", () => {
    const command = `grep -E 'a|git commit' f; git commit -m "x\n\ny; z"\ncat > b.md <<'EOF'\nline | one\nEOF\necho done`;
    expect(splitCommands(command)).toEqual([
      { line: "grep -E 'a|git commit' f", heredocs: [] },
      { line: ` git commit -m "x\n\ny; z"`, heredocs: [] },
      { line: "cat > b.md <<'EOF'", heredocs: ["line | one"] },
      { line: "echo done", heredocs: [] },
    ]);
  });

  it("tokenizes quoted arguments as one token", () => {
    expect(tokenize(`git commit -m "fix: a b"`)).toEqual(["git", "commit", "-m", "fix: a b"]);
  });

  it("finds the git subcommand past global options", () => {
    expect(gitSubcommand(tokenize("git -C ../x commit -m y"))).toBe("commit");
    expect(gitSubcommand(tokenize("git -c user.name=a log"))).toBe("log");
    expect(gitSubcommand(tokenize("ls -la"))).toBeNull();
  });
});

describe("secret file guard", () => {
  it("recognizes secret files and leaves the template alone", () => {
    expect(isSecretPath(".license-signing-key")).toBe(true);
    expect(isSecretPath(".env")).toBe(true);
    expect(isSecretPath(".env.local")).toBe(true);
    expect(isSecretPath("~/.config/snapotter/cloudflare.env")).toBe(true);
    expect(isSecretPath("apps/web/.env.example")).toBe(false);
    expect(isSecretPath("src/index.ts")).toBe(false);
  });

  it("denies printing a secret file, including through grep and sed", () => {
    for (const command of ["cat .license-signing-key", "grep TOKEN .env", "sed -n 1p .env"]) {
      expect(envSecretVerdict(command, scratch)?.level, command).toBe("deny");
    }
  });

  it("denies staging a secret file", () => {
    expect(envSecretVerdict("git add .license-signing-key", scratch)?.level).toBe("deny");
  });

  it("asks before forced adds and copies of secret files", () => {
    expect(envSecretVerdict("git add -f dist/app.js", scratch)?.level).toBe("ask");
    expect(envSecretVerdict("cp .env backup.env", scratch)?.level).toBe("ask");
  });

  it("allows sourcing an env file and reading the template", () => {
    expect(envSecretVerdict("set -a; source .env; set +a", scratch)).toBeNull();
    expect(envSecretVerdict("cat apps/web/.env.example", scratch)).toBeNull();
  });

  it("denies a commit while a secret file is staged in a real repo", () => {
    fs.writeFileSync(path.join(repo, ".env"), "TOKEN=x\n");
    git(repo, ["add", "-f", ".env"]);
    try {
      expect(envSecretVerdict("git commit -m x", repo)?.level).toBe("deny");
    } finally {
      git(repo, ["rm", "-q", "--cached", ".env"]);
      fs.rmSync(path.join(repo, ".env"));
    }
  });
});

describe("credential content guard", () => {
  it("finds a token and a credential assignment", () => {
    expect(findCredential(FAKE_GH_TOKEN)).toMatch(/GitHub token/);
    expect(findCredential(FAKE_PASSWORD)).toMatch(/credential assignment/);
  });

  it("does not flag variable references", () => {
    expect(findCredential("token = process.env.GITHUB_TOKEN")).toBeNull();
    // A literal placeholder, not an interpolation.
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the fixture is a literal placeholder
    expect(findCredential('token: "${TOKEN}"')).toBeNull();
  });

  it("does not flag a variable reference followed by a comma or semicolon", () => {
    expect(findCredential("token: env.SNAPOTTER_X_TOKEN,")).toBeNull();
    expect(findCredential("token: env.SNAPOTTER_X_TOKEN;")).toBeNull();
    expect(findCredential("const token = process.env.SNAPOTTER_X_TOKEN;")).toBeNull();
  });

  it("does not flag optional-chained property references (#6438)", () => {
    expect(findCredential('const token = rawEnv.AI_REMOTE_TOKEN?.trim() ?? "";')).toBeNull();
    expect(findCredential("const token = rawEnv.AI_REMOTE_TOKEN.trim();")).toBeNull();
    expect(findCredential("token: config.remote?.authToken,")).toBeNull();
    expect(findCredential("const secret = options?.signingSecretValue;")).toBeNull();
    expect(findCredential("const secret = options.signingSecretValue;")).toBeNull();
  });

  it("still flags a real credential followed by a comma or semicolon", () => {
    const value = "correct-horse-battery-9";
    expect(findCredential(["password: ", '"', value, '",'].join(""))).toMatch(
      /credential assignment/,
    );
    expect(findCredential(["token=", value, ","].join(""))).toMatch(/credential assignment/);
    expect(findCredential(["secret=", value, ";"].join(""))).toMatch(/credential assignment/);
  });

  it("does not flag Rust or C++ scoped paths", () => {
    expect(findCredential("let token = crate::token::new_session_token();")).toBeNull();
    expect(findCredential("x = hex::encode(crate::token::random_bytes::<16>())")).toBeNull();
    expect(findCredential("let token = crate::rand::bytes::<32>();")).toBeNull();
  });

  it("still flags a quoted literal assigned to a token key", () => {
    const value = "a1b2c3d4e5f6g7h8i9j0k1";
    expect(findCredential(["let token = ", '"', value, '";'].join(""))).toMatch(
      /credential assignment/,
    );
    expect(findCredential(["token: ", '"', value, '",'].join(""))).toMatch(/credential assignment/);
  });

  it("denies a token pasted into a command", () => {
    expect(secretContentVerdict(`echo ${FAKE_GH_TOKEN}`, scratch)?.level).toBe("deny");
  });

  it("denies a token in staged changes and allows clean ones", () => {
    fs.writeFileSync(path.join(repo, "leak.txt"), `key ${FAKE_GH_TOKEN}\n`);
    git(repo, ["add", "leak.txt"]);
    try {
      expect(secretContentVerdict("git commit -m fix", repo)?.level).toBe("deny");
    } finally {
      git(repo, ["rm", "-q", "--cached", "leak.txt"]);
      fs.rmSync(path.join(repo, "leak.txt"));
    }
    expect(secretContentVerdict("git commit -m fix", repo)).toBeNull();
  });

  it("denies a push whose unpushed commits contain a token", () => {
    fs.writeFileSync(path.join(repo, "notes.txt"), `${FAKE_GH_TOKEN}\n`);
    git(repo, ["add", "notes.txt"]);
    git(repo, ["commit", "-q", "-m", "add notes"]);
    try {
      expect(secretContentVerdict("git push origin main", repo)?.level).toBe("deny");
    } finally {
      git(repo, ["reset", "-q", "--hard", "HEAD~1"]);
    }
  });
});

describe("protected config guard from the shell", () => {
  const asks = [
    "sed -i 's/a/b/' biome.json",
    "sed -i 's/a/b/' biome.jsonc",
    "sed -i.bak s/a/b/ tsconfig.base.json",
    "echo {} > tsconfig.json",
    "echo {} >tsconfig.json",
    "cp scratch.json tsconfig.json",
    "dd if=/dev/zero of=biome.json",
    "tee .editorconfig < /dev/null",
  ];
  for (const command of asks) {
    it(`asks on: ${command}`, () => {
      expect(protectedCommandVerdict(command)?.level).toBe("ask");
    });
  }

  const allowed = [
    "cat biome.json",
    "git diff -- biome.json > /tmp/out.diff",
    "grep -n tsconfig package.json",
    "pnpm lint:fix",
    "cp biome.json /tmp/biome.bak",
  ];
  for (const command of allowed) {
    it(`allows: ${command}`, () => {
      expect(protectedCommandVerdict(command)).toBeNull();
    });
  }

  it("names only the write target, not the source", () => {
    expect(writeTargets(tokenize("cp biome.json backup.json"))).toEqual(["backup.json"]);
    expect(writeTargets(tokenize("mv biome.json old.json"))).toEqual(["biome.json", "old.json"]);
    expect(writeTargets(tokenize("cat biome.json"))).toEqual([]);
  });
});

describe("publish text guard", () => {
  it("asks on a Claude-Session trailer in a commit", () => {
    const command = `git commit -m "feat: x\n\nClaude-Session: https://claude.ai/code/session_1"`;
    expect(publishTextVerdict(command, scratch)?.level).toBe("ask");
  });

  it("asks on a session link in PR text", () => {
    const command = `gh pr create --title t --body "see https://claude.ai/code/session_abc"`;
    expect(publishTextVerdict(command, scratch)?.level).toBe("ask");
  });

  it("asks on em dashes in an inline commit message and in a body file", () => {
    expect(publishTextVerdict(`git commit -m "fix: a \u2014 b"`, scratch)?.level).toBe("ask");
    expect(
      publishTextVerdict("gh pr create --title t --body-file body-dash.md", scratch)?.level,
    ).toBe("ask");
  });

  it("asks on a spaced double hyphen used as a dash (#4327)", () => {
    expect(publishTextVerdict(`git commit -m "fix: a -- b"`, scratch)?.level).toBe("ask");
    expect(publishTextVerdict(`gh pr create --title "a -- b" --body ok`, scratch)?.level).toBe(
      "ask",
    );
    expect(
      publishTextVerdict("gh pr create --title t --body-file body-hyphens.md", scratch)?.level,
    ).toBe("ask");
  });

  it("leaves CLI flags, code spans, and a bare command-line separator alone (#4327)", () => {
    expect(
      publishTextVerdict("gh pr create --title t --body-file body-flags.md", scratch),
    ).toBeNull();
    expect(
      publishTextVerdict(`git commit -m "fix: pass --force to x" -- seed.txt`, scratch),
    ).toBeNull();
  });

  it("asks on session links in a -F commit message file", () => {
    expect(publishTextVerdict("git commit -F body-session.md", scratch)?.level).toBe("ask");
  });

  it("denies a credential in a body file", () => {
    expect(
      publishTextVerdict("gh pr create --title t --body-file body-secret.md", scratch)?.level,
    ).toBe("deny");
  });

  it("denies a credential in an inline commit message", () => {
    expect(publishTextVerdict(`git commit -m "fix: uses ${FAKE_GH_TOKEN}"`, scratch)?.level).toBe(
      "deny",
    );
  });

  it("asks when a body file cannot be read", () => {
    expect(publishTextVerdict("gh pr create --body-file missing.md", scratch)?.level).toBe("ask");
  });

  it("reads a body file through a variable set earlier in the command", () => {
    expect(
      publishTextVerdict(`S=${scratch} && gh pr create --title t --body-file $S/body-ok.md`, "/"),
    ).toBeNull();
    expect(
      publishTextVerdict(`S=${scratch}; gh pr edit 5 --body-file "\${S}/body-dash.md"`, "/")?.level,
    ).toBe("ask");
  });

  it("checks a body file written from a heredoc in the same command", () => {
    const write = (text) =>
      `S=${scratch}/not-yet\ncat > $S/pr.md <<'EOF'\n${text}\nEOF\ngh pr create --title t --body-file $S/pr.md`;
    expect(publishTextVerdict(write("Plain summary."), scratch)).toBeNull();
    expect(publishTextVerdict(write("A \u2014 B"), scratch)?.level).toBe("ask");
  });

  it("checks a commit message fed from a heredoc", () => {
    const command = "git commit -F - <<'EOF'\nfix: a \u2014 b\nEOF";
    expect(publishTextVerdict(command, scratch)?.level).toBe("ask");
  });

  it("ignores an em dash outside the outward command", () => {
    const command = `git diff | /usr/bin/grep -n "\u2014" ; git commit -m "feat: x"`;
    expect(publishTextVerdict(command, scratch)).toBeNull();
    const script = `python3 - <<'EOF'\nprint("gh issue create \u2014")\nEOF`;
    expect(publishTextVerdict(script, scratch)).toBeNull();
  });

  it("checks the text when the repo flag precedes the subcommand", () => {
    const command = `gh -R owner/repo pr create --body "a \u2014 b"`;
    expect(publishTextVerdict(command, scratch)?.level).toBe("ask");
  });

  it("asks on squash merges without a pinned head and subject", () => {
    const ok = "gh pr merge 5 --squash --match-head-commit abc123 --subject 'feat: x'";
    expect(publishTextVerdict(ok, scratch)).toBeNull();
    expect(publishTextVerdict("gh pr merge 5 --squash --subject 'x'", scratch)?.level).toBe("ask");
    expect(
      publishTextVerdict("gh pr merge 5 --squash --match-head-commit abc", scratch)?.level,
    ).toBe("ask");
  });

  it("allows clean commits, PRs, and read-only commands", () => {
    expect(publishTextVerdict(`git commit -m "fix: plain text"`, scratch)).toBeNull();
    expect(publishTextVerdict("gh pr create --title t --body-file body-ok.md", scratch)).toBeNull();
    expect(publishTextVerdict("git log --oneline", scratch)).toBeNull();
    expect(publishTextVerdict("gh issue view 5", scratch)).toBeNull();
  });
});

describe("command verdict composition", () => {
  it("detects --no-verify and -n on commit", () => {
    expect(hasCommitBypass("git commit --no-verify -m x")).toBe(true);
    expect(hasCommitBypass("git commit -n -m x")).toBe(true);
    expect(hasCommitBypass(`git commit -m "x"`)).toBe(false);
  });

  it("ignores --no-verify quoted inside a commit message", () => {
    expect(hasCommitBypass(`git commit -m "fix: x\n\nNo git commit --no-verify was used"`)).toBe(
      false,
    );
    expect(hasCommitBypass("git commit -F - <<'EOF'\nfix: x\ngit commit -n\nEOF")).toBe(false);
  });

  it("lets a deny win over an ask in the same command", () => {
    const command = `git commit --no-verify -m "uses ${FAKE_GH_TOKEN}"`;
    expect(commandVerdict(command, scratch)?.level).toBe("deny");
  });

  it("returns ask for a bypass alone", () => {
    expect(commandVerdict("git commit --no-verify -m 'fix: x'", scratch)?.level).toBe("ask");
  });

  it("returns null for ordinary commands", () => {
    expect(commandVerdict("pnpm lint", scratch)).toBeNull();
  });
});

describe("guard-command end to end", () => {
  it("denies a credential with exit 2 and a BLOCKED message", () => {
    const result = runGuard(`echo ${FAKE_GH_TOKEN}`);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/BLOCKED: .*GitHub token/);
  });

  it("asks on a bypass with exit 0 and an ask decision on stdout", () => {
    const result = runGuard("git commit --no-verify -m 'fix: x'");
    expect(result.status).toBe(0);
    const decision = JSON.parse(result.stdout).hookSpecificOutput;
    expect(decision.hookEventName).toBe("PreToolUse");
    expect(decision.permissionDecision).toBe("ask");
    expect(decision.permissionDecisionReason).toMatch(/--no-verify/);
  });

  it("asks on a shell write to tsconfig", () => {
    const result = runGuard("sed -i 's/a/b/' tsconfig.json");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe("ask");
  });

  it("allows an ordinary command with no output", () => {
    const result = runGuard("pnpm lint");
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("asks before switching branches in the shared main checkout", () => {
    const result = runGuard("git switch -c scratch-branch", REPO_ROOT);
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).hookSpecificOutput.permissionDecision).toBe("ask");
  });

  it("does not read git words inside a grep pattern as a commit in the main checkout", () => {
    const result = runGuard(
      "sed -n 1p a.md | /usr/bin/grep -E 'FAIL|git commit|git add'",
      REPO_ROOT,
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });

  it("fails open on malformed input", () => {
    const result = spawnSync(process.execPath, [GUARD], { input: "not json", encoding: "utf8" });
    expect(result.status).toBe(0);
  });
});

describe("worktree stash guard (#5869)", () => {
  let wtA;
  let wtB;

  beforeAll(() => {
    wtA = path.join(scratch, "wt-1630");
    wtB = path.join(scratch, "wt-2346");
    git(repo, ["worktree", "add", "-q", "-b", "fix/1630", wtA]);
    git(repo, ["worktree", "add", "-q", "-b", "fix/2346-limit-message", wtB]);

    // Bottom entry (stash@{2}): created on fix/1630.
    fs.writeFileSync(path.join(wtA, "seed.txt"), "from 1630\n");
    git(wtA, ["stash", "push", "-q", "-m", "work on 1630"]);

    // Middle entry (stash@{1}): created on fix/2346-limit-message.
    fs.writeFileSync(path.join(wtB, "seed.txt"), "from 2346\n");
    git(wtB, ["stash", "push", "-q"]);

    // Top entry (stash@{0}): created via git stash store (like lint-staged backup).
    fs.writeFileSync(path.join(wtB, "seed.txt"), "from lint-staged\n");
    const sha = git(wtB, ["stash", "create"]).trim();
    git(wtB, ["stash", "store", "-q", "-m", "lint-staged automatic backup", sha]);
    git(wtB, ["checkout", "-q", "--", "seed.txt"]);
  });

  afterAll(() => {
    git(repo, ["stash", "clear"]);
    git(repo, ["worktree", "remove", "--force", wtA]);
    git(repo, ["worktree", "remove", "--force", wtB]);
  });

  it("extracts branch names from stash reflog subjects", () => {
    expect(stashBranch("WIP on fix/1630: 1234567 seed")).toBe("fix/1630");
    expect(stashBranch("On fix/2346-limit-message: custom note")).toBe("fix/2346-limit-message");
    expect(stashBranch("WIP on (no branch): 1234567 seed")).toBeNull();
    expect(stashBranch("lint-staged automatic backup")).toBeNull();
  });

  it("parses stash pop, apply, drop, and clear invocations and ignores push/list/non-git", () => {
    expect(parseStashInvocation(tokenize("git stash pop"), wtA, {})).toEqual({
      action: "pop",
      ref: "stash@{0}",
      dir: wtA,
    });
    expect(parseStashInvocation(tokenize("git stash apply --index stash@{2}"), wtA, {})).toEqual({
      action: "apply",
      ref: "stash@{2}",
      dir: wtA,
    });
    expect(parseStashInvocation(tokenize("git stash drop -q 1"), wtA, {})).toEqual({
      action: "drop",
      ref: "stash@{1}",
      dir: wtA,
    });
    expect(parseStashInvocation(tokenize("git stash clear"), wtA, {})).toEqual({
      action: "clear",
      ref: null,
      dir: wtA,
    });
    expect(parseStashInvocation(tokenize("git stash push -m x"), wtA, {})).toBeNull();
    expect(parseStashInvocation(tokenize("git stash list"), wtA, {})).toBeNull();
    expect(parseStashInvocation(tokenize("echo git stash pop"), wtA, {})).toBeNull();
  });

  it("asks on pop, apply, and drop when the targeted entry does not match the worktree branch", () => {
    // stash@{0} is a lint-staged backup with no branch prefix.
    for (const cmd of ["git stash pop", "git stash apply --index", "git stash drop -q"]) {
      const v = worktreeStashVerdict(cmd, wtA);
      expect(v?.level, cmd).toBe("ask");
      expect(v?.reason, cmd).toContain("lint-staged automatic backup");
    }

    // stash@{1} belongs to fix/2346-limit-message, not fix/1630.
    const v = worktreeStashVerdict("git stash pop stash@{1}", wtA);
    expect(v?.level).toBe("ask");
    expect(v?.reason).toContain("fix/2346-limit-message");
    expect(v?.reason).toContain("fix/1630");
  });

  it("allows an explicit stash@{n} or numeric index created on the current worktree branch", () => {
    expect(worktreeStashVerdict("git stash pop stash@{2}", wtA)).toBeNull();
    expect(worktreeStashVerdict("git stash apply --index 2", wtA)).toBeNull();
    expect(worktreeStashVerdict("git stash drop stash@{1}", wtB)).toBeNull();
  });

  it("allows git stash push, bare git stash, list, and show in a worktree", () => {
    for (const cmd of [
      "git stash",
      "git stash push -m wip",
      "git stash list",
      "git stash show stash@{0}",
    ]) {
      expect(worktreeStashVerdict(cmd, wtA), cmd).toBeNull();
    }
  });

  it("asks on git stash clear when another branch owns an entry on the shared stack", () => {
    const v = worktreeStashVerdict("git stash clear", wtA);
    expect(v?.level).toBe("ask");
    expect(v?.reason).toContain("git stash clear");
  });

  it("checks worktrees targeted via -C or cd from outside the worktree", () => {
    expect(worktreeStashVerdict(`git -C ${wtA} stash pop`, repo)?.level).toBe("ask");
    expect(worktreeStashVerdict(`cd ${wtA} && git stash apply`, scratch)?.level).toBe("ask");
    expect(worktreeStashVerdict(`git -C ${wtA} stash pop stash@{2}`, repo)).toBeNull();
  });

  it("leaves the primary checkout alone so main-checkout-guard owns it", () => {
    expect(worktreeStashVerdict("git stash pop", repo)).toBeNull();
  });

  it("allows bare pop when the top entry belongs to the current branch, and asks on detached HEAD", () => {
    const wtC = path.join(scratch, "wt-detached");
    git(repo, ["worktree", "add", "-q", "--detach", wtC]);
    try {
      // Top entry is lint-staged backup; push a stash on wtA so stash@{0} belongs to fix/1630.
      fs.writeFileSync(path.join(wtA, "seed.txt"), "top on 1630\n");
      git(wtA, ["stash", "push", "-q"]);
      try {
        expect(worktreeStashVerdict("git stash pop", wtA)).toBeNull();
        expect(worktreeStashVerdict("git stash pop", wtC)?.level).toBe("ask");
      } finally {
        git(wtA, ["stash", "drop", "-q", "stash@{0}"]);
      }
    } finally {
      git(repo, ["worktree", "remove", "--force", wtC]);
    }
  });

  it("blocks another worktree's stash end to end through guard-command", () => {
    const blocked = runGuard("git stash pop", wtA);
    expect(blocked.status).toBe(0);
    const decision = JSON.parse(blocked.stdout).hookSpecificOutput;
    expect(decision.permissionDecision).toBe("ask");
    expect(decision.permissionDecisionReason).toContain("stash@{0}");

    const allowed = runGuard("git stash pop stash@{2}", wtA);
    expect(allowed.status).toBe(0);
    expect(allowed.stdout).toBe("");
  });
});
