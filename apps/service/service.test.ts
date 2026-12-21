import {operate,approveIdea,revise,viewWorkday} from './operations.ts'
import {stagePublication,approvePublication,processPublications} from './publication.ts'
import {pollTelegram} from './telegram-local.ts'
import {Store} from './store.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import worker, {tick} from './worker.ts'
import {sqlite} from './local.ts'

const telegram = (id, text) => ({update_id:id, message:{chat:{id:1,type:'private'},from:{id:1},text}})
function setup() {
  const env = {DB:sqlite(), LOCAL_SIM:'1', CLARA_OWNER_TOKEN:'owner', CLARA_AGENT_TOKEN:'agent',
    CLARA_TELEGRAM_SECRET:'secret', CLARA_TELEGRAM_USER:'123', CLARA_TELEGRAM_CHAT:'1', CLARA_CUSTOMER_SECRET:'channel'}
  const api = async (path, body, token = 'owner', headers = {}) => {
    const response = await worker.fetch(new Request('http://localhost/api/' + path, {method:body?'POST':'GET',
      headers:{Authorization:'Bearer '+token,...headers},body:body && JSON.stringify(body)}),env)
    const responseBody=await response.text()
    return {status:response.status, data:responseBody?JSON.parse(responseBody):null}
  }
  return {api,env}
}
test('memoria privada editable, hilo recuperado y aprobación por arrendamiento', async () => {
  const {api} = setup()
  assert.equal((await api('personal',null,'agent')).status,401)
  const {data: chat} = await api('chat',{text:'Estoy armando un programa de radio los domingos.',remember:true})
  const [{data: first},{data: second}] = await Promise.all([
    api('agent/claim',{ready:true},'agent'), api('agent/claim',{ready:true},'agent')
  ])
  const claims = [first,second].filter(value => value.job)
  assert.equal(claims.length,1)
  const [{job,context}] = claims
  assert.equal(job.id,chat.id)
  assert.equal(context.memories[0].text,chat.text)
  assert.equal((await api('agent/result',{id:job.id,lease:'erróneo',answer:'X'},'agent')).status,409)
  assert.equal((await api('agent/result',{id:job.id,lease:job.lease,answer:'Podemos armar el primer programa.'},'agent')).status,200)
  await api('memory',{id:chat.id,text:'Prefiero el programa los sábados.',category:'preferencia'})
  await api('chat',{text:'¿Qué había quedado pendiente?'})
  const {data: followup} = await api('agent/claim',{ready:true},'agent')
  assert.equal(followup.context.recent[0].text,chat.text)
  assert.match(followup.context.memories[0].text,/sábados/)
  await api('memory',{id:chat.id,remove:true})
  assert.deepEqual((await api('personal')).data.memories,[])
})
test('tono y catálogo por marca, historial de reclamos y aprobación exacta por Telegram', async () => {
  const {api} = setup()
  await api('memory',{text:'SECRETO PERSONAL',category:'preferencia'})
  const query = {conversation:'mismo-cliente',text:'¿Cuánto cuesta?'}
  const {data: moonleaf} = await api('brand/moonleaf/inbox',query)
  const {data: tinta} = await api('brand/tinta/inbox',query)
  assert.match(moonleaf.draft,/explorando.*Agenda ilustrada Demo.*17.300/)
  assert.match(tinta.draft,/cuento directo.*Taza azul Demo.*11.200/)
  assert.doesNotMatch(tinta.draft,/Agenda|SECRETO/)
  await api('brand/tinta/inbox',{...query,text:'Ya compré, pedido #751.'})
  const {data: claim} = await api('brand/tinta/inbox',{...query,text:'Esto es una vergüenza, quiero una devolución.'})
  assert.equal(claim.status,'pending')
  assert.match(claim.draft,/Entiendo.*Ya tenemos el número de pedido/)
  assert.equal((await api('brand/tinta/draft',{id:claim.id,revision:0,draft:'Estamos revisando tu devolución.'})).status,200)
  assert.equal((await api('brand/tinta/approve',{id:claim.id,revision:0})).status,409)
  assert.match((await api('telegram-sim',telegram(10,'/pendientes'))).data.answer,/Estamos revisando tu devolución/)
  assert.match((await api('telegram-sim',telegram(11,'/aprobar demo tinta '+claim.id+' 1'))).data.answer,/Aprobado/)
  const saved = (await api('brand/tinta')).data.inbox.find(item => item.id === claim.id)
  assert.equal(saved.approvedBy,'telegram')
  assert.equal(saved.outcome.simulated,true)
})
test('campaña semanal atribuible y sin duplicados',async () => {
  const {api} = setup()
  const {data: pieces} = await api('brand/moonleaf/campaign',{start:'2026-12-07'})
  assert.equal(pieces.length,4)
  assert.ok(pieces.some(piece => piece.format === 'YouTube'))
  assert.ok(pieces.some(piece => piece.format === 'Reel'))
  assert.equal(new Set(pieces.map(piece => piece.tracking)).size,4)
  for (const piece of pieces) assert.ok(piece.goal && piece.script && piece.draft && piece.metric && piece.utm)
  await api('brand/moonleaf/campaign',{start:'2026-12-07'})
  const {id:piece} = pieces[0]
  const metric = {piece,type:'consulta',count:1,source:'WhatsApp',reference:'prueba-001'}
  await api('brand/moonleaf/metric',metric)
  await api('brand/moonleaf/metric',metric)
  const {data} = await api('brand/moonleaf')
  assert.equal(data.pieces.length,4)
  assert.equal(data.metrics.length,1)
  assert.equal(data.metrics[0].source,'WhatsApp')
  assert.deepEqual((await api('brands?mode=real')).data,[])
})
test('Telegram sin PC, deduplicación y recordatorio procesado por el servicio', async () => {
  const {api,env} = setup()
  assert.equal((await api('telegram',telegram(1,'/hoy'))).status,403)
  assert.equal((await api('telegram',telegram(1,'/hoy'),'owner',{'X-Telegram-Bot-Api-Secret-Token':'secret'})).status,403)
  const reminder = telegram(20,'/recordar 2026-01-01 08:00 Revisar campañas')
  assert.match((await api('telegram-sim',reminder)).data.answer,/Agendado/)
  assert.equal((await api('telegram-sim',reminder)).data.duplicate,true)
  await tick(env)
  assert.equal((await api('personal')).data.reminders[0].status,'sent')
  assert.match((await api('telegram-sim',telegram(21,'¿Seguimos con lo del otro día?'))).data.answer,/retomo cuando la PC vuelva/)
  assert.match((await api('telegram-sim',telegram(22,'/encargo Preparar un guion'))).data.answer,/Guardé el encargo/)
  assert.match((await api('telegram-sim',telegram(23,'/estado 22'))).data.answer,/pendiente|pending/)
})
test('canal real usa autorización, pausa, deduplicación y comprobante', async (t) => {
  const {api,env} = setup()
  env.CLARA_CUSTOMER_SEND_URL = 'https://canal.example/send'
  env.CLARA_CUSTOMER_SEND_TOKEN = 'send'
  const sent = []
  t.mock.method(globalThis,'fetch',async (_url,options) => {
    sent.push(JSON.parse(options.body))
    return Response.json({messageId:'externo-11'})
  })
  const brand = {name:'Marca real',products:[],enabled:true,paused:true,
    faq:[{question:'¿Dónde están?',answer:'En Palermo.',auto:true},{question:'¿Qué horario?',answer:'De 10 a 18.',auto:false}]}
  await api('brand/real?mode=real',brand)
  const inbound = (id,text,key='channel') => api('customer',{id,text,company:'real',conversation:'c1'},key)
  assert.equal((await inbound('1','¿Dónde están?','owner')).status,403)
  assert.equal((await inbound('1','¿Dónde están?')).data.status,'pending')
  await api('brand/real?mode=real',{...brand,paused:false})
  assert.equal((await inbound('2','¿Qué horario?')).data.status,'pending')
  assert.equal((await inbound('3','Quiero una devolución')).data.status,'pending')
  const {data} = await inbound('4','¿Dónde están?')
  assert.equal(data.outcome.messageId,'externo-11')
  assert.equal((await inbound('4','¿Dónde están?')).data.status,'sent')
  assert.equal(sent.length,1)
  assert.match(sent[0].text,/Marca real.*Palermo/)
})

