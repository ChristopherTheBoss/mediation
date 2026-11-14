const { splitArtistMetadata, splitAlbumMetadata, splitTitleMetadata } = require('./title-metadata.cjs');

const mbidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const recordingVariants = new Set(['live', 'mix', 'edit', 'performance', 'speed', 'version']);

function mbid(value) {
  const id = text(value).toLowerCase();
  return mbidPattern.test(id) && id !== '00000000-0000-0000-0000-000000000000' ? id : null;
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveInteger(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 2147483647 ? value : null;
}

function normalize(value) {
  return text(value).normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'")
    .replace(/[‐‑–—]/g, '-').replace(/\s+/g, ' ').toLowerCase();
}

function normalizeConjunction(value) {
  return normalize(value).replace(/(^| )(&|and)(?= |$)/gu, '$1and');
}

function names(raw, base) {
  return [...new Set([raw, base].filter(Boolean))];
}

function similar(left, right) {
  if (Math.min(left.length, right.length) < 5 || Math.abs(left.length - right.length) > 2) return false;
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 0; i < left.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < right.length; j++) {
      next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + Number(left[i] !== right[j])));
    }
    row = next;
  }
  return row[right.length] <= (Math.max(left.length, right.length) >= 12 ? 2 : 1);
}

function nameEvidence(raw, base, values) {
  const originals = values.map(normalize).filter(Boolean);
  const wanted = normalize(raw);
  const cleaned = normalize(base);
  if (wanted && originals.includes(wanted)) return { code: 'name', points: 58 };
  if (cleaned && originals.includes(cleaned)) return { code: 'base-name', points: 42 };
  if (cleaned && originals.some(candidate => similar(cleaned, candidate))) return { code: 'similar-name', points: 24 };
  return null;
}

function score(candidate, evidence, eligible, direct = false) {
  const signals = evidence.filter(Boolean);
  return { ...candidate, signals, score: signals.reduce((total, signal) => total + signal.points, 0), eligible: Boolean(eligible), direct };
}

function signal(code, points) {
  return { code, points };
}

function rank(candidates, requested, suppliedMbid) {
  const sorted = candidates.sort((left, right) => Number(right.direct) - Number(left.direct) ||
    right.score - left.score || left.mbid.localeCompare(right.mbid));
  const [best, next] = sorted;
  const matched = best?.eligible && (!next || (best.direct ? !next.direct : best.score - next.score >= 12));
  const status = matched ? 'matched' : best ? 'ambiguous' : requested ? 'no-match' : 'insufficient-context';
  return {
    status, match: matched ? best : null, candidates: sorted.slice(0, 8),
    suppliedMbid, resolvedMbid: suppliedMbid && best?.direct ? (best.trackMbid ?? best.mbid) : null,
  };
}

function contextIds(stage) {
  return stage.match ? [stage.match.id] : stage.candidates.slice(0, 6).map(candidate => candidate.id);
}

function overlaps(credit, artistIds) {
  return credit.some(artist => artistIds.includes(artist.id));
}

function scoreArtist(candidate, metadata) {
  const name = nameEvidence(metadata.rawArtist, metadata.baseArtist, [candidate.name, ...candidate.aliases]);
  const direct = candidate.idMatch;
  const anchor = candidate.recordingArtist;
  return score(candidate, [
    direct && signal('artist-mbid', 120),
    name,
    anchor && signal('recording-artist-credit', 28),
    candidate.releaseArtist && signal('release-artist-credit', 12),
  ], direct || (anchor && (!metadata.rawArtist || name)) || name?.points >= 42, direct);
}

function scoreAlbum(candidate, metadata, artistIds, albumArtist, releaseYear) {
  const editionNames = candidate.editions.map(edition => edition.name);
  const name = nameEvidence(metadata.rawAlbum, metadata.baseAlbum, [candidate.name, ...editionNames]);
  const explicitArtist = albumArtist && candidate.credit.some(credit =>
    [credit.name, credit.canonicalName].some(name => normalize(name) === normalize(albumArtist)));
  const artist = !albumArtist && overlaps(candidate.credit, artistIds);
  const year = releaseYear && candidate.editions.some(edition => edition.years.includes(releaseYear));
  const direct = candidate.idMatch || candidate.trackRelease;
  return score(candidate, [
    candidate.idMatch && signal('album-mbid', 120),
    candidate.trackRelease && signal('track-mbid-release', 85),
    name,
    explicitArtist && signal('album-artist-tag', 36),
    artist && signal('album-artist', 28),
    candidate.recordingOnAlbum && signal('recording-mbid-on-album', 31),
    year && signal('release-year', 14),
  ], direct || Boolean(name && (artist || explicitArtist || candidate.recordingOnAlbum || (year && name.points >= 42))), Boolean(candidate.idMatch));
}

