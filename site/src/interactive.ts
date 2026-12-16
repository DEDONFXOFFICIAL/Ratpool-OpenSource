import { grossShares, PAID_RANKS, POOL_BRACKETS } from "../../src/state/payout";
import { matchSecondsFor } from "../../src/state/poolClock";
import { poolSkulls } from "../../src/state/skulls";

// The interactive layer: scroll progress and hero depth, the live strip
// (rats in pools now, the latest podiums), the pinned match story, the payout
// calculator, numbers that count up as they arrive, and pool cards that lean
// toward the pointer. Nothing here is needed to read the page: every number
// and line is in the HTML, and reduced motion keeps all of it still.

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const wide = matchMedia('(min-width: 1025px)');
const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector);

// ---- Scroll: the progress line, and the hero's depth on wide screens ---------
const progress = $<HTMLElement>('#progress');
const heroSlides = $<HTMLElement>('.hero-slides');
const heroCopy = $<HTMLElement>('.hero-copy');
let scrollFrame = 0;
function onScroll() {
  scrollFrame = 0;
  const max = document.documentElement.scrollHeight - innerHeight;
  if (progress) progress.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max) : 0})`;
  const depth = wide.matches && !reduce.matches && scrollY < innerHeight * 1.2;
  if (heroSlides) heroSlides.style.transform = depth ? `translate3d(0, ${(scrollY * 0.28).toFixed(1)}px, 0)` : '';
  if (heroCopy) {
    heroCopy.style.transform = depth ? `translate3d(0, ${(scrollY * 0.1).toFixed(1)}px, 0)` : '';
    heroCopy.style.opacity = depth ? String(Math.max(0, 1 - scrollY / (innerHeight * 0.85))) : '';
  }
}
addEventListener(
  'scroll',
  () => {
    if (!scrollFrame) scrollFrame = requestAnimationFrame(onScroll);
  },
  { passive: true },
);
addEventListener('resize', onScroll, { passive: true });
onScroll();

// ---- Count up -------------------------------------------------------------
// A number marked data-count runs up from zero the first time its block comes
// into view. The text in the HTML is the answer it ends on.
function countUp(el: HTMLElement) {
  if (el.dataset.counted) return;
  el.dataset.counted = '1';
  const text = el.textContent ?? '';
  const m = /(\+?)(\d[\d,]*\.?\d*)/.exec(text);
  if (!m || reduce.matches) return;
  const target = Number(m[2].replace(/,/g, ''));
  if (!Number.isFinite(target) || target === 0) return;
  const decimals = (m[2].split('.')[1] ?? '').length;
  const fmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const started = performance.now();
  const tick = (now: number) => {
    const p = Math.min(1, (now - started) / 900);
    el.textContent = text.replace(m[0], m[1] + fmt.format(p === 1 ? target : target * (1 - (1 - p) ** 3)));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
export function countWithin(root: Element) {
  if (root instanceof HTMLElement && root.dataset.count !== undefined) countUp(root);
  root.querySelectorAll<HTMLElement>('[data-count]').forEach(countUp);
}

// ---- Pool cards lean toward the pointer (mouse and pen only) ----------------
document.querySelectorAll<HTMLElement>('.pool').forEach((card) => {
  card.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch' || reduce.matches) return;
    const r = card.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    card.style.setProperty('--rx', `${((0.5 - y) * 8).toFixed(2)}deg`);
    card.style.setProperty('--ry', `${((x - 0.5) * 10).toFixed(2)}deg`);
    card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
    card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
    card.classList.add('is-tilting');
  });
  card.addEventListener('pointerleave', () => card.classList.remove('is-tilting'));
});

// ---- Payout calculator -----------------------------------------------------------
const calcRange = $<HTMLInputElement>('#calc-range');
if (calcRange) {
  let entry = Number($<HTMLInputElement>('input[name="calc-tier"]:checked')?.value ?? 1);
  const set = (id: string, text: string) => {
    const el = $(id);
    if (el) el.textContent = text;
  };
  const render = () => {
    const n = Number(calcRange.value);
    const pot = entry * n;
    const prizes = grossShares(n);
    const money = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: entry < 10 ? 2 : 0,
      maximumFractionDigits: 2,
    });
    set('#calc-n', String(n));
    set('#calc-pot', money.format(pot));
    const tier = $<HTMLInputElement>('input[name="calc-tier"]:checked');
    const minutes = matchSecondsFor(tier?.dataset.tier, n) / 60;
    const next = POOL_BRACKETS.find(bracket => bracket.min > n);
    set('#calc-time', minutes + ' min');
    set('#calc-places', String(prizes.length));
    set('#calc-fee', money.format(pot / 10));
    set('#calc-prizes', money.format(pot * 9 / 10));
    set('#calc-net', money.format(pot * prizes[0] / 100 - entry));
    set('#calc-skulls', String(poolSkulls(1, entry, n)));
    set('#calc-next', next ? 'Next prize opens at ' + next.min + ' players.' : 'All seven prizes are open.');
    calcRange.setAttribute('aria-valuetext', n + ' players, ' + minutes + ' minutes, ' + prizes.length + (prizes.length === 1 ? ' prize' : ' prizes'));
    for (let i = 0; i < PAID_RANKS; i++) {
      const el = $<HTMLElement>(`#calc-${i + 1}`);
      const row = el?.closest<HTMLElement>('.calc-place');
      if (!row || !el) continue;
      const percent = prizes[i] ?? 0;
      row.style.display = percent ? '' : 'none';
      el.textContent = money.format(pot * percent / 100);
      row.querySelector('i')?.style.setProperty('--w', (100 * percent / prizes[0]) + '%');
    }
    set('#calc-mult', Number((n * prizes[0] / 100).toFixed(2)) + 'x');
    calcRange.style.setProperty('--fill', ((n - 2) / 38 * 100).toFixed(1) + '%');
  };
  calcRange.addEventListener('input', render);
  document.querySelectorAll<HTMLInputElement>('input[name="calc-tier"]').forEach((radio) =>
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      entry = Number(radio.value);
      render();
    }),
  );
  render();
}

