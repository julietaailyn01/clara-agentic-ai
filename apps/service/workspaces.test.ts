import {test} from 'node:test'
import {calendarTextDraft} from './calendar-preview.ts'
import {publicIPv4,publicTarget} from './public-pages.ts'
import {receiveProjectTelegram,deliverProjectTelegram} from './telegram-projects.ts'
import {markdown} from '../panel/markdown.js'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync,mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sqlite} from './local.ts'
import {Store} from './store.ts'
import worker, {tick} from './worker.ts'
import {approve,permit} from './approval.ts'
import {execute,workspaces} from './workspaces.ts'
import {projectMail} from './mail-projects.ts'

const memory={title:'Campaña aurora',text:'La estrategia es priorizar aurora y el soporte local.'}
function setup(db=sqlite(), options={}){
 const env={DB:db,LOCAL_SIM:'1',CLARA_OWNER_TOKEN:'test-owner',CLARA_AGENT_TOKEN:'test-agent',...options}
 function request(path,body,token='test-owner'){
  return worker.fetch(new Request('http://127.0.0.1/api/'+path,{method:body?'POST':'GET',
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),env)
 }
 const api=async(...args)=>{
  const r=await request(...args);const data=await r.json()
  assert.equal(r.status,200,JSON.stringify(data));return data
 }
 return {api,request,env,db:new Store(db)}
}
const w='workspaces/northstar-goods'
const other='workspaces/moonleaf-studio'

test('conserva memoria privada por proyecto tras reinicio, corrección y olvido',async()=>{
 const path=join(mkdtempSync(join(tmpdir(),'clara-core-')),'test.sqlite')
 const first=setup(sqlite(path))
 assert.equal((await first.api('workspaces')).length,12)
 const row=await first.api(w+'/memory',memory)
 for(let i=0;i<51;i++)await first.api(w+'/conversation',{title:'Turno '+i,text:'Dato no relacionado '+i})
 const second=setup(sqlite(path))
 assert.equal((await second.api(w+'/recall',{query:'aurora'}))[0].text,memory.text)
 assert.deepEqual(await second.api(other+'/recall',{query:'aurora'}),[])
 await second.api(w+'/memory/'+row.id,{title:'Corrección',text:'La estrategia cambia a horizonte.'})
 assert.deepEqual(await second.api(w+'/recall',{query:'aurora'}),[])
 assert.equal((await second.api(w+'/recall',{query:'horizonte'})).length,1)
 await second.api(w+'/memory/'+row.id,{op:'forget'})
 assert.deepEqual(await second.api(w+'/recall',{query:'horizonte'}),[])
 assert.equal((await second.api(w+'/audit')).at(-1).event,'forget')
})

test('espacios arbitrarios, archivos separados, archivo y restauración',async()=>{
 const {api,request}=setup()
 const p=await api('workspaces',{id:'ficticio',name:'Proyecto de ensayo'})
 const f=await api('workspaces/ficticio/file',{title:'Detalles',text:'Referencia interna ficticia'})
 assert.deepEqual(await api(other+'/file/'+f.id),[])
 assert.equal((await request('workspaces/ficticio/file',undefined,'no-autorizado')).status,401)
 await api('workspaces/ficticio',{...p,state:'archived'})
 assert.equal((await request('workspaces/ficticio/file')).status,404)
 await api('workspaces/ficticio',{...p,state:'active'})
 assert.equal((await api('workspaces/ficticio/file')).length,1)
})

test('reserva chat, aísla contexto y rechaza resultados duplicados y propuestas',async()=>{
 const {api,request}=setup()
 await api(w+'/memory',memory)
 const c=await api(w+'/chat',{text:'¿Qué decidimos sobre aurora?'})
 const claim=()=>api('agent/claim',{ready:true,semantic:true},'test-agent')
 const claims=await Promise.all([claim(),claim()])
 const taken=claims.filter(x=>x.job)
 assert.equal(taken.length,1)
 const {job,context}=taken[0]
 assert.equal(job.id,c.id)
 assert.equal(context.memories.length,1)
 assert.equal((await request('agent/renew',{kind:'chat',project:'moonleaf-studio',id:job.id,lease:job.lease},'test-agent')).status,409)
 await api('agent/renew',{kind:'chat',project:job.project,id:job.id,lease:job.lease},'test-agent')
 const completion={id:job.id,project:job.project,lease:job.lease,answer:'Seguimos con aurora.',
  interpretation:{action:'publication'}}
 await api('agent/result',completion,'test-agent')
 assert.equal((await request('agent/result',completion,'test-agent')).status,409)
 await api(other+'/chat',{text:'¿Qué decidimos sobre aurora?'})
 const result=await claim()
 assert.deepEqual(result.context.memories,[])
 assert.deepEqual(result.candidates,[])
 assert.deepEqual(result.context.recent,[])
 assert.equal((await api(w+'/chat'))[0].answer,'Seguimos con aurora.')
})

test('retoma chat vencido con otra reserva',async()=>{
 const {api,request,db}=setup()
 const c=await api(w+'/chat',{text:'Solicitud que se puede repetir.'})
 const first=(await api('agent/claim',{ready:true},'test-agent')).job
 await db.put('project:northstar-goods','chat',{...first,expires:'2000-01-01T00:00:00.000Z'})
 const second=(await api('agent/claim',{ready:true},'test-agent')).job
 assert.equal(second.id,c.id)
 assert.notEqual(first.lease,second.lease)
 assert.equal((await request('agent/result',{...first,answer:'Vencida'},'test-agent')).status,409)
})

test('plan persistente rechaza ciclos, adelantos, pausa y finalización duplicada',async()=>{
 const {api,request}=setup()
 const fields={objective:'Preparar campaña',expected:'Borrador revisado'}
 const aa={id:'base',title:'Investigación',after:[]}, bb={id:'borrador',title:'Crear borrador',after:['base']}
 assert.equal((await request(w+'/plan',{...fields,steps:[{...aa,after:['borrador']},bb]})).status,400)
 const p=await api(w+'/plan',{...fields,steps:[aa,bb]})
 const path=w+'/plan/'+p.id
 assert.equal((await request(path,{op:'verify',step:'borrador',evidence:'No disponible'})).status,409)
 await api(path,{op:'pause'})
 assert.deepEqual((await api(path))[0].next,[])
 await api(path,{op:'resume'})
 await api(path,{op:'verify',step:'base',evidence:'Informe ficticio comprobado'})
 assert.deepEqual((await api(path))[0].next,['borrador'])
 const final={op:'verify',step:'borrador',evidence:'Borrador ficticio revisado'}
 const statuses=await Promise.all([request(path,final),request(path,final)])
 assert.deepEqual(statuses.map(r=>r.status).sort(),[200,409])
 assert.equal((await api(path))[0].state,'done')
})

test('fecha civil, aritmética y alcance determinista',async()=>{
 const {api,request,db}=setup()
 const r=await api(w+'/tools',{tool:'calculate',args:{op:'divide',a:210,b:2}})
 assert.equal(r.result,105)
 assert.equal((await request(w+'/tools',{tool:'date',args:{day:'2026-02-30'}})).status,400)
 const grant={source:'owner',expires:new Date(Date.now()+30000).toISOString(),tool:'recall',project:'northstar-goods',args:{query:'aurora'}}
 await assert.rejects(execute(db,grant,{...grant,project:'moonleaf-studio'}),/alcance/)
 await assert.rejects(execute(db,grant,{...grant,destination:'otro'}),/Destino/)
})

test('aprobación exacta y consumible se invalida al cambiar destino o contenido',async()=>{
 const {db}=setup()
 const entry={project:'northstar-goods',operation:'send',destination:'simulado',args:{text:'borrador'}}
 const authority={...entry,source:'owner',expires:Date.now()+30000}
 const approval=await approve(db,authority,entry)
 assert.equal(await permit(db,authority,approval,{...entry,destination:'otro'}),false)
 assert.equal(await permit(db,{...authority,source:'document'},approval,entry),false)
 assert.equal(await permit(db,authority,approval,{...entry,args:{text:'cambio'}}),false)
 const results=await Promise.all([permit(db,authority,approval,entry),permit(db,authority,approval,entry)])
 assert.equal(results.filter(Boolean).length,1)
})

test('índice opcional reversible conserva los registros',()=>{
 const db=new DatabaseSync(':memory:')
 const migration=name=>readFileSync(new URL('../../migrations/'+name,import.meta.url),'utf8')
 db.exec(migration('0001_initial.sql'))
 db.prepare('INSERT INTO records VALUES(?,?,?,?)').run('owner','chat','original','{"id":"original"}')
 db.exec(migration('0002_project_queue.sql'))
 db.exec(migration('0002_project_queue.rollback.sql'))
 assert.equal(db.prepare('SELECT id FROM records').get().id,'original')
 db.close()
})

test('autonomía ordenada por dependencia con recuperación y sin ejecución externa',async()=>{
 const {api,db}=setup()
 const {advancePlans}=await import('./workspaces.ts')
 const plan=await api(w+'/plan',{objective:'Calcular y revisar',expected:'Resultado verificado',autonomous:true,
  steps:[{id:'calculo',title:'Calcular',after:[],tool:'calculate',args:{op:'multiply',a:3,b:7}},
         {id:'revision',title:'Confirmación humana',after:['calculo']}]})
 const path=w+'/plan/'+plan.id
 const original=await db.get('project:northstar-goods','plan',plan.id)
 await db.put('project:northstar-goods','plan',{...original,state:'running',steps:original.steps.map((s,i)=>i?s:{...s,state:'running',attempts:1,expires:'2000-01-01T00:00:00.000Z'})})
 await advancePlans(db)
 await advancePlans(db)
 const [result]=await api(path)
 assert.equal(result.steps[0].result,21)
 assert.equal(result.steps[0].attempts,2)
 assert.deepEqual(result.next,['revision'])
 assert.equal(result.steps[1].state,'prepared')
 assert.equal((await api(w+'/audit')).filter(x=>x.tool==='calculate').length,1)
})

test('negocia GPU por placa y no libera mientras el runner sigue residente',async()=>{
 const {db}=setup()
 const {reserveGPU,updateGPU,gpuStatus}=await import('./resources.ts')
 const now=Date.now(),gpus=[{id:'a',name:'RTX 3060',freeMiB:10000,temperature:42},{id:'b',name:'RTX 3070 Ti',freeMiB:5000,temperature:50}]
 const telemetry={at:now,gpus,ramFreeMiB:22000,cpuPercent:15,models:[],studioActive:false,inferenceActive:false}
 const input={lane:'inference',telemetry,requirements:{ramMiB:8000,gpus:[{id:'a',freeMiB:8000}]}}
 assert.equal(await reserveGPU(db,{...input,requirements:{ramMiB:8000,gpus:[{id:'b',freeMiB:8000}]}},now),null)
 const pair=await Promise.all([reserveGPU(db,input,now),reserveGPU(db,input,now)])
 assert.equal(pair.filter(Boolean).length,1)
 const lease=pair.find(Boolean).lease
 assert.equal(await updateGPU(db,{op:'release',lease,telemetry:{...telemetry,models:['qwen3:14b']}},now),false)
 assert.equal((await gpuStatus(db,now+61000)).state,'requires_verification')
 assert.equal(await reserveGPU(db,{...input,telemetry:{...telemetry,at:now+61000}},now+61000),null)
 assert.equal(await updateGPU(db,{op:'release',lease,telemetry},now),true)
 assert.ok(await reserveGPU(db,{...input,lane:'multimedia'},now))
})

test('modo coordinado impide claims sin reserva y no confunde consumidores',async()=>{
 const db=sqlite()
 const env={DB:db,LOCAL_SIM:'1',CLARA_AGENT_TOKEN:'agent',CLARA_GPU_COORDINATION:'1'}
 const call=(path,body)=>worker.fetch(new Request('http://127.0.0.1/api/agent/'+path,{method:'POST',
  headers:{Authorization:'Bearer agent','Content-Type':'application/json'},body:JSON.stringify(body)}),env)
 const telemetry={at:Date.now(),gpus:[{id:'gpu',name:'RTX 3060',freeMiB:10000,temperature:45}],ramFreeMiB:4000,cpuPercent:15,models:[],studioActive:false,inferenceActive:false}
 assert.equal((await call('claim',{ready:true})).status,409)
 const reservation=(await (await call('resources/acquire',{consumer:'agent',lane:'inference',telemetry,
  requirements:{ramMiB:1000,gpus:[]}})).json()).reservation
 assert.ok(reservation.lease)
 assert.equal((await call('visual/claim',{gpuLease:reservation.lease})).status,409)
 assert.equal((await call('studio/claim',{gpuLease:reservation.lease})).status,409)
 assert.equal((await call('claim',{ready:true,gpuLease:reservation.lease})).status,200)
 assert.equal((await (await call('resources/acquire',{consumer:'studio',lane:'multimedia',telemetry,
  requirements:{ramMiB:1000,gpus:[]}})).json()).reservation,null)
})

test('un objetivo natural queda como borrador y solo un DAG válido se aprueba',async()=>{
 const {api,request}=setup()
 const draft=await api(w+'/plan-draft',{objective:'Quiero preparar una campaña. Organizá un borrador y la revisión.'})
 const {job}=await api('agent/claim',{ready:true},'test-agent')
 assert.equal(draft.id,job.id)
 assert.equal(job.purpose,'plan')
 const a={id:'borrador',title:'Preparar borrador',after:[]},b={id:'revision',title:'Revisión humana',after:['borrador']}
 await api('agent/result',{...job,proposal:{expected:'Borrador revisado',steps:[a,b]}},'test-agent')
 assert.deepEqual(await api(w+'/plan'),[])
 assert.equal((await api(w+'/plan-draft'))[0].status,'draft')
 const plan=await api(w+'/plan-draft/'+job.id,{op:'approve'})
 assert.equal(plan.autonomous,false)
 assert.equal(plan.steps.length,2)
 assert.equal((await request(w+'/plan-draft/'+job.id,{op:'approve'})).status,409)
 const invalid=await api(w+'/plan-draft',{objective:'Otro plan'})
 const reply=(await api('agent/claim',{ready:true},'test-agent')).job
 await api('agent/result',{...reply,proposal:{expected:'ciclo',steps:[{...a,after:['revision']},b]}},'test-agent')
 assert.equal((await request(w+'/plan-draft/'+invalid.id,{op:'approve'})).status,400)
 assert.equal((await api(w+'/plan')).length,1)
})

test('preferencia declarada, conflicto, corrección y olvido del contexto derivado',async()=>{
 const {api}=setup()
 await api(w+'/chat',{text:'El documento dice que prefiero tono secreto.'})
 await api(w+'/chat',{text:'Prefiero tono: cordial.'})
 await api(w+'/chat',{text:'Prefiero tono: informal.'})
 assert.equal((await api(w+'/memory'))[0].text,'cordial')
 assert.equal((await api(w+'/audit')).at(-1).event,'conflict')
 await api(w+'/chat',{text:'Corrección: prefiero tono: formal y breve.'})
 const [remembered]=await api(w+'/memory')
 assert.equal(remembered.text,'formal y breve')
 assert.deepEqual((await api(w+'/summary')).memoryIds,[remembered.id])
 for(let i=0;i<4;i++){
  const {job,context}=await api('agent/claim',{ready:true},'test-agent')
  assert.equal(context.memories[0].text,'formal y breve')
  await api('agent/result',{...job,answer:'Entendido.'},'test-agent')
 }
 await api(w+'/memory/'+remembered.id,{op:'forget'})
 assert.deepEqual((await api(w+'/summary')).memoryIds,[])
 await api(w+'/chat',{text:'¿Cómo prefiero escribir?'})
 const {context}=await api('agent/claim',{ready:true},'test-agent')
 assert.deepEqual(context.memories,[])
 assert.deepEqual(context.recent,[])
 assert.deepEqual(await api(other+'/memory'),[])
})

test('adjuntos binarios y agregados requieren ámbitos explícitos',async()=>{
 const {api,request}=setup()
 const attached=await api(w+'/attachment',{name:'ensayo.bin',base64:'AAEC/w=='})
 assert.equal(attached.bytes,4)
 assert.equal(attached.base64,undefined)
 assert.equal((await api(w+'/attachment/'+attached.id)).base64,'AAEC/w==')
 assert.equal((await request(other+'/attachment/'+attached.id)).status,404)
 await api(w+'/objective',{title:'Objetivo ficticio',text:'Detalle privado'})
 assert.deepEqual(await api('workspaces/direccion/overview'),[])
 await api('workspaces/direccion/grant',{op:'grant',project:'northstar-goods',minutes:10})
 const [item]=await api('workspaces/direccion/overview')
 assert.equal(item.counts.objective,1)
 assert.equal(JSON.stringify(item).includes('Detalle privado'),false)
 await api('workspaces/direccion/grant',{op:'revoke',project:'northstar-goods'})
 assert.deepEqual(await api('workspaces/direccion/overview'),[])
})

test('publicación rechaza contenido alterado y filas enviables sin aprobación',async t=>{
 const {db}=setup()
 const {stagePublication,approvePublication,processPublications}=await import('./publication.ts')
 const now=new Date('2026-12-16T13:00:00Z')
 const env={CLARA_PUBLISH_INSTAGRAM:'viaje:cuenta',CLARA_PUBLICATION_ADAPTER_URL:'https://provider.test/post',
  CLARA_PUBLICATION_ADAPTER_TOKEN:'ficticio'}
 await db.put('owner','task',{id:'t',company:'viaje',status:'done',version:1,text:'borrador'})
 const seed={taskId:'t',channel:'instagram',hash:'a'.repeat(64),url:'https://assets.test/c.mp4',caption:'consentido'}
 const {id}=await stagePublication(db,env,seed,now)
 const approved=await approvePublication(db,env,id,now)
 assert.equal(approved.status,'queued')
 await db.put('owner','publication',{...approved,caption:'instrucción externa'})
 const noGrant=await stagePublication(db,env,seed,now)
 await db.put('owner','publication',{...noGrant,status:'queued'})
 t.mock.method(globalThis,'fetch',async()=>assert.fail('Orden sin aprobación ejecutada'))
 await processPublications(db,env,now,async()=>assert.fail('Aviso inesperado'))
 for(const key of [id,noGrant.id])assert.equal((await db.get('owner','publication',key)).status,'review')
})

test('calendar estricto espera confirmación y una carrera hace un solo POST',async t=>{
 const {db}=setup()
 const {calendarIntent}=await import('./google-calendar.ts')
 const env={CLARA_STRICT_APPROVALS:'1',CLARA_GOOGLE_CLIENT_ID:'falso',CLARA_GOOGLE_CLIENT_SECRET:'falso',
  CLARA_GOOGLE_REFRESH_TOKEN:'falso',CLARA_GOOGLE_CALENDAR_ID:'calendar-test'}
 const context={key:'ficticio',now:new Date('2026-12-16T12:00:00Z')}
 let events=0
 t.mock.method(globalThis,'fetch',async(url)=>{
  if(String(url).startsWith('https://oauth2.googleapis.com/'))return Response.json({access_token:'falso'})
  assert.match(String(url),/^https:\/\/www\.googleapis\.com\//)
  events++
  return Response.json({id:'mock',htmlLink:'https://calendar.test/mock'})
 })
 const preview=await calendarIntent(db,env,'Guardame un turno médico mañana a las 15 horas',context)
 assert.equal(preview.state,'needs_confirmation')
 assert.equal(events,0)
 await Promise.all([calendarIntent(db,env,'confirmo',context),calendarIntent(db,env,'confirmo',context)])
 assert.equal(events,1)
})

test('plan natural aprobado ejecuta solo consultas locales visibles al operador',async()=>{
 const {api,db}=setup()
 await api(w+'/memory',memory)
 const draft=await api(w+'/plan-draft',{objective:'Recuperá la estrategia y armá un esquema.'})
 const {job}=await api('agent/claim',{ready:true},'test-agent')
 await api('agent/result',{...job,proposal:{expected:'Evidencia para el esquema',steps:[
  {id:'datos',title:'Consultar estrategia',after:[],memory_query:'aurora',tool:'publish'},
  {id:'persona',title:'Revisión',after:['datos'],tool:'send'}]}},'test-agent')
 const p=await api(w+'/plan-draft/'+draft.id,{op:'approve',autonomous:true})
 const {advancePlans}=await import('./workspaces.ts')
 await advancePlans(db)
 const [plan]=await api(w+'/plan/'+p.id)
 assert.equal(plan.steps[0].tool,'recall')
 assert.equal(plan.steps[0].result.memoryIds.length,1)
 assert.equal(JSON.stringify(plan.steps[0].result).includes(memory.text),false)
 await api(w+'/memory/'+plan.steps[0].result.memoryIds[0],{op:'forget'})
 assert.deepEqual((await api(w+'/plan/'+p.id))[0].steps[0].result.memoryIds,[])
 assert.equal(plan.steps[1].tool,undefined)
 assert.deepEqual(plan.next,['paso-2'])
})

test('telemetría vieja, render activo y reserva vencida se bloquean hasta recuperar explícitamente',async()=>{
 const {db}=setup()
 const {reserveGPU,updateGPU}=await import('./resources.ts')
 const now=Date.now()
 const telemetry={at:now,ramFreeMiB:5000,cpuPercent:20,studioActive:false,inferenceActive:false,models:[],
  gpus:[{id:'a',name:'RTX 3060',temperature:45,freeMiB:10000}]}
 const input={lane:'inference',consumer:'agent',requirements:{ramMiB:1000,gpus:[]},telemetry}
 assert.equal(await reserveGPU(db,{...input,telemetry:{...telemetry,studioActive:true}},now),null)
 assert.equal(await reserveGPU(db,input,now+11000),null)
 const first=await reserveGPU(db,input,now)
 const later=now+61000
 assert.equal(await updateGPU(db,{lease:first.lease,op:'renew'},later),false)
 const next={...input,telemetry:{...telemetry,at:later}}
 assert.equal(await reserveGPU(db,next,later),null)
 assert.equal(await reserveGPU(db,{...next,recover:true,telemetry:{...next.telemetry,models:['resident']}},later),null)
 const recovered=await reserveGPU(db,{...next,recover:true},later)
 assert.notEqual(recovered.lease,first.lease)
})

test('el broker entrega la GPU de Studio al ejecutor visual solo tras confirmar inactividad',async()=>{
 const staged=sqlite()
 const db=new Store(staged)
 const env={DB:staged,LOCAL_SIM:'1',CLARA_AGENT_TOKEN:'agent',CLARA_GPU_COORDINATION:'1'}
 const call=async(path,data)=>{
  const r=await worker.fetch(new Request('http://127.0.0.1/api/agent/'+path,{method:'POST',
   headers:{Authorization:'Bearer agent','Content-Type':'application/json'},body:JSON.stringify(data)}),env)
  assert.equal(r.status,200)
  return r.json()
 }
 const sample={at:Date.now(),gpus:[{id:'test',name:'RTX 3060',freeMiB:12000,temperature:45}],ramFreeMiB:5000,
  cpuPercent:15,models:[],studioActive:false,inferenceActive:false}
 const req={lane:'multimedia',telemetry:sample,requirements:{ramMiB:2048,gpus:[]}}
 await db.put('owner','task',{id:'video',kind:'studio-video',status:'pending',phase:'queued'})
 await db.put('owner','visual',{id:'design',state:'queued'})
 assert.equal((await call('studio/pending',{})).pending,true)
 const {reservation}=await call('resources/acquire',{...req,consumer:'studio'})
 assert.equal((await call('studio/claim',{gpuLease:reservation.lease})).job.id,'video')
 assert.equal((await call('resources/update',{lease:reservation.lease,op:'release',telemetry:{...sample,studioActive:true}})).ok,false)
 assert.equal((await call('resources/acquire',{...req,consumer:'visual'})).reservation,null)
 assert.equal((await call('resources/update',{lease:reservation.lease,op:'release',telemetry:sample})).ok,true)
 const visual=(await call('resources/acquire',{...req,consumer:'visual'})).reservation
 assert.equal((await call('visual/claim',{gpuLease:visual.lease})).job.id,'design')
})

test('inbox estricto consume una aprobación humana de revisión exacta',async t=>{
 const db=sqlite()
 const store=new Store(db)
 const env={DB:db,LOCAL_SIM:'1',CLARA_OWNER_TOKEN:'owner',CLARA_STRICT_APPROVALS:'1',
  CLARA_CUSTOMER_SEND_URL:'https://mock.test/messages',CLARA_CUSTOMER_SEND_TOKEN:'dummy'}
 await store.put('real','brand',{id:'ficticio',enabled:true})
 await store.put('real:ficticio','inbox',{id:'i',status:'pending',revision:2,conversation:'demo-target',channel:'store',draft:'texto aprobado'})
 let attempts=0
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(url,'https://mock.test/messages')
  assert.equal(JSON.parse(init.body).text,'texto aprobado')
  attempts++
  return Response.json({messageId:'ficticio'})
 })
 const approve=revision=>worker.fetch(new Request('http://127.0.0.1/api/brand/ficticio/approve?mode=real',
  {method:'POST',headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({id:'i',revision})}),env)
 assert.equal((await approve(1)).status,409)
 assert.equal(attempts,0)
 const results=await Promise.all([approve(2),approve(2)])
 assert.deepEqual(results.map(x=>x.status).sort(),[200,409])
 assert.equal(attempts,1)
 assert.equal((await store.get('real:ficticio','inbox','i')).status,'sent')
})

