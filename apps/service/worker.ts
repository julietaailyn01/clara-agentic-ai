import {ownerCode,agentCode,codeEnabled,expireCode} from './code-projects.ts'
import {projectVisual,advanceVisual,visualEnabled} from './visual-projects.ts'
import {projectMail,projectMailEnabled} from './mail-projects.ts'
import {projectResearch,projectResearchEnabled,advancePublicResearch} from './research-projects.ts'
import {projectCalendar,projectCalendarEnabled} from './calendar-projects.ts'
import {calendarPreview} from './calendar-preview.ts'
import {approve as approveEffect,permit as permitEffect} from './approval.ts'
import {reserveGPU,updateGPU,gpuStatus,requireGPU} from './resources.ts'
import {telegramProjects,deliverProjectTelegram,projectTelegramEnabled,queueDailyBriefing} from './telegram-projects.ts'
import {workspaceAPI,claimProjectChat,finishProjectChat,advancePlans,expireProjectChatRetries,delegatedRead} from './workspaces.ts'
import {cycle,renew,recover} from './stability.ts'
import {asmrVideo,productReel} from './product-reel.ts'
import {visualRoute,activeVisual,claimVisual,finishVisual} from './visual.ts'
import {captureImage,imageIntent,imageRequest} from './image-request.ts'
import {analysisRequest,analysisEvidence,verifiedAnalysis} from './research.ts'
import {interpret,interpretationContext,recordClarification,continueInterpretation,obviousRead} from './interpret.ts'
import {localDay,closed,operate,saleEvent,viewWorkday,approveIdea,revise,refreshDay} from './operations.ts'
import {reportTrends} from './trends.ts'
import {metaWebhook,canSendCustomer,sendMeta} from './meta-channel.ts'
import {stagePublication,approvePublication,processPublications} from './publication.ts'
import {referenceMessage} from './references.ts'
import {telegramDestination,telegramSender,telegramCallback} from './private-telegram.ts'
import {route} from './routing.ts'
import {claimStudio,updateStudio} from './studio-jobs.ts'
import { Store } from './store.ts'
import {planningBrands, agendaRows, addAction, completeAction, printAgenda, planningCommand, businessHelp} from './planning.ts'
import { newTask, claimTask, finishTask } from './jobs.ts'
import { instagramAction, runInstagram } from './instagram.ts'
import { profile, initialBrands, campaign, reply } from './content.ts'

const owner = 'owner'
const json = (data, status = 200) => Response.json(data, {status, headers: {'Cache-Control': 'no-store'}})
const requireValue = (ok, message, status = 400) => {
  if (!ok) throw Object.assign(new Error(message), {status})
}
const str = (value, max = 4000) => typeof value === 'string' ? value.trim().slice(0, max) : ''
const timestamp = () => new Date().toISOString()
const newId = () => crypto.randomUUID()
const bearer = (request, key) => key && request.headers.get('Authorization') === 'Bearer ' + key
const companyScope = (mode, id) => mode + ':' + id

async function brands(db, mode) {
  const saved = await db.list(mode, 'brand')
  return mode === 'demo' ? [...saved, ...initialBrands.filter(item => !saved.some(row => row.id === item.id))] : saved
}
async function personalContext(db) {
  return {
    profile: await db.get(owner, 'profile', 'clara') ?? profile,
    memories: await db.list(owner, 'memory'),
    recent: (await db.list(owner, 'chat')).filter(item => item.answer).slice(-8).map(({text, answer}) => ({text, answer}))
  }
}
async function enqueueChat(db, text, chatId, memory, id = newId(), options = {}) {
  requireValue(text, 'Escribí un mensaje.')
  if (memory) await db.put(owner, 'memory', {id, category: 'tema abierto', text, updatedAt: timestamp()})
  const item = {id, text, chatId, status: 'pending', createdAt: timestamp(), ...options}
  await db.create(owner, 'chat', item)
  return item
}
async function telegram(env, chatId, text, buttons, brokerVerified=false) {
  requireValue(brokerVerified||env.CLARA_STRICT_APPROVALS!=='1','Telegram requiere conexión con el broker.',403)
  if (env.LOCAL_SIM === '1' && !env.CLARA_TELEGRAM_TOKEN) return {simulated: true, text}
  requireValue(env.CLARA_TELEGRAM_TOKEN, 'Falta el token de Telegram.', 503)
  requireValue(telegramDestination(env,chatId),'Chat privado de Telegram no autorizado.',403)
  const response = await fetch('https://api.telegram.org/bot' + env.CLARA_TELEGRAM_TOKEN + '/sendMessage', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({chat_id: chatId, text: text.slice(0, 4000),...(buttons?{reply_markup:{inline_keyboard:buttons}}:{})}), signal: AbortSignal.timeout(10000)
  })
  const result = await response.json()
  requireValue(response.ok && result.ok, 'Telegram no confirmó la entrega.', 502)
  return {messageId: result.result.message_id}
}
async function privateReply(db,env,eventId,chatId,text,buttons,purpose='reply'){
  if(env.CLARA_STRICT_APPROVALS!=='1')return telegram(env,chatId,text,buttons)
  const record=await db.get(owner,'telegram_update',eventId)
  const expires=Date.parse(record?.at)+900000
  requireValue(record?.privateChat===String(chatId)&&expires>Date.now()&&telegramDestination(env,chatId),
    'Este chat no autorizó una respuesta vigente.',403)
  const proposal={project:'personal',operation:'send',destination:String(chatId),
    args:{adapter:'telegram',eventId,purpose,text:text.slice(0,4000),buttons:buttons??null}}
  const key=eventId+':'+purpose
  requireValue(await db.create(owner,'telegram_dispatch',{id:key,at:timestamp(),status:'sending'}),
    'La respuesta ya fue reservada.',409)
  const authority={...proposal,source:'owner',expires}
  const grant=await approveEffect(db,authority,proposal)
  requireValue(await permitEffect(db,authority,grant,proposal),'Respuesta fuera de alcance.',403)
  try {
    const result=await telegram(env,chatId,proposal.args.text,buttons,true)
    await db.put(owner,'telegram_dispatch',{id:key,at:timestamp(),status:'sent'})
    return result
  } catch(error){
    await db.put(owner,'telegram_dispatch',{id:key,at:timestamp(),status:'review'})
    throw error
  }
}
async function telegramDocument(env,chatId,artifact) {
  requireValue(env.CLARA_STRICT_APPROVALS!=='1','La entrega de archivos requiere conexión con el broker.',403)
  requireValue(telegramDestination(env,chatId)&&env.CLARA_TELEGRAM_TOKEN,'Chat privado no autorizado.',403)
  const form=new FormData()
  form.set('chat_id',String(chatId))
  form.set('document',new Blob([Uint8Array.from(atob(artifact.content),char=>char.charCodeAt(0))],{type:'application/pdf'}),artifact.filename)
  const response=await fetch('https://api.telegram.org/bot'+env.CLARA_TELEGRAM_TOKEN+'/sendDocument',{method:'POST',body:form,signal:AbortSignal.timeout(12000)})
  const body=await response.json()
  requireValue(response.ok&&body.ok&&body.result?.message_id&&String(body.result.chat?.id)===String(chatId),'Telegram no confirmó el PDF.',502)
  return {messageId:body.result.message_id}
}
const customerEffect=(scope,item,env)=>({project:scope.slice(5),operation:'send',destination:item.conversation,
 args:{id:item.id,channel:item.channel,draft:item.draft,revision:item.revision??0,
  provider:item.channel==='whatsapp'?'wa:'+(env.CLARA_WA_PHONE_ID??'')+':'+(env.CLARA_META_VERSION??''):
    item.channel==='instagram'?'ig:'+(env.CLARA_INSTAGRAM_ACCOUNT??'')+':'+(env.CLARA_INSTAGRAM_VERSION??''):
    env.CLARA_CUSTOMER_SEND_URL??''}})