test('worker entrega artefactos con lease y pausa térmica', async () => {
  const {api} = setup()
  assert.equal((await api('tasks',{kind:'arbitrary',text:'test'})).status,400)
  const {data: task} = await api('tasks',{kind:'app',text:'Un contador sencillo'})
  assert.equal((await api('agent/task/claim',{},'owner')).status,403)
  const {data:{job}} = await api('agent/task/claim',{},'agent')
  assert.equal(job.id,task.id)
  assert.equal((await api('agent/task/claim',{},'agent')).data.job,null)
  assert.equal((await api('agent/task/result',{id:job.id,lease:'incorrecto',output:'hi'},'agent')).status,409)
  assert.equal((await api('agent/task/result',{id:job.id,lease:job.lease,output:'<!doctype html><html><body>Contador</body></html>'},'agent')).status,200)
  const {data:personal} = await api('personal')
  assert.equal(personal.tasks[0].artifact.filename,'index.html')
  assert.equal(personal.tasks[0].status,'done')
  await api('tasks',{kind:'video',text:'Presentación vertical'})
  const {data:{job:video}} = await api('agent/task/claim',{},'agent')
  assert.equal((await api('agent/task/result',{id:video.id,lease:video.lease,paused:true},'agent')).status,200)
  assert.equal((await api('agent/task/claim',{},'agent')).data.job,null)
})

test('Instagram exige aprobación y publica una sola vez con comprobante', async (t) => {
  const {api,env} = setup()
  Object.assign(env,{CLARA_INSTAGRAM_COMPANY:'marca',CLARA_INSTAGRAM_ACCOUNT:'124',CLARA_INSTAGRAM_VERSION:'v23.0',CLARA_INSTAGRAM_TOKEN:'mock'})
  await api('brand/marca?mode=real',{name:'Marca',products:[],faq:[]})
  const calls=[]
  t.mock.method(globalThis,'fetch',async (url,opts) => {
    calls.push([url,opts.method])
    if (url.endsWith('/media_publish')) return Response.json({id:'777'})
    if (url.endsWith('/media')) return Response.json({id:'213'})
    return Response.json({status_code:'FINISHED'})
  })
  const endpoint='brand/marca/instagram?mode=real'
  const {data: post} = await api(endpoint,{action:'draft',caption:'Prueba',format:'photo',url:'https://example.test/foto.jpg'})
  await tick(env)
  assert.equal(calls.length,0)
  assert.equal((await api(endpoint,{action:'approve',id:post.id})).data.status,'queued')
  assert.equal((await api(endpoint,{action:'approve',id:post.id})).status,409)
  await tick(env)
  await tick(env)
  await tick(env)
  assert.equal(calls.length,3)
  assert.equal((await api(endpoint)).data.posts[0].mediaId,'777')
})

