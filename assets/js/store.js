(function (global) {
  const DB_NAME = 'shadertoy-exemples';
  const STORE = 'shaders';
  const HIDDEN_KEY = 'shadertoy-hidden';
  let opening = null;

  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    return opening;
  }

  async function run(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = action(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });
  }

  function hidden() {
    try {
      return new Set(JSON.parse(localStorage.getItem(HIDDEN_KEY)) || []);
    } catch (err) {
      return new Set();
    }
  }

  global.ShaderStore = {
    all: () => run('readonly', s => s.getAll()),
    put: (shader) => run('readwrite', s => s.put(shader)),
    remove: (id) => run('readwrite', s => s.delete(id)),
    hidden,
    setHidden: (set) => localStorage.setItem(HIDDEN_KEY, JSON.stringify([...set]))
  };
})(window);
