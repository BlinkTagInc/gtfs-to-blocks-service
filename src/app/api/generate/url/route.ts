import { rm } from 'node:fs/promises';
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
    const body = await request.json();
    if (!body || typeof body.url !== 'string' || !body.url.trim()) {
      throw new Error('Missing URL');
    }
    const url = new URL(body.url);
    if (!['http:', 'https:'].includes(url.protocol)) {
      throw new Error('GTFS URL must use HTTP or HTTPS');
    }
    const options = parseOptions(body.options);
    tempDir = temporaryDirectory();
    return await generateBlocksResponse(
      { url: url.href },
      options,
      tempDir,
      async () => {
        await track('GTFS Uploaded', { url: url.href });
      },
    );
  } catch (error) {
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
    }
    return generationError(error);
  }
};
