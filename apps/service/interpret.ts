import {visualRoute,activeVisual} from './visual.ts'
import {imageRequest} from './image-request.ts'
import {research} from './research.ts'
import {route} from './routing.ts'
import {agendaRows,planningBrands,planningCommand,addAction,printAgenda} from './planning.ts'
import {viewWorkday,approveIdea,revise} from './operations.ts'
import {newTask} from './jobs.ts'
import {telegramDestination} from './private-telegram.ts'

export const actions=['chat','calendar','agenda','add_action','reminder','businesses','campaign_plan','campaign_draft',
  'reel','image','canva','photoshop','design_revision','trends','research','daily','sales','decisions','idea','revision','task_status','draft','ebook','app','delegate','publication']
const scope='owner'
const timezone='America/Argentina/Buenos_Aires'
const norm=(text)=>String(text??'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
const str=(value,length=400)=>typeof value==='string'?value.trim().slice(0,length):''
const validId=(value)=>/^[a-zA-Z0-9:_-]{1,180}$/.test(value)
const reading=new Set(['agenda','businesses','campaign_plan','trends','research','daily','sales','decisions','task_status'])
const hypothetical=/\b(?:que pasaria si|que pasa si|ejemplo de|como hago para|ensen[ae]me a|no (?:lo |me )?(?:agendes|anotes|hagas|generes|registres|publiques|programes)|simula|supongamos|hipotetic[oa])\b/
const request=/\b(?:podes|podrias|queria|quiero|necesito|hace|haces|harias|haz|arma|armame|armas|armarias|generame|genera|crea|produc[iie]|produce|creame|creas|agenda|agendame|agendarme|agendalo|anota|anotame|anotarlo|guarda|guardame|recordame|poneme|ponelo|pongamos|mete|meteme|inclui|incluilo|carga|cargame|registra|registra[lt]o|marca|prepara|preparame|redacta|redactame|escribi|escribime|corrige|corregi|corrigilo|cambiale|cambia|recorta|cortale|encargale|delega|delegale|lleva|pedile|pedi|para hoy|acordate|acordarme|avisa|avisame|hacelo|dale|por favor)\b/
const reply=(tool,state,answer)=>({intent:'interpretada',tool,state,answer})
const clarification=(answer)=>reply('clarification','needs_input',answer)

export function routeKey(job) {
  return job.routeKey??(job.chatId?'telegram-'+job.chatId:'panel')
}

export async function interpretationContext(db,job) {
  const key=routeKey(job)
  const [brands,previous,calendar,day,tasks,visual]=await Promise.all([planningBrands(db),db.get(scope,'route_context',key),
    db.get(scope,'calendar_request',key),viewWorkday(db),db.list(scope,'task'),activeVisual(db,key)])
  return {actions,companies:brands.map(brand=>({id:brand.id,name:brand.name})),
    activeDesign:visual?{id:visual.id,app:visual.app,company:visual.company,version:visual.version}:null,
    previous:previous?{kind:previous.kind,company:previous.company}:null,
    calendar:calendar&&calendar.status!=='done'?{status:calendar.status,day:calendar.day,time:calendar.time}:null,
    ideas:day.ideas.map(idea=>({id:idea.id,title:idea.title})),
    tasks:tasks.slice(-12).map(task=>({id:task.id,title:task.text.slice(0,80),status:task.status}))}
}
function hasTimeQuote(value,text) {
  return typeof value==='string'&&value.length<=40&&value.trim().length>0&&norm(text).includes(norm(value.trim()))
}
function validLocal(day,time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^\d{2}:\d{2}$/.test(time)) return false
  const date=new Date(day+'T'+time+':00Z')
  return Number.isFinite(+date)&&date.toISOString().slice(0,16)===day+'T'+time
}
function dayFromOriginal(day,text,today) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  if (text.includes(day)) return true
  const n=norm(text)
  if (/\bhoy\b/.test(n)&&day===today) return true
  const next=new Date(Date.parse(today+'T12:00:00Z')+86400000).toISOString().slice(0,10)
  if (/\bmanana\b/.test(n)&&day===next) return true
  const [year,month,date]=day.split('-')
  return new RegExp('(?:^|\\D)0?'+Number(date)+'\\s*/\\s*0?'+Number(month)+'(?:\\s*/\\s*'+year+')?(?:\\D|$)').test(n)
}
export async function interpret(db,env,job,suggestion,confirmed=false) {
  const action=suggestion?.action
  if (!actions.includes(action)||action==='chat'||!suggestion||typeof suggestion!=='object'||Array.isArray(suggestion)) return null
  const text=str(job.text,4000)
  const input=norm(text)
  const key=routeKey(job)
  const now=new Date()
  const ctx={key,id:job.id,chatId:job.chatId??null,sim:job.simulated===true}
  if (['canva','photoshop','design_revision'].includes(action))
    return visualRoute(db,text,ctx,{action})
  if (action==='publication') return clarification('Decime cuál es el borrador exacto que querés publicar. Revisá su versión y su destino y aprobalo con /publicar ID.')
  const prior=await db.get(scope,'route_context',key)
  const waiting=await db.get(scope,'calendar_request',key)
  const follow=action==='calendar'&&waiting&&waiting.status!=='done'&&/^(?:\s*(?:a|de|el|este|hoy|manana|el dia|para|\d))\b/.test(input)
  const assent=/^(?:si[,\s]+)?(?:dale|de una|adelante|proced[eé]|hacelo|vamos con esa|perfecto)[.!\s]*$/.test(input)
  if (!reading.has(action)&&hypothetical.test(input)) {
    return clarification('Eso suena a una consulta o un ejemplo. Si querés que lo ejecute, haceme un pedido directo con los datos.')
  }
  if (!reading.has(action)&&!confirmed&&!request.test(input)&&!follow&&!(action==='campaign_draft'&&prior?.kind==='campaign'&&assent)) {
    const fields=Object.fromEntries(['company','target','day','time','time_quote','details'].map(name=>[name,str(suggestion[name])]))
    await db.put(scope,'intent_pending',{id:key,action:'confirm',desired:{action,...fields},text,at:now.toISOString()})
    const labels={calendar:'guardar el turno en Calendar',reminder:'programar un aviso',add_action:'agregarlo a la agenda',
      reel:'preparar el reel',image:'generar o editar la imagen',campaign_draft:'armar el borrador de campaña',revision:'hacer una versión nueva',
      idea:'preparar la idea',ebook:'preparar el ebook',app:'hacer el borrador de la app',delegate:'preparar la delegación'}
    return clarification('Entendí que querés '+(labels[action]??'preparar el borrador')+'. ¿Avanzo?')
  }
  if (action==='calendar') {
    if (/\b(?:reserv|sac|consegu|busc|solicit)\w*\b/.test(input)&&!follow)
      return reply('google_calendar','manual','Para conseguir un turno nuevo me falta un canal de reservas. Cuando tengas fecha y hora puedo guardarlo.')
    if (!/\b(?:turno|cita|medic[oa]|consulta|calendario)\b/.test(input)&&!follow)
      return clarification('¿Es un turno ya acordado para guardar?')
    return route(db,env,follow?text:'Guardame un turno médico '+text,ctx)
  }
  const brands=await planningBrands(db)
  const suggested=brands.find(brand=>brand.id===suggestion.company)
  const named=suggested&&(input.includes(norm(suggested.name))||
    new RegExp('(?:^|[^a-z0-9])'+suggested.id.replace(/[^a-z0-9-]/g,'')+'(?:[^a-z0-9]|$)').test(input))
  const explicit=brands.filter(item=>input.includes(norm(item.name))||input.split(/\s+/).includes(item.id))
  const brand=explicit.length===1?explicit[0]:explicit.length>1?null:named?suggested:prior?.company?brands.find(item=>item.id===prior.company):null
  const needsBrand=new Set(['add_action','campaign_plan','campaign_draft','reel'])
  if (needsBrand.has(action)&&!brand) {
    if (['reel','campaign_plan','campaign_draft'].includes(action)) await db.put(scope,'intent_pending',{
      id:key,action,text,details:str(suggestion.details),at:now.toISOString()})
    return clarification('¿Para qué empresa querés que lo prepare?')
  }
  if (action==='agenda') {
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone}).format(now)
    const from=str(suggestion.day,10)
    const date=dayFromOriginal(from,text,today)&&validLocal(from,'00:00')?from:
      /\bmanana\b/.test(input)?new Date(Date.parse(today+'T12:00:00Z')+86400000).toISOString().slice(0,10):null
    return reply('agenda','done',printAgenda(await agendaRows(db,{company:brand?.id,
      ...(date?{from:date,days:1}:/\bhoy\b/.test(input)?{from:today,days:1}:{})})))
  }
  if (action==='sales') {
    const {sales}=await viewWorkday(db)
    const rows=sales.filter(row=>!brand||row.company===brand.id)
    if(!rows.length) return reply('sales','done','Hoy no hay ventas registradas'+(brand?' para '+brand.name:'')+'.')
    const sums=new Map()
    for(const row of rows) sums.set(row.currency,(sums.get(row.currency)??0)+row.totalMinor)
    return reply('sales','done',rows.length+' ventas registradas hoy · '+[...sums].map(([currency,minor])=>
      new Intl.NumberFormat('es-AR',{style:'currency',currency}).format(minor/100)).join(' · '))
  }
  if(action==='decisions') {
    const checked=brand?[brand]:brands
    const pending=(await Promise.all(checked.map(async item=>(await db.list('real:'+item.id,'inbox')).filter(row=>row.status==='pending')
      .map(row=>item.name+' · '+(row.reason||'Requiere una decisión'))))).flat()
    return reply('decisions','done',pending.length?pending.slice(0,8).join('\n')+'\nPara revisar y aprobar un borrador concreto, usá /pendientes.':'No hay respuestas comerciales esperando aprobación.')
  }
  if (action==='businesses') return reply('businesses','done',await planningCommand(db,'/negocios',[],job.id))
  if (action==='research') {
    if(!/\b(?:internet|web|fuentes|noticias|averigua\w*|investig\w*|online|publicad\w*)\b/.test(input)) return clarification('¿Querés que busque ese tema en internet? Decime qué tema querés verificar.')
    const proposed=str(suggestion.details,230)
    return research(db,env,proposed&&input.includes(norm(proposed))?proposed:text,key)
  }
  if (action==='trends') return route(db,env,'/tendencias'+(brand?' '+brand.id:''),ctx)
  if (action==='campaign_plan'||action==='campaign_draft') {
    if (action==='campaign_plan') return route(db,env,'¿Cómo arrancar una campaña para '+brand.name+'?',ctx)
    return route(db,env,'Preparame una campaña para '+brand.name,ctx)
  }
  if (action==='image') return imageRequest(db,env,text,ctx,{forced:true})
  if (action==='reel') {
    const duration=Number(input.match(/\b(\d{1,2})\s*(?:segundos?|seg|s)\b/)?.[1]??30)
    if (!Number.isInteger(duration)||duration<5||duration>60||duration%5!==0) return clarification('¿Cuántos segundos? Studio admite 5 a 60 en múltiplos de 5.')
    const noVoice=/\b(?:sin (?:voz|audio|narracion|sonido)|mudo|silencioso)\b/.test(input)
    const onlyPanel=/\b(?:solo panel|sin enviar|no (?:lo )?mandes)\b/.test(input)
    const direction=str(suggestion.details,300)
    return route(db,env,'Generame un reel de '+duration+' segundos para '+brand.name+
      (noVoice?' sin voz':'')+(onlyPanel?' solo panel':'')+(direction?' mostrando '+direction:''),ctx)
  }
  if (action==='daily') {
    const {day,ideas}=await viewWorkday(db)
    if (day?.state==='closed') return reply('workday','done',day.summary)
    return reply('workday','done',ideas.length?ideas.map(idea=>idea.title+' · '+idea.brand+' ['+idea.id+']').join('\n'):'Todavía no hay ideas de la jornada de hoy.')
  }
  const selected=str(suggestion.target,180)
  if (action==='idea') {
    const ideas=(await viewWorkday(db)).ideas
    const match=ideas.filter(idea=>input.includes(norm(idea.title))||input.includes(norm(idea.id))||
      idea.id===selected&&hasTimeQuote(suggestion.details,text)&&norm(idea.title).includes(norm(suggestion.details.trim())))
    if (match.length!==1) return clarification('¿Qué idea de hoy querés producir? Decime el título o el ID de /ideas-hoy.')
    if (ctx.sim) return reply('idea','simulated','Simulación: prepararía «'+match[0].title+'».')
    const result=await approveIdea(db,match[0].id,now,job.chatId)
    return result&&!result.blocked?reply('idea','queued','Puse la idea en cola para producir el borrador: '+result.id+'.'):
      clarification('La idea no está disponible para producción ahora.')
  }
  if (action==='task_status'||action==='revision') {
    const items=await db.list(scope,'task')
    const match=items.find(task=>task.id===selected&&input.includes(norm(task.id)))
    if (!match&&action==='task_status') {
      const recent=items.slice(-6)
      return reply('task_status','done',recent.length?recent.map(task=>task.id+' · '+(task.phase??task.status)).join('\n'):'Todavía no hay encargos.')
    }
    if (!match) return clarification('¿Qué encargo querés corregir? Indicame el ID para conservar la versión anterior.')
    if (action==='task_status') return reply('task_status','done',match.id+' · '+(match.phase??match.status)+(match.error?' · '+match.error:''))
    if (ctx.sim) return reply('revision','simulated','Simulación: prepararía una versión nueva de '+match.id+'.')
    const result=await revise(db,match.id,str(suggestion.details)||text,now,job.chatId)
    return result?reply('revision','queued','Encolé la versión '+result.version+': '+result.id+'.'):clarification('Todavía no se puede revisar ese encargo. Revisá que esté terminado y que la jornada esté abierta.')
  }
  if (action==='reminder'||action==='add_action') {
    const day=str(suggestion.day,10)
    const time=str(suggestion.time,5)
    const title=str(suggestion.details,350)
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone}).format(now)
    const quote=str(suggestion.time_quote,40)
    const clock=quote.match(/(?:^|\D)(\d{1,2})(?:\s*[:h.]\s*(\d{2}))?(?=\D|$)/i)
    let sameClock=false
    if(clock) {
      let hour=Number(clock[1])
      if (/\b(?:pm|de la tarde|de la noche)\b/i.test(quote)&&hour<12) hour+=12
      if (/\bam\b/i.test(quote)&&hour===12) hour=0
      sameClock=time===String(hour).padStart(2,'0')+':'+(clock[2]??'00')
    }
    if (!dayFromOriginal(day,text,today)) return clarification('¿Para qué día querés agendarlo?')
    if (!validLocal(day,time)||!quote||!hasTimeQuote(quote,text)||!sameClock) return clarification('¿A qué hora querés que quede?')
    if (!title) return clarification('¿Qué querés que ponga en el aviso?')
    if (ctx.sim) return reply(action,'simulated','Simulación: «'+title+'» para '+day+' a las '+time+'.')
    if (action==='add_action') {
      const result=await addAction(db,{id:'n-'+job.id,company:brand.id,title,day,time})
      return result?reply('agenda','done','Agendé «'+title+'» para '+day+' a las '+time+' en '+brand.name+'.'):clarification('No pude guardar la acción con esos datos.')
    }
    const due=new Date(day+'T'+time+':00-03:00')
    if (due<=now) return clarification('Esa hora ya pasó. ¿Para cuándo querés el aviso?')
    const chat=job.chatId??env.CLARA_TELEGRAM_CHAT
    if (!telegramDestination(env,chat)) return clarification('Para mandarte este aviso hace falta vincular el chat privado de Telegram.')
    const id='n-'+job.id
    await db.create(scope,'reminder',{id,local:day+'T'+time,due:due.toISOString(),text:title,chatId:chat,status:'pending'})
    return reply('reminder','done','Programé «'+title+'» para el '+day+' a las '+time+' (Buenos Aires).')
  }
  if (action==='delegate') {
    const name=norm(suggestion.target)
    if (!['work','codex'].includes(name)||!input.includes(name)) return clarification('¿Querés delegarlo a Work o a Codex?')
    return route(db,env,'Delegá a '+name+' '+text,ctx)
  }
  if (['draft','ebook','app'].includes(action)) {
    if (ctx.sim) return reply(action,'simulated','Simulación: el borrador quedaría en cola.')
    const kind=action
    const task=newTask(text,kind,'n-'+job.id)
    if(!task) return null
    await db.create(scope,'task',{...task,company:brand?.id??null,chatId:job.chatId})
    return reply(kind,'queued','Dejé en cola el borrador. Encargo: '+task.id+'.')
  }
  return null
}

