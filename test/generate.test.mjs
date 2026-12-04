import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { POST as upload } from '../src/app/api/generate/file/route.ts';
import { POST as fromUrl } from '../src/app/api/generate/url/route.ts';
import { fixture } from './helpers/fixture.mjs';

const header =
  'Source ID,Service ID,Block ID,Route ID,Route,Trip ID,Trip Short Name,Direction ID,Days,Departure Location,Arrival Location,Departure Time,Arrival Time,Trip Headsign,Stop Headsign,Is Deadhead';

async function zipFeed(t) {
  const data = await fixture(t);
  const feed = data.config.sources[0].schedule.path;
  const zipPath = join(data.root, 'feed.zip');
  async function zip() {
    execFileSync('zip', [
      '-q',
      '-j',
      zipPath,
      ...(await readdir(feed)).map((file) => join(feed, file)),
    ]);
    return readFile(zipPath);
  }
  return { ...data, feed, zip };
}

function fileRequest(bytes, options) {
  const form = new FormData();
  form.append('file', new File([bytes], 'my feed.zip'));
  if (options !== undefined) {
    form.append('options', JSON.stringify(options));
  }
  return new Request('http://localhost/api/generate/file', {
    method: 'POST',
    body: form,
  });
}

async function csv(response, date) {
  assert.equal(
    response.status,
    200,
    await (response.ok ? Promise.resolve('') : response.text()),
  );
  assert.equal(response.headers.get('Content-Type'), 'text/csv; charset=utf-8');
  assert.equal(
    response.headers.get('Content-Disposition'),
    `attachment; filename="blocks-${date}.csv"`,
  );
  const content = await response.text();
  assert.equal(
    Number(response.headers.get('Content-Length')),
    Buffer.byteLength(content),
  );
  assert.equal(content.trimEnd().split('\n')[0], header);
  return content
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
}

test('file endpoint exports v1 schema, weekdays, exceptions, deadheads and extended times', async (t) => {
  const { zip } = await zipFeed(t);
  const bytes = await zip();
  const rows = await csv(
    await upload(fileRequest(bytes, { export: { serviceDate: 20261110 } })),
    20261110,
  );
  assert.deepEqual(
    rows.map((row) => [row[0], row[1], row[5], row[11], row[12]]),
    [
      ['default', 's', 'd', '23:00:00', '23:30:00'],
      ['default', 's', 't', '24:50:00', '25:10:00'],
      ['default', 'added', 'added', '10:00:00', '10:30:00'],
    ],
  );
  const weekend = await csv(
    await upload(fileRequest(bytes, { export: { serviceDate: 20261114 } })),
    20261114,
  );
  assert.ok(weekend.some((row) => row[5] === 'weekend'));
  assert.ok(!weekend.some((row) => row[5] === 't'));
  const noService = await csv(
    await upload(fileRequest(bytes, { export: { serviceDate: 20270101 } })),
    20270101,
  );
  assert.deepEqual(noService, []);
});

test('URL endpoint imports a ZIP and honors source, deadhead and clock options', async (t) => {
  const { zip } = await zipFeed(t);
  const bytes = await zip();
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/zip' });
    response.end(bytes);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const response = await fromUrl(
    new Request('http://localhost/api/generate/url', {
      method: 'POST',
      body: JSON.stringify({
        url: `http://127.0.0.1:${server.address().port}/feed.zip`,
        options: {
          sources: [
            {
              sourceId: 'bus',
              schedule: {
                path: '/ignored',
                import: { validation: { onDuplicateKey: 'reject' } },
              },
            },
          ],
          export: {
            serviceDate: 20261110,
            deadheads: false,
            timeFormat: 'HH:mm:ss',
          },
        },
      }),
    }),
  );
  const rows = await csv(response, 20261110);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((row) => row[0] === 'bus' && row[15] === 'false'));
  assert.equal(rows.find((row) => row[5] === 't')[11], '00:50:00');
});

test('default date produces a matching numeric filename without client options', async (t) => {
  const { zip } = await zipFeed(t);
  const response = await upload(fileRequest(await zip()));
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get('Content-Disposition'),
    /blocks-\d{8}\.csv/,
  );
  await response.text();
});

