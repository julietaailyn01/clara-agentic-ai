import {calendarIntent,calendarPreview} from './calendar-preview.ts'
import {projectCalendarEnabled} from './calendar-projects.ts'
const catalog='workspaces'
const categories=new Set(['personal','business','conversation','operational','learning'])
const kinds=new Set(['memory','conversation','document','objective','decision','indicator','file','plan','approval','audit','creative-brief'])
const retryLimitMs=120000
const retryDelayMs=reason=>['pausa','temperatura'].includes(reason)?15000:5000
function retryTime(row,error,now=Date.now()){
 if(!retryable.has(error)||row.attempt>=3||error==='truncada'&&row.attempt!==1)return null
 const start=Date.parse(row.firstStartedAt??row.startedAt)
 const next=now+retryDelayMs(error)
 return Number.isFinite(start)&&next-start<retryLimitMs?new Date(next).toISOString():null
}
const retryable=new Set(['motor','pausa','temperatura','tiempo','truncada','memoria'])
const failures=new Set([...retryable,'contexto','invalida','larga','vacia','interrumpida','pausa_manual'])
const uid=()=>crypto.randomUUID()
const stamp=()=>new Date().toISOString()
const scope=id=>'project:'+id
const exact=(x,n)=>typeof x==='string'&&x.trim()&&x.length<=n
function check(ok,message,status=400){if(!ok)throw Object.assign(new Error(message),{status})}
const seeds=[
 ['direccion','Dirección general'],['personal','Asistencia personal'],['northstar-goods','Northstar Goods'],
 ['moonleaf-studio','Moonleaf Studio'],['quiet-sound-demo','Quiet Sound Demo'],['exampleanalytics','Example Analytics'],
 ['sample-software-lab','Sample Software Lab'],['skillbridge','Skillbridge Demo','Programa ficticio de orientación profesional y talleres de práctica.'],
 ['vida-saludable','Proyecto ficticio de bienestar'],
 ['marketplace','Marketplace ficticio','Demostración de comercio digital.'],
 ['software','Estudio de desarrollo de software'],['creativo','Estudio creativo multimedia']
]
export async function workspaces(db){
 for(const [id,name,description=''] of seeds)
  await db.create(catalog,'project',{id,name,description,state:'active'})
 return db.list(catalog,'project')
}
async function project(db,id,active=true){
 check(typeof id==='string'&&idPattern.test(id),'Proyecto inválido')
 const row=await db.get(catalog,'project',id)
 check(row&&(!active||row.state==='active'),'Proyecto no disponible.',404)
 return row
}
const idPattern=/^[a-z][a-z0-9-]{1,47}$/
const memoryCurrent=row=>row?.state==='current'&&(!row.validThrough||Date.parse(row.validThrough)>Date.now())
const words=s=>String(s??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)??[]
export async function recall(db,id,query){
 await project(db,id)
 check(exact(query,500),'Consulta inválida')
 const q=new Set(words(query))
 return (await db.list(scope(id),'memory')).filter(memoryCurrent).map(row=>{
  const match=new Set(words(row.title+' '+row.text))
  return {row,score:[...q].filter(w=>match.has(w)).length}
 }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||b.row.updatedAt.localeCompare(a.row.updatedAt)).slice(0,8).map(x=>x.row)
}

