'use strict';
// Законы чтения тестов JS и C# без запуска: число тестов, тесты без проверок, вечные skip.

const test = require('node:test');
const assert = require('node:assert');
const fc = require('fast-check');
const js = require('../../src/core/tests/js');
const cs = require('../../src/core/tests/csharp');

const scanJs = (text) => js.staticScan(['tests/a.test.js'], () => text);
const scanCs = (text) => cs.staticScan(['tests/App.Tests/A.cs'], () => text);

test('JS: assert inside a wrapper call, destructured params and regex literals are not "empty"', () => {
  const text = [
    "test('wrapper', () => withFake({}, async (fake) => {",
    '  assert.strictEqual(fake.x, 1);',
    '}));',
    "test('page', async ({ page }) => {",
    "  await expect(page.locator('#a')).toBeVisible();",
    '});',
    "test('regex with a quote', () => {",
    "  const m = /const VERSION = '([^']+)'/.exec(PAGE);",
    '  assert.ok(m);',
    '});',
    "test('really empty', () => {",
    '  const x = 1;',
    '});',
    "test.skip('later', () => { assert.ok(0); });",
    "it('mocha style', function () { expect(1).toBe(1); });",
  ].join('\n');
  const r = scanJs(text);
  assert.strictEqual(r.count, 6);
  assert.deepStrictEqual(r.empty.map((e) => e.name), ['really empty']);
  assert.deepStrictEqual(r.skipped.map((e) => [e.name, e.line]), [['later', 14]]);
  assert.strictEqual(r.laws, false);
  assert.strictEqual(scanJs("const fc = require('fast-check');\ntest('x', () => { fc.assert(fc.property(fc.nat(), () => true)); });").laws, true);
});

test('law: JS test count equals the number of test() calls, whatever the bodies', () => {
  fc.assert(fc.property(fc.array(fc.boolean(), { maxLength: 15 }), (hasAssert) => {
    const text = hasAssert.map((a, i) => `test('t${i}', () => {\n  ${a ? 'assert.ok(true);' : 'const y = 2;'}\n});`).join('\n');
    const r = scanJs(text);
    assert.strictEqual(r.count, hasAssert.length);
    assert.strictEqual(r.empty.length, hasAssert.filter((a) => !a).length);
  }), { numRuns: 80, seed: 11 });
});

test('JS: test files are found by name, build folders skipped', () => {
  assert.deepStrictEqual(js.testFiles(['tests/a.test.js', 'web/b.spec.ts', 'node_modules/x/c.test.js', 'src/app.js', 'dist/d.test.js']), ['tests/a.test.js', 'web/b.spec.ts']);
});

test('C#: Fact with a comment line, braces inside strings, Skip and Ignore', () => {
  const text = [
    'public class A {',
    '    [Fact]',
    '    // a comment between the attribute and the method',
    '    public void reads_regex()',
    '    {',
    '        var m = Regex.Match(html, @"function f\\(x\\) \\{([^}]*)\\}");',
    '        Assert.True(m.Success);',
    '    }',
    '',
    '    [Fact(Skip = "later")]',
    '    public void skipped() { Assert.True(false); }',
    '',
    '    [Test]',
    '    [Ignore("no")]',
    '    public void ignored() { Assert.Pass(); }',
    '',
    '    [Theory]',
    '    [InlineData(1)]',
    '    public void empty_one(int x)',
    '    {',
    '        var y = x + 1;',
    '    }',
    '',
    '    [Fact]',
    '    public void expression_bodied() => Assert.Equal(2, 1 + 1);',
    '}',
  ].join('\n');
  const r = scanCs(text);
  assert.strictEqual(r.count, 5);
  assert.deepStrictEqual(r.empty.map((e) => e.name), ['empty_one']);
  assert.deepStrictEqual(r.skipped.map((e) => e.name), ['skipped', 'ignored']);
  assert.strictEqual(scanCs('[Fact] public void a() { var r = new Random(42); Assert.True(true); }').laws, true);
});

test('C#: only .cs files in test projects count', () => {
  assert.deepStrictEqual(cs.testFiles(['tests/App.Tests/A.cs', 'src/App/B.cs', 'tests/App.Tests/obj/C.cs', 'AppTests/D.cs']), ['tests/App.Tests/A.cs', 'AppTests/D.cs']);
});