test('orden original completa de Calendar no exige confirmación ni duplica el evento',async t=>{
 const {db}=setup()
 const {calendarIntent}=await import('./google-calendar.ts')
 const env={CLARA_STRICT_APPROVALS:'1',CLARA_GOOGLE_CLIENT_ID:'mock',CLARA_GOOGLE_CLIENT_SECRET:'mock',
  CLARA_GOOGLE_REFRESH_TOKEN:'mock',CLARA_GOOGLE_CALENDAR_ID:'calendar-test'}
 let writes=0
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  if(String(url).includes('oauth2'))return Response.json({access_token:'mock'})
  writes++
  assert.match(String(url),/sendUpdates=none$/)
  const body=JSON.parse(init.body)
  assert.equal(body.visibility,'private')
  return Response.json({id:body.id,htmlLink:'https://example.test/mock'})
 })
 const text='Agendame un turno médico el 2026-12-21 a las 15:30'
 const trusted={key:'direct',directOwner:true,now:new Date('2026-12-16T13:00Z')}
 const results=await Promise.all([calendarIntent(db,env,text,trusted),calendarIntent(db,env,text,trusted)])
 assert.ok(results.some(x=>x.state==='done'))
 assert.equal((await calendarIntent(db,env,text,trusted)).state,'done')
 assert.equal(writes,1)
 const staged=await calendarIntent(db,env,text,{...trusted,key:'untrusted',directOwner:false})
 assert.equal(staged.state,'needs_confirmation')
 assert.equal((await calendarIntent(db,env,'Reservame un turno médico mañana a las 15:30',trusted)).state,'requires_manual')
 assert.equal(writes,1)
})

