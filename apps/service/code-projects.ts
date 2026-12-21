import {approve,permit} from './approval.ts'

const type='code_job'
const safeId=/^[a-z][a-z0-9-]{1,47}$/
const uuid=/^[a-f0-9-]{36}$/
const source=/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:mjs|js|json|md)$/
const check=(ok,status,message)=>{if(!ok)throw Object.assign(new Error(message),{status})}
const scope=id=>'project:'+id
const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
 new TextEncoder().encode(JSON.stringify(value)))),byte=>byte.toString(16).padStart(2,'0')).join('')
const stamp=()=>new Date().toISOString()
export const codeEnabled=env=>env.LOCAL_SIM==='1'&&env.CLARA_CORE_ONLY==='1'&&env.CLARA_STRICT_APPROVALS==='1'&&
 !!env.CODE_CONFIG?.cache&&!!env.CODE_CONFIG?.projects
const codeModel='qwen2.5-coder:7b'

export function repoPolicy(env,project,repository){
 const table=Object.hasOwn(env.CODE_CONFIG.projects,project)?env.CODE_CONFIG.projects[project]:null
 const repo=typeof repository==='string'&&safeId.test(repository)&&Object.hasOwn(table??{},repository)?table[repository]:null
 check(repo&&typeof repo.path==='string'&&/^[A-Z]:[\\/]/i.test(repo.path)&&
  ['read','edit','test'].every(key=>Array.isArray(repo[key])&&repo[key].length&&repo[key].length<=20&&
   repo[key].every(x=>typeof x==='string'&&source.test(x)&&!/secret|credential|token|private|password|package\.json/i.test(x)))&&
   repo.edit.every(x=>/\.m?js$/.test(x)&&!repo.test.includes(x))&&repo.test.every(x=>/\.mjs$/.test(x)),
  403,'Repositorio o archivos fuera del alcance autorizado.')
 return repo
}
const proposal=(row,project)=>({project,operation:'code-local',destination:row.repository,
 args:{id:row.id,task:row.task,policy:row.policy,model:codeModel}})
const publicRow=({id,repository,status,task,patch,commit,reason,at,attempt,stage})=>
 ({id,repository,status,task,patch,commit,reason,at,attempt,stage})

export async function ownerCode(db,env,project,method,body={}){
 check(codeEnabled(env),403,'No hay repositorios de código configurados.')
 check(safeId.test(project)&&((await db.get('workspaces','project',project))?.state==='active'),404,'Proyecto no disponible.')
 const where=scope(project)
 if(method==='GET'){
  const repositories=Object.keys(env.CODE_CONFIG.projects[project]??{}).flatMap(id=>{
   try{const {read,edit,test}=repoPolicy(env,project,id);return [{id,read,edit,test}]}catch{return []}
  })
  return {repositories,jobs:(await db.list(where,type)).slice(-20).reverse().map(publicRow)}
 }
 if(body.operation==='prepare'){
  const repo=repoPolicy(env,project,body.repository)
  check(typeof body.task==='string'&&body.task.trim()&&body.task.length<=1500,400,'Describí la tarea de código.')
  const row={id:crypto.randomUUID(),repository:body.repository,task:body.task,policy:await digest(repo),status:'draft',at:stamp()}
  check(await db.create(where,type,row),409,'La tarea ya existe.')
  return publicRow(row)
 }
 check(typeof body.id==='string'&&uuid.test(body.id),400,'Trabajo inválido.')
 const row=await db.get(where,type,body.id)
 check(row,404,'Trabajo no encontrado.')
 let next
 if(body.operation==='approve'){
  check(row.status==='draft'&&body.authorize===true,409,'Confirmá la tarea exacta.')
  const repo=repoPolicy(env,project,row.repository)
  check(row.policy===await digest(repo),409,'Cambió el alcance del repositorio.')
  const request=proposal(row,project)
  const grant=await approve(db,{...request,source:'owner',expires:Date.now()+900000},request)
  next={...row,status:'queued',approval:grant.id,approvalExpires:grant.expires}
 }else if(body.operation==='cancel'){
  check(['draft','queued','running'].includes(row.status),409,'La tarea ya terminó.')
  next={...row,status:row.status==='running'?'cancelling':'cancelled'}
 }else{
  check(body.operation==='review'&&body.authorize===true&&row.status==='review'&&row.commit===body.commit,
   409,'Revisá el parche y confirmá el commit exacto.')
  next={...row,status:'reviewed',reviewedAt:stamp()}
 }
 check(await db.change(where,type,row,next),409,'La tarea cambió.')
 return publicRow(next)
}

export async function expireCode(db){
 const {results}=await db.query("SELECT scope,data FROM records WHERE kind=? AND json_extract(data,'$.status') IN ('queued','running','cancelling') LIMIT 50",type).all()
 for(const {scope:where,data} of results){
  const row=JSON.parse(data)
  if((row.status==='queued'?row.approvalExpires:row.expires)<=Date.now())
   await db.change(where,type,row,{...row,status:'failed',reason:'interrupted',lease:null})
 }
}

export async function agentCode(db,env,operation,body){
 check(codeEnabled(env),403,'Codificación no habilitada.')
 if(operation==='claim'){
  const {results}=await db.query("SELECT scope,data FROM records WHERE kind=? AND json_extract(data,'$.status')='queued' ORDER BY rowid LIMIT 10",type).all()
  for(const {scope:where,data} of results){
   const row=JSON.parse(data), project=where.slice(8)
   if((await db.get('workspaces','project',project))?.state!=='active')continue
   let repo
   try{repo=repoPolicy(env,project,row.repository)}catch{continue}
   if(await digest(repo)!==row.policy)continue
   const running={...row,status:'running',stage:'prepare',lease:crypto.randomUUID(),expires:Date.now()+900000}
   if(!await db.change(where,type,row,running))continue
   const request=proposal(row,project)
   if(!await permit(db,{...request,source:'owner',expires:row.approvalExpires},{id:row.approval},request)){
    await db.change(where,type,running,{...running,status:'failed',reason:'approval',lease:null})
    continue
   }
   return {job:{id:row.id,project,repository:row.repository,lease:running.lease,policy:row.policy,task:row.task}}
  }
  return {}
 }
 check(safeId.test(body.project??'')&&uuid.test(body.id??''),400,'Identificador inválido.')
 const where=scope(body.project)
 const row=await db.get(where,type,body.id)
 check(row&&row.lease===body.lease&&row.expires>Date.now()&&['running','cancelling'].includes(row.status),409,'Reserva de código vencida.')
 if(operation==='check'){
  if(row.status==='cancelling')return {continue:false}
  if(['prepare','generate','test','export'].includes(body.stage)){
   await db.change(where,type,row,{...row,stage:body.stage})
  }
  return {continue:true}
 }
 check(operation==='result',400,'Operación de código inválida.')
 const passed=row.status==='running'&&typeof body.patch==='string'&&body.patch.startsWith('diff --git ')&&
  body.patch.length<=64000&&typeof body.commit==='string'&&/^[a-f0-9]{40,64}$/.test(body.commit)
 const next={...row,lease:null,status:row.status==='cancelling'?'cancelled':passed?'review':'failed',
  ...(passed?{patch:body.patch,commit:body.commit}:{reason:'no_verified_result'})}
 check(await db.change(where,type,row,next),409,'El estado de la tarea cambió.')
 return {status:next.status}
}
