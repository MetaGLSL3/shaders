(function (global) {
  const VERTEX_SRC = `#version 300 es
in vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }
`;

  const FOOTER = `
void main() {
  vec4 color = vec4(0.0, 0.0, 0.0, 1.0);
  mainImage(color, gl_FragCoord.xy);
  shadertoyFragColor = color;
}
`;

  function samplerType(kind) {
    if (kind === 'cubemap') return 'samplerCube';
    if (kind === 'volume') return 'sampler3D';
    return 'sampler2D';
  }

  function header(inputs) {
    const channels = [0, 1, 2, 3].map(i => {
      const input = inputs.find(x => x.channel === i);
      return `uniform ${samplerType(input && input.kind)} iChannel${i};`;
    }).join('\n');
    return `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
precision highp samplerCube;
#define HW_PERFORMANCE 1
out vec4 shadertoyFragColor;
uniform vec3 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform float iFrameRate;
uniform int iFrame;
uniform vec4 iMouse;
uniform vec4 iDate;
uniform float iSampleRate;
uniform float iChannelTime[4];
uniform vec3 iChannelResolution[4];
${channels}
`;
  }

  const BUILTIN_UNIFORM = /^[ \t]*uniform\s+(?:(?:highp|mediump|lowp)\s+)?\w+\s+i(?:Resolution|Time|TimeDelta|FrameRate|Frame|Mouse|Date|SampleRate)\s*;/gm;

  function noise(length) {
    const data = new Uint8Array(length);
    let seed = 1;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
      data[i] = seed >>> 24;
    }
    return data;
  }

  class ShaderToyRuntime {
    constructor(canvas) {
      this.canvas = canvas;
      const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('WebGL2 er ikke tilgjengelig i denne nettleseren.');
      this.gl = gl;
      this.floatColor = !!gl.getExtension('EXT_color_buffer_float');
      this.floatLinear = !!gl.getExtension('OES_texture_float_linear');
      this.passes = [];
      this.playing = false;
      this.visible = true;
      this.rafId = null;
      this.elapsed = 0;
      this.frame = 0;
      this.lastTime = 0;
      this.mouse = [0, 0, 0, 0];
      this.keys = new Uint8Array(256 * 3);
      this.afterFrame = null;
      this.onStats = null;
      this.audio = null;
      this._fpsTime = 0;
      this._fpsFrames = 0;

      this.quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

      this._setupMedia();
      this._bindInput();

      new IntersectionObserver(([entry]) => { this.visible = entry.isIntersecting; }).observe(canvas);
    }

    _texture(target, init) {
      const gl = this.gl;
      const texture = gl.createTexture();
      gl.bindTexture(target, texture);
      init(gl);
      return texture;
    }

    _image(size, data) {
      const gl = this.gl;
      return this._texture(gl.TEXTURE_2D, () => {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
        gl.generateMipmap(gl.TEXTURE_2D);
      });
    }

    _generated(kind) {
      const gl = this.gl;
      if (!this.media[kind]) {
        gl.activeTexture(gl.TEXTURE0);
        if (kind === 'cubemap') {
          this.media[kind] = this._texture(gl.TEXTURE_CUBE_MAP, () => {
            ShaderMedia.environment(128).forEach((face, i) => {
              gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, 0, gl.RGBA8, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, face);
            });
            gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
          });
        } else if (kind === 'font') {
          this.media[kind] = this._texture(gl.TEXTURE_2D, () => {
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ShaderMedia.font());
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.generateMipmap(gl.TEXTURE_2D);
          });
        } else {
          this.media[kind] = this._image(512, ShaderMedia[kind](512));
        }
      }
      return this.media[kind];
    }

    _setupMedia() {
      const gl = this.gl;
      this.media = {};
      this.keyboardTexture = this._texture(gl.TEXTURE_2D, () => {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 3, 0, gl.RED, gl.UNSIGNED_BYTE, this.keys);
      });
      this.audioData = new Uint8Array(512 * 2);
      this.audioTexture = this._texture(gl.TEXTURE_2D, () => {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 512, 2, 0, gl.RED, gl.UNSIGNED_BYTE, this.audioData);
      });
      this.noise2d = this._texture(gl.TEXTURE_2D, () => {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise(256 * 256 * 4));
        gl.generateMipmap(gl.TEXTURE_2D);
      });
      this.noise3d = this._texture(gl.TEXTURE_3D, () => {
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 32, 32, 32, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise(32 * 32 * 32 * 4));
        gl.generateMipmap(gl.TEXTURE_3D);
      });
    }

    _bindInput() {
      const canvas = this.canvas;
      let down = false;
      const position = (e) => {
        const rect = canvas.getBoundingClientRect();
        return [
          ((e.clientX - rect.left) / rect.width) * canvas.width,
          canvas.height - ((e.clientY - rect.top) / rect.height) * canvas.height
        ];
      };
      canvas.tabIndex = 0;
      canvas.addEventListener('pointerdown', (e) => {
        down = true;
        canvas.setPointerCapture(e.pointerId);
        canvas.focus({ preventScroll: true });
        const [x, y] = position(e);
        this.mouse = [x, y, x, y];
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!down) return;
        const [x, y] = position(e);
        this.mouse[0] = x;
        this.mouse[1] = y;
      });
      const release = () => {
        down = false;
        this.mouse[2] = -Math.abs(this.mouse[2]);
        this.mouse[3] = -Math.abs(this.mouse[3]);
      };
      canvas.addEventListener('pointerup', release);
      canvas.addEventListener('pointercancel', release);
      canvas.addEventListener('keydown', (e) => {
        const code = e.keyCode & 255;
        if (code === 9) return;
        e.preventDefault();
        if (this.keys[code]) return;
        this.keys[code] = 255;
        this.keys[256 + code] = 255;
        this.keys[512 + code] ^= 255;
      });
      canvas.addEventListener('keyup', (e) => { this.keys[e.keyCode & 255] = 0; });
      canvas.addEventListener('blur', () => { this.keys.fill(0, 0, 256); });
    }

    async setAudio(file) {
      if (this.audio) {
        this.audio.element.pause();
        URL.revokeObjectURL(this.audio.element.src);
        this.audio.context.close();
        this.audio = null;
      }
      if (!file) return;
      const context = new AudioContext();
      const element = new Audio(URL.createObjectURL(file));
      element.loop = true;
      const source = context.createMediaElementSource(element);
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      analyser.connect(context.destination);
      this.audio = { context, element, analyser, spectrum: new Uint8Array(1024), wave: new Uint8Array(1024) };
      if (this.playing) await element.play();
    }

    _compile(type, source, label) {
      const gl = this.gl;
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(shader);
        gl.deleteShader(shader);
        throw new Error(`Kompileringsfeil (${label}):\n${log || '(tom logg)'}`);
      }
      return shader;
    }

    _program(code, common, inputs, label) {
      const gl = this.gl;
      const vertex = this._compile(gl.VERTEX_SHADER, VERTEX_SRC, label);
      const head = header(inputs) + (common ? common + '\n' : '');
      let fragment;
      try {
        fragment = this._compile(gl.FRAGMENT_SHADER, `${head}#line 1\n${code.replace(BUILTIN_UNIFORM, '')}\n${FOOTER}`, label);
      } catch (err) {
        gl.deleteShader(vertex);
        throw err;
      }
      const program = gl.createProgram();
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.bindAttribLocation(program, 0, 'aPosition');
      gl.linkProgram(program);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(program);
        gl.deleteProgram(program);
        throw new Error(`Lenkefeil (${label}):\n${log}`);
      }
      return program;
    }

    _sampler(input) {
      const gl = this.gl;
      const sampler = gl.createSampler();
      const nearest = input.filter === 'nearest';
      const mipmap = input.filter === 'mipmap';
      const wrap = input.wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
      gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : mipmap ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, wrap);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, wrap);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_R, wrap);
      return sampler;
    }

    _target(float32) {
      const gl = this.gl;
      const texture = this._texture(gl.TEXTURE_2D, () => {
        const format = !this.floatColor ? gl.RGBA8 : float32 ? gl.RGBA32F : gl.RGBA16F;
        gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(this.canvas.width)) + 1, format, this.canvas.width, this.canvas.height);
      });
      const framebuffer = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      return { texture, framebuffer };
    }

    load(project) {
      this.unload();
      const gl = this.gl;
      const inputs = project.passes.flatMap(p => p.inputs || []);
      const mipmap = inputs.some(i => i.kind === 'buffer' && i.filter === 'mipmap');
      const float32 = this.floatColor && this.floatLinear && !mipmap;
      try {
        for (const source of project.passes) {
          const program = this._program(source.code, project.common, source.inputs || [], source.name);
          const pass = {
            type: source.type,
            outputId: source.outputId,
            program,
            mipmap,
            inputs: (source.inputs || []).map(i => Object.assign({ sampler: this._sampler(i) }, i)),
            uniforms: {}
          };
          for (const name of ['iResolution', 'iTime', 'iTimeDelta', 'iFrameRate', 'iFrame', 'iMouse', 'iDate', 'iSampleRate', 'iChannelTime', 'iChannelResolution', 'iChannel0', 'iChannel1', 'iChannel2', 'iChannel3']) {
            pass.uniforms[name] = gl.getUniformLocation(program, name);
          }
          this.passes.push(pass);
          if (pass.type === 'buffer') pass.targets = [this._target(float32), this._target(float32)];
        }
      } catch (err) {
        this.unload();
        throw err;
      }
      this.reset();
      this.play();
    }

    unload() {
      this.pause();
      const gl = this.gl;
      for (const pass of this.passes) {
        gl.deleteProgram(pass.program);
        for (const input of pass.inputs) gl.deleteSampler(input.sampler);
        for (const target of pass.targets || []) {
          gl.deleteTexture(target.texture);
          gl.deleteFramebuffer(target.framebuffer);
        }
      }
      this.passes = [];
      this.afterFrame = null;
    }

    play() {
      if (this.playing || !this.passes.length) return;
      this.playing = true;
      this.lastTime = performance.now();
      this._fpsTime = this.lastTime;
      this._fpsFrames = 0;
      if (this.audio) {
        this.audio.context.resume();
        this.audio.element.play().catch(() => {});
      }
      const loop = (now) => {
        if (!this.playing) return;
        this.rafId = requestAnimationFrame(loop);
        const delta = Math.max(0, (now - this.lastTime) / 1000);
        this.lastTime = now;
        if (!this.visible) return;
        this.elapsed += delta;
        this._draw(this.elapsed, delta, this.frame++);
        this._fpsFrames++;
        if (now - this._fpsTime >= 500) {
          if (this.onStats) this.onStats(Math.round(this._fpsFrames * 1000 / (now - this._fpsTime)), this.elapsed);
          this._fpsTime = now;
          this._fpsFrames = 0;
        }
      };
      this.rafId = requestAnimationFrame(loop);
    }

    pause() {
      this.playing = false;
      if (this.rafId !== null) cancelAnimationFrame(this.rafId);
      this.rafId = null;
      if (this.audio) this.audio.element.pause();
    }

    reset() {
      const gl = this.gl;
      this.elapsed = 0;
      this.frame = 0;
      this.lastTime = performance.now();
      for (const pass of this.passes) {
        for (const target of pass.targets || []) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          if (pass.mipmap) {
            gl.bindTexture(gl.TEXTURE_2D, target.texture);
            gl.generateMipmap(gl.TEXTURE_2D);
          }
        }
      }
      if (this.audio) this.audio.element.currentTime = 0;
      this._draw(0, 0, this.frame++);
      if (this.onStats) this.onStats(0, 0);
    }

    renderFrameAt(time, frameIndex, frameDelta) {
      this._draw(time, frameDelta, frameIndex);
    }

    _updateMedia(time) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.keyboardTexture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 3, gl.RED, gl.UNSIGNED_BYTE, this.keys);
      if (!this.audio) ShaderMedia.signal(time, this.audioData);
      else {
        const { analyser, spectrum, wave } = this.audio;
        analyser.getByteFrequencyData(spectrum);
        analyser.getByteTimeDomainData(wave);
        this.audioData.set(spectrum.subarray(0, 512), 0);
        this.audioData.set(wave.subarray(0, 512), 512);
      }
      gl.bindTexture(gl.TEXTURE_2D, this.audioTexture);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 2, gl.RED, gl.UNSIGNED_BYTE, this.audioData);
    }

    _channel(input) {
      const gl = this.gl;
      const { width, height } = this.canvas;
      if (input.kind === 'buffer') {
        const source = this.passes.find(p => p.targets && p.outputId === input.id);
        return source
          ? [gl.TEXTURE_2D, source.targets[0].texture, width, height, 1]
          : [gl.TEXTURE_2D, null, 0, 0, 1];
      }
      if (input.kind === 'keyboard') return [gl.TEXTURE_2D, this.keyboardTexture, 256, 3, 1];
      if (input.kind === 'music' || input.kind === 'musicstream' || input.kind === 'mic') return [gl.TEXTURE_2D, this.audioTexture, 512, 2, 1];
      if (input.kind === 'cubemap') return [gl.TEXTURE_CUBE_MAP, this._generated('cubemap'), 128, 128, 1];
      if (input.kind === 'font') return [gl.TEXTURE_2D, this._generated('font'), 1024, 1024, 1];
      if (input.kind === 'rock' || input.kind === 'clouds') return [gl.TEXTURE_2D, this._generated(input.kind), 512, 512, 1];
      if (input.kind === 'volume') return [gl.TEXTURE_3D, this.noise3d, 32, 32, 32];
      return [gl.TEXTURE_2D, this.noise2d, 256, 256, 1];
    }

    _draw(time, delta, frameIndex) {
      if (!this.passes.length) return;
      const gl = this.gl;
      const { width, height } = this.canvas;
      const now = new Date();
      const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000;
      this._updateMedia(time);

      gl.viewport(0, 0, width, height);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      for (const pass of this.passes) {
        const u = pass.uniforms;
        gl.useProgram(pass.program);
        gl.bindFramebuffer(gl.FRAMEBUFFER, pass.targets ? pass.targets[1].framebuffer : null);
        gl.uniform3f(u.iResolution, width, height, 1);
        gl.uniform1f(u.iTime, time);
        gl.uniform1f(u.iTimeDelta, delta);
        gl.uniform1f(u.iFrameRate, delta ? 1 / delta : 60);
        gl.uniform1i(u.iFrame, frameIndex);
        gl.uniform4fv(u.iMouse, this.mouse);
        gl.uniform4f(u.iDate, now.getFullYear(), now.getMonth(), now.getDate(), seconds);
        gl.uniform1f(u.iSampleRate, 44100);
        gl.uniform1fv(u.iChannelTime, [time, time, time, time]);

        const resolutions = new Float32Array(12);
        for (let i = 0; i < 4; i++) {
          gl.activeTexture(gl.TEXTURE0 + i);
          gl.bindTexture(gl.TEXTURE_2D, null);
          gl.bindSampler(i, null);
        }
        const channels = pass.inputs.map(input => [input, this._channel(input)]);
        for (const [input, [target, texture, w, h, d]] of channels) {
          gl.activeTexture(gl.TEXTURE0 + input.channel);
          gl.bindTexture(target, texture);
          gl.bindSampler(input.channel, input.sampler);
          resolutions.set([w, h, d], input.channel * 3);
        }
        for (let i = 0; i < 4; i++) gl.uniform1i(u[`iChannel${i}`], i);
        gl.uniform3fv(u.iChannelResolution, resolutions);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        if (pass.targets) {
          pass.targets.reverse();
          if (pass.mipmap) {
            gl.activeTexture(gl.TEXTURE0);
            gl.bindSampler(0, null);
            gl.bindTexture(gl.TEXTURE_2D, pass.targets[0].texture);
            gl.generateMipmap(gl.TEXTURE_2D);
          }
        }
      }

      this.keys.fill(0, 256, 512);
      if (this.mouse[3] > 0) this.mouse[3] = -this.mouse[3];
      if (this.afterFrame) this.afterFrame();
    }
  }

  global.ShaderToyRuntime = ShaderToyRuntime;
})(window);
