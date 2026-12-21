import {agendaRows,planningBrands} from './planning.ts'
import {calendarConfigured,listGoogleToday} from './google-calendar.ts'

const owner='owner'
const timeZone='America/Argentina/Buenos_Aires'
const dateFormat=new Intl.DateTimeFormat('en-CA',{timeZone})
const timeFormat=new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
export const localDay=now=>dateFormat.format(now)
const working=now=>timeFormat.format(now)>='06:00'&&timeFormat.format(now)<'20:00'
export const closed=now=>timeFormat.format(now)>='20:00'
const newest=rows=>rows.reduce((value,row)=>row.createdAt>value?row.createdAt:value,'')
const fresh=(stamp,now)=>!!stamp&&Number.isFinite(Date.parse(stamp))&&now-Date.parse(stamp)<45000
const plans={
  moonleaf:['Agenda lunar en 15 segundos','studio-video','Generar consultas','Demostrar una prioridad con la agenda y un cierre con palabra AGENDA.','Consultas con AGENDA y retención.'],
  tinta:['De pedido a regalo','studio-video','Reducir dudas antes de pedir','Mostrar una personalización y explicar cómo pedirla.','Consultas que incluyan el modelo.'],
  skillbridge:['Una pregunta difícil, dos respuestas','draft','Validar interés en contenido práctico','Preparar un guion de YouTube con un ejemplo y una acción concreta.','Retención y clics a la práctica.'],
  exampleanalytics:['Qué dato cambia el cálculo','draft','Mejorar comprensión del producto','Diseñar un ejemplo con supuestos identificados.','Preguntas resueltas y clics al producto.'],
  cocina:['Del recetario a la mesa','ebook','Validar interés en un descargable','Preparar una guía breve de planificación de una receta, con espacios para completar.','Descargas y respuestas de quienes la usen.'],
  maquillaje:['Una técnica, un resultado','studio-video','Conseguir consultas sobre técnicas','Demostrar un paso breve y consultar qué parte quieren ver en detalle.','Guardados y consultas sobre la técnica.']
}
async function statusOf(db,env,now,brandList) {
  const checkAt=now.toISOString()
  const input=await db.list(owner,'channel_activity')
  const agent=await db.get(owner,'agent','windows')
  const configured={
    'WhatsApp Business':!!(env.CLARA_META_APP_SECRET&&env.CLARA_WA_PHONE_ID&&env.CLARA_WA_TOKEN),
    Instagram:!!(env.CLARA_META_APP_SECRET&&env.CLARA_INSTAGRAM_ACCOUNT&&env.CLARA_INSTAGRAM_TOKEN),
    'Tiendas web':!!env.CLARA_STORE_EVENT_SECRET
  }
  const channelNames=Object.keys(configured)
  const channels=await Promise.all(channelNames.map(async name=>{
    const seen=input.find(row=>row.id===name)
    const offline=name==='WhatsApp Business'&&!fresh(agent?.connectedAt??agent?.at,now)
    let status=!configured[name]?'not_configured':offline?'pc_offline':seen?.lastSync?'inbound_checked':'awaiting_events'
    if (configured[name]&&!offline&&name!=='Tiendas web') {
      const meta=name==='WhatsApp Business'
      const [host,version,id,token]=meta?['graph.facebook.com',env.CLARA_META_VERSION,env.CLARA_WA_PHONE_ID,env.CLARA_WA_TOKEN]:
        ['graph.instagram.com',env.CLARA_INSTAGRAM_VERSION,env.CLARA_INSTAGRAM_ACCOUNT,env.CLARA_INSTAGRAM_TOKEN]
      try {
        if(!/^v\d+\.\d+$/.test(version??'')||!/^\d+$/.test(id??'')) throw new Error()
        const check=await fetch('https://'+host+'/'+version+'/'+id+'?fields=id',{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(6000)})
        if(!check.ok||(await check.json()).id!==id) throw new Error()
        status=seen?.lastSync?'inbound_checked':'verified'
      } catch { status='access_error' }
    }
    return {name,checkedAt:checkAt,lastSync:seen?.lastSync??null,status}
  }))
  let events=[],calendarStatus='not_configured'
  if (calendarConfigured(env)) {
    try {events=await listGoogleToday(env,localDay(now));calendarStatus='verified'}
    catch {calendarStatus='access_error'}
  }
  channels.unshift({name:'Google Calendar',checkedAt:checkAt,lastSync:calendarStatus==='verified'?checkAt:null,status:calendarStatus})
  const inbox=await Promise.all(brandList.map(async brand=>[brand.id,await db.list('real:'+brand.id,'inbox')]))
  return {channels,events,inbox:Object.fromEntries(inbox)}
}
export async function noteActivity(db,name) {
  return db.put(owner,'channel_activity',{id:name,lastSync:new Date().toISOString()})
}
export async function saleEvent(db,enabled,body,now=new Date()) {
  const {company,source,orderId,currency,totalMinor,status}=body
  if (!enabled||status!=='paid'||!/^[a-z0-9-]{1,60}$/.test(company??'')||!/^[a-z0-9-]{1,45}$/.test(source??'')||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(orderId??'')||!/^[A-Z]{3}$/.test(currency??'')||
      !Number.isSafeInteger(totalMinor)||totalMinor<0||!(await planningBrands(db)).some(brand=>brand.id===company)) return null
  const id=[company,source,orderId].join(':')
  const row={id,company,source,orderId,currency,totalMinor,day:localDay(now),createdAt:now.toISOString(),notice:'pending'}
  const created=await db.create(owner,'sale',row)
  await noteActivity(db,'Tiendas web')
  return {created,order:created?row:await db.get(owner,'sale',id)}
}
async function sayOnce(db,env,kind,id,send,text,extra) {
  if (env.CLARA_OPERATIONS_ENABLED!=='1'||!env.CLARA_TELEGRAM_CHAT) return null
  const row={id,status:'sending',at:new Date().toISOString(),...extra}
  if (!await db.create(owner,kind,row)) return null
  let next
  try {
    const receipt=await send(text)
    next={...row,status:'sent',receipt}
  } catch {next={...row,status:'review'}}
  await db.change(owner,kind,row,next)
  return next
}
const statusLabels={not_configured:'sin configurar',pc_offline:'PC sin conexión',access_error:'acceso fallido',
  inbound_checked:'eventos registrados',awaiting_events:'esperando eventos',verified:'consultado'}