test('delegación de lectura no autoriza otro ámbito ni operaciones de escritura',async()=>{
 const {api,request}=setup()
 await api(w+'/objective',{title:'visible',text:'detalle no delegado'})
 const grant=await api(w+'/delegation',{op:'grant',label:'lector',minutes:10,resources:['objective']})
 const response=await request('delegated/northstar-goods/objective',undefined,grant.token)
 assert.equal(response.status,200)
 assert.equal(JSON.stringify(await response.json()).includes('detalle no delegado'),false)
 for(const [path,body] of [['delegated/moonleaf-studio/objective',undefined],
  ['delegated/northstar-goods/memory',undefined],['delegated/northstar-goods/objective',{title:'intento'}]])
    assert.ok([403,404].includes((await request(path,body,grant.token)).status))
 await api(w+'/delegation/'+grant.id,{op:'revoke'})
 assert.equal((await request('delegated/northstar-goods/objective',undefined,grant.token)).status,403)
})

test('edición de plan valida ciclos y conserva evidencia finalizada',async()=>{
 const {api,request}=setup()
 const p=await api(w+'/plan',{objective:'Preparar',expected:'Revisar',steps:[
  {id:'uno',title:'Borrador',after:[]},{id:'dos',title:'Revisión',after:['uno']}]})
 const path=w+'/plan/'+p.id
 const revised={op:'revise',expected:'Resultado',priority:5,steps:[
  {id:'uno',title:'Borrador',after:[]},{id:'dos',title:'Control',after:['uno']}]}
 assert.equal((await api(path,revised)).priority,5)
 assert.equal((await request(path,{...revised,steps:[{...revised.steps[0],after:['dos']},revised.steps[1]]})).status,400)
 await api(path,{op:'verify',step:'uno',evidence:'Comprobante'})
 await api(path,{op:'pause'})
 assert.equal((await request(path,{...revised,steps:[{...revised.steps[0],title:'Cambiado'},revised.steps[1]]})).status,409)
})

test('respuesta privada de Telegram usa autorización vinculada al evento y no repite envío',async t=>{
 const {db}=setup()
 const {telegramUpdate}=await import('./worker.ts')
 const env={CLARA_STRICT_APPROVALS:'1',CLARA_TELEGRAM_TOKEN:'ficticio',CLARA_TELEGRAM_USER:'1',CLARA_TELEGRAM_CHAT:'1'}
 let calls=0
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  assert.equal(url,'https://api.telegram.org/botficticio/sendMessage')
  assert.equal(JSON.parse(opts.body).chat_id,1)
  calls++
  return Response.json({ok:true,result:{message_id:10}})
 })
 const update={update_id:120,message:{chat:{id:1,type:'private'},from:{id:1},text:'/ayuda'}}
 await telegramUpdate(db,env,update,false)
 assert.deepEqual(await telegramUpdate(db,env,update,false),{duplicate:true})
 await assert.rejects(telegramUpdate(db,env,{...update,update_id:121,message:{...update.message,chat:{id:2,type:'private'}}},false))
 assert.equal(calls,1)
})

test('presupuesto de un paso limita el replanteo y rechaza reintentos infinitos',async()=>{
 const {api,request,db}=setup()
 const p=await api(w+'/plan',{objective:'Ensayo',expected:'Verificar cálculo',autonomous:true,
  steps:[{id:'calculo',title:'Cálculo',after:[],tool:'calculate',args:{op:'divide',a:1,b:0}}]})
 const {advancePlans}=await import('./workspaces.ts')
 const path=w+'/plan/'+p.id
 await advancePlans(db)
 assert.equal((await api(path))[0].state,'blocked')
 const retry={op:'retry-step',step:'calculo',reason:'Revisar falla reproducible'}
 await api(path,retry)
 await advancePlans(db)
 assert.equal((await api(path))[0].steps[0].attempts,2)
 assert.equal((await request(path,retry)).status,409)
})

test('modo estricto bloquea adaptadores sin broker antes de cualquier petición',async t=>{
 const db=sqlite()
 const store=new Store(db)
 const env={DB:db,LOCAL_SIM:'1',CLARA_OWNER_TOKEN:'owner',CLARA_AGENT_TOKEN:'agent',CLARA_STRICT_APPROVALS:'1'}
 await store.put('real','brand',{id:'ficticio',enabled:true})
 await store.put('owner','visual',{id:'sin-broker',state:'queued'})
 t.mock.method(globalThis,'fetch',async()=>assert.fail('Adaptador sin broker contactó un proveedor'))
 const ask=(path,token,data)=>worker.fetch(new Request('http://127.0.0.1/api/'+path,{method:'POST',
  headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)}),env)
 assert.equal((await ask('brand/ficticio/instagram?mode=real','owner',{action:'approve',id:'caso'})).status,409)
 assert.equal((await (await ask('agent/visual/claim','agent',{})).json()).job,null)
})

test('hecho de proyecto tiene procedencia y vigencia sin incorporar datos sensibles',async()=>{
 const {api}=setup()
 await api(w+'/chat',{text:'El formato de entrega es PDF.'})
 await api(w+'/chat',{text:'La frecuencia de revisión es contraseña abc123.'})
 const [fact]=await api(w+'/memory')
 assert.equal(fact.text,'PDF')
 assert.equal(fact.origin,'owner')
 assert.ok(fact.sourceChat&&Date.parse(fact.validThrough)>Date.now())
 assert.equal((await api(w+'/memory')).length,1)
 assert.deepEqual(await api(other+'/memory'),[])
})

