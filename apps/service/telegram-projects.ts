import {codeEnabled,ownerCode} from './code-projects.ts'
import {calendarPreview,calendarIntent} from './calendar-preview.ts'
import {projectCalendarEnabled} from './calendar-projects.ts'
import {telegramMedia,telegramMediaBytes,transcribeTelegramAudio,synthesizeTelegramWav} from './telegram-media.ts'
import {approve,permit} from './approval.ts'
import {telegramSender,telegramDestination,telegramCallback} from './private-telegram.ts'
import {enqueueProjectChat,workspaces,storeProjectAttachment,cancelProjectChat,workspaceAPI} from './workspaces.ts'

const owner='owner'
const bindings='telegram_project_binding'
const events='telegram_project_event'
const stamp=()=>new Date().toISOString()
const validId=id=>Number.isSafeInteger(id)&&id>=0
const active=async(db,id)=>(await db.get('workspaces','project',id))?.state==='active'
const profileKey=env=>typeof env.CLARA_TELEGRAM_TOKEN==='string'?env.CLARA_TELEGRAM_TOKEN.split(':')[0]:''
export const projectTelegramEnabled=env=>env.LOCAL_SIM==='1'&&env.CLARA_CORE_ONLY==='1'&&
 env.CLARA_STRICT_APPROVALS==='1'&&env.CLARA_P02_TELEGRAM==='1'&&/^\d+$/.test(profileKey(env))
const topicKey=(env,thread)=>profileKey(env)+':'+env.CLARA_TELEGRAM_CHAT+':'+thread

export async function telegramProjects(db,env,method,body={}){
 if(!projectTelegramEnabled(env))throw Object.assign(new Error('Telegram del Pedido 2 desactivado.'),{status:403})
 const prefix=topicKey(env,'')
 if(method==='GET')return (await db.list(owner,bindings)).filter(item=>item.id.startsWith(prefix))
 const {thread,project,voiceMode}=body
 if(!validId(thread)||typeof project!=='string'||!await active(db,project)||
    !telegramDestination(env,env.CLARA_TELEGRAM_CHAT))
  throw Object.assign(new Error('Elegí un tema y un proyecto activo.'),{status:400})
 const id=topicKey(env,thread)
 const known=await db.get(owner,bindings,id)
 if(thread!==0&&!known)throw Object.assign(new Error('Primero enviá un mensaje de prueba desde ese tema.'),{status:409})
 if(voiceMode!==undefined&&!['text','audio','both'].includes(voiceMode))
  throw Object.assign(new Error('Modo de respuesta inválido.'),{status:400})
 const binding={id,thread,project,at:stamp(),voiceMode:voiceMode??known?.voiceMode??'text'}
 if(known){
  if(!await db.change(owner,bindings,known,binding))
   throw Object.assign(new Error('El tema cambió. Volvé a cargarlo.'),{status:409})
 }else if(!await db.create(owner,bindings,binding)){
  throw Object.assign(new Error('El tema ya se configuró.'),{status:409})
 }
 return binding
}

