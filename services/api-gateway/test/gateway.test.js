import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

let authUpstream;
let uploadUpstream;
let gatewayServer;
let gatewayUrl;
let authPort;
let uploadPort;

const authRequests = [];
const uploadRequests = [];

before(async () => {
  authUpstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      authRequests.push({ method: req.method, url: req.url, requestId: req.headers['x-request-id'] });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url === '/health' ? { status: 'ok' } : { service: 'auth', path: req.url }));
    });
  });
  uploadUpstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      uploadRequests.push({
        method: req.method,
        url: req.url,
        requestId: req.headers['x-request-id'],
        contentType: req.headers['content-type'],
        body,
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url === '/health' ? { status: 'ok' } : {
        service: 'upload',
        path: req.url,
        bodyLength: body.length,
        contentType: req.headers['content-type'],
      }));
    });
  });

  authPort = await listen(authUpstream);
  uploadPort = await listen(uploadUpstream);
  process.env.AUTH_SERVICE_URL = `http://127.0.0.1:${authPort}`;
  process.env.UPLOAD_SERVICE_URL = `http://127.0.0.1:${uploadPort}`;
  process.env.CORS_ORIGINS = 'http://localhost:3000';

  const { default: app } = await import('../src/app.js');
  gatewayServer = http.createServer(app);
  const port = await listen(gatewayServer);
  gatewayUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  if (gatewayServer) await close(gatewayServer);
  if (authUpstream) await close(authUpstream);
  if (uploadUpstream) await close(uploadUpstream);
});

describe('API Gateway routing', () => {
  it('routes authentication endpoints to auth-service without changing the public path', async () => {
    const response = await fetch(`${gatewayUrl}/api/auth/get-me`, {
      headers: { Authorization: 'Bearer test-token' },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.service, 'auth');
    assert.equal(body.path, '/api/auth/get-me');
    assert.ok(authRequests[0].requestId);
  });

  it('streams upload request bodies to upload-service without parsing multipart data', async () => {
    const boundary = '----gateway-test-boundary';
    const body = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="sample.csv"\r\nContent-Type: text/csv\r\n\r\na,b\r\n1,2\r\n--${boundary}--\r\n`
    );
    const response = await fetch(`${gatewayUrl}/api/imports`, {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body,
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.service, 'upload');
    assert.equal(result.path, '/api/imports');
    assert.equal(result.bodyLength, body.length);
    assert.equal(uploadRequests[0].body.toString(), body.toString());
  });

  it('returns aggregated health for both downstream services', async () => {
    const response = await fetch(`${gatewayUrl}/health`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, 'ok');
    assert.equal(body.services.auth.status, 'up');
    assert.equal(body.services.upload.status, 'up');
  });

  it('does not proxy unknown paths', async () => {
    const response = await fetch(`${gatewayUrl}/unknown`);
    assert.equal(response.status, 404);
  });
});