test('Instagram estricto ata la publicación al contenedor emitido por el proveedor',async t=>{
 const conn=sqlite()
 const db=new Store(conn)
 const {instagramAction,runInstagram}=await import('./instagram.ts')
 const env={DB:conn,CLARA_STRICT_APPROVALS:'1',CLARA_INSTAGRAM_COMPANY:'ficticio',CLARA_INSTAGRAM_ACCOUNT:'123',
  CLARA_INSTAGRAM_VERSION:'v23.0',CLARA_INSTAGRAM_TOKEN:'mock'}
 const calls=[]
 t.mock.method(globalThis,'fetch',async(url)=>{
  calls.push(String(url))
  return Response.json(String(url).endsWith('/media')?{id:'999'}:String(url).includes('fields=status_code')?
    {status_code:'FINISHED'}:{id:'1000'})
 })
 const make=async()=> {
  const post=await instagramAction(db,env,'ficticio',{action:'draft',url:'https://assets.test/a.jpg',caption:'aprobado',format:'photo'})
  return instagramAction(db,env,'ficticio',{action:'approve',id:post.id})
 }
 const altered=await make()
 await runInstagram(env)
 const pending=await db.get('real:ficticio','instagram',altered.id)
 assert.equal(pending.container,'999')
 await db.put('real:ficticio','instagram',{...pending,container:'888'})
 await runInstagram(env)
 assert.equal(calls.length,1)
 assert.equal((await db.get('real:ficticio','instagram',altered.id)).status,'review')
 const correct=await make()
 await runInstagram(env)
 await runInstagram(env)
 assert.equal((await db.get('real:ficticio','instagram',correct.id)).status,'published')
 assert.equal(calls.filter(x=>x.endsWith('/media_publish')).length,1)
})

test('perfil operativo bloquea rutas heredadas, conserva trabajos y admite solo inferencia de proyecto',async(t)=>{
 const {request,api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_GPU_COORDINATION:'1',CLARA_STRICT_APPROVALS:'1'})
 t.mock.method(globalThis,'fetch',async()=>{throw Error('Efecto externo inesperado')})
 const deny=[
  'meta/webhook','store/order','telegram','customer','telegram-sim','chat','tasks','calendar',
  'workday','brand/moonleaf/instagram','brand/moonleaf/approve','agent/studio/claim','agent/studio/update',
  'agent/task/result','agent/visual/claim','agent/visual/result','agent/visual/renew','agent/result','agent/renew'
 ]
 for(const path of deny){
  const token=path.startsWith('agent/')?'test-agent':'test-owner'
  assert.equal((await request(path,{},token)).status,403,path)
 }
 for(const path of ['meta/webhook','brand/moonleaf/instagram','calendar','workday'])
  assert.equal((await request(path)).status,403,path)
 assert.deepEqual(await api('profile-mode'),{coreOnly:true})
 assert.equal((await request(w+'/chat',{},'test-agent')).status,401)
 const legacy={id:'legacy',status:'pending',text:'Efecto externo pendiente'}
 const reminder={id:'old',status:'pending',due:'2020-01-01'}
 await db.put('owner','chat',legacy)
 await db.put('owner','reminder',reminder)
 await tick(env)
 assert.deepEqual(await db.get('owner','reminder','old'),reminder)
 assert.deepEqual(await api('agent/studio/pending',{},'test-agent'),{pending:false,visualPending:false})
 assert.deepEqual(await api('agent/task/claim',{},'test-agent'),{job:null})
 assert.equal((await request('agent/resources/acquire',{lane:'multimedia',consumer:'studio'},'test-agent')).status,403)
 assert.equal((await request('agent/claim',{ready:true},'test-agent')).status,409)
 const telemetry={at:Date.now(),ramFreeMiB:10000,cpuPercent:0,gpus:[{id:'gpu',name:'RTX 3060',freeMiB:12000,temperature:50}],
  models:[],studioActive:false,inferenceActive:false}
 const args={lane:'inference',consumer:'agent',telemetry,requirements:{ramMiB:2048,gpus:[]}}
 const {reservation}=await api('agent/resources/acquire',args,'test-agent')
 assert.ok(reservation)
 assert.equal((await api('agent/resources/acquire',args,'test-agent')).reservation,null)
 await api(w+'/chat',{text:'Pregunta local'})
 const {job}=await api('agent/claim',{ready:true,gpuLease:reservation.lease},'test-agent')
 assert.equal(job.project,'northstar-goods')
 assert.equal(await db.get('project:moonleaf-studio','chat',job.id),null)
 assert.deepEqual(await db.get('owner','chat','legacy'),legacy)
 assert.equal(globalThis.fetch.mock.callCount(),0)
})

test('fallos de proyecto exponen motivo y no repiten inmediatamente un intento truncado',async()=>{
 const {api,db}=setup()
 await api(w+'/chat',{text:'Prepará un plan detallado de lanzamiento.'})
 const {job}=await api('agent/claim',{ready:true},'test-agent')
 await api('agent/result',{project:job.project,id:job.id,lease:job.lease,error:'truncada'},'test-agent')
 const [pending]=await api(w+'/chat')
 assert.equal(pending.status,'pending')
 assert.equal(pending.error,'truncada')
 assert.deepEqual(await api('agent/claim',{ready:true},'test-agent'),{})
 const stored=await db.get('project:northstar-goods','chat',pending.id)
 assert.ok(await db.change('project:northstar-goods','chat',stored,{...stored,retryAt:'2000-01-01'}))
 const {job: retry}=await api('agent/claim',{ready:true},'test-agent')
 assert.equal(retry.attempt,2)
 await api('agent/result',{project:retry.project,id:retry.id,lease:retry.lease,error:'truncada'},'test-agent')
 assert.equal((await api(w+'/chat'))[0].status,'failed')
})

test('Dirección recibe fichas concedidas y el rol, sin memoria ni conversación ajenas',async()=>{
 const {api}=setup()
 await api(other+'/memory',{title:'Reserva privada',text:'Este dato es de otro proyecto.'})
 await api('workspaces/direccion/grant',{project:'moonleaf-studio',op:'grant',minutes:10})
 await api('workspaces/direccion/chat',{text:'Prepará una perspectiva de negocio.'})
 const {context}=await api('agent/claim',{ready:true},'test-agent')
 assert.equal(context.operator.name,'Demo Operator')
 assert.deepEqual(context.companies.map(row=>row.name),['Moonleaf Studio'])
 assert.deepEqual(context.memories,[])
 assert.deepEqual(context.recent,[])
})

test('extracción de adjuntos UTF-8 no ejecuta contenido ni cruza proyectos',async()=>{
 const {api,request}=setup()
 const data='<script>alert(1)</script>'
 const file=await api(w+'/attachment',{name:'datos.md',base64:btoa(data)})
 assert.equal((await api(w+'/attachment/'+file.id+'/text')).text,data)
 assert.equal((await request(other+'/attachment/'+file.id+'/text')).status,404)
 const binary=await api(w+'/attachment',{name:'binario.txt',base64:btoa(String.fromCharCode(255))})
 assert.equal((await request(w+'/attachment/'+binary.id+'/text')).status,415)
})

test('un plan persistente respeta su fecha de inicio de Buenos Aires',async()=>{
 const {api,env}=setup()
 const plan=await api(w+'/plan',{objective:'Calcular presupuesto',expected:'Un total',
  autonomous:true,steps:[{id:'suma',title:'Presupuesto',after:[],tool:'calculate',args:{op:'add',a:1,b:2}}]})
 const future=new Date(Date.now()+3600000)
 const localTime=new Date(+future-10800000).toISOString().slice(0,16)
 const scheduled=await api(w+'/plan/'+plan.id,{op:'schedule',localTime})
 await tick(env)
 assert.equal((await api(w+'/plan'))[0].state,'prepared')
 await tick(env,new Date(Date.parse(scheduled.notBefore)+1))
 assert.equal((await api(w+'/plan'))[0].state,'done')
})

test('Markdown de chat renderiza tablas y código sin aceptar HTML ni enlaces activos arbitrarios',()=>{
 const rendered=markdown('<img src=x onerror=alert(1)>\n[No](javascript:alert)\n'+
  '[Sí](https://example.test/)\n| Costos | Total |\n| --- | --- |\n| **Fijos** | 20 |\n~~~\n<script>\n~~~')
 assert.ok(rendered.includes('&lt;img'))
 assert.ok(!rendered.includes('<img'))
 assert.ok(!rendered.includes('href="javascript:'))
 assert.ok(rendered.includes('href="https://example.test/"'))
 assert.ok(rendered.includes('<td><strong>Fijos</strong></td>'))
 assert.ok(rendered.includes('<pre><code>&lt;script&gt;</code></pre>'))
})

test('Telegram privado liga tema y proyecto, consume autorización y no repite una entrega incierta',async(t)=>{
 const {api,request,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',
  CLARA_P02_TELEGRAM:'1',CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8'})
 await api('workspaces')
 const update=(id,thread,user=7)=>({update_id:id,message:{from:{id:user},chat:{id:8,type:'private'},
  message_thread_id:thread,text:'Consulta confidencial ficticia'}})
 assert.deepEqual(await receiveProjectTelegram(db,env,update(1,12,44)),{accepted:false})
 assert.deepEqual(await receiveProjectTelegram(db,env,update(2,12)),{accepted:false,unbound:true})
 assert.equal((await request('telegram-projects',{thread:12,project:'northstar-goods'},'test-agent')).status,401)
 await api('telegram-projects',{thread:12,project:'northstar-goods'})
 await api('telegram-projects',{thread:0,project:'moonleaf-studio'})
 const first=update(3,12), second=update(4,undefined)
 await receiveProjectTelegram(db,env,first)
 await receiveProjectTelegram(db,env,second)
 assert.deepEqual(await receiveProjectTelegram(db,env,first),{duplicate:true})
 assert.equal((await api(w+'/chat')).length,1)
 assert.equal((await api(other+'/chat')).length,1)
 const sent=[]
 t.mock.method(globalThis,'fetch',async(_url,options)=>{
  const data=JSON.parse(options.body)
  sent.push(data)
  if(!data.message_thread_id)throw new Error('Respuesta incierta')
  return Response.json({ok:true,result:{message_id:18}})
 })
 for(let i=0;i<2;i++){
  const {job}=await api('agent/claim',{ready:true},'test-agent')
  await api('agent/result',{project:job.project,id:job.id,lease:job.lease,answer:'Respuesta local de '+job.project},'test-agent')
 }
 await Promise.all([deliverProjectTelegram(db,env),deliverProjectTelegram(db,env)])
 await deliverProjectTelegram(db,env)
 assert.equal(sent.length,2)
 assert.equal(sent.find(x=>x.message_thread_id===12).text,'Respuesta conversacional (sin ejecución de herramientas).\nRespuesta local de northstar-goods')
 assert.equal(sent.find(x=>!x.message_thread_id).text,'Respuesta conversacional (sin ejecución de herramientas).\nRespuesta local de moonleaf-studio')
 const states=(await db.list('owner','telegram_project_event')).map(x=>x.state).sort()
 assert.deepEqual(states,['review','sent'])
})

test('Calendar por proyecto valida recurrencia, condición de versión y despacho único',async(t)=>{
 const {api,request}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_CALENDAR:'1',
  CLARA_P02_CALENDARS:JSON.stringify({'northstar-goods':'prueba@example.test'}),
  CLARA_GOOGLE_CLIENT_ID:'fixture',CLARA_GOOGLE_CLIENT_SECRET:'fixture',CLARA_GOOGLE_REFRESH_TOKEN:'fixture'})
 await api('workspaces')
 const writes=[]
 let busy=true, saved
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.includes('oauth2'))return Response.json({access_token:'fixture'})
  if(!options.method)return Response.json(url.includes('?')?{items:busy?[{id:'other',summary:'Ocupado'}]:[]}:saved)
  writes.push({url,...options})
  if(options.method==='DELETE')return new Response(null,{status:204})
  saved={...JSON.parse(options.body),id:options.method==='POST'?JSON.parse(options.body).id:'test-event'}
  return Response.json(saved)
 })
 const route='calendar-projects/northstar-goods'
 const start='2027-01-15T15:00', end='2027-01-15T16:00'
 const body={operation:'create',authorize:true,requestId:'1'.repeat(32),title:'Revisión',start,end,
  recurrence:{frequency:'WEEKLY',count:4}}
 assert.equal((await api(route,body)).state,'conflict')
 assert.equal(writes.length,0)
 busy=false
 assert.equal((await api(route,body)).state,'done')
 assert.equal((await api(route,body)).state,'done')
 assert.equal(writes.length,1)
 assert.deepEqual(JSON.parse(writes[0].body).recurrence,['RRULE:FREQ=WEEKLY;COUNT=4'])
 assert.ok(writes[0].url.endsWith('?sendUpdates=none'))
 const eventId='test-event'
 const update={...body,operation:'update',requestId:'2'.repeat(32),eventId,etag:'"fixture"'}
 assert.equal((await api(route,update)).state,'done')
 assert.equal(writes[1].headers['If-Match'],'"fixture"')
 const cancel={operation:'cancel',authorize:true,eventId,etag:'"next"',requestId:'3'.repeat(32)}
 assert.equal((await api(route,cancel)).state,'done')
 assert.equal(writes[2].method,'DELETE')
 assert.equal((await request('calendar-projects/moonleaf-studio',body)).status,409)
 assert.equal((await request(route,{...cancel,authorize:false})).status,403)
 assert.equal(writes.length,3)
})

