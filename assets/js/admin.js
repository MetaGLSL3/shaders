(function () {
  const AUTH = {
    salt: 'QBDP8V1/6Ke8ZssHWIRG6Q==',
    hash: '0DZvhPvzggJv73UeKT7IMF8JO3LczkbvV1LTemQMZrs=',
    iterations: 600000
  };
  const TOKEN_KEY = 'shadertoy-admin-token';
  const NEW_CODE = 'void mainImage(out vec4 fragColor, in vec2 fragCoord)\n{\n    vec2 uv = fragCoord / iResolution.xy;\n    fragColor = vec4(uv, 0.5 + 0.5 * sin(iTime), 1.0);\n}';

  const $ = (id) => document.getElementById(id);

  let repo = null;
  let head = '';
  let index = [];
  let selected = null;
  let pass = 0;
  let categoriesDirty = false;
  let busy = false;
  let preview = null;
  let previewTimer = 0;
  let request = 0;

  const details = new Map();
  const changed = new Set();
  const recompile = new Set();
  const removed = new Set();

  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }

  function toast(message) {
    $('toast').textContent = message;
    $('toast').hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { $('toast').hidden = true; }, 6000);
  }

  function ask(text, options) {
    const opts = options || {};
    const dialog = $('dialog');
    $('dialog-text').textContent = text;
    $('dialog-input').hidden = !opts.input;
    $('dialog-input').value = opts.value || '';
    $('dialog-ok').textContent = opts.ok || 'OK';
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        const accepted = dialog.returnValue === 'ok';
        resolve(accepted ? (opts.input ? $('dialog-input').value.trim() : true) : null);
      }, { once: true });
    });
  }

  const bytes = (text) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

  async function checkPassword(user, password) {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${user}\n${password}`), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(AUTH.salt), iterations: AUTH.iterations }, material, 256);
    return btoa(String.fromCharCode(...new Uint8Array(bits))) === AUTH.hash;
  }

  const dirty = () => changed.size > 0 || removed.size > 0 || categoriesDirty;

  function updatePending() {
    const parts = [];
    if (changed.size) parts.push(`${changed.size} endret`);
    if (removed.size) parts.push(`${removed.size} slettet`);
    if (categoriesDirty) parts.push('kategorier endret');
    $('pending').textContent = parts.join(' · ') || 'Ingen endringer';
    $('btn-publish').disabled = $('btn-discard').disabled = busy || !dirty();
  }

  function setBusy(value, message) {
    busy = value;
    $('app').inert = value;
    $('status').textContent = message || 'Klar';
    updatePending();
  }

  async function loadData() {
    head = await repo.head();
    const [shaders, categories] = await Promise.all([
      repo.read('data/shaders.json', head),
      repo.read('data/categories.json', head)
    ]);
    index = JSON.parse(shaders);
    Categories.set(JSON.parse(categories));
    details.clear();
    changed.clear();
    recompile.clear();
    removed.clear();
    categoriesDirty = false;
    clearSelection();
    renderCategories();
    renderList();
    updatePending();
  }

  function renderCategories() {
    const option = (value, text) => {
      const element = node('option', '', text);
      element.value = value;
      return element;
    };
    const filter = $('filter').value;
    const sorted = Categories.sorted();
    $('filter').replaceChildren(option('', 'Alle kategorier'), ...sorted.map(c => option(c.key, c.name)));
    $('filter').value = sorted.some(c => c.key === filter) ? filter : '';
    $('prop-category').replaceChildren(...sorted.map(c => option(c.key, c.name)));
    if (selected) $('prop-category').value = selected.category;
    $('btn-cat-rename').disabled = !$('filter').value;
    $('btn-cat-delete').disabled = !$('filter').value || $('filter').value === Categories.FALLBACK;
  }

  function renderList() {
    const filter = $('search').value.trim().toLowerCase();
    const category = $('filter').value;
    const shown = index.filter(e => (!category || e.category === category) && `${Categories.label(e)} ${e.num || ''} ${e.id}`.toLowerCase().includes(filter));
    $('list').replaceChildren(...shown.map(entry => {
      const li = node('li');
      const button = node('button');
      button.dataset.id = entry.id;
      button.setAttribute('aria-current', !!selected && selected.id === entry.id);
      button.append(node('span', '', Categories.label(entry)), node('small', '', changed.has(entry.id) ? 'endret' : entry.unsupported ? 'ingen visning' : entry.num));
      li.append(button);
      return li;
    }));
    $('count').textContent = `${shown.length} av ${index.length} shadere`;
  }

  function passes(shader) {
    const list = shader.passes
      ? shader.passes.map(p => ({ name: p.name, get: () => p.code, set: (v) => { p.code = v; } }))
      : [{ name: 'Image', get: () => shader.source, set: (v) => { shader.source = v; } }];
    if (shader.common) list.unshift({ name: 'Common', get: () => shader.common, set: (v) => { shader.common = v; } });
    return list;
  }

  function project(shader) {
    return {
      common: shader.common || '',
      passes: shader.passes || [{ name: 'Image', type: 'image', code: shader.source, inputs: [] }]
    };
  }

  function clearSelection() {
    selected = null;
    request++;
    clearTimeout(previewTimer);
    if (preview) preview.unload();
    $('preview-error').hidden = true;
    $('properties').disabled = true;
    $('code').disabled = true;
    $('code').value = '';
    $('prop-name').value = $('prop-author').value = '';
    $('pass-tabs').replaceChildren();
  }

  async function select(id) {
    const entry = index.find(e => e.id === id);
    if (!entry) return;
    const ticket = ++request;
    try {
      if (!details.has(id)) details.set(id, Object.assign(JSON.parse(await repo.read(`data/shaders/${id}.json`, head)), entry));
    } catch (err) {
      return toast(err.message);
    }
    if (ticket !== request) return;
    selected = details.get(id);
    $('properties').disabled = false;
    $('code').disabled = false;
    $('prop-name').value = Categories.label(selected);
    $('prop-author').value = selected.author || '';
    $('prop-category').value = selected.category;
    $('pass-tabs').replaceChildren(...passes(selected).map((p, i) => {
      const tab = node('button', 'tab', p.name);
      tab.setAttribute('role', 'tab');
      tab.addEventListener('click', () => showPass(i));
      return tab;
    }));
    showPass(passes(selected).length - 1);
    renderList();
    runPreview();
  }

  function showPass(i) {
    pass = i;
    $('code').value = passes(selected)[i].get();
    [...$('pass-tabs').children].forEach((tab, n) => tab.setAttribute('aria-selected', n === i));
  }

  function runPreview() {
    if (!selected || !preview) return;
    $('preview-error').hidden = true;
    try {
      preview.load(project(selected));
    } catch (err) {
      $('preview-error').textContent = err.message;
      $('preview-error').hidden = false;
    }
  }

  function markChanged(entry) {
    const first = !changed.has(entry.id);
    changed.add(entry.id);
    const source = details.get(entry.id);
    const listed = index.find(e => e.id === entry.id);
    if (source && listed) {
      for (const key of ['name', 'category']) {
        if (source[key] !== undefined) listed[key] = source[key];
        else delete listed[key];
      }
    }
    updatePending();
    return first;
  }

  function add(shader) {
    const num = String(Math.max(0, ...index.map(e => Number(e.num) || 0), ...[...removed].map(Number).filter(Boolean)) + 1).padStart(3, '0');
    const entry = { id: num, num, title: shader.name, name: shader.name, category: shader.category, unsupported: false };
    index.push(entry);
    details.set(num, Object.assign({}, shader, entry, { unsupportedReason: null }));
    changed.add(num);
    recompile.add(num);
    return num;
  }

  const targetCategory = () => $('filter').value || Categories.FALLBACK;

  async function newShader() {
    const name = await ask('Navn på den nye shaderen', { input: true, ok: 'Opprett' });
    if (!name) return;
    const id = add({ name, category: targetCategory(), source: NEW_CODE });
    $('search').value = '';
    updatePending();
    await select(id);
  }

  async function importFiles(files) {
    let first = null;
    let count = 0;
    const errors = [];
    for (const file of files) {
      try {
        for (const shader of Glsl.parseShadertoyFile(await file.text())) {
          const id = add({
            name: shader.title,
            author: shader.author,
            category: targetCategory(),
            common: shader.common,
            passes: shader.passes
          });
          first = first || id;
          count++;
        }
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof SyntaxError ? 'Ugyldig JSON-fil.' : err.message}`);
      }
    }
    $('search').value = '';
    updatePending();
    renderList();
    toast([count ? `${count} ${count === 1 ? 'shader' : 'shadere'} importert.` : '', ...errors].filter(Boolean).join('\n'));
    if (first) await select(first);
  }

  async function deleteShader() {
    const shader = selected;
    if (!shader || !await ask(`Slette «${Categories.label(shader)}» fra nettstedet?`, { ok: 'Slett' })) return;
    index = index.filter(e => e.id !== shader.id);
    details.delete(shader.id);
    changed.delete(shader.id);
    recompile.delete(shader.id);
    removed.add(shader.id);
    clearSelection();
    renderList();
    updatePending();
  }

  function nameTaken(name, except) {
    return Categories.all().some(c => c.key !== except && c.name.toLocaleLowerCase('nb') === name.toLocaleLowerCase('nb'));
  }

  async function createCategory() {
    const name = await ask('Navn på den nye kategorien', { input: true, ok: 'Opprett' });
    if (!name) return;
    if (nameTaken(name)) return toast('Denne kategorien finnes allerede.');
    const base = name.toLocaleLowerCase('nb').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '') || 'kategori';
    let key = base;
    for (let i = 2; Categories.all().some(c => c.key === key); i++) key = `${base}-${i}`;
    Categories.set([...Categories.all(), { key, name }]);
    categoriesDirty = true;
    renderCategories();
    $('filter').value = key;
    renderCategories();
    renderList();
    updatePending();
  }

  async function renameCategory() {
    const key = $('filter').value;
    const name = await ask('Nytt navn på kategorien', { input: true, value: Categories.name(key), ok: 'Lagre' });
    if (!name) return;
    if (nameTaken(name, key)) return toast('Denne kategorien finnes allerede.');
    Categories.set(Categories.all().map(c => c.key === key ? { key, name } : c));
    categoriesDirty = true;
    renderCategories();
    renderList();
    updatePending();
  }

  async function deleteCategory() {
    const key = $('filter').value;
    const fallback = Categories.name(Categories.FALLBACK);
    if (!await ask(`Slette kategorien «${Categories.name(key)}»? Shaderne flyttes til «${fallback}».`, { ok: 'Slett' })) return;
    for (const entry of index.filter(e => e.category === key)) {
      entry.category = Categories.FALLBACK;
      if (details.has(entry.id)) details.get(entry.id).category = Categories.FALLBACK;
    }
    Categories.set(Categories.all().filter(c => c.key !== key));
    categoriesDirty = true;
    $('filter').value = '';
    renderCategories();
    renderList();
    updatePending();
  }

  function compile(renderer, canvas, shader) {
    try {
      renderer.load(project(shader));
    } catch (err) {
      return { reason: err.message.split('\n').slice(0, 2).join(' ') };
    }
    renderer.pause();
    for (let frame = 0; frame <= 30; frame++) renderer.renderFrameAt(frame * 4 / 30, frame, 4 / 30);
    const small = document.createElement('canvas');
    small.width = 192;
    small.height = 108;
    small.getContext('2d').drawImage(canvas, 0, 0, 192, 108);
    return { reason: null, thumb: small.toDataURL('image/jpeg', 0.75).split(',')[1] };
  }

  function buildFiles() {
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 450;
    const renderer = recompile.size ? new ShaderToyRuntime(canvas) : null;
    const files = [];
    for (const id of changed) {
      const shader = details.get(id);
      const listed = index.find(e => e.id === id);
      if (recompile.has(id)) {
        const result = compile(renderer, canvas, shader);
        shader.unsupported = listed.unsupported = result.reason !== null;
        shader.unsupportedReason = result.reason;
        files.push(result.thumb
          ? { path: `data/thumbs/${id}.jpg`, base64: result.thumb }
          : { path: `data/thumbs/${id}.jpg`, remove: true });
      }
      files.push({ path: `data/shaders/${id}.json`, content: JSON.stringify(shader) });
    }
    if (renderer) renderer.unload();
    for (const id of removed) {
      files.push({ path: `data/shaders/${id}.json`, remove: true });
      files.push({ path: `data/thumbs/${id}.jpg`, remove: true });
    }
    files.push({ path: 'data/shaders.json', content: JSON.stringify(index) });
    files.push({ path: 'data/categories.json', content: JSON.stringify(Categories.all()) });
    return files;
  }

  async function publish() {
    if (!dirty() || !await ask('Publisere endringene for alle besøkende?', { ok: 'Publiser' })) return;
    setBusy(true, 'Publiserer …');
    try {
      if (await repo.head() !== head) throw new Error('Depotet er endret i mellomtiden. Forkast og prøv igjen.');
      head = await repo.commit(head, buildFiles(), 'Update site content from admin');
      changed.clear();
      recompile.clear();
      removed.clear();
      categoriesDirty = false;
      renderList();
      toast('Publisert. Nettstedet oppdateres om noen minutter.');
    } catch (err) {
      console.error(err);
      toast(`Kunne ikke publisere: ${err.message}`);
    }
    setBusy(false);
  }

  function bind() {
    $('search').addEventListener('input', renderList);
    $('filter').addEventListener('change', () => { renderCategories(); renderList(); });
    $('list').addEventListener('click', (e) => {
      const button = e.target.closest('button');
      if (button) select(button.dataset.id);
    });
    $('btn-new').addEventListener('click', newShader);
    $('btn-import').addEventListener('click', () => $('import-input').click());
    $('import-input').addEventListener('change', async () => {
      await importFiles([...$('import-input').files]);
      $('import-input').value = '';
    });
    $('btn-delete').addEventListener('click', deleteShader);
    $('btn-cat-new').addEventListener('click', createCategory);
    $('btn-cat-rename').addEventListener('click', renameCategory);
    $('btn-cat-delete').addEventListener('click', deleteCategory);
    $('btn-publish').addEventListener('click', publish);
    $('btn-discard').addEventListener('click', async () => {
      if (!await ask('Forkaste alle upubliserte endringer?', { ok: 'Forkast' })) return;
      setBusy(true, 'Laster …');
      try { await loadData(); } catch (err) { toast(err.message); }
      setBusy(false);
    });
    $('btn-logout').addEventListener('click', () => location.reload());

    $('code').addEventListener('input', () => {
      passes(selected)[pass].set($('code').value);
      recompile.add(selected.id);
      if (markChanged(selected)) renderList();
      clearTimeout(previewTimer);
      previewTimer = setTimeout(runPreview, 700);
    });
    $('prop-name').addEventListener('change', () => {
      const name = $('prop-name').value.trim();
      if (!name) { $('prop-name').value = Categories.label(selected); return; }
      selected.name = name;
      markChanged(selected);
      renderList();
    });
    $('prop-author').addEventListener('change', () => {
      selected.author = $('prop-author').value.trim();
      markChanged(selected);
      renderList();
    });
    $('prop-category').addEventListener('change', () => {
      selected.category = $('prop-category').value;
      markChanged(selected);
      renderList();
    });
    window.addEventListener('beforeunload', (e) => { if (dirty()) e.preventDefault(); });
  }

  function savedToken() {
    return localStorage.getItem(TOKEN_KEY) || '';
  }

  function showTokenField() {
    const known = !!savedToken();
    $('token-field').hidden = $('token-hint').hidden = known;
    $('btn-forget').hidden = !known;
  }

  async function login(event) {
    event.preventDefault();
    const button = $('login-form').querySelector('.btn-primary');
    const error = $('login-error');
    error.hidden = true;
    button.disabled = true;
    try {
      if (!await checkPassword($('login-user').value.trim(), $('login-password').value)) throw new Error('Feil brukernavn eller passord.');
      const token = savedToken() || $('login-token').value.trim();
      if (!token) throw new Error('Skriv inn GitHub-nøkkelen.');
      repo = new GitHubRepo(token);
      await repo.verify();
      localStorage.setItem(TOKEN_KEY, token);
      await loadData();
      try { preview = new ShaderToyRuntime($('preview')); } catch (err) { toast(err.message); }
      $('login').hidden = true;
      $('app').hidden = false;
      $('login-form').reset();
    } catch (err) {
      if (err.status === 401) {
        localStorage.removeItem(TOKEN_KEY);
        showTokenField();
      }
      error.textContent = err.message;
      error.hidden = false;
    }
    button.disabled = false;
  }

  $('login-form').addEventListener('submit', login);
  $('btn-forget').addEventListener('click', () => {
    localStorage.removeItem(TOKEN_KEY);
    showTokenField();
  });
  showTokenField();
  bind();
})();
