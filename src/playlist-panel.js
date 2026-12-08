function createPlaylistPanel({api, isPlaylistDrag, readPlaylistDrop, bindPlaylistDrag, onOpen, localIds, playLocal, openRemote, bindTrack}) {
  const byId = id => document.getElementById('playlist-' + id);
  const panel = byId('panel'), toggle = byId('toggle'), select = byId('select');
  const form = byId('create'), name = byId('name'), list = byId('tracks');
  const submit = form.querySelector('[type="submit"]'), status = byId('status');
  const playlists = new Map();
  // A draft is a destination too. Two fast drops can target the same draft
  // while the first one is creating its database row.
  let destination = {id: null}, loaded = false, pending = Promise.resolve();

  function options() {
    select.replaceChildren(new Option('New playlist…', ''));
    for (const playlist of playlists.values()) select.add(new Option(playlist.name, String(playlist.id)));
    select.value = destination.id === null ? '' : String(destination.id);
  }

  function nextName() {
    const names = new Set(Array.from(playlists.values(), playlist => playlist.name));
    let index = 1;
    while (names.has('Playlist ' + index)) index++;
    return 'Playlist ' + index;
  }

  function updateForm() {
    const playlist = playlists.get(destination.id);
    submit.textContent = playlist ? 'Rename' : 'Create';
    submit.disabled = !!playlist && (!name.value.trim() || name.value.trim() === playlist.name);
  }

  function render() {
    options();
    updateForm();
    const playlist = playlists.get(destination.id);
    const tracks = playlist?.tracks || [];
    const available = localIds();
    const playable = track => track.source === 'local' && available.has(track.id);
    const play = byId('play');
    play.hidden = !tracks.some(playable);
    play.disabled = play.hidden;
    play.onclick = () => perform(() => playLocal(tracks.filter(playable).map(track => track.id)));
    const empty = byId('empty');
    empty.hidden = tracks.length > 0;
    empty.textContent = playlist ? 'Drop songs or albums here.' : 'Drop songs or albums here to create a playlist.';
    const rows = document.createDocumentFragment();
    tracks.forEach((track, index) => {
      const row = document.createElement('li');
      row.dataset.entryId = String(track.entryId);
      bindPlaylistDrag(row, () => ({kind: 'playlist-entry', playlistId: playlist.id, entryId: track.entryId}));
      const button = document.createElement('button');
      button.type = 'button';
      const title = document.createElement('span'), artist = document.createElement('span');
      title.className = 'playlist-track-title';
      title.textContent = track.title;
      artist.className = 'playlist-track-artist';
      const source = track.source === 'ghost-album' ? 'Ghost album' : track.source === 'ghost' ? 'Ghost' : track.source === 'lastfm' ? 'Last.fm' :
        !available.has(track.id) ? 'File unavailable' : '';
      artist.textContent = [track.artist, source].filter(Boolean).join(' · ');
      button.append(title, artist);
      button.disabled = track.source === 'local' && !available.has(track.id);
      bindTrack(button, () => track.source === 'local'
        ? playLocal(tracks.slice(index).filter(playable).map(entry => entry.id))
        : openRemote(playlist.id, track.entryId));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'playlist-remove';
      remove.textContent = '×';
      remove.setAttribute('aria-label', 'Remove ' + track.title + ' from ' + playlist.name);
      remove.onclick = () => perform(async () => {
        save(await api.removePlaylistTrack(playlist.id, track.entryId));
        status.textContent = 'Removed ' + track.title + '.';
        if (destination.id === playlist.id) {
          const buttons = list.querySelectorAll('.playlist-remove');
          (buttons[Math.min(index, buttons.length - 1)] || select).focus();
        }
      });
      row.append(button, remove);
      rows.append(row);
    });
    list.replaceChildren(rows);
  }

  function save(playlist) {
    playlists.set(playlist.id, playlist);
    render();
  }

  function perform(action) {
    pending = pending.then(async () => {
      if (!loaded) {
        for (const playlist of await api.listPlaylists()) playlists.set(playlist.id, playlist);
        loaded = true;
        render();
      }
      await action();
    }).catch(error => { status.textContent = error.message; });
    return pending;
  }

  function open() {
    if (!panel.hidden) return;
    onOpen();
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    if (loaded) render();
    else void perform(() => {});
  }

  function close() {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    clearDrag();
  }

  function add(drop, before = null) {
    const target = destination, typed = name.value;
    return perform(async () => {
      const current = playlists.get(target.id);
      if (drop?.kind === 'playlist-entry') {
        if (current?.id !== drop.playlistId) return;
        save(await api.movePlaylistTrack(current.id, drop.entryId, before));
        status.textContent = 'Updated the order of ' + current.name + '.';
        return;
      }
      let saved;
      if (!current) saved = await api.createPlaylist(typed.trim() || nextName(), drop);
      else if (drop) saved = await api.addToPlaylist(current.id, drop, before);
      else saved = await api.renamePlaylist(current.id, typed.trim());
      target.id = saved.id;
      if (target === destination && name.value === typed && (!current || !drop)) name.value = saved.name;
      save(saved);
      const count = saved.tracks.length - (current?.tracks.length || 0);
      const end = before === null ? saved.tracks.length : saved.tracks.findIndex(track => track.entryId === before);
      const unit = saved.tracks[end - 1]?.source === 'ghost-album' ? ' album' : ' track';
      status.textContent = drop ? 'Added ' + count + unit + (count === 1 ? ' to ' : 's to ') + saved.name + '.' :
        (current ? 'Renamed to ' : 'Created ') + saved.name + '.';
    });
  }

  select.onchange = () => {
    destination = {id: select.value ? Number(select.value) : null};
    name.value = playlists.get(destination.id)?.name || '';
    status.textContent = '';
    render();
  };
  name.oninput = updateForm;
  form.onsubmit = event => { event.preventDefault(); void add(null); };
  toggle.onclick = () => {
    if (!panel.hidden) close();
    else { open(); select.focus(); }
  };
  byId('close').onclick = () => { close(); toggle.focus(); };
  panel.onkeydown = event => {
    if (event.key === 'Escape' && event.target !== select) {
      event.preventDefault();
      close();
      toggle.focus();
    }
  };

  let markedRow = null;
  function markInsertion(row, edge) {
    if (markedRow !== row && markedRow) delete markedRow.dataset.dropEdge;
    markedRow = row;
    if (row && row.dataset.dropEdge !== edge) row.dataset.dropEdge = edge;
  }

  function insertionTarget(event) {
    const row = event.target.closest?.('#playlist-tracks > li');
    if (!row) {
      markInsertion(list.lastElementChild, 'bottom');
      return null;
    }
    const box = row.getBoundingClientRect();
    const above = event.clientY < box.top + box.height / 2;
    markInsertion(row, above ? 'top' : 'bottom');
    const next = above ? row : row.nextElementSibling;
    return next ? Number(next.dataset.entryId) : null;
  }

  function clearDrag() {
    markInsertion(null);
    panel.classList.remove('drag-over');
    toggle.classList.remove('drag-over');
  }
  for (const surface of [toggle, panel]) {
    surface.ondragenter = surface.ondragover = event => {
      if (!isPlaylistDrag(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = event.dataTransfer.effectAllowed === 'move' ? 'move' : 'copy';
      open();
      insertionTarget(event);
      surface.classList.add('drag-over');
    };
    surface.ondragleave = event => {
      if (!surface.contains(event.relatedTarget)) {
        surface.classList.remove('drag-over');
        markInsertion(null);
      }
    };
    surface.ondrop = event => {
      if (!isPlaylistDrag(event.dataTransfer)) return;
      event.preventDefault();
      const drop = readPlaylistDrop(event.dataTransfer);
      const before = insertionTarget(event);
      clearDrag();
      if (!drop) return;
      open();
      void add(drop, before);
    };
  }
  document.addEventListener('dragend', clearDrag);
  return {close, refresh() { if (loaded && !panel.hidden) render(); }};
}