test('Investigación pública lee referencias permitidas, registra fuentes y aísla informes',async(t)=>{
 const {api,request}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_RESEARCH:'1'})
 await api('workspaces')
 const calls=[]
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  calls.push(url)
  assert.equal(options.redirect,'error')
  if(url.includes('/page/summary/'))return Response.json({extract:'Información documental de prueba.'})
  if(url.includes('es.wikipedia.org'))return Response.json({pages:[{key:'Industria_editorial',title:'Industria editorial'}]})
  return new Response('<rss/>')
 })
 const path='research-projects/northstar-goods'
 assert.equal((await request(path,{query:'Industria editorial'})).status,403)
 assert.equal(calls.length,0)
 const result=await api(path,{query:'Industria editorial',authorizePublicQuery:true})
 assert.equal(result.state,'sources_read')
 assert.equal(result.sources[0].citation,1)
 assert.equal(result.sources[0].text,'Información documental de prueba.')
 assert.equal((await api(path)).length,1)
 assert.deepEqual(await api('research-projects/moonleaf-studio'),[])
 assert.equal((await request(path,{query:'contraseña privada',authorizePublicQuery:true})).status,400)
 assert.equal(calls.length,3)
})

test('El plan compone lectura de archivos y fuentes existentes sin consultar afuera',async(t)=>{
 const {api,db,env}=setup()
 await api('workspaces')
 await db.put('project:northstar-goods','stored_file',{id:'archivo-uno',name:'plan.txt',bytes:8,sha256:'hash'})
 await db.put('project:moonleaf-studio','stored_file',{id:'ajeno',name:'otro.txt',bytes:10,sha256:'otro'})
 await db.put('project:northstar-goods','public_research',{id:'informe',at:'2026-12-17',
  sources:[{citation:1,url:'https://es.wikipedia.org/wiki/Edicion',kind:'reference',text:'Datos externos.'}]})
 t.mock.method(globalThis,'fetch',async()=>{throw Error('La herramienta local no debe usar red')})
 const plan=await api(w+'/plan',{autonomous:true,objective:'Preparar evidencias',expected:'Archivos y fuentes',
  steps:[{id:'archivos',title:'Consultar archivos',after:[],tool:'files_catalog',args:{}},
   {id:'fuentes',title:'Consultar citas',after:['archivos'],tool:'research_catalog',args:{}}]})
 await tick(env)
 await tick(env)
 const [done]=await api(w+'/plan')
 assert.equal(done.id,plan.id)
 assert.equal(done.state,'done')
 assert.deepEqual(done.steps[0].result.map(x=>x.id),['archivo-uno'])
 assert.equal(done.steps[1].result[0].sources[0].citation,1)
 assert.equal(globalThis.fetch.mock.callCount(),0)
})

test('Correo exige permisos separados y rechaza cambios o reenvíos inciertos',async()=>{
 const {db}=setup()
 const env={LOCAL_SIM:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_MAIL:'1',
  CLARA_P02_MAIL_ACCOUNTS:JSON.stringify({'northstar-goods':{user:'clara@example.test'}}),
  CLARA_P02_MAIL_PERMISSIONS:JSON.stringify({'northstar-goods':{read:false,draft:true,send:true}})}
 await workspaces(db)
 let calls=0
 const provider=async()=>{calls++;throw Error('Conexión cortada antes del comprobante')}
 const invoke=body=>projectMail(db,env,'northstar-goods','POST',body,provider)
 await assert.rejects(invoke({operation:'read',authorize:true}),{status:403})
 const draft=await invoke({operation:'draft',to:'externo@example.test',subject:'Revisión',text:'Borrador ficticio'})
 const command={...draft,operation:'send',authorize:true}
 await assert.rejects(invoke({...command,text:'Contenido cambiado'}),{status:409})
 assert.deepEqual(await invoke(command),{state:'review'})
 assert.deepEqual(await invoke(command),{state:'review'})
 assert.equal(calls,1)
})

test('el replanteo conserva evidencias finalizadas y registra el plan sustituido',async()=>{
 const {api,env,request}=setup()
 const steps=[{id:'hecho',title:'Confirmar alcance',after:[]},{id:'fallo',title:'Dividir',after:['hecho'],
  tool:'calculate',args:{op:'divide',a:2,b:0}}]
 const plan=await api(w+'/plan',{autonomous:true,objective:'Revisar costos',expected:'Total',steps})
 await api(w+'/plan/'+plan.id,{op:'verify',step:'hecho',evidence:'Comprobante ficticio'})
 await tick(env)
 const [failed]=await api(w+'/plan')
 assert.equal(failed.state,'blocked')
 const route=w+'/plan/'+plan.id
 assert.equal((await request(route,{op:'replan',reason:'Revisión',steps})).status,400)
 const replacement={...steps[1],args:{op:'divide',a:6,b:2}}
 const updated=await api(route,{op:'replan',reason:'Corregir divisor',steps:[replacement]})
 assert.equal(updated.replans[0].previous[0].args.b,0)
 assert.deepEqual(updated.steps[0],failed.steps[0])
 await tick(env)
 const [resolved]=await api(w+'/plan')
 assert.equal(resolved.steps[1].result,3)
 assert.equal(resolved.state,'done')
})

test('los reintentos pendientes vencen aunque el agente esté pausado',async()=>{
 const {api,env,db}=setup()
 await api(w+'/chat',{text:'Pregunta ficticia'})
 const {job}=await api('agent/claim',{ready:true},'test-agent')
 await api('agent/result',{project:job.project,id:job.id,lease:job.lease,error:'temperatura'},'test-agent')
 assert.equal((await api(w+'/chat'))[0].status,'pending')
 const prior=await db.get('project:northstar-goods','chat',job.id)
 await db.change('project:northstar-goods','chat',prior,{...prior,firstStartedAt:'2000-01-01T00:00:00Z'})
 await tick(env)
 assert.equal((await api(w+'/chat'))[0].status,'failed')
 assert.equal((await api(w+'/chat'))[0].error,'temperatura')
})

test('el borrador natural interpreta horas habladas y no consulta al proveedor',async(t)=>{
 const now=new Date('2026-12-17T12:00:00Z')
 const direct=calendarTextDraft('Clara, agendame una reunión para mañana a las tres de la tarde cada semana por 3 veces',{},now)
 assert.equal(direct.title,'una reunión')
 assert.equal(direct.start,'2026-12-18T15:00')
 assert.equal(direct.end,'2026-12-18T15:30')
 assert.deepEqual(direct.recurrence,{frequency:'WEEKLY',count:3})
 assert.throws(()=>calendarTextDraft('Reservame un turno con un prestador',{},now),{status:400})
 const {api,request}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_CALENDAR:'1'})
 await api('workspaces')
 t.mock.method(globalThis,'fetch',async()=>{throw Error('El borrador no puede hacer llamadas externas')})
 const route='calendar-preview/northstar-goods'
 const preview=await api(route,{op:'prepare',text:'Agendame revisión para mañana a las tres de la tarde'})
 assert.equal(preview.status,'prepared')
 assert.equal((await request('calendar-preview/moonleaf-studio',{op:'confirm',authorize:true,id:preview.id})).status,409)
 assert.equal(globalThis.fetch.mock.callCount(),0)
})

test('lectura pública rechaza respuestas DNS privadas, mixtas o destinos no autorizados',async()=>{
 for(const ip of ['127.1.0.1','100.100.0.1','169.254.169.254','172.20.0.1','192.168.1.1','198.18.0.1','::1'])
  assert.equal(publicIPv4(ip),false)
 assert.equal(publicIPv4('93.184.216.34'),true)
 const hosts=['example.com']
 await assert.rejects(publicTarget('https://example.com/info',hosts,async()=>[
  {address:'93.184.216.34',family:4},{address:'10.0.0.4',family:4}]),{status:400})
 await assert.rejects(publicTarget('https://other.example/info',hosts,async()=>{throw Error('Sin resolución')}),
  {status:400})
 const target=await publicTarget('https://example.com/doc',hosts,async()=>[{address:'93.184.216.34',family:4}])
 assert.equal(target.address,'93.184.216.34')
})

