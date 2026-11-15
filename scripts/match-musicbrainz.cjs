const { readFile, stat } = require('node:fs/promises');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { matchMusicBrainz, matchMusicBrainzBatch } = require('../src/musicbrainz-match.cjs');
const { createMusicBrainzCatalog } = require('../src/musicbrainz-postgres.cjs');
const { lastFmIdentity } = require('../src/lastfm-identity.cjs');
const { defaultEditionFor, resolveDefaultEditions } = require('../src/musicbrainz-editions.cjs');
const { refreshScrobblePlaytime } = require('../src/scrobble-library.cjs');

async function generateHistoryCatalog(directory, history, output, resume) {
  const { lastFmSourceKey, readLastFmInputs, readLastFmCatalogKeys, saveLastFmCatalog } = require('../src/lastfm-catalog.cjs');
  const inputs = readLastFmInputs(history);
  saveLastFmCatalog(output, [], []);
  const saved = resume ? readLastFmCatalogKeys(output) : new Set();
  const pending = inputs.filter(input => !saved.has(lastFmSourceKey(input)));
  let next = 0;
  let completed = inputs.length - pending.length;
  let failed = 0;
  process.stderr.write('Catalog progress ' + completed + '/' + inputs.length + '\n');

  async function worker() {
    let catalog;
    async function processBatch(batch, retry = true) {
      let matches;
      try {
        catalog ??= createMusicBrainzCatalog(directory, { persistent: true });
        matches = await matchMusicBrainzBatch(batch, catalog);
      } catch (error) {
        catalog?.close();
        catalog = undefined;
        if (batch.length > 1) {
          const middle = Math.floor(batch.length / 2);
          await processBatch(batch.slice(0, middle));
          await processBatch(batch.slice(middle));
        } else if (retry) {
          await processBatch(batch, false);
        } else {
          failed++;
          if (failed <= 12) process.stderr.write('Lookup failed for ' + JSON.stringify(batch[0]) + ' ' + error.message + '\n');
          if (failed >= 20 && completed === inputs.length - pending.length) throw error;
        }
        return;
      }
      saveLastFmCatalog(output, batch, matches);
      completed += batch.length;
      process.stderr.write('Catalog progress ' + completed + '/' + inputs.length + '\n');
    }
    try {
      while (next < pending.length) {
        const start = next;
        next += 64;
        await processBatch(pending.slice(start, next));
      }
    } finally {
      catalog?.close();
    }
  }

  await Promise.all(Array.from({ length: Math.min(4, Math.ceil(pending.length / 64)) }, worker));
  if (failed) throw new Error(failed + ' inputs could not be queried. Rerun with --resume to retry them.');
  return { inputs: inputs.length, saved: completed, catalog: output };
}

async function readSpotifyAlbumLinks(catalog, editions) {
  const links = new Map();
  for (let index = 0; index < editions.length; index += 256) {
    for (const { albumMbid, spotifyAlbumId } of await catalog.spotifyAlbums(editions.slice(index, index + 256))) {
      links.set(albumMbid, spotifyAlbumId);
    }
  }
  return links;
}

async function updateDefaultEditions(directory, output, country) {
  const { readAlbumObservations, saveDefaultEditions } = require('../src/lastfm-catalog.cjs');
  const observations = readAlbumObservations(output);
  const catalog = createMusicBrainzCatalog(directory, { persistent: observations.length > 0 });
  try {
    const choices = await resolveDefaultEditions(observations, catalog, country);
    const editions = [...choices].map(([albumMbid, edition]) => ({ albumMbid, releaseMbid: edition.mbid }));
    const links = await readSpotifyAlbumLinks(catalog, editions);
    for (const [albumMbid, spotifyAlbumId] of links) choices.get(albumMbid).spotifyAlbumId = spotifyAlbumId;
    saveDefaultEditions(output, choices);
    return choices;
  } finally {
    catalog.close();
  }
}