test('Telegram local filtra remitentes y conserva el desplazamiento', async(t) => {
  const {env}=setup()
  env.CLARA_TELEGRAM_TOKEN='12345:test'
  const controller=new AbortController()
  let requests=0
  const seen=[]
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    requests++
    if(requests===1) {
      assert.equal(JSON.parse(options.body).offset,0)
      return Response.json({ok:true,result:[telegram(71,'/hoy'),{
        ...telegram(72,'/hoy'),message:{...telegram(72,'/hoy').message,from:{id:123}}
      }]})
    }
    assert.equal(JSON.parse(options.body).offset,73)
    controller.abort()
    return Response.json({ok:true,result:[]})
  })
  await pollTelegram(env,async(_db,_env,update)=>seen.push(update.update_id),controller.signal)
  assert.deepEqual(seen,[72])
  assert.equal((await new Store(env.DB).get('owner','telegram_offset','poll-12345')).offset,73)
})

test('Telegram y el panel comparten empresas, acciones e ideas',async()=>{
  const {api}=setup()
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date())
  const send=(id,text)=>api('telegram-sim',telegram(id,text))
  assert.match((await send(80,'/negocios')).data.answer,/viaje|Northstar Goods/)
  assert.match((await send(81,'/negocio feria Feria de Juli')).data.answer,/quedó registrado/)
  assert.match((await send(82,'/agendar feria '+date+' 10:30 Preparar la feria')).data.answer,/Agendado/)
  assert.equal((await send(82,'/agendar feria '+date+' 10:30 Preparar la feria')).data.duplicate,true)
  assert.equal((await api('calendar')).data.rows.length,1)
  assert.match((await send(83,'/agenda feria 7')).data.answer,/Preparar la feria/)
  assert.match((await send(84,'/ideas feria vender agendas')).data.answer,/Feria de Juli.*vender agendas/)
  assert.match((await send(85,'/hecho tg-82')).data.answer,/Marcado como hecho/)
  assert.equal((await api('calendar')).data.rows[0].status,'done')
  assert.match((await send(86,'/campana moonleaf '+date)).data.answer,/4 borradores/)
  assert.equal((await api('brand/moonleaf')).data.pieces.length,4)
  assert.equal((await api('calendar')).data.rows.length,5)
  assert.equal((await api('calendar',{company:'tinta',day:'2026-02-31',time:'10:00',title:'Error'})).status,400)
})

test('turno acordado pregunta solo la hora, deduplica y confirma tras el proveedor',async(t)=>{
  const {api,env}=setup()
  const first=await api('chat',{text:'Guardame un turno médico el 2027-01-12'})
  assert.match(first.data.answer,/A qué hora/)
  assert.equal(first.data.toolState,'needs_time')
  const second=await api('chat',{text:'a las 15, avisame 2 horas antes'})
  assert.equal(second.data.toolState,'pending_connection')
  assert.match(second.data.answer,/console.cloud.google.com\/auth\/clients/)
  Object.assign(env,{CLARA_GOOGLE_CLIENT_ID:'client',CLARA_GOOGLE_CLIENT_SECRET:'secret',CLARA_GOOGLE_REFRESH_TOKEN:'refresh',CLARA_GOOGLE_CALENDAR_ID:'primary'})
  let event
  let insertions=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('/token')) return Response.json({access_token:'test'})
    if(options.method==='POST') {
      const payload=JSON.parse(options.body)
      if(event) {
        assert.equal(payload.id,event.id)
        return Response.json({}, {status:409})
      }
      insertions++
      event={...payload,htmlLink:'https://calendar.google.com/calendar/event?eid=fixture'}
      return Response.json(event)
    }
    assert.ok(url.endsWith('/'+event.id))
    return Response.json(event)
  })
  const third=await api('chat',{text:'/calendar-reintentar'})
  assert.equal(third.data.toolState,'done')
  assert.match(third.data.answer,/15:00.*120 min/)
  assert.deepEqual(event.start,{dateTime:'2027-01-12T15:00:00-03:00',timeZone:'America/Argentina/Buenos_Aires'})
  assert.equal(event.visibility,'private')
  assert.equal(event.summary,'Turno médico')
  assert.equal(event.description,undefined)
  assert.equal((await api('chat',{text:'Agendame el turno médico el 12/01/2027 a las 15'})).data.toolState,'done')
  assert.equal(insertions,1)
  assert.match((await api('chat',{text:'Sacame un turno médico'})).data.answer,/turno nuevo/)
})
test('bloquea otros chats, usuarios, grupos, botones y adjuntos',async (t)=>{
  const {api,env}=setup()
  const sent=[]
  env.CLARA_TELEGRAM_TOKEN='fake'
  t.mock.method(globalThis,'fetch',async(_url,opts)=>{
    sent.push(JSON.parse(opts.body))
    return Response.json({ok:true,result:{message_id:33}})
  })
  const webhook=(body)=>api('telegram',body,'owner',{'X-Telegram-Bot-Api-Secret-Token':'secret'})
  const sample={chat:{type:'private',id:1},from:{id:123},text:'/ayuda'}
  for (const [i,value] of [[0,{...sample,chat:{type:'private',id:2}}],[1,{...sample,chat:{type:'group',id:1}}],
      [2,{...sample,from:{id:222}}],[3,{...sample,text:undefined,document:{file_id:'x'}}]]) {
    assert.equal((await webhook({update_id:i,message:value})).status,403)
  }
  assert.equal((await webhook({update_id:7,callback_query:{message:sample}})).status,403)
  delete env.CLARA_TELEGRAM_CHAT
  assert.equal((await webhook({update_id:8,message:sample})).status,403)
  env.CLARA_TELEGRAM_CHAT='1'
  assert.equal((await webhook({update_id:9,message:sample})).status,200)
  assert.equal(sent.length,1)
  assert.equal(sent[0].chat_id,1)
})
test('rutea propuesta y ejecución de campaña y encargo manual de Work',async()=>{
  const {api}=setup()
  const proposal=(await api('chat',{text:'¿Cómo podemos arrancar una campaña para Moonleaf Studio?'})).data
  assert.equal(proposal.toolState,'proposed')
  assert.match(proposal.answer,/Arrancaría por A.*demostración/)
  assert.match(proposal.answer,/Supuesto/)
  assert.equal((await api('chat',{text:'Dale, avanzá'})).data.toolState,'done')
  assert.equal((await api('brand/moonleaf')).data.pieces.length,4)
  assert.equal((await api('chat',{text:'Delegá en Work un análisis de la campaña'})).data.toolState,'manual')
  assert.equal((await api('personal')).data.tasks.at(-1).status,'manual')
})
test('un reel queda en cola sin PC y un fallo de Studio nunca figura como entrega',async()=>{
  const {api}=setup()
  const chat=await api('chat',{text:'Generame un reel de 30 segundos para Moonleaf Studio con audio'})
  assert.equal(chat.data.toolState,'queued')
  assert.equal((await api('agent/task/claim',{},'agent')).data.job,null)
  const {data:{job}}=await api('agent/studio/claim',{},'agent')
  assert.equal(job.config.seconds,30)
  assert.equal(job.config.audio,true)
  assert.equal((await api('agent/studio/update',{id:job.id,lease:job.lease,checkpoint:'submitting'},'agent')).status,200)
  assert.equal((await api('agent/studio/update',{id:job.id,lease:job.lease,phase:'failed',error:'Falló Studio'},'agent')).status,200)
  const saved=(await api('personal')).data.tasks.at(-1)
  assert.equal(saved.phase,'failed')
  assert.equal(saved.telegramMessageId,undefined)
})

