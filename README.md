# Time to Beat (IGDB) — Millennium Plugin

Displays official **IGDB** community completion times (**Main**, **Normal**, **100%**) on Steam library game pages using your own free Twitch/IGDB API credentials.

No scraping or anti-bot workarounds—uses Twitch OAuth (`client_credentials`) and IGDB API v4 (`external_games` + `game_time_to_beats`).

## Setup
1. Register a free **Confidential** application at [dev.twitch.tv/console](https://dev.twitch.tv/console) (requires 2FA).
   - OAuth Redirect URL: `http://localhost`
   - Category: `Application Integration`
2. Copy your **Client ID** and generate a **Client Secret**.
3. Copy or clone this plugin into `~/.local/share/millennium/plugins/igdb-time-to-beat`.
4. Restart Steam and enable **Time to Beat (IGDB)** under **Millennium → Plugins**.
5. Open the **Time to Beat (IGDB)** settings tab inside Millennium, paste your **Client ID** and **Client Secret**, and click **Save**.

Credentials are stored locally in `backend/secrets.json` (gitignored). Lookup results are cached in `backend/cache.json` for 14 days.

## Theme Compatibility
Uses Graphite's `--gr-*` CSS custom properties with Gruvbox dark fallbacks.