function creditEvidence(featuredCredits, credit) {
  const names = new Set(credit.flatMap(artist => [normalize(artist.name), normalize(artist.canonicalName)]));
  return featuredCredits.some(value => {
    const cleaned = normalize(value);
    if (names.has(cleaned)) return true;
    const parts = cleaned.split(/\s*(?:&|,|\band\b|\s\+\s)\s*/u).filter(Boolean);
    return parts.length > 1 && parts.every(name => names.has(name));
  });
}

function versionEvidence(wanted, names) {
  const candidates = names.flatMap(value => splitTitleMetadata(value).suffixes);
  const variants = wanted.filter(item => recordingVariants.has(item.type));
  const matches = variants.every(item => candidates.some(candidate => {
    if (candidate.type !== item.type) return false;
    if (item.year && candidate.year) return candidate.year === item.year;
    if (item.type === 'live' && !item.year && !item.details) return true;
    if (item.type === 'mix' && !item.name && !item.remixer) return true;
    const detail = value => normalize(value.name || value.details || value.speed || value.label);
    return detail(candidate) === detail(item) || normalize(candidate.label) === normalize(item.label);
  }));
  return { exact: variants.length > 0 && matches, unresolved: !matches };
}

function scoreTrack(row, context, allowConjunction = false) {
  const { title, artistIds, albumIds, namedAlbumIds, trustedAlbum, featuredCredits,
    durationMs, trackNumber, discNumber, releaseYear } = context;
  const candidateNames = [row.name, row.trackName].filter(Boolean);
  const parsedNames = candidateNames.map(value => splitTitleMetadata(value).baseTitle);
  const name = nameEvidence(title.rawTitle, title.baseTitle, candidateNames);
  const baseName = nameEvidence(title.baseTitle, title.baseTitle, parsedNames);
  const ordinaryName = name && (!baseName || name.points >= baseName.points)
    ? name : baseName && { code: 'base-name', points: Math.min(baseName.points, 42) };
  const conjunction = allowConjunction && candidateNames.some(value =>
    normalize(value) !== normalize(title.rawTitle) &&
    normalizeConjunction(value) === normalizeConjunction(title.rawTitle));
  const comparableName = conjunction && (ordinaryName?.points ?? 0) < 50
    ? signal('title-conjunction', 50) : ordinaryName;
  const artist = overlaps(row.credit, artistIds);
  const album = albumIds.includes(row.releaseGroupId);
  const selectedAlbum = album && trustedAlbum === row.releaseGroupId;
  const guest = creditEvidence(featuredCredits, row.credit);
  const versionNames = row.comment ? [...candidateNames, 'Recording - ' + row.comment] : candidateNames;
  const version = versionEvidence(title.suffixes, versionNames);
  const candidateLength = row.trackLength ?? row.length;
  const durationDelta = durationMs && candidateLength ? Math.abs(durationMs - candidateLength) : null;
  const closeDuration = durationDelta !== null && durationDelta <= 3000;
  const farDuration = durationDelta !== null && durationDelta > Math.max(10000, durationMs * 0.08);
  const trackPosition = Boolean(trackNumber && row.trackPosition === trackNumber);
  const discPosition = Boolean(discNumber && row.discPosition === discNumber);
  const positionConflict = Boolean(
    (trackNumber && row.trackPosition && !trackPosition) || (discNumber && row.discPosition && !discPosition),
  );
  const releaseDate = releaseYear && row.releaseYears?.includes(releaseYear);
  const matchingPosition = selectedAlbum && trackPosition && !positionConflict;
  const corroborated = artist || selectedAlbum || namedAlbumIds.includes(row.releaseGroupId) || guest ||
    (album && closeDuration);
  const matchesName = comparableName && (comparableName.points >= 42 || (album && (artist || closeDuration)));
  const eligible = row.idMatch || (!farDuration && !positionConflict &&
    (!version.unresolved || name?.code === 'name') &&
    ((matchesName && corroborated) || (!title.rawTitle && matchingPosition)));
  return score(row, [
    row.idMatch && signal(row.trackIdMatch ? 'release-track-mbid' : 'recording-mbid', 120),
    comparableName,
    artist && signal('track-artist', 28),
    album && signal('album-context', selectedAlbum ? 23 : 12),
    guest && signal('featured-artist-credit', 15),
    version.exact && signal('recording-version', 18),
    version.unresolved && name?.code !== 'name' && signal('unverified-recording-version', -25),
    closeDuration && signal('duration', 13),
    farDuration && signal('duration-conflict', -28),
    trackPosition && signal('track-position', 14),
    discPosition && signal('disc-position', 8),
    positionConflict && signal('position-conflict', -24),
    releaseDate && signal('release-year', 10),
  ], Boolean(eligible), Boolean(row.idMatch));
}

