import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {sqlite} from './local.ts'
import {Store} from './store.ts'
import worker from './worker.ts'


test('procesos separados, exclusión, interrupción y recuperación autorizada',async t=>{
 const env={DB:sqlite(),LOCAL_SIM:'1',CLARA_AGENT_TOKEN:'agent',CLARA_OWNER_TOKEN:'owner',CLARA_GPU_COORDINATION:'1'}
 const db=new Store(env.DB)
 const server=createServer(async(req,res)=>{
  try{
   const chunks=[]
   for await(const bytes of req)chunks.push(bytes)
   const response=await worker.fetch(new Request('http://127.0.0.1'+req.url,{
    method:req.method,headers:req.headers,body:req.method==='POST'?Buffer.concat(chunks):undefined}),env)
   res.writeHead(response.status, Object.fromEntries(response.headers))
   res.end(Buffer.from(await response.arrayBuffer()))
  }catch{res.writeHead(500).end()}
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 const url='http://127.0.0.1:'+server.address().port
 t.after(()=>{server.closeAllConnections();server.close()})
 async function actor(path,body,hold=false){
  const source=await import('node:fs/promises').then(fs=>fs.readFile(new URL('gpu-consumer.fixture.mjs',import.meta.url),'utf8'))
  const child=spawn(process.execPath,['--input-type=module','-e',source,JSON.stringify({url,path,body,hold})],
    {stdio:['ignore','pipe','pipe'],windowsHide:true})
  t.after(()=>{if(child.exitCode===null)child.kill()})
  const [bytes]=await once(child.stdout,'data')
  const reply=JSON.parse(bytes.toString())
  assert.notEqual(reply.pid,process.pid)
  return {...reply,child}
 }
 const sample=overrides=>({at:Date.now(),gpus:[{id:'a',name:'RTX 3060',freeMiB:8000,temperature:48}],
  ramFreeMiB:8000,cpuPercent:30,models:[],studioActive:false,inferenceActive:false,...overrides})
 const req=(consumer,lane,overrides)=>({consumer,lane,telemetry:sample(overrides),requirements:{ramMiB:2000,gpus:[]}})
 const first=await actor('resources/acquire',req('agent','inference'),true)
 const lease=first.data.reservation.lease
 assert.ok(lease)
 assert.equal((await actor('resources/acquire',req('studio','multimedia'))).data.reservation,null)
 assert.equal((await actor('resources/update',{op:'renew',lease})).data.ok,true)
 assert.equal((await actor('resources/update',{op:'release',lease,telemetry:sample({models:['qwen3:14b']})})).data.ok,false)
 assert.equal((await actor('resources/update',{op:'release',lease,telemetry:sample()})).data.ok,true)
 const studio=await actor('resources/acquire',req('studio','multimedia'),true)
 await db.put('owner','task',{id:'render',kind:'studio-video',status:'pending',phase:'queued'})
 assert.equal((await actor('studio/claim',{gpuLease:studio.data.reservation.lease})).data.job.id,'render')
 assert.equal((await actor('resources/acquire',req('visual','multimedia',{studioActive:true}))).data.reservation,null)
 const exited=once(studio.child,'exit')
 studio.child.kill()
 await exited
 const row=await db.get('core-resources','lease','gpu')
 await db.change('core-resources','lease',row,{...row,expires:Date.now()-1})
 assert.equal((await actor('resources/acquire',{...req('visual','multimedia'),recover:true})).data.reservation,null)
 const recover=async(overrides,stopConfirmed)=>fetch(url+'/api/resources/recover',{method:'POST',
  headers:{Authorization:'Bearer owner','Content-Type':'application/json'},body:JSON.stringify({...req('visual','multimedia',overrides),stopConfirmed})})
 assert.equal((await recover({},false)).status,409)
 assert.equal((await (await recover({studioActive:true},true)).json()).reservation,null)
 const visual=(await (await recover({},true)).json()).reservation
 assert.ok(visual?.lease)
 await db.put('owner','visual',{id:'visual-test',state:'queued'})
 assert.equal((await actor('studio/update',{gpuLease:studio.data.reservation.lease,id:'render'})).status,409)
 const runner=new URL('../../agent/visual-runner.mjs',import.meta.url).href
 const code="const {visualCycle}=await import("+JSON.stringify(runner)+");"+
  "const lease="+JSON.stringify(visual)+";"+
  "const telemetry="+JSON.stringify(sample())+";"+
  "const ok=await visualCycle({useCoordinator:true,bridge:async(op,active)=>{"+
  "if(op==='acquire')return lease;"+
  "const r=await fetch(process.env.CLARA_API_URL+'/api/agent/resources/update',{method:'POST',"+
  "headers:{Authorization:'Bearer agent','Content-Type':'application/json'},body:JSON.stringify({op,lease:active.lease,telemetry})});return (await r.json()).ok;},"+
  "executeJob:async(job,post)=>{if(job.id!=='visual-test')throw Error('job');"+
  "await post('result',{id:job.id,lease:job.lease,state:'failed',note:'Backend local de prueba'});}});if(!ok)process.exitCode=1"
 const child=spawn(process.execPath,['--input-type=module','-e',code],
  {stdio:['ignore','pipe','pipe'],windowsHide:true,env:{...process.env,CLARA_API_URL:url,CLARA_AGENT_TOKEN:'agent',CLARA_GPU_COORDINATION:'1'}})
 t.after(()=>{if(child.exitCode===null)child.kill()})
 const [status]=await once(child,'exit')
 assert.equal(status,0)
 assert.equal((await db.get('owner','visual','visual-test')).state,'failed')
 assert.equal((await db.get('core-resources','lease','gpu')).lease,null)
})
