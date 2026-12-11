# Pull Request Standards

## 1. Conventional PR Title (Mandatory)
- Format: `<type>(<optional-scope>): <short imperative summary>` (add `!` before `:` for breaking changes).
- Allowed types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `chore`, `ci`, `build`, `style`, `revert`.
- Rules: lowercase description, imperative mood, no trailing period, `<= 72` characters.

## 2. Pull Request Description Template (Mandatory)
- Every PR body MUST follow `likha-innovations/.github/PULL_REQUEST_TEMPLATE.md` with all sections in order:
  1. `## Description` — concise summary of what changed and why.
  2. `## Type of Change` — check all applicable boxes (`[x]`).
  3. `## Changes Made` — precise bullet list of concrete changes.
  4. `## How to Test` — numbered, reproducible verification steps.
  5. `## Checklist` — check only items actually verified locally.
  6. `## Related Issues` — `Closes #<id>` / linked issues, or `N/A`.
  7. `## Screenshots` — UI screenshots/recordings if applicable, or `N/A`.

## 3. Enforcement
- Never open a PR with an empty body, raw `--fill` commit dump, or non-conventional title.
- Always follow the `create-pr` skill (`.agents/skills/create-pr/SKILL.md`) when drafting or opening pull requests.
- Never manually edit `CHANGELOG.md` or `package.json` version in feature PRs; `release-please` computes SemVer and updates them automatically on `main`.
- Always merge `dev` → `main` using a **Merge Commit** (never Squash Merge) so `release-please` reads every conventional commit.
