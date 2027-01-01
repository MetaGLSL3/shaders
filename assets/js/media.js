(function (global) {
  function lattice(x, y, seed) {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  }

  function fbm(u, v, frequency, seed) {
    let sum = 0;
    let amplitude = 0.5;
    for (let octave = 0, f = frequency; octave < 6; octave++, f *= 2, amplitude *= 0.5) {
      const x = u * f;
      const y = v * f;
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const sx = (x - xi) * (x - xi) * (3 - 2 * (x - xi));
      const sy = (y - yi) * (y - yi) * (3 - 2 * (y - yi));
      const at = (i, j) => lattice((xi + i) % f, (yi + j) % f, seed + octave);
      const low = at(0, 0) + (at(1, 0) - at(0, 0)) * sx;
      const high = at(0, 1) + (at(1, 1) - at(0, 1)) * sx;
      sum += (low + (high - low) * sy) * amplitude;
    }
    return sum / 0.984375;
  }

  const clamp = (value) => Math.max(0, Math.min(255, value));

  function image(size, colorAt) {
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [r, g, b] = colorAt(x / size, y / size);
        data.set([clamp(r * 255), clamp(g * 255), clamp(b * 255), 255], (y * size + x) * 4);
      }
    }
    return data;
  }

  function rock(size) {
    return image(size, (u, v) => {
      const base = fbm(u, v, 4, 11);
      const grain = fbm(u, v, 32, 23);
      const crack = 1 - Math.abs(fbm(u, v, 8, 37) * 2 - 1);
      const light = base * 0.9 + grain * 0.35 - Math.pow(crack, 8) * 0.25;
      return [light * 1.02, light * 0.92, light * 0.82];
    });
  }

  function clouds(size) {
    return image(size, (u, v) => [0, 1, 2].map(channel => (fbm(u, v, 4, 51 + channel * 7) - 0.5) * 1.6 + 0.5));
  }

  function environment(size) {
    const faces = [
      (s, t) => [1, -t, -s], (s, t) => [-1, -t, s], (s, t) => [s, 1, t],
      (s, t) => [s, -1, -t], (s, t) => [s, -t, 1], (s, t) => [-s, -t, -1]
    ];
    return faces.map(direction => image(size, (u, v) => {
      const [x, y, z] = direction(u * 2 - 1 + 1 / size, v * 2 - 1 + 1 / size);
      const length = Math.hypot(x, y, z);
      const height = y / length;
      const around = Math.atan2(z, x) / (Math.PI * 2) + 0.5;
      const sun = Math.pow(Math.max(0, (x * 0.5 + y * 0.6 - z * 0.62) / length), 40);
      const band = Math.pow(Math.max(0, Math.sin(around * Math.PI * 10)), 12) * Math.max(0, 1 - Math.abs(height - 0.15) * 3);
      const sky = height > 0
        ? [0.55 - height * 0.4, 0.6 - height * 0.3, 0.72 - height * 0.12]
        : [0.24 + height * 0.16, 0.2 + height * 0.13, 0.18 + height * 0.11];
      return [sky[0] + sun + band * 0.5, sky[1] + sun * 0.9 + band * 0.4, sky[2] + sun * 0.7 + band * 0.3];
    }));
  }

  function font() {
    const cell = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = cell * 16;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#000';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#fff';
    context.font = '600 52px Consolas, "DejaVu Sans Mono", Menlo, monospace';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (let code = 32; code < 127; code++) {
      context.fillText(String.fromCharCode(code), (code % 16 + 0.5) * cell, (Math.floor(code / 16) + 0.53) * cell);
    }
    return canvas;
  }

  function signal(time, target) {
    const beat = time * 2;
    const kick = Math.exp(-(beat % 1) * 5);
    const snare = Math.exp(-((beat + 1) % 2) * 6);
    const hat = Math.exp(-((beat * 2) % 1) * 7);
    for (let i = 0; i < 512; i++) {
      const x = i / 512;
      const ripple = 0.75 + 0.25 * Math.sin(i * 0.37 + time * 9) * Math.sin(i * 0.11 - time * 5);
      const level = (0.25 * Math.exp(-x * 2) + kick * Math.exp(-x * 14) + snare * 0.6 * Math.exp(-Math.pow((x - 0.25) * 6, 2)) + hat * 0.45 * Math.exp(-Math.pow((x - 0.7) * 5, 2))) * ripple;
      target[i] = clamp(level * 255);
      target[512 + i] = clamp(128 + Math.sin(x * 40 + time * 12) * 70 * kick + Math.sin(x * 170 - time * 31) * 30 * hat);
    }
  }

  global.ShaderMedia = { rock, clouds, environment, font, signal };
})(window);