async function telegramSend(env,event,text,buttons){
 const response=await fetch('https://api.telegram.org/bot'+env.CLARA_TELEGRAM_TOKEN+'/sendMessage',{
  method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(10000),redirect:'error',
  body:JSON.stringify({chat_id:event.chat,text,...(event.thread?{message_thread_id:event.thread}:{}),
   ...(buttons?{reply_markup:{inline_keyboard:buttons}}:{})})})
 const result=await response.json()
 if(!response.ok||!result.ok||!validId(result.result?.message_id))throw new Error('Entrega incierta.')
 return result.result.message_id
}
async function sendAudioFile(env,event,bytes,caption){
 const body=new FormData()
 body.set('chat_id',event.chat)
 if(event.thread)body.set('message_thread_id',String(event.thread))
 if(caption)body.set('caption',caption)
 body.set('document',new Blob([bytes],{type:'audio/wav'}),'respuesta.wav')
 const response=await fetch('https://api.telegram.org/bot'+env.CLARA_TELEGRAM_TOKEN+'/sendDocument',{
  method:'POST',body,signal:AbortSignal.timeout(10000),redirect:'error'})
 const result=await response.json()
 if(!response.ok||!result.ok||!validId(result.result?.message_id))throw new Error('Entrega de audio incierta.')
 return result.result.message_id
}
async function acknowledge(db,env,event){
 if(env.CLARA_P02_TELEGRAM_ACK!=='1')return
 const id=event.id+':ack'
 if(!await db.create(owner,'telegram_project_notice',{id,at:stamp(),state:'sending'}))return
 const key=event.id.split('-').at(-1)
 const text='Recibido. La consulta quedó en cola.'
 const buttons=[[{text:'Cancelar consulta',callback_data:'cancel:'+key}]]
 const proposal={project:event.project,operation:'send',destination:event.chat,
  args:{adapter:'telegram',thread:event.thread,event:id,text,buttons}}
 try{
  const authority={...proposal,source:'owner',expires:event.expires}
  const grant=await approve(db,authority,proposal)
  if(!await permit(db,authority,grant,proposal))throw new Error('Respuesta fuera de alcance.')
  const receipt=await telegramSend(env,event,text,buttons)
  await db.put(owner,'telegram_project_notice',{id,at:stamp(),state:'sent',receipt})
 }catch{
  await db.put(owner,'telegram_project_notice',{id,at:stamp(),state:'review'})
 }
}
async function cancelFromButton(db,env,callback,key,thread){
 const id='telegram-p02-'+profileKey(env)+'-'+key
 const event=await db.get(owner,events,id)
 if(!event||event.thread!==thread||event.chat!==String(callback.message.chat.id)||
    event.expires<=Date.now()||event.state!=='queued'||event.response)return {accepted:false}
 const binding=await db.get(owner,bindings,event.binding)
 if(binding?.project!==event.project||binding.at!==event.bindingAt)return {accepted:false}
 if(!await cancelProjectChat(db,event.project,event.id))return {accepted:false}
 await db.change(owner,events,event,{...event,state:'cancelled'})
 return {accepted:true,cancelled:true}
}
const calendarTelegram=env=>env.CLARA_P02_TG_CALENDAR==='1'&&projectCalendarEnabled(env)
async function prepareCalendarInTelegram(db,env,event,text){
 let response,buttons
 try{
  const intent=calendarIntent(text,event.project)
  if(!intent||intent.denied)return {response:'No autorizada: seleccioná Asistencia personal para operar en ese calendario.'}
  const calendarProject=intent.project
  const preview=await calendarPreview(db,env,calendarProject,{op:env.CLARA_P02_TG_CALENDAR_DIRECT==='1'?'submit':'prepare',text:intent.text})
  if(preview.status==='listed')return {response:preview.events.length?
   preview.events.slice(0,10).map(event=>(event.summary||'Sin título')+' · '+(event.start?.dateTime??event.start?.date??'')).join('\n')+
    (preview.partial||preview.events.length>10?'\nConsulta parcial.':''):'No hay eventos para ese día.'}
  if(preview.direct)return {response:preview.state==='done'&&preview.receipt?'Evento privado registrado y verificado en Google Calendar.':preview.state==='conflict'?
   'Hay un conflicto. Elegí otro horario.':'Revisá la agenda antes de volver a enviar.'}
  const link={id:preview.id,eventId:event.id,binding:event.binding,bindingAt:event.bindingAt,
   thread:event.thread,chat:event.chat,project:event.project,calendarProject,action:preview.action.operation,expires:preview.expires,state:'prepared'}
  if(!await db.create(owner,'telegram_calendar_draft',link))throw new Error('Borrador duplicado.')
  const action=preview.action
  response='Revisá antes de confirmar ('+action.operation+'): '+action.title+' · '+action.start.replace('T',' ')+' (Buenos Aires).'+
   (action.recurrence?' Repeticiones: '+action.recurrence.count+' ('+
    {DAILY:'diarias',WEEKLY:'semanales',MONTHLY:'mensuales'}[action.recurrence.frequency]+').':'')
  buttons=[[{text:'Confirmar cambio',callback_data:'agenda:'+preview.id}]]
 }catch(error){
  response=[400,403,409].includes(error.status)?error.message:'Fallida: no pude verificar la conexión con Google Calendar. No se confirmó ningún cambio.'
 }
 return {response,buttons}
}
async function confirmCalendarButton(db,env,callback,id,thread){
 const link=await db.get(owner,'telegram_calendar_draft',id)
 if(!link||link.state!=='prepared'||link.expires<=Date.now()||link.chat!==String(callback.message.chat.id)||
    link.thread!==thread)return {accepted:false}
 const binding=await db.get(owner,bindings,link.binding)
 if(binding?.project!==link.project||binding.at!==link.bindingAt)return {accepted:false}
 const applying={...link,state:'applying',startedAt:stamp()}
 if(!await db.change(owner,'telegram_calendar_draft',link,applying))return {duplicate:true}
 let response
 try{
  const result=await calendarPreview(db,env,link.calendarProject??link.project,{op:'confirm',id,authorize:true})
  response=result.state==='done'&&result.receipt?(link.action==='create'?'Evento creado y verificado en Google Calendar.':'Cambio confirmado por Calendar.'):result.state==='conflict'?
   'Hay un conflicto. Elegí otro horario.':'No pude verificar el resultado. Revisá la agenda.'
  await db.change(owner,'telegram_calendar_draft',applying,{...applying,state:result.state})
 }catch{
  await db.change(owner,'telegram_calendar_draft',applying,{...applying,state:'review'})
  response='No pude confirmar el evento. Revisá la agenda antes de repetirlo.'
 }
 const replyId=link.eventId+':calendar:'+id
 const event={...link,id:replyId,state:'queued',response,at:stamp()}
 await db.create(owner,events,event)
 return {accepted:true}
}
async function chooseProject(db,env,update){
 const callback=update.callback_query
 if(!telegramCallback(env,callback)||!validId(update.update_id))return {accepted:false}
 const data=typeof callback.data==='string'?callback.data:''
 const thread=callback.message.message_thread_id??0
 if(!validId(thread))return {accepted:false}
 const calendar=data.match(/^agenda:([a-f0-9]{32})$/)
 if(calendar&&calendarTelegram(env))return confirmCalendarButton(db,env,callback,calendar[1],thread)
 const cancel=data.match(/^cancel:(\d+)$/)
 if(cancel&&env.CLARA_P02_TELEGRAM_ACK==='1')return cancelFromButton(db,env,callback,cancel[1],thread)
 const [action,menuId,choice,...rest]=data.split(':')
 if(rest.length||action!=='clara'||!/^\d+$/.test(menuId??'')||!/^\d{1,2}$/.test(choice??''))return {accepted:false}
 const menu=await db.get(owner,'telegram_project_menu',profileKey(env)+':'+menuId)
 const project=menu?.projects[Number(choice)]
 if(!project||menu.chat!==String(callback.message.chat.id)||menu.thread!==thread||menu.expires<=Date.now()||
    menu.status!=='open'||!await active(db,project))return {accepted:false}
 if(!await db.change(owner,'telegram_project_menu',menu,{...menu,status:'used'}))return {duplicate:true}
 const binding=await telegramProjects(db,env,'POST',{thread,project})
 return {accepted:true,project:binding.project}
}
async function projectMenu(db,env,update,thread){
 const eventId=profileKey(env)+':'+update.update_id
 const spaces=(await workspaces(db)).filter(row=>row.state==='active').slice(0,24)
 const menu={id:eventId,chat:String(update.message.chat.id),thread,expires:Date.now()+900000,
  projects:spaces.map(row=>row.id),status:'open'}
 if(!await db.create(owner,'telegram_project_menu',menu))return {duplicate:true}
 const project='personal'
 const buttons=spaces.map((row,ordinal)=>[{text:row.name.slice(0,50),callback_data:'clara:'+update.update_id+':'+ordinal}])
 const text='Elegí el proyecto para este chat o tema.'
 const proposal={project,operation:'send',destination:menu.chat,args:{adapter:'telegram',thread,event:eventId,text,buttons}}
 try{
  const authority={...proposal,source:'owner',expires:menu.expires}
  const grant=await approve(db,authority,proposal)
  if(!await permit(db,authority,grant,proposal))throw new Error('Menú fuera de alcance.')
  await telegramSend(env,menu,text,buttons)
  return {accepted:true,menu:true}
 }catch{
  await db.change(owner,'telegram_project_menu',menu,{...menu,status:'review'})
  return {accepted:false,review:true}
 }
}
export async function receiveProjectTelegram(db,env,update,transcribe=transcribeTelegramAudio){
 if(!projectTelegramEnabled(env))return {accepted:false}
 if(update.callback_query)return chooseProject(db,env,update)
 const message=update.message
 if(!telegramSender(env,message)||!validId(update.update_id))return {accepted:false}
 const text=typeof message.text==='string'?message.text.trim():''
 const media=env.CLARA_P02_TELEGRAM_MEDIA==='1'?telegramMedia(message):null
 if((!text&&!media)||text.length>4000)return {accepted:false}
 const thread=message.message_thread_id??0
 if(!validId(thread))return {accepted:false}
 const id=topicKey(env,thread)
 const binding=await db.get(owner,bindings,id)
 if(/^\/(?:start|proyectos)(?:@\w+)?$/i.test(text)){
  if(!binding)await db.create(owner,bindings,{id,thread,project:null,at:stamp()})
  return projectMenu(db,env,update,thread)
 }
 if(!binding?.project){
  await db.create(owner,bindings,{id,thread,project:null,at:stamp()})
  return {accepted:false,unbound:true}
 }
 if(!await active(db,binding.project))return {accepted:false}
 const eventId='telegram-p02-'+profileKey(env)+'-'+update.update_id
 const event={id:eventId,binding:id,bindingAt:binding.at,project:binding.project,thread,chat:String(message.chat.id),
  state:'received',expires:Date.now()+900000,at:stamp()}
 const existing=await db.get(owner,events,eventId)
 if(existing&&existing.state!=='received')return {duplicate:true}
 if(existing&&(existing.binding!==id||existing.bindingAt!==binding.at||existing.project!==event.project||existing.expires<=Date.now()))
  return {accepted:false}
 if(!existing&&!await db.create(owner,events,event))return {duplicate:true}
 let current=existing??event
 let response=null,buttons
 if(media){
  try{
   const bytes=await telegramMediaBytes(env,media)
   if(media.kind==='voice'){
    const transcript=await transcribe(env,bytes)
    if(typeof transcript!=='string'||!transcript.trim()||transcript.length>3500)throw new Error('Transcripción inválida.')
    await enqueueProjectChat(db,event.project,'Transcripción no confirmada (solo para conversar): '+transcript,event.id,false)
   }else{
    const file=await storeProjectAttachment(db,env,event.project,{name:media.name,base64:bytes.toString('base64')},event.id)
    response='Adjunto guardado en el proyecto: '+file.name
   }
  }catch{
   response='No pude verificar el adjunto o el audio. Revisá los límites y la configuración local.'
  }
 }else if(codeEnabled(env)&&/^\/codigo(?:\s|$)/iu.test(text)){
  const executing={...current,state:'executing',at:stamp()}
  if(!await db.change(owner,events,current,executing))return {duplicate:true}
  current=executing
  try{
   const command=text.match(/^\/codigo(?:\s+([a-z0-9-]+))?(?:\s+([\s\S]+))?$/iu)
   const action=command?.[1], rest=command?.[2]??''
   if(!action||action==='estado'){
    const result=await ownerCode(db,env,event.project,'GET')
    response=['Repositorios: '+(result.repositories.map(row=>row.id).join(', ')||'ninguno'),
     ...result.jobs.map(row=>row.id+' · '+row.repository+' · '+row.status),
     'Usá /codigo preparar REPOSITORIO TAREA, /codigo aprobar ID, /codigo cancelar ID. Revisá parches en el panel.'].join('\n').slice(0,3500)
   }else if(action==='preparar'){
    const split=rest.indexOf(' ')
    const row=await ownerCode(db,env,event.project,'POST',{operation:'prepare',repository:rest.slice(0,split),task:rest.slice(split+1)})
    response='Borrador '+row.id+' · '+row.repository+'\n'+row.task+'\nRevisalo y enviá /codigo aprobar '+row.id
   }else if(['aprobar','cancelar'].includes(action)){
    const row=await ownerCode(db,env,event.project,'POST',{operation:action==='aprobar'?'approve':'cancel',id:rest,authorize:true})
    response='Trabajo '+row.id+' · '+row.status
   }else response='Usá /codigo estado para consultar las operaciones disponibles.'
  }catch(error){response=error.status===400||error.status===403||error.status===409||error.status===404?error.message:'No pude verificar la operación de código. Revisá el panel.'}
 }else if(calendarIntent(text,event.project)){
  if(!calendarTelegram(env))response='La agenda todavía no está habilitada en Telegram. Activá Google Calendar en Configuración local y reiniciá Clara.'
  else {
   const executing={...current,state:'executing',at:stamp()}
   if(!await db.change(owner,events,current,executing))return {duplicate:true}
   current=executing
   ;({response,buttons}=await prepareCalendarInTelegram(db,env,event,text))
  }
 }else await enqueueProjectChat(db,event.project,text,event.id)
 const queued={...current,state:'queued',...(response?{response}:{}),...(buttons?{buttons}:{})}
 const updated=await db.change(owner,events,current,queued)
 if(updated&&!response)await acknowledge(db,env,queued)
 return {accepted:true}
}

