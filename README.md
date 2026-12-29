# Time to Beat (IGDB) — Millennium Plugin for Steam

Displays community game completion times (**Main Story**, **Main + Sides**, **Completionist**) on Steam Library game pages using the official **IGDB API v4** (`external_games` + `game_time_to_beats`) and your own free Twitch Developer credentials.

Built for [Millennium](https://steambrew.app/) v3.x (`backendType: "lua"`). No HTML scraping, no undocumented endpoints, and no anti-bot challenge breakage.

---

## Features

- **Official IGDB API v4 Integration:** Maps Steam App IDs (`external_game_source = 1`) to IGDB game IDs and fetches `hastily` (**Main Story**), `normally` (**Main + Sides**), `completely` (**Completionist**), and submission counts (`count`).
- **Bring Your Own Key (Safe & Private):** Credentials are stored locally on your machine in `secrets.json` (gitignored) and exchanged directly with `id.twitch.tv/oauth2/token` (`client_credentials`) and `api.igdb.com/v4` over HTTPS, with automatic OAuth token caching and `401` refresh.
- **Smart Local Caching:** Caches positive lookups in `cache.json` for **14 days** and negative lookups (games without IGDB time-to-beat entries yet) for **24 hours**, keeping navigation snappy and API usage minimal.
- **Event-Driven & Lightweight:** Subscribes directly to Steam's Library router (`SteamUIStore.WindowStore.MainWindowInstance.m_history.listen`) and resolves hero banner classes dynamically via `MILLENNIUM_API.findClassModule`—no `MutationObserver` loops and ~0% idle CPU/RAM overhead.
- **Graphite & Gruvbox Native Styling:** Uses **Graphite** (`--gr-*`) design tokens with Gruvbox dark fallbacks, avoiding `backdrop-filter` glitches on Steam's `preserve-3d` hero container and clearing Graphite 2.0's floating Play Bar.
- **Configurable Placement:** Choose **Bottom Right**, **Top Right**, or **Top Left** of the game hero banner from Millennium's settings panel.

---

## Getting Free Twitch / IGDB API Credentials

IGDB's API is free for personal and community projects through Twitch Developer authentication:

1. Sign in at [dev.twitch.tv/console](https://dev.twitch.tv/console) (Twitch requires **Two-Factor Authentication** enabled on your account).
2. Go to **Applications → Register Your Application**:
   - **Name:** any unique name (e.g. `My Steam IGDB Time to Beat`)
   - **OAuth Redirect URLs:** `http://localhost`
   - **Category:** `Application Integration`
   - **Client Type:** **`Confidential`** *(required so Twitch issues a Client Secret)*
3. Click **Manage** on your new application:
   - Copy the **Client ID**.
   - Click **New Secret** to generate a **Client Secret**.

---

## Installation

Clone or extract this repository into your Millennium `plugins` directory:

- **Linux:**
  ```bash
  git clone https://github.com/alaskaquefalta/millennium-igdb-time-to-beat.git \
    ~/.local/share/millennium/plugins/igdb-time-to-beat
  ```
- **Windows:**
  ```powershell
  git clone https://github.com/alaskaquefalta/millennium-igdb-time-to-beat.git `
    "$env:ProgramFiles(x86)\Steam\plugins\igdb-time-to-beat"
  ```

1. Restart Steam, open **Steam → Millennium → Plugins**, and enable **Time to Beat (IGDB)**.
2. Open **Time to Beat (IGDB)** in Millennium's sidebar.
3. Paste your **Twitch Client ID** and **Twitch Client Secret**, then click **Save / Verify**.
4. Open any game in your Steam Library—completion times appear on the hero banner (hover the card to view total user submissions).

---

## Privacy & Security

- `secrets.json` and `cache.json` live strictly in your local plugin folder and are excluded by `.gitignore`.
- No analytics, third-party proxy servers, or telemetry: requests go strictly to `https://id.twitch.tv/oauth2/token` and `https://api.igdb.com/v4/*`.

---

## License

[MIT](./LICENSE)
