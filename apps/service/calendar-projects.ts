import {approve,permit} from './approval.ts'
import {parseCalendarDetails,calendarAccessToken} from './google-calendar.ts'

const zone='America/Argentina/Buenos_Aires'
const statuses=new Set(['list','create','update','cancel'])
const fail=(status,message)=>Object.assign(new Error(message),{status})
const check=(condition,status,message)=>{if(!condition)throw fail(status,message)}
const format=new Intl.DateTimeFormat('sv-SE',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',
 hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
const localTime=value=>{
 check(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value),400,'Fecha u hora local inválida.')
 const instant=new Date(value+':00-03:00')
 check(Number.isFinite(+instant)&&format.format(instant).replace(' ','T')===value,400,'Fecha u hora local inválida.')
 return instant.toISOString()
}
const scopedCalendars=env=>{
 try{return JSON.parse(env.CLARA_P02_CALENDARS??'{}')}catch{return {}}
}
export const projectCalendarEnabled=env=>env.LOCAL_SIM==='1'&&env.CLARA_STRICT_APPROVALS==='1'&&env.CLARA_P02_CALENDAR==='1'
const readable=event=>({id:event.id,summary:event.summary??'',start:event.start,end:event.end,recurringEventId:event.recurringEventId??null,
 recurring:Boolean(event.recurrence?.length),etag:event.etag??null})
const providerRoot='https://www.googleapis.com/calendar/v3/calendars/'