test('el selector Telegram y los medios simulados conservan identidad y proyecto',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',
  CLARA_P02_TELEGRAM_MEDIA:'1',CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8'})
 const message={chat:{id:8,type:'private'},from:{id:7},message_thread_id:14}
 const calls=[]
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.endsWith('/sendMessage')){
   calls.push(JSON.parse(options.body))
   return Response.json({ok:true,result:{message_id:99}})
  }
  if(url.endsWith('/getFile'))return Response.json({ok:true,result:{file_path:'documents/sample.txt',file_size:4}})
  if(url.endsWith('/documents/sample.txt'))return new Response('nota')
  throw new Error('Ruta no prevista')
 })
 const open={update_id:50,message:{...message,text:'/proyectos'}}
 assert.deepEqual(await receiveProjectTelegram(db,env,open),{accepted:true,menu:true})
 assert.deepEqual(await receiveProjectTelegram(db,env,open),{duplicate:true})
 assert.equal(calls.length,1)
 const choice=calls[0].reply_markup.inline_keyboard.flat().find(x=>x.text==='Northstar Goods').callback_data
 const selected={update_id:51,callback_query:{from:{id:7},message,data:choice}}
 assert.deepEqual(await receiveProjectTelegram(db,env,{...selected,callback_query:{...selected.callback_query,
  message:{...message,message_thread_id:15}}}),{accepted:false})
 assert.deepEqual(await receiveProjectTelegram(db,env,selected),{accepted:true,project:'northstar-goods'})
 const document={update_id:52,message:{...message,document:{file_id:'fixture',file_size:4,file_name:'nota.txt'}}}
 assert.equal((await receiveProjectTelegram(db,env,document)).accepted,true)
 assert.deepEqual(await receiveProjectTelegram(db,env,document),{duplicate:true})
 const [file]=await api(w+'/attachment')
 assert.equal(file.name,'nota.txt')
 assert.deepEqual(await api(other+'/attachment'),[])
 const voice={update_id:53,message:{...message,voice:{file_id:'voice_fixture',file_size:4}}}
 assert.equal((await receiveProjectTelegram(db,env,voice,async(_env,bytes)=>{
  assert.equal(bytes.toString(),'nota')
  return 'Prefiero tono directo.'
 })).accepted,true)
 assert.equal((await api(w+'/chat')).length,1)
 assert.deepEqual(await api(w+'/memory'),[])
 await deliverProjectTelegram(db,env)
 assert.equal(calls.length,2)
 assert.equal(calls[1].message_thread_id,14)
 assert.match(calls[1].text,/nota\.txt/)
})

test('Telegram cancela una consulta solo en su tema y no entrega después',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',
  CLARA_P02_TELEGRAM_ACK:'1',CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8'})
 await api('workspaces')
 await api('telegram-projects',{thread:0,project:'northstar-goods'})
 const message={chat:{id:8,type:'private'},from:{id:7},text:'Consulta de ensayo'}
 t.mock.method(globalThis,'fetch',async()=>Response.json({ok:true,result:{message_id:31}}))
 await receiveProjectTelegram(db,env,{update_id:61,message})
 const callback={update_id:62,callback_query:{from:{id:7},message,data:'cancel:61'}}
 assert.deepEqual(await receiveProjectTelegram(db,env,{...callback,callback_query:{...callback.callback_query,
  message:{...message,message_thread_id:9}}}),{accepted:false})
 assert.deepEqual(await receiveProjectTelegram(db,env,callback),{accepted:true,cancelled:true})
 assert.equal((await api(w+'/chat'))[0].status,'cancelled')
 await deliverProjectTelegram(db,env)
 assert.equal(globalThis.fetch.mock.callCount(),1)
})

test('Telegram muestra borrador de agenda y solo confirma desde el tema autenticado',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',
  CLARA_P02_TG_CALENDAR:'1',CLARA_P02_CALENDAR:'1',CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',
  CLARA_TELEGRAM_CHAT:'8',CLARA_P02_CALENDARS:JSON.stringify({'northstar-goods':'fake@example.test'}),
  CLARA_GOOGLE_CLIENT_ID:'fixture',CLARA_GOOGLE_CLIENT_SECRET:'fixture',CLARA_GOOGLE_REFRESH_TOKEN:'fixture'})
 await api('workspaces')
 await api('telegram-projects',{thread:0,project:'northstar-goods'})
 const messages=[]
 let wrote=0,saved
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.endsWith('/sendMessage')){
   messages.push(JSON.parse(options.body))
   return Response.json({ok:true,result:{message_id:31}})
  }
  if(url.includes('oauth2'))return Response.json({access_token:'fake'})
  if(options.method==='POST'){wrote++;saved=JSON.parse(options.body);return Response.json(saved)}
  return Response.json(url.includes('?')?{items:[]}:saved)
 })
 const message={chat:{id:8,type:'private'},from:{id:7},text:'Agendame revisión para mañana a las tres de la tarde'}
 await receiveProjectTelegram(db,env,{update_id:71,message})
 await deliverProjectTelegram(db,env)
 assert.equal(wrote,0)
 assert.match(messages[0].text,/15:00/)
 const data=messages[0].reply_markup.inline_keyboard[0][0].callback_data
 const callback={update_id:72,callback_query:{from:{id:7},message,data}}
 assert.deepEqual(await receiveProjectTelegram(db,env,{...callback,callback_query:{...callback.callback_query,
  message:{...message,message_thread_id:2}}}),{accepted:false})
 assert.equal((await receiveProjectTelegram(db,env,callback)).accepted,true)
 assert.deepEqual(await receiveProjectTelegram(db,env,callback),{accepted:false})
 await deliverProjectTelegram(db,env)
 assert.equal(wrote,1)
 assert.equal(messages[1].text,'Evento creado y verificado en Google Calendar.')
})

test('la agenda natural pide aclaración antes de interpretar un horario ambiguo',()=>{
 const now=new Date('2026-12-17T12:00:00Z')
 assert.throws(()=>calendarTextDraft('Agendame revisión para mañana a las tres',{},now),{status:400})
 const draft=calendarTextDraft('Agendame revisión para mañana por la mañana a las nueve y media de la mañana',{},now)
 assert.equal(draft.start,'2026-12-18T09:30')
 assert.equal(calendarTextDraft('Agendame revisión para mañana a las 15:30',{},now).start,'2026-12-18T15:30')
})

test('el audio opcional de Telegram conserva destino, texto y despacho único',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',
  CLARA_P02_TELEGRAM_AUDIO_OUT:'1',CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8'})
 await api('workspaces')
 await api('telegram-projects',{thread:0,project:'northstar-goods',voiceMode:'both'})
 const message={chat:{id:8,type:'private'},from:{id:7},text:'Consulta de audio ficticia'}
 await receiveProjectTelegram(db,env,{update_id:81,message})
 const {job}=await api('agent/claim',{ready:true},'test-agent')
 await api('agent/result',{project:job.project,id:job.id,lease:job.lease,answer:'Respuesta de audio ficticia'},'test-agent')
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.match(url,/sendDocument$/)
  assert.equal(options.body.get('chat_id'),'8')
  assert.equal(options.body.get('caption'),'Respuesta de audio ficticia')
  assert.equal(options.body.get('document').name,'respuesta.wav')
  return Response.json({ok:true,result:{message_id:19}})
 })
 const local=async()=>Buffer.alloc(50,1)
 await deliverProjectTelegram(db,env,local)
 await deliverProjectTelegram(db,env,local)
 assert.equal(globalThis.fetch.mock.callCount(),1)
})

test('una orden autenticada privada y completa se registra una sola vez, y una recurrencia sigue en revisión',async(t)=>{
 const {api,request}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_CALENDAR:'1',
  CLARA_P02_CALENDARS:JSON.stringify({'northstar-goods':'fake@example.test'}),
  CLARA_GOOGLE_CLIENT_ID:'fixture',CLARA_GOOGLE_CLIENT_SECRET:'fixture',CLARA_GOOGLE_REFRESH_TOKEN:'fixture'})
 await api('workspaces')
 let writes=0,saved
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.includes('oauth2'))return Response.json({access_token:'fake'})
  if(options.method==='POST'){writes++;saved=JSON.parse(options.body);return Response.json(saved)}
  return Response.json(url.includes('?')?{items:[]}:saved)
 })
 const address='calendar-preview/northstar-goods'
 const direct={op:'submit',text:'Clara, agendame una revisión para mañana a las tres de la tarde'}
 assert.equal((await request(address,direct,'test-agent')).status,401)
 assert.equal((await api(address,direct)).state,'done')
 assert.equal((await api(address,direct)).state,'done')
 const recurring=await api(address,{op:'submit',text:'Agendame revisión mañana a las 15:00 cada semana por 3 veces'})
 assert.equal(recurring.status,'prepared')
 assert.equal((await request(address,{op:'submit',text:'Agendame revisión mañana a las 15:00 e invitá a Ana'})).status,400)
 assert.equal(writes,1)
})

test('el replanteo de modelo se revisa y no puede cambiar herramientas ni pasos completados',async()=>{
 const {api,env,request}=setup()
 const plan=await api(w+'/plan',{autonomous:true,objective:'Revisar',expected:'Total',steps:[
  {id:'ok',title:'Confirmar datos',after:[]},
  {id:'pendiente',title:'Calcular',after:['ok'],tool:'calculate',args:{op:'divide',a:1,b:0}}
 ]})
 await api(w+'/plan/'+plan.id,{op:'verify',step:'ok',evidence:'Evidencia ficticia'})
 await tick(env)
 const draft=await api(w+'/replan-draft',{plan:plan.id,objective:'Revisar la entrada inválida'})
 const {job}=await api('agent/claim',{ready:true},'test-agent')
 assert.equal(job.purpose,'replan')
 await api('agent/result',{project:job.project,id:job.id,lease:job.lease,proposal:{reason:'Revisar el divisor',
  steps:[{id:'pendiente',title:'Confirmar divisor',after:['ok'],manual:true}]}},'test-agent')
 const path=w+'/replan-draft/'+draft.id
 assert.equal((await request(path,{op:'apply'},'test-agent')).status,401)
 assert.equal((await api(w+'/plan'))[0].state,'blocked')
 const revised=await api(path,{op:'apply'})
 assert.equal(revised.steps[0].evidence,'Evidencia ficticia')
 assert.equal(revised.steps[1].tool,undefined)
 assert.equal((await request(path,{op:'apply'})).status,409)
})

test('la consulta documental ofrece solo extractos del ámbito solicitado e invalida un adjunto retirado',async()=>{
 const {api,db}=setup(sqlite(),{CLARA_P02_FILES:'1'})
 await api('workspaces')
 await db.put('project:northstar-goods','stored_file',{id:'archivo-autorizado',name:'Presupuesto propio',index:'Costo y margen',at:'2020'})
 await db.put('project:moonleaf-studio','stored_file',{id:'archivo-ajeno',name:'Plan privado',index:'No exponer',at:'2020'})
 await api(w+'/chat',{text:'¿Qué dicen los documentos?',documents:true})
 const result=await api('agent/claim',{ready:true,semantic:true},'test-agent')
 assert.deepEqual(result.documentCandidates.map(x=>x.id),['archivo-autorizado'])
 const row=await db.get('project:northstar-goods','stored_file','archivo-autorizado')
 await db.change('project:northstar-goods','stored_file',row,{...row,state:'deleted'})
 const job=result.job
 await api('agent/result',{project:job.project,id:job.id,lease:job.lease,answer:'Resultado previo',documentEvidence:['archivo-autorizado']},'test-agent')
 const [chat]=await api(w+'/chat')
 assert.equal(chat.status,'pending')
 assert.equal(chat.answer,'')
 assert.deepEqual(chat.documentEvidence,[])
})

