(function (global) {
  const FALLBACK = 'divers';
  let list = [];

  const name = (key) => (list.find(c => c.key === key) || {}).name || key;

  global.Categories = {
    FALLBACK,
    name,
    set(items) { list = items; },
    all: () => list,
    sorted: () => [...list].sort((a, b) => a.name.localeCompare(b.name, 'nb')),
    label: (entry) => entry.name || (entry.num ? `${name(entry.category)} ${entry.num}` : entry.title)
  };
})(window);