function occurrences(start,end,rule){
 const length=Date.parse(end)-Date.parse(start)
 const first=Date.parse(start)
 if(!rule)return [[start,end]]
 const match=rule.match(/^RRULE:FREQ=(DAILY|WEEKLY|MONTHLY);COUNT=(\d+)$/)
 const count=Number(match[2])
 const dates=[]
 const anchor=new Date(first-10800000)
 for(let offset=0;dates.length<count&&offset<count*3;offset++){
  let instant
  if(match[1]==='MONTHLY'){
   const year=anchor.getUTCFullYear(),month=anchor.getUTCMonth()+offset,day=anchor.getUTCDate()
   const next=new Date(Date.UTC(year,month,day,anchor.getUTCHours(),anchor.getUTCMinutes()))
   if(next.getUTCDate()!==day)continue
   instant=+next+10800000
  }else instant=first+offset*(match[1]==='WEEKLY'?7:1)*86400000
  dates.push([new Date(instant).toISOString(),new Date(instant+length).toISOString()])
 }
 return dates
}
const boundary=value=>value?.dateTime?Date.parse(value.dateTime):value?.date?Date.parse(value.date+'T00:00:00-03:00'):NaN
export async function projectCalendar(db,env,project,body){
 check(projectCalendarEnabled(env),403,'Calendar del Pedido 2 desactivado.')
 const operation=body.operation
 check(statuses.has(operation),400,'Operación de agenda desconocida.')
 const catalog=await db.get('workspaces','project',project)
 check(catalog?.state==='active',404,'Proyecto no disponible.')
 const mapping=scopedCalendars(env)
 const calendar=typeof mapping==='object'&&mapping&&Object.hasOwn(mapping,project)?mapping[project]:null
 check(typeof calendar==='string'&&calendar.trim()&&calendar.length<=250&&
  Object.values(mapping).filter(value=>value===calendar).length===1,409,'Vinculá un calendario distinto para este proyecto.')
 const base=providerRoot+encodeURIComponent(calendar)+'/events'
 const call=async(token,path,options={})=>{
  const result=await fetch(base+path,{...options,redirect:'error',signal:AbortSignal.timeout(8000),
   headers:{...(options.headers??{}),Authorization:'Bearer '+token,'Content-Type':'application/json'}})
  check(result.ok,502,'Google Calendar no confirmó la operación.')
  if(result.status===204)return null
  return result.json()
 }
 const window=async(token,start,end)=>{
  const query=new URLSearchParams({timeMin:start,timeMax:end,singleEvents:'true',orderBy:'startTime',maxResults:'250',timeZone:zone})
  return call(token,'?'+query)
 }
 if(operation==='list'){
  const start=localTime(body.start), end=localTime(body.end)
  check(Date.parse(end)>Date.parse(start)&&Date.parse(end)-Date.parse(start)<=32*86400000,400,'Consultá hasta 32 días por vez.')
  const result=await window(await calendarAccessToken(env),start,end)
  return {events:(result.items??[]).map(readable),partial:Boolean(result.nextPageToken)}
 }
 check(body.authorize===true,403,'Confirmá la acción exacta desde el panel.')
 check(typeof body.requestId==='string'&&/^[a-f\d]{32}$/.test(body.requestId),400,'Identificador de solicitud inválido.')
 const eventId=operation==='create'?body.requestId:body.eventId
 check(typeof eventId==='string'&&/^[a-zA-Z0-9_-]{3,256}$/.test(eventId),400,'Evento inválido.')
 const etag=operation==='create'?null:body.etag
 if(operation!=='create')check(typeof etag==='string'&&/^"[\w-]{1,128}"$/.test(etag),409,'Actualizá la agenda y elegí la versión vigente.')
 const payload={}
 if(operation!=='cancel'){
  check(typeof body.title==='string'&&body.title.trim()&&body.title.length<=180,400,'Indicá el título.')
  const configuredDuration=Number(env.CLARA_CALENDAR_DURATION)
  const duration=Number.isInteger(configuredDuration)&&configuredDuration>=5&&configuredDuration<=480?configuredDuration:30
  const parsed=typeof body.when==='string'?parseCalendarDetails(body.when,env):null
  const start=localTime(body.start??(parsed?.day&&parsed?.time?parsed.day+'T'+parsed.time:null))
  const end=body.end?localTime(body.end):new Date(Date.parse(start)+(parsed?.duration??duration)*60000).toISOString()
  check(end>start&&Date.parse(end)-Date.parse(start)<=86400000,400,'La duración debe ser positiva y de hasta un día.')
  const reminders=body.reminders??parsed?.reminders
  check(reminders===undefined||Array.isArray(reminders)&&reminders.length<=5&&reminders.every(min=>Number.isInteger(min)&&min>=0&&min<=40320),
   400,'Recordatorios inválidos.')
  Object.assign(payload,{summary:body.title.trim(),start:{dateTime:start,timeZone:zone},end:{dateTime:end,timeZone:zone},
   ...(reminders===undefined?{}:{reminders:{useDefault:false,overrides:reminders.map(minutes=>({method:'popup',minutes}))}})})
  if(body.recurrence!==undefined){
   const {frequency,count}=body.recurrence??{}
   if(body.recurrence===null)payload.recurrence=[]
   else {
    check(['DAILY','WEEKLY','MONTHLY'].includes(frequency)&&Number.isInteger(count)&&count>=2&&count<=52,400,'Recurrencia inválida.')
    payload.recurrence=['RRULE:FREQ='+frequency+';COUNT='+count]
   }
  }
 }
 const proposal={project,operation:'calendar-'+operation,destination:calendar,
  args:{eventId,etag,payload,requestId:body.requestId,allowConflict:body.allowConflict===true}}
 const scope='project:'+project
 const prior=await db.get(scope,'calendar_dispatch',body.requestId)
 if(prior){
  if(prior.state==='sending'&&Date.now()-Date.parse(prior.at)>30000){
   await db.change(scope,'calendar_dispatch',prior,{...prior,state:'review'})
   return {state:'review',id:prior.eventId}
  }
  return {state:prior.state==='done'&&!prior.receipt?'review':prior.state,id:prior.eventId??null,...(prior.receipt?{receipt:prior.receipt}:{})}
 }
 const token=await calendarAccessToken(env)
 if(operation!=='cancel'){
  const dates=occurrences(payload.start.dateTime,payload.end.dateTime,payload.recurrence?.[0])
  const result=await window(token,dates[0][0],dates.at(-1)[1])
  const conflicts=(result.items??[]).filter(x=>{
   if(x.id===eventId||x.recurringEventId===eventId||x.status==='cancelled'||x.transparency==='transparent')return false
   const from=boundary(x.start),to=boundary(x.end)
   return !Number.isFinite(from)||!Number.isFinite(to)||dates.some(([start,end])=>from<Date.parse(end)&&to>Date.parse(start))
  })
  if(!proposal.args.allowConflict&&(conflicts.length||result.nextPageToken))
   return {state:'conflict',events:conflicts.map(readable),partial:Boolean(result.nextPageToken)}
 }
 const sending={id:body.requestId,state:'sending',eventId,at:new Date().toISOString()}
 check(await db.create(scope,'calendar_dispatch',sending),409,'La operación ya fue reservada.')
 try{
  const authority={...proposal,source:'owner',expires:Date.now()+60000}
  const approval=await approve(db,authority,proposal)
  check(await permit(db,authority,approval,proposal),403,'Acción fuera de alcance.')
  const path=(operation==='create'?'':'/'+encodeURIComponent(eventId))+'?sendUpdates=none'
  const result=await call(token,path,{method:{create:'POST',update:'PATCH',cancel:'DELETE'}[operation],
   ...(etag?{headers:{'If-Match':etag}}:{}),
   ...(operation==='cancel'?{}:{body:JSON.stringify(operation==='create'?{...payload,id:eventId,visibility:'private'}:payload)})})
  let receipt
  if(operation==='cancel'){
   check(result===null,502,'Google Calendar no confirmó la cancelación.')
   receipt={provider:'google-calendar',operation,eventId,verifiedAt:new Date().toISOString()}
  }else{
   check(result?.id===eventId,502,'Google Calendar devolvió un identificador inesperado.')
   const verified=await call(token,'/'+encodeURIComponent(eventId))
   check(verified?.id===eventId&&verified.status!=='cancelled'&&verified.summary===payload.summary&&
    boundary(verified.start)===boundary(payload.start)&&boundary(verified.end)===boundary(payload.end),502,'No se pudo comprobar el evento guardado.')
   receipt={provider:'google-calendar',operation,eventId,verifiedAt:new Date().toISOString()}
  }
  check(await db.change(scope,'calendar_dispatch',sending,{...sending,state:'done',receipt}),409,'La operación cambió antes de persistir el comprobante.')
  return {state:'done',id:eventId,receipt,event:result?readable(result):null}
 }catch{
  await db.change(scope,'calendar_dispatch',sending,{...sending,state:'review'})
  return {state:'review',id:eventId}
 }
}
