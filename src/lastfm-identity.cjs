function lastFmAlbumId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const id = String(value).trim();
  return /^[1-9]\d*$/u.test(id) ? id : null;
}

function lastFmTrackUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.replace(/^(?:www\.)?last\.fm\//iu, 'https://$&'));
    if (!['http:', 'https:'].includes(url.protocol) ||
        !['last.fm', 'www.last.fm'].includes(url.hostname) ||
        url.username || url.password || url.port ||
        !/^\/music\/[^/]+\/_\/[^/]+\/?$/u.test(url.pathname)) return null;
    url.protocol = 'https:';
    return url.href;
  } catch {
    return null;
  }
}

function lastFmIdentity({ artist, title, lastfmAlbumId, lastfmTrackUrl }) {
  const segment = value => encodeURIComponent(value.toWellFormed()).replace(/%20/g, '+');
  const artistUrl = typeof artist === 'string' && artist.trim() && !/^\.{1,2}$/u.test(artist.trim())
    ? 'https://www.last.fm/music/' + segment(artist) : null;
  const generatedTrackUrl = artistUrl && typeof title === 'string' && title.trim() && !/^\.{1,2}$/u.test(title.trim())
    ? artistUrl + '/_/' + segment(title) : null;
  return {
    albumId: lastFmAlbumId(lastfmAlbumId),
    artistUrl,
    trackUrl: lastFmTrackUrl(lastfmTrackUrl) ?? generatedTrackUrl,
  };
}

module.exports = { lastFmAlbumId, lastFmTrackUrl, lastFmIdentity };
