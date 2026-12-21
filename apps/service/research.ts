const owner='owner'
const zone='America/Argentina/Buenos_Aires'
const normalized=value=>value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
const decode=value=>String(value??'').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]*>/g,' ')
  .replace(/&(amp|lt|gt|quot|#39|nbsp);/g,(_,k)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'",nbsp:' '})[k])
  .replace(/&#(\d{2,5});/g,(_,n)=>String.fromCodePoint(Math.min(Number(n),65535))).replace(/\s+/g,' ').trim()
const agent={'User-Agent':'ClaraLocal/1.0 (asistente personal de consulta)'}
const safeLink=value=>{
  try {
    const url=new URL(value)
    return url.protocol==='https:'&&!url.username&&!url.password&&url.href.length<650?url.href:null
  } catch {return null}
}
async function fetchSource(url,headers={}) {
  const response=await fetch(url,{headers:{...agent,...headers},signal:AbortSignal.timeout(6500),redirect:'error'})
  if (!response.ok) throw new Error('Fuente no disponible')
  if(Number(response.headers.get('content-length'))>1000000||!response.body)throw new Error('Respuesta demasiado grande')
  const reader=response.body.getReader()
  const decoder=new TextDecoder()
  let total=0, text=''
  try{
    while(true){
      const {done,value}=await reader.read()
      if(done)return text+decoder.decode()
      total+=value.byteLength
      if(total>1000000)throw new Error('Respuesta demasiado grande')
      text+=decoder.decode(value,{stream:true})
    }
  }finally{await reader.cancel().catch(()=>{})}
}

export function researchQuery(input) {
  const line=String(input??'').trim().replace(/^[@¿¡!\s]+/,'').replace(/^clara[,\s]+/i,'')
  const detect=/^(?:\/investigar(?:\s|$)|(?:pod[eé]s|podr[ií]as|me pod[eé]s)\s+(?:investigar|buscar|averiguar|consultar)|(?:investig[aá](?:me)?|averigu[aá](?:me)?)(?:\s|$)|(?:busc[aá](?:me)?|consult[aá](?:me)?)\s+(?:en\s+)?(?:internet|la web)|(?:qu[eé] (?:dice|hay) (?:en\s+)?(?:internet|la web)))/i
  if(!detect.test(line)) return null
  return line.replace(detect,'').replace(/^(?:\s*(?:en internet|en la web|sobre|acerca de|informaci[oó]n sobre|si))+/i,'')
    .replace(/^[\s:,-]+|[?!.\s]+$/g,'')
}
function sanitize(value) {
  return String(value??'').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'').replace(/\b(?:GOCSPX-|sk-[A-Za-z0-9_-]{8}|bot\d+:|Bearer\s+)[A-Za-z0-9_:-]{8,}\b/gi,'')
    .replace(/\+\d(?:[\d() -]{7,})\d/g,'').replace(/\s+/g,' ').trim().slice(0,230)
}
function topicWords(value) {
  const ignored=new Set(['que','qué','como','cómo','cuando','donde','hoy','actualizado','desde','necesito','quiero','sobre','para','entre','esta','estos','hay','los','las','una','uno','del','con','por','cual','dame','america','internet'])
  return decode(value).split(/[^\p{L}\p{N}]+/u).filter(word=>word.length>=3&&!ignored.has(normalized(word))).slice(0,8).join(' ')
}
export async function searchPublicWiki(topic) {
  const root='https://es.wikipedia.org'
  const response=JSON.parse(await fetchSource(root+'/w/rest.php/v1/search/page?'+new URLSearchParams({q:topic,limit:'4'}),{Accept:'application/json'}))
  const relevant=(response.pages??[]).filter(item=>typeof item.key==='string'&&item.key&&!item.key.includes(':')).slice(0,3)
  return relevant.map(item=>({kind:'reference',publisher:'Wikipedia en español',title:decode(item.title).slice(0,115),
    text:decode(item.excerpt||item.description).slice(0,230),date:null,url:root+'/wiki/'+encodeURIComponent(item.key.replaceAll(' ','_'))}))
}
export async function searchPublicNews(topic) {
  const url='https://news.google.com/rss/search?'+new URLSearchParams({q:topic+' when:30d',hl:'es-419',gl:'AR',ceid:'AR:es-419'})
  const source=await fetchSource(url,{Accept:'application/rss+xml'})
  const terms=normalized(topic).split(/\s+/).map(word=>word.replace(/s$/,'')).filter(word=>word.length>=3)
  const out=[]
  for (const match of source.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const pick=tag=>match[1].match(new RegExp('<'+tag+'(?:\\s[^>]*)?>([\\s\\S]*?)<\\/'+tag+'>','i'))?.[1]
    const date=new Date(decode(pick('pubDate')))
    const link=safeLink(decode(pick('link')))
    if (!link||!Number.isFinite(+date)||Date.now()-Date.parse(date)>31*86400000||+date>Date.now()+86400000) continue
    const publisher=decode(pick('source')).slice(0,65)||'Medio indexado por Google Noticias'
    const rawTitle=decode(pick('title'))
    const title=rawTitle.endsWith(' - '+publisher)?rawTitle.slice(0,-publisher.length-3):rawTitle
    const headline=normalized(title)
    const overlap=terms.filter(term=>headline.includes(term)).length
    if (title&&overlap>=Math.min(2,terms.length)) out.push({kind:'headline',publisher,title:title.slice(0,165),text:'',date:date.toISOString().slice(0,10),url:link})
    if (out.length===4) break
  }
  return out
}
export async function searchCrossref(topic){
 const query=new URLSearchParams({query:topic,rows:'3',select:'DOI,title,published,publisher'})
 const data=JSON.parse(await fetchSource('https://api.crossref.org/works?'+query,{Accept:'application/json'}))
 return (data.message?.items??[]).slice(0,3).flatMap(item=>{
  if(typeof item.DOI!=='string'||!/^10\.\d{4,9}\/[\w.()/:;-]+$/u.test(item.DOI))return []
  const parts=item.published?.['date-parts']?.[0]
  return [{kind:'bibliography',publisher:decode(item.publisher??'Crossref').slice(0,80),
   title:decode(item.title?.[0]).slice(0,180),text:'Ficha bibliográfica. El artículo no se leyó.',
   date:Array.isArray(parts)&&parts.every(Number.isInteger)?parts.map((value,index)=>String(value).padStart(index?2:4,'0')).join('-'):null,
   url:'https://doi.org/'+item.DOI.split('/').map(encodeURIComponent).join('/')}]
 }).filter(item=>item.title)
}
export async function readPublicWiki(address){
 const url=new URL(address)
 if(url.origin!=='https://es.wikipedia.org'||url.username||url.password||!url.pathname.startsWith('/wiki/'))return null
 const name=url.pathname.slice(6)
 if(!name||name.includes('/')||url.search||url.hash)return null
 const result=JSON.parse(await fetchSource(url.origin+'/api/rest_v1/page/summary/'+name,{Accept:'application/json'}))
 return typeof result.extract==='string'?decode(result.extract).slice(0,1400):null
}
async function brave(topic,key,fresh) {
  const url='https://api.search.brave.com/res/v1/web/search?'+new URLSearchParams({
    q:topic,search_lang:'es',count:'5',...(fresh?{freshness:'pm'}:{})})
  const data=JSON.parse(await fetchSource(url,{Accept:'application/json','X-Subscription-Token':key}))
  return (data.web?.results??[]).slice(0,5).flatMap(item=>{
    const link=safeLink(item.url)
    if (!link) return []
    return [{kind:'web',publisher:new URL(link).hostname,title:decode(item.title).slice(0,125),
      text:decode(item.description).slice(0,230),date:/^\d{4}-\d{2}-\d{2}/.test(item.page_age??'')?item.page_age.slice(0,10):null,url:link}]
  })
}
async function tavily(db,env,topic) {
  const key=env.CLARA_TAVILY_KEY||env.TAVILY_API_KEY
  const keyed=Boolean(key&&env.CLARA_TAVILY_FREE==='1')
  if(!keyed&&env.CLARA_TAVILY_KEYLESS!=='1')return []
  const day=new Intl.DateTimeFormat('en-CA',{timeZone:zone}).format(new Date())
  const limit=Math.min(10,Math.max(1,Number(env.CLARA_TAVILY_DAILY)||5))
  let reserved=false
  for(let i=0;i<limit;i++){
    if(await db.create(owner,'search_quota',{id:day+'-tavily-'+i,at:new Date().toISOString()})){reserved=true;break}
  }
  if(!reserved)return []
  const call=async(path,body)=>{
    const reply=await fetch('https://api.tavily.com/'+path,{
      method:'POST',headers:{...(keyed?{Authorization:'Bearer '+key}:{'X-Tavily-Access-Mode':'keyless'}),'Content-Type':'application/json'},body:JSON.stringify(body),
      redirect:'error',signal:AbortSignal.timeout(8500)})
    if(!reply.ok)throw Object.assign(new Error('Proveedor de búsqueda no disponible'),{status:reply.status})
    return reply.json()
  }
  const hits=await call('search',{query:topic,max_results:4,search_depth:'basic',country:'argentina',include_raw_content:false})
  const found=(hits.results??[]).flatMap(row=>safeLink(row.url)?[{...row,url:safeLink(row.url)}]:[]).slice(0,4)
  if(!found.length)return []
  let opened
  try{opened=await call('extract',{urls:found.map(row=>row.url),extract_depth:'basic',format:'text'})}catch{opened={results:[]}}
  const extracts=new Map((opened.results??[]).map(row=>[safeLink(row.url),decode(row.raw_content).slice(0,260)]))
  return found.map(row=>({kind:extracts.get(row.url)?'opened':'lead',publisher:new URL(row.url).hostname,
    title:decode(row.title).slice(0,125),text:extracts.get(row.url),
    date:/^\d{4}-\d{2}-\d{2}/.test(row.published_date??'')?row.published_date.slice(0,10):null,url:row.url}))
}
async function reelsGuide(topic) {
  if(!/\b(?:reels|reel)\b/.test(normalized(topic)))return []
  const url='https://business-auth.facebook.com/business/learn/lessons/create-fb-ig-reels'
  const source=await fetchSource(url)
  if(!/9:16/.test(source)||!/safe zone/i.test(source))return []
  return [{kind:'guide',publisher:'Meta for Business',title:'Guía de producción de Reels',date:null,
    text:'Meta recomienda formato vertical 9:16 y dejar los elementos importantes en la zona segura. Es una guía de formato y no mide tendencias de vasos térmicos.',url}]
}
async function keyFor(query) {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(normalized(query))))
  return Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('').slice(0,24)
}
export async function research(db,env,value,channel) {
  const query=sanitize(value)
  if(!query) return {intent:'consulta',tool:'web_research',state:'needs_topic',answer:'¿Qué tema querés que investigue en internet?'}
  const id=await keyFor('v2 '+query)
  const cached=await db.get(owner,'research_report',id)
  if(cached&&Date.now()-Date.parse(cached.at)<900000) {
    if (channel) await db.put(owner,'research_latest',{id:channel,reportId:id})
    return {intent:'consulta',tool:'web_research',state:cached.state,answer:cached.answer}
  }
  const topic=topicWords(query)||query
  const fresh=/\b(?:hoy|actual|ultim\w*|recien|202[5-9]|noticia|nuevo|tendencia|ahora|precio)\b/.test(normalized(query))
  const requests=[searchPublicWiki(topic),searchPublicNews(topic),tavily(db,env,query),reelsGuide(query)]
  if(env.CLARA_BRAVE_SEARCH_KEY) requests.push(brave(topic,env.CLARA_BRAVE_SEARCH_KEY,fresh))
  const results=await Promise.allSettled(requests)
  const limited=results[2]?.status==='rejected'&&results[2].reason?.status===429
  const seen=new Set()
  const order=env.CLARA_BRAVE_SEARCH_KEY?[2,4,...(fresh?[1,0]:[0,1])]:[2,3,...(fresh?[1,0]:[0,1])]
  const sources=order.flatMap(index=>results[index]?.status==='fulfilled'?results[index].value:[])
    .filter(item=>item.title&&!seen.has(item.url)&&seen.add(item.url)).slice(0,5)
  const now=new Intl.DateTimeFormat('es-AR',{timeZone:zone,dateStyle:'medium',timeStyle:'short'}).format(new Date())
  const state=sources.length?'reported':'no_sources'
  const entries=sources.map((item,index)=>'['+(index+1)+'] '+item.title+'\n'+item.publisher+
      (item.date?' · '+item.date:'')+(item.kind==='headline'?' · titular indexado':item.kind==='lead'?' · resultado pendiente de abrir':'')+
      (item.text?'\n'+item.text:'')+'\n'+item.url)
  const excerpt=[]
  let size=0
  for(const entry of entries) {
    if(size+entry.length>3150) break
    excerpt.push(entry)
    size+=entry.length+2
  }
  const answer=sources.length?'Investigación · '+query+'\nConsultado el '+now+' (Buenos Aires)\n\n'+
    excerpt.join('\n\n')+'\n\nVerificación: '+(sources.some(item=>item.kind==='headline')?'Los titulares son pistas para abrir el artículo. ':'')+
    (sources.some(item=>item.kind==='opened')?'Tavily abrió las páginas marcadas con extracto. Los resultados no prueban viralidad.':env.CLARA_BRAVE_SEARCH_KEY?'Los extractos son de los resultados consultados.':'Consulté Wikipedia y titulares recientes. La búsqueda web amplia requiere un proveedor configurado.') :
    'No encontré fuentes verificables para «'+query+'» en las fuentes configuradas.'+(limited?' Tavily limitó las consultas gratuitas por ahora.':' Probá con un nombre concreto, una empresa o un país.')
  if(sources.length) {
    await db.put(owner,'research_report',{id,query,at:new Date().toISOString(),state,answer,sources})
    if (channel) await db.put(owner,'research_latest',{id:channel,reportId:id})
  }
  return {intent:'consulta',tool:'web_research',state,answer}
}

