import {approve,permit} from './approval.ts'
const scope='owner'
const tz='America/Argentina/Buenos_Aires'
const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:tz})
const normalize=text=>text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\ba la+s+\s+(?=\d)/g,'a las ')
export const calendarConfigured=env=>Boolean(env.CLARA_GOOGLE_CLIENT_ID && env.CLARA_GOOGLE_CLIENT_SECRET &&
  env.CLARA_GOOGLE_REFRESH_TOKEN && env.CLARA_GOOGLE_CALENDAR_ID)
const disconnected='Guardé el pedido pendiente. Falta autorizar Google Calendar una vez. En tu proyecto de Google Cloud habilitá Calendar API y creá un cliente OAuth tipo Escritorio: https://console.cloud.google.com/auth/clients . Descargá el JSON, vinculalo desde Windows y mandame /calendar-reintentar.'
const weekdays=['domingo','lunes','martes','miercoles','jueves','viernes','sabado']
function addDays(day,n) {return new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)}
function absoluteDay(text,today) {
  const iso=text.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0]
  if (iso) return iso
  const numeric=text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/)
  if (numeric) {
    const date=numeric[2].padStart(2,'0')+'-'+numeric[1].padStart(2,'0')
    const year=Number(today.slice(0,4))
    const candidate=year+'-'+date
    return numeric[3] ? numeric[3]+'-'+date : (candidate>=today?candidate:(year+1)+'-'+date)
  }
  if (/\bpasado manana\b/.test(text)) return addDays(today,2)
  if (/\bmanana\b/.test(text.replace(/\b(?:por|de|en) la manana\b/g,''))) return addDays(today,1)
  if (/\bhoy\b/.test(text)) return today
  const weekday=weekdays.findIndex(day=>new RegExp('\\b'+day+'\\b').test(text))
  if (weekday>=0) {
    const current=new Date(today+'T00:00:00Z').getUTCDay()
    return addDays(today,(weekday-current+7)%7||7)
  }
  return ''
}
function valid(day,time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^\d{2}:\d{2}$/.test(time)) return false
  const date=new Date(day+'T'+time+':00Z')
  return Number.isFinite(+date)&&date.toISOString().slice(0,16)===day+'T'+time
}
const hourWords=['una','dos','tres','cuatro','cinco','seis','siete','ocho','nueve','diez','once','doce']
function inputDetails(text,previous,env,today) {
  text=text.replace(/(\ba la(?:s)?\s+)(una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\b/g,
    (_,prefix,hour)=>prefix+(hourWords.indexOf(hour)+1))
  const day=absoluteDay(text,today)||previous?.day||''
  const clock=text.match(/(?:\ba las\s+|\ba la\s+)(\d{1,2})(?::(\d{2}))?\b(?:\s+(y media|y cuarto|menos cuarto))?(?:\s*(am|pm|de la manana|de la tarde|de la noche))?/)
    || text.match(/\b(\d{1,2}):(\d{2})\b/) || (previous && text.match(/^(\d{1,2})(?:\s*hs?)?$/))
  let time=previous?.time||''
  if (clock) {
    let hour=Number(clock[1])
    const period=clock[4]
    const morning=period==='am'||period==='de la manana'
    if(morning&&hour===12)hour=0
    if(period&&!morning&&hour<12)hour+=12
    let minute=Number(clock[2]??'0')
    if(clock[3]==='y media')minute=30
    if(clock[3]==='y cuarto')minute=15
    if(clock[3]==='menos cuarto'){hour--;minute=45}
    if(hour<0&&clock[3]==='menos cuarto')hour=23
    time=String(hour).padStart(2,'0')+':'+String(minute).padStart(2,'0')
  }
  const rawDuration=text.match(/(?:duracion|dura|durante)\s+(?:de\s+)?(\d{1,3})\s*(?:minutos|min)\b/)?.[1]
  const duration=Math.min(480,Math.max(5,Number(rawDuration||previous?.duration||env.CLARA_CALENDAR_DURATION)||30))
  const before=[...text.replace(/\b(?:una|un)\s+(?=(?:hora|minuto|dia)\s+antes\b)/g,'1 ').matchAll(/\b(\d{1,4})\s*(minutos?|min|horas?|dias?)\s+antes\b/g)]
    .map(match=>Number(match[1])*(match[2].startsWith('hora')?60:match[2].startsWith('dia')?1440:1))
    .filter(value=>value<=40320)
  const defaults=(env.CLARA_CALENDAR_REMINDERS||'60').split(',').map(Number).filter(value=>Number.isInteger(value)&&value>=0&&value<=40320)
  const reminders=/\bsin avisos?\b/.test(text)?[]:[...new Set(before.length?before:previous?.reminders??defaults)].slice(0,5)
  return {day,time,duration,reminders}
}
async function hash(value) {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))
  return Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')
}
export async function calendarAccessToken(env) {
  const config={client_id:env.CLARA_GOOGLE_CLIENT_ID,client_secret:env.CLARA_GOOGLE_CLIENT_SECRET,
    refresh_token:env.CLARA_GOOGLE_REFRESH_TOKEN,grant_type:'refresh_token'}
  const access=await fetch('https://oauth2.googleapis.com/token',{
    method:'POST',body:new URLSearchParams(config),signal:AbortSignal.timeout(8000)})
  const {access_token:token}=await access.json()
  if (!access.ok||!token) throw new Error('Google rechazó la autorización; revisá la vinculación.')
  return token
}
export function parseCalendarDetails(text,env,now=new Date()){
  return inputDetails(normalize(text),null,env,dayFormat.format(now))
}
async function eventFor(env,details) {
  const token=await calendarAccessToken(env)
  const url='https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(env.CLARA_GOOGLE_CALENDAR_ID)+'/events'
  const id=await hash('turno-medico|'+details.day+'|'+details.time+'|'+env.CLARA_GOOGLE_CALENDAR_ID+(details.title==='Turno médico'?'':'|'+normalize(details.title)))
  const start=details.day+'T'+details.time+':00-03:00'
  const end=new Date(Date.parse(start)+details.duration*60000).toISOString()
  const payload={id,summary:details.title,visibility:'private',start:{dateTime:start,timeZone:tz},end:{dateTime:end,timeZone:tz},
    reminders:{useDefault:false,overrides:details.reminders.map(minutes=>({method:'popup',minutes}))}}
  const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'}
  let response=await fetch(url+'?sendUpdates=none',{method:'POST',headers,body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)})
  if (response.status===409) response=await fetch(url+'/'+id,{headers,signal:AbortSignal.timeout(8000)})
  const event=await response.json()
  if (!response.ok||event.id!==id||!event.htmlLink||event.status==='cancelled') {
    throw new Error('Google no confirmó el evento. Revisá el calendario autorizado y reintentá.')
  }
  const overrides=event.reminders?.overrides
  return {id,link:event.htmlLink,start:event.start?.dateTime??start,end:event.end?.dateTime??end,
    reminders:Array.isArray(overrides)?overrides.map(item=>item.minutes):details.reminders}
}
export async function calendarIntent(db,env,text,context) {
  const input=normalize(text)
  if (input==='/calendar-estado') return {intent:'consulta',tool:'google_calendar',state:calendarConfigured(env)?'configured':'pending_connection',
    answer:calendarConfigured(env)?'Hay credenciales configuradas para Calendar. El acceso se verifica al crear un evento.':disconnected.replace('Guardé el pedido pendiente. ','')}
  const pending=await db.get(scope,'calendar_request',context.key)
  const strict=env.CLARA_STRICT_APPROVALS==='1'&&!context.sim&&calendarConfigured(env)
  if(strict&&pending?.status==='applying')return {intent:'ejecucion',tool:'google_calendar',state:'review',answer:'Hay un turno en verificación. Revisá Calendar antes de repetirlo.'}
  const medical=/\bturno\b|\bmedic[oa]\b|\bconsulta medica\b/.test(input)
  const reserve=/\b(sacame|sacarme|reservame|reservarme|conseguime|conseguirme|pedi|pedime|pedirme|quiero sacar|necesito reservar)\b/.test(input)
  const save=/\b(guardame|guardarme|agendame|agendarme|anotame|anotarme|recordame|recordarme|guarda|agenda|anota)\b/.test(input)
  const retry=input==='/calendar-reintentar'
  const confirmed=pending?.status==='needs_confirmation'&&/^\s*(?:si|dale|confirmo)[.!\s]*$/.test(input)
  const follow=pending && pending.status!=='done' &&
    /^(?:(?:a las|a la|el|para el)\s|hoy\b|manana\b|pasado manana\b|\d{1,4}(?:\b|\/))/.test(input)
  if (medical && reserve) return {intent:'delegacion',tool:'reserva_no_configurada',state:'requires_manual',
    answer:'Eso sería pedir un turno nuevo. No tengo un canal de reservas autorizado. Si ya acordaste el día y la hora, puedo guardarlo en Calendar.'}
  if (!(medical&&save) && !retry && !follow && !confirmed) return null
  if (retry&&!pending) return {intent:'ejecucion',tool:'google_calendar',state:'missing',answer:'En esta conversación no quedó un turno pendiente.'}
  const today=dayFormat.format(context.now??new Date())
  const details=inputDetails(input,retry||follow||confirmed?pending:null,env,today)
  const quoted=text.match(/(?:que diga|con (?:el )?titulo|titulado)\s*[«“"']([^»”"']+)[»”"']/i)?.[1]
    ??text.match(/(?:que diga|con (?:el )?t[ií]tulo)\s+([^,.;]+?)(?=\s+y\s+avis|[,.;]|$)/i)?.[1]
    ??text.match(/(?:que diga|con (?:el )?t[ií]tulo|titulado)\s*[«“"']([^»”"']+)[»”"']/i)?.[1]
  details.title=quoted?.trim().slice(0,150)||(retry||follow||confirmed?pending?.title:null)||'Turno médico'
  const record={id:context.key,...details,updatedAt:new Date().toISOString()}
  const respond=async(state,answer,receipt)=> {
    await db.put(scope,'calendar_request',{...record,status:state,...(receipt?{receipt}:{})})
    return {intent:'ejecucion',tool:'google_calendar',state,answer,receipt}
  }
  if (!details.day || !valid(details.day,'00:00')) return respond('needs_date','¿Qué día es el turno?')
  if (!details.time || !valid(details.day,details.time)) return respond('needs_time','¿A qué hora es el turno del '+details.day+'?')
  const direct=strict&&context.directOwner===true&&!follow&&!retry&&
    /^(?:por favor,?\s+)?(?:guardame|agendame|anotame|guarda|agenda|anota)\s+(?:un |el )?turno\s+medico\s+(?:(?:para )?el\s+)?(?:\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/\d{4}|hoy|manana|pasado manana)\s+a las?\s+\d{1,2}(?::\d{2})?(?:\s+(?:horas?|hs|am|pm|de la tarde|de la noche))?[.!]?$/u.test(input.trim())
  if(direct&&pending?.status==='done'&&pending.day===details.day&&pending.time===details.time&&pending.title===details.title)
    return {intent:'ejecucion',tool:'google_calendar',state:'done',answer:'Ese turno ya está registrado.',receipt:pending.receipt}
  if ((strict||env.CLARA_CALENDAR_CONFIRM==='1')&&!confirmed&&!direct&&!(retry&&pending?.approved&&!strict))
    return respond('needs_confirmation','¿Confirmás «'+details.title+'» el '+details.day+' a las '+details.time+' (Buenos Aires)?')
  record.approved=direct||confirmed||!!pending?.approved
  if (context.sim||!calendarConfigured(env)) return respond('pending_connection',context.sim?
    'Simulación: el turno quedó listo. Este simulador no crea un evento real en Google Calendar.':disconnected)
  let applying
  if(strict){
    applying={...record,status:'applying'}
    if(!(pending?await db.change(scope,'calendar_request',pending,applying):await db.create(scope,'calendar_request',applying)))
      return {intent:'ejecucion',tool:'google_calendar',state:'review',answer:'La confirmación cambió. Revisá el turno antes de repetirlo.'}
  }
  const finish=(state,answer,receipt)=>strict?
    db.change(scope,'calendar_request',applying,{...record,status:state,...(receipt?{receipt}:{})}).then(()=>({intent:'ejecucion',tool:'google_calendar',state,answer,receipt})):
    respond(state,answer,receipt)
  try {
    if(strict){
      const expires=Date.now()+30000
      const proposal={project:'personal',operation:'calendar-create',destination:env.CLARA_GOOGLE_CALENDAR_ID,args:details}
      const authority={...proposal,source:'owner',expires}
      const grant=await approve(db,authority,proposal)
      if(!await permit(db,authority,grant,proposal))throw new Error('Aprobación vencida')
    }
    const receipt=await eventFor(env,details)
    return finish('done','Google Calendar confirmó el turno del '+details.day+' a las '+details.time+' (Buenos Aires). Avisos: '+
      (receipt.reminders.length?receipt.reminders.join(' y ')+' min antes':'sin avisos')+'.\n'+receipt.link,receipt)
  } catch (error) {
    const known=error.message.startsWith('Google ')
    return finish(strict?'review':'pending_retry',(known?error.message:'No pude confirmar el evento con Google.')+(strict?' Revisá Calendar antes de preparar otra confirmación.':' El pedido queda pendiente. Usá /calendar-reintentar.'))
  }
}

