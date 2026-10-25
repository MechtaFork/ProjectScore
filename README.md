# ProjectScore

**In development, not released.** A local web page that takes a project folder and gives it a detailed score:
tests and branch coverage, mutation testing, code quality, security and personal data, how the app looks,
build and release, docs, speed and memory. Strengths, weaknesses and a list of findings with file and line.

[Русская версия](README.ru.md)

[![Status](https://img.shields.io/badge/status-in_development-orange)](#) [![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE) [![Node.js](https://img.shields.io/badge/Node.js-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/) [![Built with Claude Code](https://img.shields.io/badge/Built_with-Claude_Code-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)

Code, tests and docs are written by Claude (Anthropic) in Claude Code. Ideas, testing and decisions - Alexey.

## Status

Stage 1 of 9 is done: the server, the page, the project list, the command line and the **Docs** section with
our own rules. The other six sections are shown as "not checked" with the stage that brings them; they never
count as zero and stay out of the overall score. The plan is in the design note
([docs/superpowers/specs/2026-10-24-projectscore-design.md](docs/superpowers/specs/2026-10-24-projectscore-design.md),
in Russian).

| Section | Weight | State |
|---|---|---|
| Tests | 35 | stages 3-4 |
| Code | 20 | stage 6 |
| Security and privacy | 15 | stage 2 |
| Look | 10 | stage 7 |
| Build and release | 10 | stage 2 |
| Docs | 5 | **works** |
| Speed and memory | 5 | stage 8 |

## What the Docs section checks

- README in English and Russian (`README.md` + `README.ru.md`, or a Russian `README.md` + `README.en.md`).
- The README header: all badges on one line, a Status badge, the Built with Claude Code badge last, an empty line,
  then the authorship line as its own paragraph in the language of the file.
- A license file; a CHANGELOG section for every version (git tags and versions written in the project).
- Our rules: no long dashes in Markdown, no mention of a dropped donation service, the version written in two places
  matches (installer `.iss`/`.nsi` vs `.csproj`/`package.json`/Python, `pyproject.toml` vs `__version__`,
  `package-lock.json` vs `package.json`), a released program with an installer has its line in InstallAll.

Each finding has a level - A (breaks), B (noticeable), C (minor) - a file and line, why it is bad and how to fix it.
A section starts at 100 and loses 30 / 15 / 5 points per finding; one rule takes off at most two of its findings.
The project is only read: nothing in it is written, and git is used only with read-only commands.
A line with the mark `projectscore: ignore` is skipped by the text rules (for files that quote a rule on purpose).

## Run

Needs Node.js 20 or newer.

```
npm install
node bin/projectscore.js serve --open        # the page at http://127.0.0.1:4777/
node bin/projectscore.js <folder> --json      # one project, JSON for agents
node bin/projectscore.js <folder> --lang en   # one project, plain text
```

The server listens on 127.0.0.1 only. Settings (optional) are read from `%LOCALAPPDATA%\ProjectScore\settings.json`:
`port`, `projectsRoot`, `catalogFile`, `installAllFile`, `owners`, `skip`. A broken file falls back to defaults.

## Tests

```
npm test                 # laws: node:test + fast-check, sample projects in tests/fixtures
npm run test:cov         # branch coverage of all code without windows, threshold 80 %
npm run test:cov-core    # branch coverage of the core, threshold 90 %
npm run test:app         # page laws in headless Chromium: 5 themes, 2 languages, 360 px, contrast, overlaps
npm run mutate           # mutation testing: every law has to catch its mutant
```

## License

MIT - see [LICENSE](LICENSE).
