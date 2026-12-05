const { build } = require('../package.json');

if (!process.env.HUM_RELEASE_OUTPUT || !process.env.CODE_SIGNING_THUMBPRINT) {
  throw new Error('Use scripts/Release-Windows.ps1 to build signed releases.');
}

module.exports = {
  ...build,
  directories: { ...build.directories, output: process.env.HUM_RELEASE_OUTPUT },
  forceCodeSigning: true,
  updateManifest: false,
  afterSign: require('./windows-sign.cjs').afterSign,
  win: {
    ...build.win,
    sign: {
      type: 'signtool',
      signingHashAlgorithms: ['sha256'],
      sign: require.resolve('./windows-sign.cjs'),
    },
  },
};
