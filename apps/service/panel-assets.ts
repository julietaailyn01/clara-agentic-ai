import {existsSync,readFileSync} from 'node:fs';
const legacy=new URL('../panel/',import.meta.url);
const build=new URL('../../frontend/dist/',import.meta.url);
const legacyFiles=new Set(['index.html','panel.js','markdown.js','video.js','style.css']);
function fileResponse(file:URL,name:string){
 const type=name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html';
 return new Response(readFileSync(file),{headers:{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export function panelAssets(){return {fetch(request:Request){
 const name=new URL(request.url).pathname.slice(1)||'index.html';
 if(existsSync(new URL('index.html',build))&&(name==='index.html'||/^assets\/[A-Za-z0-9._-]+\.(?:js|css)$/.test(name))){
  const file=new URL(name,build);if(existsSync(file))return fileResponse(file,name);
 }
 if(name==='legacy')return fileResponse(new URL('index.html',legacy),'index.html');
 if(!legacyFiles.has(name))return new Response('Not found',{status:404});
 return fileResponse(new URL(name,legacy),name);
}};}
