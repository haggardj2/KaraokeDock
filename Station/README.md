# KaraokeDock Station

KaraokeDock Station runs the whole of KaraokeDock (web app, API, PostgreSQL and FFmpeg) on one
Linux or Windows computer, as a desktop app with a tray icon. Nothing else needs to be
installed. For a server or NAS, the [Docker setup](../docs/README.md#quick-start-with-docker-recommended)
is recommended instead.

## Download and install

Get the latest release from
[GitHub Releases](https://github.com/haggardj2/KaraokeDock/releases/latest):

| System | File | Install |
| --- | --- | --- |
| Linux (x86-64) | `KaraokeDock-Station-<version>-x86_64.AppImage` | Make it executable (`chmod +x`, or Properties › Allow executing) and run it. To update, replace the file and start it again. |
| Windows 10/11 (x64) | `KaraokeDock-Station-Setup-<version>.exe` | Run the installer: it installs for your user, adds desktop and Start menu shortcuts, and starts Station. It isn't code-signed, so SmartScreen may warn: choose **More info › Run anyway**. To update, run the newer installer. Uninstalling keeps your data. |

## First start

1. Station asks which folders hold your karaoke files. They can be on different drives or a
   network share (for example `\\NAS\Karaoke` on Windows).
2. It shows the generated admin sign-in, with a **Copy Password** button. Sign in to Admin and
   change the password.
3. In **Admin › Libraries**, add your karaoke folders as libraries and scan them. Add break music
   folders under Break Music.
4. Open the Player window from the tray and move it to the TV or projector.

## Using Station

The tray icon's menu (click it on Windows, or use your desktop's tray on Linux):

| Item | What it does |
| --- | --- |
| Open Host / Open Admin / Open Requests | Opens the page in your default browser, signed in as admin automatically because it is on this computer. |
| Open Player Window | Opens the Player in its own window (Ctrl+P). Move it to another display; **View › Toggle Player Full Screen** fills it. |
| Media Libraries… | Opens Admin › Libraries. |
| Extra Allowed Folders… | Folders Station may play media from beyond your libraries and break music folders, which are allowed automatically. Only needed for media outside them. |
| Start at Login | Starts Station with your desktop session, staying in the tray without opening the browser. |
| Open Station Config | Opens `station.config.json` (see [Configuration](#configuration)). |
| Show Initial Admin Credentials | Shows the generated admin sign-in again, while its file (`bootstrap-admin.json`) still exists. |
| Quit KaraokeDock Station | Stops Station, its server and its database. |

**Other devices on your network** use this computer's address and port 5174, for example
`http://192.168.1.20:5174/request` for singers and `http://192.168.1.20:5174/player` for another
screen. Browsers only allow some features on HTTPS pages, so a Player opened over plain HTTP asks
for one tap to turn on sound, and keeps the screen awake by playing a silent video. YouTube won't
play inside a page opened by an IP address, so those songs are downloaded first and played from
the copy.

**Requests from the internet** go through the optional
[Remote Requests Gateway](../Gateway/README.md). Connect it in **Admin › Remote Requests Gateway**
with the Gateway's URL and the token Station generates. Station sends the Gateway its song list
(and the KaraFun catalog when KaraFun is on), picks up new requests, and keeps each singer's
"My Queue" up to date.

**Backups** are in **Admin › Backup & Restore**: download a backup of the database or the
settings (encrypted with a passphrase if you choose), and keep automatic snapshots in a folder
you pick.

## Where Station keeps its data

| | Linux | Windows |
| --- | --- | --- |
| Data folder | `~/.config/karaokedock-station/` | `%APPDATA%\karaokedock-station\` |
| Config | `station.config.json` | `station.config.json` |
| Log | `logs/station.log` | `logs\station.log` |
| Database | `postgres-data/` | `postgres-data\` |
| YouTube downloads | `downloads/` | `downloads\` |
| Saved break-music playlists | `playlists/` | `playlists\` |
| First admin sign-in | `bootstrap-admin.json` (user-only permissions; delete it after changing the password) | `bootstrap-admin.json` |

Set `KARAOKEDOCK_STATION_DATA_DIR` to use a different data folder.

## Configuration

Station creates `station.config.json` on first start. Restart Station after editing it.

```json
{
  "port": 5174,
  "bindHost": "0.0.0.0",
  "managedDatabase": true,
  "postgresPort": 55432,
  "databaseName": "karaokedock",
  "databaseUser": "karaokedock",
  "databaseUrl": "",
  "mediaFolders": ["/mnt/nas/Karaoke"],
  "allowedOrigins": [],
  "allowedNetworks": []
}
```

- **`port`** is the web app's port. **`bindHost`** `0.0.0.0` listens on your network; use
  `127.0.0.1` to keep Station to this computer only. PostgreSQL always listens on `127.0.0.1` only.
- **`mediaFolders`** are the folders chosen on first start (**Extra Allowed Folders…** changes
  them). Library, break music and download folders are allowed on top of these. The older
  single-folder `mediaRoot` setting still works when `mediaFolders` is empty.
- Leave **`databaseUrl`** empty to use Station's own PostgreSQL. Set it only to use an external
  database on purpose.
- **`allowedOrigins`** and **`allowedNetworks`** (CIDR ranges such as `"192.168.1.0/24"`) are only
  needed when another site calls Station's API from the browser. Pages served by Station itself,
  opened from any device on the network, work without them.

## Building Station

Station needs Node.js 22.23.4+, 24.22.1+ or 26.12.1+ (within those release lines) for its tools,
and Electron 45.1.0 or later (see [Security](#security)). Install the server and web app
dependencies first:

```sh
npm --prefix ../src/server ci
npm --prefix ../src/web ci
npm ci
```

### Run from source

```sh
npm run stage:runtimes
npm run dev
```

`npm run dev` builds the web app into `.build/web-dist`, compiles the Electron main process,
starts the managed PostgreSQL and the API server, and opens the Host page.

### Linux AppImage

```sh
npm run dist:appimage
```

This stages PostgreSQL into `.build/postgres` and FFmpeg into `.build/ffmpeg`, builds the web app
and writes `release/KaraokeDock-Station-<version>-x86_64.AppImage`.

PostgreSQL staging uses `PG_BINDIR`, `PG_SHAREDIR` and optional `PG_PKGLIBDIR`; otherwise
`pg_config`; otherwise Fedora's `dnf download`.

FFmpeg staging looks for a local `ffmpeg`/`ffprobe` with the `rubberband` filter (needed for key
changes) and copies them with their non-core shared libraries. Override it with
`FFMPEG_SOURCE_DIR=/path/to/prefix` (containing `bin/ffmpeg`, `bin/ffprobe` and `lib/`) or
`FFMPEG_IMAGE=image:tag` (a compatible image with `/opt/ffmpeg`).

### Windows installer

Build on Windows, from PowerShell in this folder (after the `npm ci` steps above):

```powershell
npm run dist:win
```

This downloads the Windows builds of PostgreSQL, FFmpeg and yt-dlp, each pinned by version and
SHA-256 in `scripts/stage-windows.mjs` and cached in `.build/downloads`. It then builds the web app
and writes `release\KaraokeDock-Station-Setup-<version>.exe`. Install the server's dependencies on
Windows rather than copying `node_modules` from Linux: they include platform-specific binaries.

The repository's `dev/build-and-publish.sh` builds the AppImage together with the Docker images,
and bumps only the versions of what it builds.

## Security

Station requires Electron 45.1.0 or later. Electron 45.0.0 embedded Node.js 24.22.0 with an
affected Brotli 1.2.0 (CVE-2026-111497); 45.1.0 embeds Node.js 24.22.1 with the fix backported
(verified 2026-10-28). Retire any Station build made with 45.0.0.

`npm run check:runtime` runs before `dev`, `dist:appimage` and `dist:win`; run it after any
Electron update. It runs the actual Electron binary, not system Node.js, and accepts Brotli
1.0.10+, 1.1.1+ or 1.2.1+ within their minor lines (and later releases), or the backported fix
exposing `BROTLI_DECODER_ERROR_FORMAT_BLOCK_SWITCH` with value `-17`. Updating system Node.js does
not repair Electron's bundled decoder.
