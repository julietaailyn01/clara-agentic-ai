import { planningBrands } from './planning.ts'

const youtube='https://blog.youtube/culture-and-trends/'
const google='https://trends.google.com/trending/rss?geo=AR'
const normalized=value=>value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
const decode=value=>value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,' ')
  .replace(/&(amp|lt|gt|quot|#39|nbsp);/g,(_,key)=>({amp:'&',lt:'<',gt:'>',quot:'"', '#39':"'",nbsp:' '})[key])
  .replace(/\s+/g,' ').trim()

async function get(url) {
  const response=await fetch(url,{signal:AbortSignal.timeout(7000),headers:{Accept:'text/html, application/rss+xml, application/json'}})
  if (!response.ok) throw new Error('Fuente no disponible')
  const body=await response.text()
  if (body.length>2400000) throw new Error('Fuente fuera de tamaño')
  return body
}
function youtubeEditorial(body) {
  const result=[]
  const found=new Set()
  for (const match of body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let link
    try {link=new URL(match[1],youtube)} catch {continue}
    const title=decode(match[2])
    if (link.origin!=='https://blog.youtube'||!/^\/culture-and-trends\/[^/]+/.test(link.pathname)||found.has(link.pathname)||
        title.length<16||!/(shorts|short-form|microdrama|trend|serie|creator)/i.test(title)) continue
    found.add(link.pathname)
    result.push({title:title.slice(0,170),url:link.origin+link.pathname})
    if (result.length===3) break
  }
  return result
}
async function officialEditorial() {
  let listing=[]
  try {listing=youtubeEditorial(await get(youtube))} catch {}
  if (listing.length) return listing
  const url='https://blog.youtube/culture-and-trends/the-evolution-of-web-series-on-youtube-microdramas/'
  const body=await get(url)
  const title=decode(body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]??'')
  return title ? [{title:title.slice(0,142)+' (27 oct. 2026)',url}] : []
}
function trendingSearches(body) {
  return [...body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].slice(0,5)
    .map(match=>decode(match[1].match(/<title>([\s\S]*?)<\/title>/i)?.[1]??'')).filter(Boolean)
}
async function recentVideos(env,topic,now) {
  const headers={'X-Goog-Api-Key':env.CLARA_YOUTUBE_KEY}
  const api='https://www.googleapis.com/youtube/v3/'
  const params=new URLSearchParams({part:'snippet',type:'video',q:topic+' shorts',regionCode:'AR',
    relevanceLanguage:'es',order:'viewCount',videoDuration:'short',maxResults:'8',
    publishedAfter:new Date(now-14*86400000).toISOString()})
  const search=await fetch(api+'search?'+params,{headers,signal:AbortSignal.timeout(7000)})
  if (!search.ok) throw new Error('YouTube no confirmó la búsqueda')
  const searchBody=await search.json()
  const ids=(searchBody.items??[]).map(item=>item.id?.videoId).filter(id=>/^[A-Za-z0-9_-]{11}$/.test(id??''))
  if (!ids.length) return []
  const details=await fetch(api+'videos?'+new URLSearchParams({part:'snippet,statistics',id:ids.join(',')}),
    {headers,signal:AbortSignal.timeout(7000)})
  if (!details.ok) throw new Error('Sin estadísticas de YouTube')
  return ((await details.json()).items??[]).filter(item=>ids.includes(item.id)).slice(0,4).map(item=>({
    title:decode(item.snippet?.title??'').slice(0,100),date:String(item.snippet?.publishedAt??'').slice(0,10),
    views:String(item.statistics?.viewCount??'sin dato'),url:'https://www.youtube.com/watch?v='+item.id}))
}
export async function reportTrends(db,env,text) {
  const input=normalized(text)
  const brands=await planningBrands(db)
  const command=input.startsWith('/tendencias')
  const id=command?input.split(/\s+/)[1]:''
  const brand=brands.find(item=>item.id===id||input.includes(normalized(item.name)))
  if (id&&!brand) return 'Usá /tendencias o /tendencias ID-EMPRESA. Mirá los ID con /negocios.'
  const topic=brand?.products?.[0]?.name||(brand?.id==='moonleaf'?'agenda holística tarot':brand?.name??'ideas videos cortos')
  const now=Date.now()
  const cacheId='v2-'+(brand?.id??'general')
  const cached=await db.get('owner','trend_report',cacheId)
  if (cached && now-Date.parse(cached.at)<1800000) return cached.answer
  const sources=await Promise.allSettled([officialEditorial(),get(google).then(trendingSearches),
    env.CLARA_YOUTUBE_KEY?recentVideos(env,topic,now):Promise.resolve([])])
  const [editorial,searches,videos]=sources.map(result=>result.status==='fulfilled'?result.value:[])
  const date=new Intl.DateTimeFormat('es-AR',{timeZone:'America/Argentina/Buenos_Aires',dateStyle:'short',timeStyle:'short'}).format(now)
  const suggestion=brand?.id==='moonleaf'?
    'Para Moonleaf probaría «Una página en 15 segundos»: problema en el primer segundo, agenda real en uso y una pregunta al final. Medí retención y consultas con la palabra AGENDA.':
    'Probaría una demostración en 15 segundos: resultado al inicio, un paso fácil de seguir y una pregunta al final. Medí retención y consultas que mencionen el video.'
  const answer='Señales consultadas el '+date+' (Buenos Aires)'+(brand?' · '+brand.name:'')+'\n\n'+
    'YouTube Culture & Trends · cobertura editorial, no ranking local\n'+(editorial.length?
      editorial.map(item=>item.title+'\n'+item.url).join('\n'):'La portada no devolvió señales verificables. '+youtube)+'\n\n'+
    'Google Trends Argentina · búsquedas web del momento\n'+(searches.length?searches.join(' · '):'Sin datos verificables en esta consulta.')+
    '\nhttps://trends.google.com/trending?geo=AR\n\n'+
    (videos.length?'Muestra de videos breves publicados en los últimos 14 días\n'+videos.map(item=>item.title+' · '+item.date+' · '+item.views+' vistas\n'+item.url).join('\n')+'\n\n':
      env.CLARA_YOUTUBE_KEY?'La API de YouTube no devolvió una muestra con estadísticas.\n\n':'La búsqueda temática con estadísticas requiere CLARA_YOUTUBE_KEY.\n\n')+
    'Idea para probar · '+suggestion+'\nEstas fuentes no verifican un ranking de Reels de Instagram ni de TikTok.'
  if (editorial.length||searches.length||videos.length) await db.put('owner','trend_report',{id:cacheId,at:new Date(now).toISOString(),answer})
  return answer
}