export async function listGoogleToday(env,day) {
  const tokenResponse=await fetch('https://oauth2.googleapis.com/token',{method:'POST',
    body:new URLSearchParams({client_id:env.CLARA_GOOGLE_CLIENT_ID,client_secret:env.CLARA_GOOGLE_CLIENT_SECRET,
      refresh_token:env.CLARA_GOOGLE_REFRESH_TOKEN,grant_type:'refresh_token'}),signal:AbortSignal.timeout(8000)})
  const token=(await tokenResponse.json()).access_token
  if (!tokenResponse.ok||!token) throw new Error('Calendar requiere vinculación')
  const params=new URLSearchParams({timeMin:day+'T00:00:00-03:00',
    timeMax:new Date(Date.parse(day+'T00:00:00-03:00')+86400000).toISOString(),
    singleEvents:'true',maxResults:'100',fields:'items(start),nextPageToken'})
  const events=[]
  const endpoint='https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(env.CLARA_GOOGLE_CALENDAR_ID)+'/events?'
  for(let page=0;page<4;page++) {
    const response=await fetch(endpoint+params,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000)})
    if (!response.ok) throw new Error('Calendar no confirmó el acceso')
    const {items,nextPageToken}=await response.json()
    events.push(...(items??[]).map(item=>({time:item.start?.dateTime??item.start?.date??day})))
    if (!nextPageToken) return events
    params.set('pageToken',nextPageToken)
  }
  throw new Error('Calendar devolvió más páginas que las esperadas')
}
