# Создаёт tests/fixtures ProjectScore: маленькие проекты-образцы с известными ответами.
# Запуск из корня репо: python tools/make_fixtures.py .  (перезаписывает образцы и *.expected.json)
import io, json, os, sys

ROOT = sys.argv[1]
FX = os.path.join(ROOT, 'tests', 'fixtures')
DASH = '—'

B_STATUS = '[![Status](https://img.shields.io/badge/status-stable-brightgreen)](#)'
B_LICENSE = '[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)'
B_BUILT = '[![Built with Claude Code](https://img.shields.io/badge/Built_with-Claude_Code-D97757?logo=claude&logoColor=white)](https://claude.com/claude-code)'
BADGES_EN = ' '.join([B_STATUS, B_LICENSE, B_BUILT])
AUTHOR_EN = 'Code, tests and docs are written by Claude (Anthropic) in Claude Code. Ideas, testing and decisions - Alexey.'
AUTHOR_RU = 'Код, тесты и документация этого проекта написаны Claude (Anthropic) в Claude Code. Идеи, проверка и решения - Алексей.'
MIT = 'MIT License\n\nCopyright (c) 2026 MechtaFork\n'


def readme_en(title='Sample', badges=BADGES_EN, author=AUTHOR_EN, blank=True, body=None):
    lines = [f'# {title}', '', 'A small sample project for ProjectScore tests.', '', '[Русская версия](README.ru.md)', '']
    if badges is not None:
        lines += badges if isinstance(badges, list) else [badges]
        if blank:
            lines.append('')
    if author is not None:
        lines += [author, '']
    lines += body if body is not None else ['## Usage', '', 'Run it.', '']
    return '\n'.join(lines)


def readme_ru(title='Образец', badges=BADGES_EN, author=AUTHOR_RU, blank=True, body=None):
    lines = [f'# {title}', '', 'Маленький проект-образец для тестов ProjectScore.', '', '[English](README.md)', '']
    if badges is not None:
        lines += badges if isinstance(badges, list) else [badges]
        if blank:
            lines.append('')
    if author is not None:
        lines += [author, '']
    lines += body if body is not None else ['## Запуск', '', 'Запустить.', '']
    return '\n'.join(lines)


def pkg(version):
    return json.dumps({'name': 'sample', 'version': version, 'private': True}, indent=2) + '\n'


def lock(version):
    return json.dumps({'name': 'sample', 'version': version, 'lockfileVersion': 3, 'requires': True,
                       'packages': {'': {'name': 'sample', 'version': version}}}, indent=2) + '\n'


def changelog(*versions):
    out = ['# Changelog', '']
    for v in versions:
        out += [f'## {v}', '', '- Changes for the user.', '']
    return '\n'.join(out)


def base(version='1.2.0'):
    return {
        'README.md': readme_en(),
        'README.ru.md': readme_ru(),
        'LICENSE': MIT,
        'CHANGELOG.md': changelog(version),
        'package.json': pkg(version),
        'package-lock.json': lock(version),
    }


FIXTURES = {}
EXPECT = {}

FIXTURES['good'] = base()
EXPECT['good'] = {'score': 100, 'findings': [], 'checks': {'readme': 'ok', 'header': 'ok', 'license': 'ok', 'changelog': 'ok', 'dash': 'ok', 'donate': 'ok', 'version': 'ok', 'installall': 'na'}}  # projectscore: ignore

f = base()
body = ['## Usage', '', f'Run it {DASH} it is fast.', '', 'Nothing here.', '', f'One {DASH} two {DASH} three.', '']
f['README.md'] = readme_en(body=body)
f['docs/notes.md'] = f'# Notes\n\nPlain line.\n{DASH} starts with a dash\n'
FIXTURES['dash'] = f
# README: 6 строк начала + значки + пустая + авторство + пустая = 10, тело с 11-й.
EXPECT['dash'] = {'score': 90, 'findings': [
    {'rule': 'rules.dash', 'file': 'README.md', 'line': 13, 'params': {'count': 3}},
    {'rule': 'rules.dash', 'file': 'docs/notes.md', 'line': 4, 'params': {'count': 1}},
]}

f = base()
f['README.md'] = readme_en(author=None)
f['README.ru.md'] = readme_ru(author=None)
FIXTURES['no-author'] = f
EXPECT['no-author'] = {'score': 70, 'findings': [
    {'rule': 'docs.author.missing', 'file': 'README.md', 'line': None},
    {'rule': 'docs.author.missing', 'file': 'README.ru.md', 'line': None},
]}

f = base()
kofi_badge = '[![Ko-fi](https://img.shields.io/badge/Ko--fi-support-FF5E5B)](https://ko-fi.com/someone)'  # projectscore: ignore
f['README.md'] = readme_en(badges=' '.join([B_STATUS, B_LICENSE, kofi_badge, B_BUILT]))  # projectscore: ignore
f['.github/FUNDING.yml'] = 'ko_fi: someone\n'  # projectscore: ignore
FIXTURES['donate'] = f  # projectscore: ignore
EXPECT['donate'] = {'score': 70, 'findings': [  # projectscore: ignore
    {'rule': 'rules.funding', 'file': '.github/FUNDING.yml', 'line': None},
    {'rule': 'rules.donate', 'file': 'README.md', 'line': 7},  # projectscore: ignore
]}

