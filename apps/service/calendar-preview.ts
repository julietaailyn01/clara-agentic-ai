import {parseCalendarDetails} from './google-calendar.ts'
import {projectCalendar,projectCalendarEnabled} from './calendar-projects.ts'

const fail=(status,message)=>Object.assign(new Error(message),{status})
const check=(ok,status,message)=>{if(!ok)throw fail(status,message)}
// An explicit personal prefix may select the personal calendar from Dirección; other projects stay scoped.
export function calendarIntent(text,project){
 if(typeof text!=='string')return null
 let command=text.trim()
 const prefix=command.match(/^desde\s+asistencia\s+personal\s*:\s*/iu)
 if(prefix)command=command.slice(prefix[0].length)
 const recognized=/^(?:clara[, ]+)?(?:agend[aá](?:me)?|registr[aá](?:me)?|anot[aá](?:me)?|cancel[aá]|reprogram[aá]|mov[eé]|[¿?]*qu[eé] tengo|mostrame (?:la|mi) agenda|consult[aá] (?:la|mi) agenda)\s/iu.test(command)
 if(!recognized)return null
 const target=project==='direccion'||project==='personal'?'personal':project
 return {text:command,project:target,denied:Boolean(prefix&&target!=='personal')}
}
const zone='America/Argentina/Buenos_Aires'
const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:zone})

export function calendarTextDraft(text,env,now=new Date()){
 check(typeof text==='string'&&text.length<=500,400,'Escribí un pedido de agenda breve.')
 const match=text.trim().match(/^(?:clara[, ]+)?(?:agend[aá](?:me)?|registr[aá](?:me)?|anot[aá](?:me)?)\s+(.+)$/iu)
 check(match,400,'Indicá qué evento querés agendar.')
 check(!/\b(?:invit\p{L}*|asistentes|participantes|compart\p{L}*)\b|@/iu.test(text),
  400,'Este flujo crea eventos privados. Quitá los invitados para continuarlo.')
 const compact=text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
 const spoken=compact.match(/\ba la(?:s)?\s+(\d{1,2}|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\b(?!:)(?:\s+(?:y media|y cuarto|menos cuarto))?(?:\s+(am|pm|de la manana|de la tarde|de la noche))?/)
 if(spoken&&(!/^\d+$/.test(spoken[1])||Number(spoken[1])<=12))
  check(Boolean(spoken[2]),400,'Aclarame si es a la mañana o a la tarde, o usá el formato de 24 horas.')
 check(!/\b(?:y|menos)\s+(?:\d+|cinco|diez|veinte|veinticinco)\b(?=[^.!?]{0,30}\b(?:am|pm|de la (?:tarde|manana|noche)))/u.test(compact),
  400,'Indicá los minutos en formato de 24 horas.')
 const {day,time,duration,reminders}=parseCalendarDetails(text,env,now)
 check(day&&time,400,'Indicá un día y una hora, por ejemplo «mañana a las tres de la tarde».')
 const minutes=Date.parse(day+'T'+time+':00-03:00')
 check(Number.isFinite(minutes)&&day>=dayFormat.format(now)&&new Date(minutes-10800000).toISOString().slice(0,16)===day+'T'+time&&
  minutes>+now,400,'Elegí una fecha futura válida.')
 const named=match[1].match(/^(?:pasado ma[nñ]ana|ma[nñ]ana|hoy|el\s+(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)|\d{4}-\d{2}-\d{2})\s+a las?\s+(?:[01]?\d|2[0-3])(?::[0-5]\d)?\s+(?:un\s+)?evento\s+(?:llamado|titulado)\s+(.+)$/iu)
 const anchor=match[1].match(/^(.*?)(?:\s+(?:para\s+)?(?:pasado ma[nñ]ana|ma[nñ]ana|hoy|el\s+(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2})(?=\s|$))/iu)
 const title=named?.[1]??anchor?.[1]
 check(title?.trim()&&title.length<=180,400,'Separá el título del evento del día y la hora.')
 const repeat=text.match(/\b(?:cada d[ií]a|cada semana|cada mes|diariamente|semanalmente|mensualmente)\b/iu)
 let recurrence
 if(repeat){
  const count=Number(text.match(/\b(?:por|durante)\s+(\d{1,2})\s+(?:veces|d[ií]as|semanas|meses)\b/iu)?.[1])
  check(Number.isInteger(count)&&count>=2&&count<=52,400,'Indicá entre 2 y 52 repeticiones.')
  recurrence={frequency:/semana/iu.test(repeat[0])?'WEEKLY':/mes|mensual/iu.test(repeat[0])?'MONTHLY':'DAILY',count}
 }
 return {operation:'create',title:title.trim().replace(/[,.:;]+$/u,''),start:day+'T'+time,
  end:new Date(minutes+(duration-180)*60000).toISOString().slice(0,16),reminders,...(recurrence?{recurrence}:{})}
}

// Solo el canal autenticado del propietario llama a este camino. La gramática
// completa impide convertir solicitudes ambiguas o adjuntos en autorizaciones.
function clearPrivateOrder(text,action){
 if(action.recurrence||typeof text!=='string')return false
 const normalized=text.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
 if(/[?@;\r\n]/u.test(normalized)||/\b(?:invit\p{L}*|asistentes|participantes|comparti\p{L}*|public\p{L}*|videollamada|meet|zoom|si|quizas|podrias|cancel\p{L}*|modific\p{L}*|reserv\p{L}*)\b/u.test(normalized))return false
 return /^(?:clara[, ]+)?agendame (?:hoy|manana|pasado manana|el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|\d{4}-\d{2}-\d{2}) a las? (?:1[3-9]|2[0-3]|(?:[01]\d|2[0-3]):[0-5]\d) (?:un )?evento (?:llamado|titulado) [\p{L}\p{N} -]+[.]?$/u.test(normalized)||
  /^(?:clara[, ]+)?agendame [\p{L}\p{N} -]+? (?:para )?(?:hoy|manana|pasado manana|el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(?:\/\d{4})?)(?: a las?)? (?:[01]\d|2[0-3]):[0-5]\d[.]?$/u.test(normalized)||
  /^(?:clara[, ]+)?agendame [\p{L}\p{N} -]+? (?:para )?(?:hoy|manana|pasado manana|el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)) a las? (?:[1-9]|1[0-2]|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)(?: y (?:media|cuarto))? de la (?:manana|tarde|noche)[.]?$/u.test(normalized)
}
async function directId(project,action){
 const key=JSON.stringify([project,action.title.normalize('NFC').toLowerCase(),action.start,action.end])
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))
 return Array.from(new Uint8Array(digest).slice(0,16),byte=>byte.toString(16).padStart(2,'0')).join('')
}

