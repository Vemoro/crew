# Contributing to Crew

[Deutsch](CONTRIBUTING.md) · English

You can test workflows with fictional examples, file a bug, improve the documentation, or contribute a change.

## Find an issue

Check the existing issues first. Use an existing issue when your report concerns the same problem. For a bug, give the version or commit, steps to reproduce it, and expected and actual behavior. For a feature request, describe the people affected, the workflow, and an example that can verify the result. Use synthetic data in reports, logs, and screenshots. [Open issues](https://github.com/Vemoro/crew/issues) · [Issue forms](https://github.com/Vemoro/crew/issues/new/choose) · [Private security reporting](SECURITY.en.md)

Browse [good first issues](https://github.com/Vemoro/crew/labels/good%20first%20issue) for your first contribution or [help wanted](https://github.com/Vemoro/crew/labels/help%20wanted) for other tasks open to contributors. Ask getting-started questions in [Discussions](https://github.com/Vemoro/crew/discussions).

Find an unassigned task in **Geplant** (Planned) and leave a comment asking the maintainers to assign it. Check the roadmap for the current process. The issue's acceptance criteria define the scope of the contribution. [Crew roadmap](docs/roadmap.en.md#board-status)

## Prepare a contribution

Fork the repository. In the following commands, replace `YOUR-LOGIN` with your GitHub login.

```bash
git clone https://github.com/YOUR-LOGIN/crew.git
cd crew
git remote add upstream https://github.com/Vemoro/crew.git
git fetch upstream main
git switch -c docs/your-change upstream/main
```

For a small documentation correction, edit the affected Markdown and verify the text against the documented command or UI. Run the same basic checks as the documentation workflow. The link checker uses Python 3.11 in the example below.

```bash
python3 scripts/check-workflow-docs.py
git diff --check
git diff
```

Commit the change and use `git push -u origin HEAD` to push your branch to your fork. Open a draft pull request targeting `Vemoro/crew:main`. Use the PR template to link the issue, identify the base and head, and record what you verified. Note relevant upgrade or operations changes and substantial AI assistance. UI changes need comparable before-and-after screenshots. Crew's development guide covers self-review, independent review, required CI, and maintainer approval. [Pull request rules (German)](docs/entwicklung.md#pull-requests) · [Review and approval (German)](docs/entwicklung.md#änderungen-prüfen)

## Run the application checks

Install Bun 1.4.5 and use an isolated PostgreSQL 18 test server. Set `CREW_TEST_DATABASE_URL` to its connection URL. The test role must be able to create and drop temporary databases on that server. Use synthetic data and separate the test database from your working installation.

```bash
bun install --frozen-lockfile
bun run build
bun run typecheck
bun run lint
bun run check:fields
bun run test
```

For changes to the UI or a user workflow, install the browser engines with `bunx playwright install chromium webkit`. Run `bun run test:browser` for Chromium and `CREW_BROWSER_ENGINE=webkit bun run test:browser` for WebKit. The runner serves the built application on loopback. The development guide covers the CI environment, screen sizes, and where to find screenshots. [Commands and screenshots (German)](docs/entwicklung.md#befehle-und-screenshot-workflow) · [UI design rules (German)](DESIGN.md) · [Coding agent instructions (German)](AGENTS.md)
