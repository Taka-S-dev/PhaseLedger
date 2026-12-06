// Use Tauri's built-in static dev server and file watcher.
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== '--data')) {
  console.error('Usage: npm run dev -- [--data path/to/data.json]');
  process.exit(1);
}
const releaseData = path.join(root, 'src-tauri/target/release/phaseledger-data.json');
const data = args.length ? path.resolve(args[1]) : fs.existsSync(releaseData) ? releaseData : path.join(root, 'phaseledger-data.json');
console.log(`Development mode — data: ${data}`);
console.log('UI files reload automatically. Rust changes rebuild and restart the app.');
const cli = require.resolve('@tauri-apps/cli/tauri.js');
const child = spawn(process.execPath, [cli, 'dev', '--config', path.join(root, 'src-tauri/tauri.dev.conf.json'), '--', '--', '--data', data], {
  cwd: root, stdio: 'inherit', windowsHide: true
});
child.on('error', err => { console.error(err.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });
