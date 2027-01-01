(function (global) {
  const STORAGE_KEY = 'shadertoy-categories';
  const IMPORTED = 'imported';
  const PREFIX = 'u:';
  const NAMES = {
    [IMPORTED]: 'Importerte',
    divers: 'Diverse',
    raymarching: 'Raymarching',
    'retro-gaming': 'Retrospill',
    'retro-synthwave': 'Retro synthwave',
    'space-cosmos': 'Verdensrommet',
    tunnel: 'Tunneler',
    water: 'Vann'
  };
  const TITLES = {
    'caverne-voxel': 'Vokselhule',
    'fractale-lumineuse': 'Lysende fraktal',
    'stalker-tunnel': 'Stalker-tunnel',
    'tunnel-metamorphose': 'Tunnelmetamorfose'
  };

  function load() {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
      return { custom: data.custom || [], moved: data.moved || {} };
    } catch (err) {
      return { custom: [], moved: {} };
    }
  }

  const state = load();

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.warn(err);
    }
  }

  const original = (entry) => entry.imported ? IMPORTED : entry.category;
  const isCustom = (key) => key.startsWith(PREFIX);
  const name = (key) => isCustom(key) ? key.slice(PREFIX.length) : NAMES[key] || key;

  global.Categories = {
    IMPORTED,
    name,
    isCustom,
    key: (label) => PREFIX + label,
    title: (id, fallback) => TITLES[id] || fallback,
    custom: () => state.custom.map(label => PREFIX + label),
    of(entry) {
      const key = state.moved[entry.id];
      if (!key || (isCustom(key) && !state.custom.includes(key.slice(PREFIX.length)))) return original(entry);
      return key;
    },
    accepts: (entry, key) => key !== IMPORTED || !!entry.imported,
    add(label) {
      const wanted = label.toLocaleLowerCase('nb');
      const taken = [...Object.values(NAMES), ...state.custom].some(n => n.toLocaleLowerCase('nb') === wanted);
      if (taken) return false;
      state.custom.push(label);
      save();
      return true;
    },
    remove(key) {
      state.custom = state.custom.filter(label => PREFIX + label !== key);
      for (const id of Object.keys(state.moved)) {
        if (state.moved[id] === key) delete state.moved[id];
      }
      save();
    },
    move(entry, key) {
      if (key === original(entry)) delete state.moved[entry.id];
      else state.moved[entry.id] = key;
      save();
    },
    forget(id) {
      delete state.moved[id];
      save();
    }
  };
})(window);