async function recoverCalendarNotices(db,env){
 const {results}=await db.query("SELECT data FROM records WHERE scope=? AND kind='telegram_calendar_draft' AND json_extract(data,'$.state')='applying' AND (json_extract(data,'$.startedAt') IS NULL OR json_extract(data,'$.startedAt')<=?) LIMIT 20",
  owner,new Date(Date.now()-45000).toISOString()).all()
 for(const {data} of results){
  const link=JSON.parse(data)
  const dispatch=await db.get('project:'+(link.calendarProject??link.project),'calendar_dispatch',link.id)
  const state=dispatch?.state==='done'&&dispatch.receipt?'done':'review'
  const current=await db.get(owner,bindings,link.binding)
  if(link.expires>Date.now()&&current?.project===link.project&&current.at===link.bindingAt&&telegramDestination(env,link.chat)){
   const response=state==='done'?'Cambio confirmado por Calendar.':'No pude verificar el cambio pendiente. Revisá la agenda antes de repetirlo.'
   const id=link.eventId+':calendar:'+link.id
   // Persist the only possible notice before settling the recovery, so a restart can safely resume.
   await db.create(owner,events,{...link,id,state:'queued',response,at:stamp()})
  }
  await db.change(owner,'telegram_calendar_draft',link,{...link,state})
 }
}