async function main() {
  const { positionals: [directory, inputFile, extra], values } = parseArgs({
    allowPositionals: true,
    options: {
      'lastfm-catalog': { type: 'string' },
      'lastfm-history': { type: 'string' },
      'default-editions-only': { type: 'boolean' },
      'spotify-links-only': { type: 'boolean' },
      country: { type: 'string', default: 'US' },
      resume: { type: 'boolean' },
    },
  });
  const history = values['lastfm-history'];
  const output = values['lastfm-catalog'];
  const editionsOnly = values['default-editions-only'];
  const spotifyOnly = values['spotify-links-only'];
  const country = values.country.toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new Error('Pass a two-letter country code such as US or GB.');
  if (!directory || extra || (values.resume && !history) || (history && (inputFile || !output)) ||
      ((editionsOnly || spotifyOnly) && (inputFile || history || !output)) || (editionsOnly && spotifyOnly)) {
    throw new Error('Usage: node scripts/match-musicbrainz.cjs <MusicBrainz directory> [input JSON file] [--lastfm-catalog <SQLite file>]\n' +
      'To match saved scrobbles, use --lastfm-history <library.sqlite> --lastfm-catalog <output.sqlite>.\n' +
      'To refresh editions or Spotify links in an existing catalog, use --default-editions-only or --spotify-links-only with --lastfm-catalog <output.sqlite>.');
  }
  if (spotifyOnly) {
    const { readDefaultEditionIds, saveSpotifyAlbumIds } = require('../src/lastfm-catalog.cjs');
    const editions = readDefaultEditionIds(output);
    const catalog = createMusicBrainzCatalog(directory, { persistent: editions.length > 0 });
    try {
      const links = await readSpotifyAlbumLinks(catalog, editions);
      saveSpotifyAlbumIds(output, editions, links);
      process.stdout.write(JSON.stringify({ catalog: output, albums: editions.length, spotifyLinks: links.size }, null, 2) + '\n');
    } finally {
      catalog.close();
    }
    return;
  }
  if (editionsOnly) {
    const editions = await updateDefaultEditions(directory, output, country);
    refreshScrobblePlaytime(path.join(path.dirname(output), 'library.sqlite'), output);
    process.stdout.write(JSON.stringify({ catalog: output, defaultEditions: editions.size, country }, null, 2) + '\n');
    return;
  }
  if (history) {
    const source = await stat(history, { bigint: true });
    const destination = await stat(output, { bigint: true }).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (destination && source.dev === destination.dev && source.ino === destination.ino) {
      throw new Error('Choose a separate SQLite file for the Last.fm catalog.');
    }
    const summary = await generateHistoryCatalog(directory, history, output, values.resume);
    const editions = await updateDefaultEditions(directory, output, country);
    refreshScrobblePlaytime(history, output);
    process.stdout.write(JSON.stringify({ ...summary, defaultEditions: editions.size, country }, null, 2) + '\n');
    return;
  }
  let json = '';
  if (inputFile) {
    json = await readFile(inputFile, 'utf8');
  } else {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) json += chunk;
  }
  const input = JSON.parse(json.replace(/^\uFEFF/u, ''));
  const inputs = Array.isArray(input) ? input : [input];
  if (!inputs.every(item => item && typeof item === 'object' && !Array.isArray(item))) {
    throw new Error('Expected a metadata object or an array of metadata objects.');
  }
  const catalog = createMusicBrainzCatalog(directory);
  const matches = Array.isArray(input)
    ? await matchMusicBrainzBatch(inputs, catalog)
    : [await matchMusicBrainz(input, catalog)];
  let editions;
  if (output) {
    const { saveLastFmCatalog } = require('../src/lastfm-catalog.cjs');
    saveLastFmCatalog(output, inputs, matches);
    editions = await updateDefaultEditions(directory, output, country);
    refreshScrobblePlaytime(path.join(path.dirname(output), 'library.sqlite'), output);
    matches.forEach((match, index) => { match.lastfm = lastFmIdentity(inputs[index]); });
  } else {
    const observations = matches.filter(match => match.album.match).map(match => ({
      albumMbid: match.album.match.mbid,
      recordingMbid: match.conflicts.length ? null : match.track.match?.mbid,
    }));
    editions = await resolveDefaultEditions(observations, catalog, country);
  }
  for (const match of matches) match.defaultEdition = defaultEditionFor(match, editions);
  process.stdout.write(JSON.stringify(Array.isArray(input) ? matches : matches[0], null, 2) + '\n');
}

main().catch(error => {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
});
