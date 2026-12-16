import './style.css';
import './interactive.css';
import { countWithin } from './interactive';

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;

// Keep the first valid invite for 30 days, shared with the same-origin game.
const arrivalParams = new URLSearchParams(location.search);
const invitePattern = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
const inviteLifetime = 30 * 24 * 60 * 60 * 1000;
const inviteNow = Date.now();
const incomingInvite = [/^\/r\/([^/]+)\/?$/i.exec(location.pathname)?.[1], arrivalParams.get('ref')]
  .map((code) => code?.toUpperCase())
  .find((code): code is string => typeof code === 'string' && invitePattern.test(code));
let inviteCode: string | undefined;
try {
  const saved = JSON.parse(localStorage.getItem('ratpool.ref') ?? 'null');
  if (
    saved && typeof saved.code === 'string' && invitePattern.test(saved.code) &&
    typeof saved.at === 'number' && Number.isFinite(saved.at) &&
    inviteNow >= saved.at && inviteNow - saved.at < inviteLifetime
  ) inviteCode = saved.code;
} catch {
  // Storage may be unavailable or contain malformed data.
}
if (incomingInvite) {
  if (!inviteCode) {
    inviteCode = incomingInvite;
    try {
      localStorage.setItem('ratpool.ref', JSON.stringify({ code: inviteCode, at: inviteNow }));
    } catch {
      // The current invite still works when storage is unavailable.
    }
  }
  history.replaceState(history.state, '', '/');
}
if (inviteCode) {
  $('#invite-code').textContent = inviteCode;
  $('#invite-dialog-code').textContent = inviteCode;
  $('#invite-strip').removeAttribute('hidden');
  $('#invite-dialog').removeAttribute('hidden');
  // Play preserves this through installation; clipboard/network fallbacks
  // below remain available for website installs and older app versions.
  const play = $<HTMLAnchorElement>('#dl-play');
  const listing = new URL(play.href);
  listing.searchParams.set('referrer', new URLSearchParams({ ref: inviteCode }).toString());
  play.href = listing.toString();
}

async function copyInvite(code: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(code);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = code;
    field.readOnly = true;
    field.className = 'invite-copy-field';
    const focused = document.activeElement;
    document.body.append(field);
    try {
      field.select();
      field.setSelectionRange(0, code.length);
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    }
  }
}
const inviteCopy = $<HTMLButtonElement>('#invite-copy');
let inviteCopyTimer: number | undefined;
inviteCopy.addEventListener('click', async () => {
  if (!inviteCode || !(await copyInvite(inviteCode))) return;
  window.clearTimeout(inviteCopyTimer);
  inviteCopy.textContent = 'Copied';
  inviteCopyTimer = window.setTimeout(() => { inviteCopy.textContent = 'Copy'; }, 2000);
});

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
let paused = reduce.matches;

// Download-source choice, opened from every "Get the app" control.
const dialog = $<HTMLDialogElement>('#app-dialog');
const ROOM = (import.meta.env.VITE_ROOM_SERVER_URL ?? '').replace(/\/+$/, '');
function screenSignature() {
  const w = Math.round(screen.width), h = Math.round(screen.height);
  return `${Math.min(w, h)}x${Math.max(w, h)}@${Math.round(devicePixelRatio * 100) / 100}`;
}
// The app needs the invite outside this browser's storage.
function handOffInvite() {
  if (!inviteCode) return;
  void copyInvite(`RatPool invite code: ${inviteCode}`).catch(() => {});
  if (!ROOM || typeof navigator.sendBeacon !== 'function') return;
  try {
    navigator.sendBeacon(`${ROOM}/invite`, new Blob([
      JSON.stringify({ code: inviteCode, screen: screenSignature() }),
    ], { type: 'text/plain' }));
  } catch {
    // A failed hand-off must still allow the download.
  }
}
$('#dl-apk').addEventListener('click', handOffInvite);
$('#dl-play').addEventListener('click', handOffInvite);
document
  .querySelectorAll('.get-app')
  .forEach((button) => button.addEventListener('click', () => dialog.showModal()));
$('#close-dialog').addEventListener('click', () => dialog.close());

