/** Build the same HTML for Pages and local use. No runtime asset downloads. */
import {mkdir, writeFile, lstat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {Script} from 'node:vm';
import assert from 'node:assert/strict';
import {loadProject, base, read, sha} from './project.mjs';
import {decode, simulate, num} from '../src/orders.mjs';

export const site = new URL('docs/',base);
export const aliases = ['app/index.html','case.html','dist/index.html','dist/case.html','dist/app/index.html'];
export const legacy = name => '../'.repeat(name.split('/').length-1)+'index.html';

export async function compile() {
  const payload=await loadProject();
  const {age,due,gap}=simulate(decode(payload).weeks);
  assert.deepEqual([age.count,due.count,age.hits,due.hits,gap],[576,576,262,227,35]);
  const orderSource=(await Promise.all(['orders','plan'].map(n=>read('src/'+n+'.mjs')))).join('\n');
  const js=await Promise.all(['list','home','work','findings','app'].map(n=>read('src/'+n+'.js')));
  const script=["'use strict';","(()=>{",orderSource.replace(/^export /gm,''),...js,
    'start('+JSON.stringify(payload).replaceAll('<','\\u003c')+');','})();'].join('\n');
  new Script(script);
  const css=(await Promise.all(['main','pages','narrow','work'].map(n=>read('src/'+n+'.css')))).join('\n');
  assert(!/<\/script/i.test(script) && !/<\/style/i.test(css));
  const mark=await read('src/mark.svg');
  const lookup={
    '/* APP */':script, '/* STYLE */':css,
    __HASH__:createHash('sha256').update(script).digest('base64'),
    __ICON__:Buffer.from(mark).toString('base64'),
    __MARK__:mark.replace('<svg ','<svg aria-hidden="true" '),
    __DRAWING__:await read('src/delivery.svg'),
    __FIRST__:payload.weeks[0].n, __SOURCE__:num(payload.source), __GAP__:gap,
    __AGE__:age.hits, __DUE__:due.hits, __CHECKED__:age.count,
    __DUE_WIDTH__:(100*due.hits/age.hits).toFixed(4), __AGE_WIDTH__:100
  };
  let html=await read('src/index.html');
  for(const [needle,replacement] of Object.entries(lookup)) {
    assert(html.includes(needle),needle);
    html=html.replaceAll(needle,()=>String(replacement));
  }
  assert(!/__[A-Z_]+__/.test(html));
  assert.equal(html.match(/<script>([\s\S]+)<\/script>/)[1],script);
  const outputs=new Map([['index.html',html],['favicon.svg',mark],['.nojekyll','\n']]);
  for(const name of aliases) {
    const url=legacy(name);
    outputs.set(name,`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>瞄店｜电商订单排查</title><link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,${lookup.__ICON__}"><meta http-equiv="refresh" content="0;url=${url}"><a href="${url}">打开瞄店</a></html>\n`);
  }
  return {outputs,summary:{htmlBytes:Buffer.byteLength(html),htmlSHA256:sha(html),
    weeks:payload.weeks.length,candidates:payload.weeks.reduce((n,w)=>n+w.n,0),
    publishedOrders:payload.weeks.reduce((n,w)=>n+w.cases.length,0),age,due,gap}};
}
export async function saveSite(outputs) {
  for(const [name,content] of outputs) {
    const file=new URL(name,site);
    for (const p of [site,new URL('.',file),file]){
      const stat=await lstat(p).catch(e=>{if(e.code!=='ENOENT') throw e;});
      if (stat?.isSymbolicLink()) throw new Error('发布目录不能含链接');
    }
    await mkdir(new URL('.',file),{recursive:true});
    await writeFile(file,content);
  }
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {outputs,summary}=await compile();
  await saveSite(outputs);
  console.log(JSON.stringify(summary,null,2));
}
