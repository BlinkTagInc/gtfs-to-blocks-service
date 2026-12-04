# GTFS to Blocks as a Service

A Next.js app using [GTFS-to-Blocks v1](https://github.com/BlinkTagInc/gtfs-to-blocks) to export transit movements as CSV for a selected service date.

Try it at https://blocks.blinktag.com/.

## Setup

Requires Node.js 24.22.3 or newer and the pnpm version in `package.json`.

```sh
pnpm install
pnpm dev
```

For production, run `pnpm build` and `pnpm start`. Both generation routes use the Node.js runtime and allow up to 300 seconds; hosting must support that duration. File uploads are limited to 4 MB in the browser; use a feed URL for larger inputs, subject to hosting limits.

## Configuration and API

Upload a ZIP as multipart field `file` with an optional JSON string in `options` to `/api/generate/file`, or POST JSON `{ "url": "https://example.com/gtfs.zip", "options": { ... } }` to `/api/generate/url`.

The options editor and both endpoints accept v1 grouped configuration:

```json
{
  "export": {
    "serviceDate": 20261110,
    "deadheads": true
  }
}
```

`serviceDate` must be a real numeric YYYYMMDD. If omitted, it defaults to the server's local date. Omit `export.timeFormat` to preserve GTFS hours beyond 24; an optional Luxon format such as `h:mm a` converts them to clock times.

The service accepts one feed per request. Optional `sources[0].sourceId` sets the CSV Source ID (default: `default`). Feed-specific settings such as `sources[0].schedule.requestHeaders`, `timeoutMs`, and `import` can be supplied using the [v1 configuration](https://github.com/BlinkTagInc/gtfs-to-blocks#configuration). For example, duplicate handling belongs at `sources[0].schedule.import.validation.onDuplicateKey` (`reject` or `keep-first`).

The server always supplies the uploaded/downloaded feed location, an isolated in-memory database, a temporary output directory, `overwrite: false`, and silent reporting. Client-provided input paths/URLs, database, output directory, overwrite, and reporting settings are overridden. Additional sources are rejected. Other unknown settings and legacy flat options return HTTP 400. The CSV is streamed and temporary files are removed after completion, stream failure, or cancellation; generation failures also clean up.

Successful responses use `text/csv; charset=utf-8` and `Content-Disposition: attachment; filename="blocks-YYYYMMDD.csv"`. The browser uses this filename, including when no date was supplied. Failures return JSON `{ "error": "...", "success": false }` with HTTP 400.

## V1 output and migration

The named `exportBlocks()` API replaces the default `gtfsToBlocks()` import. `agencies` becomes `sources`, feed locations move under `schedule`, and exporter settings move under `export`. Replace string `date` with numeric `export.serviceDate`, `includeDeadheads` with `export.deadheads`, and flat `timeFormat` with `export.timeFormat`. Remove the old `ignoreDuplicates` option or use the import setting above.

The CSV now contains 16 columns, including the new first two columns, Source ID and Service ID:

```text
Source ID,Service ID,Block ID,Route ID,Route,Trip ID,Trip Short Name,Direction ID,Days,Departure Location,Arrival Location,Departure Time,Arrival Time,Trip Headsign,Stop Headsign,Is Deadhead
```

Rows represent movements between consecutive stops or TODS v1 operations locations. Service selection respects weekdays and calendar exceptions. Blocks sort naturally, and departure times sort chronologically across midnight. Missing times stay blank; trips without a block ID remain included. `Days` describes the regular calendar, so exception-only services have a blank value. No active movements produces a header-only CSV. Active frequency-based trips and missing locations cause an error rather than an incomplete export.

Downstream spreadsheets/scripts must account for the added columns and extended times such as `25:10:00`. The default no longer applies `HH:mm:ss`, which wraps extended hours into clock times.

## Validation

`pnpm lint` checks code and formatting with Biome. Run `pnpm format` to apply formatting.

```sh
pnpm lint
pnpm test
pnpm typecheck
pnpm build
```

Tests exercise both route handlers against the installed package with a fixture ZIP and a local HTTP feed server. They check the response headers, CSV schema, dates, service selection, deadheads, custom formatting, and error handling. The test runner requires the `zip` command.

## Contributing

Pull requests and [issue reports](https://github.com/BlinkTagInc/gtfs-to-blocks-service/issues) are welcome.
