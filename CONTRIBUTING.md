# Contributing to SnapOtter

Thanks for your interest in contributing. This guide covers how to participate, what we accept, and how to set up your development environment.

## Ways to Contribute

### Issues (no setup required)

- **Bug reports** - Something broken? Open a [bug report](https://github.com/snapotter-hq/snapotter/issues/new?template=bug_report.yml) with reproduction steps.
- **Feature requests** - Have an idea? Start a [discussion](https://github.com/snapotter-hq/snapotter/discussions/new?category=ideas) so the community can weigh in and upvote it.
- **Translation issues** - Spot a wrong or missing translation? Open a [translation issue](https://github.com/snapotter-hq/snapotter/issues/new?template=translation.yml).
- **Documentation issues** - Something off in the docs? Open a [documentation issue](https://github.com/snapotter-hq/snapotter/issues/new?template=documentation.yml).

### Code (requires CLA)

We accept pull requests for:

| Type | Process |
|------|---------|
| Bug fixes | Open a PR directly (link the issue if one exists) |
| New translations | Open a PR directly (see [Translation Guide](https://docs.snapotter.com/guide/translations)) |
| Documentation improvements | Open a PR directly |
| Test coverage improvements | Open a PR directly |
| New tools or features | Start a [discussion](https://github.com/snapotter-hq/snapotter/discussions/new?category=ideas) first; a maintainer converts approved ideas into a tracked issue before you write code |
| Refactors or architecture changes | Start a [discussion](https://github.com/snapotter-hq/snapotter/discussions/new?category=ideas) first and wait for maintainer sign-off before writing code |

### What We Will Not Accept

- Changes to CI/CD workflows, release config, or linter/compiler config
- PRs without a signed [Contributor License Agreement](#contributor-license-agreement)
- PRs over 400 lines of change (break large work into smaller PRs)
- Features that were not discussed and approved first
- Changes to `packages/ai/` without prior discussion

## Contributor License Agreement

Before we can merge your first PR, you must sign our [Individual CLA](CLA.md). This is a one-time requirement.

**Why:** SnapOtter is dual-licensed (AGPLv3 + commercial). The CLA grants us the right to distribute your contributions under both licenses. You retain full copyright ownership of your work.

**How:** When you open your first PR, the CLA Assistant bot will comment with a link. Click it, review the agreement, and sign with your GitHub account. Takes 30 seconds.

If you are contributing on behalf of your employer and your employer retains IP rights over your work, contact contact@snapotter.com to arrange a Corporate CLA before submitting.

## Development Setup

### Prerequisites

- Node.js 22.22+
- pnpm 9+
- Python 3.11+ (only for AI tools)
- Docker (optional, for full integration testing)

### Getting Started

```bash
# Fork and clone. The history is several GB of test fixtures and visual
# baselines; a blobless clone downloads old file versions only when needed.
git clone --filter=blob:none https://github.com/<your-username>/snapotter.git
cd snapotter

# Install dependencies
pnpm install

# Start dev servers (web on :1351, API on :13490)
pnpm dev
```

### Running Checks

Run lint and typecheck on any change that touches code:

```bash
pnpm lint          # Biome lint + format check
pnpm typecheck     # TypeScript across monorepo
```

Then run the tests your change touches, and the tests of the code that calls
it:

```bash
pnpm vitest run tests/unit/my-test.test.ts
pnpm vitest run tests/integration/my-test.test.ts
```

Run the full `pnpm test` only when the change can break tests you did not think
to run: `tests/setup/`, `tests/helpers/`, `vitest.config.ts`, or
`pnpm-lock.yaml`. Anything else is a targeted run. CI runs the full suite on
every PR that changes code (lint, typecheck, unit in two shards, integration in
six shards), so a missed file fails the PR rather than `main`.

See [tests/README.md](tests/README.md) for the full test guide.

### Code Style

- Biome handles formatting and linting (double quotes, semicolons, 2-space indent)
- Pre-commit hook runs `biome check --write` on staged files automatically
- If the linter complains, fix the code (do not modify Biome config)
- ES modules everywhere (`import`/`export`, `.js` extensions on relative imports)
- Conventional commits: `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`

### Lint Warnings

`pnpm lint` reports warnings without failing, so a new one hides in the noise.
`tests/unit/infra/lint-warning-ratchet.test.ts` pins the count per Biome rule
over the exact file set the gate checks. A rule above its recorded count fails,
and so does a stale count, so the list only shrinks.

- See the live numbers with `pnpm lint:warnings`.
- Fix the warning instead of editing `biome.jsonc`.
- When a PR fixes some of a rule's warnings, lower that rule in
  `tests/unit/infra/lint-warning-baseline.json` in the same PR.

Some findings are wrong for the surface they fire on, so the config handles them
instead of the baseline:

- `.vue` files in `apps/docs` use `<script setup>` bindings inside their
  `<template>` blocks and call `useData()` at module scope, which VitePress
  allows. Biome models neither, so an `overrides` block in `biome.jsonc` turns
  off `noUnusedVariables`, `noUnusedImports` and `useHookAtTopLevel` for
  `apps/docs/**/*.vue` only. Those rules stay on everywhere else because they
  still find real dead code in `src/` and `tests/`.

Some counts are accepted and stay in the baseline:

- `tests/baseline/*.json` exceeds Biome's 1 MiB limit, so the `lint` entry is a
  file-size notice, not a rule finding.
- The review panel builds its `noArrayIndexKey` key from index plus text because
  the same warning text can repeat.

The large remaining groups (`noNonNullAssertion`, `noUnusedVariables`,
`noExplicitAny`, `noUndeclaredEnvVars`) live almost entirely in `tests/`. Each
is tracked separately so they can land as bounded PRs rather than a bulk sweep.


### Architecture Quick Reference

A tool lives in three places sharing a `toolId` string:

1. **Shared metadata** - `packages/shared/src/tools/<section>.ts` (assembled into the `TOOLS` array in `packages/shared/src/constants.ts`)
2. **API route** - `apps/api/src/routes/tools/<toolId>.ts` (uses `createToolRoute` factory)
3. **Frontend settings** - `apps/web/src/components/tools/<toolId>-settings.tsx`

For full architecture details, see the [Developer Guide](https://docs.snapotter.com/guide/developer).

## Pull Request Process

1. Fork the repo and create a branch from `main` (`feat/my-feature` or `fix/issue-123`)
2. Make your changes in focused, reviewable commits using [conventional commits](https://www.conventionalcommits.org/)
3. Add or update tests for your changes
4. Run `pnpm lint`, `pnpm typecheck`, and the tests your change touches locally (the full `pnpm test` for test-infrastructure or lockfile changes; see [Running Checks](#running-checks))
5. Open a PR against `main` and fill out the template
6. Sign the CLA if prompted
7. Wait for CI to pass and a maintainer to review

### Review Expectations

- We aim to respond to PRs within 7 days
- Small, focused PRs get reviewed faster
- If you have not heard back in 7 days, leave a comment pinging the thread
- We may request changes, suggest a different approach, or close the PR if it does not align with project direction

### After Your PR is Merged

Your contribution will be included in the next release and credited in the changelog.

## Security Vulnerabilities

**Do not open a public PR or issue for security vulnerabilities.** Report them privately through [GitHub Security Advisories](https://github.com/snapotter-hq/snapotter/security/advisories/new) or email contact@snapotter.com. See [SECURITY.md](SECURITY.md) for full details.

## Questions?

- [Documentation](https://docs.snapotter.com/)
- [Discord](https://discord.gg/hr3s7HPUsr) - for help and discussion
- [GitHub Discussions](https://github.com/snapotter-hq/snapotter/discussions) - for longer-form questions