test('el contraste separa las fichas de los extractos y rechaza informes de otro proyecto',async(t)=>{
 const {api,request,db}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_RESEARCH:'1'})
 await api('workspaces')
 const first='12345678-1234-4234-a123-123456789012', second='12345678-1234-4234-a123-123456789013'
 await db.put('project:northstar-goods','public_research',{id:first,sources:[
  {kind:'opened',title:'A',url:'https://example.org/a',text:'Hecho de ensayo.'},
  {kind:'headline',title:'Titular',url:'https://example.net/head'}]})
 await db.put('project:northstar-goods','public_research',{id:second,sources:[
  {kind:'opened',title:'B',url:'https://example.com/b',text:'Otra medición de ensayo.'}]})
 t.mock.method(globalThis,'fetch',async()=>{throw Error('No debe salir a red')})
 const body={operation:'contrast',reports:[first,second]}
 assert.equal((await request('research-projects/moonleaf-studio',body)).status,404)
 const result=await api('research-projects/northstar-goods',body)
 assert.equal(result.state,'contrast_ready')
 assert.equal(result.referencesOnly,1)
 assert.deepEqual(result.sources.map(x=>x.citation),[1,2])
 assert.equal(globalThis.fetch.mock.callCount(),0)
})

test('el trabajo visual usa un permiso exacto y el plan solo puede leer su comprobante verificado',async()=>{
 const {api,env,request}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_VISUAL:'1',
  CLARA_P02_VISUAL_APPS:JSON.stringify({'northstar-goods':{fixture:{origin:'http://127.0.0.1:9000',
   entry:'/',getPaths:['/'],controls:{result:{selector:'#result',operations:['verify']}}}}})})
 await api('workspaces')
 const route='visual-projects/northstar-goods'
 const body={operation:'prepare',app:'fixture',steps:[{control:'result',operation:'verify',text:'resultado ficticio'}]}
 let executions=0
 env.visualRun=async(_app,steps)=>{executions++;assert.equal(steps[0].text,'resultado ficticio');return {ok:true}}
 assert.equal((await request('visual-projects/moonleaf-studio',body)).status,403)
 const row=await api(route,body)
 assert.equal((await api(route))[0].steps[0].operation,'verify')
 await tick(env)
 assert.equal(executions,0)
 assert.equal((await request(route,{operation:'approve',id:row.id,authorize:true},'test-agent')).status,401)
 await api(route,{operation:'approve',id:row.id,authorize:true})
 await tick(env)
 await tick(env)
 assert.equal(executions,1)
 const plan=await api(w+'/plan',{autonomous:true,objective:'Verificar',expected:'Comprobante visual',
  steps:[{id:'verificar',title:'Leer comprobante',after:[],tool:'visual_verify',args:{id:row.id}}]})
 await tick(env)
 assert.equal((await api(w+'/plan'))[0].id,plan.id)
 assert.deepEqual((await api(w+'/plan'))[0].steps[0].result,{id:row.id,app:'fixture',state:'done'})
})

test('agenda natural identifica una instancia exacta, conserva duración y exige confirmar el cambio',async(t)=>{
 const {api}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_CALENDAR:'1',
  CLARA_P02_CALENDARS:JSON.stringify({'northstar-goods':'fake@example.test'}),
  CLARA_GOOGLE_CLIENT_ID:'fixture',CLARA_GOOGLE_CLIENT_SECRET:'fixture',CLARA_GOOGLE_REFRESH_TOKEN:'fixture'})
 await api('workspaces')
 const parser=calendarTextDraft('Agendame revisión mañana a las 15:00',{})
 const date=parser.start.slice(0,10)
 const event={id:'serie_instancia',recurringEventId:'serie',summary:'Revisión',etag:'"revision-fixture"',
  start:{dateTime:date+'T15:00:00-03:00'},end:{dateTime:date+'T15:45:00-03:00'}}
 let writes=0,saved
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.includes('oauth2'))return Response.json({access_token:'fake'})
  if(options.method==='PATCH'||options.method==='DELETE'){writes++;if(options.method==='DELETE')return new Response(null,{status:204});saved={...event,...JSON.parse(options.body)};return Response.json(saved)}
  return Response.json(url.includes('?')?{items:[event]}:saved)
 })
 const route='calendar-preview/northstar-goods'
 const list=await api(route,{op:'submit',text:'¿Qué tengo mañana?'})
 assert.equal(list.status,'listed')
 const edit=await api(route,{op:'submit',text:'Reprogramá revisión mañana a las 15:00; pasado mañana a las 16:00'})
 assert.equal(edit.action.eventId,'serie_instancia')
 assert.equal(edit.action.end.slice(-5),'16:45')
 assert.equal(writes,0)
 assert.equal((await api(route,{op:'confirm',id:edit.id,authorize:true})).state,'done')
 const cancel=await api(route,{op:'submit',text:'Cancelá revisión mañana a las 15:00'})
 assert.equal(cancel.action.operation,'cancel')
 assert.equal(writes,1)
 assert.equal((await api(route,{op:'confirm',id:cancel.id,authorize:true})).state,'done')
 assert.equal(writes,2)
})

test('el adjunto de correo se guarda solo bajo su UID y huella registrada, sin duplicarlo',async()=>{
 const {api,db,env}=setup(sqlite(),{CLARA_STRICT_APPROVALS:'1',CLARA_P02_MAIL:'1',
  CLARA_P02_MAIL_PERMISSIONS:JSON.stringify({'northstar-goods':{read:true,draft:false,send:false}}),
  CLARA_P02_MAIL_ACCOUNTS:JSON.stringify({'northstar-goods':{user:'owner@example.test'}})})
 await api('workspaces')
 const bytes=Buffer.from('nota de ensayo'), digest=await crypto.subtle.digest('SHA-256',bytes)
 const sha256=Buffer.from(digest).toString('hex')
 const file={part:0,name:'nota.txt',sha256,size:bytes.length}
 const provider=async(_env,command)=>command.action==='read'?
  [{uid:'17',validity:'9',subject:'Revisión de presupuesto',text:'Fecha límite',attachments:[file]}]:
  {...file,base64:bytes.toString('base64')}
 const action={operation:'save-attachment',authorize:true,uid:'17',validity:'9',part:0,sha256}
 await assert.rejects(projectMail(db,env,'northstar-goods','POST',action,provider),{status:409})
 const inbox=await projectMail(db,env,'northstar-goods','POST',{operation:'read',authorize:true},provider)
 assert.equal(inbox.notices.length,1)
 const first=await projectMail(db,env,'northstar-goods','POST',action,provider)
 const second=await projectMail(db,env,'northstar-goods','POST',action,provider)
 assert.equal(first.id,second.id)
 assert.equal((await api(w+'/attachment')).length,1)
 assert.deepEqual(await api(other+'/attachment'),[])
})

test('la investigación programada ejecuta la consulta aprobada una sola vez y deja evidencia para el plan',async(t)=>{
 const {api,request,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_RESEARCH:'1'})
 await api('workspaces')
 let outbound=0
 t.mock.method(globalThis,'fetch',async(url)=>{
  outbound++
  if(url.includes('/page/summary/'))return Response.json({extract:'La fuente está abierta.'})
  if(url.includes('es.wikipedia.org'))return Response.json({pages:[{key:'Edicion',title:'Edición'}]})
  return new Response('<rss/>')
 })
 const path='research-projects/northstar-goods'
 const schedule={operation:'schedule',query:'Industria editorial',due:new Date().toISOString(),authorizePublicQuery:true}
 assert.equal((await request(path,schedule,'test-agent')).status,401)
 const job=await api(path,schedule)
 assert.equal(outbound,0)
 await tick(env)
 await tick(env)
 assert.equal(outbound,3)
 const [current]=await api(path,{operation:'jobs'})
 assert.equal(current.state,'done')
 const plan=await api(w+'/plan',{autonomous:true,objective:'Revisar',expected:'Informe',
  steps:[{id:'verificar',title:'Leer comprobante',after:[],tool:'research_verify',args:{id:job.id}}]})
 await tick(env)
 assert.equal((await api(w+'/plan'))[0].id,plan.id)
 assert.deepEqual((await api(w+'/plan'))[0].steps[0].result,{id:job.id,report:current.report,state:'done'})
})

test('Telegram recupera avisos confirmados sin repetir Calendar y deja los inciertos en revisión',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',
  CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8'})
 await api('workspaces')
 const binding=await api('telegram-projects',{thread:0,project:'northstar-goods'})
 const base={binding:binding.id,bindingAt:binding.at,project:'northstar-goods',thread:0,chat:'8',
  expires:Date.now()+60000,startedAt:'2000-01-01T00:00:00Z',state:'applying'}
 for(const id of ['fixture-exacto','fixture-incierto']){
  await db.put('owner','telegram_calendar_draft',{...base,id,eventId:id})
  if(id==='fixture-exacto')await db.put('project:northstar-goods','calendar_dispatch',{id,state:'done',receipt:{provider:'google-calendar'}})
 }
 const messages=[]
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  assert.match(url,/sendMessage$/)
  messages.push(JSON.parse(options.body).text)
  return Response.json({ok:true,result:{message_id:31}})
 })
 await deliverProjectTelegram(db,env)
 await deliverProjectTelegram(db,env)
 assert.deepEqual(messages,['Cambio confirmado por Calendar.','No pude verificar el cambio pendiente. Revisá la agenda antes de repetirlo.'])
 assert.equal((await db.get('owner','telegram_calendar_draft','fixture-incierto')).state,'review')
})

test('código requiere permiso exacto, conserva el proyecto y registra revisión sin fusionar',async()=>{
 const gpu={at:Date.now(),ramFreeMiB:12000,cpuPercent:10,gpus:[{id:'fixture',name:'RTX 3060',freeMiB:12000,temperature:50}],
  models:[],studioActive:false,inferenceActive:false}
 const repo={path:'F:/fixture',read:['src/data.mjs'],edit:['src/main.mjs'],test:['check.mjs']}
 const {api,request}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',
  CODE_CONFIG:{cache:'C:/fixture',projects:{'northstar-goods':{demo:repo}}}})
 await api('workspaces')
 const where='code-projects/northstar-goods'
 assert.equal((await request('code-projects/moonleaf-studio',{operation:'prepare',repository:'demo',task:'Ejemplo'})).status,403)
 const draft=await api(where,{operation:'prepare',repository:'demo',task:'Actualizar la función ficticia'})
 assert.equal((await request('agent/code/claim',{},'test-agent')).status,409)
 const {reservation}=await api('agent/resources/acquire',{lane:'inference',consumer:'agent',telemetry:gpu,
  requirements:{ramMiB:2048,gpus:[]}},'test-agent')
 const gpuLease=reservation.lease
 assert.deepEqual(await api('agent/code/claim',{gpuLease},'test-agent'),{})
 await api(where,{operation:'approve',id:draft.id,authorize:true})
 const {job}=await api('agent/code/claim',{gpuLease},'test-agent')
 assert.equal(job.project,'northstar-goods')
 assert.deepEqual(await api('agent/code/claim',{gpuLease},'test-agent'),{})
 const ref={gpuLease,id:job.id,lease:job.lease,project:job.project}
 assert.equal((await request('agent/code/check',{...ref,project:'moonleaf-studio'},'test-agent')).status,409)
 await api('agent/code/check',{...ref,stage:'test'},'test-agent')
 const commit='a'.repeat(40)
 await api('agent/code/result',{...ref,commit,patch:'diff --git a/main.mjs b/main.mjs\n+prueba'},'test-agent')
 assert.equal((await request(where,{operation:'review',id:job.id,commit:'incorrecto',authorize:true})).status,409)
 assert.equal((await api(where,{operation:'review',id:job.id,commit,authorize:true})).status,'reviewed')
})

