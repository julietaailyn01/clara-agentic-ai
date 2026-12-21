import {asmrVideo,productReel} from './product-reel.ts'
import {imageRequest} from './image-request.ts'
import {research, researchQuery} from './research.ts'
import {reportTrends} from './trends.ts'
import {calendarIntent} from './google-calendar.ts'
import {telegramDestination} from './private-telegram.ts'
import {agendaRows, planningBrands, planningCommand} from './planning.ts'

const normalized=value=>value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
const tz='America/Argentina/Buenos_Aires'
export async function route(db,env,text,context) {
  const input=normalized(text)
  if (/\b(?:que pasaria si|ejemplo de|no (?:me |lo )?(?:agendes|generes|anotes|publiques|programes)|simula|supongamos)\b/.test(input)) return null
  const product=await asmrVideo(db,env,text,context)??await productReel(db,env,text,context)
  if(product)return product
  const calendar=await calendarIntent(db,env,text,context)
  if (calendar) return calendar
  if (input.startsWith('/tendencias')||/\b(tendencias?|en auge|viral(?:es)?)\b.*\b(reels?|videos?|shorts?|instagram|tiktok)\b|\b(reels?|videos?|shorts?|instagram|tiktok)\b.*\b(tendencias?|en auge|viral(?:es)?)\b/.test(input)&&
      /^(?:que|cual|cuales|investiga|busca|averigua|mostrame|quiero saber)/.test(input.replace(/^[¿¡]/,''))) {
    return {intent:'consulta',tool:'trend_sources',state:'reported',answer:await reportTrends(db,env,text)}
  }
  const image=await imageRequest(db,env,text,context)
  if (image) return image
  const query=researchQuery(text)
  if (query!==null) return research(db,env,query,context.key)
  if (/^(?:\/|publica|compra|paga|cambia (?:el precio|los precios))/.test(input)) return null
  const brands=await planningBrands(db)
  const company=brands.find(brand=>input.includes(normalized(brand.name))||input.includes('empresa '+brand.id)||input.includes('para '+brand.id+' ')||input.endsWith('para '+brand.id))
  const previous=await db.get('owner','route_context',context.key)
  const initiative=/\b(avanza|haceme|hace|armame|arma|preparame|prepara|generame|genera|creame|crea|arranca|hagamoslo|dale)\b/.test(input)
  const campaignRequest=/\bcampana\b/.test(input) || previous?.kind==='campaign' && /^(?:dale[, ]+)?(?:avanza|hagamoslo|preparala)[.!\s]*$|^dale[.!\s]*$/.test(input)
  if (initiative&&/\breel\b|\bvideo\b/.test(input)) {
    if (!company) return {intent:'ejecucion',tool:'studio_video',state:'needs_company',answer:'¿Para qué empresa querés generar el video?'}
    const requested=Number(input.match(/\b(\d{1,2})\s*(?:segundos|seg|s)\b/)?.[1]||30)
    const seconds=[5,10,15,20,25,30,35,40,45,50,55,60].includes(requested)?requested:0
    if (!seconds) return {intent:'ejecucion',tool:'studio_video',state:'needs_duration',answer:'Para el reel, elegí una duración de 5 a 60 segundos en múltiplos de 5.'}
    if (context.sim) return {intent:'ejecucion',tool:'studio_video',state:'simulated',answer:'Simulación: se encolaría un reel de '+seconds+' s para '+company.name+'.'}
    const id='reel-'+context.id
    const reference=await db.get('owner','video_reference',company.id)
    const direction=text.match(/\b(?:sobre|mostrando|enfocado en)\s+(.+)/i)?.[1]??''
    const config={brand:company.name,audience:company.audience||'',tone:company.tone||'',
      product:company.products[0]?.name||(company.id==='moonleaf'?'Agenda ilustrada Demo':''),
      seconds,audio:!/\b(?:mudo|silencioso|sin (?:voz|audio|narracion|sonido))\b/.test(input),
      direction:direction.slice(0,400),referenceFile:reference?.fileId}
    await db.create('owner','task',{id,kind:'studio-video',status:'pending',phase:'queued',text:text.slice(0,1200),
      config,chatId:!/\b(?:solo panel|sin enviar)\b/.test(input) && telegramDestination(env,context.chatId||env.CLARA_TELEGRAM_CHAT)?context.chatId||env.CLARA_TELEGRAM_CHAT:null,createdAt:new Date().toISOString()})
    return {intent:'ejecucion',tool:'studio_video',state:'queued',answer:'Dejé en cola el reel de '+seconds+' s para '+company.name+'. Voy a preparar un borrador con subtítulos para revisar. Encargo: '+id+'.'}
  }
  if (/\b(delega|encargale|mandale|pedi|pedile)\b/.test(input)&&/\b(codex|work)\b/.test(input)) {
    const work=/\bwork\b/.test(input)&&!/\bcodex\b/.test(input)
    const id='delegacion-'+context.id
    const target=work?'ChatGPT Work':'Codex'
    const automatic=!work && env.CLARA_CODEX_ENABLED==='1' && !context.sim
    const artifact={filename:'encargo.md',content:'# Encargo para '+target+'\n\n'+text+'\n\nEntregables: cambios, verificaciones y resultados. Revisar antes de enviar o publicar.'}
    await db.create('owner','task',{id,kind:automatic?'codex':'delegation',text:text.slice(0,2000),chatId:context.sim?null:context.chatId,
      status:automatic?'pending':'manual',artifact:automatic?null:artifact,createdAt:new Date().toISOString()})
    return {intent:'delegacion',tool:target,state:automatic?'queued':'manual',
      answer:automatic?'Encargo de Codex en cola: '+id+'.':'Dejé el encargo para '+target+' en Agenda y encargos. Requiere envío manual. ['+id+']'}
  }
  if (campaignRequest) {
    const brand=company||brands.find(brand=>brand.id===previous?.company)
    if (!brand) return {intent:'propuesta',tool:'marca',state:'needs_company',answer:'¿Para qué empresa querés armar la campaña?'}
    await db.put('owner','route_context',{id:context.key,kind:'campaign',company:brand.id})
    const mode=brand.planningOnly?'demo':'real'
    const evidence=mode==='real'?await db.list(mode+':'+brand.id,'metric'):[]
    const recent=evidence.slice(-6)
    const product=brand.products[0]?.name || (brand.id==='moonleaf'?'Agenda ilustrada Demo como oferta a validar':'una oferta de la marca a confirmar')
    const audience=brand.audience||'personas que ya consultaron por la marca'
    const shape='Público: '+audience+'. Oferta: '+product+'.\n'+
      'A. Demostración en Instagram: reel usando el producto, carrusel de preguntas y una historia con encuesta. Medí consultas con una palabra clave.\n'+
      'B. Mini guía por Instagram y Telegram: publicá una muestra y usá un enlace etiquetado para ver clics y consultas.\n'+
      'Arrancaría por A. Una demostración permite validar si la oferta despierta interés antes de preparar la guía. CTA: pedí una muestra o escribí la palabra clave.\n'+
      (recent.length?'Datos cargados: '+recent.map(item=>item.type+' ('+item.count+', '+item.source+')').join(', ')+'.':'Supuesto: todavía no hay métricas reales cargadas. Compará las consultas con palabra clave durante siete días.')
    if (!initiative||/\bcomo\b|\bpodemos\b|\bque te parece\b/.test(input)) return {intent:'propuesta',tool:'campaign_context',state:'proposed',
      answer:brand.name+'\n'+shape+'\nSi te sirve, decime «dale, avanzá» y preparo los borradores.'}
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:tz}).format(new Date())
    const start=input.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]||today
    if (brand.id==='moonleaf') {
      const result=await planningCommand(db,'/campana',[brand.id,start],context.id)
      return {intent:'ejecucion',tool:'campaign_drafts',state:result.startsWith('Campaña de')?'done':'pending',answer:result}
    }
    const id='campaign-'+context.id
    await db.create('owner','task',{id,kind:'draft',status:'done',text:'Campaña para '+brand.name,
      artifact:{filename:'campana.md',content:'# '+brand.name+'\n\n'+shape+'\n\nPendiente de aprobación: oferta final, calendario y publicación.'},createdAt:new Date().toISOString()})
    return {intent:'ejecucion',tool:'campaign_drafts',state:'done',answer:'Preparé el borrador de '+brand.name+' en Agenda y encargos ['+id+'].'}
  }
  if (/\b(agenda|pendientes|acciones)\b/.test(input)&&/^(?:que|cuales|mostrame|consulta)/.test(input)) {
    const rows=await agendaRows(db,{company:company?.id})
    return {intent:'consulta',tool:'agenda',state:'done',answer:rows.slice(0,10).map(row=>row.day+' '+row.time+' · '+row.title).join('\n')||'No hay acciones para los próximos siete días.'}
  }
  return null
}
