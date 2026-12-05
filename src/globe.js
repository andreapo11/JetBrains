// A slowly turning globe covered in JetBrains logo tiles, like the image sphere on Cosmos.

const LOGOS = [
  'intellij-idea',
  'pycharm',
  'kotlin',
  'webstorm',
  'clion',
  'goland',
  'rider',
  'rustrover',
  'phpstorm',
  'dataspell',
  'compose-multiplatform',
  'ktor',
  'teamcity',
  'youtrack',
  'qodana',
  'junie',
  'toolbox',
  'datalore',
  'resharper',
  'jetbrains-academy',
].map((n) => `/logos/${n}.svg`);

// Rings of tiles from the equator to near the poles; fewer tiles where the rings get smaller.
const RINGS = [0, 30, -30, 60, -60, 84, -84];
const GAP = 0.9; // how much of each slot a tile fills

export function buildGlobe(el) {
  const r = el.offsetWidth / 2;
  if (!r) return;
  const tiles = [];
  let i = 0;
  for (const lat of RINGS) {
    const cos = Math.cos((lat * Math.PI) / 180);
    const n = Math.max(3, Math.round(12 * cos));
    const w = 2 * r * cos * Math.sin(Math.PI / n) * GAP;
    const h = 2 * r * Math.sin(Math.PI / 12) * GAP;
    const size = Math.min(w, h);
    for (let k = 0; k < n; k++) {
      const lon = (360 / n) * k + (lat / 30) * 15; // stagger the rings like bricks
      const tile = document.createElement('div');
      tile.className = 'tile';
      Object.assign(tile.style, {
        width: `${w}px`,
        height: `${h}px`,
        margin: `${-h / 2}px 0 0 ${-w / 2}px`,
        transform: `rotateY(${lon}deg) rotateX(${lat}deg) translateZ(${r}px)`,
      });
      const img = document.createElement('img');
      img.src = LOGOS[i++ % LOGOS.length];
      img.alt = '';
      img.style.width = img.style.height = `${size * 0.9}px`;
      tile.append(img);
      tiles.push(tile);
    }
  }
  el.replaceChildren(...tiles);
}
