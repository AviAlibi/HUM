import { chromium } from '@playwright/test';
import { bee } from '@lucide/lab';
import { writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));

async function generateIcons() {
  const theme = await readFile(
    join(root, 'src/renderer/src/theme.css'),
    'utf8',
  );
  const license = await readFile(
    join(root, 'node_modules/@lucide/lab/LICENSE'),
    'utf8',
  );
  const color = (token) => {
    const match = theme.match(
      new RegExp(`--${token}:\\s*(#[\\da-f]{6});`, 'i'),
    );
    if (!match) throw new Error(`Missing icon color token: ${token}`);
    return match[1];
  };
  const paths = bee
    .map(([tag, attributes]) => {
      const serialized = Object.entries(attributes)
        .filter(([name]) => name !== 'key')
        .map(
          ([name, value]) =>
            `${name}="${String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`,
        )
        .join(' ');
      return `<${tag} ${serialized}/>`;
    })
    .join('\n');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 64 64">
  <!-- ${license.split('\n---')[0]} -->
  <rect width="64" height="64" rx="14" fill="${color('surface')}"/>
  <g transform="translate(8 8) scale(2)" fill="none" stroke="${color('accent')}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</g>
</svg>
`;
  const traySvg = (size, stroke) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  const browser = await chromium.launch({
    channel: process.platform === 'darwin' ? 'chrome' : 'msedge',
  });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const render = async (markup, size) => {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${markup}`,
      );
      return page.locator('svg').screenshot({ omitBackground: true });
    };
    const png = await render(svg, 256);
    // A zero width/height in the ICO directory denotes a 256px PNG entry.
    const directory = Buffer.alloc(22);
    directory.writeUInt16LE(1, 2);
    directory.writeUInt16LE(1, 4);
    directory.writeUInt16LE(1, 10);
    directory.writeUInt16LE(32, 12);
    directory.writeUInt32LE(png.length, 14);
    directory.writeUInt32LE(22, 18);
    const tray = await render(traySvg(32, color('accent')), 32);
    const mac = await render(svg, 1024);
    const template = await render(traySvg(16, '#000000'), 16);
    const templateRetina = await render(traySvg(32, '#000000'), 32);
    await Promise.all([
      writeFile(join(root, 'resources/hum.svg'), svg),
      writeFile(join(root, 'resources/hum.png'), png),
      writeFile(
        join(root, 'resources/hum.ico'),
        Buffer.concat([directory, png]),
      ),
      writeFile(join(root, 'resources/hum-tray.png'), tray),
      writeFile(join(root, 'resources/hum-mac.png'), mac),
      writeFile(join(root, 'resources/hum-trayTemplate.png'), template),
      writeFile(
        join(root, 'resources/hum-trayTemplate@2x.png'),
        templateRetina,
      ),
      writeFile(join(root, 'resources/lucide-license.txt'), license),
    ]);
  } finally {
    await browser.close();
  }
}

await generateIcons();
