(function () {
  const $ = (id) => document.getElementById(id);
  const el = {
    sidebar: $('sidebar'), search: $('search-input'), list: $('category-list'), count: $('shader-count'),
    title: $('current-title'), info: $('current-info'), canvas: $('shader-canvas'),
    placeholder: $('viewport-placeholder'), error: $('viewport-error'), stats: $('stats'),
    tabs: $('pass-tabs'), gutter: $('code-gutter'), code: $('code-view'), codeScroll: $('code-scroll'),
    copy: $('btn-copy'), play: $('btn-play'), pause: $('btn-pause'), reset: $('btn-reset'),
    record: $('btn-record'), audio: $('btn-audio'), audioInput: $('audio-input'), toast: $('toast'),
    status: $('status'), thumb: $('project-thumb'), category: $('current-category'),
    gallerySearch: $('gallery-search'), chips: $('chips'), grid: $('gallery-grid'), frame: $('viewport-frame'),
    aboutOverlay: $('about-overlay'), recordOverlay: $('record-overlay'),
    duration: $('record-duration'), fps: $('record-fps'), recordForm: $('record-form'),
    recordProgress: $('record-progress'), recordText: $('record-progress-text'),
    recordResult: $('record-result'), download: $('record-download-link')
  };

  let runtime = null;
  try {
    runtime = new ShaderToyRuntime(el.canvas);
  } catch (err) {
    console.error(err);
  }

  let bundled = [];
  let current = null;
  let currentPass = 0;
  let request = 0;
  let recording = false;
  let chip = '';
  let previousMode = 'code';
  const cache = new Map();
  const items = new Map();

  function storageGet(key) {
    try { return localStorage.getItem(key); } catch (err) { return null; }
  }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.toast.hidden = true; }, 6000);
  }

  const label = Categories.label;

  function warningsFor(shader) {
    const list = new Set();
    for (const input of shader.passes.flatMap(p => p.inputs)) {
      if (input.kind === 'buffer') continue;
      if (input.kind === 'keyboard') { list.add('Klikk på bildet og bruk tastaturet.'); continue; }
      if (/music|mic/.test(input.kind)) list.add('Musikk: et demosignal brukes til du laster inn en lydfil med lydknappen.');
      else list.add('Shadertoy-medier er erstattet med genererte teksturer.');
    }
    if (shader.passes.some(p => p.type === 'sound')) list.add('Lydpassering støttes som kildekode, men avspilles ikke.');
    if (shader.passes.some(p => p.type === 'cubemap')) list.add('Cubemap-passering renderes internt.');
    if (shader.passes.some(p => p.type === 'volume')) list.add('Volum-passering renderes internt.');
    if (shader.skipped) list.add('Noen passeringer (Sound eller Cubemap) støttes ikke.');
    return [...list];
  }

  function categoryKeys() {
    const used = new Set(bundled.map(e => e.category));
    return Categories.sorted().map(c => c.key).filter(key => used.has(key));
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function thumbSource(entry) {
    return entry.unsupported ? null : `data/thumbs/${encodeURIComponent(entry.id)}.jpg`;
  }

  function fillThumb(holder, src) {
    const img = node('img');
    img.alt = '';
    img.draggable = false;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => img.remove());
    img.src = src;
    holder.replaceChildren(img);
  }

  function buildCard(entry) {
    const button = node('button', 'card');
    button.dataset.id = entry.id;
    button.title = label(entry);
    const thumb = node('span', 'card-thumb');
    const src = thumbSource(entry);
    if (src) fillThumb(thumb, src);
    else thumb.textContent = entry.unsupported ? 'Ingen visning' : '';
    button.append(thumb, node('span', 'card-name', label(entry)));
    return button;
  }

  function buildItem(entry) {
    const li = node('li', 'shader-item');
    const button = buildCard(entry);
    li.append(button);
    items.set(entry.id, { li, button, haystack: `${label(entry)} ${entry.num || ''} ${Categories.name(entry.category)}`.toLowerCase() });
    return li;
  }

  function renderGallery() {
    const categories = categoryKeys();
    if (chip && !categories.includes(chip)) chip = '';
    el.chips.replaceChildren(...['', ...categories].map(category => {
      const button = node('button', 'chip', category ? Categories.name(category) : 'Alle');
      button.dataset.category = category;
      button.setAttribute('aria-pressed', category === chip);
      return button;
    }));
    const filter = el.gallerySearch.value.trim().toLowerCase();
    el.grid.replaceChildren(...bundled
      .filter(e => (!chip || e.category === chip) && `${label(e)} ${e.num || ''} ${Categories.name(e.category)}`.toLowerCase().includes(filter))
      .map(buildCard));
  }

  function setMode(mode) {
    if (mode !== 'gallery') previousMode = mode;
    document.body.dataset.mode = mode;
    for (const button of document.querySelectorAll('.modes button')) {
      button.setAttribute('aria-pressed', button.dataset.mode === mode);
    }
    if (mode === 'gallery') renderGallery();
    try { localStorage.setItem('shadertoy-mode', previousMode); } catch (err) { console.warn(err); }
  }

  function renderSidebar() {
    const collapsed = new Set([...el.list.querySelectorAll('.category-group.collapsed')].map(g => g.dataset.category));
    const first = !el.list.childElementCount;
    items.clear();

    const names = categoryKeys();
    const groups = new Map(names.map(key => [key, []]));
    for (const entry of bundled) if (groups.has(entry.category)) groups.get(entry.category).push(entry);

    const fragment = document.createDocumentFragment();
    for (const category of names) {
      const group = node('div', 'category-group');
      group.dataset.category = category;
      if (first ? category !== names[0] : collapsed.has(category)) group.classList.add('collapsed');
      const head = node('div', 'category-head');
      const header = node('button', 'category-header');
      header.append(node('span', '', Categories.name(category)), node('span', 'category-count'));
      head.append(header);
      const list = node('ul', 'shader-list');
      list.append(...groups.get(category).map(buildItem));
      group.append(head, list);
      fragment.append(group);
    }
    el.list.replaceChildren(fragment);

    applyFilter();
    markActive();
    if (document.body.dataset.mode === 'gallery') renderGallery();
  }

  function applyFilter() {
    const filter = el.search.value.trim().toLowerCase();
    let total = 0;
    el.list.classList.toggle('filtering', !!filter);
    for (const item of items.values()) item.li.hidden = !!filter && !item.haystack.includes(filter);
    for (const group of el.list.children) {
      const count = group.querySelectorAll('.shader-item:not([hidden])').length;
      group.hidden = !!filter && count === 0;
      group.querySelector('.category-count').textContent = count;
      total += count;
    }
    el.count.textContent = `${total} ${total === 1 ? 'shader' : 'shadere'}`;
  }

  function markActive() {
    const previous = el.list.querySelector('.active');
    if (previous) previous.classList.remove('active');
    const item = current && items.get(current.id);
    if (!item) return;
    item.li.classList.add('active');
    item.li.closest('.category-group').classList.remove('collapsed');
    item.li.scrollIntoView({ block: 'nearest' });
  }

  function fetchShader(id) {
    if (!cache.has(id)) {
      const promise = fetch(`data/shaders/${encodeURIComponent(id)}.json`, { cache: 'no-cache' }).then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      });
      promise.catch(() => cache.delete(id));
      cache.set(id, promise);
    }
    return cache.get(id);
  }

  const TOKEN = /(^[ \t]*#[^\n]*)|\b(attribute|const|uniform|varying|layout|in|out|inout|for|while|do|if|else|break|continue|return|discard|switch|case|default|struct|precision|highp|mediump|lowp|true|false)\b|\b(void|float|int|uint|bool|[biu]?vec[234]|mat[234](?:x[234])?|sampler(?:2D|3D|Cube))\b|\b(mainImage|i(?:Resolution|Time|TimeDelta|Frame|FrameRate|Mouse|Date|Channel[0-3]|ChannelTime|ChannelResolution|SampleRate))\b|\b(\d+\.?\d*(?:[eE][-+]?\d+)?[uUfF]?|0x[\da-fA-F]+)\b|(\.\d+(?:[eE][-+]?\d+)?)/gm;
  const CLASSES = ['pre', 'kw', 'type', 'builtin', 'num', 'num'];

  function highlight(source) {
    const escaped = source.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return escaped.replace(TOKEN, (match, ...groups) => {
      const index = groups.findIndex(g => g !== undefined);
      return `<span class="t-${CLASSES[index]}">${match}</span>`;
    });
  }

  function sources(shader) {
    const list = shader.passes.map(p => ({ name: p.name, code: p.code }));
    if (shader.common) list.unshift({ name: 'Common', code: shader.common });
    return list;
  }

  function showPass(index) {
    currentPass = index;
    const code = sources(current)[index].code;
    el.code.innerHTML = highlight(code);
    el.gutter.textContent = Array.from({ length: code.split('\n').length }, (_, i) => i + 1).join('\n');
    el.codeScroll.scrollTo(0, 0);
    [...el.tabs.children].forEach((tab, i) => tab.setAttribute('aria-selected', i === index));
  }

  function clearSelection() {
    current = null;
    request++;
    if (runtime) runtime.unload();
    el.title.textContent = 'Shadertoy-eksempler';
    el.category.textContent = 'Bibliotek';
    el.thumb.src = 'assets/img/logo.svg';
    el.status.textContent = 'Klar';
    el.info.textContent = '';
    el.code.textContent = '';
    el.gutter.textContent = '';
    el.tabs.replaceChildren();
    el.stats.textContent = '';
    el.error.hidden = true;
    el.placeholder.hidden = false;
    el.canvas.hidden = true;
    el.copy.disabled = true;
    el.audio.hidden = true;
    setPlayback(false);
    markActive();
  }

  function setPlayback(enabled) {
    el.play.disabled = el.pause.disabled = el.reset.disabled = el.record.disabled = !enabled;
  }

  function showError(message) {
    el.canvas.hidden = true;
    el.error.hidden = false;
    el.error.textContent = message;
    el.stats.textContent = '';
    el.status.textContent = 'Ingen visning';
    setPlayback(false);
  }

  async function select(id, fromHash) {
    const entry = bundled.find(e => e.id === id);
    if (!entry || recording) return;
    const ticket = ++request;
    let shader = entry;
    try {
      const data = await fetchShader(id);
      shader = Object.assign({}, data, entry, {
        common: data.common || '',
        passes: data.passes || [{ name: 'Image', type: 'image', code: data.source, inputs: [] }]
      });
    } catch (err) {
      if (ticket === request) toast(`Kunne ikke laste inn: ${err.message}`);
      return;
    }
    if (ticket !== request) return;

    current = shader;
    if (!fromHash && location.hash !== `#/${id}`) history.pushState(null, '', `#/${id}`);
    el.sidebar.classList.remove('open');
    el.title.textContent = label(shader);
    el.category.textContent = Categories.name(shader.category);
    el.thumb.src = thumbSource(shader) || 'assets/img/logo.svg';
    el.status.textContent = 'Klar';
    el.info.textContent = [shader.author && `av ${shader.author}`, ...warningsFor(shader)].filter(Boolean).join(' · ');
    el.copy.disabled = false;
    el.audio.hidden = !shader.passes.some(p => p.type === 'sound' || p.inputs.some(i => /music|mic/.test(i.kind)));
    el.tabs.replaceChildren(...sources(shader).map((s, i) => {
      const tab = node('button', 'tab', s.name);
      tab.setAttribute('role', 'tab');
      tab.addEventListener('click', () => showPass(i));
      return tab;
    }));
    showPass(sources(shader).length - 1);
    render(shader);
    markActive();
  }

  function render(shader) {
    el.placeholder.hidden = true;
    el.error.hidden = true;
    el.canvas.hidden = false;
    if (runtime) runtime.unload();
    if (shader.unsupported) return showError(`Ingen visning: ${shader.unsupportedReason}\n\nKoden kan fortsatt leses og kopieres.`);
    if (!runtime) return showError('WebGL2 er ikke tilgjengelig i denne nettleseren.');
    try {
      runtime.load(shader);
    } catch (err) {
      return showError(err.message || String(err));
    }
    setPlayback(true);
  }

  async function startRecording() {
    const duration = Math.min(30, Math.max(1, Number(el.duration.value) || 5));
    const fps = Math.min(60, Math.max(1, Number(el.fps.value) || 30));
    const wasPlaying = runtime.playing;
    const title = label(current);
    recording = true;
    runtime.pause();
    runtime.afterFrame = null;
    runtime.reset();
    el.recordForm.hidden = true;
    el.recordProgress.hidden = false;
    el.recordResult.hidden = true;
    try {
      const url = await ShaderVideoExport.exportVideo(runtime, { durationSeconds: duration, fps }, (m) => { el.recordText.textContent = m; });
      el.download.href = url;
      el.download.download = `${title.replace(/[^\p{L}\p{N}-]+/gu, '_')}.mp4`;
      el.recordProgress.hidden = true;
      el.recordResult.hidden = false;
    } catch (err) {
      el.recordText.textContent = `Feil: ${err.message || err}`;
      console.error(err);
    } finally {
      recording = false;
      runtime.reset();
      if (wasPlaying) runtime.play();
    }
  }

  function closeOverlays() {
    el.aboutOverlay.hidden = true;
    if (recording) return;
    el.recordOverlay.hidden = true;
    if (el.download.href) {
      URL.revokeObjectURL(el.download.href);
      el.download.removeAttribute('href');
    }
  }

  function idFromHash() {
    const match = location.hash.match(/^#\/([\w-]+)$/);
    if (!match) return null;
    return /^\d+$/.test(match[1]) ? match[1].padStart(3, '0') : match[1];
  }

  function bind() {
    el.search.addEventListener('input', applyFilter);
    el.list.addEventListener('click', (e) => {
      const header = e.target.closest('.category-header');
      if (header) return header.closest('.category-group').classList.toggle('collapsed');
      const button = e.target.closest('.card');
      if (button) select(button.dataset.id);
    });
    el.grid.addEventListener('click', (e) => {
      const button = e.target.closest('.card');
      if (!button) return;
      setMode(previousMode);
      select(button.dataset.id);
    });
    el.chips.addEventListener('click', (e) => {
      const button = e.target.closest('.chip');
      if (!button) return;
      chip = button.dataset.category;
      renderGallery();
    });
    el.gallerySearch.addEventListener('input', renderGallery);
    for (const button of document.querySelectorAll('.modes button')) {
      button.addEventListener('click', () => setMode(button.dataset.mode));
    }
    $('btn-full').addEventListener('click', () => {
      el.frame.requestFullscreen().catch(() => toast('Fullskjerm er ikke mulig.'));
    });
    el.list.addEventListener('pointerover', (e) => {
      const button = e.target.closest('.card');
      if (button && bundled.some(s => s.id === button.dataset.id)) fetchShader(button.dataset.id).catch(() => {});
    });
    $('sidebar-toggle').addEventListener('click', () => el.sidebar.classList.toggle('open'));

    el.copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(sources(current)[currentPass].code);
        toast('Koden er kopiert.');
      } catch (err) {
        toast('Kunne ikke kopiere i denne nettleseren.');
      }
    });
    el.play.addEventListener('click', () => runtime.play());
    el.pause.addEventListener('click', () => runtime.pause());
    el.reset.addEventListener('click', () => runtime.reset());
    el.audio.addEventListener('click', () => {
      if (current && current.passes.some(p => p.type === 'sound')) {
        runtime.playSoundPass().catch(err => toast(`Lyd: ${err.message}`));
      } else {
        el.audioInput.click();
      }
    });
    el.audioInput.addEventListener('change', () => {
      const file = el.audioInput.files[0];
      if (file && runtime) runtime.setAudio(file).catch(err => toast(`Lyd: ${err.message}`));
      el.audioInput.value = '';
    });
    if (runtime) {
      runtime.onStats = (fps, time) => { el.stats.textContent = `${time.toFixed(1)} s · ${fps} b/s`; };
    }

    el.record.addEventListener('click', () => {
      el.recordForm.hidden = false;
      el.recordProgress.hidden = true;
      el.recordResult.hidden = true;
      el.recordOverlay.hidden = false;
    });
    $('btn-record-start').addEventListener('click', startRecording);
    $('btn-record-close').addEventListener('click', closeOverlays);
    $('btn-about').addEventListener('click', () => { el.aboutOverlay.hidden = false; });
    $('btn-about-close').addEventListener('click', closeOverlays);
    for (const overlay of [el.aboutOverlay, el.recordOverlay]) {
      overlay.addEventListener('click', (e) => { if (e.target === overlay) closeOverlays(); });
    }
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeOverlays(); });
    window.addEventListener('popstate', () => {
      const id = idFromHash();
      if (id && (!current || current.id !== id)) select(id, true);
    });
  }

  async function init() {
    bind();
    setMode(storageGet('shadertoy-mode') === 'render' ? 'render' : 'code');
    if (runtime) {
      const info = runtime.gl.getExtension('WEBGL_debug_renderer_info');
      $('gpu').textContent = info ? runtime.gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'WebGL2';
    }
    const load = (url) => fetch(url, { cache: 'no-cache' }).then(res => res.json());
    try {
      const [index, categories] = await Promise.all([load('data/shaders.json'), load('data/categories.json')]);
      Categories.set(categories);
      bundled = index;
    } catch (err) {
      toast('Fant ikke listen over shadere.');
    }
    renderSidebar();
    const id = idFromHash() || (bundled.find(s => !s.unsupported) || {}).id;
    if (id) select(id, true);
  }

  init();
})();