test('investiga tendencias con fuentes separadas y evita presentar búsquedas como Reels virales',async(t)=>{
  const {api}=setup()
  let count=0
  t.mock.method(globalThis,'fetch',async(url)=>{
    count++
    if(url.includes('blog.youtube')) return new Response('<a href="/culture-and-trends/microdramas/">How Shorts creators build microdramas</a>')
    return new Response('<rss><channel><item><title>Cambio de calendario</title></item></channel></rss>')
  })
  const {data: report}=await api('chat',{text:'Investigá qué videos están en tendencia para Moonleaf Studio'})
  assert.equal(report.tool,'trend_sources')
  assert.match(report.answer,/microdramas/)
  assert.match(report.answer,/Cambio de calendario/)
  assert.match(report.answer,/no verifican un ranking de Reels/)
  assert.equal((await api('chat',{text:'/tendencias moonleaf'})).data.answer,report.answer)
  assert.equal(count,2)
})

test('solo el chat privado autorizado puede vincular una foto con una empresa',async(t)=>{
  const {api,env}=setup()
  env.CLARA_TELEGRAM_TOKEN='dummy'
  t.mock.method(globalThis,'fetch',async()=>Response.json({ok:true,result:{message_id:1}}))
  const webhook=(body)=>api('telegram',body,'owner',{'X-Telegram-Bot-Api-Secret-Token':'secret'})
  const message={chat:{type:'private',id:1},from:{id:123},photo:[{file_id:'file-abcabc12345',file_size:1024}],caption:'/referencia moonleaf'}
  assert.equal((await webhook({update_id:90,message:{...message,from:{id:333}}})).status,403)
  assert.match((await webhook({update_id:91,message})).data.answer,/Guardé la foto/)
  await api('chat',{text:'Generame un reel de 15 segundos para moonleaf mostrando la agenda en un escritorio'})
  const {data:{job}}=await api('agent/studio/claim',{},'agent')
  assert.equal(job.config.referenceFile,'file-abcabc12345')
  assert.equal(job.config.direction,'la agenda en un escritorio')
  assert.equal(job.config.audio,true)
})

