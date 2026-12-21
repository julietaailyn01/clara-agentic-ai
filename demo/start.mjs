import {createServer} from 'node:http'
import {randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import worker from '../apps/service/worker.ts'
import {sqlite} from '../apps/service/local.ts'
import {Store} from '../apps/service/store.ts'
import {workspaces,workspaceAPI,claimProjectChat,finishProjectChat,advancePlans} from '../apps/service/workspaces.ts'

// A self-contained in-memory demonstration. No production paths, network integrations or model calls.
const port=Number(process.env.CLARA_DEMO_PORT??8797)
const token=randomBytes(32).toString('hex')
const panel=new URL('../apps/panel/',import.meta.url)
const assetNames=new Set(['index.html','panel.js','markdown.js','video.js','style.css'])
const db=new Store(sqlite())
const env={DB:db.db,LOCAL_SIM:'1',CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_OWNER_TOKEN:token,
 CLARA_AGENT_TOKEN:randomBytes(32).toString('hex'),ASSETS:{fetch(request){
  const name=new URL(request.url).pathname.slice(1)||'index.html'
  if(!assetNames.has(name))return new Response('Not found',{status:404})
  const type=name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html'
  return new Response(readFileSync(new URL(name,panel)),{headers:{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'}})
 }}}
await workspaces(db)
await workspaceAPI(db,env,'POST','northstar-goods/memory',{title:'Quarterly priority',text:'Fictional company: reduce packaging waste by 15%.'})
await workspaceAPI(db,env,'POST','northstar-goods/objective',{title:'Pilot objective',text:'Compare three packaging suppliers with a fictional budget.'})
await workspaceAPI(db,env,'POST','northstar-goods/plan',{objective:'Find unit economics',expected:'A verified calculation',priority:6,autonomous:true,steps:[{id:'unit-cost',title:'Compute unit cost',after:[],tool:'calculate',args:{op:'divide',a:120,b:4}}]})
const server=createServer(async(req,res)=>{
 try{
  const chunks=[];let bytes=0
  for await(const chunk of req){bytes+=chunk.length;if(bytes>128000){res.writeHead(413).end();return}chunks.push(chunk)}
  const response=await worker.fetch(new Request('http://127.0.0.1:'+port+req.url,{method:req.method,headers:req.headers,body:req.method==='POST'?Buffer.concat(chunks):undefined}),env)
  res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))
 }catch{res.writeHead(500).end('Demo request failed')}
})
let running=false
const interval=setInterval(async()=>{
 if(running)return;running=true
 try{
  await advancePlans(db)
  const claimed=await claimProjectChat(db,false)
  if(claimed.job){
   const {job,context}=claimed
   // Explicit fixture: demonstrates the same state transitions and scoped recall without claiming real inference.
   if(job.purpose==='plan'||job.purpose==='replan')await finishProjectChat(db,{project:job.project,id:job.id,lease:job.lease,error:'invalida'})
   else await finishProjectChat(db,{project:job.project,id:job.id,lease:job.lease,model:'demo-fixture',answer:'[DEMO FIXTURE — no LLM inference] Retrieved project memory: '+(context.memories.map(m=>m.text).join(' | ')||'No matching memory.')})
  }
 }finally{running=false}
},500)
server.listen(process.argv.includes('--smoke')?0:port,'127.0.0.1');await once(server,'listening')
if(process.argv.includes('--smoke')){
 try{
  const endpoint='http://127.0.0.1:'+server.address().port
  const get=async path=>{const r=await fetch(endpoint+'/api/'+path,{headers:{Authorization:'Bearer '+token}});assert.equal(r.status,200);return r.json()}
  assert.equal((await get('workspaces/northstar-goods/memory')).length,1)
  assert.equal((await get('workspaces/moonleaf-studio/memory')).length,0)
  assert.equal((await fetch(endpoint)).status,200)
  assert.equal((await fetch(endpoint+'/api/workspaces')).status,401)
  const created=await fetch(endpoint+'/api/workspaces/northstar-goods/chat',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({text:'What is the quarterly priority?'})})
  assert.equal(created.status,200)
  let row
  for(let i=0;i<10;i++){await new Promise(resolve=>setTimeout(resolve,250));row=(await get('workspaces/northstar-goods/chat')).at(-1);if(row?.status==='done')break}
  assert.equal(row.status,'done');assert.match(row.answer,/DEMO FIXTURE/);assert.match(row.answer,/packaging waste/)
  const plan=(await get('workspaces/northstar-goods/plan'))[0];assert.equal(plan.steps[0].state,'done')
  console.log('Demo smoke passed: panel, authentication, fictional records and project isolation.')
 }finally{clearInterval(interval);server.closeAllConnections();server.close()}
}else console.log('Local demonstration (simulated inference): http://127.0.0.1:'+port+'\nPanel token (generated for this session): '+token+'\nCtrl+C to stop.')
