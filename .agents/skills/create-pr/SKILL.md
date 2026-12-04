---
name: create-pr
description: >-
  Create or draft a GitHub pull request using a Conventional PR title and the
  likha-innovations/.github PULL_REQUEST_TEMPLATE.md structure. Use whenever
  the user asks to open a PR, create a pull request, or write a PR title and
  description.
---

# Create Pull Request

## Workflow

1. **Inspect branch and changes**
   - Run `git branch --show-current`, `git status -s`, and `git diff --stat`.
   - If currently on `main`, create a descriptive branch first (e.g., `feat/<slug>`, `fix/<slug>`, `docs/<slug>`, `chore/<slug>`).
   - Review commits (`git log origin/main..HEAD --oneline`) and diff (`git diff --stat origin/main...HEAD`) so every claim in the PR is grounded in actual changes.

2. **Write a Conventional PR Title**
   - Format: `<type>(<optional-scope>): <short imperative summary>`
   - Types: `feat`, `fix`, `docs`, `refactor`, `perf`, `test`, `chore`, `ci`, `build`, `style`, `revert`.
   - Lowercase summary, imperative mood, no trailing period, `<= 72` characters.

3. **Fill the Org PR Template**
   Use all sections from `likha-innovations/.github/PULL_REQUEST_TEMPLATE.md` in exact order (remove placeholder HTML comments; check only applicable/verified boxes):

   ```markdown
   ## Description

   <Clear summary of what this PR does and why.>

   ## Type of Change

   - [ ] New feature
   - [ ] Bug fix
   - [ ] Refactoring (no functional changes)
   - [ ] Documentation update
   - [ ] Infrastructure / CI/CD
   - [ ] Performance improvement

   ## Changes Made

   - <Specific change 1>
   - <Specific change 2>

   ## How to Test

   1. <Step 1>
   2. <Step 2>

   ## Checklist

   - [ ] Code follows the project's style guidelines
   - [ ] Self-reviewed the code for obvious errors
   - [ ] Added or updated tests where applicable
   - [ ] Existing tests pass locally
   - [ ] Updated documentation if needed
   - [ ] No new warnings or console errors introduced

   ## Related Issues

   <Closes #123 or N/A>

   ## Screenshots

   <Screenshots/recordings or N/A>
   ```

4. **Push and Open PR**
   - Push branch: `git push -u origin <branch>`
   - Create PR piping the body via `--body-file -` so Markdown backticks and newlines are preserved:
     ```powershell
     $body = @'
     <filled template>
     '@
     $body | gh pr create --base main --title "<conventional title>" --body-file -
     ```

5. **Verify**
   - Confirm `gh pr create` outputs the PR URL and verify the rendered title/body matches the template.
