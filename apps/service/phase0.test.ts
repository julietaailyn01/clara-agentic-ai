import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,readdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {sqlite} from './local.ts'
import {Store} from './store.ts'
import {cycle,renew,recover} from './stability.ts'
import {journal,transitions} from './journal.ts'
import {claimTask,finishTask} from './jobs.ts'
import {claimStudio} from './studio-jobs.ts'
import {claimVisual} from './visual.ts'
import worker,{tick} from './worker.ts'

test('un ciclo lento excluye al siguiente y aísla errores',async()=>{
  const db={},events=[]
  let release
  const wait=new Promise(resolve=>release=resolve)
  const first=cycle(db,{slow:()=>wait,broken:()=>{throw Error()},last:()=>events.push('last')},e=>events.push(e.result))
  assert.equal(await cycle(db,{duplicate:()=>assert.fail()}),false)
  release()
  assert.ok(await first)
  assert.ok(events.includes('adapter_failed')&&events.includes('last'))
  assert.ok(await cycle(db,{}))
})

test('renueva cuatro reservas y rechaza identidad equivocada y vencimiento',async()=>{
  const db=new Store(sqlite()),now=Date.now()
  for(const [kind,id] of [['task','studio'],['task','draft'],['visual','visual'],['chat','chat']]){
    const row={id,status:'running',state:'running',lease:'one',leaseUntil:now+1,expires:new Date(now+1).toISOString()}
    await db.put('owner',kind,row)
    assert.equal(await renew(db,{kind,id,lease:'two'},now),false)
    assert.equal(await renew(db,{kind,id,lease:'one'},now+2),false)
    for(let step=0;step<10;step++)assert.ok(await renew(db,{kind,id,lease:'one'},now+step*45000))
    const next=await db.get('owner',kind,id)
    assert.ok((kind==='visual'?next.leaseUntil:Date.parse(next.expires))>now+450000)
  }
})

test('recupera trabajo puro y aparta acciones de resultado incierto',async()=>{
  const db=new Store(sqlite()),old=new Date(0).toISOString()
  for(const kind of ['code','codex','draft','studio-video'])
    await db.put('owner','task',{id:kind,kind,status:'running',phase:'queued',expires:old})
  assert.equal((await claimTask(db)).kind,'draft')
  assert.equal((await claimStudio(db)).kind,'studio-video')
  for(const id of ['code','codex'])assert.equal((await db.get('owner','task',id)).status,'review')
  await db.put('owner','visual',{id:'v',state:'running',leaseUntil:1})
  assert.equal(await claimVisual(db),null)
  for(const [kind,status] of [['chat','applying'],['reminder','sending'],['publication','working']])
    await db.put('owner',kind,{id:kind,status,attemptAt:old,startedAt:old})
  await recover(db,Date.now())
  for(const kind of ['chat','reminder','publication'])
    assert.match((await db.get('owner',kind,kind)).status,/review/)
})

test('entrega incierta no se repite en ciclos simultáneos o posteriores',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async()=>{calls++;throw Error('simulado')})
  const env={DB:sqlite(),CLARA_TELEGRAM_CHAT:'1',CLARA_TELEGRAM_USER:'1',CLARA_TELEGRAM_TOKEN:'mock'}
  const db=new Store(env.DB)
  await db.put('owner','reminder',{id:'r',status:'pending',chatId:1,due:new Date(0).toISOString()})
  await Promise.all([tick(env),tick(env)])
  await tick(env)
  assert.equal(calls,1)
  assert.equal((await db.get('owner','reminder','r')).status,'delivery_review')
})

test('dos resultados simultáneos de chat generan un solo envío simulado',async t=>{
  let calls=0
  t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({ok:true,result:{message_id:1}})})
  const env={DB:sqlite(),CLARA_AGENT_TOKEN:'test',CLARA_TELEGRAM_CHAT:'1',CLARA_TELEGRAM_USER:'1',CLARA_TELEGRAM_TOKEN:'mock'}
  const db=new Store(env.DB)
  await db.put('owner','chat',{id:'c',chatId:1,status:'running',lease:'a',expires:new Date(Date.now()+20000).toISOString()})
  const send=()=>worker.fetch(new Request('http://localhost/api/agent/result',{method:'POST',
    headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify({id:'c',lease:'a',answer:'ok'})}),env)
  assert.deepEqual((await Promise.all([send(),send()])).map(r=>r.status).sort(),[200,409])
  assert.equal(calls,1)
})

test('traza correlacionada sin contenido, con rotación acotada',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'clara-events-')),source=sqlite(),db=new Store(source)
  source.transition=transitions(journal(dir))
  await db.put('owner','task',{id:'privado',text:'privado',status:'pending',kind:'draft'})
  const job=await claimTask(db)
  await finishTask(db,{...job,model:'qwen3:14b',output:'privado'})
  const raw=readFileSync(join(dir,'events.jsonl'),'utf8')
  assert.ok(!raw.includes('privado')&&!raw.includes(job.lease))
  const [a,b]=raw.trim().split('\n').map(s=>JSON.parse(s))
  assert.equal(a.event,'start')
  assert.equal(b.event,'finish')
  assert.equal(a.operation,b.operation)
  assert.equal(b.model,'qwen3:14b')
  assert.ok(b.durationMs>=0&&b.rssBytes>0)
  const log=journal(dir,1)
  for(let i=0;i<10;i++)log({component:'chat',event:'start'})
  assert.equal(readdirSync(dir).length,5)
})
