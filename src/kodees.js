// Every player gets their own Kodee (the Kotlin mascot) that floats around the booth screen,
// drifting gently, bouncing off the screen edges, the centre content and each other.

const POOL = [
  'waving',
  'excited',
  'greeting',
  'pleased',
  'jumping',
  'naughty',
  'sitting',
  'electrified',
  'in-love',
  'surprised',
  'sharing',
  'welcoming',
  'winter',
  'loving',
  'shocked',
  'naughty-pose',
  'grumpy',
  'lost',
  'frightened',
  'frustrated',
  'angry',
].map((n) => `/kodee/kodee-${n}.png`);
const CAUGHT_IMG = '/kodee/kodee-sad.png';
const OUT_IMG = '/kodee/kodee-broken-hearted.png';

const NAV_H = 110; // keep Kodees below the nav bar
const SPEED = 38; // px per second

const field = document.getElementById('field');
const kodees = new Map(); // player id → floating Kodee
let clockOffset = 0; // server clock minus ours, for early releases
const assigned = new Map(); // player id → image, kept for the whole visit so a player keeps their Kodee

function imageFor(id) {
  if (!assigned.has(id)) {
    const used = new Set(assigned.values());
    assigned.set(
      id,
      POOL.find((src) => !used.has(src)) ?? POOL[assigned.size % POOL.length],
    );
  }
  return assigned.get(id);
}

/** Areas the Kodees float around: everything marked data-avoid that is on screen. */
function obstacles() {
  return [...document.querySelectorAll('[data-avoid]')]
    .filter((el) => !el.hidden)
    .map((el) => {
      const r = el.getBoundingClientRect();
      const m = 20;
      return { l: r.left - m, t: r.top - m, r: r.right + m, b: r.bottom + m };
    });
}

const overlaps = (k, o) =>
  k.x < o.r && k.x + k.w > o.l && k.y < o.b && k.y + k.h > o.t;

/** A free spot near the screen edges for a new Kodee. */
function spawnSpot(w, h) {
  const obs = obstacles();
  for (let i = 0; i < 60; i++) {
    const k = {
      x: Math.random() * (innerWidth - w),
      y: NAV_H + Math.random() * (innerHeight - NAV_H - h),
      w,
      h,
    };
    const crowded = [...kodees.values()].some(
      (o) => Math.hypot(o.x - k.x, o.y - k.y) < w * 1.1,
    );
    if (!obs.some((o) => overlaps(k, o)) && !crowded) return k;
  }
  // No free spot: start at the left or right edge, which is always outside the content.
  const x = Math.random() < 0.5 ? 10 : innerWidth - w - 10;
  return { x, y: NAV_H + Math.random() * (innerHeight - NAV_H - h), w, h };
}

function create(p) {
  const el = document.createElement('div');
  el.className = 'kodee';
  // Different sizes give depth, like the floating photos on Cosmos.
  el.style.width = `${9 + Math.random() * 4}em`;
  el.innerHTML =
    '<div class="kodee-in"><img alt="" /><span class="tag"></span></div>';
  field.append(el);
  const w = el.offsetWidth;
  const h = w * 1.25; // square image plus the name tag (the image may not have loaded yet)
  const spot = spawnSpot(w, h);
  const angle = Math.random() * Math.PI * 2;
  return {
    el,
    img: el.querySelector('img'),
    tag: el.querySelector('.tag'),
    ...spot,
    vx: Math.cos(angle) * SPEED,
    vy: Math.sin(angle) * SPEED,
    phase: Math.random() * Math.PI * 2, // for the gentle tilt and bob
    tilt: 6 + Math.random() * 8,
  };
}

/**
 * Make the floating Kodees match the current players.
 * Players who must stand still right now (the team answering the quiz, until an
 * early release) stop drifting and go blurry.
 */
export function syncKodees(players, status, phase, serverOffset = 0) {
  clockOffset = serverOffset;
  const ids = new Set(players.map((p) => p.id));
  for (const [id, k] of kodees) {
    if (ids.has(id)) continue;
    kodees.delete(id);
    k.el.classList.add('leaving');
    setTimeout(() => k.el.remove(), 500);
  }
  for (const p of players) {
    let k = kodees.get(p.id);
    if (!k) kodees.set(p.id, (k = create(p)));
    const out = status === 'playing' && (p.caught || p.disqualified);
    const src = p.disqualified
      ? OUT_IMG
      : p.caught
        ? CAUGHT_IMG
        : p.kodee
          ? `/kodee/kodee-${p.kodee}.png`
          : imageFor(p.id);
    if (k.img.getAttribute('src') !== src) k.img.src = src;
    k.tag.textContent = p.name; // textContent: nicknames are never treated as HTML
    k.el.className = 'kodee';
    if (status !== 'lobby' && p.role) k.el.classList.add(p.role);
    if (p.caught || p.disqualified) k.el.classList.add('caught');
    if (out || !p.connected || (status === 'lobby' && !p.ready))
      k.el.classList.add('faded');
    const waitingTeam = phase === 'hide' ? 'seeker' : 'hider';
    k.waiting = status === 'playing' && !out && p.role === waitingTeam;
    k.releaseAt = p.releaseAt;
    // During a game: hiders live on the left half, seekers on the right.
    k.side =
      status === 'playing' && p.role
        ? p.role === 'hider'
          ? 'left'
          : 'right'
        : null;
  }
}

