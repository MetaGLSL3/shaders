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
    if (!process.argv.includes('--force') && fs.existsSync(target)) continue;
    const shader = JSON.parse(fs.readFileSync(path.join(root, 'data/shaders', `${entry.id}.json`)));
    const project = {
      common: shader.common || '',
      passes: shader.passes || [{ name: 'Image', type: 'image', code: shader.source, inputs: [] }]
    };
    let url = await page.evaluate((project) => {
      runtime.load(project);
      runtime.pause();
      runtime.renderFrameAt(4, 240, 1 / 60);
      return runtime.canvas.toDataURL('image/jpeg', 0.75);
    }, project).catch((err) => { console.error(entry.id, err.message.split('\n')[0]); return null; });
    if (!url) {
      url = await page.evaluate(() => {
        runtime.load({
          common: '',
          passes: [{
            name: 'Image',
            type: 'image',
            inputs: [],
            code: `void mainImage(out vec4 fragColor, in vec2 fragCoord) {
              vec2 uv = fragCoord / iResolution.xy;
              vec3 color = mix(vec3(0.08, 0.12, 0.22), vec3(0.35, 0.12, 0.28), uv.x);
              fragColor = vec4(color * (0.65 + 0.35 * uv.y), 1.0);
            }`
          }]
        });
        runtime.pause();
        runtime.renderFrameAt(4, 240, 1 / 60);
        return runtime.canvas.toDataURL('image/jpeg', 0.75);
      });
    }
    if (url) {
      fs.writeFileSync(target, Buffer.from(url.split(',')[1], 'base64'));
      done++;
    }
  }
  console.log(`Vignettes : ${done}`);
  await browser.close();
})();