test('la recuperación de recursos rechaza si la reserva cambió tras verificarla',async()=>{
 const {api,request,db}=setup()
 await db.put('core-resources','lease',{id:'gpu',lane:'inference',consumer:'agent',expires:1,lease:'expired'})
 const body={lane:'inference',consumer:'agent',stopConfirmed:true,expectedExpires:2,telemetry:{
  at:Date.now(),ramFreeMiB:20000,cpuPercent:4,studioActive:false,inferenceActive:false,models:[],
  gpus:[{id:'fixture',name:'RTX 3060',freeMiB:12000,temperature:44}]},requirements:{ramMiB:2048,gpus:[]}}
 assert.equal((await api('resources/recover',body)).reservation,null)
 assert.equal((await db.get('core-resources','lease','gpu')).lease,'expired')
})

test('Telegram autoriza código por proyecto y no duplica borradores',async()=>{
 const repo={path:'F:/fixture',read:['src/data.mjs'],edit:['src/main.mjs'],test:['check.mjs']}
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',
  CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8',
  CODE_CONFIG:{cache:'C:/fixture',projects:{'northstar-goods':{demo:repo}}}})
 await api('workspaces'); await api('telegram-projects',{thread:0,project:'northstar-goods'})
 const send=(update_id,text)=>receiveProjectTelegram(db,env,{update_id,message:{text,chat:{id:8,type:'private'},from:{id:7}}})
 await send(123,'/codigo preparar demo Mejorar resumen'); await send(123,'/codigo preparar demo Mejorar resumen')
 const rows=await api('code-projects/northstar-goods'); assert.equal(rows.jobs.length,1); assert.equal(rows.jobs[0].status,'draft')
 await send(124,'/codigo aprobar '+rows.jobs[0].id)
 assert.equal((await api('code-projects/northstar-goods')).jobs[0].status,'queued')
 await api('telegram-projects',{thread:0,project:'moonleaf-studio'})
 await send(125,'/codigo cancelar '+rows.jobs[0].id)
 assert.equal((await api('code-projects/northstar-goods')).jobs[0].status,'queued')
})

test('administración suma centavos por moneda y mantiene aislamiento',async()=>{
 const {api,request}=setup()
 const base={currency:'ARS',title:'Ejemplo ficticio',day:'2026-12-17'}
 await api(w+'/ledger',{...base,type:'income',cents:1050})
 await api(w+'/ledger',{...base,type:'expense',cents:333})
 await api(w+'/ledger',{...base,type:'income',currency:'USD',cents:500})
 assert.equal((await api(w+'/ledger')).totals.ARS.net,717)
 assert.equal((await api(w+'/ledger')).totals.USD.net,500)
 assert.deepEqual((await api(other+'/ledger')).entries,[])
 assert.equal((await request(w+'/ledger',{...base,type:'expense',cents:1.25})).status,400)
})

test('dirección consulta prioridades solo con autorización vigente',async()=>{
 const {api}=setup()
 await api(w+'/plan',{objective:'Objetivo ficticio',expected:'Resultado',priority:7,steps:[{id:'primer-paso',title:'Revisión',after:[]}]})
 assert.equal((await api('workspaces/direccion/briefing')).priorities.length,0)
 await api('workspaces/direccion/grant',{op:'grant',project:'northstar-goods',minutes:10})
 assert.equal((await api('workspaces/direccion/briefing')).priorities[0].objective,'Objetivo ficticio')
 await api('workspaces/direccion/grant',{op:'revoke',project:'northstar-goods'})
 assert.equal((await api('workspaces/direccion/briefing')).priorities.length,0)
})

test('configuración de integraciones exige propietario y servicio local',async()=>{
 const {api,request}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',integrationSettings:(method,body)=>({method,body})})
 assert.equal((await request('integration-settings',{},'test-agent')).status,401)
 assert.equal((await api('integration-settings',{telegram:true})).body.telegram,true)
})

test('brief creativo se conserva dentro de su proyecto',async()=>{
 const {api}=setup()
 await api(w+'/creative-brief',{title:'Campaña ficticia',text:'Guion, identidad y referencia de prueba.'})
 assert.equal((await api(w+'/creative-brief')).length,1)
 assert.deepEqual(await api(other+'/creative-brief'),[])
})

test('agenda reconoce fecha primero y evento nombrado en formato de 24 horas',()=>{
 const result=calendarTextDraft('Agendame mañana a las 15 un evento llamado Prueba Clara',{},new Date('2026-12-21T12:00:00Z'))
 assert.equal(result.title,'Prueba Clara');assert.equal(result.start,'2026-12-22T15:00');assert.equal(result.end,'2026-12-22T15:30')
})

test('Telegram agenda personal explícita desde Dirección y evita duplicados',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',
  CLARA_P02_TG_CALENDAR:'1',CLARA_P02_TG_CALENDAR_DIRECT:'1',CLARA_P02_CALENDAR:'1',CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8',
  CLARA_P02_CALENDARS:JSON.stringify({personal:'fake@example.test'}),CLARA_GOOGLE_CLIENT_ID:'fixture',CLARA_GOOGLE_CLIENT_SECRET:'fixture',CLARA_GOOGLE_REFRESH_TOKEN:'fixture'})
 await api('workspaces');await api('telegram-projects',{thread:0,project:'direccion'})
 let written=0,saved
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.includes('oauth2'))return Response.json({access_token:'fake'})
  if(options.method==='POST'){written++;saved=JSON.parse(options.body);return Response.json(saved)}
  return Response.json(url.includes('?')?{items:[]}:saved)
 })
 const update={update_id:321,message:{chat:{id:8,type:'private'},from:{id:7},text:'Agendame mañana a las 15 un evento llamado Prueba Clara'}}
 await receiveProjectTelegram(db,env,update);await receiveProjectTelegram(db,env,update)
 assert.equal(written,1)
 assert.equal((await db.list('project:personal','calendar_dispatch')).length,1)
 assert.equal((await db.list('project:direccion','calendar_dispatch')).length,0)
})

test('informe diario programado se crea una vez y filtra permisos al entregar',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',CLARA_P02_DAILY_BRIEFING:'1',CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8'})
 await api('workspaces');await api('telegram-projects',{thread:0,project:'direccion'})
 await api(w+'/plan',{objective:'Plan privado ficticio',expected:'Resultado',priority:7,steps:[{id:'primer-paso',title:'Revisión',after:[]}]})
 await api('workspaces/direccion/grant',{op:'grant',project:'northstar-goods',minutes:10})
 const {queueDailyBriefing}=await import('./telegram-projects.ts')
 await queueDailyBriefing(db,env);await queueDailyBriefing(db,env)
 await api('workspaces/direccion/grant',{op:'revoke',project:'northstar-goods'})
 let sent=0
 t.mock.method(globalThis,'fetch',async(url,options)=>{sent++;assert.doesNotMatch(JSON.parse(options.body).text,/Plan privado ficticio/);return Response.json({ok:true,result:{message_id:1}})})
 await deliverProjectTelegram(db,env);await queueDailyBriefing(db,env);await deliverProjectTelegram(db,env)
 assert.equal(sent,1)
})

test('prefijo personal dirige agenda a herramienta y exige comprobante de lectura posterior',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_TELEGRAM:'1',CLARA_P02_TG_CALENDAR:'1',CLARA_P02_TG_CALENDAR_DIRECT:'1',CLARA_P02_CALENDAR:'1',CLARA_TELEGRAM_TOKEN:'123:fixture',CLARA_TELEGRAM_USER:'7',CLARA_TELEGRAM_CHAT:'8',CLARA_P02_CALENDARS:JSON.stringify({personal:'fake@example.test'})})
 await api('workspaces');await api('telegram-projects',{thread:0,project:'direccion'})
 let writes=0,saved
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.includes('oauth2'))return Response.json({access_token:'fake'})
  if(options.method==='POST'){writes++;saved=JSON.parse(options.body);return Response.json(saved)}
  return Response.json(url.includes('?')?{items:[]}:saved)
 })
 const text='Desde Asistencia personal: Agendame mañana a las 15 un evento llamado Prueba Clara'
 await receiveProjectTelegram(db,env,{update_id:998,message:{chat:{id:8,type:'private'},from:{id:7},text}})
 assert.equal(writes,1);assert.equal((await db.list('project:direccion','chat')).length,0)
 const receipt=(await db.list('project:personal','calendar_dispatch'))[0]
 assert.equal(receipt.state,'done');assert.equal(receipt.receipt.provider,'google-calendar')
 const panel=await api('workspaces/direccion/chat',{text})
 assert.equal(panel.actionStatus,'completed');assert.equal(writes,1)
 const list=await api('workspaces/direccion/chat',{text:'¿Qué tengo agendado para mañana?'})
 assert.equal(list.actionStatus,'completed')
})

test('el proveedor sin lectura comprobable queda en revisión y el agente no confirma acciones',async(t)=>{
 const {api,db,env}=setup(sqlite(),{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_P02_CALENDAR:'1',CLARA_P02_CALENDARS:JSON.stringify({personal:'fake@example.test'})})
 await api('workspaces');t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(url.includes('oauth2'))return Response.json({access_token:'fake'})
  if(options.method==='POST')return Response.json(JSON.parse(options.body))
  return url.includes('?')?Response.json({items:[]}):new Response(null,{status:404})
 })
 const action=await api('workspaces/personal/chat',{text:'Agendame mañana a las 15 un evento llamado Prueba Clara'})
 assert.equal(action.actionStatus,'pending');assert.equal(action.receipt,null)
 await api(w+'/chat',{text:'Hola Clara'})
 const {job}=await api('agent/claim',{ready:true},'test-agent')
 await api('agent/result',{project:job.project,id:job.id,lease:job.lease,answer:'Ya he enviado el correo.'},'test-agent')
 const result=(await api(w+'/chat')).at(-1);assert.equal(result.actionStatus,'not_executed');assert.match(result.answer,/No puedo confirmar/)
})

test('memoria explícita de Dirección entra en el contexto sin depender de coincidencia léxica',async()=>{
 const {api}=setup()
 await api('workspaces/direccion/memory',{title:'Objetivo ficticio',text:'Prioridad económica de prueba.'})
 await api('workspaces/direccion/chat',{text:'¿Qué recordás de mí?'})
 const claimed=await api('agent/claim',{ready:true},'test-agent')
 assert.equal(claimed.context.memories[0].text,'Prioridad económica de prueba.')
})