function money(rows) {
  const sums=new Map()
  for (const row of rows) sums.set(row.currency,(sums.get(row.currency)??0)+row.totalMinor)
  return [...sums].map(([currency,n])=>currency+' '+(n/100).toFixed(2)).join(' · ')||'sin ventas registradas'
}
function priorities(decisions,tasks,sales) {
  const lines=[]
  if (decisions.length) lines.push('Resolver '+decisions.length+' consultas pendientes: necesitan una decisión.')
  if (sales.length) lines.push('Verificar el siguiente paso de '+sales.length+' pedidos nuevos.')
  if (tasks.length) lines.push('Destrabar '+tasks.length+' encargos abiertos antes de sumar otro.')
  for (const fallback of ['Revisar la idea de agenda lunar para Moonleaf.','Validar con una prueba corta el formato del próximo contenido.','Revisar qué canal falta conectar para tener ventas y consultas al día.']) {
    if (lines.length<3) lines.push(fallback)
  }
  return lines.slice(0,3)
}
export async function refreshDay(db,env,now,sourceReport) {
  const day=localDay(now)
  const previous=await db.get(owner,'workday',day)
  const preparing={id:day,state:'preparing',startedAt:now.toISOString()}
  if (previous) {
    if(previous.state!=='preparing'||now-Date.parse(previous.startedAt)<120000) return previous
    if(!await db.change(owner,'workday',previous,preparing)) return db.get(owner,'workday',day)
  } else if(!await db.create(owner,'workday',preparing)) return db.get(owner,'workday',day)
  const brands=await planningBrands(db)
  const [review,source]=await Promise.all([statusOf(db,env,now,brands),sourceReport().catch(()=>null)])
  const [tasks,sales,actions]=await Promise.all([db.list(owner,'task'),db.list(owner,'sale'),agendaRows(db,{days:1,from:day})])
  const decisions=Object.entries(review.inbox).flatMap(([company,items])=>items.filter(item=>item.status==='pending').map(item=>({company,id:item.id,reason:item.reason})))
  const ideas=await Promise.all(brands.map(async brand=>{
    const [title,kind,goal,action,metric]=plans[brand.id]??['Revisar la oferta','draft','Validar interés','Preparar una pieza corta para responder una duda frecuente.','Consultas atribuidas.']
    const pieces=await db.list((brand.planningOnly?'demo':'real')+':'+brand.id,'piece')
    const campaign=pieces.findLast(item=>item.status==='draft')
    const continued=tasks.find(item=>item.company===brand.id&&['pending','running'].includes(item.status))
    const data={id:day+':'+brand.id,day,company:brand.id,brand:brand.name,title,kind,goal,action,metric,
      status:'proposed',product:brand.products[0]?.name??null,
      priorDraft:campaign?.title??null,continueTask:continued?.id??null,
      sales:sales.filter(row=>row.day===day&&row.company===brand.id).length,
      openActions:actions.filter(item=>item.company===brand.id&&item.status!=='done').length,
      signals:source?{observedAt:now.toISOString(),source:'YouTube Culture & Trends / Google Trends AR',summary:source.split('\n').filter(line=>line.startsWith('http')).slice(0,3),
        meaning:'Señal editorial y de búsquedas generales. La aplicación a esta marca es una hipótesis.'}:null}
    await db.create(owner,'idea',data)
    return data
  }))
  return db.put(owner,'workday',{id:day,startedAt:now.toISOString(),state:'open',channels:review.channels,
    calendar:review.events.map(event=>({time:event.time})),actions:actions.length,today:actions.slice(0,5).map(item=>({time:item.time,title:item.title})),decisions:decisions.length,
    priorities:priorities(decisions,tasks.filter(task=>['pending','running'].includes(task.status)),sales.filter(row=>row.day===day)),
    ideas:ideas.map(idea=>idea.id)})
}
export async function operate(db,env,now,send,sourceReport) {
  if (env.CLARA_OPERATIONS_ENABLED!=='1') return
  const id=localDay(now)
  const agent=await db.get(owner,'agent','windows')
  if (working(now)&&fresh(agent?.connectedAt??agent?.at,now)) {
    let day=await db.get(owner,'workday',id)
    if (!day||day.state==='preparing') day=await refreshDay(db,env,now,sourceReport)
    if (day.state==='open') {
      const sales=(await db.list(owner,'sale')).filter(row=>row.day===id)
      const channels=day.channels.map(item=>item.name+' · '+statusLabels[item.status]).join('\n')
      const [saludo,prioridades]=['Buen día. Arranco la jornada de '+id+'.','Prioridades\n'+day.priorities.map((text,i)=>(i+1)+'. '+text).join('\n')]
      const slots=day.calendar.slice(0,5).map(event=>event.time.includes('T')?timeFormat.format(new Date(event.time)):'Todo el día').join(', ')
      const actions=(day.today??[]).map(item=>item.time+' '+item.title.slice(0,70)).join(' · ')
      await sayOnce(db,env,'work_notice','start:'+id,send,saludo+'\nCalendar: '+day.calendar.length+' eventos · Agenda: '+day.actions+
        (slots?' ('+slots+')':'')+(actions?'\n'+actions:'')+'\nVentas: '+money(sales)+' · Consultas para decidir: '+day.decisions+'\n\n'+prioridades+'\n\n'+channels+'\n/ideas-hoy para elegir.')
    }
  }
  if (working(now)) for (const row of (await db.list(owner,'sale')).filter(order=>order.notice==='pending'&&order.day===id)) {
    const notice=await sayOnce(db,env,'work_notice','sale:'+row.id,send,'Venta nueva · '+row.company+' · Pedido '+row.orderId+
      ' ('+row.source+') · '+money([row]))
    if (notice) await db.change(owner,'sale',row,{...row,notice:notice.status})
  }
  if (working(now)) {
    const brands=await planningBrands(db)
    for (const brand of brands) {
      const pending=(await db.list('real:'+brand.id,'inbox')).filter(item=>item.status==='pending'&&item.createdAt&&localDay(new Date(item.createdAt))===id)
      for (const item of pending.slice(-4)) {
        const hide=value=>String(value??'').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d ()-]{7,}\d/gi,'[dato privado]').slice(0,240)
        await sayOnce(db,env,'work_notice','decision:'+brand.id+':'+item.id,send,
          'Para decidir · '+brand.name+'\nConsulta: '+hide(item.text)+'\nPropuesta: '+hide(item.draft)+
          '\nMotivo: '+(item.reason||'Necesita revisión')+'\nRevisá con /pendientes.')
      }
    }
  }
  if (closed(now)) {
    const day=await db.get(owner,'workday',id)
    if (day?.state==='preparing'&&now-Date.parse(day.startedAt)<120000) return
    const [tasks,sales,brands,pubs,operations]=await Promise.all([db.list(owner,'task'),db.list(owner,'sale'),planningBrands(db),db.list(owner,'publication'),db.list(owner,'channel_activity')])
    const decisions=(await Promise.all(brands.map(brand=>db.list('real:'+brand.id,'inbox')))).flat().filter(row=>row.status==='pending')
    const insta=(await Promise.all(brands.map(brand=>db.list('real:'+brand.id,'instagram')))).flat()
    const inDay=stamp=>stamp&&localDay(new Date(stamp))===id
    const published=[...pubs,...insta].filter(row=>row.status==='published'&&inDay(row.publishedAt))
    const pending=tasks.filter(row=>['pending','running','manual'].includes(row.status))
    const last=operations.map(row=>row.id+' '+row.lastSync).join(' · ')||'sin actualizaciones registradas'
        const completed=tasks.filter(row=>row.status==='done'&&inDay(row.finishedAt))
    const names=rows=>rows.slice(0,4).map(row=>(row.title||row.text||row.id).split('·')[0].trim().slice(0,78)).join(' · ')
    const summary='Cierre '+id+'\nTrabajos terminados: '+completed.length+(completed.length?' · '+names(completed):'')+
      '\nPublicaciones confirmadas: '+published.length+(published.length?' · '+names(published):'')+'\nVentas: '+money(sales.filter(row=>row.day===id))+
      '\nPendientes: '+pending.length+(pending.length?' · '+names(pending):'')+'\nDecisiones: '+decisions.length+
      '\nÚltimos eventos sincronizados: '+last+(day?'':'\nLa PC no registró un inicio de jornada.')
    const notice=await sayOnce(db,env,'work_notice','close:'+id,send,summary)
    if (notice) await db.put(owner,'workday',{...day,id,state:'closed',closedAt:now.toISOString(),summary})
  }
}
export async function viewWorkday(db,now=new Date()) {
  const id=localDay(now)
  return {day:await db.get(owner,'workday',id),ideas:(await db.list(owner,'idea')).filter(row=>row.day===id),
    sales:(await db.list(owner,'sale')).filter(row=>row.day===id),notices:(await db.list(owner,'work_notice')).filter(row=>row.id.endsWith(id))}
}
export async function approveIdea(db,id,now,chatId) {
  const idea=await db.get(owner,'idea',id)
  if (!idea) return null
  const taskId='idea-'+idea.id
  const prior=await db.get(owner,'task',taskId)
  if (prior) return prior
  if (closed(now)) return {blocked:true}
  const reference=idea.kind==='studio-video'?await db.get(owner,'video_reference',idea.company):null
  const task={id:taskId,kind:idea.kind,company:idea.company,status:'pending',version:1,chatId,createdAt:now.toISOString(),
    text:idea.title+' · '+idea.brand+' · '+idea.action+' Objetivo: '+idea.goal+' Medición: '+idea.metric}
  if (idea.kind==='studio-video') {
    task.phase='queued'
    task.config={brand:idea.brand,product:idea.product??'',direction:idea.action,seconds:15,audio:true,referenceFile:reference?.fileId}
  }
  await db.create(owner,'task',task)
  await db.change(owner,'idea',idea,{...idea,status:'approved',taskId})
  return db.get(owner,'task',taskId)
}
export async function revise(db,id,notes,now,chatId) {
  const previous=await db.get(owner,'task',id)
  if (!previous||previous.status!=='done'||!notes.trim()||closed(now)) return null
  const root=previous.parent??previous.id
  const versions=(await db.list(owner,'task')).filter(row=>row.id===root||row.parent===root)
  const version=Math.max(...versions.map(row=>row.version??1))+1
  const task={id:root+'-v'+version,parent:root,version,kind:previous.kind,company:previous.company??null,
    text:previous.text.slice(0,2500)+'\nCorrección: '+notes.trim().slice(0,800),status:'pending',createdAt:now.toISOString(),chatId}
  if (previous.kind==='studio-video') {
    task.phase='queued'
    task.config={...previous.config,direction:notes.trim().slice(0,400)}
  }
  await db.create(owner,'task',task)
  return db.get(owner,'task',task.id)
}
