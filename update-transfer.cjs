const fs = require('node:fs/promises');
const { setTimeout: delay } = require('node:timers/promises');

class TransferInterrupted extends Error {}
class InvalidTransfer extends Error {}
class UnexpectedAssetResponse extends InvalidTransfer {}
class RangeIgnored extends InvalidTransfer {}

async function retryTransfer(operation, signal, onRetry = () => {}) {
  const waits = [400, 1000, 2300];
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await operation();
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof TransferInterrupted) || attempt >= waits.length) throw error;
      onRetry();
      await delay(waits[attempt], undefined, { signal });
    }
  }
}

async function consumeAsset(fetchAsset, url, { signal, headers }, consume) {
  const request = new AbortController();
  const requestSignal = AbortSignal.any([signal, request.signal]);
  let reader;

  async function waitForNetwork(operation, timeout) {
    const timer = setTimeout(() => request.abort(), timeout);
    timer.unref();
    try {
      return await operation();
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof InvalidTransfer) throw error;
      throw new TransferInterrupted('更新下载连接中断', { cause: error });
    } finally {
      clearTimeout(timer);
    }
  }

  try {
    const response = await waitForNetwork(() => fetchAsset(url, { signal: requestSignal, headers }), 20_000);
    if ([408, 425, 429].includes(response.status) || response.status >= 500) {
      throw new TransferInterrupted('更新下载服务暂时不可用');
    }
    reader = response.body?.getReader();
    const next = () => waitForNetwork(() => reader.read(), 30_000);
    return await consume(response, next);
  } finally {
    request.abort();
    await reader?.cancel().catch(() => {});
  }
}

async function openPartial(filename) {
  try {
    return await fs.open(filename, 'r+');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return fs.open(filename, 'wx+');
  }
}

async function writeAt(file, chunk, position) {
  let written = 0;
  while (written < chunk.length) {
    const { bytesWritten } = await file.write(chunk, written, chunk.length - written, position + written);
    if (!bytesWritten) throw new Error('更新包写入失败');
    written += bytesWritten;
  }
}

// start/end refer to the remote asset, destination to the local partial file.
// Each completed write advances both positions so a retry requests only the tail.
async function transferAsset({
  fetchAsset, url, file, start, end, total, destination, signal, onProgress, onRetry, full = false,
}) {
  let offset = start;
  await retryTransfer(async () => {
    while (offset <= end) {
      const ranged = !full || offset !== 0;
      const headers = ranged ? { Range: 'bytes=' + offset + '-' + end } : undefined;
      await consumeAsset(fetchAsset, url, { signal, headers }, async (response, next) => {
        if (ranged && response.status === 416) throw new RangeIgnored('下载服务器不支持继续此下载');
        const type = response.headers.get('content-type') || '';
        if (!response.body || /^(?:text\/|application\/(?:json|xml)\b)/i.test(type)) {
          throw new UnexpectedAssetResponse('更新下载服务返回了无效的安装包数据');
        }
        if (ranged && response.status === 200) throw new RangeIgnored('下载服务器不支持继续此下载');
        let responseEnd = end;
        if (response.status === 206) {
          const range = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('content-range') || '');
          if (!range || Number(range[1]) !== offset || Number(range[3]) !== total ||
              Number(range[2]) < offset || Number(range[2]) > end) {
            throw new UnexpectedAssetResponse('更新下载服务返回了错误的字节范围');
          }
          responseEnd = Number(range[2]);
        } else if (response.status !== 200 || ranged) {
          throw new UnexpectedAssetResponse('更新下载服务返回了无效的安装包数据');
        }
        const length = response.headers.get('content-length');
        if (length !== null && Number(length) > responseEnd - offset + 1) {
          throw new UnexpectedAssetResponse('更新下载服务返回了错误的安装包长度');
        }
        for (;;) {
          const { done, value } = await next();
          if (done) break;
          signal.throwIfAborted();
          if (value.length > responseEnd - offset + 1) throw new InvalidTransfer('更新包大小校验失败，请重新下载');
          await writeAt(file, value, destination + offset - start);
          offset += value.length;
          onProgress(destination + offset - start);
        }
        if (offset <= responseEnd) throw new TransferInterrupted('更新下载提前结束');
      });
    }
  }, signal, onRetry);
}

async function downloadFull({ fetchAsset, update, destination, signal, onProgress, onRetry }) {
  const file = await openPartial(destination);
  try {
    let { size } = await file.stat();
    if (size > update.size) {
      await file.truncate(0);
      size = 0;
    }
    async function download(offset) {
      onProgress(offset);
      await transferAsset({
        fetchAsset, url: update.url, file, start: offset, end: update.size - 1, total: update.size,
        destination: offset, signal, onProgress, onRetry, full: true,
      });
    }
    try {
      await download(size);
    } catch (error) {
      if (!(error instanceof RangeIgnored)) throw error;
      await file.truncate(0);
      await download(0);
    }
  } finally {
    await file.close();
  }
}

module.exports = { consumeAsset, downloadFull, InvalidTransfer, openPartial, retryTransfer, transferAsset, TransferInterrupted, UnexpectedAssetResponse, writeAt };