// On a phone or tablet the live game is the app: every Play link opens the
// download instead (desktop keeps /play). Same test as the game's own
// (src/native/device.ts).
const handheld =
  (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile === true ||
  /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle/i.test(navigator.userAgent) ||
  (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const android = /Android|Silk|Kindle/i.test(navigator.userAgent);
document.documentElement.classList.toggle('is-handheld', handheld);
document.documentElement.classList.toggle('is-desktop', !handheld);
if (handheld) {
  document.querySelectorAll<HTMLAnchorElement>('a[href="/play"], a[href="/play/"]').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault();
      dialog.showModal();
    }),
  );
  // Said as what it does there: on a phone, Play is the download (owner,
  // 2026-10-14: "why can't you just say download app").
  document.querySelectorAll<HTMLElement>('[data-handheld-label]').forEach((el) => {
    el.textContent = el.dataset.handheldLabel ?? el.textContent;
  });
  if (!android) {
    $('.dl-intro').textContent = 'RatPool is available on Android. Open this link on Android to install, or play on a desktop browser.';
    $('#dl-apk').setAttribute('hidden', '');
    $('.dl-help').setAttribute('hidden', '');
    $('.dl-after').setAttribute('hidden', '');
  }
}
// Testers who open a shared link inside X, Instagram, Facebook, TikTok or another
// app's own browser can't download the APK there: offer to reopen in Chrome
// (an Android intent), which brings them straight back to this dialog.
const ua = navigator.userAgent;
const inApp = /FBAN|FBAV|FB_IAB|Instagram|Twitter|TwitterAndroid|musical_ly|TikTok|Snapchat|Line\/|LinkedInApp|; wv\)/i.test(ua);
const androidMajor = Number(/Android (\d+)/i.exec(ua)?.[1] ?? 0);
if (android && inApp) {
  $('#dl-apk').setAttribute('hidden', '');
  $('#dl-inapp').removeAttribute('hidden');
  // Chrome has separate storage, so carry the invite in both URLs.
  const ref = inviteCode ? `&ref=${inviteCode}` : '';
  $<HTMLAnchorElement>('#dl-chrome').href =
    `intent://www.ratpool.example/?get=app${ref}#Intent;scheme=https;package=com.android.chrome;` +
    'S.browser_fallback_url=' + encodeURIComponent(`https://www.ratpool.example/?get=app${ref}`) + ';end';
}
if (android && androidMajor > 0 && androidMajor < 7) {
  $('#dl-apk').setAttribute('hidden', '');
  $('#dl-play').setAttribute('hidden', '');
  $('#dl-old').removeAttribute('hidden');
}
if (handheld && arrivalParams.get('get') === 'app') dialog.showModal();

dialog.addEventListener('click', (event) => {
  if (event.target === dialog) {
    const b = dialog.getBoundingClientRect();
    if (event.clientX < b.left || event.clientX > b.right || event.clientY < b.top || event.clientY > b.bottom)
      dialog.close();
  }
});
$('#year').textContent = String(new Date().getFullYear());

// Hero key art: one scene at a time, crossfading. The gold fill in the active
// dot is a CSS animation; when it ends the next scene comes up, so pausing the
// animation pauses the slideshow too. Reduced motion removes the animation, so
// scenes only change when a dot is pressed.
const slides = [
  { title: 'Small rats. <em>Big trouble.</em>', lede: 'A real-time multiplayer arena shooter. Enter a test USDC pool and compete for a share of the pot.' },
  { title: 'One shot. <em>One pool.</em>', lede: 'Aim, movement and timing decide every fight. Nothing in the store buys a stat.' },
  { title: 'Rats <em>drop in.</em>', lede: 'Staked matches seat 2–40 players.' },
  { title: 'Nobody fights <em>clean.</em>', lede: 'Seven weapons, each with a range it lives and dies by. The pistol is free, forever.' },
  { title: 'Top scores <em>get paid.</em>', lede: 'Up to seven winners share 90% of the pot. Test USDC has no cash value.' },
];
const hero = $<HTMLElement>('.hero');
const slideEls = [...document.querySelectorAll<HTMLElement>('.slide')];
const copy = $<HTMLDivElement>('.slide-copy');
const dots = $<HTMLDivElement>('#dots');
dots.innerHTML = slides
  .map(
    (_, index) =>
      `<button type="button" class="dot" data-slide="${index}" aria-label="Scene ${index + 1} of ${slides.length}" aria-current="${index === 0}"><span></span></button>`,
  )
  .join('');
