const { spawnSync } = require('node:child_process');
const path = require('node:path');

function invokeSigning(signArguments) {
  const result = spawnSync(
    path.join(
      process.env.SystemRoot,
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    ),
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(__dirname, 'Sign-Windows.ps1'),
      ...signArguments,
    ],
    { stdio: 'inherit', windowsHide: true },
  );
  if (result.error || result.status !== 0) {
    throw new Error('Windows signing or signer verification failed.');
  }
}

exports.sign = async function sign(configuration) {
  if (configuration.hash !== 'sha256') {
    throw new Error('Windows releases require SHA256-only signing.');
  }
  invokeSigning(['-FilePath', configuration.path]);
};

exports.afterSign = async function afterSign(context) {
  invokeSigning(['-DirectoryPath', context.appOutDir]);
};
