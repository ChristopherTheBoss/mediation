const yearBeforeDash = /^(?<base>.+?)\s+[-–—]\s+(?<year>(?:19|20)\d{2})$/su;
const remasterPattern = new RegExp([
  /^(?:(?<leadingYear>(?:19|20)\d{2})(?:\s+[-–—]\s+|\s+))?/.source,
  /(?:(?<bitDepth>\d{1,2})[\s-]+bit\s+)?/.source,
  /(?:(?<anniversary>\d+(?:st|nd|rd|th)\s+anniversary)\s+)?/.source,
  /(?:(?:digitally|digital|newly|hd|hi-res)\s+)?re[\s-]?master(?:ed|ing)?/.source,
  /(?:(?:,\s*|\s+(?:in\s+)?)(?<year>(?:19|20)\d{2}))?/.source,
  /(?:\s+(?:\d{2}|(?<version>album version|version)))?$/.source,
].join(''), 'iu');

const featuredArtistRule = { type: 'featuredArtist', pattern: /^(?:feat(?:uring)?|ft)\.?\s+(?<credit>\S.*)$/isu };

const suffixRules = [
  featuredArtistRule,
  { type: 'remaster', pattern: /^(?<name>\S.*?)\s+(?<year>(?:19|20)\d{2})\s+re[\s-]?master(?:ed)?$/iu, review: true },
  { type: 'live', pattern: /^live(?:\s*,\s*|\s+)(?<year>(?:19|20)\d{2})$/iu },
  { type: 'live', pattern: /^(?:(?<year>(?:19|20)\d{2})\s+)?(?:recorded\s+)?live(?<details>(?:\s+(?:at|in|on|from|with|w\/|bonus|version)(?=\s|$)|\s+\d|\s*[,/:(-]).*)?$/iu },
  { type: 'live', pattern: /^(?<details>.+\blive\s+(?:\d{1,2}\s+\p{L}+\s+)?(?:19|20)\d{2}\b.*)$/iu },
  { type: 'mix', pattern: /^(?:re[\s-]?mix(?:ed)?|mix)\s+by\s+(?<remixer>\S.*)$/iu },
  { type: 'mix', pattern: /^(?:(?<name>\S.*?)\s+)?(?:re[\s-]?mix|mix)$/iu },
  { type: 'edit', pattern: /^(?:(?:original version\s+)?radio\s+|single\s+|extended\s+|video\s+)?edit$/iu },
  { type: 'edit', pattern: /^(?<name>\S.*?)\s+edit$/iu, review: true },
  { type: 'performance', pattern: /^(?:(?<year>(?:19|20)\d{2})\s+)?(?:(?:original|alternate|acoustic|instrumental|studio|home|early)\s+)?(?:demo|acoustic|instrumental|a\s*cappella|unplugged|re[\s-]?recorded)(?:\s+version)?$/iu },
  { type: 'performance', pattern: /^take\s+#?(?<take>\d+[a-z]?)$/iu },
  { type: 'speed', pattern: /^(?<speed>slowed(?:\s+down)?|sped[\s-]+up)(?<effect>\s*(?:\+|&|and)\s*reverb)?$/iu },
  { type: 'format', pattern: /^(?:(?:original\s+)?(?:single|album)\s+)?(?<format>mono|stereo|dolby atmos|spatial audio)(?:\s+version)?$/iu },
  { type: 'releaseContext', pattern: /^(?:bonus(?: track)?|hidden track|deluxe edition|\d+(?:st|nd|rd|th) anniversary(?: edition)?)$/iu },
  { type: 'releaseContext', pattern: /^from\s+(?<source>"[^"\r\n]+"|“[^”\r\n]+”)(?:\s*(?:\/\s*)?(?<sourceType>score|soundtrack)|,\s+(?<sourceDetail>.+))?$/iu },
  { type: 'releaseContext', pattern: /^(?<name>\S.*?)\s+edition$/iu, review: true },
  { type: 'version', pattern: /^(?<name>single|album|original|extended|alternate|radio|vocal|lp|full)\s+version$/iu },
  { type: 'version', pattern: /^(?<name>\S.*?)\s+version$/iu, review: true },
];

const albumEditionRules = [
  { type: 'edition', pattern: /^(?<name>deluxe|super deluxe|expanded|special|collector[’']s|legacy|limited|standard|bonus track|\d+(?:st|nd|rd|th)\s+anniversary|anniversary)(?:\s+(?:edition|version))?$/iu },
];
const albumReleaseRules = [
  { type: 'releaseType', pattern: /^(?<name>single|ep|lp)$/iu },
  { type: 'soundtrack', pattern: /^(?<name>soundtrack|original (?:(?:motion picture|television|game) )?(?:soundtrack|score)|music from the motion picture)$/iu },
  { type: 'disc', pattern: /^(?:disc|disk|cd)[\s-]*#?\s*(?<number>\d+)(?:\s*:\s*(?<subtitle>\S.*))?$/iu },
  { type: 'side', pattern: /^side[\s-]+(?<name>[a-z]|\d+)$/iu },
];
const sharedAlbumTypes = new Set(['remaster', 'live', 'format', 'releaseContext', 'featuredArtist']);

const artistSuffixRules = [
  featuredArtistRule,
  { type: 'voiceActor', pattern: /^c\.?v\.?\s*(?:[:：]\s*|\s+|\.\s*)(?<credit>\S.*)$/isu },
  { type: 'creditRole', pattern: /^(?<role>vocals?)$/iu },
];

function classifySuffix(label) {
  const remaster = remasterPattern.exec(label);
  if (remaster) {
    const { leadingYear, year, bitDepth, anniversary, version } = remaster.groups;
    if (leadingYear && year && leadingYear !== year) return null;
    const suffix = { type: 'remaster', label };
    if (year || leadingYear) suffix.year = Number(year || leadingYear);
    if (bitDepth) suffix.bitDepth = Number(bitDepth);
    if (anniversary) suffix.anniversary = anniversary;
    if (version) suffix.version = version;
    return suffix;
  }

  return matchSuffixRules(label, suffixRules);
}

function matchSuffixRules(label, rules) {
  for (const { type, pattern, review } of rules) {
    const match = pattern.exec(label);
    if (!match) continue;
    const suffix = { type, label };
    for (const [name, value] of Object.entries(match.groups ?? {})) {
      if (value !== undefined) suffix[name] = name === 'year' || name === 'number' ? Number(value) : value.trim();
    }
    if (review) suffix.review = true;
    return suffix;
  }
  return null;
}

function classifyAlbumSuffix(label) {
  const album = matchSuffixRules(label, albumEditionRules) ?? matchSuffixRules(label, albumReleaseRules);
  if (album) return album;
  const shared = classifySuffix(label);
  return sharedAlbumTypes.has(shared?.type) ? shared : null;
}

function classifyLabel(label, classify) {
  const parts = label.split(/\s+[\/–—-]\s+/u);
  if (parts.length > 1) {
    const suffixes = parts.map(classify);
    if (suffixes.every(Boolean)) return suffixes;
  }
  const suffix = classify(label);
  return suffix ? [suffix] : [];
}

function splitTrailingGroup(title) {
  if (!title.endsWith(')') && !title.endsWith(']')) return null;
  const openings = [];
  for (let index = title.length - 1; index >= 0; index--) {
    const character = title[index];
    if (character === ')' || character === ']') {
      openings.push(character === ')' ? '(' : '[');
    } else if (character === '(' || character === '[') {
      if (openings.pop() !== character) return null;
      if (!openings.length) {
        const base = title.slice(0, index).trimEnd().replace(/\s+[-–—]$/u, '');
        return { base, label: title.slice(index + 1, -1).trim() };
      }
    }
  }
  return null;
}

function lastTopLevelDash(title) {
  const closings = [];
  let quote;
  let dash;
  for (const token of title.matchAll(/\s+[-–—]\s+|[()[\]"“”]/gu)) {
    const [text] = token;
    if (quote) {
      if (text === quote) quote = undefined;
    } else if (text === '"' || text === '“') {
      quote = text === '“' ? '”' : '"';
    } else if (text === '(' || text === '[') {
      closings.push(text === '(' ? ')' : ']');
    } else if (text === closings.at(-1)) {
      closings.pop();
    } else if (text.length > 1 && !closings.length) {
      dash = token;
    }
  }
  return dash;
}

function findSuffix(title, classify, findInline) {
  const group = splitTrailingGroup(title);
  if (group?.base) {
    const suffixes = classifyLabel(group.label, classify);
    if (suffixes.length) return { base: group.base, suffixes };
  }

  const dash = lastTopLevelDash(title);
  if (dash?.index) {
    const base = title.slice(0, dash.index);
    const label = title.slice(dash.index + dash[0].length);
    const suffixes = classifyLabel(label, classify);
    if (suffixes.length) {
      const [suffix] = suffixes;
      const year = suffixes.length === 1 && suffix.type === 'remaster' && suffix.year === undefined && yearBeforeDash.exec(base);
      if (year) {
        const fullLabel = title.slice(year.groups.base.length).replace(/^\s+[-–—]\s+/u, '');
        return { base: year.groups.base, suffixes: [{ ...suffix, label: fullLabel, year: Number(year.groups.year) }] };
      }
      return { base, suffixes };
    }
  }

  return findInline(title, dash);
}

function findInlineCredit(title, dash) {
  const inlineCredit = /^(?<base>.+?)\s+(?<label>(?:(?:feat|ft)\.|featuring)\s+(?<credit>[^()[\]]+))$/iu.exec(title);
  if (inlineCredit && (!dash || dash.index < inlineCredit.groups.base.length)) {
    const { base, label, credit } = inlineCredit.groups;
    return { base, suffixes: [{ type: 'featuredArtist', label, credit: credit.trim(), review: true }] };
  }
  return null;
}

function findInlineArtistCredit(artist, dash) {
  const credit = findInlineCredit(artist, dash);
  return credit && /\p{L}/u.test(credit.base) ? credit : null;
}

function findInlineAlbumSuffix(album, dash) {
  const comma = /^(?<base>.+),\s+(?<label>[^,]+)$/u.exec(album);
  if (comma) {
    const suffix = matchSuffixRules(comma.groups.label, albumEditionRules);
    if (suffix) return { base: comma.groups.base, suffixes: [suffix] };
  }
  const soundtrack = /^(?<base>.+?)\s+(?<label>original (?:(?:motion picture|television|game) )?(?:soundtrack|score)|music from the motion picture)$/iu.exec(album);
  if (!soundtrack) return findInlineCredit(album, dash);
  const { base, label } = soundtrack.groups;
  return { base, suffixes: [{ type: 'soundtrack', label, name: label, review: true }] };
}

function splitMetadata(raw, classify, findInline) {
  let base = raw.trim();
  const suffixes = [];
  let match;
  while ((match = findSuffix(base, classify, findInline))) {
    suffixes.unshift(...match.suffixes);
    base = match.base.trimEnd();
  }
  return { base: suffixes.length ? base : raw, suffixes };
}

// The base fields and suffixes are search hints. Keep the raw values as the source.
function splitTitleMetadata(rawTitle) {
  const { base, suffixes } = splitMetadata(rawTitle, classifySuffix, findInlineCredit);
  return { rawTitle, baseTitle: base, suffixes };
}

function splitAlbumMetadata(rawAlbum) {
  const { base, suffixes } = splitMetadata(rawAlbum, classifyAlbumSuffix, findInlineAlbumSuffix);
  return { rawAlbum, baseAlbum: base, suffixes };
}

function splitArtistMetadata(rawArtist) {
  const { base, suffixes } = splitMetadata(rawArtist, label => matchSuffixRules(label, artistSuffixRules), findInlineArtistCredit);
  return { rawArtist, baseArtist: base, suffixes };
}

module.exports = { splitTitleMetadata, splitAlbumMetadata, splitArtistMetadata };
