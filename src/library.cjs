
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const audio = new Set(['.mp3','.flac','.m4a','.aac','.ogg','.opus','.wav','.wma','.aiff','.alac']);
const video = new Set(['.mp4','.mkv','.webm','.avi','.mov','.m4v','.wmv','.ts','.mts','.mpeg','.mpg']);
function mediaItem(file, stat) {
  const ext = path.extname(file).toLowerCase();
  if (!audio.has(ext) && !video.has(ext)) return null;
  return { id: crypto.createHash('sha256').update(process.platform === 'win32' ? file.toLowerCase() : file).digest('hex').slice(0,24), path: file, title: path.basename(file,path.extname(file)).replace(/_/g,' '), folder: path.basename(path.dirname(file)), kind: audio.has(ext) ? 'music' : 'video', format: ext.slice(1).toUpperCase(), bytes: stat.size, modified: stat.mtimeMs };
}
async function scan(folders) {
  const items = new Map(), visited = new Set(), warnings = [], unreadable = [];
  async function walk(folder) {
    const key = process.platform === 'win32' ? folder.toLowerCase() : folder;
    if (visited.has(key)) return;
    visited.add(key);
    let entries;
    try { entries = await fs.readdir(folder,{withFileTypes:true}); }
    catch(e) { unreadable.push(folder); warnings.push(folder + ': ' + (e.code || e.message)); return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(folder,entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && (audio.has(path.extname(file).toLowerCase()) || video.has(path.extname(file).toLowerCase()))) {
        try { const item = mediaItem(file,await fs.stat(file)); items.set(item.id,item); }
        catch(e) { unreadable.push(file); warnings.push(file + ': ' + (e.code || e.message)); }
      }
    }
  }
  for (const folder of folders) await walk(path.resolve(folder));
  return {items:[...items.values()].sort((a,b)=>a.title.localeCompare(b.title)),warnings,unreadable};
}
module.exports={scan,mediaItem};