test('jornada sin duplicados, pedido idempotente y cierre sin PC',async()=>{
  const {api,env}=setup()
  Object.assign(env,{CLARA_OPERATIONS_ENABLED:'1',CLARA_STORE_EVENT_SECRET:'store'})
  const db=new Store(env.DB)
  const start=new Date('2026-12-08T12:30:00Z')
  await db.put('owner','agent',{id:'windows',connectedAt:start.toISOString()})
  const delivered=[]
  const sound=async text=>{delivered.push(text);return {messageId:delivered.length}}
  const report=async()=> 'Señal editorial verificada\nhttps://blog.youtube/culture-and-trends/'
  await operate(db,env,start,sound,report)
  await operate(db,env,start,sound,report)
  assert.equal(delivered.length,1)
  assert.equal((await viewWorkday(db,start)).ideas.length,6)
  const order={company:'moonleaf',source:'tienda',orderId:'pedido-1',totalMinor:19900,currency:'ARS',status:'paid'}
  assert.equal((await api('store/order',order,'owner')).status,403)
  assert.equal((await api('store/order',order,'store')).data.created,true)
  assert.equal((await api('store/order',order,'store')).data.created,false)
  if ((await db.list('owner','sale'))[0].day!=='2026-12-08') await db.put('owner','sale',{...(await db.list('owner','sale'))[0],day:'2026-12-08'})
  await operate(db,env,start,sound,report)
  await operate(db,env,start,sound,report)
  assert.equal(delivered.length,2)
  assert.match(delivered[1],/pedido-1/)
  await operate(db,env,new Date('2026-12-08T23:00:00Z'),sound,report)
  await operate(db,env,new Date('2026-12-08T23:00:12Z'),sound,report)
  assert.equal(delivered.length,3)
  assert.match(delivered[2],/Cierre.*2026-12-08/)
  assert.equal((await viewWorkday(db,start)).day.state,'closed')
})
test('aprobación de idea, corrección y publicación versionada en proveedor simulado',async(t)=>{
  const {env}=setup()
  const db=new Store(env.DB)
  const time=new Date('2026-12-08T12:00:00Z')
  await db.put('owner','idea',{id:'2026-12-08:moonleaf',company:'moonleaf',brand:'Moonleaf Studio',kind:'studio-video',
    title:'Agenda lunar',action:'Mostrar la agenda',goal:'Consultas',metric:'Consultas con AGENDA',status:'proposed'})
  const first=await approveIdea(db,'2026-12-08:moonleaf',time,'1')
  assert.equal(first.phase,'queued')
  assert.equal((await approveIdea(db,'2026-12-08:moonleaf',time,'1')).id,first.id)
  await db.put('owner','task',{...first,status:'done',phase:'delivered',telegramMessageId:17,sha256:'a'.repeat(64)})
  Object.assign(env,{CLARA_PUBLISH_INSTAGRAM:'moonleaf:destino',CLARA_PUBLICATION_ADAPTER_URL:'https://example.test/publish',CLARA_PUBLICATION_ADAPTER_TOKEN:'mock'})
  const meta={channel:'instagram',hash:'a'.repeat(64),url:'https://assets.example/a.mp4',caption:'Borrador'}
  const draft=await stagePublication(db,env,{...meta,taskId:first.id},time)
  const calls=[]
  t.mock.method(globalThis,'fetch',async(_url,options)=>{
    const body=JSON.parse(options.body);calls.push(body.action)
    return Response.json({state:body.action==='publish'?'processing':'published',id:'post-1',
      sha256:body.asset.sha256,account:'destino',url:'https://instagram.example/p/abc'})
  })
  await processPublications(db,env,time,async()=>{})
  assert.deepEqual(calls,[])
  const second=await revise(db,first.id,'Menos texto, misma referencia',time,'1')
  assert.equal(second.version,2)
  assert.match((await approvePublication(db,env,draft.id,time)).error,/versión más nueva/)
  await db.put('owner','task',{...second,status:'done',phase:'delivered',telegramMessageId:18,sha256:'b'.repeat(64)})
  const next=await stagePublication(db,env,{...meta,hash:'b'.repeat(64),taskId:second.id},time)
  assert.equal((await approvePublication(db,env,next.id,time)).status,'queued')
  await processPublications(db,env,time,async()=>{})
  await processPublications(db,env,time,async()=>{})
  assert.deepEqual(calls,['publish','status'])
  assert.equal((await db.get('owner','publication',next.id)).status,'published')
  assert.equal((await db.get('owner','task',first.id)).telegramMessageId,17)
})
test('entrega de ebook en PDF al chat privado autorizado',async(t)=>{
  const {api,env}=setup()
  env.CLARA_TELEGRAM_TOKEN='dummy'
  const db=new Store(env.DB)
  await db.put('owner','task',{id:'ebook-draft',kind:'ebook',status:'pending',text:'Recetario breve',chatId:'1'})
  const {data:{job}}=await api('agent/task/claim',{},'agent')
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.match(url,/sendDocument$/)
    assert.equal(options.body.get('chat_id'),'1')
    assert.match(await options.body.get('document').text(),/^%PDF-1.4/)
    return Response.json({ok:true,result:{chat:{id:1},message_id:76}})
  })
  assert.equal((await api('agent/task/result',{id:job.id,lease:job.lease,output:'Prólogo\nCómo armar tu menú.\nSiguiente paso.'},'agent')).status,200)
  assert.equal((await db.get('owner','task',job.id)).telegramMessageId,76)
})

test('WhatsApp valida firma y limita el envío automático a una PC conectada',async(t)=>{
  const {env,api}=setup()
  Object.assign(env,{CLARA_META_APP_SECRET:'un-secreto',CLARA_WA_PHONE_ID:'1234567',CLARA_WA_COMPANY:'mi-tienda',CLARA_WA_TOKEN:'mock',CLARA_META_VERSION:'v26.0'})
  await api('brand/mi-tienda?mode=real',{name:'Mi tienda',products:[],enabled:true,paused:false,faq:[{question:'¿Abren el lunes?',answer:'Sí, desde las nueve.',auto:true}]})
  const db=new Store(env.DB)
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push({url,data:JSON.parse(options.body)})
    return Response.json({messages:[{id:'meta-fixture'}]})
  })
  const signed=async id=>{
    const payload={object:'whatsapp_business_account',entry:[{changes:[{value:{metadata:{phone_number_id:'1234567'},messages:[
      {id,from:'7777777',type:'text',text:{body:'¿Abren el lunes?'}}]}}]}]}
    const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.CLARA_META_APP_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign'])
    const digest=new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(JSON.stringify(payload))))
    return api('meta/webhook',payload,'owner',{'X-Hub-Signature-256':'sha256='+Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')})
  }
  assert.equal((await api('meta/webhook',{entry:[]})).status,403)
  await signed('fixture-off')
  assert.equal(calls.length,0)
  await db.put('owner','agent',{id:'windows',connectedAt:new Date().toISOString()})
  await signed('fixture-on')
  assert.equal(calls.length,1)
  assert.match(calls[0].data.text.body,/Clara.*nueve/)
})
test('después del cierre, Studio conserva el render activo y deja el próximo en cola',async()=>{
  const {env}=setup()
  const db=new Store(env.DB)
  const {claimStudio}=await import('./studio-jobs.ts')
  await db.put('owner','task',{id:'next',kind:'studio-video',phase:'queued',status:'pending'})
  assert.equal(await claimStudio(db,false),null)
  await db.put('owner','task',{id:'active',kind:'studio-video',phase:'rendering',status:'pending'})
  assert.equal((await claimStudio(db,false)).id,'active')
  assert.equal((await db.get('owner','task','next')).phase,'queued')
})