function calendarWindow(day,now=new Date()){
 check(/^\d{4}-\d{2}-\d{2}$/.test(day??''),400,'Indicá un día para la consulta.')
 const start=new Date(day+'T00:00:00Z')
 check(Number.isFinite(+start)&&start.toISOString().slice(0,10)===day&&
       Math.abs(+start-+now)<370*86400000,400,'La fecha de consulta no es válida.')
 return {operation:'list',start:day+'T00:00',end:new Date(+start+86400000).toISOString().slice(0,10)+'T00:00'}
}
const fold=value=>value.trim().normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()

async function agendaRequest(db,env,project,text){
 if(typeof text!=='string'||text.length>500)return null
 const command=text.trim().replace(/^clara[, ]+/iu,'')
 if(/^(?:[¿?]*qu[eé] tengo|mostrame (?:la|mi) agenda|consult[aá] (?:la|mi) agenda)\b/iu.test(command)){
  const {day}=parseCalendarDetails(text,env)
  const result=await projectCalendar(db,env,project,calendarWindow(day))
  return {status:'listed',events:result.events,partial:result.partial}
 }
 const natural=command.match(/^(cancel[aá]|reprogram[aá]|mov[eé])\s+(.+)$/iu)
 if(!natural)return null
 const editing=!/^cancel/iu.test(natural[1])
 const segments=editing?natural[2].split(/\s*;\s*/u):[natural[2]]
 check(segments.length===(editing?2:1),400,'Para reprogramar, indicá el evento original y separá con punto y coma la nueva fecha y hora.')
 const original=calendarTextDraft('Agendame '+segments[0],env)
 const result=await projectCalendar(db,env,project,calendarWindow(original.start.slice(0,10)))
 const matches=result.events.filter(event=>fold(event.summary)===fold(original.title)&&
  Date.parse(event.start?.dateTime)===Date.parse(original.start+':00-03:00'))
 check(!result.partial&&matches.length===1,409,'La consulta no identifica una única instancia. Revisá el título y el horario de origen.')
 const event=matches[0]
 check(event.id&&event.etag,409,'No pude verificar la versión vigente de la instancia.')
 if(!editing)return {action:{operation:'cancel',title:event.summary,start:original.start,eventId:event.id,etag:event.etag}}
 const requested=calendarTextDraft('Agendame '+original.title+' '+segments[1],env)
 check(!requested.recurrence,400,'Los cambios a series requieren revisión específica.')
 const duration=Date.parse(event.end?.dateTime)-Date.parse(event.start?.dateTime)
 check(duration>0&&duration<=86400000,409,'No pude verificar la duración original.')
 const end=new Date(Date.parse(requested.start+':00-03:00')+duration-10800000).toISOString().slice(0,16)
 return {action:{operation:'update',title:event.summary,start:requested.start,end,eventId:event.id,etag:event.etag}}
}

export async function calendarPreview(db,env,project,body){
 check(projectCalendarEnabled(env),403,'Calendar del Pedido 2 desactivado.')
 check((await db.get('workspaces','project',project))?.state==='active',404,'Proyecto no disponible.')
 const scope='project:'+project,kind='calendar_preview'
 if(body.op==='prepare'||body.op==='submit'){
  const request=await agendaRequest(db,env,project,body.text)
  if(request?.status==='listed')return request
  const action=request?.action??calendarTextDraft(body.text,env)
  if(!request&&body.op==='submit'&&clearPrivateOrder(body.text,action)){
   const requestId=await directId(project,action)
   const result=await projectCalendar(db,env,project,{...action,authorize:true,requestId})
   return {...result,direct:true}
  }
  const id=crypto.randomUUID().replaceAll('-','')
  const row={id,action,expires:Date.now()+900000,status:'prepared'}
  check(await db.create(scope,kind,row),409,'El borrador ya existe.')
  return row
 }
 check(body.op==='confirm'&&body.authorize===true&&typeof body.id==='string',403,'Confirmá el borrador exacto de este proyecto.')
 const draft=await db.get(scope,kind,body.id)
 check(draft?.status==='prepared'&&draft.expires>Date.now(),409,'El borrador venció o ya se resolvió.')
 const result=await projectCalendar(db,env,project,{...draft.action,authorize:true,requestId:draft.id})
 if(['done','review'].includes(result.state))
  await db.change(scope,kind,draft,{...draft,status:result.state})
 return result
}