f = base()
f['README.md'] = readme_en(badges=[B_STATUS, B_LICENSE + ' ' + B_BUILT])
FIXTURES['badges-split'] = f
EXPECT['badges-split'] = {'score': 95, 'findings': [
    {'rule': 'docs.badges.split', 'file': 'README.md', 'line': 8, 'params': {'count': 2}},
]}

f = base()
f['README.md'] = readme_en(blank=False)
FIXTURES['same-paragraph'] = f
EXPECT['same-paragraph'] = {'score': 85, 'findings': [
    {'rule': 'docs.author.sameParagraph', 'file': 'README.md', 'line': 8},
]}

f = base()
f['README.md'] = readme_en(badges=BADGES_EN + ' ' + AUTHOR_EN, author=None)
FIXTURES['author-on-badge-line'] = f
EXPECT['author-on-badge-line'] = {'score': 85, 'findings': [
    {'rule': 'docs.author.sameParagraph', 'file': 'README.md', 'line': 7},
]}

f = base()
lines = readme_en().split('\n')
# сразу после значков (строка 7) - обычный текст вместо пустой строки; авторство ниже
lines[7] = 'See the docs below.'
f['README.md'] = '\n'.join(lines[:8] + [''] + lines[8:])
FIXTURES['no-blank'] = f
EXPECT['no-blank'] = {'score': 85, 'findings': [
    {'rule': 'docs.header.blank', 'file': 'README.md', 'line': 7},
]}

f = base()
f['README.md'] = readme_en(badges=' '.join([B_STATUS, B_BUILT, B_LICENSE]))
FIXTURES['built-with-not-last'] = f
EXPECT['built-with-not-last'] = {'score': 95, 'findings': [
    {'rule': 'docs.badges.builtWithLast', 'file': 'README.md', 'line': 7},
]}

f = base()
f['README.md'] = readme_en(badges=' '.join([B_LICENSE, B_BUILT]))
f['README.ru.md'] = readme_ru(badges=' '.join([B_STATUS, B_LICENSE]))
FIXTURES['badges-incomplete'] = f
EXPECT['badges-incomplete'] = {'score': 80, 'findings': [
    {'rule': 'docs.badges.builtWith', 'file': 'README.ru.md', 'line': 7},
    {'rule': 'docs.badges.status', 'file': 'README.md', 'line': 7},
]}

f = base()
f['README.ru.md'] = readme_ru(author=AUTHOR_EN)
FIXTURES['author-wrong-lang'] = f
EXPECT['author-wrong-lang'] = {'score': 95, 'findings': [
    {'rule': 'docs.author.lang', 'file': 'README.ru.md', 'line': 9},
]}

f = base()
del f['README.ru.md']
FIXTURES['one-lang'] = f
EXPECT['one-lang'] = {'score': 85, 'findings': [
    {'rule': 'docs.readme.lang', 'file': 'README.md', 'line': None, 'params': {'missing': 'RU'}},
]}

f = base()
f['README.md'] = readme_ru(body=['## Запуск', '', 'Запустить [английскую версию](README.en.md).', ''])
f['README.en.md'] = readme_en()
del f['README.ru.md']
FIXTURES['ru-main'] = f
EXPECT['ru-main'] = {'score': 100, 'findings': []}

f = base()
del f['LICENSE']
FIXTURES['no-license'] = f
EXPECT['no-license'] = {'score': 85, 'findings': [{'rule': 'docs.license.missing', 'file': None, 'line': None}]}

f = base('2.0.0')
f['CHANGELOG.md'] = changelog('1.0.0')
FIXTURES['changelog-old'] = f
EXPECT['changelog-old'] = {'score': 95, 'findings': [
    {'rule': 'docs.changelog.version', 'file': 'CHANGELOG.md', 'line': None, 'params': {'version': '2.0.0'}},
]}

f = base()
del f['CHANGELOG.md']
FIXTURES['no-changelog'] = f
EXPECT['no-changelog'] = {'score': 85, 'findings': [{'rule': 'docs.changelog.missing', 'file': None, 'line': None}]}

f = base()
f['package-lock.json'] = lock('1.1.0')
FIXTURES['lock-behind'] = f
EXPECT['lock-behind'] = {'score': 95, 'findings': [
    {'rule': 'rules.version.lock', 'file': 'package-lock.json', 'line': 3, 'params': {'got': '1.1.0', 'want': '1.2.0'}},
]}

def wpf(version_csproj, iss):
    f = base(version_csproj)
    del f['package.json']; del f['package-lock.json']
    f['src/App/App.csproj'] = ('<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>WinExe</OutputType>\n'
                               f'    <Version>{version_csproj}</Version>\n  </PropertyGroup>\n</Project>\n')
    f['tests/App.Tests/App.Tests.csproj'] = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <Version>9.9.9</Version>\n  </PropertyGroup>\n</Project>\n'
    f['installer/App.iss'] = iss
    return f

