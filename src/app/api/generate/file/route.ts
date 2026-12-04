import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { track } from '@vercel/analytics/server';
import { temporaryDirectory } from 'tempy';
import {
  generateBlocksResponse,
  generationError,
  parseOptions,
} from '../../../../lib/generate-blocks.ts';

export const runtime = 'nodejs';
export const maxDuration = 300;

export const POST = async (request: Request) => {
  let tempDir: string | undefined;
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      throw new Error('No files received');
    }
    const rawOptions = formData.get('options');
    let value: unknown;
    if (rawOptions !== null && rawOptions !== '') {
      if (typeof rawOptions !== 'string') {
        throw new Error('Invalid options JSON');
      }
      try {
        value = JSON.parse(rawOptions);
      } catch {
        throw new Error('Invalid options JSON');
      }
    }
    const options = parseOptions(value);
    tempDir = temporaryDirectory();
    const gtfsPath = join(tempDir, 'feed.zip');
    await writeFile(gtfsPath, Buffer.from(await file.arrayBuffer()));
    return await generateBlocksResponse(
      { path: gtfsPath },
      options,
      tempDir,
      async () => {
        await track('GTFS Uploaded');
      },
    );
  } catch (error) {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
    return generationError(error);
  }
};