// ---- Live strip --------------------------------------------------------------
// Rats seated in pools right now, from the room server's own list, and the
// last pools to pay, from the game's database with its public read-only key.
const ROOM = (import.meta.env.VITE_ROOM_SERVER_URL ?? '').replace(/\/+$/, '');
const DB = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const headers = KEY ? { apikey: KEY, authorization: `Bearer ${KEY}` } : undefined;
const escape = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const POOL_NAMES: Record<string, string> = { t1: 'The Drain', t2: 'Sewer Works', t3: 'The Furnace', t4: 'The Vault' };

const liveRats = $<HTMLElement>('#live-rats');
async function loadRats() {
  if (!ROOM || !liveRats || document.hidden) return;
  try {
    const r = await fetch(`${ROOM}/lobbies`, { signal: AbortSignal.timeout(10000) });
    const body = (await r.json()) as { rooms?: { mode?: string; humans?: number }[] };
    if (!r.ok || !Array.isArray(body.rooms)) return;
    const n = body.rooms.filter((x) => x.mode === 'pool').reduce((t, x) => t + Math.max(0, Number(x.humans) || 0), 0);
    liveRats.innerHTML = n > 0 ? `<b>${n}</b> ${n === 1 ? 'rat' : 'rats'} in pools right now` : 'Pools are open. Be first in.';
  } catch {
    // The line stays as it was.
  }
}
let ratsTimer: number | undefined;
function syncRats() {
  window.clearInterval(ratsTimer);
  if (document.hidden) return;
  void loadRats();
  ratsTimer = window.setInterval(() => void loadRats(), 20000);
}
document.addEventListener('visibilitychange', syncRats);
syncRats();

async function loadPodiums() {
  const wrap = $<HTMLElement>('#ticker-wrap');
  const track = $<HTMLElement>('#ticker');
  if (!DB || !headers || !wrap || !track) return;
  try {
    const r = await fetch(
      `${DB}/rest/v1/matches?select=id,tier,settled_at,results(wallet,rank,payout)&state=eq.settled&settled_at=not.is.null&order=settled_at.desc&limit=8`,
      { headers, signal: AbortSignal.timeout(15000) },
    );
    const matches = (await r.json()) as { tier: string; results: { wallet: string; rank: number; payout: number | string }[] }[];
    if (!r.ok || !Array.isArray(matches)) return;
    const podium = matches.flatMap((m) =>
      (m.results ?? [])
        .filter((x) => x.rank >= 1 && x.rank <= PAID_RANKS && Number(x.payout) > 0)
        .sort((a, b) => a.rank - b.rank)
        .map((x) => ({ ...x, payout: Number(x.payout), pool: POOL_NAMES[m.tier] ?? '' })),
    );
    if (!podium.length) return;
    const wallets = [...new Set(podium.map((x) => x.wallet))];
    const names = new Map<string, string>();
    const p = await fetch(`${DB}/rest/v1/profiles?wallet=in.(${wallets.map(encodeURIComponent).join(',')})&select=wallet,name`, {
      headers,
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (p?.ok) for (const row of (await p.json()) as { wallet: string; name: string }[]) names.set(row.wallet, row.name);
    const place = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th'];
    const items = podium
      .map((x) => {
        const who = names.get(x.wallet) && names.get(x.wallet) !== x.wallet ? names.get(x.wallet)! : `${x.wallet.slice(0, 4)}…${x.wallet.slice(-4)}`;
        return `<span class="tick"><b class="tick-rank tick-rank--${x.rank}">${place[x.rank - 1]}</b>${escape(who)}<em>+${x.payout.toFixed(2)}</em><small>${escape(x.pool)}</small></span>`;
      })
      .join('');
    // Twice over, so the strip loops without a seam.
    track.innerHTML = items + items.replace(/<span class="tick">/g, '<span class="tick" aria-hidden="true">');
    track.style.setProperty('--dur', `${Math.max(24, podium.length * 4)}s`);
    wrap.hidden = false;
  } catch {
    // No ticker rather than a broken one.
  }
}
void loadPodiums();

// ---- The demo video ----------------------------------------------------------
// Its cover until pressed, then YouTube's privacy-enhanced player in its place,
// playing at once. Nothing of YouTube's loads before someone asks for it.
for (const button of document.querySelectorAll<HTMLButtonElement>('.demo-play')) {
  button.addEventListener(
    'click',
    () => {
      const id = button.dataset.video;
      if (!id || !/^[\w-]{11}$/.test(id)) return;
      const player = document.createElement('iframe');
      player.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
      player.title = 'RatPool gameplay';
      player.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      player.allowFullscreen = true;
      // YouTube refuses to play an embed that does not say which site it is on.
      player.referrerPolicy = 'strict-origin-when-cross-origin';
      button.replaceWith(player);
      player.focus();
    },
    { once: true },
  );
}
