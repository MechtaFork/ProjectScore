// ProjectScore (task 83): probe of a C# library for generated tests, no AI.
// Reads spec.json (methods found in the source: class, name, parameter types, constants), calls each
// public static method through reflection on boundary and seeded inputs, twice each, and prints one
// JSON line per method with the answers written as C# source.
#nullable disable
using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Text.Json;

static class Probe
{
    static readonly Dictionary<string, object[]> Values = new()
    {
        ["int"] = new object[] { 2, 0, 1, -1, 3, 7, 10, 100, -5, int.MaxValue, int.MinValue },
        ["long"] = new object[] { 2L, 0L, 1L, -1L, 7L, 100L, -5L, 1000003L },
        ["double"] = new object[] { 1.5, 0.0, 1.0, -1.5, 2.75, 100.0, 0.001, -0.5 },
        ["float"] = new object[] { 1.5f, 0f, 1f, -1.5f, 2.75f, 100f },
        ["decimal"] = new object[] { 1.5m, 0m, 1m, -1.5m, 2.75m, 100m, 0.001m, -0.5m, 12345.678m },
        ["string"] = new object[] { "abc", "", "a", "Hello World", "Привет, мир", " x ", "42", "1+2", "(3*4", "a,b;c" },
        ["bool"] = new object[] { true, false },
        ["char"] = new object[] { 'a', '0', ' ', '(', '+', 'Z' },
        ["int[]"] = new object[] { new[] { 1, 2, 3 }, new int[0], new[] { 0 }, new[] { 3, -1, 2, 2 } },
        ["double[]"] = new object[] { new[] { 1.5, 2.0 }, new double[0], new[] { -1.0 } },
        ["string[]"] = new object[] { new[] { "a", "b" }, new string[0], new[] { "x" } },
    };

    static string Str(string s)
    {
        var b = new StringBuilder("\"");
        foreach (var c in s)
        {
            switch (c)
            {
                case '"': b.Append("\\\""); break;
                case '\\': b.Append("\\\\"); break;
                case '\n': b.Append("\\n"); break;
                case '\r': b.Append("\\r"); break;
                case '\t': b.Append("\\t"); break;
                default:
                    if (c < 32 || c > 126) b.Append("\\u").Append(((int)c).ToString("x4")); else b.Append(c);
                    break;
            }
        }
        return b.Append('"').ToString();
    }

    // C# source of a value, or null if it cannot be written back the same.
    static string Lit(object v)
    {
        switch (v)
        {
            case null: return "null";
            case bool b: return b ? "true" : "false";
            case int i: return i == int.MinValue ? "int.MinValue" : i.ToString(CultureInfo.InvariantCulture);
            case long l: return l == long.MinValue ? "long.MinValue" : l.ToString(CultureInfo.InvariantCulture) + "L";
            case double d:
                if (double.IsNaN(d)) return "double.NaN";
                if (double.IsPositiveInfinity(d)) return "double.PositiveInfinity";
                if (double.IsNegativeInfinity(d)) return "double.NegativeInfinity";
                return d.ToString("R", CultureInfo.InvariantCulture) + "d";
            case float f:
                if (float.IsNaN(f) || float.IsInfinity(f)) return null;
                return f.ToString("R", CultureInfo.InvariantCulture) + "f";
            case decimal m: return m.ToString(CultureInfo.InvariantCulture) + "m";
            case string s: return Str(s);
            case char c: return c == '\'' ? "'\\''" : c == '\\' ? "'\\\\'" : (c < 32 || c > 126) ? "'\\u" + ((int)c).ToString("x4") + "'" : "'" + c + "'";
            case Array a:
                var et = a.GetType().GetElementType();
                var name = et == typeof(int) ? "int" : et == typeof(long) ? "long" : et == typeof(double) ? "double" : et == typeof(string) ? "string" : et == typeof(bool) ? "bool" : et == typeof(decimal) ? "decimal" : et == typeof(char) ? "char" : null;
                if (name == null || a.Rank != 1) return null;
                var parts = new List<string>();
                foreach (var x in a) { var s = Lit(x); if (s == null) return null; parts.Add(s); }
                return "new " + name + "[] { " + string.Join(", ", parts) + " }";
        }
        if (v.GetType().IsEnum) return v.GetType().FullName.Replace('+', '.') + "." + v.ToString();
        return null;
    }

    static object Copy(object v) => v is Array a ? a.Clone() : v;

