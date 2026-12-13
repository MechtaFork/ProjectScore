-- ProjectScore (task 83): probe of a mod's main.lua (after common.lua; PS_MAIN - path to main.lua).
-- Every top-level function of main.lua that does not call the game (API calls other than Vec/Quat/
-- Transform math), randomness, os or io gets called on boundary and seeded inputs, twice each.
-- One line per answer: PSGEN<tab>case<tab>name<tab>args<tab>answer; per function PSGEN<tab>fn|drop.
local lines = {}
do
	local f = io.open(PS_MAIN, "r")
	if f then
		for l in (f:read("*a") .. "\n"):gmatch("([^\n]*)\n") do lines[#lines + 1] = l end
		f:close()
	end
end
local function emit(...) io.write("PSGEN\t", table.concat({ ... }, "\t"), "\n") end

local VALUES = {
	int = { 2, 0, 1, -1, 3, 7, 10, 100, -5 },
	num = { 1.5, 0, 1, -1.5, 2.75, 100, 0.001, -0.5 },
	str = { "abc", "", "a", "Hello World", "x y", "42" },
	bool = { true, false },
	vec = { { 1, 2, 3 }, { 0, 0, 0 }, { -1, 0.5, 2 }, { 10, -10, 0 } },
	list = { { 1, 2, 3 }, {}, { 5 }, { 3, -1, 2, 2 } },
}
local KINDS = { "num", "int", "vec", "str", "bool", "list" }

local function rng(seed)
	local s = seed % 2147483647
	return function() s = (s * 16807) % 2147483647 return s / 2147483647 end
end

local function body(i0, i1)
	local t = {}
	for i = i0, i1 do t[#t + 1] = (lines[i] or ""):gsub("%-%-.*$", "") end
	return table.concat(t, "\n")
end

local function impure(src)
	if src:find("math%.random") or src:find("[^%w_]os%.") or src:find("[^%w_]io%.") or src:find("[^%w_]print%s*%(") then return "randomness, os or io" end
	for name in src:gmatch("([%a_][%w_]*)%s*%(") do
		if name:match("^%u") and not name:match("^Vec") and not name:match("^Quat") and not name:match("^Transform") then
			return "calls the game (" .. name .. ")"
		end
	end
	return nil
end

local function params(i0)
	local l = lines[i0] or ""
	local inner = l:match("function%s+[%w_.:]+%s*%(([^)]*)%)")
	if not inner then return nil end
	local out = {}
	for p in inner:gmatch("[^,%s]+") do
		if p == "..." then return nil end
		out[#out + 1] = p
	end
	return out
end

local function constants(src)
	local ints, nums = {}, {}
	local seen = {}
	for s in src:gmatch("[^%w_.]([%d]+%.?%d*)") do
		local v = tonumber(s)
		if v and math.abs(v) < 1e9 and not seen[v] then
			seen[v] = true
			if v == math.floor(v) then
				ints[#ints + 1] = v - 1; ints[#ints + 1] = v; ints[#ints + 1] = v + 1
				nums[#nums + 1] = v
			else
				nums[#nums + 1] = v - 0.5; nums[#nums + 1] = v; nums[#nums + 1] = v + 0.5
			end
		end
	end
	return { int = ints, num = nums }
end

local function valuesOf(kind, extra)
	local out = {}
	for _, v in ipairs(VALUES[kind]) do out[#out + 1] = v end
	for _, v in ipairs(extra[kind] or {}) do if #out < 24 then out[#out + 1] = v end end
	-- lengths at the boundary: a number in the body is often compared with #s or #list
	local sizes = 0
	for _, n in ipairs(extra.int or {}) do
		if type(n) == "number" and n > 0 and n <= 40 and n == math.floor(n) and sizes < 6 and #out < 30 then
			sizes = sizes + 1
			if kind == "str" then out[#out + 1] = string.rep("a", n) end
			if kind == "list" then local l = {} for i = 1, n do l[i] = i end out[#out + 1] = l end
		end
	end
	return out
end

-- Kind of each parameter: the one on which the answers differ most.
local function chooseKinds(f, n, extra)
	local kinds = {}
	for i = 1, n do kinds[i] = "num" end
	for i = 1, n do
		local best, bestScore = nil, 0
		for _, cand in ipairs(KINDS) do
			local seen, count, errors, total = {}, 0, 0, 0
			for _, v in ipairs(valuesOf(cand, extra)) do
				local args = {}
				for j = 1, n do args[j] = (j == i) and v or VALUES[kinds[j]][1] end
				local r = PS.call(f, args, n)
				total = total + 1
				if r == "raises" then errors = errors + 1 end
				-- only answers count: a kind that makes the function fail is not "more varied";
				-- an answer that is the input as is weighs half (a wrong kind passing the branches)
				if r ~= "raises" then
					local key = r or "?"
					local w = (key == "ok {" .. (PS.ser(v) or "") .. "}") and 0.5 or 1
					if not seen[key] then seen[key] = w count = count + w
					elseif seen[key] < w then count = count + w - seen[key] seen[key] = w end
				end
			end
			if errors < total and count > bestScore then best, bestScore = cand, count end
		end
		if not best then return nil end
		kinds[i] = best
	end
	return kinds
end

local names = {}
for k, v in pairs(PS.env) do
	if type(k) == "string" and type(v) == "function" then
		local info = debug.getinfo(v, "S")
		if info.source == "@main.lua" and info.what == "Lua" then names[#names + 1] = k end
	end
end
table.sort(names)

for _, name in ipairs(names) do
	local f = PS.env[name]
	local info = debug.getinfo(f, "S")
	local i0, i1 = info.linedefined, info.lastlinedefined
	local src = body(i0, i1)
	local ps = params(i0)
	local why = impure(src)
	if not why and not ps then why = "parameters not read" end
	if not why and #ps == 0 then why = "no parameters" end
	if not why and #ps > 5 then why = "more than 5 parameters" end
	local kinds
	local extra = constants(src)
	if not why then
		kinds = chooseKinds(f, #ps, extra)
		if not kinds then why = "parameter type not found" end
	end
	if why then
		emit("drop", name, i0, i1, why)
	else
		local base = {}
		for j = 1, #ps do base[j] = VALUES[kinds[j]][1] end
		local cases = { base }
		for j = 1, #ps do
			for k, v in ipairs(valuesOf(kinds[j], extra)) do
				if k > 1 then
					local a = {}
					for q = 1, #ps do a[q] = base[q] end
					a[j] = v
					cases[#cases + 1] = a
				end
			end
		end
		local r = rng(20261213)
		for _ = 1, 6 do
			local a = {}
			for q = 1, #ps do local vals = valuesOf(kinds[q], extra) a[q] = vals[1 + math.floor(r() * #vals)] end
			cases[#cases + 1] = a
		end
		local seen, ok, bad, written = {}, 0, nil, 0
		local noise0 = PS.noise()
		for _, a in ipairs(cases) do
			local key = PS.ser(a)
			if key and not seen[key] and written < 60 then
				seen[key] = true
				local r1 = PS.call(f, a, #ps)
				local r2 = PS.call(f, a, #ps)
				if r1 ~= r2 then bad = "not deterministic" break end
				if r1 then
					emit("case", name, key, r1)
					written = written + 1
					if r1 ~= "raises" then ok = ok + 1 end
				end
			end
		end
		if not bad and PS.noise() > noise0 then bad = "engine errors" end
		if bad then emit("drop", name, i0, i1, bad)
		elseif ok == 0 then emit("drop", name, i0, i1, "no plain answers")
		else emit("fn", name, i0, i1, table.concat(ps, ","), table.concat(kinds, ",")) end
	end
end
emit("done")
T.check(true, "score-gen probe")
