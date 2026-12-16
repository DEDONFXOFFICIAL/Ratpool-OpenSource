import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createServer, preview } from 'vite';
import path from 'node:path';
const deployed = process.argv[2];
let game, site, browser;
try {
  if (!deployed) {
    process.env.VITE_BASE = '/play/';
    process.env.VITE_CHAIN = 'off';
    game = await createServer({ server: { host: '127.0.0.1', port: 4227, strictPort:true } });
    await game.listen();
    site = await preview({ root: path.resolve('site'), configFile:false, preview: {
      host:'127.0.0.1',port:4228,strictPort:true,
      proxy:{'^/play(?:/|$)': 'http://127.0.0.1:4227'}
    }});
  }
  const base = deployed || 'http://127.0.0.1:4228';
  browser = await chromium.launch({channel:process.env.RATPOOL_TEST_BROWSER || 'chromium', args:['--enable-unsafe-swiftshader']});
  for (const [name, ua] of [
    ['android', 'Linux; Android 14; Pixel 7 Mobile'],
    ['tablet', 'Linux; Android 12; SM-X200'],
    ['iphone', 'iPhone; CPU iPhone OS 17_0 like Mac OS X'],
    ['ipad', 'Macintosh; Intel Mac OS X 10_15_7'],
    ['desktop', '']
  ]) {
    const page = await browser.newPage(ua ? {
      isMobile: true, hasTouch:true, viewport:{width:390,height:844},
      userAgent:'Mozilla/5.0 ('+ua+') AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36'
    } : {});
    if (name==='ipad') await page.addInitScript(()=>Object.defineProperty(navigator,'maxTouchPoints',{value:5}));
    const apple = ['ipad','iphone'].includes(name);
    for (const url of deployed ? ['/play/', '/play','/demo','/demo/','/demo/old'] : ['/play/']) {
      await page.goto(base+url+'?ref=ABC234',{waitUntil:'domcontentloaded',timeout:deployed ? 45000 : 180000});
      if (ua) {
        await page.locator('#app-dialog[open]').waitFor({timeout:15000});
        assert.equal(new URL(page.url()).pathname,'/');
        assert.equal(await page.locator('#dl-play').isVisible(),true);
        if (apple || !deployed) assert.equal(await page.locator('#dl-apk').isVisible(), false);
        assert.equal(await page.locator('#invite-dialog-code').textContent(),'ABC234');
        assert.equal(await page.locator('#root').count(),0);
      } else {
        await page.locator('#root > *').first().waitFor({state:'attached',timeout:deployed ? 45000 : 180000});
        assert.match(new URL(page.url()).pathname,/^\/play\/?$/);
      }
      console.log('PASS',name,url);
    }
    await page.close();
  }
} finally {
  await browser?.close();
  site?.httpServer.close();
  await game?.close();
}