function groupRecordings(rows) {
  const recordings = new Map();
  for (const row of rows) {
    const existing = recordings.get(row.mbid);
    const appearances = existing?.appearances ?? new Map();
    if (row.trackMbid && (!appearances.has(row.trackMbid) || row.score > appearances.get(row.trackMbid).score)) {
      appearances.set(row.trackMbid, {
        mbid: row.trackMbid, releaseMbid: row.releaseMbid, releaseName: row.releaseName,
        releaseGroupId: row.releaseGroupId,
        discPosition: row.discPosition, trackPosition: row.trackPosition,
        score: row.score, direct: Boolean(row.trackIdMatch),
      });
    }
    if (!existing || (Number(row.direct) - Number(existing.best.direct) || row.score - existing.best.score) > 0) {
      recordings.set(row.mbid, { best: row, appearances });
    }
  }
  return [...recordings.values()].map(({ best, appearances }) => {
    const editions = [...appearances.values()].sort((left, right) => Number(right.direct) - Number(left.direct) ||
      right.score - left.score || left.mbid.localeCompare(right.mbid));
    return {
      id: best.id, mbid: best.mbid, name: best.name, comment: best.comment, length: best.length,
      credit: best.credit, score: best.score, signals: best.signals, direct: best.direct, eligible: best.eligible,
      trackMbid: editions.find(edition => edition.direct)?.mbid ?? null,
      appearances: editions.slice(0, 8),
    };
  });
}

function indexAlbumTracks(rows) {
  if (!rows) return null;
  const titles = new Map(), conjunctions = new Map(), positions = new Map();
  function add(index, key, row) {
    if (!key) return;
    if (!index.has(key)) index.set(key, new Set());
    index.get(key).add(row);
  }
  for (const row of rows) {
    for (const value of [row.name, row.trackName].filter(Boolean)) {
      add(titles, normalize(value), row);
      add(titles, normalize(splitTitleMetadata(value).baseTitle), row);
      add(conjunctions, normalizeConjunction(value), row);
    }
    add(positions, row.trackPosition, row);
  }
  return { titles, conjunctions, positions };
}

function matchAlbumTrack(index, context) {
  if (!index) return null;
  const { title, trackNumber } = context;
  const exact = title.rawTitle
    ? new Set([...(index.titles.get(normalize(title.rawTitle)) ?? []),
      ...(index.titles.get(normalize(title.baseTitle)) ?? [])])
    : index.positions.get(trackNumber) ?? [];
  const rankRows = (rows, allowConjunction) => {
    const scored = [...rows].map(row => scoreTrack(row, context, allowConjunction));
    return scored.some(row => row.eligible) ? rank(groupRecordings(scored), true, null) : null;
  };
  const result = rankRows(exact, false);
  if (result || !title.rawTitle) return result;
  return rankRows(index.conjunctions.get(normalizeConjunction(title.rawTitle)) ?? [], true);
}