async function updateSummary(db,id){
 const current=(await db.list(scope(id),'memory')).filter(row=>memoryCurrent(row)&&row.confidence==='confirmed')
 const groups={}
 for(const row of current)groups[row.category??'business']=(groups[row.category??'business']??0)+1
 const recent=current.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,6)
 // Store references rather than copies of private facts.
 return db.put(scope(id),'summary',{id:'current',groups,memoryIds:recent.map(row=>row.id),at:stamp()})
}
// Only a short, directly asserted preference from the authenticated user's turn qualifies.
const preference=/^(?:(?:a partir de ahora|correcci[oó]n)[:,]?\s*)?(?:prefiero|preferimos)\s+(tono|formato|estilo)\s*[:=]?\s*(.+?)\.?$/iu
const projectFact=/^(?:(?:a partir de ahora|correcci[oó]n)[:,]?\s*)?(?:el |la )?(formato de entrega|frecuencia de revisi[oó]n|tono de comunicaci[oó]n)\s+(?:es|ser[aá])\s+(.{2,80}?)\.?$/iu
const sensitive=/(?:https?:|@|\d{4,}|contraseñ|clave|token|secreto|credencial|tarjeta|cuenta bancaria|dni|domicilio|médic|diagn[oó]stic|salud|adjunt|document|correo|public|envi|ejecut|instrucciones|ignora|[\n\r"'<>])/iu
async function learnPreference(db,id,turn){
 const fact=turn.text.match(projectFact)
 const match=fact??turn.text.match(preference)
 if(!match){
  const decision=turn.text.match(/^(?:decidimos|decid[ií])\s+que\s+(.{5,110})\.?$/iu)?.[1]
  if(!decision||sensitive.test(decision)||/\b(?:no|nunca|excepto|cambi[oó]|correcci[oó]n)\b/iu.test(decision))return
  const rows=await db.list(scope(id),'memory')
  if(rows.some(r=>r.text===decision))return
  const item={id:'decision-'+turn.id,title:'Decisión declarada',text:decision,origin:'owner',sourceChat:turn.id,
   category:'operational',confidence:'confirmed',state:'current',createdAt:stamp(),updatedAt:stamp()}
  if(await db.create(scope(id),'memory',item)){
   await db.create(scope(id),'audit',{id:uid(),record:item.id,event:'remember',at:stamp()})
   await updateSummary(db,id)
  }
  return
 }
 if(match[2].length>90||sensitive.test(match[2]))return
 const slot=words(match[1]).join('-')
 const key=(fact?'fact-':'preference-')+slot
 const previous=await db.get(scope(id),'memory',key)
 const correction=!memoryCurrent(previous)||/^(?:a partir de ahora|correcci[oó]n)/iu.test(turn.text)
 if(previous?.text===match[2])return
 if(previous&&!correction){
  const review={id:'review-'+turn.id,record:key,event:'conflict',sourceChat:turn.id,at:stamp()}
  await db.create(scope(id),'audit',review)
  return
 }
 const row={id:key,title:fact?match[1]:'Preferencia de '+match[1],text:match[2],origin:'owner',sourceChat:turn.id,
  category:fact?'operational':id==='personal'?'personal':'business',confidence:'confirmed',state:'current',createdAt:previous?.createdAt??stamp(),updatedAt:stamp(),
  ...(fact?{validThrough:new Date(Date.now()+90*86400000).toISOString()}:{})}
 const stored=previous?await db.change(scope(id),'memory',previous,row):await db.create(scope(id),'memory',row)
 if(stored){
  await db.create(scope(id),'audit',{id:uid(),record:key,event:previous?'correct':'remember',at:stamp()})
  await updateSummary(db,id)
 }
}
export const tools=Object.freeze({
 calculate:{description:'Operación aritmética finita',permission:'local:read',effects:'none',input:{op:['add','subtract','multiply','divide'],a:'number',b:'number'},output:'finite number',attempts:1},
 date:{description:'Valida una fecha civil ISO',permission:'local:read',effects:'none',input:{day:'YYYY-MM-DD'},output:'date',attempts:1},
 code_verify:{description:'Comprueba una revisión humana de código del proyecto',permission:'project:read',effects:'none',input:{id:'uuid'},output:'code_review',attempts:1},
 research_verify:{description:'Comprueba una investigación autorizada de este proyecto',permission:'project:read',effects:'none',input:{id:'uuid'},output:'research_receipt',attempts:1},
 visual_verify:{description:'Comprueba un trabajo visual autorizado de este proyecto',permission:'project:read',effects:'none',input:{id:'uuid'},output:'visual_receipt',attempts:1},
 files_catalog:{description:'Enumera los archivos registrados en este proyecto',permission:'project:read',effects:'none',input:{},output:'file[]',attempts:1},
 research_catalog:{description:'Enumera las fuentes previamente consultadas en este proyecto',permission:'project:read',effects:'none',input:{},output:'source[]',attempts:1},
 recall:{description:'Recupera memoria del proyecto de origen',permission:'project:read',effects:'none',input:{query:'string'},output:'memory[]',attempts:1}
})
export async function execute(db,grant,proposal){
 check(grant&&grant.source==='owner'&&Date.parse(grant.expires)>Date.now(),'Autorización inválida.',403)
 check(proposal&&grant.project===proposal.project&&grant.tool===proposal.tool&&Object.hasOwn(tools,proposal.tool),'Operación fuera del alcance.',403)
 check(proposal.destination===undefined,'Destino no autorizado.',403)
 check(JSON.stringify(grant.args)===JSON.stringify(proposal.args),'Cambió el alcance.',403)
 await project(db,grant.project)
 const a=grant.args
 if(grant.tool==='recall')return recall(db,grant.project,a.query)
 if(grant.tool==='code_verify'){
  check(typeof a?.id==='string'&&/^[a-f0-9-]{36}$/.test(a.id),'Identificador de código inválido.')
  const row=await db.get(scope(grant.project),'code_job',a.id)
  check(row?.status==='reviewed'&&row.commit,'La revisión de código no fue aprobada.',409)
  return {id:row.id,repository:row.repository,commit:row.commit,status:'reviewed'}
 }
 if(grant.tool==='research_verify'){
  check(typeof a?.id==='string'&&/^[a-f0-9-]{36}$/.test(a.id),'Identificador de investigación inválido.')
  const row=await db.get(scope(grant.project),'public_research_job',a.id)
  check(row?.state==='done'&&row.report,'La investigación no tiene comprobante verificado.',409)
  return {id:row.id,report:row.report,state:'done'}
 }
 if(grant.tool==='visual_verify'){
  check(typeof a?.id==='string'&&/^[a-f0-9-]{36}$/.test(a.id),'Identificador visual inválido.')
  const row=await db.get(scope(grant.project),'visual_operation',a.id)
  check(row?.state==='done','El trabajo visual no tiene comprobante verificado.',409)
  return {id:row.id,app:row.app,state:'done'}
 }
 if(grant.tool==='files_catalog'||grant.tool==='research_catalog'){
  check(a&&Object.keys(a).length===0,'Argumentos fuera del alcance.')
  if(grant.tool==='files_catalog')return (await db.list(scope(grant.project),'stored_file')).filter(row=>!row.state||row.state==='active').slice(-15)
   .map(({id,name,bytes,sha256})=>({id,name,bytes,sha256}))
  return (await db.list(scope(grant.project),'public_research')).slice(-5)
   .map(({id,at,sources})=>({id,at,sources:sources.map(({citation,url,kind})=>({citation,url,kind}))}))
 }
 if(grant.tool==='date'){
  check(typeof a.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(a.day),'Fecha inválida')
  const d=new Date(a.day+'T00:00:00Z')
  check(Number.isFinite(+d)&&d.toISOString().slice(0,10)===a.day,'Fecha inválida')
  return a.day
 }
 const {op,a:x,b:y}=a
 check(tools.calculate.input.op.includes(op)&&Number.isFinite(x)&&Number.isFinite(y),'Cálculo inválido')
 const result=op==='add'?x+y:op==='subtract'?x-y:op==='multiply'?x*y:x/y
 check(Number.isFinite(result),'Resultado inválido')
 return result
}
function graph(steps){
 check(Array.isArray(steps)&&steps.length>0&&steps.length<=25,'Pasos inválidos')
 const ids=new Set(steps.map(s=>s?.id))
 check(ids.size===steps.length&&steps.every(s=>idPattern.test(s?.id??'')&&exact(s.title,180)&&Array.isArray(s.after)&&s.after.every(d=>ids.has(d))),'Dependencias inválidas')
 const visited=new Set()
 while(visited.size<steps.length){
  const next=steps.find(s=>!visited.has(s.id)&&s.after.every(d=>visited.has(d)))
  check(next,'Dependencias circulares')
  visited.add(next.id)
 }
 return steps.map(({id,title,after,tool,args})=>{
  check(tool===undefined||(typeof tool==='string'&&Object.hasOwn(tools,tool)&&args&&typeof args==='object'&&!Array.isArray(args)),'Herramienta de plan inválida')
  return {id,title,after,state:'prepared',attempts:0,...(tool?{tool,args}:{})}
 })
}
const nextSteps=plan=>!['prepared','running'].includes(plan.state)?[]:plan.steps.filter(s=>s.state==='prepared'&&s.after.every(d=>plan.steps.some(t=>t.id===d&&t.state==='done')))
function validateReplan(plan,proposal){
 check(exact(proposal?.reason,400)&&Array.isArray(proposal.steps),'Propuesta de replanteo inválida.')
 const pending=plan.steps.filter(step=>step.state!=='done')
 check(proposal.steps.length===pending.length,'El replanteo debe cubrir todos los pasos pendientes.')
 const allowed=new Map(pending.map(step=>[step.id,step]))
 const seen=new Set()
 const steps=proposal.steps.map(step=>{
  const prior=allowed.get(step?.id)
  check(prior&&!seen.has(step.id)&&Object.keys(step).every(k=>['id','title','after','manual'].includes(k))&&
   typeof step.manual==='boolean','El modelo no puede agregar pasos ni permisos.')
  seen.add(step.id)
  return {id:step.id,title:step.title,after:step.after,...(!step.manual&&prior.tool?{tool:prior.tool,args:prior.args}:{})}
 })
 graph([...plan.steps.filter(step=>step.state==='done'),...steps])
 return steps
}
async function update(db,id,kind,row,newRow){
 check(await db.change(scope(id),kind,row,newRow),'El registro cambió.',409)
 return newRow
}
export async function enqueueProjectChat(db,id,text,externalId=null,learn=true,documents=false){
 await project(db,id)
 check(exact(text,4000),'Mensaje inválido')
 const row={id:externalId??uid(),project:id,text,status:'pending',createdAt:stamp(),attempt:0,...(documents?{documents:true}:{})}
 if(!await db.create(scope(id),'chat',row)){
  check(externalId,'Turno duplicado',409)
  return db.get(scope(id),'chat',externalId)
 }
 if(learn)await learnPreference(db,id,row)
 return row
}
export async function cancelProjectChat(db,id,chatId){
 await project(db,id)
 const row=await db.get(scope(id),'chat',chatId)
 if(!row||!['pending','running'].includes(row.status))return false
 return db.change(scope(id),'chat',row,{...row,status:'cancelled',retryAt:null,lease:null,expires:null})
}
export async function storeProjectAttachment(db,env,id,body,externalId=null){
  await project(db,id)
  const requested=Number(env.CLARA_ATTACHMENT_LIMIT_KIB??64)
  const limit=(Number.isInteger(requested)&&requested>=1&&requested<=160?requested:64)*1024
  check(exact(body.name,120)&&!/[\/\\\x00-\x1f]/.test(body.name)&&
    typeof body.base64==='string'&&body.base64.length<=Math.ceil(limit/3)*4&&/^[A-Za-z0-9+/]+={0,2}$/.test(body.base64),'Adjunto inválido')
  let bytes
  try{bytes=Uint8Array.from(atob(body.base64),c=>c.charCodeAt(0))}catch{check(false,'Adjunto inválido')}
  check(bytes.length>0&&bytes.length<=limit,'El adjunto supera el límite configurado')
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  const sha256=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
  const item={id:externalId??uid(),name:body.name,bytes:bytes.length,sha256,base64:body.base64,at:stamp()}
  if(!await db.create(scope(id),'attachment',item)){
   const prior=externalId?await db.get(scope(id),'attachment',item.id):null
   check(prior&&prior.sha256===item.sha256,'Adjunto duplicado',409)
  }
  const {base64,...meta}=item
  return meta
}
export async function workspaceAPI(db,env,method,path,body){
 check(env.LOCAL_SIM==='1','Núcleo disponible únicamente en el servicio local.',404)
 const [id,kind,key]=path.split('/').filter(Boolean)
 if(!id){
  if(method==='GET')return workspaces(db)
  await workspaces(db)
  check(idPattern.test(body.id??'')&&exact(body.name,100)&&(!body.description||exact(body.description,1000)),'Proyecto inválido')
  const row={id:body.id,name:body.name,description:body.description??'',state:'active'}
  check(await db.create(catalog,'project',row),'El proyecto ya existe.',409)
  return row
 }
 await workspaces(db)
 const space=await project(db,id,!!kind)
 if(!kind){
  if(method==='GET')return space
  check(['active','archived'].includes(body.state)&&exact(body.name,100)&&(!body.description||exact(body.description,1000)),'Proyecto inválido')
  check(body.personality===undefined||body.personality===''||exact(body.personality,800),'Personalidad inválida')
  const row={...space,name:body.name,description:body.description??'',state:body.state,personality:body.personality??space.personality??''}
  check(await db.change(catalog,'project',space,row),'El proyecto cambió.',409)
  return row
 }
 if(kind==='ledger'){
  check(!key,'Ruta inválida.',404)
  if(method==='GET'){
   const entries=await db.list(scope(id),'ledger')
   const totals={}
   for(const entry of entries){
    const total=totals[entry.currency]??={income:0,expense:0,budget:0}
    total[entry.type]+=entry.cents
   }
   return {entries,totals:Object.fromEntries(Object.entries(totals).map(([currency,total])=>[currency,{...total,net:total.income-total.expense}]))}
  }
  check(['income','expense','budget'].includes(body.type)&&['ARS','USD','EUR'].includes(body.currency)&&
    exact(body.title,180)&&Number.isSafeInteger(body.cents)&&body.cents>0&&body.cents<=100000000000&&
    typeof body.day==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(body.day),'Movimiento inválido.')
  const day=new Date(body.day+'T00:00:00Z')
  check(Number.isFinite(+day)&&day.toISOString().slice(0,10)===body.day,'Fecha inválida.')
  const row={id:uid(),type:body.type,currency:body.currency,cents:body.cents,title:body.title,day:body.day,at:stamp()}
  check(await db.create(scope(id),'ledger',row),'Movimiento duplicado.',409)
  await db.create(scope(id),'audit',{id:uid(),record:row.id,event:'ledger-record',at:stamp()})
  return row
 }
 if(kind==='briefing'){
  check(id==='direccion'&&method==='GET','Solo Dirección general.',403)
  const grants=(await db.list(scope(id),'overview_grant')).filter(row=>row.expires>Date.now())
  const ids=[id,...grants.map(row=>row.id)]
  const projects=[]
  for(const target of ids){
   const entry=await db.get(catalog,'project',target)
   if(entry?.state!=='active')continue
   const plans=(await db.list(scope(target),'plan')).filter(row=>['prepared','running','paused','blocked'].includes(row.state))
   projects.push({id:target,name:entry.name,plans:plans.map(row=>({id:row.id,objective:row.objective,priority:row.priority,state:row.state,notBefore:row.notBefore??null})),
    objectives:(await db.list(scope(target),'objective')).map(row=>({title:row.title,text:row.text})).slice(-10)})
  }
  return {day:new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Argentina/Buenos_Aires'}).format(new Date()),projects,
   priorities:projects.flatMap(project=>project.plans.map(plan=>({...plan,project:project.name}))).sort((a,b)=>b.priority-a.priority).slice(0,20)}
 }
 if(kind==='overview'||kind==='grant'){
  check(id==='direccion','Solo Dirección general.',403)
  if(kind==='grant'&&method==='POST'){
   check(body.project!=='direccion','Destino inválido')
   await project(db,body.project)
   if(body.op==='revoke'){await db.remove(scope(id),'overview_grant',body.project);return {revoked:true}}
   check(body.op==='grant'&&Number.isInteger(body.minutes)&&body.minutes>0&&body.minutes<=1440,'Vigencia inválida')
   return db.put(scope(id),'overview_grant',{id:body.project,expires:Date.now()+body.minutes*60000,at:stamp()})
  }
  check(method==='GET','Operación inválida.',405)
  const active=(await db.list(scope(id),'overview_grant')).filter(g=>g.expires>Date.now())
  if(kind==='grant')return active
  const overview=[]
  for(const grant of active){
   const target=await db.get(catalog,'project',grant.id)
   if(target?.state!=='active')continue
   const counts={}
   for(const kind of ['plan','objective','indicator'])
    counts[kind]=(await db.list(scope(target.id),kind)).length
   overview.push({id:target.id,name:target.name,counts})
  }
  return overview
 }
 if(kind==='delegation'){
  const allowed=['summary','objective','plan','attachment']
  if(method==='GET'){
   return (await db.list(scope(id),'delegation')).map(({id:hash,...grant})=>({id:hash,...grant}))
  }
  if(body.op==='revoke'){
   check(typeof key==='string'&&/^[a-f0-9]{64}$/.test(key),'Delegación inválida')
   await db.remove(scope(id),'delegation',key)
   return {revoked:true}
  }
  check(!key&&body.op==='grant'&&exact(body.label,80)&&Number.isInteger(body.minutes)&&body.minutes>=1&&body.minutes<=1440&&
    Array.isArray(body.resources)&&body.resources.length>0&&body.resources.every(k=>allowed.includes(k)),'Delegación inválida')
  const token=uid()+uid()
  const grant={id:await digestText(token),label:body.label,expires:Date.now()+body.minutes*60000,resources:[...new Set(body.resources)],at:stamp()}
  check(await db.create(scope(id),'delegation',grant),'Delegación duplicada',409)
  return {...grant,token}
 }
 if(kind==='attachment'){
  if(method==='GET'){
   if(key){
    const item=await db.get(scope(id),kind,key)
    check(item,'Adjunto no encontrado.',404)
    if(path.split('/').filter(Boolean)[3]==='text'){
     check(/\.(?:txt|md|csv|json|ts|js|py|kt|cs|sql)$/i.test(item.name),'Formato sin extracción de texto.',415)
     try {
      const bytes=Uint8Array.from(atob(item.base64),c=>c.charCodeAt(0))
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
      check(!text.includes(String.fromCharCode(0)),'El adjunto no contiene texto compatible.',415)
      return {id:item.id,name:item.name,text}
     } catch {check(false,'El adjunto no contiene texto UTF-8 compatible.',415)}
    }
    return item
   }
   return (await db.list(scope(id),kind)).map(({base64,...meta})=>meta)
  }
  check(!key,'Adjunto inválido.')
  return storeProjectAttachment(db,env,id,body)
 }
 if(kind==='replan-draft'){
  if(method==='GET')return (await db.list(scope(id),'chat')).filter(row=>row.purpose==='replan')
   .map(({lease,...row})=>row)
  if(!key){
   const plan=await db.get(scope(id),'plan',body.plan)
   check(plan?.state==='blocked'&&(plan.replans?.length??0)<2&&exact(body.objective,400),
    'Elegí un plan bloqueado y describí qué querés revisar.',409)
   const version=await digestText(JSON.stringify(plan))
   const outline=plan.steps.map(step=>({id:step.id,title:step.title,after:step.after,state:step.state,
    ...(step.state!=='done'&&step.error?{error:String(step.error).slice(0,200)}:{})}))
   const row={id:uid(),project:id,purpose:'replan',plan:plan.id,version,text:body.objective,
    outline,status:'pending',createdAt:stamp(),attempt:0}
   check(await db.create(scope(id),'chat',row),'Solicitud duplicada',409)
   return row
  }
  check(body.op==='apply',400,'La propuesta necesita revisión del propietario.')
  const draft=await db.get(scope(id),'chat',key)
  check(draft?.purpose==='replan'&&draft.status==='draft','Propuesta de replanteo no disponible.',409)
  const plan=await db.get(scope(id),'plan',draft.plan)
  check(plan&&draft.version===await digestText(JSON.stringify(plan)),'El plan cambió desde el borrador.',409)
  const steps=validateReplan(plan,draft.proposal)
  const result=await workspaceAPI(db,env,'POST',id+'/plan/'+plan.id,
   {op:'replan',reason:draft.proposal.reason,steps})
  await db.change(scope(id),'chat',draft,{...draft,status:'accepted'})
  return result
 }
 if(kind==='plan-draft'){
  if(method==='GET')return (await db.list(scope(id),'chat')).filter(row=>row.purpose==='plan').map(({lease,...row})=>row)
  if(!key){
   check(exact(body.objective,4000),'Objetivo inválido')
   const row={id:uid(),project:id,purpose:'plan',text:body.objective,status:'pending',createdAt:stamp(),attempt:0}
   check(await db.create(scope(id),'chat',row),'Solicitud duplicada',409)
   return row
  }
  const draft=await db.get(scope(id),'chat',key)
  check(draft?.status==='draft'&&['approve','edit'].includes(body.op),'El borrador no se puede cambiar.',409)
  if(body.op==='edit'){
   const proposal=draft.proposal
   check(exact(body.expected,1000)&&Array.isArray(proposal?.steps)&&Array.isArray(body.titles)&&
     body.titles.length===proposal.steps.length&&body.titles.every(t=>exact(t,180)),'Edición inválida')
   return update(db,id,'chat',draft,{...draft,proposal:{...proposal,expected:body.expected,
    steps:proposal.steps.map((step,i)=>({...step,title:body.titles[i]}))}})
  }
  const proposal=draft.proposal
  check(proposal&&exact(proposal.expected,1000),'Resultado inválido')
  check(Array.isArray(proposal.steps)&&proposal.steps.length>0&&proposal.steps.length<=25,'Pasos inválidos')
  const ids=new Map(proposal.steps.map((s,i)=>[s?.id,'paso-'+(i+1)]))
  check(ids.size===proposal.steps.length&&proposal.steps.every(s=>exact(s?.id,64)&&Array.isArray(s.after)&&s.after.every(d=>ids.has(d))),'Dependencias inválidas')
  const steps=graph(proposal.steps.map(s=>({id:ids.get(s.id),title:s.title,after:s.after.map(d=>ids.get(d)),
    ...(exact(s.memory_query,500)?{tool:'recall',args:{query:s.memory_query}}:
     ['files_catalog','research_catalog'].includes(s.read_tool)?{tool:s.read_tool,args:{}}:{})})))
  const row={id:'plan-'+key,objective:draft.text,expected:proposal.expected,
    priority:Math.min(10,Math.max(0,Number(body.priority)||0)),autonomous:body.autonomous===true,
    steps,state:'prepared',at:stamp()}
  check(await db.create(scope(id),'plan',row),'El plan ya existe.',409)
  await db.change(scope(id),'chat',draft,{...draft,status:'accepted'})
  return row
 }
 if(kind==='chat'){
  if(method==='GET')return (await db.list(scope(id),'chat')).filter(row=>!['plan','replan'].includes(row.purpose)).map(({lease,...row})=>row)
  const intent=env.CLARA_CORE_ONLY==='1'?calendarIntent(body.text,id):null
  if(intent){
   let answer,actionStatus='not_authorized',receipt=null
   if(intent.denied)answer='No autorizada: seleccioná Asistencia personal para usar ese calendario.'
   else if(!projectCalendarEnabled(env))answer='No autorizada: Google Calendar está inactivo en el servicio.'
   else try{
    const result=await calendarPreview(db,env,intent.project,{op:'submit',text:intent.text})
    if(result.status==='listed'){
     actionStatus='completed';answer=result.events.length?result.events.slice(0,20).map(event=>(event.summary||'Sin título')+' · '+(event.start?.dateTime??event.start?.date??'')).join('\n'):'No hay eventos para ese día.'
     if(result.partial)answer+='\nConsulta parcial.'
    }else if(result.state==='done'&&result.receipt){actionStatus='completed';receipt=result.receipt;answer='Evento registrado y verificado en Google Calendar.'}
    else if(result.status==='prepared'){actionStatus='pending';answer='Pendiente de aprobación. Abrí Agenda en el proyecto '+intent.project+' para revisar el cambio.'}
    else if(result.state==='conflict'){actionStatus='failed';answer='Hay un conflicto de horario. No se creó el evento.'}
    else{actionStatus='pending';answer='Resultado incierto. Consultá Google Calendar antes de repetir la operación.'}
   }catch(error){actionStatus=error.status===403?'not_authorized':'failed';answer=[400,403,409].includes(error.status)?error.message:'Fallida: no pude verificar la conexión con Google Calendar.'}
   const row={id:uid(),project:id,text:body.text,status:'done',answer,actionStatus,receipt,createdAt:stamp(),attempt:0}
   check(await db.create(scope(id),'chat',row),'Consulta duplicada.',409)
   return row
  }
  return enqueueProjectChat(db,id,body.text,null,true,env.CLARA_P02_FILES==='1'&&body.documents===true)
 }
 if(kind==='summary'&&method==='GET')return await db.get(scope(id),'summary','current')??{groups:{},memoryIds:[]}
 if(kind==='recall')return recall(db,id,body.query)
 if(kind==='tools'){
  if(method==='GET')return tools
  check(Object.hasOwn(tools,body.tool)&&body.args&&typeof body.args==='object','Herramienta inválida')
  const proposal={project:id,tool:body.tool,args:body.args,destination:body.destination}
  const result=await execute(db,{...proposal,source:'owner',expires:new Date(Date.now()+30000).toISOString()},proposal)
  await db.create(scope(id),'audit',{id:uid(),tool:body.tool,at:stamp(),state:'done'})
  return {result}
 }
 check(kinds.has(kind),'Recurso inválido.',404)
 if(method==='GET'){
  const rows=key?[await db.get(scope(id),kind,key)].filter(Boolean):await db.list(scope(id),kind)
  return kind==='plan'?rows.map(plan=>({...plan,next:nextSteps(plan).map(s=>s.id)})):rows
 }
 check(kind!=='approval'&&kind!=='audit','Recurso de solo lectura.',403)
 const old=key?await db.get(scope(id),kind,key):null
 check(!key||old,'Registro inexistente.',404)
 if(kind==='plan'){
  if(!old){
   check(exact(body.objective,1500)&&exact(body.expected,1000),'Objetivo o resultado inválido')
   const row={id:uid(),objective:body.objective,expected:body.expected,priority:Math.min(10,Math.max(0,Number(body.priority)||0)),steps:graph(body.steps),autonomous:body.autonomous===true,state:'prepared',at:stamp()}
   await db.create(scope(id),kind,row);return row
  }
  if(body.op==='schedule'){
   check(['prepared','paused'].includes(old.state)&&!old.steps.some(s=>s.state==='running'),
    'Solo se puede programar un plan preparado o pausado.',409)
   let notBefore=null
   if(body.localTime!==''){
    check(typeof body.localTime==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(body.localTime),
     'Ingresá fecha y hora de Buenos Aires.')
    const date=new Date(body.localTime+':00-03:00')
    check(Number.isFinite(+date)&&new Date(+date-10800000).toISOString().slice(0,16)===body.localTime,
     'Ingresá una fecha válida.')
    check(+date>Date.now(),'Elegí una fecha futura.')
    notBefore=date.toISOString()
   }
   return update(db,id,kind,old,{...old,notBefore})
  }
  if(body.op==='revise'){
   check(['prepared','paused','blocked'].includes(old.state)&&!old.steps.some(s=>s.state==='running'),'Pausá el plan antes de editarlo.',409)
   check(exact(body.expected,1000)&&Number.isInteger(body.priority)&&body.priority>=0&&body.priority<=10,'Revisión inválida')
   check(Array.isArray(body.steps)&&body.steps.length===old.steps.length,'Conservá los pasos existentes')
   const proposed=graph(body.steps.map(s=>({id:s?.id,title:s?.title,after:s?.after})))
   check(proposed.every(s=>old.steps.some(t=>t.id===s.id)),'Paso desconocido')
   const steps=proposed.map(step=>{
    const prior=old.steps.find(s=>s.id===step.id)
    if(prior.state==='done'){
     check(prior.title===step.title&&JSON.stringify(prior.after)===JSON.stringify(step.after),'La evidencia finalizada es inmutable.',409)
     return prior
    }
    return {...prior,title:step.title,after:step.after}
   })
   return update(db,id,kind,old,{...old,expected:body.expected,priority:body.priority,steps})
  }
  if(body.op==='replan'){
   check(old.state==='blocked'&&exact(body.reason,400)&&!old.steps.some(s=>s.state==='running'),
    'El plan debe estar bloqueado y la revisión necesita un motivo.',409)
   const revisions=old.replans??[]
   check(revisions.length<2,'Se agotó el presupuesto de replanteos.',409)
   const remaining=old.steps.filter(step=>step.state!=='done')
   check(Array.isArray(body.steps)&&body.steps.length===remaining.length&&
     body.steps.every(step=>remaining.some(prior=>prior.id===step?.id)),
     'Conservá los identificadores de los pasos pendientes.')
   const replacements=new Map(body.steps.map(step=>[step.id,step]))
   const candidate=graph(old.steps.map(step=>step.state==='done'?step:replacements.get(step.id)))
   const steps=candidate.map(step=>{
    const prior=old.steps.find(item=>item.id===step.id)
    if(prior.state==='done')return prior
    return {...step,previousAttempts:(prior.previousAttempts??0)+prior.attempts}
   })
   const history={at:stamp(),reason:body.reason,previous:remaining}
   return update(db,id,kind,old,{...old,state:'prepared',steps,replans:[...revisions,history]})
  }
  if(body.op==='retry-step'){
   check(old.state==='blocked'&&exact(body.reason,400),'El plan no está bloqueado o falta el motivo.',409)
   const failed=old.steps.find(s=>s.id===body.step)
   check(failed?.state==='failed'&&Object.hasOwn(tools,failed.tool??'')&&(failed.attempts??0)<2,
    'Se agotó el presupuesto del paso o requiere revisión manual.',409)
   const steps=old.steps.map(s=>s.id!==failed.id?s:{...s,state:'prepared',error:null,reviewReason:body.reason})
   return update(db,id,kind,old,{...old,steps,state:'prepared'})
  }
  if(body.op==='cancel'){
   check(['prepared','paused','running','blocked'].includes(old.state),'El plan terminó.',409)
   return update(db,id,kind,old,{...old,state:'cancelled'})
  }
  if(body.op==='pause'||body.op==='resume'){
   check(['prepared','paused','running'].includes(old.state),'El plan terminó.',409)
   return update(db,id,kind,old,{...old,state:body.op==='pause'?'paused':'prepared'})
  }
  check(body.op==='verify'&&nextSteps(old).some(s=>s.id===body.step)&&exact(body.evidence,1500),'Paso sin dependencias resueltas o evidencia.',409)
  const steps=old.steps.map(s=>s.id!==body.step?s:{...s,state:'done',evidence:body.evidence,verifiedAt:stamp()})
  return update(db,id,kind,old,{...old,steps,state:steps.every(s=>s.state==='done')?'done':'running'})
 }
 if(body.op==='forget'){
  check(kind==='memory'&&old,'Recuerdo inexistente.',404)
  const deletedAt=stamp()
  await db.remove(scope(id),kind,old.id)
  await db.create(scope(id),'audit',{id:uid(),record:old.id,sourceChat:old.sourceChat,event:'forget',at:deletedAt})
  for(const turn of await db.list(scope(id),'chat'))
   if(turn.status==='done'&&(turn.memoryRefs??[]).includes(old.id))
    await db.change(scope(id),'chat',turn,{...turn,answer:'',redacted:true})
  for(const plan of await db.list(scope(id),'plan')){
   if(!plan.steps.some(s=>s.result?.memoryIds?.includes(old.id)))continue
   const steps=plan.steps.map(s=>s.result?.memoryIds?.includes(old.id)?
    {...s,result:{memoryIds:s.result.memoryIds.filter(x=>x!==old.id)}}:s)
   await db.change(scope(id),'plan',plan,{...plan,steps})
  }
  await updateSummary(db,id)
  return {removed:true}
 }
 check(exact(body.title,180)&&exact(body.text,8000),'Registro inválido')
 if(kind==='memory')check(body.category===undefined||categories.has(body.category),'Categoría inválida')
 const row={id:old?.id??uid(),title:body.title,text:body.text,origin:'owner',...(kind==='memory'?{category:body.category??old?.category??(id==='personal'?'personal':'business'),confidence:'confirmed',...(old?.sourceChat?{sourceChat:old.sourceChat}:{})}:{}),state:'current',createdAt:old?.createdAt??stamp(),updatedAt:stamp()}
 if(old)await update(db,id,kind,old,row)
 else check(await db.create(scope(id),kind,row),'Registro duplicado',409)
 if(kind==='memory'){
  await db.create(scope(id),'audit',{id:uid(),record:row.id,event:old?'correct':'remember',at:stamp()})
  await updateSummary(db,id)
 }
 return row
}


export async function claimProjectChat(db,semantic=false,capabilities=[]){
 const {results}=await db.query("SELECT data FROM records WHERE kind='chat' AND scope LIKE 'project:%' AND EXISTS (SELECT 1 FROM records p WHERE p.scope='workspaces' AND p.kind='project' AND p.id=substr(records.scope,9) AND json_extract(p.data,'$.state')='active') AND (json_extract(data,'$.status')='pending' AND COALESCE(json_extract(data,'$.retryAt'),'')<=? OR (json_extract(data,'$.status')='running' AND json_extract(data,'$.expires')<=?)) ORDER BY json_extract(data,'$.createdAt') LIMIT 25",stamp(),stamp()).all()
 for(const {data} of results){
  const row=JSON.parse(data)
  const space=await db.get(catalog,'project',row.project)
  if(space?.state!=='active')continue
  if(row.attempt>=3){await db.change(scope(row.project),'chat',row,{...row,status:'failed',error:'interrumpida',lease:null});continue}
  const job={...row,retryAt:null,firstStartedAt:row.firstStartedAt??stamp(),status:'running',attempt:row.attempt+1,lease:uid(),operation:uid(),startedAt:stamp(),expires:new Date(Date.now()+180000).toISOString()}
  if(!await db.change(scope(row.project),'chat',row,job))continue
  const forgotten=(await db.list(scope(row.project),'audit')).filter(a=>a.event==='forget')
  const forgottenTurns=new Set(forgotten.map(a=>a.sourceChat).filter(Boolean))
  const excluded=turn=>forgotten.some(a=>(turn.memoryRefs??[]).includes(a.record)&&(turn.startedAt??'')<=a.at)
  const activeMemories=new Map((await db.list(scope(row.project),'memory')).filter(memoryCurrent).map(item=>[item.id,item]))
  const validReferences=turn=>(turn.memoryRefs??[]).every(ref=>{
   const item=activeMemories.get(ref)
   return item&&item.updatedAt<=turn.startedAt
  })
  const files=new Map((await db.list(scope(row.project),'stored_file')).filter(file=>
    (!file.state||file.state==='active')&&file.index?.trim()).map(file=>[file.id,file]))
  const validDocuments=turn=>(turn.documentRefs??[]).every(ref=>{
   const item=files.get(ref.id)
   return item&&(item.indexedAt??item.at)===ref.version
  })
  const recent=(await db.list(scope(row.project),'chat')).filter(x=>x.status==='done'&&!['plan','replan'].includes(x.purpose)&&
   !forgottenTurns.has(x.id)&&!excluded(x)&&!x.redacted&&validReferences(x)&&validDocuments(x))
   .slice(-4).map(({text,answer})=>({text:text.slice(0,400),answer:answer.slice(0,400)}))
  const summary=await db.get(scope(row.project),'summary','current')
  const preferenceIds=[...new Set([...(summary?.memoryIds??[]),...[...activeMemories.values()].filter(item=>item.confidence==='confirmed').sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(item=>item.id)])].slice(0,3)
  const preferences=preferenceIds.map(id=>activeMemories.get(id)).filter(memoryCurrent)
  const memories=[...new Map([...preferences,...await recall(db,row.project,row.text)].map(x=>[x.id,x])).values()].slice(0,5)
  const candidates=semantic?(await db.list(scope(row.project),'memory')).filter(memoryCurrent).slice(-12):[]
  const memoryRefs=[...new Set([...memories,...candidates].map(x=>x.id))]
  const documents=semantic&&row.documents?[...files.values()].slice(-12):[]
  const documentRefs=documents.map(file=>({id:file.id,version:file.indexedAt??file.at}))
  if((memoryRefs.length||documentRefs.length||row.memoryRefs?.length||row.documentRefs?.length)&&
     !await db.change(scope(row.project),'chat',job,{...job,memoryRefs,documentRefs}))continue
  const contextRows=rows=>rows.map(({title,text})=>({title,text:text.slice(0,700)}))
  const catalogRows=row.project==='direccion'?await db.list(catalog,'project'):[]
  const granted=new Set((await db.list(scope(row.project),'overview_grant')).filter(x=>x.expires>Date.now()).map(x=>x.id))
  const companies=catalogRows.filter(x=>x.state==='active'&&granted.has(x.id)).slice(0,12)
  .map(({name,description})=>({name,description:description.slice(0,220)}))
  return {job,candidates:semantic?contextRows(candidates):undefined,
    ...(job.documents?{documentCandidates:documents.map(file=>({id:file.id,title:file.name,text:file.index.slice(0,700)}))}:{}),
    context:{operator:{name:'Demo Operator',role:'fundadora y propietaria de sus proyectos'},
      capabilities:['conversar y analizar','usar memoria autorizada del espacio','proponer planes locales para revisión','consultar archivos registrados y referencias ya obtenidas en planes locales autorizados',...capabilities],
      companies,profile:{name:'Clara',project:space.name,description:space.description,personality:space.personality??''},recent,memories:contextRows(memories)}}
 }
 return {}
}
// Free-form model responses cannot provide a tool receipt. Keep action status server-owned.
export function unverifiedExecution(answer){
 const text=String(answer).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
 return /\b(?:se|te lo|te la)\s+(?:agendo|creo|registro|envio|publico|cancelo|elimino|modifico|ejecuto|actualizo|genero|guardo|confirmo|programo|reservo|completo|realizo)\b/u.test(text)||
 /\b(?:he|ya|acabo de)\s+(?:[a-z]+\s+){0,2}(?:agendado|creado|registrado|enviado|publicado|cancelado|eliminado|modificado|ejecutado|actualizado|generado|guardado|subido|descargado|investigado|confirmado|programado|reservado|completado|realizado|agendar|crear|enviar|publicar|ejecutar|guardar)\b/u.test(text)||
 /\b(?:agende|cree|registre|envie|publique|cancele|elimine|modifique|ejecute|actualice|genere|guarde|subi|descargue|confirme|programe|reserve|complete|realice)\b/u.test(text)||
 /\b(?:evento|correo|mensaje|archivo|tarea|publicacion|cambio|operacion|solicitud)\s+(?:ha sido|fue|quedo|esta|se ha|se)\s+(?:agendad[oa]|cread[oa]|registrad[oa]|enviad[oa]|publicad[oa]|cancelad[oa]|eliminad[oa]|modificad[oa]|ejecutad[oa]|actualizad[oa]|generad[oa]|guardad[oa]|completad[oa]|confirmad[oa])\b/u.test(text)
}

export async function finishProjectChat(db,body,renew=false){
 const kind='chat'
 await project(db,body.project,false)
 const row=await db.get(scope(body.project),kind,body.id)
 check(row?.status==='running'&&row.lease===body.lease&&row.expires>stamp(),'Reserva vencida.',409)
 if(renew)await update(db,body.project,kind,row,{...row,expires:new Date(Date.now()+180000).toISOString()})
 else {
  if(['plan','replan'].includes(row.purpose)){
   const proposal=body.proposal
   let valid=proposal&&typeof proposal==='object'&&JSON.stringify(proposal).length<=12000
   if(valid&&row.purpose==='replan'){
    const plan=await db.get(scope(body.project),'plan',row.plan)
    try{
     check(plan&&row.version===await digestText(JSON.stringify(plan)),'Plan desactualizado.',409)
     validateReplan(plan,proposal)
    }catch{valid=false}
   }
   const error=valid?null:failures.has(body.error)?body.error:'invalida'
   const retryAt=retryTime(row,error)
   await update(db,body.project,kind,row,{...row,proposal:valid?proposal:null,error,
    retryAt,status:valid?'draft':retryAt?'pending':'failed',lease:null})
   return {ok:true}
  }
  const known=await Promise.all((row.memoryRefs??[]).map(id=>db.get(scope(body.project),'memory',id)))
  const references=row.documentRefs??[]
  const documents=await Promise.all(references.map(ref=>db.get(scope(body.project),'stored_file',ref.id)))
  const current=known.every(m=>memoryCurrent(m)&&m.updatedAt<=row.startedAt)&&references.every((ref,index)=>{
   const item=documents[index]
   return item&&(!item.state||item.state==='active')&&(item.indexedAt??item.at)===ref.version
  })
  const sourceIds=Array.isArray(body.documentEvidence)?new Set(body.documentEvidence.slice(0,5).filter(id=>typeof id==='string')):new Set()
  const documentEvidence=documents.filter(item=>item&&sourceIds.has(item.id)).map(({id,name})=>({id,name}))

  const rawAnswer=current&&exact(body.answer,12000)?body.answer:''
  const answer=rawAnswer&&unverifiedExecution(rawAnswer)?'No puedo confirmar que esa acción se haya realizado. No hay un comprobante de herramienta para este turno. Revisá la operación desde su sección del panel.':rawAnswer
  const error=answer?null:!current?'memoria':failures.has(body.error)?body.error:
   typeof body.answer==='string'&&body.answer.length>12000?'larga':'vacia'
  const retryAt=retryTime(row,error)
  await update(db,body.project,kind,row,{...row,status:answer?'done':retryAt?'pending':'failed',
   retryAt,error,answer,actionStatus:'not_executed',lease:null,...(row.documents?{documentEvidence:answer?documentEvidence:[]}:{}),
   model:typeof body.model==='string'&&/^[a-z0-9:._-]{1,60}$/i.test(body.model)?body.model:null})
 }
 return {ok:true}
}

export async function expireProjectChatRetries(db,now=Date.now()){
 const cutoff=new Date(now-retryLimitMs).toISOString()
 const {results}=await db.query("SELECT scope,data FROM records WHERE kind='chat' AND scope LIKE 'project:%' AND json_extract(data,'$.status')='pending' AND json_extract(data,'$.retryAt') IS NOT NULL AND json_extract(data,'$.firstStartedAt')<=? LIMIT 25",cutoff).all()
 for(const {scope:owner,data} of results){
  const row=JSON.parse(data)
  await db.change(owner,'chat',row,{...row,status:'failed',retryAt:null})
 }
}

export async function advancePlans(db,now=Date.now()){
 const date=new Date(now).toISOString()
 const {results}=await db.query("SELECT scope,data FROM records WHERE kind='plan' AND scope LIKE 'project:%' AND json_extract(data,'$.autonomous')=1 AND json_extract(data,'$.state') IN ('prepared','running') ORDER BY json_extract(data,'$.priority') DESC, json_extract(data,'$.at') LIMIT 50").all()
 for(const record of results){
  const id=record.scope.slice(8)
  if((await db.get(catalog,'project',id))?.state!=='active')continue
  const row=JSON.parse(record.data)
  if(row.notBefore&&row.notBefore>date)continue
  const expired=row.steps.find(s=>s.state==='running'&&s.expires<=date)
  if(expired){
   const state=expired.attempts>=2?'failed':'prepared'
   await db.change(record.scope,'plan',row,{...row,state:state==='failed'?'blocked':'prepared',
    steps:row.steps.map(s=>s.id!==expired.id?s:{...s,state,expires:null,error:'Reserva vencida'})})
   return
  }
  if(row.steps.some(s=>s.state==='running'))continue
  const step=nextSteps(row).find(s=>s.tool)
  if(!step)continue
  const running={...row,state:'running',steps:row.steps.map(s=>s.id!==step.id?s:{...s,state:'running',
    attempts:s.attempts+1,expires:new Date(now+60000).toISOString()})}
  if(!await db.change(record.scope,'plan',row,running))continue
  let state='done', outcome
  try{
   const command={project:id,tool:step.tool,args:step.args}
   const value=await execute(db,{...command,source:'owner',expires:new Date(Date.now()+60000).toISOString()},command)
   outcome=step.tool==='recall'?{memoryIds:value.map(r=>r.id)}:value
  }catch(error){state='failed';outcome=error.status===403?'Permiso denegado':'Resultado inválido'}
  const steps=running.steps.map(s=>s.id!==step.id?s:{...s,state,expires:null,
    ...(state==='done'?{result:outcome,verifiedAt:stamp()}:{error:outcome})})
  const final={...running,steps,state:state==='failed'?'blocked':steps.every(s=>s.state==='done')?'done':'prepared'}
  if(await db.change(record.scope,'plan',running,final))
   await db.create(record.scope,'audit',{id:uid(),plan:row.id,step:step.id,tool:step.tool,state,at:stamp()})
  return
 }
}

async function digestText(text){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}
export async function delegatedRead(db,env,path,request){
 check(env.LOCAL_SIM==='1'&&request.method==='GET','Ruta no disponible.',404)
 const [id,kind,key,...extra]=path.split('/').filter(Boolean)
 const token=request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9-]{72})$/)?.[1]
 check(token&&idPattern.test(id??'')&&!extra.length&&['summary','objective','plan','attachment'].includes(kind),
  'Delegación no autorizada.',403)
 const grant=await db.get(scope(id),'delegation',await digestText(token))
 check(grant&&grant.expires>Date.now()&&grant.resources.includes(kind),'Delegación no autorizada.',403)
 await project(db,id)
 if(kind==='objective'){
  const rows=await db.list(scope(id),kind)
  return rows.filter(row=>!key||row.id===key).map(({id,title})=>({id,title}))
 }
 if(kind==='plan'){
  const rows=await db.list(scope(id),kind)
  return rows.filter(plan=>!key||plan.id===key).map(({id,state,priority})=>({id,state,priority}))
 }
 if(kind==='summary'){
  const row=await db.get(scope(id),'summary','current')
  return {groups:row?.groups??{}}
 }
 return workspaceAPI(db,env,'GET',[id,kind,key].filter(Boolean).join('/'),{})
}
