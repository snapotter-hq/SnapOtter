// Stops a linked worktree from popping, applying, or dropping another
// worktree's stash. Git stores the stash stack in the shared common dir, so
// parallel worktrees and lint-staged backups all push onto one list.

const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { expandVars, recordAssignments, splitCommands, tokenize, verdict } = require("./input.cjs");

const GUARDED_ACTIONS = new Set(["pop", "apply", "drop", "clear"]);
const GIT_VALUE_OPTIONS = new Set([
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
]);

function expandDir(raw, vars) {
  return expandVars(raw, vars).replace(/^~(?=\/|$)/, process.env.HOME || "~");
}

function isLinkedWorktree(dir) {
  try {
    const [gitDir, commonDir] = execFileSync(
      "git",
      ["-C", dir, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    )
      .trim()
      .split("\n");
    return (
      Boolean(gitDir) && Boolean(commonDir) && path.resolve(gitDir) !== path.resolve(commonDir)
    );
  } catch {
    return false;
  }
}

function currentBranch(dir) {
  try {
    return execFileSync("git", ["-C", dir, "branch", "--show-current"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
}

// Parses `WIP on <branch>: ...` and `On <branch>: ...` from a stash reflog subject.
// Returns null for detached HEAD `(no branch)` or custom store entries such as
// `lint-staged automatic backup`.
function stashBranch(subject) {
  const match = /^(?:WIP on|On) ([^:]+):/.exec(String(subject || "").trim());
  if (!match || match[1] === "(no branch)") return null;
  return match[1];
}

function stashEntries(dir) {
  try {
    const out = execFileSync("git", ["-C", dir, "stash", "list", "--format=%gd%x09%gs"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const entries = new Map();
    for (const line of out.split("\n")) {
      if (!line) continue;
      const tab = line.indexOf("\t");
      if (tab === -1) continue;
      entries.set(line.slice(0, tab), line.slice(tab + 1));
    }
    return entries;
  } catch {
    return new Map();
  }
}

function normalizeStashRef(arg) {
  if (!arg || arg === "stash" || arg === "refs/stash") return "stash@{0}";
  if (/^\d+$/.test(arg)) return `stash@{${arg}}`;
  return arg;
}

// Finds the git command token after leading env assignments (`FOO=1 git ...`)
// or `env` / `command` wrappers, ignoring `git` inside arguments to echo/grep.
function findGitIndex(tokens) {
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      i += 1;
      continue;
    }
    if (token === "env" || token === "command") {
      i += 1;
      while (i < tokens.length && tokens[i].startsWith("-")) i += 1;
      continue;
    }
    break;
  }
  if (i < tokens.length && path.basename(tokens[i]) === "git") return i;
  return -1;
}

// Returns { action, ref, dir } for a guarded `git stash` invocation, or null.
function parseStashInvocation(tokens, dir, vars) {
  const gitAt = findGitIndex(tokens);
  if (gitAt === -1) return null;

  let i = gitAt + 1;
  let target = dir;
  while (i < tokens.length && tokens[i].startsWith("-")) {
    const token = tokens[i];
    if (token === "-C" && tokens[i + 1]) {
      target = path.resolve(target, expandDir(tokens[i + 1], vars));
      i += 2;
    } else if (token.startsWith("-C") && token.length > 2) {
      target = path.resolve(target, expandDir(token.slice(2), vars));
      i += 1;
    } else if (GIT_VALUE_OPTIONS.has(token) && tokens[i + 1]) {
      i += 2;
    } else {
      i += 1;
    }
  }

  if (tokens[i] !== "stash") return null;
  const action = tokens[i + 1];
  if (!GUARDED_ACTIONS.has(action)) return null;

  const rest = tokens.slice(i + 2);
  let rawRef = null;
  for (let j = 0; j < rest.length; j += 1) {
    const arg = rest[j];
    if (arg === "--") {
      rawRef = rest[j + 1] ?? null;
      break;
    }
    if (arg.startsWith("-")) continue;
    rawRef = arg;
    break;
  }

  return {
    action,
    ref: action === "clear" ? null : normalizeStashRef(rawRef ? expandVars(rawRef, vars) : null),
    dir: target,
  };
}

function worktreeStashVerdict(command, cwd) {
  let dir = cwd || process.cwd();
  const vars = {};
  for (const { line } of splitCommands(command)) {
    const tokens = tokenize(line.trim());
    if (tokens.length === 0) continue;
    if (tokens[0] === "cd" && tokens[1]) {
      dir = path.resolve(dir, expandDir(tokens[1], vars));
      continue;
    }
    if (recordAssignments(tokens, vars)) continue;

    const invocation = parseStashInvocation(tokens, dir, vars);
    if (!invocation || !isLinkedWorktree(invocation.dir)) continue;

    const entries = stashEntries(invocation.dir);
    if (entries.size === 0) continue;

    const branch = currentBranch(invocation.dir);

    if (invocation.action === "clear") {
      for (const [ref, subject] of entries) {
        const owner = stashBranch(subject);
        if (!branch || owner !== branch) {
          const from = owner ? `branch "${owner}"` : `"${subject}"`;
          return verdict(
            "ask",
            `git stash clear would drop ${ref} from ${from} across shared worktrees (current branch is "${branch || "detached HEAD"}"). Drop only this branch's stash@{n}, or approve this run.`,
          );
        }
      }
      continue;
    }

    const subject = entries.get(invocation.ref);
    if (subject === undefined) continue;

    const owner = stashBranch(subject);
    if (branch && owner === branch) continue;

    const detail = owner
      ? `belongs to branch "${owner}", not "${branch || "detached HEAD"}"`
      : `("${subject}") does not match branch "${branch || "detached HEAD"}"`;
    return verdict(
      "ask",
      `git stash ${invocation.action} targets ${invocation.ref}, which ${detail}. Check \`git stash list\` and pass an explicit \`stash@{n}\` for this branch, or approve this run.`,
    );
  }
  return null;
}

module.exports = { parseStashInvocation, stashBranch, worktreeStashVerdict };
