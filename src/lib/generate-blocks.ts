import { createReadStream } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { type BlocksConfig, exportBlocks } from 'gtfs-to-blocks';

export function localServiceDate(date = new Date()) {
  return Number(
    `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`,
  );
}

export function parseOptions(value: unknown): BlocksConfig {
  if (value === undefined) {
    return {};
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Options must be a v1 configuration object.');
  }
  const options = value as BlocksConfig;
  if (
    options.sources !== undefined &&
    (!Array.isArray(options.sources) || options.sources.length !== 1)
  ) {
    throw new Error('This service accepts exactly one source per request.');
  }
  const source = options.sources?.[0];
  if (
    source !== undefined &&
    (!source || typeof source !== 'object' || Array.isArray(source))
  ) {
    throw new Error('sources[0] must be an object.');
  }
  if (
    source?.schedule !== undefined &&
    (!source.schedule ||
      typeof source.schedule !== 'object' ||
      Array.isArray(source.schedule))
  ) {
    throw new Error('sources[0].schedule must be an object.');
  }
  if (
    options.export !== undefined &&
    (!options.export ||
      typeof options.export !== 'object' ||
      Array.isArray(options.export))
  ) {
    throw new Error('export must be an object.');
  }
  return options;
}

// The caller owns tempDir until this returns; the response stream owns it afterward.
export async function generateBlocksResponse(
  input: { path: string } | { url: string },
  options: BlocksConfig,
  tempDir: string,
  onComplete: () => Promise<void>,
) {
  const source = options.sources?.[0];
  const {
    path: _path,
    url: _url,
    requestHeaders,
    timeoutMs,
    ...schedule
  } = source?.schedule ?? {};
  const inputSchedule =
    'url' in input
      ? { ...schedule, url: input.url, requestHeaders, timeoutMs }
      : { ...schedule, path: input.path };
  const serviceDate =
    options.export?.serviceDate === undefined
      ? localServiceDate()
      : options.export.serviceDate;
  const outputPath = await exportBlocks({
    ...options,
    sources: [
      {
        ...source,
        sourceId: source?.sourceId === undefined ? 'default' : source.sourceId,
        schedule: inputSchedule,
      },
    ],
    export: {
      ...options.export,
      serviceDate,
      outputDirectory: join(tempDir, 'output'),
      overwrite: false,
    },
    database: { path: ':memory:' },
    reporting: { level: 'silent' },
  });
  const fileStats = await stat(outputPath);
  const fileStream = createReadStream(outputPath);
  // A Node stream propagates cancellation and errors to the file stream.
  fileStream.once('close', () => {
    void rm(tempDir, { recursive: true, force: true }).catch(console.error);
  });
  fileStream.once('end', () => {
    void onComplete().catch(console.error);
  });
  return new Response(
    Readable.toWeb(fileStream) as ReadableStream<Uint8Array>,
    {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="blocks-${serviceDate}.csv"`,
        'Content-Length': String(fileStats.size),
      },
    },
  );
}

export function generationError(error: unknown) {
  console.error(error);
  return Response.json(
    {
      error: error instanceof Error ? error.message : 'Unable to process GTFS',
      success: false,
    },
    { status: 400 },
  );
}
