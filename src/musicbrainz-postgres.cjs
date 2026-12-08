const { execFile, spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');

function idsFor(table, inputField) {
  const id = "(SELECT (value->>'" + inputField + "')::uuid FROM input)";
  return 'SELECT id FROM ' + table + ' WHERE gid = ' + id +
    ' UNION SELECT new_id FROM ' + table + '_gid_redirect WHERE gid = ' + id;
}

function folded(sql) {
  return 'lower(musicbrainz_unaccent(' + sql + '))';
}

function creditFor(sql) {
  return "coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'mbid', a.gid, 'name', c.name," +
    " 'canonicalName', a.name, 'joinPhrase', c.join_phrase) ORDER BY c.position)" +
    ' FROM artist_credit_name c JOIN artist a ON a.id = c.artist WHERE c.artist_credit = ' + sql +
    "), '[]'::jsonb)";
}

function yearsFor(sql) {
  return 'ARRAY(SELECT date_year FROM release_country WHERE release = ' + sql +
    ' AND date_year IS NOT NULL UNION SELECT date_year FROM release_unknown_country WHERE release = ' +
    sql + ' AND date_year IS NOT NULL ORDER BY 1)';
}

function params(name) {
  return "SELECT jsonb_array_elements_text(value->'" + name + "')::integer AS id FROM input LIMIT 6";
}

function catalogSql(query, context) {
  const encoded = Buffer.from(JSON.stringify(context), 'utf8').toString('base64');
  return [
    'BEGIN READ ONLY;',
    "SET LOCAL statement_timeout = '25s';",
    'SET LOCAL search_path TO musicbrainz, public;',
    "WITH RECURSIVE input AS (SELECT convert_from(decode('" + encoded + "', 'base64'), 'UTF8')::jsonb AS value),",
    "names AS (SELECT jsonb_array_elements_text(value->'names') AS name FROM input LIMIT 2),",
    query,
    'COMMIT;',
  ].join('\n');
}

const artistSql = `
  artist_ids AS (${idsFor('artist', 'artistMbid')}),
  recording_ids AS (${idsFor('recording', 'trackMbid')}),
  track_ids AS (${idsFor('track', 'trackMbid')}),
  release_ids AS (${idsFor('release', 'albumMbid')}),
  group_ids AS (${idsFor('release_group', 'albumMbid')}),
  track_credits AS (
    SELECT artist_credit FROM track WHERE id IN (SELECT id FROM track_ids)
    UNION SELECT artist_credit FROM recording WHERE id IN (SELECT id FROM recording_ids)
  ),
  release_credits AS (
    SELECT artist_credit FROM release WHERE id IN (SELECT id FROM release_ids)
    UNION SELECT artist_credit FROM release_group WHERE id IN (SELECT id FROM group_ids)
  ),
  aliases AS (
    SELECT alias.artist, alias.name FROM names n CROSS JOIN LATERAL (
      SELECT aa.artist, aa.name FROM artist_alias aa
      WHERE ${folded('aa.name')} = ${folded('n.name')}
      ORDER BY aa.artist LIMIT 80
    ) alias
  ),
  candidates AS (
    SELECT id FROM artist_ids
    UNION SELECT artist FROM aliases
    UNION SELECT hit.id FROM names n CROSS JOIN LATERAL (
      SELECT a.id FROM artist a WHERE ${folded('a.name')} = ${folded('n.name')} ORDER BY a.id LIMIT 80
    ) hit
    UNION SELECT artist FROM artist_credit_name WHERE position = 0 AND artist_credit IN (SELECT artist_credit FROM track_credits)
    UNION SELECT artist FROM artist_credit_name WHERE position = 0 AND artist_credit IN (SELECT artist_credit FROM release_credits)
  )
  SELECT coalesce(jsonb_agg(to_jsonb(result)), '[]'::jsonb) FROM (
    SELECT a.id, a.gid AS mbid, a.name, a.comment,
      ARRAY(SELECT DISTINCT name FROM aliases WHERE artist = a.id ORDER BY name) AS aliases,
      a.id IN (SELECT id FROM artist_ids) AS "idMatch",
      EXISTS (SELECT 1 FROM artist_credit_name c WHERE c.artist = a.id AND c.position = 0
        AND c.artist_credit IN (SELECT artist_credit FROM track_credits)) AS "recordingArtist",
      EXISTS (SELECT 1 FROM artist_credit_name c WHERE c.artist = a.id AND c.position = 0
        AND c.artist_credit IN (SELECT artist_credit FROM release_credits)) AS "releaseArtist"
    FROM candidates JOIN artist a USING (id)
  ) result;
`;

const albumSql = `
  artist_ids AS (${params('artistIds')}),
  recording_ids AS (${idsFor('recording', 'trackMbid')}),
  group_ids AS (${idsFor('release_group', 'albumMbid')}),
  release_ids AS (${idsFor('release', 'albumMbid')}),
  track_ids AS (${idsFor('track', 'trackMbid')}),
  album_artist AS (
    SELECT id FROM artist WHERE ${folded('name')} = (SELECT ${folded("value->>'albumArtist'")} FROM input)
    ORDER BY id LIMIT 40
  ),
  requested_year AS (SELECT (value->>'releaseYear')::int AS year FROM input),
  track_releases AS (
    SELECT m.release AS id FROM track t JOIN medium m ON m.id = t.medium
    WHERE t.id IN (SELECT id FROM track_ids)
  ),
  recording_releases AS (
    SELECT DISTINCT r.id, r.release_group FROM track t JOIN medium m ON m.id = t.medium JOIN release r ON r.id = m.release
    WHERE t.recording IN (
      SELECT id FROM recording_ids
      UNION SELECT recording FROM track WHERE id IN (SELECT id FROM track_ids)
    ) AND NOT t.is_data_track
  ),
  artist_credits AS (
    SELECT DISTINCT artist_credit FROM artist_credit_name
    WHERE artist IN (SELECT id FROM artist_ids UNION SELECT id FROM album_artist)
  ),
  candidate_releases AS (
    SELECT id FROM release_ids
    UNION SELECT id FROM track_releases
    UNION SELECT hit.id FROM names n CROSS JOIN LATERAL (
      SELECT r.id FROM release r WHERE r.name = n.name
      ORDER BY (r.artist_credit IN (SELECT artist_credit FROM artist_credits)) DESC, r.id LIMIT 80
    ) hit
    UNION (
      SELECT hit.id FROM artist_credits c CROSS JOIN LATERAL (
        SELECT r.id FROM release r WHERE r.artist_credit = c.artist_credit
          AND EXISTS (SELECT 1 FROM names n WHERE ${folded('r.name')} = ${folded('n.name')})
        ORDER BY r.id LIMIT 100
      ) hit ORDER BY hit.id LIMIT 100
    )
  ),
  candidate_groups AS (
    SELECT id FROM group_ids
    UNION SELECT release_group FROM release WHERE id IN (SELECT id FROM candidate_releases)
    UNION SELECT hit.id FROM names n CROSS JOIN LATERAL (
      SELECT g.id FROM release_group g WHERE g.name = n.name
      ORDER BY (g.artist_credit IN (SELECT artist_credit FROM artist_credits)) DESC, g.id LIMIT 80
    ) hit
    UNION (
      SELECT hit.id FROM artist_credits c CROSS JOIN LATERAL (
        SELECT g.id, EXISTS (SELECT 1 FROM names n WHERE ${folded('g.name')} = ${folded('n.name')}) AS exact
        FROM release_group g WHERE g.artist_credit = c.artist_credit
          AND EXISTS (SELECT 1 FROM names n WHERE left(${folded('g.name')}, 3) = left(${folded('n.name')}, 3))
        ORDER BY exact DESC, g.id LIMIT 80
      ) hit ORDER BY hit.exact DESC, hit.id LIMIT 80
    )
  )
  SELECT coalesce(jsonb_agg(to_jsonb(result)), '[]'::jsonb) FROM (
    SELECT g.id, g.gid AS mbid, g.name, g.comment, ${creditFor('g.artist_credit')} AS credit,
      (g.id IN (SELECT id FROM group_ids) OR EXISTS (
        SELECT 1 FROM release r JOIN release_ids hit ON hit.id = r.id WHERE r.release_group = g.id
      )) AS "idMatch",
      EXISTS (SELECT 1 FROM release r JOIN track_releases hit ON hit.id = r.id WHERE r.release_group = g.id) AS "trackRelease",
      g.id IN (SELECT release_group FROM recording_releases) AS "recordingOnAlbum",
      EXISTS (SELECT 1 FROM recording_releases rr JOIN release_ids hit ON hit.id = rr.id
        WHERE rr.release_group = g.id) AS "recordingOnSuppliedRelease",
      coalesce((
        SELECT jsonb_agg(to_jsonb(edition)) FROM (
          SELECT r.id, r.gid AS mbid, r.name, r.comment, ${yearsFor('r.id')} AS years,
            r.id IN (SELECT id FROM release_ids) AS "idMatch",
            r.id IN (SELECT id FROM track_releases) AS "trackRelease"
          FROM release r
          WHERE r.release_group = g.id
          ORDER BY (r.id IN (SELECT id FROM release_ids)) DESC, (r.id IN (SELECT id FROM track_releases)) DESC,
            coalesce((SELECT year FROM requested_year) = ANY(${yearsFor('r.id')}), false) DESC,
            (r.id IN (SELECT id FROM candidate_releases)) DESC, r.id
          LIMIT 12
        ) edition
      ), '[]'::jsonb) AS editions
    FROM candidate_groups JOIN release_group g USING (id)
  ) result;
`;

const scopedReleases = `
    SELECT id FROM release_ids
    UNION SELECT r.id FROM release r WHERE r.release_group IN (SELECT id FROM album_ids)
      AND NOT EXISTS (SELECT 1 FROM release_ids)
`;

function trackRows(idMatch, trackIdMatch) {
  return `
    SELECT coalesce(jsonb_agg(to_jsonb(result)), '[]'::jsonb) FROM (
      SELECT r.id, r.gid AS mbid, r.name, r.comment, r.length, t.gid AS "trackMbid",
        t.name AS "trackName", t.length AS "trackLength", t.position AS "trackPosition",
        m.position AS "discPosition", rel.gid AS "releaseMbid", rel.name AS "releaseName",
        rel.release_group AS "releaseGroupId", ${yearsFor('rel.id')} AS "releaseYears",
        ${creditFor('coalesce(t.artist_credit, r.artist_credit)')} AS credit,
        ${idMatch} AS "idMatch", ${trackIdMatch} AS "trackIdMatch"
      FROM hits JOIN recording r ON r.id = hits.recording_id
        LEFT JOIN track t ON t.id = hits.track_id
        LEFT JOIN medium m ON m.id = t.medium LEFT JOIN release rel ON rel.id = m.release
    ) result;
  `;
}

const trackSql = `
  artist_ids AS (${params('artistIds')}),
  album_ids AS (${params('albumIds')}),
  release_ids AS (${params('releaseIds')}),
  recording_ids AS (${idsFor('recording', 'trackMbid')}),
  track_ids AS (${idsFor('track', 'trackMbid')}),
  positions AS (SELECT (value->>'trackNumber')::int AS track, (value->>'discNumber')::int AS disc FROM input),
  artist_credits AS (
    SELECT DISTINCT artist_credit FROM artist_credit_name WHERE artist IN (SELECT id FROM artist_ids)
  ),
  scoped_releases AS (${scopedReleases}),
  candidate_tracks AS (
    SELECT id FROM track_ids
    UNION (
      SELECT t.id FROM scoped_releases s JOIN medium m ON m.release = s.id
        JOIN track t ON t.medium = m.id JOIN recording r ON r.id = t.recording CROSS JOIN positions p
      WHERE NOT t.is_data_track AND (
        r.id IN (SELECT id FROM recording_ids)
        OR (NOT EXISTS (SELECT 1 FROM recording_ids) AND NOT EXISTS (SELECT 1 FROM track_ids) AND (
          (t.position = p.track AND (p.disc IS NULL OR m.position = p.disc))
          OR EXISTS (SELECT 1 FROM names n WHERE left(${folded('t.name')}, 3) = left(${folded('n.name')}, 3)
            OR left(${folded('r.name')}, 3) = left(${folded('n.name')}, 3))
        ))
      )
      ORDER BY EXISTS (SELECT 1 FROM names n WHERE ${folded('t.name')} = ${folded('n.name')}
        OR ${folded('r.name')} = ${folded('n.name')}) DESC, t.id LIMIT 240
    )
  ),
  candidate_recordings AS (
    SELECT id FROM recording_ids
    UNION SELECT hit.id FROM names n CROSS JOIN LATERAL (
      SELECT r.id FROM recording r WHERE r.name = n.name
        AND NOT EXISTS (SELECT 1 FROM recording_ids) AND NOT EXISTS (SELECT 1 FROM track_ids)
      ORDER BY (r.artist_credit IN (SELECT artist_credit FROM artist_credits)) DESC, r.id LIMIT 70
    ) hit
    UNION (
      SELECT hit.id FROM artist_credits c CROSS JOIN LATERAL (
        SELECT r.id, EXISTS (SELECT 1 FROM names n WHERE ${folded('r.name')} = ${folded('n.name')}) AS exact
        FROM recording r WHERE r.artist_credit = c.artist_credit
          AND EXISTS (SELECT 1 FROM names n WHERE left(${folded('r.name')}, 3) = left(${folded('n.name')}, 3))
        ORDER BY exact DESC, r.id LIMIT 100
      ) hit
      WHERE NOT EXISTS (SELECT 1 FROM recording_ids) AND NOT EXISTS (SELECT 1 FROM track_ids)
      ORDER BY hit.exact DESC, hit.id LIMIT 100
    )
  ),
  hits AS (
    SELECT r.id AS recording_id, NULL::int AS track_id FROM candidate_recordings r
    UNION ALL SELECT t.recording, t.id FROM candidate_tracks JOIN track t USING (id)
  )
  ${trackRows(
    '(r.id IN (SELECT id FROM recording_ids) OR coalesce(t.id IN (SELECT id FROM track_ids), false))',
    'coalesce(t.id IN (SELECT id FROM track_ids), false)',
  )}
`;

const maxAlbumTracks = 2000;
const albumTracksSql = `
  album_ids AS (${params('albumIds')}),
  release_ids AS (${params('releaseIds')}),
  scoped_releases AS (${scopedReleases}),
  hits AS MATERIALIZED (
    SELECT t.recording AS recording_id, t.id AS track_id
    FROM scoped_releases s JOIN medium m ON m.release = s.id JOIN track t ON t.medium = m.id
    WHERE NOT t.is_data_track
    LIMIT ${maxAlbumTracks + 1}
  )
  ${trackRows('false', 'false')}
`;

const editionsSql = `
  digital_formats AS (
    SELECT id FROM medium_format
    WHERE name IN ('Digital Media', 'CD', 'Hybrid SACD (CD layer)', 'DualDisc (CD side)',
      'DVDplus (CD side)', 'VinylDisc (CD side)')
    UNION ALL
    SELECT f.id FROM medium_format f JOIN digital_formats p ON f.parent=p.id
    WHERE f.name NOT IN ('Data CD', 'CD-i')
  ),
  observations AS MATERIALIZED (
    SELECT (item->>'albumMbid')::uuid AS album_mbid, rec.gid AS recording_mbid, rec.id AS recording_id
    FROM input CROSS JOIN LATERAL jsonb_array_elements(value->'observations') item
    LEFT JOIN recording rec ON rec.gid=(item->>'recordingMbid')::uuid
  ),
  groups AS MATERIALIZED (
    SELECT g.id, g.gid, g.artist_credit FROM release_group g
    WHERE g.gid IN (SELECT album_mbid FROM observations)
  ),
  album_artists AS (
    SELECT DISTINCT c.artist_credit, a.area, a.begin_area
    FROM groups g JOIN artist_credit_name c ON c.artist_credit=g.artist_credit AND c.position=0
    JOIN artist a ON a.id=c.artist
  ),
  origin_areas(artist_credit, area, depth) AS (
    SELECT artist_credit, coalesce(begin_area,area), 0 FROM album_artists
    WHERE coalesce(begin_area,area) IS NOT NULL
    UNION
    SELECT artist_credit, area, 9 FROM album_artists WHERE area IS NOT NULL AND area<>begin_area
    UNION
    SELECT o.artist_credit, r.entity0, o.depth+1
    FROM origin_areas o JOIN l_area_area r ON r.entity1=o.area
    JOIN link l ON l.id=r.link JOIN link_type lt ON lt.id=l.link_type
    WHERE o.depth < 8 AND lt.gid='de7cc874-8b1b-3a05-8272-f3834c968fb7'
  ),
  artist_countries AS (
    SELECT DISTINCT ON (o.artist_credit) o.artist_credit, i.area, i.code
    FROM origin_areas o JOIN iso_3166_1 i ON i.area=o.area
    ORDER BY o.artist_credit, o.depth, i.code
  ),
  editions AS MATERIALIZED (
    SELECT r.id, r.gid, r.name, g.gid AS album_mbid, g.artist_credit
    FROM groups g JOIN release r ON r.release_group=g.id
    JOIN release_status s ON s.id=r.status AND s.name='Official'
  ),
  appearances AS (
    SELECT e.id, jsonb_object_agg(t.recording_mbid, t.tracks) AS tracks
    FROM editions e CROSS JOIN LATERAL (
      SELECT o.recording_mbid, jsonb_agg(t.gid ORDER BY m.position,t.position,t.id) AS tracks
      FROM medium m JOIN track t ON t.medium=m.id
      JOIN observations o ON o.recording_id=t.recording AND o.album_mbid=e.album_mbid
      WHERE m.release=e.id AND NOT t.is_data_track
      GROUP BY o.recording_mbid
    ) t GROUP BY e.id
  )
  SELECT coalesce(jsonb_agg(to_jsonb(result)), '[]'::jsonb) FROM (
    SELECT e.gid AS mbid, e.name, e.album_mbid AS "albumMbid",
      EXISTS (SELECT 1 FROM medium m JOIN digital_formats f ON f.id=m.format
        WHERE m.release=e.id) AS digital,
      ARRAY(SELECT DISTINCT concat_ws('-', lpad(y::text,4,'0'), lpad(m::text,2,'0'),
          CASE WHEN m IS NOT NULL THEN lpad(d::text,2,'0') END)
        FROM (SELECT date_year y,date_month m,date_day d FROM release_country WHERE release=e.id
          UNION ALL SELECT date_year,date_month,date_day FROM release_unknown_country WHERE release=e.id) dates
        WHERE y > 0) AS dates,
      ARRAY(SELECT DISTINCT i.code FROM release_country rc JOIN iso_3166_1 i ON i.area=rc.country
        WHERE rc.release=e.id) AS countries,
      origin.code AS "artistCountry",
      EXISTS (SELECT 1 FROM release_country rc WHERE rc.release=e.id AND rc.country=origin.area) AS "originMatch",
      coalesce(a.tracks, '{}'::jsonb) AS tracks
    FROM editions e LEFT JOIN appearances a ON a.id=e.id
    LEFT JOIN artist_countries origin ON origin.artist_credit=e.artist_credit
  ) result;
`;

const artistBandcampLinksSql = `
  requested AS (
    SELECT DISTINCT jsonb_array_elements_text(value->'artistMbids')::uuid AS mbid FROM input
  ),
  resolved AS (
    SELECT r.mbid, a.id FROM requested r JOIN artist a ON a.gid=r.mbid
    UNION
    SELECT r.mbid, a.new_id FROM requested r JOIN artist_gid_redirect a ON a.gid=r.mbid
  )
  SELECT coalesce(jsonb_agg(result ORDER BY result."artistMbid"), '[]'::jsonb)
  FROM (
    SELECT r.mbid AS "artistMbid",
      coalesce(jsonb_agg(DISTINCT u.url ORDER BY u.url) FILTER (WHERE u.url IS NOT NULL), '[]'::jsonb) AS urls
    FROM requested r LEFT JOIN resolved a ON a.mbid=r.mbid
    LEFT JOIN l_artist_url rel ON rel.entity0=a.id
    LEFT JOIN url u ON u.id=rel.entity1
      AND u.url ~ '^https?://([A-Za-z0-9-]+[.])?bandcamp[.]com([/?#]|$)'
    GROUP BY r.mbid
  ) result;
`;

const bandcampAlbumSql = `
  groups AS (${idsFor('release_group', 'albumMbid')})
  SELECT coalesce(jsonb_agg(DISTINCT u.url ORDER BY u.url), '[]'::jsonb)
  FROM groups g
  JOIN l_release_group_url rel ON rel.entity0=g.id
  JOIN url u ON u.id=rel.entity1
  WHERE u.url ~ '^https?://[A-Za-z0-9-]+[.]bandcamp[.]com/album/[^/?#]+';
`;

const spotifyAlbumsSql = `
  albums AS (
    SELECT (item->>'albumMbid')::uuid AS album, (item->>'releaseMbid')::uuid AS release
    FROM input CROSS JOIN LATERAL jsonb_array_elements(value->'editions') item
  ),
  candidates AS (
    SELECT a.album, u.url, 1 AS priority
    FROM albums a JOIN release r ON r.gid=a.release
    JOIN l_release_url rel ON rel.entity0=r.id JOIN url u ON u.id=rel.entity1
    UNION ALL
    SELECT a.album, u.url, 2
    FROM albums a JOIN release_group g ON g.gid=a.album
    JOIN l_release_group_url rel ON rel.entity0=g.id JOIN url u ON u.id=rel.entity1
    UNION ALL
    SELECT a.album, u.url, 3
    FROM albums a JOIN release_group g ON g.gid=a.album JOIN release r ON r.release_group=g.id
    JOIN release_status s ON s.id=r.status AND s.name='Official'
    JOIN l_release_url rel ON rel.entity0=r.id JOIN url u ON u.id=rel.entity1
    WHERE r.gid<>a.release
  ),
  ids AS (
    SELECT album, priority, substring(url FROM '^https?://(?:www\\.)?open\\.spotify\\.com/album/([A-Za-z0-9]{22})(?:[/?#]|$)') AS id
    FROM candidates
  ),
  preferred AS (
    SELECT DISTINCT ON (album) album, CASE WHEN count(DISTINCT id)=1 THEN min(id) END AS id
    FROM ids WHERE id IS NOT NULL GROUP BY album, priority ORDER BY album, priority
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('albumMbid', album, 'spotifyAlbumId', id)), '[]'::jsonb)
  FROM preferred WHERE id IS NOT NULL;
`;

function psqlCommand(directory) {
  const command = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); " +
    "& $env:MUMEDIA_MUSICBRAINZ_PSQL '-Atq' '-f' '-'; exit $LASTEXITCODE";
  return {
    args: ['-NoProfile', '-NonInteractive', '-Command', command],
    options: {
      windowsHide: true,
      env: { ...process.env, PGCLIENTENCODING: 'UTF8', MUMEDIA_MUSICBRAINZ_PSQL: path.join(directory, 'psql-musicbrainz.ps1') },
    },
  };
}

