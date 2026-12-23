import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {aliases,site} from './build.mjs';

const prefix='/olist-merchant-operations-dashboard/';
const mime={'html':'text/html; charset=utf-8', 'pdf':'application/pdf', 'svg':'image/svg+xml'};
const files=new Set(['index.html','miaodian.pdf','favicon.svg',...aliases]);
export async function preview(port=0) {
  const server=createServer(async(req,res)=>{
    try {
      const {pathname}=new URL(req.url,'http://127.0.0.1');
      if(!['GET','HEAD'].includes(req.method))return res.writeHead(405).end();
      let name=pathname.startsWith(prefix)?pathname.slice(prefix.length):pathname.slice(1);
      if (!name || name.endsWith('/')) name+='index.html';
      if (!files.has(name))return res.writeHead(404).end();
      const raw=await readFile(new URL(name,site));
      res.writeHead(200,{'Content-Type':mime[name.split('.').at(-1)],'Content-Length':raw.length,
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(req.method==='HEAD'?undefined:raw);
    } catch (e) { res.writeHead(e.code==='ENOENT'?404:400).end(); }
  });
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,'127.0.0.1',resolve);
  });
  const url='http://127.0.0.1:'+server.address().port+prefix;
  return {url,close:()=>new Promise(resolve=>server.close(resolve))};
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {url}=await preview(Number(process.argv[2]??0));
  console.log('请用浏览器打开 '+url+'，按 Ctrl+C 停止预览。');
}
