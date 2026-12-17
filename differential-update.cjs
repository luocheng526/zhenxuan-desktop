const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const { MAX_DOWNLOAD, MAX_BLOCKMAP } = require('./update-policy.cjs');
const { consumeAsset, openPartial, retryTransfer, transferAsset, TransferInterrupted, writeAt } = require('./update-transfer.cjs');

function parseBlockMap(bytes, fileSize) {
  const map = JSON.parse(gunzipSync(bytes, { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8'));
  const file = map.files?.[0];
  if (map.version !== '2' || map.files.length !== 1 || file?.offset !== 0 ||
      !Array.isArray(file.sizes) || !Array.isArray(file.checksums) ||
      file.sizes.length !== file.checksums.length) throw new Error('Unsupported update block map');
  let offset = 0;
  const blocks = file.sizes.map((size, index) => {
    const hash = file.checksums[index];
    if (!Number.isSafeInteger(size) || size < 1 || size > fileSize - offset ||
        typeof hash !== 'string' || !/^[A-Za-z0-9+/]{24}$/.test(hash)) {
      throw new Error('Invalid update block map');
    }
    const block = { offset, size, hash };
    offset += size;
    return block;
  });
  if (offset !== fileSize) throw new Error('Update block map did not cover the package');
  return blocks;
}

function differentialPlan(base, target, maxGap = 64 * 1024) {
  const reusable = new Map(base.map(block => [block.hash + ':' + block.size, block.offset]));
  const steps = [];
  let downloadBytes = 0;
  let requestCount = 0;
  let lastRemoteIndex = -1;
  for (const block of target) {
    const baseOffset = reusable.get(block.hash + ':' + block.size);
    const remote = baseOffset === undefined;
    const offset = remote ? block.offset : baseOffset;
    const previous = steps.at(-1);
    const lastRemote = steps[lastRemoteIndex];
    const gap = lastRemote ? block.offset - lastRemote.offset - lastRemote.size : Infinity;
    if (remote && lastRemote && gap <= maxGap) {
      // One nearby range costs one round trip, even when a few local blocks
      // between its changed blocks could have been copied from disk.
      steps.length = lastRemoteIndex + 1;
      lastRemote.size += gap + block.size;
      downloadBytes += gap;
    } else if (previous?.remote === remote && previous.offset + previous.size === offset) {
      previous.size += block.size;
    } else {
      steps.push({ remote, offset, size: block.size });
      if (remote) {
        lastRemoteIndex = steps.length - 1;
        requestCount++;
      }
    }
    if (remote) downloadBytes += block.size;
  }
  return { steps, downloadBytes, requestCount };
}

function fetchBlockMap(fetchAsset, url, expected, signal, onRetry) {
  return retryTransfer(() => consumeAsset(fetchAsset, url, { signal }, async (response, next) => {
    if (!response.ok || !response.body) throw new Error('Update block map unavailable');
    const chunks = [];
    let length = 0;
    for (;;) {
      const { done, value } = await next();
      if (done) break;
      length += value.byteLength;
      if (length > (expected?.size ?? MAX_BLOCKMAP)) throw new Error('Update block map too large');
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks, length);
    if (expected && length < expected.size) throw new TransferInterrupted('Update block map interrupted');
    if (expected && createHash('sha256').update(bytes).digest('hex') !== expected.sha256) {
      throw new Error('Update block map failed verification');
    }
    return bytes;
  }), signal, onRetry);
}

async function assembleUpdate({ baseFile, baseUrl, update, destination, fetchAsset, signal, onProgress, onRetry }) {
  const base = await fs.open(baseFile, 'r');
  try {
    const { size } = await base.stat();
    if (size < 1024 || size > MAX_DOWNLOAD) return false;
    const requests = new AbortController();
    const mapsSignal = AbortSignal.any([signal, requests.signal]);
    let oldMap, newMap;
    try {
      [oldMap, newMap] = await Promise.all([
        fetchBlockMap(fetchAsset, baseUrl + '.blockmap', null, mapsSignal, onRetry),
        fetchBlockMap(fetchAsset, update.url + '.blockmap', update.blockMap, mapsSignal, onRetry),
      ]);
    } finally {
      requests.abort();
    }
    const plan = differentialPlan(parseBlockMap(oldMap, size), parseBlockMap(newMap, update.size));
    if (plan.requestCount > 48 || plan.downloadBytes + oldMap.length + newMap.length >= update.size * 0.65) return false;
    const output = await openPartial(destination);
    try {
      let { size: complete } = await output.stat();
      if (complete > update.size) {
        await output.truncate(0);
        complete = 0;
      }
      onProgress(complete);
      let position = 0;
      const buffer = Buffer.allocUnsafe(256 * 1024);
      for (const step of plan.steps) {
        signal.throwIfAborted();
        const end = step.offset + step.size - 1;
        const start = step.offset + Math.max(0, complete - position);
        position += step.size;
        if (position <= complete) continue;
        if (step.remote) {
          await transferAsset({
            fetchAsset, url: update.url, file: output, start, end, total: update.size,
            destination: complete, signal, onProgress, onRetry,
          });
          complete = position;
        } else {
          for (let cursor = start; cursor <= end;) {
            signal.throwIfAborted();
            const { bytesRead } = await base.read(buffer, 0, Math.min(buffer.length, end - cursor + 1), cursor);
            if (!bytesRead) throw new Error('Previous update package ended early');
            await writeAt(output, buffer.subarray(0, bytesRead), complete);
            cursor += bytesRead;
            complete += bytesRead;
            onProgress(complete);
          }
        }
      }
    } finally {
      await output.close();
    }
    return true;
  } finally {
    await base.close();
  }
}

module.exports = { assembleUpdate, differentialPlan, parseBlockMap };