async function deliver(db, scope, item, env) {
  const sending = {...item, status: 'sending', attemptAt: timestamp()}
  requireValue(await db.change(scope, 'inbox', item, sending), 'El caso ya cambió de estado.', 409)
  let outcome
  try {
    if(scope.startsWith('real:')&&env.CLARA_STRICT_APPROVALS==='1'){
      const proposal=customerEffect(scope,item,env)
      requireValue(await permitEffect(db,{...proposal,source:'owner',expires:item.approval?.expires},
        item.approval,proposal),'Falta una aprobación exacta.',403)
    }
    if (scope.startsWith('demo:')) outcome = {simulated: true}
    else if (['whatsapp','instagram'].includes(item.channel)) outcome=await sendMeta(env,item)
    else {
      requireValue(env.CLARA_CUSTOMER_SEND_URL && env.CLARA_CUSTOMER_SEND_TOKEN, 'Falta configurar el canal.', 503)
      const response = await fetch(env.CLARA_CUSTOMER_SEND_URL, {
        method: 'POST', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + env.CLARA_CUSTOMER_SEND_TOKEN, 'Idempotency-Key': item.id},
        body: JSON.stringify({id: item.id, company: scope.slice(5), conversation: item.conversation, text: item.draft}),
        signal: AbortSignal.timeout(10000)
      })
      requireValue(response.ok, 'El canal no confirmó el envío.', 502)
      const receipt = await response.json()
      requireValue(typeof receipt.messageId === 'string' && receipt.messageId, 'Falta el comprobante del canal.', 502)
      outcome = {messageId: receipt.messageId}
    }
  } catch {
    const review = {...sending, status: 'delivery_review'}
    await db.change(scope, 'inbox', sending, review)
    return review
  }
  const sent = {...sending, status: 'sent', sentAt: timestamp(), outcome}
  await db.change(scope, 'inbox', sending, sent)
  return sent
}
async function inbound(db, scope, brand, data, demo, env) {
  const text = str(data.text)
  const conversation = str(data.conversation, 150)
  const id = demo ? newId() : str(data.id, 150)
  requireValue(text && id && conversation, 'Indicá mensaje, conversación e identificador.')
  const existing = await db.get(scope, 'inbox', id)
  if (existing) return existing
  const cases = (await db.list(scope, 'inbox')).filter(item => item.conversation === conversation)
  const history = cases.map(item => ({text: item.text}))
  const item = {id, conversation, text, channel:data.channel??'store', createdAt: timestamp(), status: 'pending',
    ...reply(brand, text, history, demo, !cases.some(item => item.status === 'sent'))}
  if (!(await db.create(scope, 'inbox', item))) return db.get(scope, 'inbox', id)
  if (env.CLARA_STRICT_APPROVALS!=='1' && item.auto && await canSendCustomer(db,env,item)) {
    const current = await db.get('real', 'brand', brand.id)
    const confirmed=current&&reply(current,text,history,demo,!cases.some(item=>item.status==='sent'))
    if (confirmed?.auto&&confirmed.draft===item.draft) {
      return deliver(db, scope, {...item}, env)
    }
  }
  return item
}
async function approve(db, env, mode, brandId, id, revision, by) {
  const scope = companyScope(mode, brandId)
  const item = await db.get(scope, 'inbox', id)
  requireValue(item?.status === 'pending' && (item.revision ?? 0) === Number(revision), 'Borrador cambiado o ya procesado.', 409)
  const approved = {...item, approvedBy: by, approvedAt: timestamp()}
  if (mode === 'real') {
    const brand = await db.get(mode, 'brand', brandId)
    requireValue(brand?.enabled && await canSendCustomer(db,env,item), 'Habilitá y configurá el canal primero.', 409)
    if(env.CLARA_STRICT_APPROVALS==='1'){
      const proposal=customerEffect(scope,item,env),expires=Date.now()+900000
      const grant=await approveEffect(db,{...proposal,source:'owner',expires},proposal)
      approved.approval={id:grant.id,expires}
    }
  }
  requireValue(await db.change(scope, 'inbox', item, approved), 'El borrador cambió.', 409)
  return deliver(db, scope, approved, env)
}
export async function telegramUpdate(db, env, update, sim) {
  const callback=update.callback_query
  if (callback) {
    requireValue(env.CLARA_STRICT_APPROVALS!=='1','La respuesta de Telegram requiere el broker.',403)
    requireValue(!sim&&telegramCallback(env,callback),'Botón fuera del chat privado autorizado.',403)
    const match=String(callback.data??'').match(/^idea:(\d{4}-\d{2}-\d{2}:[a-z0-9-]{1,45})$/)
    requireValue(match,'El botón no está disponible.',400)
    if(callback.id&&!await db.create(owner,'telegram_update',{id:'callback:'+callback.id,at:timestamp()}))return {duplicate:true}
    const idea=await approveIdea(db,match[1],new Date(),callback.message.chat.id)
    const answer=idea&&!idea.blocked?'Producción en cola: '+idea.id:'La idea no está disponible para producción ahora.'
    try {
      await fetch('https://api.telegram.org/bot'+env.CLARA_TELEGRAM_TOKEN+'/answerCallbackQuery',{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({callback_query_id:callback.id,text:answer.slice(0,190)}),signal:AbortSignal.timeout(6000)})
    } catch {}
    return {answer}
  }
  const message = update.message
  requireValue(message?.chat?.type === 'private' && (typeof message.text === 'string' || Array.isArray(message.photo)) && (sim || telegramSender(env,message)),
    'Usuario de Telegram no autorizado.', 403)
  const eventId = String(update.update_id ?? '')
  requireValue(eventId, 'Falta update_id.')
  if (!await db.create(owner, 'telegram_update', {id:eventId,at:timestamp(),...(!sim?{privateChat:String(message.chat.id)}:{})})) return {duplicate: true}
  const text = str(message.text)
  const caption=str(message.caption)
  if (message.photo?.length&&!/^(?:\/referencia)\b/i.test(caption)) {
    const context={key:sim?'telegram-sim':'telegram-'+message.chat.id,id:'tg-'+eventId,chatId:sim?null:message.chat.id,sim,directOwner:!sim,now:Number.isFinite(message.date)?new Date(message.date*1000):undefined}
    const photo=sim?null:await captureImage(db,context.key,message)
    const visual=photo&&caption?(await asmrVideo(db,env,caption,context,photo.fileId)??await productReel(db,env,caption,context,photo.fileId)??await visualRoute(db,caption,context,{photo:photo.fileId})):null
    if (visual)await db.put(owner,'route_audit',{id:context.id,intent:visual.intent,tool:visual.tool,
      state:visual.state,recovered:visual.recovered,at:timestamp()})
    const answer=visual?.answer??(sim?'Simulación: una foto de Telegram se adjunta desde el chat privado.':!photo?'No pude admitir esa imagen. Probá con una foto de hasta 12 MiB.':
      imageIntent(caption)?(await imageRequest(db,env,caption,context,{attached:photo.fileId})).answer:
      'Tengo la foto. Decime qué querés cambiar, por ejemplo «Cambiale el fondo a blanco, conservá el producto».')
    if (!sim) await privateReply(db,env,eventId,message.chat.id,answer)
    return {answer}
  }
  if (message.photo?.length || text.startsWith('/referencia')) {
    const answer=sim?'Simulación: el envío de fotos se prueba en el chat privado de Telegram.':await referenceMessage(db,message)
    if (!sim) await privateReply(db,env,eventId,message.chat.id,answer)
    return {answer}
  }
  const [command, ...args] = text.split(/\s+/)
  const now=new Date()
  const privateId=sim?null:message.chat.id
  if (command==='/ideas-hoy'||command==='/jornada') {
    const view=await viewWorkday(db,now)
    const answer=view.day?.state==='closed'?view.day.summary:view.ideas.length?
      'Ideas de hoy\n'+view.ideas.map(item=>item.title+' · '+item.brand+' ['+item.id+']').join('\n'):'La jornada todavía no generó un plan de hoy.'
    const buttons=view.ideas.filter(item=>item.status==='proposed').filter(item=>('idea:'+item.id).length<=64).map(item=>[{text:item.title,callback_data:'idea:'+item.id}])
    if (!sim) await privateReply(db,env,eventId,privateId,answer,buttons.length?buttons:undefined)
    return {answer}
  }
  if (command==='/hacer'||/^hac[eé] la de /i.test(text)) {
    const criteria=command==='/hacer'?args[0]??'':text.replace(/^hac[eé] la de /i,'').trim()
    const normal=value=>value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'')
    const ideas=(await viewWorkday(db,now)).ideas.filter(row=>criteria&&(row.id===criteria||normal(row.title).includes(normal(criteria))))
    const item=ideas.length===1?await approveIdea(db,ideas[0].id,now,privateId):null
    const answer=item&&!item.blocked?'Producción en cola: '+item.id:'Elegí una idea de /ideas-hoy durante la jornada.'
    if (!sim) await privateReply(db,env,eventId,privateId,answer)
    return {answer}
  }
  if (command==='/corregir') {
    const task=await revise(db,args[0]??'',args.slice(1).join(' '),now,privateId)
    const answer=task?'Encolé la versión '+task.version+': '+task.id+'. Conservé la anterior.':'Indicá un trabajo terminado y la corrección dentro de la jornada.'
    if (!sim) await privateReply(db,env,eventId,privateId,answer)
    return {answer}
  }
  if (command==='/preparar-publicacion') {
    const [taskId,channel,url,hash,...caption]=args
    const draft=await stagePublication(db,env,{taskId,channel,url,hash,caption:caption.join(' ')},now)
    if (draft&&!sim) await db.put(owner,'publication_review',{id:String(privateId),draftId:draft.id,update:Number(eventId),at:timestamp()})
    const answer=draft?'Revisá antes de aprobar: '+draft.title+' · v'+draft.version+' · '+draft.channel+' · '+(draft.account??'cuenta sin configurar')+'\n'+draft.caption+'\n'+draft.asset.url+'\n/publicar '+draft.id:
      'Usá /preparar-publicacion ENCARGO instagram|youtube|tienda URL-HTTPS SHA256 texto. El encargo debe estar terminado.'
    if (!sim) await privateReply(db,env,eventId,privateId,answer)
    return {answer}
  }
  if (command==='/publicar'||/^\s*(?:clara[, ]+)?subilo[.! ]*$/i.test(text)&&!await activeVisual(db,sim?'telegram-sim':'telegram-'+message.chat.id)) {
    const review=sim?null:await db.get(owner,'publication_review',String(privateId))
    const immediate=review&&Number(eventId)===review.update+1&&now-Date.parse(review.at)<600000
    const selection=sim?null:command==='/publicar'?args[0]:immediate?review.draftId:null
    const outcome=selection?await approvePublication(db,env,selection,now):
      {error:'Indicá el borrador exacto con /publicar ID después de revisar la versión y la cuenta.'}
    const answer=outcome.error??'Aprobación registrada. Voy a confirmar el resultado que devuelva el canal.'
    if (!sim) await privateReply(db,env,eventId,privateId,answer)
    return {answer}
  }
  const key = sim ? 'telegram-sim' : 'telegram-'+message.chat.id
  const context={key,id:'tg-'+eventId,chatId:sim?null:message.chat.id,sim,directOwner:!sim,now:Number.isFinite(message.date)?new Date(message.date*1000):undefined}
  if(analysisRequest(text)) {
    const evidence=await analysisEvidence(db,key)
    const answer=evidence?'Dejé el análisis en cola. Clara te va a devolver una síntesis con referencias cuando Ollama esté listo.':'Primero pedime que investigue un tema. Después puedo resumir las fuentes de ese informe.'
    if(evidence) await enqueueChat(db,text,context.chatId,false,'analysis-'+eventId,{routeKey:key,researchEvidence:evidence,telegramEvent:eventId})
    if(!sim) await privateReply(db,env,eventId,message.chat.id,answer)
    return {answer}
  }
  const routed=await visualRoute(db,text,context)??await continueInterpretation(db,env,text,context)??await route(db,env,text,context)??await obviousRead(db,env,text,context)
  await recordClarification(db,key,text,routed)
  if (routed) {
    await db.put(owner,'route_audit',{id:'tg-'+eventId,intent:routed.intent,tool:routed.tool,state:routed.state,recovered:routed.recovered??null,answer:routed.answer.slice(0,350),at:timestamp()})
    if (!sim&&!routed.silent) await privateReply(db,env,eventId,message.chat.id,routed.answer)
    return routed
  }
  let answer = await planningCommand(db,command,args,eventId)
  if (answer !== null) {
    if (!sim) await privateReply(db,env,eventId,message.chat.id,answer)
    return {answer}
  }
  if (command === '/hoy') {
    const day = new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Argentina/Buenos_Aires'}).format(new Date())
    const reminders = (await db.list(owner, 'reminder')).filter(item => item.local.startsWith(day))
    answer = reminders.map(item => item.local + ' · ' + item.text + ' (' + item.status + ')').join('\n') || 'Hoy no tenés recordatorios.'
    answer += '\n\nAgenda de hoy\n' + printAgenda(await agendaRows(db,{days:1}))
  } else if (command === '/recordar') {
    const [date, time, ...words] = args
    const local = date + 'T' + time
    const due = new Date(local + ':00-03:00')
    const valid = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local) && Number.isFinite(+due)
      && new Date(+due - 10800000).toISOString().slice(0, 16) === local
    if (!valid || !words.length) answer = 'Usá /recordar AAAA-MM-DD HH:MM texto (hora de Buenos Aires).'
    else {
      await db.put(owner, 'reminder', {id: eventId, local, due: due.toISOString(), text: words.join(' '), chatId: message.chat.id, simulated: sim, status: 'pending'})
      answer = 'Agendado para ' + date + ' a las ' + time + ' (Buenos Aires).'
    }
  } else if (command === '/encargo') {
    const kinds = {codigo:'code',app:'app',video:'video',instagram:'instagram-profile',borrador:'draft'}
    const selector = Object.hasOwn(kinds, args[0]) ? args[0] : null
    const kind = selector ? kinds[selector] : 'draft'
    const description = text.slice(command.length).trimStart()
    const item = newTask(selector ? description.slice(selector.length).trimStart() : description, kind, eventId)
    if (!item) answer = 'Usá /encargo codigo|app|video|instagram|borrador descripción.'
    else {
      await db.create(owner, 'task', {...item,chatId:sim ? null : message.chat.id})
      answer = 'Guardé el encargo ' + item.id + '. Podés seguirlo con /estado ' + item.id + '.'
    }
  } else if (command === '/estado') {
    const item = await db.get(owner, 'task', args[0] || '')
    answer = item ? item.id + ' · ' + (item.phase||item.status) + ' · ' + item.text + (item.error?' · '+item.error:'') + (item.waiting?' · '+item.waiting:'') : 'No encontré ese encargo.'
  } else if (command === '/panel') {
    const real = await db.list('real', 'brand')
    const tasks = await db.list(owner, 'task')
    answer = 'Empresas: ' + (real.map(item => item.name).join(', ') || 'todavía sin cargar') +
      '. Encargos pendientes: ' + tasks.filter(item => item.status === 'pending').length + '. Usá /negocios o /agenda.'
  } else if (command === '/aprobar') {
    const [mode, company, id, revision] = args
    try {
      requireValue(mode === 'demo' || mode === 'real', 'Indicá el modo.')
      requireValue(!sim || mode === 'demo', 'El simulador solo aprueba envíos de demostración.')
      const item = await approve(db, env, mode, company, id, revision, 'telegram')
      answer = item.status === 'sent' ? 'Aprobado y registrado.' : 'Envío pendiente de verificación.'
    } catch (error) { answer = error.message }
  } else if (command === '/pendientes') {
    const output = []
    for (const mode of ['demo', 'real']) {
      const saved = await db.list(mode, 'brand')
      const available = mode === 'demo' ? [...saved, ...initialBrands.filter(item => !saved.some(row => row.id === item.id))] : saved
      for (const brand of available) {
        for (const item of await db.list(companyScope(mode, brand.id), 'inbox')) {
          if (item.status === 'pending') output.push(brand.name + ' (' + mode + ') · ' + item.conversation + '\n'
            + item.text + '\nBorrador: ' + item.draft + '\n/aprobar ' + mode + ' ' + brand.id + ' ' + item.id + ' ' + (item.revision ?? 0))
        }
      }
    }
    answer = output.slice(0, 5).join('\n\n') || 'No hay borradores pendientes.'
  } else if (command === '/start' || command === '/ayuda') {
    answer = businessHelp+'\n\n/recordar AAAA-MM-DD HH:MM texto\n/hoy\n/encargo texto\n/estado ID\n/panel\n/pendientes\n/calendar-reintentar\n/calendar-estado\n/tendencias [empresa]\n/investigar tema · /analizar-fuentes\n/imagen descripción · mandá una foto para editarla\n/jornada · /ideas-hoy · /hacer ID · /corregir ID cambio\n/referencia ID (en el pie de una foto)'
  } else {
    await enqueueChat(db, text, sim ? null : message.chat.id, false, 'telegram-' + eventId,{routeKey:key,simulated:sim,...(!sim?{telegramEvent:eventId}:{})})
    const heartbeat = await db.get(owner, 'agent', 'windows')
    answer = heartbeat && Date.now() - Date.parse(heartbeat.at) < 45000
      ? 'Recibido. Te respondo cuando Ollama termine.'
      : 'Te guardé el mensaje. Lo retomo cuando la PC vuelva a conectarse y Ollama esté disponible.'
  }
  if (!sim) await privateReply(db,env,eventId, message.chat.id, answer)
  return {answer}
}
export async function tick(env,now=new Date()) {
  const db = new Store(env.DB)
  return cycle(env.DB,{
    recovery:()=>recover(db,now.getTime()),
    telegramProjects:async()=>{await queueDailyBriefing(db,env,now);await deliverProjectTelegram(db,env)},
    projectVisual:()=>advanceVisual(db,env),
    projectResearch:()=>advancePublicResearch(db,env),
    projectRetries:()=>{if(env.LOCAL_SIM==='1')return expireProjectChatRetries(db,now.getTime())},
    projectCodeExpiry:()=>expireCode(db),
    projectPlans:()=>{if(env.LOCAL_SIM==='1')return advancePlans(db,now.getTime())},
    ...(env.CLARA_CORE_ONLY==='1'?{}:{instagram:()=>{if(env.CLARA_OPERATIONS_ENABLED!=='1'||!closed(now))return runInstagram(env)},
    operations:()=>operate(db,env,now,text=>telegram(env,env.CLARA_TELEGRAM_CHAT,text),()=>reportTrends(db,env,'/tendencias')),
    publications:()=>processPublications(db,env,now,text=>telegram(env,env.CLARA_TELEGRAM_CHAT,text)),
    reminders:()=>reminders(db,env)})
  },env.log)
}
async function reminders(db,env){
  const rows = await db.list(owner, 'reminder')
  for (const item of rows.filter(row => row.status === 'pending' && row.due <= timestamp())) {
    const sending = {...item, status: 'sending', attemptAt: timestamp()}
    if (!await db.change(owner, 'reminder', item, sending)) continue
    try {
      const receipt = item.simulated ? {simulated:true} : await telegram(env, item.chatId, 'Recordatorio · ' + item.text)
      await db.change(owner, 'reminder', sending, {...sending, status: 'sent', receipt, sentAt: timestamp()})
    } catch {
      await db.change(owner, 'reminder', sending, {...sending, status: 'delivery_review'})
    }
  }
}

