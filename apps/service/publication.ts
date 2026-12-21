import {approve,permit,verifiedSubmission} from './approval.ts'
import {closed} from './operations.ts'

const scope='owner'
const values=['instagram','youtube','tienda']
function destination(env,channel,company) {
  const match=env['CLARA_PUBLISH_'+channel.toUpperCase()]?.split(':')
  return match?.[0]===company&&/^[A-Za-z0-9_@.-]{1,100}$/.test(match[1]??'')?match[1]:null
}
function connection(env,channel,company) {
  const account=destination(env,channel,company)
  const url=env.CLARA_PUBLICATION_ADAPTER_URL
  const token=env.CLARA_PUBLICATION_ADAPTER_TOKEN
  return account&&url?.startsWith('https://')&&token?{account,url,token}:null
}
const effect=(row,adapter)=>({project:row.company,operation:'publish',destination:adapter.account,
  args:{id:row.id,taskId:row.taskId,version:row.version,channel:row.channel,title:row.title,caption:row.caption,
    asset:row.asset,provider:adapter.url}})
async function current(db,task) {
  const parent=task.parent??task.id
  return !(await db.list(scope,'task')).some(row=>row.parent===parent&&(row.version??1)>(task.version??1))
}
export async function stagePublication(db,env,input,now=new Date()) {
  const {taskId,channel,hash,url}=input
  const task=await db.get(scope,'task',String(taskId??''))
  if (!task||task.status!=='done'||!task.company||!await current(db,task)||
      !values.includes(channel)||!/^[a-f0-9]{64}$/.test(hash??'')||task.sha256&&task.sha256!==hash) return null
  let media
  try {media=new URL(url)} catch {return null}
  if (media.protocol!=='https:'||media.username||media.password) return null
  const account=destination(env,channel,task.company)
  const row={id:crypto.randomUUID().slice(0,12),taskId:task.id,company:task.company,
    title:task.text.split('·')[0].trim().slice(0,100),version:task.version??1,channel,account,
    caption:String(input.caption??'').slice(0,2200),asset:{url:media.href,sha256:hash},status:'draft',createdAt:now.toISOString()}
  await db.create(scope,'publication',row)
  return row
}
export async function approvePublication(db,env,id,now=new Date()) {
  const row=await db.get(scope,'publication',id)
  if (!row||row.status!=='draft') return {error:'Elegí la versión y el destino exactos de un borrador de publicación.'}
  if (closed(now)) return {error:'La jornada comercial cerró. El borrador queda para mañana.'}
  const task=await db.get(scope,'task',row.taskId)
  if (!task||task.status!=='done'||(task.version??1)!==row.version||!await current(db,task)) return {error:'Hay una versión más nueva. Prepará otra aprobación.'}
  const adapter=connection(env,row.channel,row.company)
  if (!adapter||adapter.account!==row.account) return {error:'El borrador quedó guardado. Falta conectar y verificar la cuenta de '+row.channel+'.'}
  const proposal=effect(row,adapter), expires=now.getTime()+900000
  const approval=await approve(db,{...proposal,source:'owner',expires},proposal,now.getTime())
  const next={...row,status:'queued',approvedAt:now.toISOString(),approval:{id:approval.id,expires}}
  return await db.change(scope,'publication',row,next)?next:{error:'La publicación ya cambió de estado.'}
}
export async function processPublications(db,env,now,notify) {
  if (closed(now)) return
  for (const row of await db.list(scope,'publication')) {
    if (row.status==='working'&&now-Date.parse(row.startedAt)>120000) {
      await db.change(scope,'publication',row,{...row,status:'review',reason:'La confirmación se interrumpió. Revisá el canal antes de reenviar.'})
      continue
    }
    if (!['queued','processing'].includes(row.status)) continue
    const task=await db.get(scope,'task',row.taskId)
    const adapter=connection(env,row.channel,row.company)
    if (!task||!await current(db,task)||adapter?.account!==row.account) {
      await db.change(scope,'publication',row,{...row,status:'review',reason:'Cambió la versión o el destino autorizado.'})
      continue
    }
    const next={...row,status:'working',startedAt:now.toISOString()}
    if (!await db.change(scope,'publication',row,next)) continue
    let result
    try {
      const proposal=effect(row,adapter)
      const allowed=row.status==='queued'
        ?await permit(db,{...proposal,source:'owner',expires:row.approval?.expires},row.approval,proposal,now.getTime())
        :await verifiedSubmission(db,row.approval,proposal,now.getTime())
      if(!allowed){
        await db.change(scope,'publication',next,{...next,status:'review',reason:'Falta aprobación exacta y vigente.'})
        continue
      }
      const response=await fetch(adapter.url,{method:'POST',headers:{Authorization:'Bearer '+adapter.token,'Content-Type':'application/json','Idempotency-Key':row.id},
        body:JSON.stringify({action:row.status==='queued'?'publish':'status',id:row.id,company:row.company,
          channel:row.channel,account:row.account,title:row.title,caption:row.caption,asset:row.asset,remoteId:row.remoteId}),
        signal:AbortSignal.timeout(10000)})
      const output=await response.json()
      if (!response.ok||output.account!==row.account||typeof output.id!=='string'||output.sha256!==row.asset.sha256) throw new Error()
      const link=typeof output.url==='string'&&output.url.startsWith('https://')?output.url:null
      if (output.state==='published'&&link) result={...next,status:'published',publishedAt:now.toISOString(),mediaId:output.id,link}
      else if (output.state==='processing') result={...next,status:'processing',remoteId:output.id}
      else throw new Error()
    } catch {result={...next,status:'review',reason:'El canal no confirmó el resultado. Verificar antes de reintentar.'}}
    if (await db.change(scope,'publication',next,result)&&result.status==='published') {
      try {await notify('Publicado · '+row.channel+' · '+row.account+' · '+result.link)}
      catch {await db.change(scope,'publication',result,{...result,notification:'review'})}
    }
  }
}
