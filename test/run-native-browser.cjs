const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { spawn } = require('node:child_process');
if (process.platform !== 'win32') throw new Error('Native Windows Electron acceptance only; do not execute this entrypoint in WSL.');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pengtech-browser-native-'));
const packaged = path.resolve(__dirname, '../dist/win-unpacked/resources/app.asar');
if (!fs.existsSync(packaged)) throw new Error('Build the actual Windows application before native browser acceptance.');
const server = http.createServer((_request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end('<!doctype html><html><head><title>Synthetic widget</title></head><body style="background:#fff"><div id="pulse">72</div></body></html>');
});
function phase(number, base) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(require('electron'), [path.join(__dirname, 'native-browser.cjs'), directory, packaged, base, String(number)], { env, stdio: 'inherit' });
    const deadline = setTimeout(() => { child.kill(); reject(new Error('Owned synthetic Electron acceptance timed out.')); }, 70000);
    child.once('error', error => { clearTimeout(deadline); reject(error); });
    child.once('exit', code => { clearTimeout(deadline); code === 0 ? resolve() : reject(new Error(`Native browser acceptance phase ${number} exited ${code}`)); });
  });
}
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  await phase(1, base); await phase(2, base);
  console.log('PASS: packaged main/preloads, independent browser windows, editing/IPC/session isolation and restart persistence.');
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  server.close(); fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
