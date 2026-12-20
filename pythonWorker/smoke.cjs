const { spawn, execFileSync } = require('node:child_process');
const readline = require('node:readline');

const [executable, deno] = process.argv.slice(2);
if (!executable || !deno) throw new Error('Expected worker and Deno paths.');
execFileSync(deno, ['--version'], { stdio: 'pipe', timeout: 30000 });
const child = spawn(executable, [], { stdio: 'pipe', windowsHide: true });
const timer = setTimeout(() => {
  child.kill();
  throw new Error('Packaged music worker did not respond.');
}, 60000);
let messages = 0;
let stderr = '';
child.stderr.on('data', (data) => {
  stderr += data;
});
child.on('error', (error) => {
  clearTimeout(timer);
  throw error;
});
readline.createInterface({ input: child.stdout }).on('line', (line) => {
  const message = JSON.parse(line);
  if (messages === 0 && (message.type !== 'ready' || message.version !== 1))
    throw new Error('Invalid worker handshake.');
  if (
    messages > 0 &&
    (message.type !== 'error' || message.id !== String(messages))
  )
    throw new Error('Invalid worker response.');
  messages++;
  if (messages < 3)
    child.stdin.write(
      JSON.stringify({ type: 'invalid', id: String(messages) }) + '\n',
    );
  else child.stdin.end(JSON.stringify({ type: 'shutdown' }) + '\n');
});
child.on('close', (code) => {
  clearTimeout(timer);
  if (code !== 0 || messages !== 3)
    throw new Error(`Packaged worker failed (${code}): ${stderr}`);
  console.log('Packaged worker and Deno passed the smoke test.');
});