    static (string st, string val) Call(MethodInfo m, object[] args)
    {
        try
        {
            var r = m.Invoke(null, args.Select(Copy).ToArray());
            var s = Lit(r);
            return s == null ? ("skip", null) : ("ok", s);
        }
        catch (TargetInvocationException e) { return ("raises", e.InnerException?.GetType().Name ?? "Exception"); }
        catch (Exception e) { return ("raises", e.GetType().Name); }
    }

    static IEnumerable<object> ValuesOf(string kind, JsonElement spec)
    {
        foreach (var v in Values[kind]) yield return v;
        if (spec.TryGetProperty("ints", out var ints) && (kind == "int" || kind == "long" || kind == "double" || kind == "decimal" || kind == "float"))
            foreach (var x in ints.EnumerateArray())
            {
                var n = x.GetInt64();
                foreach (var d in new[] { n - 1, n, n + 1 })
                {
                    if (kind == "int" && d >= int.MinValue && d <= int.MaxValue) yield return (int)d;
                    else if (kind == "long") yield return d;
                    else if (kind == "double") yield return (double)d;
                    else if (kind == "decimal") yield return (decimal)d;
                    else if (kind == "float") yield return (float)d;
                }
            }
        if (spec.TryGetProperty("strs", out var strs) && kind == "string")
            foreach (var x in strs.EnumerateArray()) yield return x.GetString();
        if (spec.TryGetProperty("strs", out var cs) && kind == "char")
            foreach (var x in cs.EnumerateArray()) { var s = x.GetString(); if (s.Length == 1) yield return s[0]; }
    }

    static int Main(string[] argv)
    {
        var specs = JsonDocument.Parse(File.ReadAllText(argv[0])).RootElement;
        var asm = Assembly.Load(new AssemblyName(argv[1]));
        Type[] types;
        try { types = asm.GetTypes(); } catch (ReflectionTypeLoadException e) { types = e.Types.Where(t => t != null).ToArray(); }
        var stdout = Console.Out;
        Console.SetOut(TextWriter.Null);
        Console.SetError(TextWriter.Null);
        void Emit(object o) { stdout.WriteLine(JsonSerializer.Serialize(o)); stdout.Flush(); }
        foreach (var spec in specs.EnumerateArray())
        {
            var cls = spec.GetProperty("cls").GetString();
            var name = spec.GetProperty("name").GetString();
            var id = spec.GetProperty("id").GetString();
            var kinds = spec.GetProperty("kinds").EnumerateArray().Select(k => k.GetString()).ToArray();
            var type = types.FirstOrDefault(t => t.Name == cls && t.IsPublic || t.Name == cls && t.IsNestedPublic);
            var m = type?.GetMethods(BindingFlags.Public | BindingFlags.Static).FirstOrDefault(x => x.Name == name && !x.IsGenericMethod
                && x.GetParameters().Length == kinds.Length && x.GetParameters().All(p => !p.ParameterType.IsByRef));
            if (m == null) { Emit(new { id, dropped = "not found by reflection" }); continue; }
            Emit(new { start_probe = id });
            var lists = kinds.Select(k => ValuesOf(k, spec).Distinct().ToArray()).ToArray();
            var baseArgs = lists.Select(l => l[0]).ToArray();
            var all = new List<object[]> { baseArgs };
            for (int i = 0; i < lists.Length; i++)
                foreach (var v in lists[i].Skip(1)) { var a = (object[])baseArgs.Clone(); a[i] = v; all.Add(a); }
            var rnd = new Random(20261213);
            for (int n = 0; n < 6; n++) all.Add(lists.Select(l => l[rnd.Next(l.Length)]).ToArray());
            var seen = new HashSet<string>();
            var cases = new List<object>();
            string bad = null;
            int ok = 0;
            var t0 = DateTime.UtcNow;
            foreach (var a in all)
            {
                var argSrc = a.Select(Lit).ToArray();
                if (argSrc.Any(s => s == null)) continue;
                var key = string.Join(", ", argSrc);
                if (!seen.Add(key) || cases.Count >= 60) continue;
                var r1 = Call(m, a);
                var r2 = Call(m, a);
                if (r1 != r2) { bad = "not deterministic"; break; }
                if (r1.st == "skip") continue;
                if (r1.st == "ok") ok++;
                cases.Add(new { args = key, expect = r1.st, value = r1.val });
                if ((DateTime.UtcNow - t0).TotalSeconds > 4) break;
            }
            if (bad != null) { Emit(new { id, dropped = bad }); continue; }
            if (ok == 0) { Emit(new { id, dropped = "no plain answers" }); continue; }
            var ret = m.ReturnType;
            Emit(new { id, full = m.DeclaringType.FullName.Replace('+', '.'), ret = ret.FullName, cases });
        }
        Emit(new { done = true });
        return 0;
    }
}
