const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
if (process.platform !== 'win32') throw new Error('Windows-native Electron host probe only.');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pengtech-native-host-'));
const trace = path.join(directory, 'trace.json');
const env = { ...process.env, ELECTRON_ENABLE_LOGGING: '1', ELECTRON_ENABLE_STACK_DUMPING: '1', PENGTECH_NATIVE_TRACE: trace };
for (const key of Object.keys(env)) if (key.toUpperCase() === 'ELECTRON_RUN_AS_NODE' || key.toUpperCase() === 'ELECTRON_NO_ATTACH_CONSOLE') delete env[key];
const binary = require('electron');
console.log('Probing installed Electron host:', binary);
const child = spawn(binary, [path.join(__dirname, 'native-browser.cjs'), '--host-probe', directory, path.resolve(__dirname, '../dist/win-unpacked/resources/app.asar'), '1', 'http://127.0.0.1:12345'], { env, stdio: ['ignore','pipe','pipe'] });
let output = '';
for (const [stream, destination] of [[child.stdout,process.stdout],[child.stderr,process.stderr]]) stream.on('data', data => { destination.write(data); if (output.length < 4*1024*1024) output += data; });
const deadline = setTimeout(() => child.kill(), 30000);
child.on('error', error => { console.error(error); process.exitCode = 1; });
child.on('exit', code => {
  clearTimeout(deadline);
  console.log('Electron host exit:', code);
  console.log('Electron entry trace:', fs.existsSync(trace) ? fs.readFileSync(trace,'utf8') : 'entrypoint not reached');
  const completed = fs.existsSync(trace) ? JSON.parse(fs.readFileSync(trace, 'utf8')) : null;
  if (code !== 0 || completed?.stage !== 'host-ready') { console.error(output); process.exitCode = 1; }
  fs.rmSync(directory,{recursive:true,force:true,maxRetries:5,retryDelay:200});
});