export async function recordClarification(db,key,text,result) {
  if (result?.state!=='needs_company') return
  const action=result.tool==='studio_video'?'reel':result.tool==='marca'?'campaign_plan':null
  if (!action) return
  await db.put(scope,'intent_pending',{id:key,action,text,at:new Date().toISOString()})
}

export async function continueInterpretation(db,env,text,context) {
  const pending=await db.get(scope,'intent_pending',context.key)
  if (!pending||Date.now()-Date.parse(pending.at)>1800000) return null
  if (pending.action==='confirm') {
    const response=norm(text).replace(/[¿¡!?.,]/g,'').trim()
    if (/^(?:no|mejor no|dejalo|cancela)$/.test(response)) {
      await db.remove(scope,'intent_pending',context.key)
      return reply('clarification','cancelled','Listo, dejé ese pedido sin ejecutar.')
    }
    if (!/^(?:si(?: dale| hacelo| por favor)?|dale|hacelo|adelante|de una|procede|vamos con eso|eso quiero)$/.test(response)) return null
    await db.remove(scope,'intent_pending',context.key)
    return interpret(db,env,{id:context.id,text:pending.text,chatId:context.chatId,routeKey:context.key,simulated:context.sim},pending.desired,true)
  }
  const name=norm(text).replace(/^(?:si,?\s+)?(?:es\s+)?(?:para\s+)?(?:la empresa\s+)?/,'').replace(/[.!]+$/,'').trim()
  const brands=await planningBrands(db)
  const brand=brands.find(brand=>name===brand.id||name===norm(brand.name))
  if (!brand) return null
  const result=await interpret(db,env,{id:context.id,text:pending.text+' para '+brand.name,
    chatId:context.chatId,routeKey:context.key,simulated:context.sim},
    {action:pending.action,company:brand.id,details:pending.details??''})
  if(result) await db.remove(scope,'intent_pending',context.key)
  return result
}

export async function obviousRead(db,env,text,context) {
  const input=norm(text)
  if (!/^\s*[¿¡]|\?\s*$|^(?:mostrame|dame|decime|revisa|contame)\b/.test(input)) return null
  if (!/\b(?:plata|ventas?|factur\w*|cobr\w*|ingresos?)\b/.test(input) ||
      /\b(?:precio|cotiz\w*|invent\w*|ejemplo|supongamos|cuanto (?:cuesta|sale))\b/.test(input)) return null
  const company=(await planningBrands(db)).find(brand=>input.includes(norm(brand.name))||
    new RegExp('(?:^|[^a-z0-9])'+brand.id.replace(/[^a-z0-9-]/g,'')+'(?:[^a-z0-9]|$)').test(input))
  return interpret(db,env,{id:context.id,text,chatId:context.chatId,routeKey:context.key,simulated:context.sim},
    {action:'sales',company:company?.id})
}
