import {chromium, webkit, firefox} from 'playwright';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {bytes, sha} from './project.mjs';
import {preview} from './preview.mjs';

export const production='https://v123-tech.github.io/olist-merchant-operations-dashboard/';

export async function launch(name=process.env.BROWSER_NAME||'chrome',online=false) {
  const type={chrome:chromium,msedge:chromium,chromium,firefox,webkit}[name];
  assert(type,'Use BROWSER_NAME=chrome, msedge, chromium, firefox or webkit');
  const channel=['chrome','msedge'].includes(name)?name:undefined;
  const server=online && process.env.TEST_PROXY;
  return type.launch({headless:true,channel,proxy:server?{server}:undefined});
}

export async function openTarget(online) {
  return online?{url:production,close:async()=>{}}:preview();
}

export async function checkPage(page,url) {
  const res=await page.goto(url,{waitUntil:'load',timeout:45000});
  assert.equal(res?.status(),200,'HTML '+url);
  const hash=sha(await res.body());
  assert.equal(hash,sha(await bytes('docs/index.html')),'The served HTML differs from docs/index.html');
  await page.locator('#home:not([hidden])').waitFor();
  await page.evaluate(()=>document.fonts.ready);
  return hash;
}

export async function downloadText(page,button) {
  const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
  assert(!await file.failure(),'Download failed');
  const result=(await readFile(await file.path())).toString('utf8');
  await file.delete();
  return {text:result,name:file.suggestedFilename()};
}
