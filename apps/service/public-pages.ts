import {lookup} from 'node:dns/promises'
import {request} from 'node:https'
import {isIP} from 'node:net'

const failure=message=>Object.assign(new Error(message),{status:400})
const maxBytes=512000
export function publicIPv4(ip){
 if(isIP(ip)!==4)return false
 const [a,b,c]=ip.split('.').map(Number)
 return a>0&&a<224&&![10,127].includes(a)&&!(a===100&&b>=64&&b<=127)&&
  !(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0||b===88&&c===99))&&
  !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)
}
export async function publicTarget(value,hosts,resolve=lookup){
 let url
 try{url=new URL(value)}catch{throw failure('URL pública inválida.')}
 if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash||url.href.length>400||
    !Array.isArray(hosts)||!hosts.includes(url.hostname)||isIP(url.hostname)||!url.hostname.includes('.'))
  throw failure('El dominio o la URL no están autorizados para este proyecto.')
 const ips=await resolve(url.hostname,{all:true,family:4})
 if(!Array.isArray(ips)||!ips.length||!ips.every(row=>publicIPv4(row.address)))
  throw failure('El dominio no resolvió exclusivamente a direcciones públicas.')
 return {url,address:ips[0].address}
}
export async function readAllowedPage(value,hosts){
 const {url,address}=await publicTarget(value,hosts)
 return new Promise((resolve,reject)=>{
  const client=request(url,{agent:false,autoSelectFamily:false,family:4,signal:AbortSignal.timeout(8000),
   lookup:(_host,options,done)=>options?.all?done(null,[{address,family:4}]):done(null,address,4),
   headers:{Accept:'text/html,text/plain','Accept-Encoding':'identity','User-Agent':'ClaraLocal/1.0'}},response=>{
   const type=String(response.headers['content-type']??'')
   const encoding=response.headers['content-encoding']
   if(response.statusCode!==200||!/^text\/(?:plain|html)(?:;|$)/i.test(type)||
      encoding&&encoding!=='identity'||Number(response.headers['content-length'])>maxBytes){
    response.destroy()
    reject(failure('La página no devolvió texto público verificable.'))
    return
   }
   let bytes=0
   const chunks=[]
   response.on('data',chunk=>{
    bytes+=chunk.length
    if(bytes>maxBytes)response.destroy(failure('La página excede el presupuesto.'))
    else chunks.push(chunk)
   })
   response.on('error',reject)
   response.on('end',()=>{
    const text=Buffer.concat(chunks).toString('utf8')
    const title=text.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]??url.hostname
    const plain=value=>value.replace(/<(script|style|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ')
     .replace(/<!--[\s\S]*?-->/g,' ').replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim()
    resolve({kind:'opened',title:plain(title).slice(0,180),url:url.href,text:plain(text).slice(0,4200),publisher:url.hostname})
   })
  })
  client.on('error',reject)
  client.end()
 })
}
