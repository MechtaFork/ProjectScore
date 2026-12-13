# ProjectScore

**Version 0.2.0** ([release](https://github.com/MechtaFork/ProjectScore/releases/latest)). A local web page that takes a project folder and gives it a detailed score:
tests and branch coverage, mutation testing, code quality, security and personal data, how the app looks,
build and release, docs, speed and memory. Strengths, weaknesses and a list of findings with file and line.

[Русская версия](README.ru.md)

[![Status](https://img.shields.io/badge/release-0.2.0-brightgreen)](https://github.com/MechtaFork/ProjectScore/releases/latest) [![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![Node.js](https://img.shields.io/badge/Node.js-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![Built with Claude Code](https://img.shields.io/badge/Built_with-Claude_Code-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)

Code, tests and docs are written by Claude (Anthropic) in Claude Code. Ideas, testing and decisions - Alexey.

![Project page](docs/screenshots/project.png)

## What it checks

| Section | Weight | What |
|---|---|---|
| Tests | 35 | tests exist, tests without checks, permanent skips, seeded laws; by button: Python (pytest/unittest, coverage.py), JS (node --test/jest/mocha under c8), C# (dotnet test, coverlet), Teardown mods (ci_all.py) in a temporary copy, branch coverage of the core (goal 90 %) and of code without windows (80 %), coverage map, slow and flaky tests, the "green on any code" probe, the project's own mutate script |
| Code | 20 | function complexity, long functions and files, duplicates, dead code, ruff / luacheck / dotnet build warnings, a treemap of complex places, risk = changed often and poorly covered |
| Security and privacy | 15 | secrets in files and in git history, personal data (from the repo's git config and Steam folders, never hard-coded), what goes to GitHub (github-main), npm audit / pip-audit / dotnet vulnerable packages |
| Look | 10 | readability laws in the project's tests, markup accessibility; by button: headless snapshots in 3 sizes and 2 colour schemes with laws on what is drawn (font, WCAG contrast, overlaps, cut text, side scroll, touch targets) |
| Build and release | 10 | version in two places, InstallAll line, last tag, GitHub release, CI of the last commit on Gitea, PC = Gitea |
| Docs | 5 | README in two languages and its header, license, CHANGELOG for every version, our rules, interface texts (typos, untranslated strings, plurals, decimal dots), Steam Workshop texts of mods |
| Speed and memory | 5 | build size; by button: start time, memory after start and after idling, CPU while idle, long frames, 20 launches in a row (memory and handles do not grow), garbage in settings does not crash |

No score, separate blocks: repository health, project memory, models (size, parameters, claimed metric against
the threshold of its type, measured on held-out data or not), the project-cycle skill requirements as ticks.

A section that cannot be checked yet is shown as "not checked" and stays out of the overall score - never a zero.
Each finding has a level - A (breaks), B (noticeable), C (minor) - a file and line, why it is bad and how to fix it.
A section starts at 100 and loses 30 / 15 / 5 points per finding; one rule takes off at most two of its findings.

The checked project is only read: tests, snapshots and launches run in a temporary copy, programs are started only
invisibly and only with a temporary profile, programs with a printer, camera or ports are never started.

![Rating of all projects](docs/screenshots/rating.png)

## On the page

- The summary: a ring with the overall score, a radar of sections, strengths and weaknesses, points lost per
  section, a trend over earlier scores (history is saved for every score), a report file (Markdown and HTML).
- Rating of all projects: a quick score of every project, a projects x sections colour table with sorting,
  filters by language and section, a ranking and A/B/C findings per project.
- Proposed tests: ProjectScore writes tests itself, without AI - it calls the plain functions of Python,
  JavaScript, C# (xUnit) and Teardown mods on boundary and seeded random inputs, keeps only the tests that pass
  twice on the real code and catch a deliberate bug (a mutant) no other kept test catches, and shows what each one
  catches. Everything runs in a temporary copy; the tests come as a patch or, by button, as a `tests/score-<date>`
  branch with one commit (the working folder is untouched). "How to use" in the block lists the run commands.
- A repository link (git clone into a temporary folder) or a ZIP; their tests run only after you confirm.
- Phone access by button: the server also listens on the home network address, the Windows firewall rule is added
  with administrator rights (Windows asks), the link carries an access key; "Close the port" removes both.
- The 10 themes shared with Paint Pro and other MechtaFork programs (MechtaFork dark by default; an old saved theme moves to the closest new one), picked from cards with a mini page in each theme's colours; "Theme effects" switch (snow, frost, scanlines behind the panels); Russian and English, a narrow window from 360 px.

![Code treemap](docs/screenshots/code-tiles.png)

## Run

Needs Node.js 20 or newer. On Windows: double-click `Посмотреть-ProjectScore.bat`.

```
npm install
node bin/projectscore.js serve --open              # the page at http://127.0.0.1:4777/
node bin/projectscore.js <folder> --json            # one project, JSON for agents
node bin/projectscore.js <folder> --deep [--look] [--speed] [--flaky] [--probe] [--mutants]
node bin/projectscore.js <folder> --write-tests [--langs python,js,lua,csharp] [--patch out.patch] [--json]
```

Data lives in `%LOCALAPPDATA%\ProjectScore` (history, reports, snapshots, the last rating, optional
`settings.json`: `port`, `projectsRoot`, `catalogFile`, `installAllFile`, `owners`, `skip`, `giteaTokenFile`,
`memoryRoot`, `network`, `audit`). A broken settings file falls back to defaults.

## Tests

```
npm test                 # 312 laws: node:test + fast-check, sample projects, fake apps
npm run test:cov         # branch coverage of all code without windows, threshold 80 %
npm run test:cov-core    # branch coverage of the core, threshold 90 %
npm run test:app         # 62 page laws in headless Chromium: 10 themes, 2 languages, 360/800/900/1280 px, chart labels >= 13 px, contrast, overlaps
npm run mutate           # 265 mutants: every law has to catch its mutant
```

## License

MIT - see [LICENSE](LICENSE).