// ---------- motion ----------

let last = performance.now();
function step(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const obs = obstacles();
  const list = [...kodees.values()];

  const serverNow = Date.now() + clockOffset;
  // The question in the middle splits the screen into the two team halves.
  const middle = document.getElementById('game-view');
  const mid = middle && !middle.hidden ? middle.getBoundingClientRect() : null;
  const sideRange = (k) =>
    !k.side || !mid
      ? null
      : k.side === 'left'
        ? [0, mid.left - k.w - 16]
        : [mid.right + 16, innerWidth - k.w];

  for (const k of list) {
    const range = sideRange(k);
    // Standing still: frozen in place and blurred until released.
    const still = k.waiting && !(k.releaseAt && serverNow >= k.releaseAt);
    k.el.classList.toggle('still', still);
    if (still) {
      // No drifting, but don't stay piled on top of another Kodee.
      for (const o of list) {
        if (o === k) continue;
        const dx = k.x - o.x;
        const dy = k.y - o.y;
        const d = Math.hypot(dx, dy) || 1;
        if (d < k.w * 0.9) {
          k.x += (dx / d) * 50 * dt;
          k.y += (dy / d) * 50 * dt;
        }
      }
      // ...and never stuck behind the content (e.g. a question card that grew).
      for (const o of obs) {
        if (!overlaps(k, o)) continue;
        const toLeft = k.x + k.w - o.l;
        const toRight = o.r - k.x;
        k.x +=
          (toLeft < toRight ? -1 : 1) *
          Math.min(120 * dt, Math.min(toLeft, toRight));
      }
      // ...and on its team's half (e.g. right after the game starts).
      if (range && k.x < range[0]) k.x = Math.min(range[0], k.x + 260 * dt);
      if (range && k.x > range[1]) k.x = Math.max(range[1], k.x - 260 * dt);
      k.x = Math.min(Math.max(k.x, 0), innerWidth - k.w);
      k.y = Math.min(Math.max(k.y, NAV_H), innerHeight - k.h * 0.8);
      k.el.style.transform = `translate(${k.x}px, ${k.y}px)`;
      continue;
    }

    // Keep a steady cruising speed.
    const v = Math.hypot(k.vx, k.vy) || 1;
    k.vx += ((k.vx / v) * SPEED - k.vx) * dt;
    k.vy += ((k.vy / v) * SPEED - k.vy) * dt;

    // Soft push away from neighbours.
    for (const o of list) {
      if (o === k) continue;
      const dx = k.x - o.x;
      const dy = k.y - o.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d < k.w * 1.3) {
        k.vx += (dx / d) * 60 * dt;
        k.vy += (dy / d) * 60 * dt;
      }
    }

    let nx = k.x + k.vx * dt;
    let ny = k.y + k.vy * dt;

    // Bounce off the screen edges.
    if (nx < 0 || nx + k.w > innerWidth)
      k.vx = nx < 0 ? Math.abs(k.vx) : -Math.abs(k.vx);
    if (ny < NAV_H || ny + k.h > innerHeight)
      k.vy = ny < NAV_H ? Math.abs(k.vy) : -Math.abs(k.vy);

    // Bounce off the content, from whichever side the Kodee came from.
    for (const o of obs) {
      if (!overlaps({ x: nx, y: ny, w: k.w, h: k.h }, o)) continue;
      const wasLeftOrRight = k.x + k.w <= o.l || k.x >= o.r;
      const wasAboveOrBelow = k.y + k.h <= o.t || k.y >= o.b;
      if (wasLeftOrRight)
        k.vx =
          k.x + k.w / 2 < (o.l + o.r) / 2 ? -Math.abs(k.vx) : Math.abs(k.vx);
      if (wasAboveOrBelow || !wasLeftOrRight)
        k.vy =
          k.y + k.h / 2 < (o.t + o.b) / 2 ? -Math.abs(k.vy) : Math.abs(k.vy);
      // Already inside (the layout changed under it): drift out sideways.
      if (!wasLeftOrRight && !wasAboveOrBelow)
        k.vx = k.x + k.w / 2 < (o.l + o.r) / 2 ? -SPEED * 2 : SPEED * 2;
    }

    // Stay on your team's half: head back if outside, bounce off its inner edge.
    if (range) {
      if (k.x < range[0]) k.vx = Math.max(Math.abs(k.vx), SPEED * 3);
      else if (k.x > range[1]) k.vx = -Math.max(Math.abs(k.vx), SPEED * 3);
      else if (nx < range[0]) k.vx = Math.abs(k.vx);
      else if (nx > range[1]) k.vx = -Math.abs(k.vx);
    }

    k.x = Math.min(
      Math.max(k.x + k.vx * dt, -k.w * 0.2),
      innerWidth - k.w * 0.8,
    );
    k.y = Math.min(
      Math.max(k.y + k.vy * dt, NAV_H - 20),
      innerHeight - k.h * 0.8,
    );

    const t = now / 1000 + k.phase;
    const rot = Math.sin(t * 0.7) * k.tilt;
    const bob = Math.sin(t * 1.6) * 6;
    k.el.style.transform = `translate(${k.x}px, ${k.y + bob}px) rotate(${rot}deg)`;
  }
  requestAnimationFrame(step);
}
requestAnimationFrame(step);
