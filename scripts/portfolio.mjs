/** Capture a real app session. Use --online --compare after publishing. */
import assert from 'node:assert/strict';
import {mkdir,writeFile,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {checkPage,openTarget,launch} from './browser-utils.mjs';
import {base,bytes,sha} from './project.mjs';

const online=process.argv.includes('--online');
const compare=process.argv.includes('--compare');
const target=await openTarget(online);
const browser=await launch('chrome',online).catch(async e=>{await target.close();throw e;});
const dir=new URL('output/pdf/',base);
await mkdir(dir,{recursive:true});
const trace={target:online?target.url:'local',browser:browser.version(),width:1152,height:900,images:{}};
async function save(name,image){
  trace.images[name]={sha256:sha(image),bytes:image.length};
  const path='portfolio/'+name;
  if (compare) {
    await writeFile(new URL('capture-'+name,dir),image);
    assert.equal(sha(image),sha(await bytes(path)),name+' changed');
  } else {
    await writeFile(new URL(path,base),image);
  }
}
try {
  const {width,height}=trace;
  const p=await browser.newPage({viewport:{width,height},deviceScaleFactor:1,locale:'zh-CN'});
  trace.htmlSHA256=await checkPage(p,target.url);
  await save('home.png',await p.screenshot({fullPage:true,animations:'disabled'}));
  await p.close();
  const orders=await browser.newPage({viewport:{width,height},deviceScaleFactor:2,locale:'zh-CN'});
  await checkPage(orders,target.url);
  await orders.click('#try');
  await orders.locator('#orders .list-layout').waitFor();
  await orders.mouse.move(0,0);
  await orders.evaluate(()=>document.fonts.ready);
  assert.equal(await orders.locator('.detail h2').innerText(),'订单 0319-330');
  // Only trim page margins and navigation. The controls and data are unmodified.
  const top=await orders.locator('.toolstrip').boundingBox();
  const bottom=await orders.locator('.list-layout').boundingBox();
  assert.equal(top.x,bottom.x);
  const clip={x:top.x,y:top.y-3,width:top.width,height:bottom.y+bottom.height-top.y+6};
  await save('orders.png',await orders.screenshot({clip,animations:'disabled'}));
  await orders.click('nav [href="#mine"]');
  await orders.locator('[data-work="sample"]').click();
  await orders.locator('#minutes').fill('30');
  await orders.locator('#minutes').blur();
  await orders.mouse.move(0,0);
  assert.equal(await orders.locator('#work-size').innerText(),'已查 0 / 6 单');
  const area=await orders.locator('#mine').boundingBox();
  const grid=await orders.locator('.my-grid').boundingBox();
  await save('work.png',await orders.screenshot({clip:{x:area.x,y:area.y+18,width:area.width,
    height:grid.y+grid.height-area.y},animations:'disabled'}));
  await orders.close();
  if (!compare) {
    const doc=await browser.newPage({viewport:{width:794,height:1123},locale:'zh-CN'});
    await doc.emulateMedia({media:'print'});
    await doc.goto(new URL('portfolio/case.html',base).href);
    await doc.evaluate(()=>document.fonts.ready);
    assert(await doc.locator('img').evaluateAll(imgs=>imgs.every(i=>i.complete&&i.naturalWidth>0)));
    const dims=await doc.evaluate(()=>({
      usedMm:document.querySelector('main').getBoundingClientRect().height*25.4/96,
      rightMm:document.querySelector('footer').getBoundingClientRect().right*25.4/96,
      links:[...document.links].map(a=>a.href)
    }));
    console.log('Page metrics',dims);
    assert(dims.links.length>=5&&dims.links.every(l=>l.startsWith('https://')));
    const file=new URL('miaodian.pdf',dir);
    const data=await doc.pdf({path:fileURLToPath(file),preferCSSPageSize:true,printBackground:true,
      displayHeaderFooter:false,tagged:true});
    assert(dims.usedMm<296.9,'PDF overflows A4');
    await copyFile(file,new URL('docs/miaodian.pdf',base));
    trace.pdf={sha256:sha(data),bytes:data.length};
    await doc.close();
  }
  await writeFile(new URL(online?'capture-online.json':'capture.json',dir),JSON.stringify(trace,null,2)+'\n');
  console.log(trace);
} finally {await browser.close();await target.close();}
