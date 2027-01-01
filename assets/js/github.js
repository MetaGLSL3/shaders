(function (global) {
  const REPO = 'https://api.github.com/repos/MetaGLSL3/shaders';
  const BRANCH = 'main';

  class GitHubRepo {
    constructor(token) {
      this.token = token;
    }

    async request(path, options) {
      const opts = options || {};
      const response = await fetch(REPO + path, {
        method: opts.method || 'GET',
        cache: 'no-store',
        headers: {
          Accept: opts.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          Authorization: `Bearer ${this.token}`
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined
      });
      if (!response.ok) {
        const messages = {
          401: 'GitHub-nøkkelen er ugyldig eller utløpt.',
          403: 'GitHub-nøkkelen har ikke tilgang.',
          404: 'Fant ikke filen eller depotet. Sjekk tilgangen til nøkkelen.',
          422: 'Depotet er endret i mellomtiden. Last siden på nytt.'
        };
        const error = new Error(messages[response.status] || `GitHub svarte ${response.status}.`);
        error.status = response.status;
        throw error;
      }
      return opts.raw ? response.text() : response.json();
    }

    async verify() {
      const info = await this.request('');
      if (!info.permissions || !info.permissions.push) throw new Error('GitHub-nøkkelen kan ikke skrive til depotet.');
    }

    async head() {
      return (await this.request(`/git/ref/heads/${BRANCH}`)).object.sha;
    }

    read(path, ref) {
      return this.request(`/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${ref}`, { raw: true });
    }

    async commit(parent, files, message) {
      const base = (await this.request(`/git/commits/${parent}`)).tree.sha;
      const existing = new Set((await this.request(`/git/trees/${base}?recursive=1`)).tree.map(item => item.path));
      const tree = [];
      for (const file of files) {
        const item = { path: file.path, mode: '100644', type: 'blob' };
        if (file.remove) {
          if (!existing.has(file.path)) continue;
          item.sha = null;
        } else if (file.base64) {
          item.sha = (await this.request('/git/blobs', { method: 'POST', body: { content: file.base64, encoding: 'base64' } })).sha;
        } else {
          item.content = file.content;
        }
        tree.push(item);
      }
      const created = await this.request('/git/trees', { method: 'POST', body: { base_tree: base, tree } });
      const commit = await this.request('/git/commits', { method: 'POST', body: { message, tree: created.sha, parents: [parent] } });
      await this.request(`/git/refs/heads/${BRANCH}`, { method: 'PATCH', body: { sha: commit.sha, force: false } });
      return commit.sha;
    }
  }

  global.GitHubRepo = GitHubRepo;
})(window);
