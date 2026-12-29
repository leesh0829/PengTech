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
    const trace = path.join(directory, `phase-${number}-trace.json`);
    const env = { ...process.env, ELECTRON_ENABLE_LOGGING: '1', ELECTRON_ENABLE_STACK_DUMPING: '1', PENGTECH_NATIVE_TRACE: trace };
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE' || key.toUpperCase() === 'ELECTRON_NO_ATTACH_CONSOLE') delete env[key];
    const child = spawn(require('electron'), [path.join(__dirname, 'native-browser.cjs'), directory, packaged, String(number), base], { env, stdio: ['ignore','pipe','pipe'] });
    let output = '';
    for (const [stream,destination] of [[child.stdout,process.stdout],[child.stderr,process.stderr]]) stream.on('data', data => { destination.write(data); if (output.length < 4*1024*1024) output += data; });
    const deadline = setTimeout(() => { child.kill(); reject(new Error('Owned synthetic Electron acceptance timed out.')); }, 70000);
    child.once('error', error => { clearTimeout(deadline); reject(error); });
    child.once('exit', code => {
      clearTimeout(deadline);
      const completed = fs.existsSync(trace) ? JSON.parse(fs.readFileSync(trace, 'utf8')) : null;
      if (code === 0 && completed?.stage === 'phase-complete' && completed.phase === String(number)) resolve();
      else { console.error('Native entry trace:', fs.existsSync(trace) ? fs.readFileSync(trace,'utf8') : 'entrypoint not reached'); console.error(output); reject(new Error(`Native browser acceptance phase ${number} exited ${code}`)); }
    });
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