export function analysisRequest(text) {
  return /^(?:clara[,\s]+)?(?:\/analizar-fuentes\b|(?:resum[ií]|sintetiz[aá]|analiz[aá]|compar[aá])(?:me)?\s+(?:las fuentes|los resultados|lo que encontraste))/i.test(text.trim())
}
export async function analysisEvidence(db,channel) {
  const latest=await db.get(owner,'research_latest',channel)
  const report=latest&&await db.get(owner,'research_report',latest.reportId)
  return report?{query:report.query,sources:report.sources}:null
}
export function verifiedAnalysis(raw,evidence) {
  if(!evidence||!Array.isArray(raw?.points)) return null
  const points=[]
  const used=new Set()
  for(const point of raw.points.slice(0,5)) {
    if(typeof point?.text!=='string'||!Array.isArray(point.refs)) continue
    const text=point.text.trim().slice(0,370)
    if(!text||/https?:\/\/|\bwww\./i.test(text)) continue
    const refs=[...new Set(point.refs)].filter(id=>Number.isInteger(id)&&id>=1&&id<=evidence.sources.length)
    if(!refs.length) continue
    refs.forEach(id=>used.add(id))
    points.push('• '+text+' '+refs.map(id=>'['+id+']').join(' '))
  }
  if(!points.length) return null
  return 'Lectura de fuentes · '+evidence.query+'\n\n'+points.join('\n')+'\n\nFuentes utilizadas\n'+
    [...used].map(id=>'['+id+'] '+evidence.sources[id-1].url).join('\n')+
    '\n\nEs una síntesis de los extractos disponibles. Revisá las fuentes para decisiones importantes.'
}