function queryWithPsql(directory, sql, timeout = 35000) {
  const { args, options } = psqlCommand(directory);
  return new Promise((resolve, reject) => {
    const child = execFile('pwsh.exe', args, {
      ...options, encoding: 'utf8', timeout, maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error('MusicBrainz PostgreSQL query failed. ' + (stderr.trim() || error.message)));
        return;
      }
      try {
        const rows = JSON.parse(stdout);
        if (!Array.isArray(rows)) throw new Error('Expected an array of rows.');
        resolve(rows);
      } catch (parseError) {
        reject(new Error('MusicBrainz PostgreSQL returned unexpected output.', { cause: parseError }));
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(sql, 'utf8');
  });
}

function openPsql(directory) {
  const { args, options } = psqlCommand(directory);
  const child = spawn('pwsh.exe', args, options);
  let pending, closedError, stderr = '';
  const finish = error => {
    closedError = error;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = undefined;
    }
  };
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
  child.once('error', finish);
  child.stdin.on('error', finish);
  child.once('close', code => finish(new Error('MusicBrainz PostgreSQL connection closed (' + code + '). ' + stderr.trim())));
  createInterface({ input: child.stdout }).on('line', line => {
    if (!pending) return;
    if (line !== '__mediation_query_end__') {
      if (line) pending.lines.push(line);
      return;
    }
    const { timer, lines, resolve, reject } = pending;
    pending = undefined;
    clearTimeout(timer);
    try {
      const rows = JSON.parse(lines.join('\n'));
      if (!Array.isArray(rows)) throw new Error('Expected an array of rows.');
      resolve(rows);
    } catch (cause) {
      reject(new Error('MusicBrainz PostgreSQL returned unexpected output. ' + stderr.trim(), { cause }));
    }
  });
  return {
    query(sql) {
      if (closedError) return Promise.reject(closedError);
      if (pending) return Promise.reject(new Error('MusicBrainz PostgreSQL connection is busy.'));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          finish(new Error('MusicBrainz PostgreSQL query timed out. ' + stderr.trim()));
          child.stdin.end();
        }, 45000);
        stderr = '';
        pending = { lines: [], resolve, reject, timer };
        child.stdin.write(sql + '\n\\echo __mediation_query_end__\n', 'utf8');
      });
    },
    close() { child.stdin.end(); },
  };
}

