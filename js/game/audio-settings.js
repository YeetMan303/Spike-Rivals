// Spikeline Volleyball: the "Music & sound" part of Settings. main.js passes its own row/seg/el/btn helpers.
// Songs picked here stay on this device (IndexedDB, or this session only); nothing is uploaded.
import { applyAudioSettings, addSongs, clearSongs, nextSong, songInfo, onMusicChange, MUSIC_TRACKS } from './music.js';

export function audioSettings(S, save, { row, seg, el, btn }) {
  const box = el('div', 'audio-set');
  const apply = () => applyAudioSettings(S);
  box.appendChild(el('h3', '', 'Music & sound'));
  box.appendChild(row('Music', seg([['on', 'On'], ['off', 'Off']], S.music ? 'on' : 'off', (k) => { S.music = k === 'on'; save(); apply(); })));
  const slider = (key) => {
    const w = el('div', 'vol');
    const r = el('input'); r.type = 'range'; r.min = '0'; r.max = '100'; r.step = '5'; r.value = String(Math.round((S[key] ?? 0.6) * 100));
    r.style.cssText = 'width:min(220px,48vw);accent-color:#ffb703;touch-action:pan-x';
    const v = el('span', 'dim', `${r.value}%`); v.style.minWidth = '38px';
    r.addEventListener('input', () => { S[key] = +r.value / 100; v.textContent = `${r.value}%`; apply(); });
    r.addEventListener('change', () => save());
    w.style.cssText = 'display:flex;align-items:center;gap:8px';
    w.append(r, v);
    return w;
  };
  box.appendChild(row('Music volume', slider('musicVol')));
  box.appendChild(row('Effects volume', slider('sfxVol')));

  const mineNote = el('div', 'dim'); mineNote.style.width = '100%';
  const srcSeg = () => seg([['builtin', 'Built-in'], ['mine', 'My songs']], S.musicSrc === 'mine' ? 'mine' : 'builtin', (k) => {
    S.musicSrc = k; save(); apply();
    if (k === 'mine' && !songInfo().count) mineNote.textContent = 'Add some songs below first. Built-in music plays until then.';
    sync();
  });
  const srcRow = row('Play', srcSeg(), mineNote); box.appendChild(srcRow);

  const trackRow = row('Built-in track', seg([['auto', 'Auto (menu / match / beach)'], ...MUSIC_TRACKS.map((t) => [t.id, t.name])], S.track || 'auto', (k) => { S.track = k; save(); apply(); }));
  box.appendChild(trackRow);

  // Your songs: file picker (audio files on this phone), playlist controls
  const input = el('input'); input.type = 'file'; input.accept = 'audio/*'; input.multiple = true; input.style.display = 'none';
  input.className = 'song-input';
  const status = el('div', 'dim'); status.style.width = '100%';
  const now = el('div', 'dim'); now.style.width = '100%';
  const add = btn('＋ Add songs', 'small', () => input.click());
  const next = btn('⏭ Next song', 'small', () => { if (songInfo().count) { S.musicSrc = 'mine'; save(); apply(); nextSong(); sync(); } });
  const clear = btn('Remove my songs', 'small ghost', () => { clearSongs().then(() => { if (S.musicSrc === 'mine') { S.musicSrc = 'builtin'; save(); apply(); } sync(); }); });
  input.addEventListener('change', async () => {
    const files = input.files; if (!files || !files.length) return;
    status.textContent = 'Adding…';
    const r = await addSongs(files);
    input.value = '';
    if (r.added) { S.musicSrc = 'mine'; save(); apply(); if (!songInfo().playing) nextSong(); }
    else status.textContent = 'Those files are not audio this browser can play.';
    sync(r.added);
  });
  box.appendChild(row('Your songs', add, next, clear, input, now, status));

  function sync(justAdded = 0) {
    const i = songInfo();
    next.disabled = !i.count; clear.disabled = !i.count;
    srcRow.querySelector('.ctl').replaceChildren(srcSeg(), mineNote);
    if (i.count || S.musicSrc !== 'mine') mineNote.textContent = '';
    trackRow.style.opacity = S.musicSrc === 'mine' && i.count ? '0.5' : '';
    now.textContent = i.playing && S.musicSrc === 'mine' && S.sound && S.music ? `Now playing: ${i.playing}` : '';
    const where = i.storage === 'saved' ? 'Saved on this device, so they stay after a reload.'
      : i.storage === 'session' ? 'This view can\'t save files, so your songs last until you reload or close the game.' : '';
    status.textContent = `${justAdded ? `Added ${justAdded}. ` : ''}${i.count ? `${i.count} song${i.count > 1 ? 's' : ''}, shuffled. ` : 'Pick audio files from your phone (mp3, m4a, wav). '}${where} Your songs never leave your device.`;
  }
  sync();
  const off = onMusicChange(() => { if (!box.isConnected) { off(); return; } sync(); });
  return box;
}