test('invalid and legacy options return actionable errors and clean up temporary output', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { zip, feed } = await zipFeed(t);
  const bytes = await zip();
  for (const options of [
    null,
    [],
    { date: '20261110' },
    { export: { serviceDate: '20261110' } },
    { export: { serviceDate: 20260230 } },
    { export: { includeDeadheads: true } },
    { sources: [] },
  ]) {
    const response = await upload(fileRequest(bytes, options));
    assert.equal(response.status, 400);
    assert.ok((await response.json()).error);
  }
  await writeFile(
    join(feed, 'frequencies.txt'),
    'trip_id,start_time,end_time,headway_secs\nt,06:00:00,10:00:00,600\n',
  );
  const before = new Set(await readdir(tmpdir()));
  const response = await upload(
    fileRequest(await zip(), { export: { serviceDate: 20261110 } }),
  );
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Frequency-based trips/);
  const after = await readdir(tmpdir());
  assert.deepEqual(
    after.filter((name) => !before.has(name)),
    [],
  );
});

test('malformed requests are JSON 400 responses', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const body of ['{', 'null', '{}', '{"url":"file:///tmp/feed.zip"}']) {
    const response = await fromUrl(
      new Request('http://localhost', { method: 'POST', body }),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).success, false);
  }
  const form = new FormData();
  form.append('file', 'not a file');
  assert.equal(
    (
      await upload(
        new Request('http://localhost', { method: 'POST', body: form }),
      )
    ).status,
    400,
  );
});

test('duplicate-key import policy is passed through to v1', async (t) => {
  t.mock.method(console, 'error', () => {});
  const { zip, feed } = await zipFeed(t);
  const stops = await readFile(join(feed, 'stops.txt'), 'utf8');
  await writeFile(join(feed, 'stops.txt'), `${stops}a,Duplicate A,37,-122\n`);
  const bytes = await zip();
  const rejected = await upload(
    fileRequest(bytes, { export: { serviceDate: 20261110 } }),
  );
  assert.equal(rejected.status, 400);
  const rows = await csv(
    await upload(
      fileRequest(bytes, {
        sources: [
          {
            schedule: {
              import: { validation: { onDuplicateKey: 'keep-first' } },
            },
          },
        ],
        export: { serviceDate: 20261110 },
      }),
    ),
    20261110,
  );
  assert.equal(rows.find((row) => row[5] === 't')[9], 'North A');
});

test('missing times stay blank and untimed segments remain in CSV', async (t) => {
  const { zip, feed } = await zipFeed(t);
  const stops = await readFile(join(feed, 'stops.txt'), 'utf8');
  await writeFile(
    join(feed, 'stops.txt'),
    `${stops}middle,Middle Stop,37,-122\n`,
  );
  const times = await readFile(join(feed, 'stop_times.txt'), 'utf8');
  await writeFile(join(feed, 'stop_times.txt'), `${times}t,,,middle,15,\n`);
  const rows = await csv(
    await upload(
      fileRequest(await zip(), { export: { serviceDate: 20261110 } }),
    ),
    20261110,
  );
  assert.deepEqual(
    rows.filter((row) => row[5] === 't').map((row) => [row[11], row[12]]),
    [
      ['24:50:00', ''],
      ['', '25:10:00'],
    ],
  );
});

test('temporary files are cleaned up after consumption or cancellation even if analytics fails', async (t) => {
  const { generateBlocksResponse } = await import(
    '../src/lib/generate-blocks.ts'
  );
  const { mkdir, stat } = await import('node:fs/promises');
  const { setTimeout } = await import('node:timers/promises');
  const { feed, root } = await zipFeed(t);
  t.mock.method(console, 'error', () => {});
  for (const cancel of [false, true]) {
    const tempDir = join(root, cancel ? 'cancelled' : 'consumed');
    await mkdir(tempDir);
    const response = await generateBlocksResponse(
      { path: feed },
      { export: { serviceDate: 20261110 } },
      tempDir,
      async () => {
        throw new Error('analytics unavailable');
      },
    );
    if (cancel) {
      await response.body.cancel();
    } else {
      await response.text();
    }
    for (let attempt = 0; attempt < 100; attempt++) {
      const exists = await stat(tempDir).then(
        () => true,
        () => false,
      );
      if (!exists) {
        break;
      }
      await setTimeout(10);
    }
    await assert.rejects(stat(tempDir), { code: 'ENOENT' });
  }
});
