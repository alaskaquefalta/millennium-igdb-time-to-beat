local http = require("http")
local json = require("json")
local fs = require("fs")
local utils = require("utils")
local logger = require("logger")
local millennium = require("millennium")

local PLUGIN_DIR = fs.parent_path(utils.get_backend_path())
local SECRETS_PATH = PLUGIN_DIR .. "/secrets.json"
local CACHE_PATH = PLUGIN_DIR .. "/cache.json"
local POSITIVE_TTL = 60 * 60 * 24 * 14 -- 14 days
local NEGATIVE_TTL = 60 * 60 * 24      -- 24 hours

local secrets = { client_id = "", client_secret = "" }
local cache = {}
local token_cache = { access_token = nil, expires_at = 0 }

local function decode_payload(a, b)
  if type(a) == "table" then
    if type(a.payload) == "string" then
      local ok, parsed = pcall(json.decode, a.payload)
      if ok and type(parsed) == "table" then
        return parsed
      end
    end
    return a
  end
  if type(a) == "string" and a ~= "" then
    if a:sub(1, 1) == "{" then
      local ok, parsed = pcall(json.decode, a)
      if ok and type(parsed) == "table" then
        return parsed
      end
    end
    return { _arg1 = a, _arg2 = b }
  end
  return {}
end

local function read_json(path, fallback)
  if not fs.exists(path) then
    return fallback
  end
  local content = utils.read_file(path)
  if not content or content == "" then
    return fallback
  end
  local ok, parsed = pcall(json.decode, content)
  if ok and type(parsed) == "table" then
    return parsed
  end
  return fallback
end

local function write_json(path, data)
  local tmp = path .. ".tmp"
  local ok, encoded = pcall(json.encode, data)
  if not ok then
    return false
  end
  local wrote = utils.write_file(tmp, encoded)
  if not wrote then
    return false
  end
  return fs.rename(tmp, path)
end

local function load_state()
  secrets = read_json(SECRETS_PATH, { client_id = "", client_secret = "" })
  cache = read_json(CACHE_PATH, {})
end

local function url_encode(str)
  return (tostring(str):gsub("([^%w%-_%.~])", function(c)
    return string.format("%%%02X", string.byte(c))
  end))
end

local function safe_post(url, body, headers, timeout_sec)
  local ok, resp, err = pcall(function()
    return http.request(url, {
      method = "POST",
      data = body,
      headers = headers,
      timeout = timeout_sec or 15,
      follow_redirects = true,
      verify_ssl = true
    })
  end)
  if not ok then
    return nil, "lua_http_exception: " .. tostring(resp)
  end
  return resp, err
end

local function get_access_token(force_refresh)
  local now = os.time()
  if not force_refresh and token_cache.access_token and now < token_cache.expires_at then
    return token_cache.access_token, nil
  end

  local cid = tostring(secrets.client_id or "")
  local csec = tostring(secrets.client_secret or "")
  if cid == "" or csec == "" then
    return nil, "missing_credentials"
  end

  local form_body = "client_id=" .. url_encode(cid)
    .. "&client_secret=" .. url_encode(csec)
    .. "&grant_type=client_credentials"

  local resp, err = safe_post("https://id.twitch.tv/oauth2/token", form_body, {
    ["Accept"] = "application/json",
    ["Content-Type"] = "application/x-www-form-urlencoded",
    ["User-Agent"] = "Millennium-IGDB-TimeToBeat/1.0"
  }, 15)

  if not resp then
    return nil, "token_request_failed: " .. tostring(err)
  end
  if resp.status ~= 200 then
    local detail = tostring(resp.body or ""):sub(1, 180)
    logger:error("Twitch token HTTP " .. tostring(resp.status) .. ": " .. detail)
    return nil, "token_http_" .. tostring(resp.status) .. (detail ~= "" and (": " .. detail) or "")
  end

  local ok, data = pcall(json.decode, resp.body)
  if not ok or type(data) ~= "table" or not data.access_token then
    return nil, "invalid_token_response"
  end

  token_cache.access_token = data.access_token
  token_cache.expires_at = now + (tonumber(data.expires_in) or 3600) - 60
  return token_cache.access_token, nil
end

local function igdb_query(endpoint, body)
  local token, terr = get_access_token(false)
  if not token then
    return nil, terr
  end

  local function attempt(bearer)
    return safe_post("https://api.igdb.com/v4/" .. endpoint, body, {
      ["Client-ID"] = secrets.client_id,
      ["Authorization"] = "Bearer " .. bearer,
      ["Accept"] = "application/json",
      ["Content-Type"] = "text/plain",
      ["User-Agent"] = "Millennium-IGDB-TimeToBeat/1.0"
    }, 15)
  end

  local resp, err = attempt(token)
  if resp and resp.status == 401 then
    token_cache = { access_token = nil, expires_at = 0 }
    local fresh, ferr = get_access_token(true)
    if not fresh then
      return nil, ferr
    end
    resp, err = attempt(fresh)
  end

  if not resp then
    return nil, "igdb_request_failed: " .. tostring(err)
  end
  if resp.status ~= 200 then
    local detail = tostring(resp.body or ""):sub(1, 160)
    logger:error("IGDB " .. endpoint .. " HTTP " .. tostring(resp.status) .. ": " .. detail)
    return nil, "igdb_http_" .. tostring(resp.status)
  end

  local ok, parsed = pcall(json.decode, resp.body)
  if not ok or type(parsed) ~= "table" then
    return nil, "invalid_igdb_response"
  end
  return parsed, nil
