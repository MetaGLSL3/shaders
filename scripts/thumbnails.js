const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'data', 'thumbs');

(async () => {
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage();
  await page.setContent('<canvas width="192" height="108"></canvas>');
  await page.addScriptTag({ path: path.join(root, 'assets/js/media.js') });
  await page.addScriptTag({ path: path.join(root, 'assets/js/runtime.js') });
  await page.evaluate(() => { window.runtime = new ShaderToyRuntime(document.querySelector('canvas')); });
  fs.mkdirSync(out, { recursive: true });
  const index = JSON.parse(fs.readFileSync(path.join(root, 'data/shaders.json')));
  let done = 0;
  for (const entry of index) {
    const target = path.join(out, `${entry.id}.jpg`);
    if (entry.unsupported || (!process.argv.includes('--force') && fs.existsSync(target))) continue;
    const { source } = JSON.parse(fs.readFileSync(path.join(root, 'data/shaders', `${entry.id}.json`)));
    const url = await page.evaluate((code) => {
      runtime.load({ common: '', passes: [{ name: 'Image', type: 'image', code, inputs: [] }] });
      runtime.pause();
      runtime.renderFrameAt(4, 240, 1 / 60);
      return runtime.canvas.toDataURL('image/jpeg', 0.75);
    }, source).catch((err) => { console.error(entry.id, err.message.split('\n')[0]); return null; });
    if (url) {
      fs.writeFileSync(target, Buffer.from(url.split(',')[1], 'base64'));
      done++;
    }
  }
  console.log(`Vignettes : ${done}`);
  await browser.close();
})();
