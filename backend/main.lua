local http = require("http")
local json = require("json")
local fs = require("fs")
local utils = require("utils")
local logger = require("logger")
local millennium = require("millennium")

local PLUGIN_DIR = fs.parent_path(utils.get_backend_path())
local SECRETS_PATH = PLUGIN_DIR .. "/secrets.json"
local CACHE_PATH = PLUGIN_DIR .. "/cache.json"
local CACHE_TTL = 60 * 60 * 24 * 14 -- 14 days

local secrets = { client_id = "", client_secret = "" }
local cache = {}
local token_cache = { access_token = nil, expires_at = 0 }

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

local function get_access_token()
  local now = os.time()
  if token_cache.access_token and now < token_cache.expires_at then
    return token_cache.access_token, nil
  end

  if not secrets.client_id or secrets.client_id == "" or not secrets.client_secret or secrets.client_secret == "" then
    return nil, "missing_credentials"
  end

  local form_body = "client_id=" .. url_encode(secrets.client_id)
    .. "&client_secret=" .. url_encode(secrets.client_secret)
    .. "&grant_type=client_credentials"

  local resp, err = http.request("https://id.twitch.tv/oauth2/token", {
    method = "POST",
    data = form_body,
    headers = {
      ["Accept"] = "application/json",
      ["Content-Type"] = "application/x-www-form-urlencoded"
    },
    timeout = 20
  })

  if not resp then
    return nil, "token_request_failed: " .. tostring(err)
  end
  if resp.status ~= 200 then
    local detail = tostring(resp.body or ""):sub(1, 180)
    logger:error("Twitch token HTTP " .. tostring(resp.status) .. ": " .. detail)
    return nil, "token_http_" .. tostring(resp.status) .. ": " .. detail
  end

  local ok, data = pcall(json.decode, resp.body)
  if not ok or not data or not data.access_token then
    return nil, "invalid_token_response"
  end

  token_cache.access_token = data.access_token
  token_cache.expires_at = now + (tonumber(data.expires_in) or 3600) - 60
  return token_cache.access_token, nil
end

local function igdb_query(endpoint, body, token)
  local resp, err = http.request("https://api.igdb.com/v4/" .. endpoint, {
    method = "POST",
    data = body,
    headers = {
      ["Client-ID"] = secrets.client_id,
      ["Authorization"] = "Bearer " .. token,
      ["Accept"] = "application/json",
      ["Content-Type"] = "text/plain"
    },
    timeout = 20
  })

  if not resp then
    return nil, "igdb_request_failed: " .. tostring(err)
  end
  if resp.status ~= 200 then
    return nil, "igdb_http_" .. tostring(resp.status)
  end

  local ok, parsed = pcall(json.decode, resp.body)
  if not ok or type(parsed) ~= "table" then
    return nil, "invalid_igdb_response"
  end
  return parsed, nil
end

function SaveCredentials(client_id, client_secret)
  if type(client_id) == "table" then
    client_secret = client_id.client_secret
    client_id = client_id.client_id
  end
  local cid = tostring(client_id or ""):match("^%s*(.-)%s*$")
  local csec = tostring(client_secret or ""):match("^%s*(.-)%s*$")
  if cid == "" or csec == "" then
    return json.encode({ success = false, error = "Both Client ID and Client Secret are required." })
  end

  secrets = { client_id = cid, client_secret = csec }
  token_cache = { access_token = nil, expires_at = 0 }
  if not write_json(SECRETS_PATH, secrets) then
    return json.encode({ success = false, error = "Failed to save secrets.json" })
  end

  local _, err = get_access_token()
  if err then
    return json.encode({ success = false, error = "Saved, but token check failed: " .. err })
  end

  return json.encode({ success = true })
end

function GetConfigStatus()
  local configured = secrets.client_id ~= nil and secrets.client_id ~= ""
    and secrets.client_secret ~= nil and secrets.client_secret ~= ""
  local count = 0
  for _ in pairs(cache) do
    count = count + 1
  end
  return json.encode({
    success = true,
    configured = configured,
    cachedCount = count
  })
end

function GetTimeToBeat(app_id, force_refresh)
  if type(app_id) == "table" then
    force_refresh = app_id.force_refresh
    app_id = app_id.app_id
  end
  app_id = tostring(app_id or "")
  local force = force_refresh == true
  if app_id == "" then
    return json.encode({ success = false, error = "missing_app_id" })
  end

  local now = os.time()
  local cached = cache[app_id]
  if not force and cached and cached.fetched_at and (now - cached.fetched_at) < CACHE_TTL then
    return json.encode({ success = true, found = cached.found, data = cached.data, fromCache = true })
  end

  local token, terr = get_access_token()
  if not token then
    return json.encode({ success = false, error = terr })
  end

  local ext_body = string.format('fields game, uid; where uid = "%s" & external_game_source = 1; limit 1;', app_id)
  local ext_rows, eerr = igdb_query("external_games", ext_body, token)
  if not ext_rows then
    return json.encode({ success = false, error = eerr })
  end

  if #ext_rows == 0 or not ext_rows[1].game then
    cache[app_id] = { found = false, data = nil, fetched_at = now }
    write_json(CACHE_PATH, cache)
    return json.encode({ success = true, found = false })
  end

  local game_id = tonumber(ext_rows[1].game)
  local ttb_body = string.format("fields game_id, hastly, normally, completely, count; where game_id = %d; limit 1;", game_id)
  local ttb_rows, berr = igdb_query("game_time_to_beats", ttb_body, token)
  if not ttb_rows then
    return json.encode({ success = false, error = berr })
  end

  local entry = ttb_rows[1]
  local result = {
    game_id = game_id,
    hastly = entry and entry.hastly or nil,
    normally = entry and entry.normally or nil,
    completely = entry and entry.completely or nil,
    count = entry and entry.count or 0
  }

  local found = entry ~= nil and (entry.hastly or entry.normally or entry.completely) ~= nil
  cache[app_id] = { found = found, data = result, fetched_at = now }
  write_json(CACHE_PATH, cache)

  return json.encode({ success = true, found = found, data = result, fromCache = false })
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
