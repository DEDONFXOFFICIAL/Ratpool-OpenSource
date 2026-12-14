// Prepare LOCAL metadata only AFTER the build is available to the intended
// players on Google Play. This script never uploads to Play or deploys Vercel.
// Usage after availability is confirmed: node scripts/activate-play-release.mjs --play-live
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=xyz.ratpool.app';

export function playHandoffConfig(config) {
  const legacy = {
    source: '/download/RatPool.apk',
    has: [{ type: 'query', key: 'v', value: '[0-9]+' }],
    missing: [{ type: 'query', key: 'source', value: 'website' }],
    destination: PLAY_STORE_URL,
    permanent: false,
  };
  return {
    ...config,
    redirects: [legacy, ...(config.redirects ?? []).filter((rule) =>
      !(rule.source === legacy.source && rule.destination === PLAY_STORE_URL))],
  };
}

export function playReleaseMetadata(gradle, current, minimumText) {
  const versionCode = Number(gradle.match(/versionCode (\d+)/)?.[1]);
  const versionName = gradle.match(/versionName "([^"]+)"/)?.[1];
  const minVersionCode = Number(minimumText.trim());
  if (!Number.isSafeInteger(versionCode) || versionCode < 1 || !versionName) throw new Error('Invalid app version.');
  if (!/^\d+$/.test(minimumText.trim()) || !Number.isSafeInteger(minVersionCode) || minVersionCode > versionCode) throw new Error('Invalid minimum version.');
  if (typeof current.versionCode === 'number' && versionCode < current.versionCode) throw new Error('Refusing to advertise an older build.');
  return { versionCode, versionName, minVersionCode, channel: 'play' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv.includes('--play-live')) {
    throw new Error('No files changed. Confirm this exact build is available to players on Google Play before using --play-live.');
  }
  const page = readFileSync('site/index.html', 'utf8');
  if (!/id="dl-apk"[^>]+source=website/.test(page)) throw new Error('Website APK choice must bypass the legacy update redirect.');
  const current = JSON.parse(readFileSync('site/public/download/version.json', 'utf8'));
  const release = playReleaseMetadata(readFileSync('android/app/build.gradle', 'utf8'), current,
    readFileSync('site/public/download/min-version.txt', 'utf8'));
  const paths = ['vercel.json', 'site/vercel.json'];
  const configs = paths.map((path) => playHandoffConfig(JSON.parse(readFileSync(path, 'utf8'))));
  paths.forEach((path, i) => writeFileSync(path, JSON.stringify(configs[i], null, 2) + '\n'));
  writeFileSync('site/public/download/version.json', JSON.stringify(release) + '\n');
  console.log(`Prepared Play update ${release.versionName} (${release.versionCode}) locally. Deploy these changes only after confirming Play availability. Minimum remains ${release.minVersionCode}.`);
}