async function recoverIncoming(db,event){
 if(Date.now()-Date.parse(event.at)<45000)return
 const project='project:'+event.project
 const turn=await db.get(project,'chat',event.id)
 const attachment=await db.get(project,'attachment',event.id)
 if(turn||attachment){
  const response=attachment?'Adjunto guardado en el proyecto: '+attachment.name:null
  await db.change(owner,events,event,{...event,state:'queued',...(response?{response}:{})})
 }else await db.change(owner,events,event,{...event,state:'review'})
}

export async function queueDailyBriefing(db,env,now=new Date()){
 if(!projectTelegramEnabled(env)||env.CLARA_P02_DAILY_BRIEFING!=='1')return
 const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'}).format(now)
 const prefix=topicKey(env,'')
 const binding=(await db.list(owner,bindings)).find(row=>row.id.startsWith(prefix)&&row.project==='direccion')
 if(!binding||!telegramDestination(env,env.CLARA_TELEGRAM_CHAT))return
 const id='daily-'+profileKey(env)+'-'+day
 if(await db.get(owner,events,id))return
 const report=await workspaceAPI(db,env,'GET','direccion/briefing',{})
 // Keep a daily receipt and resolve the authorization again immediately before delivery.
 await db.create(owner,events,{id,binding:binding.id,bindingAt:binding.at,project:'direccion',thread:binding.thread,
  chat:env.CLARA_TELEGRAM_CHAT,state:'queued',daily:true,expires:+now+900000,at:stamp(),hasPlans:report.priorities.length>0})
}

