const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { createReadStream } = require('node:fs');
const { createServer } = require('node:http');
const { once } = require('node:events');
const path = require('node:path');
const { pipeline } = require('node:stream');
const { promisify } = require('node:util');

const run = promisify(execFile);
const edSignature = /^[A-Za-z0-9+/]{86}==$/;

async function prepareMacUpdate({ executable = process.execPath, file, update, launch = run }) {
  if (!edSignature.test(update.edSignature || '') || !/^\d+\.\d+\.\d+$/.test(update.version) ||
      !Number.isSafeInteger(update.size) || update.size < 1) throw new Error('Mac 更新包签名信息无效');

  const prefix = '/' + randomUUID();
  let origin;
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.headers.host !== '127.0.0.1:' + server.address().port) {
      response.writeHead(404).end();
      return;
    }
    if (request.url === prefix + '/appcast.xml') {
      response.writeHead(200, { 'Content-Type': 'application/rss+xml', 'Cache-Control': 'no-store' });
      response.end('<?xml version="1.0" encoding="UTF-8"?>' +
        '<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle"><channel>' +
        '<title>甄选未来</title><item><title>' + update.version + '</title><sparkle:version>' + update.version +
        '</sparkle:version><enclosure url="' + origin + prefix + '/update.dmg" type="application/octet-stream" length="' +
        update.size + '" sparkle:edSignature="' + update.edSignature + '" sparkle:installationType="application"/></item></channel></rss>');
    } else if (request.url === prefix + '/update.dmg') {
      response.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': update.size });
      pipeline(createReadStream(file), response, () => {});
    } else {
      response.writeHead(404).end();
    }
  });

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    origin = 'http://127.0.0.1:' + server.address().port;
    const bundle = path.resolve(path.dirname(executable), '../..');
    const helper = path.join(bundle, 'Contents', 'MacOS', 'zhenxuan-sparkle');
    await launch(helper, [bundle, origin + prefix + '/appcast.xml', update.version], { timeout: 180_000 });
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

module.exports = { prepareMacUpdate, edSignature };
