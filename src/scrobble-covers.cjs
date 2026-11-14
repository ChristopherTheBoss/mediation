const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { imageType } = require('./artwork.cjs');

const maxBytes = 1024 * 1024;
const thumbnailSize = 150;
const cacheSuffix = '-fit-' + thumbnailSize + '.png';
const mbid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function readCover(file) {
  try {
    const stat = await fs.stat(file);
    if (stat.isFile() && stat.size <= maxBytes) {
      const data = await fs.readFile(file);
      if (imageType(data)) return data;
    }
  } catch {}
  return null;
}

function resizeCover(data, nativeImage) {
  if (!data) return null;
  const image = nativeImage.createFromBuffer(data);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const scale = thumbnailSize / Math.max(width, height);
  const resized = image.resize({
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    quality: 'best',
  });
  return resized.isEmpty() ? null : resized.toPNG();
}

function removeCachedPadding(data, nativeImage) {
  if (!data) return null;
  const image = nativeImage.createFromBuffer(data);
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  if (width !== thumbnailSize || height !== thumbnailSize) return resizeCover(data, nativeImage);
  const pixels = image.toBitmap();
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  // The old cache centered covers with up to one extra pixel on the right or bottom.
  const centered = (before, after) => after === before || after === before + 1;
  const fullWidth = left === 0 && right === width - 1;
  const fullHeight = top === 0 && bottom === height - 1;
  if ((fullWidth && !fullHeight && centered(top, height - 1 - bottom)) ||
      (fullHeight && !fullWidth && centered(left, width - 1 - right))) {
    return image.crop({ x: left, y: top, width: right - left + 1, height: bottom - top + 1 }).toPNG();
  }
  return data;
}

async function downloadCover(fetch, resource, cancellation) {
  let url = new URL(resource, 'https://coverartarchive.org');
  const timeout = AbortSignal.timeout(10000);
  const signal = cancellation ? AbortSignal.any([timeout, cancellation]) : timeout;
  for (let hop = 0; hop < 6; hop++) {
    if (!/^(coverartarchive\.org|(?:[a-z0-9-]+\.)*archive\.org)$/i.test(url.hostname) ||
        url.protocol !== 'https:' || url.port || url.username || url.password) return null;
    const response = await fetch(url.href, { signal, redirect: 'manual', credentials: 'omit' });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) return null;
      url = new URL(location, url);
      if (url.protocol === 'http:') url.protocol = 'https:';
      continue;
    }
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();
      throw new Error('Cover download failed.');
    }
    let bytes = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      bytes += chunk.length;
      if (bytes > maxBytes) return null;
      chunks.push(chunk);
    }
    const data = Buffer.concat(chunks, bytes);
    return imageType(data) ? data : null;
  }
  return null;
}

class ScrobbleCovers {
  constructor(directory, { nativeImage, fetch = globalThis.fetch }) {
    this.directory = path.join(directory, 'scrobble-covers');
    this.nativeImage = nativeImage;
    this.fetch = fetch;
    this.pending = new Map();
    this.misses = new Map();
    this.background = null;
  }

  async cachedKeys() {
    const files = await fs.readdir(this.directory, { withFileTypes: true }).catch(() => []);
    return files.filter(file => file.isFile() && file.name.endsWith(cacheSuffix))
      .map(file => file.name.slice(0, -cacheSuffix.length))
      .filter(key => key.length === 73 && mbid.test(key.slice(0, 36)) && mbid.test(key.slice(37)));
  }

  async load(release, album, key, signal) {
    const legacy = path.join(this.directory, key);
    const padded = legacy + '-' + thumbnailSize + '.png';
    const file = legacy + cacheSuffix;
    const saved = await readCover(file);
    if (saved) return saved;
    const original = await readCover(legacy);
    const square = original ? null : await readCover(padded);
    signal?.throwIfAborted();
    const resize = data => resizeCover(data, this.nativeImage);
    const data = resize(original) ||
      removeCachedPadding(square, this.nativeImage) ||
      resize(await downloadCover(this.fetch, '/release/' + release + '/front-250', signal)) ||
      resize(await downloadCover(this.fetch, '/release-group/' + album + '/front-250', signal));
    signal?.throwIfAborted();
    if (!data) return null;
    try {
      await fs.mkdir(this.directory, { recursive: true });
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temporary, data);
        await fs.rename(temporary, file);
        if (original) await fs.rm(legacy, { force: true });
        if (square) await fs.rm(padded, { force: true });
      } finally {
        await fs.rm(temporary, { force: true });
      }
    } catch {}
    return data;
  }

  cancelPrefetch() {
    this.background?.abort();
  }

  async prefetch(release, album) {
    if (this.background && !this.background.signal.aborted) return null;
    const controller = new AbortController();
    this.background = controller;
    try {
      const response = await this.response(release, album, { signal: controller.signal });
      await response.body?.cancel();
      if (controller.signal.aborted) return null;
      return response.ok && !!await readCover(path.join(this.directory, release + '-' + album + cacheSuffix));
    } finally {
      if (this.background === controller) this.background = null;
    }
  }

  async response(release, album, { cacheOnly = false, signal } = {}) {
    if (!mbid.test(release) || !mbid.test(album)) return new Response(null, { status: 404 });
    const key = release + '-' + album;
    if (cacheOnly) {
      const data = await readCover(path.join(this.directory, key + cacheSuffix));
      return data ? new Response(data, { headers: { 'Content-Type': imageType(data) } })
        : new Response(null, { status: 404 });
    }
    if ((this.misses.get(key) || 0) > Date.now()) return new Response(null, { status: 404 });
    let entry = this.pending.get(key);
    if (!entry || entry.signal?.aborted) {
      entry = { signal };
      const request = this.load(release, album, key, signal).then(data => {
        if (!data) {
          if (this.misses.size >= 1024) this.misses.delete(this.misses.keys().next().value);
          this.misses.set(key, Date.now() + 15 * 60 * 1000);
        }
        return data;
      }).finally(() => { if (this.pending.get(key)?.request === request) this.pending.delete(key); });
      entry.request = request;
      this.pending.set(key, entry);
    }
    try {
      const data = await entry.request;
      return data ? new Response(data, { headers: { 'Content-Type': imageType(data) } })
        : new Response(null, { status: 404 });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
}

module.exports = { ScrobbleCovers };