function createMusicBrainzCatalog(directory, { persistent = false } = {}) {
  const root = path.resolve(directory);
  const connection = persistent ? openPsql(root) : null;
  const query = (sql, context) => {
    const statement = catalogSql(sql, context);
    return connection ? connection.query(statement) : queryWithPsql(root, statement);
  };
  return {
    artists: context => query(artistSql, context),
    albums: context => query(albumSql, context),
    tracks: context => query(trackSql, context),
    editions: observations => query(editionsSql, { observations, names: [] }),
    bandcampAlbum: albumMbid => query(bandcampAlbumSql, { albumMbid, names: [] }),
    artistBandcampLinks: artistMbids => query(artistBandcampLinksSql, { artistMbids, names: [] }),
    spotifyAlbums: editions => query(spotifyAlbumsSql, { editions, names: [] }),
    close: () => connection?.close(),
    async albumTracks(context) {
      const rows = await query(albumTracksSql, context);
      // Incomplete lists cannot rule out another recording with the same title.
      return rows.length > maxAlbumTracks ? null : rows;
    },
  };
}

const defaultMusicBrainzDirectory = () => process.env.MUMEDIA_MUSICBRAINZ_DIR || 'C:/mediation/music';
function probeMusicBrainz(directory) {
  return queryWithPsql(directory, "SELECT json_build_array(to_regclass('musicbrainz.artist') IS NOT NULL AND to_regclass('musicbrainz.recording') IS NOT NULL);", 6000)
    .then(rows => rows[0] === true);
}
module.exports = { createMusicBrainzCatalog, defaultMusicBrainzDirectory, probeMusicBrainz };
