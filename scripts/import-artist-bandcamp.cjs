const { existsSync } = require('node:fs');
const { createMusicBrainzCatalog } = require('../src/musicbrainz-postgres.cjs');
const { importArtistBandcampLinks } = require('../src/catalog-artists.cjs');

async function main() {
  const [directory, file, extra] = process.argv.slice(2);
  if (!directory || !file || extra || !existsSync(file)) {
    throw new Error('Usage: node scripts/import-artist-bandcamp.cjs <MusicBrainz directory> <existing catalog.sqlite>');
  }
  const catalog = createMusicBrainzCatalog(directory, { persistent: true });
  try {
    const result = await importArtistBandcampLinks(file, catalog);
    console.log(JSON.stringify({ catalog: file, ...result }, null, 2));
  } finally {
    catalog.close();
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
