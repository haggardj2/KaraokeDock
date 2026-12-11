# Developing KaraokeDock

How to run KaraokeDock from source, build its images and packages, and run its checks. To
install and use KaraokeDock, see the [main README](README.md).

## Requirements

Use Node.js 26.12.1 or newer in the 26.x line for parity with the container images.
The supported alternatives are 22.23.4+ in 22.x and 24.22.1+ in 24.x.
The API and Gateway refuse runtimes without a recognized Brotli fix for
CVE-2026-111497. Official Node.js backports are accepted even though their
Brotli version strings remain unchanged. See the [upgrade notes](../CHANGELOG.md#brotli-runtime-security-cve-2026-111497);
Station needs Electron 45.1.0 or later for the same fix (see [Station/README.md](../Station/README.md)).

The Gateway compiles its native SQLite dependency for Node.js 26 in its Docker
build stage, keeping compiler tools and development dependencies out of the
runtime image. For local upgrades between Node.js major versions, run `npm ci`
in `Gateway` to rebuild native dependencies; see the
[Gateway setup instructions](../Gateway/README.md#run-locally).

## Running from source

Install dependencies with
`npm ci` in each package you work on: `src/server`, `src/web`, `Gateway`, or
`Station`. See [running without Docker](../dev/build-without-docker.md) for host
dependencies, database configuration, and FFmpeg requirements.

For separate development processes, supply database/media environment variables
to the server before running migrations and starting it:

```bash
cd src/server
npm ci
npm run migrate
npm run dev
```

In another terminal:

```bash
cd src/web
npm ci
VITE_API_BASE=http://localhost:5174 npm run dev
```

The API defaults to 5174 and Vite to 5173 in this setup. Configure server
`ORIGIN` accordingly. Copying `.env.example` alone does not export variables
into these processes.

## Building

To build the combined image from the repository root:

```bash
docker build -f dev/Dockerfile -t haggardj2/karaokedock:latest .
```

The Gateway has its own image (see [Gateway/README.md](../Gateway/README.md)). KaraokeDock
Station is built with `npm run dist:appimage` (Linux AppImage) or `npm run dist:win` (Windows
installer, built on Windows) in `Station`; see [Station/README.md](../Station/README.md).

## Checks

```bash
cd src/server
npx tsc --noEmit
npm test
```

```bash
cd src/web
npm run build
node --experimental-strip-types --test tests/*.test.mjs
```

Database-backed integration tests require their configured PostgreSQL test
environment. Frontend test helpers use esbuild and Oxc rather than TypeScript's
removed JavaScript compiler API.
