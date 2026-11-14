function releaseDateSortKey(date) {
  if (!date) return '9999-99-99';
  if (date.length === 4) return date + '-07-02';
  if (date.length === 10) return date;

  const [year, month] = date.split('-').map(Number);
  // Add a Gregorian cycle so Date.UTC also treats years 0–99 literally.
  const daysInMonth = new Date(Date.UTC(year + 400, month, 0)).getUTCDate();
  const day = Math.floor((daysInMonth + 1) / 2);
  return date + '-' + String(day).padStart(2, '0');
}

function compareReleaseDates(left, right) {
  return releaseDateSortKey(left).localeCompare(releaseDateSortKey(right)) ||
    (right?.length ?? 0) - (left?.length ?? 0);
}

function compareEditions(left, right, country) {
  return Number(right.digital) - Number(left.digital) ||
    compareReleaseDates(left.date, right.date) ||
    Number(right.countries.includes(country)) - Number(left.countries.includes(country)) ||
    Number(right.originMatch) - Number(left.originMatch) ||
    right.coverage - left.coverage ||
    left.mbid.localeCompare(right.mbid);
}

function chooseDefaultEditions(editions, country = 'US') {
  const choices = new Map();
  for (const { dates, ...row } of editions) {
    const date = dates.reduce((earliest, candidate) =>
      compareReleaseDates(candidate, earliest) < 0 ? candidate : earliest, null);
    const edition = { ...row, date, coverage: Object.keys(row.tracks).length, preferredCountry: country };
    const current = choices.get(edition.albumMbid);
    if (!current || compareEditions(edition, current, country) < 0) {
      choices.set(edition.albumMbid, edition);
    }
  }
  return choices;
}

function defaultEditionFor(match, editions) {
  const edition = editions.get(match.album.match?.mbid);
  if (!edition) return null;
  const { tracks, ...summary } = edition;
  const occurrences = match.conflicts.length ? [] : tracks[match.track.match?.mbid];
  return { ...summary, trackMbid: occurrences?.length === 1 ? occurrences[0] : null };
}

async function resolveDefaultEditions(observations, catalog, country) {
  const albums = new Map();
  for (const { albumMbid, recordingMbid } of observations) {
    if (!albums.has(albumMbid)) albums.set(albumMbid, new Set());
    if (recordingMbid) albums.get(albumMbid).add(recordingMbid);
  }
  const groups = [...albums];
  const choices = new Map();
  for (let index = 0; index < groups.length; index += 32) {
    const batch = groups.slice(index, index + 32).flatMap(([albumMbid, recordings]) =>
      (recordings.size ? [...recordings] : [null]).map(recordingMbid => ({ albumMbid, recordingMbid })));
    const editions = await catalog.editions(batch);
    for (const [mbid, edition] of chooseDefaultEditions(editions, country)) choices.set(mbid, edition);
  }
  return choices;
}

module.exports = { chooseDefaultEditions, defaultEditionFor, resolveDefaultEditions };
