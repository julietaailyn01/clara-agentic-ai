import {approve,permit} from './approval.ts'

const active=new Map()
const kind='visual_operation'
const ident=/^[a-z][a-z0-9-]{1,47}$/
const check=(ok,status,message)=>{if(!ok)throw Object.assign(new Error(message),{status})}
export const visualEnabled=env=>env.LOCAL_SIM==='1'&&env.CLARA_STRICT_APPROVALS==='1'&&env.CLARA_P02_VISUAL==='1'
const scope=id=>'project:'+id
const stamp=()=>new Date().toISOString()
function appFor(env,project,name){
 let apps={}
 try{apps=JSON.parse(env.CLARA_P02_VISUAL_APPS??'{}')}catch{}
 const app=ident.test(project)&&ident.test(name)&&Object.hasOwn(apps??{},project)&&Object.hasOwn(apps[project]??{},name)?
  apps[project][name]:null
 check(app,403,'Aplicación visual no autorizada en este proyecto.')
 let origin
 try{origin=new URL(app.origin)}catch{}
 check(origin&&origin.protocol==='http:'&&origin.hostname==='127.0.0.1'&&origin.port&&origin.origin===app.origin&&
  Array.isArray(app.getPaths)&&app.getPaths.length<=16&&app.getPaths.includes(app.entry)&&
  app.getPaths.every(value=>typeof value==='string'&&/^\/[a-z0-9/._-]*$/i.test(value)&&!value.includes('..'))&&
  app.controls&&typeof app.controls==='object'&&Object.keys(app.controls).length<=24,
  400,'Política visual inválida.')
 return {origin:app.origin,entry:app.entry,getPaths:app.getPaths,controls:app.controls,screenshot:false}
}
async function fingerprint(app){
 const data=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(app)))
 return Array.from(new Uint8Array(data),value=>value.toString(16).padStart(2,'0')).join('')
}
function stepsFor(app,input){
 check(Array.isArray(input)&&input.length>0&&input.length<=12,400,'La secuencia debe contener hasta 12 acciones.')
 return input.map(row=>{
  const rule=typeof row?.control==='string'&&Object.hasOwn(app.controls,row.control)?app.controls[row.control]:null
  check(rule&&typeof rule.selector==='string'&&rule.selector.length<=160&&
   ['fill','click','verify'].includes(row.operation)&&Array.isArray(rule.operations)&&rule.operations.includes(row.operation),
   403,'Acción visual fuera del alcance.')
  if(row.operation!=='click')check(typeof row.text==='string'&&row.text.length<=240,400,'Texto visual fuera del presupuesto.')
  return {control:row.control,operation:row.operation,...(row.operation==='click'?{}:{text:row.text})}
 })
}
const view=row=>({id:row.id,app:row.app,state:row.state,at:row.at,actions:row.steps.length})

export async function projectVisual(db,env,project,method,body={}){
 check(visualEnabled(env),403,'Control visual del Pedido 2 desactivado.')
 check((await db.get('workspaces','project',project))?.state==='active',404,'Proyecto no disponible.')
 if(method==='GET')return (await db.list(scope(project),kind)).slice(-25).reverse()
  .map(row=>({...view(row),...(row.state==='draft'||row.state==='paused'?{steps:row.steps}:{})}))
 if(body.operation==='prepare'){
  const app=appFor(env,project,body.app)
  const row={id:crypto.randomUUID(),app:body.app,steps:stepsFor(app,body.steps),policyHash:await fingerprint(app),state:'draft',at:stamp()}
  await db.create(scope(project),kind,row)
  return view(row)
 }
 const row=await db.get(scope(project),kind,body.id)
 check(row,404,'Operación visual no encontrada.')
 if(body.operation==='cancel'||body.operation==='pause'){
  const running=row.state==='running'
  check(running&&body.operation==='cancel'||['draft','approved','paused'].includes(row.state),409,'La operación visual ya terminó o está en comprobación.')
  check(await db.change(scope(project),kind,row,{...row,state:running?'review':body.operation==='pause'?'paused':'cancelled'}),409,'La operación visual cambió.')
  const current=active.get(db.db)
  if(running&&current?.id===row.id&&current.project===project)current.controller.abort()
  return {state:running?'review':body.operation==='pause'?'paused':'cancelled'}
 }
 check(body.operation==='approve'&&['draft','paused'].includes(row.state)&&body.authorize===true,403,'Se requiere aprobar la secuencia exacta.')
 const app=appFor(env,project,row.app)
 check(await fingerprint(app)===row.policyHash,409,'La política cambió. Prepará otra secuencia.')
 const proposal={project,operation:'visual-local',destination:row.app,args:{id:row.id,policyHash:row.policyHash,steps:row.steps}}
 const authority={...proposal,source:'owner',expires:Date.now()+120000}
 const approval=await approve(db,authority,proposal)
 check(await db.change(scope(project),kind,row,{...row,state:'approved',approval:approval.id,expires:approval.expires}),409,'La operación visual cambió.')
 return {state:'approved',id:row.id}
}

export async function advanceVisual(db,env){
 if(!visualEnabled(env)||typeof env.visualRun!=='function'||active.has(db.db))return
 const {results}=await db.query("SELECT scope,data FROM records WHERE kind='visual_operation' AND json_extract(data,'$.state') IN ('approved','running') ORDER BY rowid LIMIT 20").all()
 for(const {scope:stored,data} of results){
  const project=stored.slice(8),row=JSON.parse(data)
  if(row.state==='running'){
   if(Date.now()-Date.parse(row.startedAt)>20000)await db.change(stored,kind,row,{...row,state:'review'})
   continue
  }
  const controller=new AbortController()
  active.set(db.db,{id:row.id,project,controller})
  let running
  try{
   const app=appFor(env,project,row.app)
   check((await db.get('workspaces','project',project))?.state==='active'&&await fingerprint(app)===row.policyHash,
    403,'El alcance visual cambió.')
   const proposal={project,operation:'visual-local',destination:row.app,args:{id:row.id,policyHash:row.policyHash,steps:stepsFor(app,row.steps)}}
   const authority={...proposal,source:'owner',expires:row.expires}
   running={...row,state:'running',startedAt:stamp()}
   if(!await db.change(stored,kind,row,running))return
   check(await permit(db,authority,{id:row.approval},proposal),403,'La autorización visual venció o cambió.')
   const result=await env.visualRun(app,row.steps,{signal:controller.signal})
   check(result?.ok===true,409,'No se pudo verificar el resultado visual.')
   await db.change(stored,kind,running,{...running,state:'done'})
  }catch{
   const source=running??row
   await db.change(stored,kind,source,{...source,state:'review'})
  }finally{active.delete(db.db)}
  return
 }
}