test('reconoce el pedido exacto agendarme con a laas y mantiene reservar separado',async(t)=>{
  const {env}=setup()
  const {calendarIntent}=await import('./google-calendar.ts')
  const db=new Store(env.DB)
  const ctx={key:'telegram-fixture',sim:false,now:new Date('2026-12-08T16:00:00Z')}
  Object.assign(env,{CLARA_GOOGLE_CLIENT_ID:'client',CLARA_GOOGLE_CLIENT_SECRET:'secret',CLARA_GOOGLE_REFRESH_TOKEN:'refresh',CLARA_GOOGLE_CALENDAR_ID:'primary'})
  const fetched=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('/token')) return Response.json({access_token:'fixture'})
    const payload=JSON.parse(options.body)
    fetched.push(payload)
    return Response.json({...payload,htmlLink:'https://calendar.google.com/calendar/event?eid=fixture'})
  })
  const result=await calendarIntent(db,env,'Clara Podrias agendarme un turno medico para hoy a laas 18:45?',ctx)
  assert.equal(result.state,'done')
  assert.equal(result.tool,'google_calendar')
  assert.equal(fetched[0].start.dateTime,'2026-12-08T18:45:00-03:00')
  assert.match((await calendarIntent(db,env,'¿Podrías reservarme un turno médico?',ctx)).answer,/turno nuevo/)
  const next=await calendarIntent(db,env,'¿Podrías agendarme el turno médico mañana a laas 8?',ctx)
  assert.equal(next.state,'done')
  assert.equal(fetched[1].start.dateTime,'2026-12-09T08:00:00-03:00')
})

test('una paráfrasis sin comando deriva en Calendar con un comprobante confirmado',async(t)=>{
  const {api,env}=setup()
  Object.assign(env,{CLARA_GOOGLE_CLIENT_ID:'client',CLARA_GOOGLE_CLIENT_SECRET:'secret',CLARA_GOOGLE_REFRESH_TOKEN:'refresh',CLARA_GOOGLE_CALENDAR_ID:'primary'})
  const parts=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('/token')) return Response.json({access_token:'test'})
    const event=JSON.parse(options.body)
    parts.push(event)
    return Response.json({...event,htmlLink:'https://calendar.google.com/calendar/event?eid=intent'})
  })
  const text='¿Me hacés el favor de poner en mi calendario la cita médica de mañana a las 09:30?'
  assert.equal((await api('chat',{text})).data.status,'pending')
  const {data:{job,interpretation}}=await api('agent/claim',{ready:true},'agent')
  assert.equal(job.text,text)
  assert.ok(interpretation.actions.includes('calendar'))
  await api('agent/result',{id:job.id,lease:job.lease,interpretation:{action:'calendar'}},'agent')
  const final=(await api('personal')).data.chats[0]
  assert.equal(final.tool,'google_calendar')
  assert.equal(final.toolState,'done')
  assert.match(final.answer,/Google Calendar confirmó.*09:30/)
  assert.equal(parts.length,1)
})
test('la interpretación no puede publicar ni agendar una pregunta hipotética',async()=>{
  const {api,env}=setup()
  const db=new Store(env.DB)
  await api('chat',{text:'¿Qué pasaría si pudieras agregar el turno médico del viernes a las 15?'})
  let {data:{job}}=await api('agent/claim',{ready:true},'agent')
  await api('agent/result',{id:job.id,lease:job.lease,interpretation:{action:'calendar'}},'agent')
  assert.equal((await db.list('owner','calendar_request')).length,0)
  await api('chat',{text:'Me gustaría que mandes ese reel a la cuenta de Instagram.'})
  ;({data:{job}}=await api('agent/claim',{ready:true},'agent'))
  await api('agent/result',{id:job.id,lease:job.lease,interpretation:{action:'publication',target:'cualquier-cuenta'}},'agent')
  assert.equal((await db.list('owner','publication')).length,0)
  assert.match((await api('personal')).data.chats.at(-1).answer,/versión y su destino/)
})
test('Clara retoma el reel al recibir solo la empresa y conserva duración y modalidad',async()=>{
  const {api,env}=setup()
  const db=new Store(env.DB)
  assert.equal((await api('chat',{text:'Generame un reel de 15 segundos sin voz, solo panel.'})).data.toolState,'needs_company')
  const result=(await api('chat',{text:'Para Moonleaf.'})).data
  assert.equal(result.toolState,'queued')
  const task=(await db.list('owner','task'))[0]
  assert.equal(task.config.seconds,15)
  assert.equal(task.config.audio,false)
  assert.equal(task.chatId,null)
})
test('la clasificación de solo lectura consulta ventas registradas sin alterar datos',async()=>{
  const {api}=setup()
  const direct=await api('chat',{text:'¿Entró algo de plata por Moonleaf Studio?'})
  assert.equal(direct.data.tool,'sales')
  assert.match((await api('personal')).data.chats.at(-1).answer,/no hay ventas registradas.*Moonleaf Studio/)
})

test('si la frase escrita es ambigua, una respuesta breve permite continuar',async()=>{
  const {api,env}=setup()
  const db=new Store(env.DB)
  await api('chat',{text:'El recetario como ebook me vendría de diez.'})
  const {data:{job}}=await api('agent/claim',{ready:true},'agent')
  await api('agent/result',{id:job.id,lease:job.lease,interpretation:{action:'ebook'}},'agent')
  assert.equal((await db.list('owner','task')).length,0)
  assert.match((await api('personal')).data.chats.at(-1).answer,/Avanzo/)
  const response=await api('chat',{text:'Sí, hacelo'})
  assert.equal(response.data.toolState,'queued')
  assert.equal((await db.list('owner','task')).at(-1).kind,'ebook')
})

