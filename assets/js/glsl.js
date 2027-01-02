(function (global) {
  const PASS_ORDER = ['Buffer A', 'Buffer B', 'Buffer C', 'Buffer D', 'Cube A', 'Volume A', 'Image', 'Sound'];
  const OUTPUT_LETTERS = { '4dXGR8': 'A', 'XsXGR8': 'B', '4sXGR8': 'C', 'XdfGR8': 'D' };

  function stripComments(source) {
    return String(source)
      .replace(/\r\n?/g, '\n')
      .replace(/\/\/(?:[^\n]*\\\n)*[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (m) => {
        if (m[1] === '/') return '';
        const lines = m.split('\n').length - 1;
        return lines ? '\n'.repeat(lines) : ' ';
      })
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function hashText(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }

  function parseInput(input) {
    const sampler = input.sampler || {};
    return {
      channel: Number(input.channel),
      kind: input.ctype || input.type || 'texture',
      id: String(input.id),
      filter: sampler.filter || 'linear',
      wrap: sampler.wrap || 'clamp',
      vflip: String(sampler.vflip) === 'true'
    };
  }

  function parseShader(raw) {
    const data = raw.Shader || raw;
    if (!data || !Array.isArray(data.renderpass)) throw new Error('Ukjent Shadertoy-format (feltet «renderpass» mangler).');

    const info = data.info || {};
    let skipped = false;
    const passes = [];
    let common = '';
    let buffers = 0;

    for (const pass of data.renderpass) {
      const code = stripComments(pass.code || '');
      if (pass.type === 'common') {
        common += (common ? '\n' : '') + code;
        continue;
      }
      if (!['image', 'buffer', 'cubemap', 'volume', 'sound'].includes(pass.type)) continue;
      const outputId = pass.outputs && pass.outputs[0] ? String(pass.outputs[0].id) : '';
      let name = 'Image';
      if (pass.type === 'buffer') {
        const letter = OUTPUT_LETTERS[outputId]
          || (/([A-D])\s*$/.exec(pass.name || '') || [])[1]
          || 'ABCD'[buffers];
        buffers++;
        name = `Buffer ${letter}`;
      } else if (pass.type === 'cubemap') {
        name = 'Cube A';
      } else if (pass.type === 'volume') {
        name = 'Volume A';
      } else if (pass.type === 'sound') {
        name = 'Sound';
      }
      passes.push({ name, type: pass.type, code, outputId, inputs: (pass.inputs || []).map(parseInput) });
    }

    if (!passes.some(p => p.type === 'image')) throw new Error('Filen har ingen Image-passering.');
    const outputTypes = new Map(passes.filter(p => p.outputId).map(p => [p.outputId, p.type]));
    for (const pass of passes) {
      for (const input of pass.inputs) {
        if (outputTypes.has(input.id)) input.kind = outputTypes.get(input.id);
      }
    }
    passes.sort((a, b) => PASS_ORDER.indexOf(a.name) - PASS_ORDER.indexOf(b.name));

    const key = info.id || hashText(common + passes.map(p => p.code).join('\n'));
    return {
      id: `imp-${String(key).replace(/[^\w-]/g, '')}`,
      title: String(info.name || 'Uten navn'),
      author: String(info.username || ''),
      description: String(info.description || ''),
      common,
      passes,
      skipped,
      imported: true,
      createdAt: Date.now()
    };
  }

  function parseShadertoyFile(text) {
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    const list = Array.isArray(data) ? data : Array.isArray(data.shaders) ? data.shaders : [data];
    return list.map(parseShader);
  }

  const api = { stripComments, parseShadertoyFile, hashText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Glsl = api;
})(typeof window !== 'undefined' ? window : globalThis);