FIXTURES['version-mismatch'] = wpf('1.3.0', '; Inno Setup\n#define MyAppName "App"\n#define MyAppVersion "1.2.0"\n\n[Setup]\nAppVersion={#MyAppVersion}\n')
EXPECT['version-mismatch'] = {'score': 70, 'findings': [
    {'rule': 'rules.version.mismatch', 'file': 'installer/App.iss', 'line': 3, 'params': {'got': '1.2.0', 'want': '1.3.0'}},
]}

FIXTURES['version-guard'] = wpf('2.0.0', '; Inno Setup, build.ps1 passes /DAppVersion\n#ifndef AppVersion\n  #define AppVersion "0.0.0"\n#endif\n[Setup]\nAppVersion={#AppVersion}\n')
EXPECT['version-guard'] = {'score': 100, 'findings': [], 'checks': {'version': 'na', 'installall': 'na'}}

f = base('1.0.0')
del f['package.json']; del f['package-lock.json']
f['game/version.py'] = 'VERSION = "1.0.0"\n'
f['installer.nsi'] = '; NSIS\n!define APP "Game"\n!define VERSION "1.0.1"\nName "${APP} ${VERSION}"\n'
FIXTURES['nsis-mismatch'] = f
EXPECT['nsis-mismatch'] = {'score': 70, 'findings': [
    {'rule': 'rules.version.mismatch', 'file': 'installer.nsi', 'line': 3, 'params': {'got': '1.0.1', 'want': '1.0.0'}},
]}

f = base('1.1.0')
del f['package.json']; del f['package-lock.json']
f['pyproject.toml'] = '[build-system]\nrequires = ["setuptools"]\n\n[project]\nname = "sample"\nversion = "1.1.0"\n'
f['sample/__init__.py'] = '"""Sample."""\n__version__ = "1.0.0"\n'
FIXTURES['pyproject-pair'] = f
EXPECT['pyproject-pair'] = {'score': 85, 'findings': [
    {'rule': 'rules.version.pair', 'file': 'sample/__init__.py', 'line': 2, 'params': {'got': '1.0.0', 'want': '1.1.0'}},
]}

FIXTURES['empty'] = {'notes.txt': 'just a note\n'}
EXPECT['empty'] = {'score': 55, 'findings': [
    {'rule': 'docs.readme.missing', 'file': None, 'line': None},
    {'rule': 'docs.license.missing', 'file': None, 'line': None},
], 'checks': {'header': 'skip', 'changelog': 'na', 'version': 'na'}}

f = base()
f['README.md'] = readme_en(badges=['```markdown', BADGES_EN, '```'], blank=True)
FIXTURES['badges-in-code'] = f
EXPECT['badges-in-code'] = {'score': 85, 'findings': [
    {'rule': 'docs.badges.missing', 'file': 'README.md', 'line': None},
]}

f = base()
f['notes/ignored.md'] = f'# Rules\n\nThe long dash {DASH} is listed as a rule. <!-' + '- projectscore: ignore -->\n'
FIXTURES['ignore-mark'] = f
EXPECT['ignore-mark'] = {'score': 100, 'findings': []}

# Для закона InstallAll: тест сам делает из этой папки git-репо с тегом.
f = base('1.0.0')
del f['package.json']; del f['package-lock.json']
f['installer/App.iss'] = '#define MyAppVersion "1.0.0"\n[Setup]\nAppVersion={#MyAppVersion}\n'
f['src/App/App.csproj'] = '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <Version>1.0.0</Version>\n  </PropertyGroup>\n</Project>\n'
f['tools/publish.conf'] = '# publish settings\nREPO=MechtaFork/FakeApp\n'
FIXTURES['installable'] = f
EXPECT['installable'] = {'score': 100, 'findings': [], 'checks': {'version': 'ok', 'installall': 'na'}}

# С этапа 2 версия и InstallAll - в разделе «Сборка и выпуск»: находки и проверки образцов
# остаются общими (docs + build), а score - балл одного раздела «Оформление».
POINTS = {'A': 30, 'B': 15, 'V': 5}
BUILD_LEVEL = {'rules.version.mismatch': 'A', 'rules.version.pair': 'B', 'rules.version.lock': 'V', 'rules.installall': 'B'}
for name, exp in EXPECT.items():
    exp['score'] = min(100, exp['score'] + sum(POINTS[BUILD_LEVEL[f['rule']]] for f in exp['findings'] if f['rule'] in BUILD_LEVEL))

for name, files in FIXTURES.items():
    d = os.path.join(FX, name)
    for rel, text in files.items():
        p = os.path.join(d, *rel.split('/'))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with io.open(p, 'w', encoding='utf-8', newline='\n') as fh:
            fh.write(text)
    with io.open(os.path.join(FX, name + '.expected.json'), 'w', encoding='utf-8', newline='\n') as fh:
        fh.write(json.dumps(EXPECT[name], ensure_ascii=False, indent=1) + '\n')
print(len(FIXTURES), 'fixtures')