test('busca en internet con fuentes, fecha y caché, sin enviar datos privados sin relación',async(t)=>{
  const {api}=setup()
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url)=>{
    calls.push(url)
    if(url.includes('wikipedia.org')) return Response.json({pages:[{
      key:'Audio_digital',title:'Audio digital',excerpt:'El <span>audio digital</span> representa sonido mediante muestras.'
    }]})
    return new Response('<rss><channel><item><title>Una noticia sobre audio digital - Medio Prueba</title>'+
      '<pubDate>'+new Date().toUTCString()+'</pubDate><source>Medio Prueba</source>'+
      '<link>https://news.google.com/rss/articles/ejemplo</link></item><item><title>Una noticia de fútbol</title><pubDate>'+new Date().toUTCString()+'</pubDate><link>https://news.google.com/rss/articles/irrelevante</link></item></channel></rss>')
  })
  const {data:report}=await api('chat',{text:'¿Podrías investigar en internet sobre audio digital?'})
  assert.equal(report.tool,'web_research')
  assert.match(report.answer,/Consultado el/)
  assert.match(report.answer,/representa sonido/)
  assert.match(report.answer,/titular indexado/)
  assert.doesNotMatch(report.answer,/noticia de fútbol/)
  assert.match(report.answer,/https:\/\/es.wikipedia.org\/wiki\/Audio_digital/)
  assert.equal((await api('chat',{text:'/investigar audio digital'})).data.answer,report.answer)
  assert.equal(calls.length,2)
  const queued=await api('chat',{text:'Resumí las fuentes'})
  assert.equal(queued.data.status,'pending')
  const {data:{job}}=await api('agent/claim',{ready:true},'agent')
  assert.equal(job.researchEvidence.sources.length,2)
  await api('agent/result',{id:job.id,lease:job.lease,researchAnalysis:{points:[
    {text:'El audio digital registra muestras de sonido.',refs:[1]},
    {text:'Un resultado imposible de rastrear.',refs:[98]}
  ]}},'agent')
  const summary=(await api('personal')).data.chats.at(-1)
  assert.equal(summary.tool,'research_summary')
  assert.match(summary.answer,/muestras de sonido.*\[1\]/)
  assert.doesNotMatch(summary.answer,/imposible/)
})
test('si fallan todas las fuentes se informa el bloqueo sin inventar resultados',async(t)=>{
  const {api}=setup()
  t.mock.method(globalThis,'fetch',async()=>new Response('',{status:503}))
  const {data}=await api('chat',{text:'/investigar costos de exportación'})
  assert.equal(data.toolState,'no_sources')
  assert.match(data.answer,/No encontré fuentes verificables/)
})

test('encola generación y edición en Studio y exige una referencia real para editar',async()=>{
  const {api,env}=setup()
  const db=new Store(env.DB)
  const plain=await api('chat',{text:'Creame una imagen vertical de una taza sobre madera'})
  assert.equal(plain.data.tool,'studio_image')
  assert.equal(plain.data.toolState,'queued')
  const pending=await api('chat',{text:'Editá esta foto y cambiale el fondo a blanco'})
  assert.equal(pending.data.toolState,'needs_reference')
  await db.put('owner','image_input',{id:'panel',fileId:'telegram-foto-fixture'})
  const edited=await api('chat',{text:'Editá esta foto y cambiale el fondo a blanco'})
  assert.equal(edited.data.toolState,'queued')
  const tasks=await db.list('owner','task')
  assert.equal(tasks[0].config.format,'vertical')
  assert.equal(tasks[0].config.referenceFile,undefined)
  assert.equal(tasks[1].config.format,'original')
  assert.equal(tasks[1].config.referenceFile,'telegram-foto-fixture')
  assert.equal((await api('agent/task/claim',{},'agent')).data.job,null)
})
test('acepta una imagen con cambios en el pie solo desde el chat privado autorizado',async(t)=>{
  const {api,env}=setup()
  const db=new Store(env.DB)
  env.CLARA_TELEGRAM_TOKEN='dummy'
  t.mock.method(globalThis,'fetch',async()=>Response.json({ok:true,result:{message_id:88}}))
  const webhook=(update)=>api('telegram',update,'owner',{'X-Telegram-Bot-Api-Secret-Token':'secret'})
  const photo={chat:{type:'private',id:1},from:{id:123},photo:[{file_id:'telegram-foto-fixture',file_size:300}],
    caption:'Cambiale el fondo a blanco, conservá el producto'}
  assert.equal((await webhook({update_id:1,message:{...photo,chat:{type:'group',id:1}}})).status,403)
  assert.equal((await webhook({update_id:2,message:photo})).data.answer.includes('en cola'),true)
  const tasks=await db.list('owner','task')
  assert.equal(tasks.length,1)
  assert.equal(tasks[0].chatId,1)
  assert.equal(tasks[0].config.referenceFile,'telegram-foto-fixture')
})

test('visual conserva empresa, versión y enlace y separa publicar de mover el título', async () => {
  const {api}=setup()
  const initial=await api('chat',{text:'Clara, haceme una portada de tarot para Moonleaf Studio'})
  assert.equal(initial.data.tool,'canva_desktop')
  const {data:{job:parent}}=await api('agent/visual/claim',{},'agent')
  assert.equal(parent.company,'moonleaf')
  const edit='https://www.canva.com/design/DA123456/TOKEN/edit'
  const completed=await api('agent/visual/result',{id:parent.id,lease:parent.lease,state:'review',
    output:{edit,folder:parent.id},evidence:['Panel Texto','Exportación PNG']},'agent')
  assert.equal(completed.status,200)
  const next=await api('chat',{text:'Achicá el título y subilo un poco'})
  assert.equal(next.data.tool,'canva_desktop')
  const {data:{job}}=await api('agent/visual/claim',{},'agent')
  assert.equal(job.version,2)
  assert.equal(job.parent,parent.id)
  assert.equal(job.source.edit,edit)
  const publish=await api('chat',{text:'Publicá esta portada en Instagram'})
  assert.notEqual(publish.data.tool,'canva_desktop')
  const ideas=await api('chat',{text:'Dame ideas para una portada de tarot de Moonleaf Studio'})
  assert.notEqual(ideas.data.tool,'canva_desktop')
  assert.equal((await api('agent/visual/claim',{},'agent')).data.job,null)
})

