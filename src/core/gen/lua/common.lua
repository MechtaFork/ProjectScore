-- ProjectScore (task 83): shared part of the probe and of the generated law. Loads main.lua with its
-- top-level local functions made visible (same lines, only "local " dropped), writes values back
-- as Lua source and calls a function safely.
local PS = {}
local orig_preprocess = H.preprocess
H.preprocess = function(rel)
	local s, v = orig_preprocess(rel)
	if rel == "main.lua" then s = ("\n" .. s):gsub("\nlocal function ([%w_]+)%s*%(", "\nfunction %1("):sub(2) end
	return s, v
end
T.load("main.lua", "main")
H.preprocess = orig_preprocess
PS.env = T.env()

local function quote(s)
	return '"' .. s:gsub('[%c"\\]', function(c)
		if c == "\n" then return "\\n" elseif c == "\t" then return "\\t" elseif c == "\r" then return "\\r" end
		return string.format("\\%03d", c:byte())
	end) .. '"'
end

-- Lua source of a value, or nil if it cannot be written back the same (functions, userdata, cycles,
-- NaN, infinity, numbers that do not survive the round trip).
function PS.ser(v, depth)
	depth = depth or 0
	if depth > 6 then return nil end
	local t = type(v)
	if t == "nil" then return "nil" end
	if t == "boolean" then return tostring(v) end
	if t == "string" then return quote(v) end
	if t == "number" then
		if v ~= v or v == math.huge or v == -math.huge then return nil end
		if v == math.floor(v) and math.abs(v) < 1e15 then return string.format("%d", v) end
		local s = string.format("%.17g", v)
		if tonumber(s) ~= v then return nil end
		return s
	end
	if t == "table" then
		local n = #v
		local parts = {}
		for i = 1, n do
			local s = PS.ser(v[i], depth + 1)
			if not s then return nil end
			parts[#parts + 1] = s
		end
		local keys = {}
		for k in pairs(v) do
			if not (type(k) == "number" and k >= 1 and k <= n and k == math.floor(k)) then keys[#keys + 1] = k end
		end
		table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
		for _, k in ipairs(keys) do
			local ks = (type(k) == "string" and k:match("^[%a_][%w_]*$")) and k or nil
			if not ks then
				local q = PS.ser(k, depth + 1)
				if not q or type(k) == "table" then return nil end
				ks = "[" .. q .. "]"
			end
			local s = PS.ser(v[k], depth + 1)
			if not s then return nil end
			parts[#parts + 1] = ks .. " = " .. s
		end
		return "{" .. table.concat(parts, ", ") .. "}"
	end
	return nil
end

-- Engine complaints so far: errors and unknown globals (the harness fails a run on any of them).
function PS.noise()
	local n = #(H.errors or {})
	if type(H.unknown) == "table" then for _ in pairs(H.unknown) do n = n + 1 end end
	return n
end

function PS.copy(v)
	if type(v) ~= "table" then return v end
	local o = {}
	for k, x in pairs(v) do o[k] = PS.copy(x) end
	return o
end

-- "ok {answers}" | "raises" | nil (an answer that cannot be written back).
function PS.call(f, args, n)
	local a = PS.copy(args)
	local r = { pcall(f, unpack(a, 1, n)) }
	if not r[1] then return "raises" end
	local out = {}
	for i = 2, table.maxn(r) do out[i - 1] = r[i] end
	local s = PS.ser(out)
	if not s then return nil end
	return "ok " .. s
end
