(function () {
  const IMPORTED = Categories.IMPORTED;
  const DRAG_TYPE = 'application/x-shader-id';
  const THUMB_PREFIX = 'shadertoy-thumb-';

  const $ = (id) => document.getElementById(id);
  const el = {
    sidebar: $('sidebar'), search: $('search-input'), list: $('category-list'), count: $('shader-count'),
    title: $('current-title'), info: $('current-info'), canvas: $('shader-canvas'),
    placeholder: $('viewport-placeholder'), error: $('viewport-error'), stats: $('stats'),
    tabs: $('pass-tabs'), gutter: $('code-gutter'), code: $('code-view'), codeScroll: $('code-scroll'),
    copy: $('btn-copy'), play: $('btn-play'), pause: $('btn-pause'), reset: $('btn-reset'),
    record: $('btn-record'), remove: $('btn-delete'), restore: $('btn-restore'),
    audio: $('btn-audio'), audioInput: $('audio-input'),
    importButton: $('btn-import'), importInput: $('import-input'), toast: $('toast'), drop: $('drop-zone'),
    moveField: $('move-field'), move: $('move-select'), newCategory: $('btn-new-category'),
    dialog: $('dialog'), dialogText: $('dialog-text'), dialogInput: $('dialog-input'), dialogOk: $('dialog-ok'),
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
  let imported = [];
  let hidden = ShaderStore.hidden();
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

  function label(entry) {
    if (entry.imported) return entry.title;
    if (entry.num) return `${Categories.name(entry.category)} ${entry.num}`;
    return Categories.title(entry.id, entry.title);
  }

  function ask(text, options) {
    const opts = options || {};
    el.dialogText.textContent = text;
    el.dialogInput.hidden = !opts.input;
    el.dialogInput.value = '';
    el.dialogOk.textContent = opts.ok || 'OK';
    el.dialog.returnValue = '';
    el.dialog.showModal();
    return new Promise(resolve => {
      el.dialog.addEventListener('close', () => {
        const accepted = el.dialog.returnValue === 'ok';
        resolve(accepted ? (opts.input ? el.dialogInput.value.trim() : true) : null);
      }, { once: true });
    });
  }

  function warningsFor(shader) {
    const list = new Set();
    for (const input of shader.passes.flatMap(p => p.inputs)) {
      if (input.kind === 'buffer' || input.kind === 'keyboard') continue;
      if (/music|mic/.test(input.kind)) list.add('Musikk: last inn en lokal lydfil med lydknappen.');
      else list.add('Shadertoy-medier er ikke med i filen og er erstattet med tilfeldig støy.');
    }
    if (shader.skipped) list.add('Noen passeringer (Sound eller Cubemap) støttes ikke.');
    return [...list];
  }

  async function createCategory() {
    const name = await ask('Navn på den nye kategorien', { input: true, ok: 'Opprett' });
    if (!name) return;
    if (!Categories.add(name)) return toast('Denne kategorien finnes allerede.');
    renderSidebar();
    const group = el.list.querySelector(`[data-category="${CSS.escape(Categories.key(name))}"]`);
    if (group) {
      group.classList.remove('collapsed');
      group.scrollIntoView({ block: 'nearest' });
    }
    updateMoveSelect();
  }

  async function deleteCategory(key) {
    const name = Categories.name(key);
    if (!await ask(`Slette kategorien «${name}»? Shaderne flyttes tilbake dit de kom fra.`, { ok: 'Slett' })) return;
    Categories.remove(key);
    renderSidebar();
    updateMoveSelect();
  }

  function moveShader(id, key) {
    const entry = imported.find(e => e.id === id) || bundled.find(e => e.id === id);
    if (!entry || categoryOf(entry) === key || !Categories.accepts(entry, key)) return;
    Categories.move(entry, key);
    renderSidebar();
    updateMoveSelect();
    if (current && current.id === id) el.category.textContent = Categories.name(key);
    toast(`«${label(entry)}» er flyttet til ${Categories.name(key)}.`);
  }

  function updateMoveSelect() {
    el.moveField.hidden = !current;
    if (!current) return;
    el.move.replaceChildren(...categoryKeys().filter(key => Categories.accepts(current, key)).map(key => {
      const option = node('option', '', Categories.name(key));
      option.value = key;
      return option;
    }));
    el.move.value = categoryOf(current);
  }

  function categoryKeys() {
    const custom = Categories.custom();
    const used = new Set([...bundled.map(e => e.category), ...visibleShaders().map(categoryOf)]);
    const byName = (a, b) => Categories.name(a).localeCompare(Categories.name(b), 'nb');
    const others = [...used].filter(k => k !== IMPORTED && !custom.includes(k)).sort(byName);
    return [...(imported.length ? [IMPORTED] : []), ...custom.sort(byName), ...others];
  }

  function dropKey(target) {
    const holder = target.closest('.category-group, .chip');
    return holder ? holder.dataset.category : '';
  }

  function bindDragAndDrop(container) {
    let marked = null;
    const mark = (element) => {
      if (marked === element) return;
      if (marked) marked.classList.remove('drop-target');
      marked = element;
      if (marked) marked.classList.add('drop-target');
    };
    container.addEventListener('dragover', (e) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE) || !dropKey(e.target)) return mark(null);
      e.preventDefault();
      mark(e.target.closest('.category-group, .chip'));
    });
    container.addEventListener('dragleave', (e) => { if (!container.contains(e.relatedTarget)) mark(null); });
    container.addEventListener('drop', (e) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      const key = dropKey(e.target);
      mark(null);
      if (!id || !key) return;
      e.preventDefault();
      moveShader(id, key);
    });
    document.addEventListener('dragend', () => mark(null));
  }

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function thumbSource(entry) {
    if (entry.imported) return storageGet(THUMB_PREFIX + entry.id);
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
    button.draggable = true;
    button.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData(DRAG_TYPE, entry.id);
      e.dataTransfer.effectAllowed = 'move';
    });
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
    items.set(entry.id, { li, button, haystack: `${label(entry)} ${entry.num || ''} ${Categories.name(categoryOf(entry))}`.toLowerCase() });
    return li;
  }

  function visibleShaders() {
    return [...imported, ...bundled.filter(s => !hidden.has(s.id))];
  }

  function categoryOf(entry) {
    return Categories.of(entry);
  }

  function renderGallery() {
    const all = visibleShaders();
    const categories = categoryKeys();
    if (chip && !categories.includes(chip)) chip = '';
    el.chips.replaceChildren(...['', ...categories].map(category => {
      const button = node('button', 'chip', category ? Categories.name(category) : 'Alle');
      button.dataset.category = category;
      button.setAttribute('aria-pressed', category === chip);
      return button;
    }));
    const filter = el.gallerySearch.value.trim().toLowerCase();
    el.grid.replaceChildren(...all
      .filter(e => (!chip || categoryOf(e) === chip) && `${label(e)} ${e.num || ''} ${Categories.name(categoryOf(e))}`.toLowerCase().includes(filter))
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
    for (const entry of visibleShaders()) groups.get(categoryOf(entry)).push(entry);

    const fragment = document.createDocumentFragment();
    for (const category of names) {
      const group = node('div', 'category-group');
      group.dataset.category = category;
      if (first ? category !== IMPORTED && !Categories.isCustom(category) && category !== (names.find(k => k !== IMPORTED && !Categories.isCustom(k))) : collapsed.has(category)) group.classList.add('collapsed');
      const head = node('div', 'category-head');
      const header = node('button', 'category-header');
      header.append(node('span', '', Categories.name(category)), node('span', 'category-count'));
      head.append(header);
      if (Categories.isCustom(category)) {
        const remove = node('button', 'category-delete', '×');
        remove.title = remove.ariaLabel = 'Slett kategorien';
        head.append(remove);
      }
      const list = node('ul', 'shader-list');
      list.append(...groups.get(category).map(buildItem));
      group.append(head, list, node('p', 'category-empty', 'Dra shadere hit'));
      fragment.append(group);
    }
    el.list.replaceChildren(fragment);

    el.restore.hidden = hidden.size === 0;
    el.restore.textContent = `Gjenopprett slettede (${hidden.size})`;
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
      group.classList.toggle('empty', count === 0);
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
      const promise = fetch(`data/shaders/${encodeURIComponent(id)}.json`).then(res => {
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
    el.moveField.hidden = true;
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
    el.remove.disabled = true;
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
    const entry = imported.find(e => e.id === id) || bundled.find(e => e.id === id);
    if (!entry || recording) return;
    const ticket = ++request;
    let shader = entry;
    try {
      if (!entry.imported) {
        const data = await fetchShader(id);
        shader = Object.assign({}, entry, data, {
          common: '',
          passes: [{ name: 'Image', type: 'image', code: data.source, inputs: [] }]
        });
      }
    } catch (err) {
      if (ticket === request) toast(`Kunne ikke laste inn: ${err.message}`);
      return;
    }
    if (ticket !== request) return;

    current = shader;
    if (!fromHash && location.hash !== `#/${id}`) history.pushState(null, '', `#/${id}`);
    el.sidebar.classList.remove('open');
    el.title.textContent = label(shader);
    el.category.textContent = Categories.name(categoryOf(shader));
    el.thumb.src = thumbSource(shader) || 'assets/img/logo.svg';
    el.status.textContent = 'Klar';
    el.info.textContent = [shader.author && `av ${shader.author}`, ...warningsFor(shader)].filter(Boolean).join(' · ');
    el.copy.disabled = false;
    el.remove.disabled = false;
    el.audio.hidden = !shader.passes.some(p => p.inputs.some(i => /music|mic/.test(i.kind)));
    el.tabs.replaceChildren(...sources(shader).map((s, i) => {
      const tab = node('button', 'tab', s.name);
      tab.setAttribute('role', 'tab');
      tab.addEventListener('click', () => showPass(i));
      return tab;
    }));
    showPass(sources(shader).length - 1);
    render(shader);
    updateMoveSelect();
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
    if (shader.imported && !storageGet(THUMB_PREFIX + shader.id)) {
      runtime.afterFrame = () => {
        if (runtime.elapsed < 0.5) return;
        runtime.afterFrame = null;
        const small = document.createElement('canvas');
        small.width = 192;
        small.height = 108;
        small.getContext('2d').drawImage(el.canvas, 0, 0, 192, 108);
        const url = small.toDataURL('image/jpeg', 0.7);
        try { localStorage.setItem(THUMB_PREFIX + shader.id, url); } catch (err) { console.warn(err); }
        for (const button of document.querySelectorAll(`.card[data-id="${shader.id}"]`)) fillThumb(button.firstChild, url);
        if (current === shader) el.thumb.src = url;
      };
    }
  }

  async function importFiles(files) {
    let first = null;
    let count = 0;
    const errors = [];
    for (const file of files) {
      try {
        for (const shader of Glsl.parseShadertoyFile(await file.text())) {
          await ShaderStore.put(shader);
          try { localStorage.removeItem(THUMB_PREFIX + shader.id); } catch (err) { console.warn(err); }
          imported = imported.filter(s => s.id !== shader.id);
          imported.unshift(shader);
          first = first || shader;
          count++;
        }
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof SyntaxError ? 'Ugyldig JSON-fil.' : err.message}`);
      }
    }
    el.search.value = '';
    renderSidebar();
    toast([count ? `${count} ${count === 1 ? 'shader' : 'shadere'} importert.` : '', ...errors].filter(Boolean).join('\n'));
    if (first) await select(first.id);
  }

  async function removeCurrent() {
    const shader = current;
    if (!shader || recording) return;
    const question = shader.imported
      ? `Slette «${shader.title}» permanent fra denne nettleseren?`
      : `Fjerne «${label(shader)}» fra listen? Du kan gjenopprette den senere.`;
    if (!await ask(question, { ok: 'Slett' })) return;
    try {
      if (shader.imported) {
        await ShaderStore.remove(shader.id);
        imported = imported.filter(s => s.id !== shader.id);
        localStorage.removeItem(THUMB_PREFIX + shader.id);
        Categories.forget(shader.id);
      } else {
        hidden.add(shader.id);
        ShaderStore.setHidden(hidden);
      }
    } catch (err) {
      return toast(`Kunne ikke slette: ${err.message}`);
    }
    history.pushState(null, '', location.pathname + location.search);
    clearSelection();
    renderSidebar();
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
    el.newCategory.addEventListener('click', createCategory);
    el.move.addEventListener('change', () => current && moveShader(current.id, el.move.value));
    bindDragAndDrop(el.list);
    bindDragAndDrop(el.chips);
    el.list.addEventListener('click', (e) => {
      if (e.target.closest('.category-delete')) return deleteCategory(e.target.closest('.category-group').dataset.category);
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

    el.importButton.addEventListener('click', () => el.importInput.click());
    el.importInput.addEventListener('change', async () => {
      await importFiles([...el.importInput.files]);
      el.importInput.value = '';
    });
    let depth = 0;
    const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; el.drop.hidden = false; } });
    window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) el.drop.hidden = true; });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      el.drop.hidden = true;
      importFiles([...e.dataTransfer.files]);
    });

    el.remove.addEventListener('click', removeCurrent);
    el.restore.addEventListener('click', () => {
      hidden = new Set();
      ShaderStore.setHidden(hidden);
      renderSidebar();
    });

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
    el.audio.addEventListener('click', () => el.audioInput.click());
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
    const [index, stored] = await Promise.all([
      fetch('data/shaders.json').then(res => res.json()).catch(() => { toast('Fant ikke listen over shadere.'); return []; }),
      ShaderStore.all().catch(() => { toast('Lagring er ikke tilgjengelig: importerte shadere blir ikke tatt vare på.'); return []; })
    ]);
    bundled = index;
    imported = stored.sort((a, b) => b.createdAt - a.createdAt);
    renderSidebar();
    const id = idFromHash() || (bundled.find(s => !hidden.has(s.id) && !s.unsupported) || {}).id;
    if (id) select(id, true);
  }

  init();
})();