test('Canva encarga 30 cm desde el Telegram privado sin acuse y exige un enlace editable', async () => {
  const {api,env}=setup()
  let sends=0
  const originalFetch=globalThis.fetch
  globalThis.fetch=async (input,options)=>{
    if(String(input).startsWith('https://api.telegram.org/')){sends++;throw new Error('No debe enviar acuse')}
    return originalFetch(input,options)
  }
  try {
    const text='Creame un diseño nuevo en Canva de 30 × 30 cm con un gato adentro. Pasame solo el link'
    const event=telegram(4387,text)
    event.message.from.id=123
    const {telegramUpdate}=await import('./worker.ts')
    const db=new Store(env.DB)
    const result=await telegramUpdate(db,env,event,false)
    assert.equal(result.silent,true)
    assert.equal(sends,0)
    const {data:{job}}=await api('agent/visual/claim',{},'agent')
    assert.deepEqual(job.custom,{width:30,height:30,subject:'gato',linkOnly:true})
    assert.equal(String(job.chatId),'1')
    const rejected=await api('agent/visual/result',{id:job.id,lease:job.lease,state:'review',
      output:{folder:job.id,edit:'https://www.canva.com/design/DAabc/cat/view'}},'agent')
    assert.equal(rejected.status,409)
    const valid=await api('agent/visual/result',{id:job.id,lease:job.lease,state:'review',
      output:{folder:job.id,edit:'https://www.canva.com/design/DAabc/cat/edit'}},'agent')
    assert.equal(valid.status,200)
    assert.equal((await telegramUpdate(db,env,event,false)).duplicate,true)
    assert.equal(sends,0)
  }finally{globalThis.fetch=originalFetch}
})

test('Canva es el destino del diseño medido en cm cuando el mensaje omite el nombre de la app', async () => {
  const {api}=setup()
  const {data:response}=await api('chat',{text:'creame un diseño de 30 × 30 cm con un gato'})
  assert.equal(response.tool,'canva_desktop')
  const {data:{job}}=await api('agent/visual/claim',{},'agent')
  assert.deepEqual(job.custom,{width:30,height:30,subject:'gato',linkOnly:true})
})

test('el reel de una foto prioriza empresa y producto y cambia solo el fondo al responder', async () => {
  const {api,env}=setup()
  const {productReel}=await import('./product-reel.ts')
  const db=new Store(env.DB)
  await db.put('owner','product_reference',{id:'viaje-vaso',studioId:'9'.repeat(32),color:'violeta',name:'Vaso térmico Demo violeta'})
  const ctx={key:'telegram-producto',id:'v1',sim:false}
  const first=await productReel(db,env,'Tenemos que vender estos vasos térmicos. Empecemos por Northstar Goods. Hay que generar un reel para publicar.',ctx,'file_sample')
  assert.equal(first.state,'queued')
  const original=await db.get('owner','task','reel-v1')
  assert.equal(original.config.brand,'Northstar Goods')
  assert.equal(original.config.referenceFile,'file_sample')
  const second=await productReel(db,env,'Dejá el vaso igual pero cambiá el fondo a uno más claro',{...ctx,id:'v2'})
  assert.equal(second.state,'queued')
  const changed=await db.get('owner','task','reel-v2')
  assert.equal(changed.parentId,original.id)
  assert.equal(changed.version,2)
  assert.deepEqual({...changed.config,background:original.config.background},original.config)
})

test('pedido ASMR de pan dulce conserva duración y configura susurro o silencio de voz', async () => {
  const {api,env}=setup()
  const {asmrVideo}=await import('./product-reel.ts')
  const db=new Store(env.DB)
  for(const [id,direction,whisper] of [['con','con una voz femenina argentina susurrando una frase corta',true],['sin','sin voz',false]]){
    const result=await asmrVideo(db,env,'Haceme un video vertical hiperrealista de 10 segundos de una persona preparando pan dulce en ASMR, '+direction,{key:'panel',id})
    assert.equal(result.state,'queued')
    const job=await db.get('owner','task','asmr-'+id)
    assert.equal(job.config.seconds,10)
    assert.equal(job.config.whisper,whisper)
  }
})

test('turno relativo con título exacto y aviso verbal conserva los datos al confirmar', async () => {
  const {env}=setup()
  const {calendarIntent}=await import('./google-calendar.ts')
  const db=new Store(env.DB)
  const context={key:'ajuste-calendario',now:new Date('2026-12-09T15:00:00Z'),sim:true}
  env.CLARA_CALENDAR_CONFIRM='1'
  const result=await calendarIntent(db,env,'Guardame el turno del viernes a las 15:30, que diga “Control odontológico” y avisame una hora antes',context)
  assert.equal(result.state,'needs_confirmation')
  const answer=await calendarIntent(db,env,'sí',context)
  assert.equal(answer.state,'pending_connection')
  const details=await db.get('owner','calendar_request',context.key)
  assert.equal(details.title,'Control odontológico')
  assert.equal(details.day,'2026-12-11')
  assert.equal(details.time,'15:30')
  assert.deepEqual(details.reminders,[60])
})