async function matchWithCatalog(input, catalog, albumTrackIndex) {
  const artist = splitArtistMetadata(text(input.artist));
  const album = splitAlbumMetadata(text(input.album));
  const title = splitTitleMetadata(text(input.title));
  const ids = { artistMbid: mbid(input.artistMbid), albumMbid: mbid(input.albumMbid), trackMbid: mbid(input.trackMbid) };
  const albumArtist = splitArtistMetadata(text(input.albumArtist)).baseArtist;
  const releaseYear = positiveInteger(input.releaseYear);
  const artistNames = names(artist.rawArtist, artist.baseArtist);
  const albumNames = names(album.rawAlbum, album.baseAlbum);
  const titleNames = names(title.rawTitle, title.baseTitle);
  const artistRequested = Boolean(artistNames.length || ids.artistMbid || ids.trackMbid);
  const artists = artistRequested ? await catalog.artists({ ...ids, names: artistNames }) : [];
  const artistStage = rank(artists.map(candidate => scoreArtist(candidate, artist)), artistRequested, ids.artistMbid);
  const artistIds = contextIds(artistStage);

  const albumRequested = Boolean(albumNames.length || ids.albumMbid || ids.trackMbid);
  const albums = albumRequested ? await catalog.albums({ ...ids, names: albumNames, artistIds, albumArtist, releaseYear }) : [];
  const albumStage = rank(albums.map(candidate => scoreAlbum(candidate, album, artistIds, albumArtist, releaseYear)),
    Boolean(albumNames.length || ids.albumMbid), ids.albumMbid);
  const albumIds = contextIds(albumStage);
  const namedAlbumIds = albumStage.candidates.filter(candidate => albumIds.includes(candidate.id) &&
    candidate.signals.some(evidence => evidence.code === 'name' || evidence.code === 'base-name'))
    .map(candidate => candidate.id);
  const releaseIds = albumStage.match?.editions.filter(edition => edition.idMatch || edition.trackRelease)
    .map(edition => edition.id) ?? [];

  const trackNumber = positiveInteger(input.trackNumber);
  const discNumber = positiveInteger(input.discNumber) ?? positiveInteger(album.suffixes.find(item => item.type === 'disc')?.number);
  const durationMs = positiveInteger(input.durationMs);
  const featuredCredits = [...artist.suffixes, ...title.suffixes]
    .filter(item => item.type === 'featuredArtist').map(item => item.credit);
  const trackRequested = Boolean(titleNames.length || ids.trackMbid || (albumIds.length && trackNumber));
  const trackContext = {
    title, artistIds, albumIds, namedAlbumIds, trustedAlbum: albumStage.match?.id, featuredCredits,
    durationMs, trackNumber, discNumber, releaseYear,
  };
  const albumScope = trackRequested && albumStage.match && albumTrackIndex ? { albumIds, releaseIds } : null;
  let trackStage = albumScope && !ids.trackMbid &&
    matchAlbumTrack(await albumTrackIndex(albumScope), trackContext);
  if (!trackStage) {
    const rows = trackRequested ? await catalog.tracks({
      ...ids, names: titleNames, artistIds, albumIds, releaseIds, trackNumber, discNumber,
    }) : [];
    const tracks = rows.map(row => scoreTrack(row, trackContext));
    trackStage = rank(groupRecordings(tracks), trackRequested, ids.trackMbid);
  }
  if (albumScope && ids.trackMbid && !trackStage.resolvedMbid &&
      !trackStage.match?.signals.some(evidence => evidence.code === 'album-context')) {
    const albumResult = matchAlbumTrack(await albumTrackIndex(albumScope), trackContext);
    if (albumResult) trackStage = { ...albumResult, suppliedMbid: ids.trackMbid };
  }
  const conflicts = [];
  if (artistStage.match?.direct && trackStage.match?.direct && !overlaps(trackStage.match.credit, [artistStage.match.id])) {
    conflicts.push('artist-and-track-mbids-disagree');
  }
  let albumAlignment = null;
  if (albumStage.match?.direct && trackStage.match?.trackMbid) {
    const appearance = trackStage.match.appearances.find(row => row.direct);
    const release = albumStage.match.editions.find(edition => edition.idMatch);
    if (release && release.mbid === appearance.releaseMbid) {
      albumAlignment = 'exact-release';
    } else if (albumStage.match.recordingOnSuppliedRelease) {
      albumAlignment = 'recording-on-supplied-release';
    } else if (appearance.releaseGroupId === albumStage.match.id || albumStage.match.recordingOnAlbum) {
      albumAlignment = 'recording-on-album-group';
    } else {
      albumAlignment = 'recording-not-listed-on-album-group';
      conflicts.push('album-and-release-track-mbids-disagree');
    }
  }
  return { artist: artistStage, album: albumStage, track: trackStage, albumAlignment, conflicts };
}

function matchMusicBrainz(input, catalog) {
  const albumTrackIndex = catalog.albumTracks && (async context => indexAlbumTracks(await catalog.albumTracks(context)));
  return matchWithCatalog(input, catalog, albumTrackIndex);
}

function memoizeLookup(lookup, limit) {
  const cache = new Map();
  return async context => {
    const key = JSON.stringify(context);
    if (cache.has(key)) return cache.get(key);
    const value = await lookup(context);
    if (cache.size === limit) cache.delete(cache.keys().next().value);
    cache.set(key, value);
    return value;
  };
}

async function matchMusicBrainzBatch(inputs, catalog) {
  const cached = {
    artists: memoizeLookup(context => catalog.artists(context), 512),
    albums: memoizeLookup(context => catalog.albums(context), 512),
    tracks: memoizeLookup(context => catalog.tracks(context), 256),
  };
  const albumTrackIndex = catalog.albumTracks &&
    memoizeLookup(async context => indexAlbumTracks(await catalog.albumTracks(context)), 32);
  const ordered = inputs.map((input, index) => ({
    input, index, key: JSON.stringify([normalize(input.artist), mbid(input.artistMbid),
      normalize(input.album), mbid(input.albumMbid)]),
  })).sort((left, right) => left.key.localeCompare(right.key));
  const results = new Array(inputs.length);
  for (const { input, index } of ordered) {
    results[index] = await matchWithCatalog(input, cached, albumTrackIndex);
  }
  return results;
}

module.exports = { matchMusicBrainz, matchMusicBrainzBatch };