export async function deliverProjectTelegram(db,env,synthesize=synthesizeTelegramWav){
 if(!projectTelegramEnabled(env))return
 await recoverCalendarNotices(db,env)
 const eventsDue=(await db.query(
  "SELECT data FROM records WHERE scope=? AND kind=? AND json_extract(data,'$.state') IN ('received','executing','queued','sending') ORDER BY rowid LIMIT 50",
  owner,events).all()).results
 for(const {data} of eventsDue){
  const event=JSON.parse(data)
  if(event.state==='received'){
   await recoverIncoming(db,event)
   continue
  }
  if(event.state==='executing'){
   if(Date.now()-Date.parse(event.at)>45000)await db.change(owner,events,event,{...event,state:'queued',response:'Operación interrumpida. Revisá el panel o la agenda antes de repetirla.'})
   continue
  }
  if(event.state==='sending'){
   if(Date.now()-Date.parse(event.at)>40000)await db.change(owner,events,event,{...event,state:'review'})
   continue
  }
  const currentBinding=await db.get(owner,bindings,event.binding)
  if(event.expires<=Date.now()||event.binding!==topicKey(env,event.thread)||currentBinding?.project!==event.project||currentBinding.at!==event.bindingAt||
     !telegramDestination(env,event.chat)||!await active(db,event.project)){
   await db.change(owner,events,event,{...event,state:'review'})
   continue
  }
  const turn=await db.get('project:'+event.project,'chat',event.id)
  if(turn?.status==='cancelled'){
   await db.change(owner,events,event,{...event,state:'cancelled'})
   continue
  }
  if(!event.daily&&!event.response&&!['done','failed'].includes(turn?.status))continue
  const report=event.daily?await workspaceAPI(db,env,'GET','direccion/briefing',{}):null
  const dailyText=report?['Buen día, Demo Operator. Prioridades de '+report.day,...report.priorities.map(plan=>plan.project+' · '+plan.objective+' ('+plan.state+')'),...(report.priorities.length?[]:['No hay planes pendientes registrados en los proyectos autorizados.'])].join('\n').slice(0,3500):null
  const text=dailyText??event.response??(turn.status==='done'&&turn.answer?(turn.actionStatus==='not_executed'?'Respuesta conversacional (sin ejecución de herramientas).\n':'')+turn.answer.slice(0,3900):
   'No pude completar la consulta. Revisá el motivo en el panel de Clara.')
  const sending={...event,state:'sending',at:stamp()}
  if(!await db.change(owner,events,event,sending))continue
  try {
   let bytes=null,caption=null,audioHash=null
   const voiceMode=currentBinding.voiceMode??'text'
   if(env.CLARA_P02_TELEGRAM_AUDIO_OUT==='1'&&!event.response&&turn?.status==='done'&&voiceMode!=='text'&&
      text.length<=(voiceMode==='both'?1024:1600)){
    try{
     bytes=await synthesize(env,text)
     if(bytes.length<44||bytes.length>2*1024**2)throw new Error('Audio fuera del presupuesto.')
     audioHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('')
     if(voiceMode==='both')caption=text
    }catch{bytes=null}
   }
   const proposal={project:event.project,operation:'send',destination:event.chat,
    args:bytes?{adapter:'telegram-audio',thread:event.thread,event:event.id,caption,sha256:audioHash,filename:'respuesta.wav'}:
     {adapter:'telegram',thread:event.thread,event:event.id,text,buttons:event.buttons??null}}
   const authority={...proposal,source:'owner',expires:event.expires}
   const grant=await approve(db,authority,proposal)
   if(!await permit(db,authority,grant,proposal))throw new Error('Entrega fuera de alcance.')
   const fresh=await db.get(owner,bindings,event.binding)
   if(fresh?.at!==event.bindingAt||!await active(db,event.project))throw new Error('El tema cambió.')
   const receipt=bytes?await sendAudioFile(env,event,bytes,caption):await telegramSend(env,event,text,event.buttons)
   await db.change(owner,events,sending,{...sending,state:'sent',receipt})
  }catch{
   await db.change(owner,events,sending,{...sending,state:'review'})
  }
 }
}