let current = 0;
function showSlide(index: number) {
  if (index === current) return;
  current = (index + slides.length) % slides.length;
  slideEls.forEach((el, i) => el.classList.toggle('is-active', i === current));
  dots
    .querySelectorAll<HTMLButtonElement>('.dot')
    .forEach((dot, i) => dot.setAttribute('aria-current', String(i === current)));
  $('#slide-title').innerHTML = slides[current].title;
  $('#slide-lede').textContent = slides[current].lede;
  copy.classList.remove('is-swapping');
  void copy.offsetWidth;
  copy.classList.add('is-swapping');
}
dots.addEventListener('click', (event) => {
  const dot = (event.target as Element).closest<HTMLButtonElement>('.dot');
  if (dot) showSlide(Number(dot.dataset.slide));
});
dots.addEventListener('animationend', (event) => {
  if (event.animationName === 'dot-fill') showSlide(current + 1);
});
let touchX: number | null = null;
hero.addEventListener('touchstart', (event) => (touchX = event.touches[0].clientX), { passive: true });
hero.addEventListener('touchend', (event) => {
  if (touchX === null) return;
  const dx = event.changedTouches[0].clientX - touchX;
  touchX = null;
  if (Math.abs(dx) > 50) showSlide(current + (dx < 0 ? 1 : -1));
});

// The top bar sits clear over the key art, and turns solid once the page scrolls.
const nav = $<HTMLElement>('.nav');
const syncNav = () => nav.classList.toggle('is-solid', scrollY > 24);
addEventListener('scroll', syncNav, { passive: true });
syncNav();

let sceneVisible = true;
function syncMotion() {
  const still = paused || !sceneVisible || document.hidden;
  document.documentElement.classList.toggle('motion-paused', paused);
  hero.classList.toggle('is-paused', still);
  const motionButton = $<HTMLButtonElement>('#motion');
  motionButton.setAttribute('aria-pressed', String(paused));
  motionButton.disabled = reduce.matches;
  motionButton.setAttribute('aria-label', reduce.matches ? 'Reduced motion' : paused ? 'Resume motion' : 'Pause motion');
}
$('#motion').addEventListener('click', () => {
  paused = !paused;
  syncMotion();
});
reduce.addEventListener('change', () => {
  paused = reduce.matches;
  syncMotion();
});
new IntersectionObserver((entries) => {
  for (const entry of entries) if (entry.target === hero) sceneVisible = entry.isIntersecting;
  syncMotion();
}).observe(hero);
document.addEventListener('visibilitychange', syncMotion);
syncMotion();

// ---- Arsenal ---------------------------------------------------------------
// The game's own numbers (src/arena/shared.ts WEAPONS, src/economy/catalog.ts
// prices). Damage is per hit (a shotgun's six pellets together, a rocket's
// blast with its hit; its bar is the share of a rat's 100 health), rate is shots
// a second, range is how far a round carries in the arena.
const WEAPONS = [
  { name: 'Sewer Pistol', art: 'pistol', price: 'Free', damage: 16, rate: 4, range: 500, note: 'Free forever' },
  { name: 'Scrap SMG', art: 'smg', price: '0.10', damage: 9, rate: 10, range: 500, note: 'Sprays close' },
  { name: 'Alley Rifle', art: 'rifle', price: '0.45', damage: 11.2, rate: 10, range: 800, note: 'The all-rounder' },
  { name: 'Gut Shotgun', art: 'shotgun', price: '0.85', damage: 120, rate: 1.3, range: 275, note: 'Six pellets' },
  { name: 'Drain Sniper', art: 'sniper', price: '1.20', damage: 75, rate: 2.5, range: 1500, note: 'Instant round' },
  { name: 'Gutter Bazooka', art: 'bazooka', price: '1.60', damage: 160, rate: 1, range: 1500, note: 'Splash 150' },
  { name: 'Rusty Cutlass', art: 'cutlass', price: '2.00', damage: 100, rate: 2.5, range: 70, note: 'One-strike kill' },
];
const bar = (label: string, value: number, max: number) =>
  `<div class="meter"><span>${label}</span><i style="--v:${Math.max(6, Math.min(100, (value / max) * 100)).toFixed(0)}%"></i></div>`;
$('#arsenal-rail').innerHTML = WEAPONS.map(
  (w) => `<article class="gun glass reveal">
    <div class="gun-art"><img src="/assets/arsenal/${w.art}.webp" alt="" loading="lazy" /></div>
    <div class="gun-top"><h3>${w.name}</h3><span class="gun-price">${w.price === 'Free' ? 'Free' : `${w.price} <small>USDC</small>`}</span></div>
    ${bar('Damage', w.damage, 100)}${bar('Fire rate', w.rate, 10)}${bar('Range', w.range, 1500)}
    <p class="gun-note">${w.note}</p>
  </article>`,
).join('');

