const { createMusicBrainzCatalog, defaultMusicBrainzDirectory } = require('./musicbrainz-postgres.cjs');

function albumLink(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
        !/^[a-z0-9-]+\.bandcamp\.com$/i.test(url.hostname) || !/^\/album\/[^/?#]+/.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

function createBandcampSearch({
  openExternal,
  musicBrainzDirectory = defaultMusicBrainzDirectory(),
  openCatalog = createMusicBrainzCatalog,
}) {
  const links = new Map();

  async function lookup(id) {
    const catalog = openCatalog(musicBrainzDirectory);
    try {
      const urls = await catalog.bandcampAlbum(id);
      return urls.map(albumLink).find(Boolean) ?? null;
    } finally {
      catalog.close();
    }
  }

  return {
    async open(album) {
      if (!album || typeof album.title !== 'string' || typeof album.artist !== 'string' ||
          !album.title.trim()) throw new Error('An album title and artist are required for Bandcamp.');
      const id = album.id;
      let target = null;
      if (typeof id === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
        if (!links.has(id)) {
          const pending = lookup(id).catch(() => {
            links.delete(id);
            return null;
          });
          links.set(id, pending);
        }
        target = await links.get(id);
      }
      if (!target) {
        const url = new URL('https://bandcamp.com/search');
        url.search = new URLSearchParams({
          q: [album.artist.trim(), album.title.trim()].filter(Boolean).join(' '),
          item_type: 'a',
        });
        target = url.href;
      }
      await openExternal(target);
    },
  };
}

module.exports = { createBandcampSearch };