end

function SaveCredentials(a, b)
  local args = decode_payload(a, b)
  local cid = tostring(args.client_id or args._arg1 or ""):match("^%s*(.-)%s*$")
  local csec = tostring(args.client_secret or args._arg2 or ""):match("^%s*(.-)%s*$")

  if cid == "" and csec == "" and secrets.client_id ~= "" and secrets.client_secret ~= "" then
    cid = secrets.client_id
    csec = secrets.client_secret
  elseif cid ~= "" and csec == "" and cid == secrets.client_id and secrets.client_secret ~= "" then
    csec = secrets.client_secret
  end

  if cid == "" or csec == "" then
    return json.encode({ success = false, error = "Both Client ID and Client Secret are required." })
  end

  secrets = { client_id = cid, client_secret = csec }
  token_cache = { access_token = nil, expires_at = 0 }
  if not write_json(SECRETS_PATH, secrets) then
    return json.encode({ success = false, error = "Failed to write secrets.json" })
  end

  local _, err = get_access_token(true)
  if err then
    return json.encode({ success = false, error = "Saved, but verification failed (" .. err .. ")" })
  end

  return json.encode({ success = true })
end

function GetConfigStatus()
  local cid = tostring(secrets.client_id or "")
  local csec = tostring(secrets.client_secret or "")
  local configured = cid ~= "" and csec ~= ""
  local count = 0
  for _ in pairs(cache) do
    count = count + 1
  end
  local masked_id = ""
  if #cid > 8 then
    masked_id = cid:sub(1, 4) .. "..." .. cid:sub(-4)
  elseif cid ~= "" then
    masked_id = "(set)"
  end
  return json.encode({
    success = true,
    configured = configured,
    maskedClientId = masked_id,
    cachedCount = count
  })
end

function GetTimeToBeat(a, b)
  local args = decode_payload(a, b)
  local app_id = tostring(args.app_id or args._arg1 or ""):match("^%s*(.-)%s*$")
  local force = args.force_refresh == true or b == true
  if app_id == "" or not app_id:match("^%d+$") then
    return json.encode({ success = false, error = "invalid_app_id" })
  end

  local now = os.time()
  local cached = cache[app_id]
  if not force and type(cached) == "table" and cached.fetched_at then
    local ttl = cached.found and POSITIVE_TTL or NEGATIVE_TTL
    if (now - cached.fetched_at) < ttl then
      return json.encode({
        success = true,
        found = cached.found == true,
        data = cached.data,
        fromCache = true
      })
    end
  end

  local ext_body = string.format('fields game, uid; where uid = "%s" & external_game_source = 1; limit 1;', app_id)
  local ext_rows, eerr = igdb_query("external_games", ext_body)
  if not ext_rows then
    return json.encode({ success = false, error = eerr })
  end

  if #ext_rows == 0 or not ext_rows[1].game then
    cache[app_id] = { found = false, data = nil, fetched_at = now }
    write_json(CACHE_PATH, cache)
    return json.encode({ success = true, found = false })
  end

  local game_id = tonumber(ext_rows[1].game)
  if not game_id then
    return json.encode({ success = true, found = false })
  end

  local ttb_body = string.format(
    "fields *; where game_id = %d; limit 1;",
    game_id
  )
  local ttb_rows, berr = igdb_query("game_time_to_beats", ttb_body)
  if not ttb_rows then
    return json.encode({ success = false, error = berr })
  end

  local entry = ttb_rows[1]
  local hastily_val = entry and (tonumber(entry.hastily) or tonumber(entry.hastly)) or nil
  local normally_val = entry and tonumber(entry.normally) or nil
  local completely_val = entry and tonumber(entry.completely) or nil
  local found = (hastily_val or 0) > 0 or (normally_val or 0) > 0 or (completely_val or 0) > 0

  local result = found and {
    game_id = game_id,
    hastily = hastily_val,
    normally = normally_val,
    completely = completely_val,
    count = entry and tonumber(entry.count) or 0
  } or nil

  cache[app_id] = { found = found, data = result, fetched_at = now }
  write_json(CACHE_PATH, cache)

  return json.encode({
    success = true,
    found = found,
    data = result,
    fromCache = false
  })
end

function ClearCache()
  cache = {}
  write_json(CACHE_PATH, cache)
  return json.encode({ success = true })
end

local function on_load()
  load_state()
  millennium.ready()
  logger:info("IGDB Time to Beat backend loaded")
end

local function on_frontend_loaded()
  logger:info("IGDB Time to Beat frontend loaded")
end

local function on_unload()
  write_json(CACHE_PATH, cache)
end

return {
  on_load = on_load,
  on_frontend_loaded = on_frontend_loaded,
  on_unload = on_unload
}