// ---- Live numbers ------------------------------------------------------------
// Straight from the game's database with its public read-only key: the same
// board the game shows. Anything that fails leaves the placeholder alone.
const DB = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
const headers = KEY ? { apikey: KEY, authorization: `Bearer ${KEY}` } : undefined;
const escape = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
async function loadLive() {
  if (!DB || !headers) return;
  try {
    const r = await fetch(`${DB}/rest/v1/leaderboard?select=name,wallet,skulls,matches&order=skulls.desc,name.asc&limit=10`, { headers });
    const rows = (await r.json()) as { name: string; wallet: string; skulls: number; matches: number }[];
    if (!r.ok || !Array.isArray(rows)) throw new Error('board');
    const label = (x: { name: string; wallet: string }) =>
      escape(x.name === x.wallet ? `${x.wallet.slice(0, 4)}…${x.wallet.slice(-4)}` : x.name);
    $('#board').innerHTML = rows.length
      ? rows
          .map(
            (x, i) =>
              `<li><span class="rank rank--${i + 1}">${i + 1}</span><span class="who">${label(x)}</span><span class="games">${x.matches} ${x.matches === 1 ? 'match' : 'matches'}</span><span class="skulls">${x.skulls}</span></li>`,
          )
          .join('')
      : '<li class="board-empty">The board is empty. The first win takes the top.</li>';
  } catch {
    $('#board').innerHTML = '<li class="board-empty">The ladder is resting. Check back in a moment.</li>';
  }
}
void loadLive();

// Settled volume excludes pending collections and full refunds.
const volumeTotal = $('#volume-total');
const volumeMatches = $('#volume-matches');
const volumeFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const matchFormat = new Intl.NumberFormat('en-US');
let displayedVolume: number | null = null;
let volumeFrame = 0;
let loadingVolume = false;

function showVolume(total: number, matches: number) {
  volumeMatches.textContent = `${matchFormat.format(matches)} ${matches === 1 ? 'match' : 'matches'}`;
  cancelAnimationFrame(volumeFrame);
  const from = displayedVolume;
  const paint = (value: number) => {
    displayedVolume = value;
    volumeTotal.textContent = volumeFormat.format(value);
  };
  // The first answer replaces the dash directly; subsequent changes count up.
  if (from === null || from === total || reduce.matches) {
    paint(total);
    return;
  }
  const started = performance.now();
  const tick = (now: number) => {
    const progress = reduce.matches ? 1 : Math.min(1, (now - started) / 1000);
    paint(progress === 1 ? total : from + (total - from) * (1 - (1 - progress) ** 3));
    if (progress < 1) volumeFrame = requestAnimationFrame(tick);
  };
  volumeFrame = requestAnimationFrame(tick);
}

async function loadVolume() {
  if (!DB || !headers || document.hidden || loadingVolume) return;
  loadingVolume = true;
  try {
    let total = 0;
    let matches = 0;
    for (let offset = 0; ; offset += 1000) {
      if (document.hidden) return;
      const response = await fetch(
        `${DB}/rest/v1/matches?select=pool&state=eq.settled&pool=gt.0&order=id.asc&limit=1000&offset=${offset}`,
        { headers, signal: AbortSignal.timeout(30000) },
      );
      if (!response.ok) throw new Error('volume');
      const rows: unknown = await response.json();
      if (!Array.isArray(rows)) throw new Error('volume');
      for (const row of rows) {
        const pool = row?.pool;
        if ((typeof pool !== 'number' && typeof pool !== 'string') || !Number.isFinite(Number(pool)) || Number(pool) <= 0)
          throw new Error('volume');
        total += Number(pool);
      }
      matches += rows.length;
      if (rows.length < 1000) break;
    }
    if (!Number.isFinite(total)) throw new Error('volume');
    showVolume(total, matches);
  } catch {
    // Keep the last complete answer (or the initial dash) on any failed page.
  } finally {
    loadingVolume = false;
  }
}

let volumeTimer: number | undefined;
function syncVolume() {
  window.clearInterval(volumeTimer);
  if (!document.hidden) {
    void loadVolume();
    volumeTimer = window.setInterval(() => void loadVolume(), 60000);
  }
}
document.addEventListener('visibilitychange', syncVolume);
syncVolume();

// ---- Reveal on scroll ----------------------------------------------------------
// Content is visible without script; with it, sections rise in as they arrive.
document.documentElement.classList.add('js');
const seen = new IntersectionObserver(
  (entries) => {
    for (const e of entries)
      if (e.isIntersecting) {
        e.target.classList.add('in');
        countWithin(e.target);
        seen.unobserve(e.target);
      }
  },
  { rootMargin: '0px 0px -8% 0px', threshold: 0.12 },
);
document.querySelectorAll('.reveal').forEach((el, i) => {
  (el as HTMLElement).style.setProperty('--d', `${(i % 4) * 70}ms`);
  seen.observe(el);
});