async function api(request, env) {
  const url = new URL(request.url)
  const path = url.pathname
  const method = request.method
  const db = new Store(env.DB)
  const coreOnly=env.CLARA_CORE_ONLY==='1'
  if(coreOnly){
    const coreEndpoint=/^\/api\/(?:workspaces(?:\/[^/]+)*|delegated\/[^/]+|resources(?:\/recover)?|integration-settings|repo-settings\/[a-z0-9-]+|telegram-projects|(?:calendar|research|mail|visual|code)-projects\/[a-z0-9-]+|calendar-preview\/[a-z0-9-]+)$/.test(path)
    const agentEndpoint=method==='POST'&&new Set([
      '/api/agent/day','/api/agent/claim','/api/agent/result','/api/agent/renew',
      '/api/agent/studio/pending','/api/agent/task/claim',
      '/api/agent/resources/acquire','/api/agent/resources/update',
      '/api/agent/code/claim','/api/agent/code/check','/api/agent/code/result'
    ]).has(path)
    requireValue(coreEndpoint||agentEndpoint||method==='GET'&&['/api/personal','/api/profile-mode'].includes(path),
      'Operación deshabilitada en el perfil local del Pedido 1.',403)
  }
  if(path==='/api/meta/webhook') return metaWebhook(request,env,db,async(company,data)=>{
    const brand=await db.get('real','brand',company)
    if(brand?.enabled) await inbound(db,companyScope('real',company),brand,data,false,env)
  })
  const body = method === 'POST' ? await request.json() : {}
  if(path==='/api/store/order'&&method==='POST') {
    requireValue(bearer(request,env.CLARA_STORE_EVENT_SECRET),'Origen de pedido no autorizado.',403)
    const result=await saleEvent(db,true,body)
    requireValue(result,'Revisá empresa, pedido, moneda y monto.',400)
    return result
  }
  const mode = url.searchParams.get('mode') === 'real' ? 'real' : 'demo'
  if (path === '/api/telegram' && method === 'POST') {
    requireValue(env.CLARA_TELEGRAM_SECRET && request.headers.get('X-Telegram-Bot-Api-Secret-Token') === env.CLARA_TELEGRAM_SECRET,
      'Webhook no autorizado.', 403)
    return telegramUpdate(db, env, body, false)
  }
  if (path === '/api/customer' && method === 'POST') {
    requireValue(bearer(request, env.CLARA_CUSTOMER_SECRET), 'Canal no autorizado.', 403)
    const brand = await db.get('real', 'brand', str(body.company, 80))
    requireValue(brand?.enabled, 'Canal deshabilitado.', 409)
    return inbound(db, companyScope('real', brand.id), brand, body, false, env)
  }
  if (path.startsWith('/api/agent/')) {
    requireValue(method === 'POST' && bearer(request, env.CLARA_AGENT_TOKEN), 'Agente no autorizado.', 403)
    if(/^\/api\/agent\/code\/(?:claim|check|result)$/.test(path)){
      requireValue(await requireGPU(db,body.gpuLease,'agent'),'Reserva GPU requerida.',409)
      return agentCode(db,env,path.split('/').at(-1),body)
    }
    if(coreOnly&&path==='/api/agent/task/claim')return {job:null}
    if(coreOnly&&path==='/api/agent/studio/pending')return {pending:false,visualPending:false}
    if(coreOnly&&(path==='/api/agent/result'||path==='/api/agent/renew'))
      requireValue(body.project&&(path.endsWith('/result')||body.kind==='chat'),'Solo trabajo de proyecto.',403)
    if(coreOnly&&path==='/api/agent/resources/acquire')
      requireValue(body.lane==='inference'&&body.consumer==='agent'&&Array.isArray(body.telemetry?.models)&&
        !body.telemetry.models.length,'Reserva incompatible con el perfil.',403)
    if(env.LOCAL_SIM==='1'&&path==='/api/agent/resources/acquire')return {reservation:await reserveGPU(db,{...body,recover:false,expectedExpires:undefined})}
    if(env.LOCAL_SIM==='1'&&path==='/api/agent/resources/update')return {ok:await updateGPU(db,body)}
    if (path==='/api/agent/renew'||path==='/api/agent/visual/renew'){
      if(body.project&&body.kind==='chat')return finishProjectChat(db,body,true)
      requireValue(await renew(db,body),'Reserva vencida.',409)
      return {ok:true}
    }
    if (path === '/api/agent/day') {
      const prior=await db.get(owner,'agent','windows')
      await db.put(owner,'agent',{...prior,id:'windows',connectedAt:timestamp()})
      return {ok:true}
    }
    if(path==='/api/agent/studio/pending'&&env.LOCAL_SIM==='1'){
      const tasks=await db.list(owner,'task')
      const visualPending=env.CLARA_STRICT_APPROVALS!=='1'&&(await db.list(owner,'visual')).some(j=>j.state==='queued'||j.state==='paused'&&j.retryAfter<=Date.now())
      return {visualPending,pending:tasks.some(task=>['studio-video','studio-image'].includes(task.kind)&&
        ['pending','running'].includes(task.status)&&['queued','rendering','submitting','uploading'].includes(task.phase)&&
        (!task.nextAttempt||task.nextAttempt<=timestamp()))}
    }
    const consumerByClaim={'/api/agent/studio/claim':'studio','/api/agent/visual/claim':'visual',
      '/api/agent/task/claim':'agent','/api/agent/claim':'agent','/api/agent/result':'agent',
      '/api/agent/task/result':'agent','/api/agent/studio/update':'studio','/api/agent/visual/result':'visual'}
    if(env.CLARA_GPU_COORDINATION==='1'&&Object.hasOwn(consumerByClaim,path))
      requireValue(await requireGPU(db,body.gpuLease,consumerByClaim[path]),'Reserva GPU requerida.',409)
    if (path === '/api/agent/studio/claim') return {job:await claimStudio(db,env.CLARA_OPERATIONS_ENABLED!=='1'||!closed(new Date()))}
    if (path === '/api/agent/visual/claim') return {job:env.CLARA_STRICT_APPROVALS==='1'?null:await claimVisual(db)}
    if (path === '/api/agent/visual/result') {
      const job=await finishVisual(db,body)
      requireValue(job,'Trabajo visual vencido o resultado inválido.',409)
      if(job.chatId&&job.needsNotice&&job.state!=='review') await telegram(env,job.chatId,job.note)
      return {ok:true}
    }
    if (path === '/api/agent/studio/update') {
      const item=await updateStudio(db,body)
      requireValue(item,'Render vencido o reasignado.',409)
      if (item.chatId && ['review','failed'].includes(item.phase)) {
        try { await telegram(env,item.chatId,(item.kind==='studio-image'?'Imagen ':'Reel ')+item.id+' · '+(item.error||'La generación requiere revisión.')) }
        catch { await db.change(owner,'task',item,{...item,telegramDelivery:'delivery_review'}) }
      }
      return {ok:true}
    }
    if (path === '/api/agent/task/claim') return {job:await claimTask(db,env.CLARA_OPERATIONS_ENABLED!=='1'||!closed(new Date()))}
    if (path === '/api/agent/task/result') {
      const item = await finishTask(db, body)
      requireValue(item, 'Encargo vencido o reasignado.', 409)
      if (item.chatId && ['done','failed'].includes(item.status)) {
        try {
          if (item.status==='done'&&item.artifact?.filename.endsWith('.pdf')) {
            const receipt=await telegramDocument(env,item.chatId,item.artifact)
            await db.change(owner,'task',item,{...item,telegramDelivery:'sent',telegramMessageId:receipt.messageId})
          } else {await telegram(env,item.chatId,'Encargo '+item.id+' · '+(item.status==='done'?'Listo para revisar en el panel.':item.error)); await db.change(owner,'task',item,{...item,telegramDelivery:'sent'})}
        }
        catch { await db.change(owner,'task',item,{...item,telegramDelivery:'delivery_review'}) }
      }
      return {ok:true}
    }
    if (path === '/api/agent/claim') {
      if (!body.ready) return {}
      await db.put(owner, 'agent', {id: 'windows', at: timestamp(), connectedAt:timestamp()})
      if(coreOnly)return claimProjectChat(db,body.semantic===true,[
       ...(projectCalendarEnabled(env)?['agenda: consultar y registrar en calendario autorizado mediante una orden explícita']:[]),
       ...(projectResearchEnabled(env)?['investigación: preparar y ejecutar consultas públicas autorizadas desde el panel']:[]),
       ...(projectMailEnabled(env)?['correo: operar desde el panel con permisos por proyecto']:[]),
       ...(codeEnabled(env)?['programación: preparar y aprobar tareas aisladas de repositorios autorizados; revisión humana']:[]),
       ...(projectTelegramEnabled(env)?['Telegram: responder en el chat privado vinculado']:[]),
       ...(visualEnabled(env)?['navegación visual: preparar operaciones locales para aprobación']:[])])
      for (const item of await db.list(owner, 'chat')) {
        if (item.status !== 'pending' && !(item.status === 'running' && item.expires < timestamp())) continue
        const next = {...item, operation:crypto.randomUUID(),attempt:(item.attempt??0)+1,startedAt:new Date().toISOString(), status: 'running', lease: newId(), expires: new Date(Date.now() + 180000).toISOString()}
        if (await db.change(owner, 'chat', item, next)) return {job: next, context: await personalContext(db), interpretation: await interpretationContext(db,next)}
      }
      return env.LOCAL_SIM==='1'?claimProjectChat(db,body.semantic===true,[
       ...(projectCalendarEnabled(env)?['agenda: consultar y registrar en calendario autorizado mediante una orden explícita']:[]),
       ...(projectResearchEnabled(env)?['investigación: preparar y ejecutar consultas públicas autorizadas desde el panel']:[]),
       ...(projectMailEnabled(env)?['correo: operar desde el panel con permisos por proyecto']:[]),
       ...(codeEnabled(env)?['programación: preparar y aprobar tareas aisladas de repositorios autorizados; revisión humana']:[]),
       ...(projectTelegramEnabled(env)?['Telegram: responder en el chat privado vinculado']:[]),
       ...(visualEnabled(env)?['navegación visual: preparar operaciones locales para aprobación']:[])]):{}
    }
    if (path === '/api/agent/result') {
      if(body.project&&env.LOCAL_SIM==='1')return finishProjectChat(db,body)
      const item = await db.get(owner, 'chat', str(body.id, 150))
      requireValue(item?.status === 'running' && item.lease === body.lease && item.expires > timestamp(), 'Encargo vencido.', 409)
      const applying={...item,status:'applying',model:body.model}
      requireValue(await db.change(owner,'chat',item,applying),'Resultado en curso.',409)
      let routed
      if (body.interpretation) {
        try {
          routed=await interpret(db,env,item,body.interpretation)
          await db.put(owner,'route_audit',{id:item.id,intent:body.interpretation.action,
            tool:routed?.tool??null,state:routed?.state??'unresolved',recovered:routed?.recovered??null,at:timestamp()})
        }
        catch {routed={tool:'interpretation',state:'pending_check',answer:'No pude confirmar el resultado del pedido. Revisá el panel antes de repetirlo.'}}
      }
      if (item.researchEvidence&&body.researchAnalysis) {
        const summary=verifiedAnalysis(body.researchAnalysis,item.researchEvidence)
        routed={tool:'research_summary',state:summary?'done':'no_summary',answer:summary||
          'No pude preparar una síntesis con referencias comprobables. Las fuentes originales siguen en el informe.'}
      }
      const answer = routed?.answer || str(body.answer, 3800) ||
        (body.interpretation?'No pude identificar una acción permitida en ese pedido. ¿Me lo podés reformular?':'')
      const next = {...applying, status: answer ? 'done' : 'pending', answer, lease: null,
        ...(routed?{tool:routed.tool,toolState:routed.state}:{})}
      requireValue(await db.change(owner, 'chat', applying, next), 'Encargo reasignado.', 409)
      if (answer && item.chatId) {
        try { await privateReply(db,env,item.telegramEvent,item.chatId,answer,undefined,'answer'); await db.change(owner,'chat',next,{...next,telegramDelivery:'sent'}) }
        catch { await db.change(owner, 'chat', next, {...next, telegramDelivery: 'delivery_review'}) }
      }
      return {ok: true}
    }
  }
  if(path.startsWith('/api/delegated/'))return delegatedRead(db,env,path.slice(15),request)
  requireValue(bearer(request, env.CLARA_OWNER_TOKEN), 'Ingresá el token del panel.', 401)
  if(path==='/api/integration-settings'&&['GET','POST'].includes(method)){
    requireValue(coreOnly&&typeof env.integrationSettings==='function','Configuración local no disponible.',403)
    return env.integrationSettings(method,body)
  }
  const repoSettings=path.match(/^\/api\/repo-settings\/([a-z0-9-]+)$/)
  if(repoSettings&&['GET','POST'].includes(method)){
    requireValue(coreOnly&&typeof env.repoSettings==='function','Configuración local no disponible.',403)
    requireValue((await db.get('workspaces','project',repoSettings[1]))?.state==='active','Proyecto no disponible.',404)
    return env.repoSettings(repoSettings[1],method,body)
  }
  const codeProject=path.match(/^\/api\/code-projects\/([a-z0-9-]+)$/)
  if(codeProject&&['GET','POST'].includes(method))return ownerCode(db,env,codeProject[1],method,body)
  const visualProject=path.match(/^\/api\/visual-projects\/([a-z0-9-]+)$/)
  if(visualProject&&['GET','POST'].includes(method))return projectVisual(db,env,visualProject[1],method,body)
  const mailProject=path.match(/^\/api\/mail-projects\/([a-z0-9-]+)$/)
  if(mailProject&&['GET','POST'].includes(method))return projectMail(db,env,mailProject[1],method,body)
  const researchProject=path.match(/^\/api\/research-projects\/([a-z0-9-]+)$/)
  if(researchProject&&['GET','POST'].includes(method))return projectResearch(db,env,researchProject[1],method,body)
  const previewProject=path.match(/^\/api\/calendar-preview\/([a-z0-9-]+)$/)
  if(previewProject&&method==='POST')return calendarPreview(db,env,previewProject[1],body)
  const calendarProject=path.match(/^\/api\/calendar-projects\/([a-z0-9-]+)$/)
  if(calendarProject&&method==='POST')return projectCalendar(db,env,calendarProject[1],body)
  if(path==='/api/telegram-projects'&&['GET','POST'].includes(method))return telegramProjects(db,env,method,body)
  if(path==='/api/profile-mode'&&method==='GET')return {coreOnly,...(env.CLARA_DEMO==='1'?{demo:true}:{}),...(codeEnabled(env)?{projectCode:true}:{}),...(projectTelegramEnabled(env)?{projectTelegram:true}:{}),...(projectCalendarEnabled(env)?{projectCalendar:true}:{}),...(projectMailEnabled(env)?{projectMail:true}:{}),...(projectResearchEnabled(env)?{projectResearch:true}:{}),...(visualEnabled(env)?{projectVisual:true}:{}),...(coreOnly&&env.CLARA_P02_FILES==='1'?{projectFiles:true}:{})}
  if(env.LOCAL_SIM==='1'&&path==='/api/resources/recover'&&method==='POST'){
    requireValue(body.stopConfirmed===true,'Confirmá que el consumidor anterior se detuvo.',409)
    if(coreOnly)requireValue(body.lane==='inference'&&body.consumer==='agent'&&Array.isArray(body.telemetry?.models)&&
      !body.telemetry.models.length,'Reserva incompatible con el perfil.',403)
    return {reservation:await reserveGPU(db,{...body,recover:true})}
  }
  if (env.LOCAL_SIM==='1'&&path==='/api/resources'&&method==='GET') return gpuStatus(db)
  if ((path==='/api/workspaces'||path.startsWith('/api/workspaces/'))&&['GET','POST'].includes(method)) return workspaceAPI(db,env,method,path.slice(15),body)
  if (path==='/api/workday'&&method==='GET') return {...await viewWorkday(db),publications:await db.list(owner,'publication')}
  if (path==='/api/workday'&&method==='POST') {
    if(body.action==='idea') return approveIdea(db,str(body.id,120),new Date(),null)
    if(body.action==='revise') return revise(db,str(body.id,180),str(body.notes),new Date(),null)
    if(body.action==='stage') return stagePublication(db,env,body)
    if(body.action==='publish') return approvePublication(db,env,str(body.id,120))
    requireValue(false,'Acción no disponible.')
  }
  if (path === '/api/personal' && method === 'GET') return {
    ...await personalContext(db), chats: (await db.list(owner, 'chat')).map(({lease, ...item}) => item),
    visual: (await db.list(owner,'visual')).map(({photo,lease,...job})=>job),
    reminders: await db.list(owner, 'reminder'), tasks: (await db.list(owner, 'task')).map(({lease,...item})=>item),
    agent: await db.get(owner, 'agent', 'windows')
  }
  if (path === '/api/calendar' && method === 'GET') return {companies:await planningBrands(db), rows:await agendaRows(db,{days:90})}
  if (path === '/api/calendar' && method === 'POST') {
    const row = body.done ? await completeAction(db,body.done) : await addAction(db,body)
    requireValue(row,'Elegí una empresa y cargá una fecha, hora y acción válidas.')
    return row
  }
  if (path === '/api/tasks' && method === 'POST') {
    const task = newTask(body.text, body.kind)
    requireValue(task, 'Elegí un tipo de encargo y completá la descripción.')
    return db.put(owner,'task',task)
  }
  if (path === '/api/profile' && method === 'POST') {
    const values = Object.fromEntries(Object.keys(profile).filter(key => !['id', 'name'].includes(key)).map(key => [key, str(body[key])]))
    requireValue(Object.values(values).every(Boolean), 'Completá todos los campos del perfil.')
    return db.put(owner, 'profile', {...values, id: 'clara', name: 'Clara'})
  }
  if (path === '/api/memory' && method === 'POST') {
    if (body.remove) {
      await db.remove(owner, 'memory', str(body.id, 150))
      return {ok: true}
    }
    const text = str(body.text)
    requireValue(text && ['preferencia', 'decisión', 'tema abierto'].includes(body.category), 'Ingresá texto y categoría.')
    return db.put(owner, 'memory', {id: str(body.id, 150) || newId(), category: body.category, text, updatedAt: timestamp()})
  }
  if (path === '/api/chat' && method === 'POST') {
    const text=str(body.text)
    requireValue(text,'Escribí un mensaje.')
    const id=newId()
    const context={key:'panel',id,chatId:null,sim:false,directOwner:true}
    if(analysisRequest(text)) {
      const evidence=await analysisEvidence(db,'panel')
      if(evidence) return enqueueChat(db,text,null,false,id,{routeKey:'panel',researchEvidence:evidence})
      return db.put(owner,'chat',{id,text,status:'done',answer:'Primero pedime una investigación. Después puedo resumir las fuentes.',createdAt:timestamp()})
    }
    const routed=await visualRoute(db,text,context)??await continueInterpretation(db,env,text,context)??await route(db,env,text,context)??await obviousRead(db,env,text,context)
    await recordClarification(db,context.key,text,routed)
    if (!routed) return enqueueChat(db,text,null,body.remember===true,id)
    await db.put(owner,'route_audit',{id,intent:routed.intent,tool:routed.tool,state:routed.state,recovered:routed.recovered??null,answer:routed.answer.slice(0,350),at:timestamp()})
    if (routed.tool==='google_calendar' && routed.state==='done' && env.CLARA_TELEGRAM_TOKEN && telegramDestination(env,env.CLARA_TELEGRAM_CHAT)) {
      try { await telegram(env,env.CLARA_TELEGRAM_CHAT,routed.answer) }
      catch { routed.answer += '\nTelegram no confirmó el aviso. El evento sí quedó creado.' }
    }
    return db.put(owner,'chat',{id,text:routed.tool==='google_calendar'?'Turno médico · solicitud':text,
      answer:routed.answer,status:'done',createdAt:timestamp(),tool:routed.tool,toolState:routed.state})
  }
  if (path === '/api/telegram-sim' && method === 'POST' && env.LOCAL_SIM === '1') return telegramUpdate(db, env, body, true)
  if (path === '/api/brands' && method === 'GET') {
    return brands(db, mode)
  }
  const [, , , brandId, section] = path.split('/')
  if (path.startsWith('/api/brand/') && brandId) {
    const saved = await db.get(mode, 'brand', brandId)
    const brand = saved ?? (mode === 'demo' ? initialBrands.find(item => item.id === brandId) : null)
    if (!section && method === 'POST') {
      requireValue(/^[a-z0-9-]{1,80}$/.test(brandId) && str(body.name) && Array.isArray(body.products) && Array.isArray(body.faq),
        'Completá la ficha con un identificador válido, productos y preguntas frecuentes.')
      const products = body.products.map(item => {
        requireValue(str(item.name) && (item.price === null || Number.isFinite(item.price) && item.price >= 0)
          && (item.stock === null || Number.isInteger(item.stock) && item.stock >= 0) && /^[A-Z]{3}$/.test(item.currency),
          'Revisá el nombre, precio, stock y moneda de cada producto. Usá null para datos pendientes.')
        return {id: str(item.id, 80) || newId(), name: str(item.name), price: item.price,
          stock: item.stock, currency: item.currency, eta: str(item.eta), stockCheckedAt:Number.isFinite(Date.parse(item.stockCheckedAt??''))?new Date(item.stockCheckedAt).toISOString():null}
      })
      const faq = body.faq.map(item => {
        requireValue(str(item.question) && str(item.answer), 'Cada FAQ necesita pregunta y respuesta.')
        return {question: str(item.question), answer: str(item.answer), auto: item.auto === true, product:str(item.product,80)}
      })
      return db.put(mode, 'brand', {id: brandId, name: str(body.name), audience: str(body.audience),
        tone: str(body.tone), policy: str(body.policy), products, faq,
        enabled: mode === 'real' && body.enabled === true, paused: body.paused !== false})
    }
    requireValue(brand, 'Empresa no encontrada.', 404)
    const scope = companyScope(mode, brandId)
    if (section === 'instagram' && mode === 'real') return instagramAction(db,env,brandId,method === 'POST' ? body : null)
    if (!section && method === 'GET' && mode === 'demo' && brandId === 'moonleaf') {
      for (const [id, conversation, text] of [
        ['demo-comentario', 'Comentario · Agenda 2027', '¿Cuánto cuesta la Agenda ilustrada Demo?'],
        ['demo-mensaje', 'Mensaje privado · Pedido 2027', 'Quiero una devolución del pedido #2027.']
      ]) {
        await db.create(scope, 'inbox', {id, conversation, text, createdAt: timestamp(), status:'pending',
          ...reply(brand, text, [], true, true)})
      }
    }
    if (!section && method === 'GET') return {brand, inbox: await db.list(scope, 'inbox'),
      pieces: await db.list(scope, 'piece'), metrics: await db.list(scope, 'metric')}
    if (section === 'inbox' && method === 'POST' && mode === 'demo') return inbound(db, scope, brand, body, true, env)
    if (section === 'draft' && method === 'POST') {
      const item = await db.get(scope, 'inbox', str(body.id, 150))
      requireValue(item?.status === 'pending' && (item.revision ?? 0) === Number(body.revision) && str(body.draft),
        'Revisá el borrador o recargá el caso.', 409)
      const next = {...item, draft: str(body.draft), revision: (item.revision ?? 0) + 1}
      requireValue(await db.change(scope, 'inbox', item, next), 'El caso cambió.', 409)
      return next
    }
    if (section === 'approve' && method === 'POST') return approve(db, env, mode, brandId, body.id, body.revision, 'panel')
    if (section === 'campaign' && method === 'POST') {
      requireValue(brandId === 'moonleaf', 'Esta plantilla corresponde a Moonleaf Studio.')
      const pieces = campaign(str(body.start, 10))
      for (const piece of pieces) await db.create(scope, 'piece', piece)
      return pieces
    }
    if (section === 'piece' && method === 'POST') {
      const id = str(body.id, 150) || newId()
      const existing = await db.get(scope, 'piece', id)
      const fields = Object.fromEntries(['title', 'format', 'goal', 'script', 'draft', 'metric', 'day'].map(key => [key, str(body[key])]))
      requireValue(Object.values(fields).every(Boolean) && /^\d{4}-\d{2}-\d{2}$/.test(fields.day), 'Completá fecha y campos de la pieza.')
      return db.put(scope, 'piece', {...existing, ...fields, id, tracking: existing?.tracking ?? id, status: 'draft'})
    }
    if (section === 'metric' && method === 'POST') {
      requireValue(await db.get(scope, 'piece', str(body.piece, 150)), 'La pieza no existe en esa empresa.')
      requireValue(['consulta', 'clic', 'venta'].includes(body.type) && str(body.source) && str(body.reference)
        && Number.isInteger(body.count) && body.count > 0, 'Completá métrica, cantidad, fuente y referencia de atribución.')
      const metric = {...body, id: JSON.stringify([body.piece, body.type, body.source, body.reference]), recordedAt: timestamp()}
      await db.create(scope, 'metric', metric)
      return db.get(scope, 'metric', metric.id)
    }
  }
  requireValue(false, 'Ruta no encontrada.', 404)
}
export default {
  async fetch(request, env) {
    if (!new URL(request.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(request)
    try { const result=await api(request,env); return result instanceof Response?result:json(result) }
    catch (error) {
      if (error instanceof SyntaxError) return json({error: 'JSON inválido.'}, 400)
      if (!error.status && !(error.message === 'Ingresá una fecha válida.')) console.error(error.name)
      return json({error: error.status || error.message === 'Ingresá una fecha válida.' ? error.message : 'Error interno.'},
        error.status ?? (error.message === 'Ingresá una fecha válida.' ? 400 : 500))
    }
  },
  async scheduled(event, env) { await tick(env,new Date(event.scheduledTime)) }
}
