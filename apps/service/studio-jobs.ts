const owner='owner'
const allowed=['queued','rendering','failed','review','verified','delivered']
const future=ms=>new Date(Date.now()+ms).toISOString()
export async function claimStudio(db,commercialOpen=true) {
  const rows=(await db.list(owner,'task')).filter(task=>['studio-video','studio-image'].includes(task.kind))
  const now=new Date().toISOString()
  if (rows.some(task=>task.status==='running'&&task.expires>now)) return null
  const active=rows.find(task=>['submitting','rendering','uploading'].includes(task.phase)&&['pending','running'].includes(task.status))
  const item=active??(commercialOpen?rows.find(task=>['pending','running'].includes(task.status)&&task.phase==='queued'&&(!task.nextAttempt||task.nextAttempt<=now)):null)
  if (!item || item.nextAttempt>now) return null
  const next={...item,operation:crypto.randomUUID(),attempt:(item.attempt??0)+1,startedAt:new Date().toISOString(),status:'running',lease:crypto.randomUUID(),expires:future(180000)}
  return await db.change(owner,'task',item,next)?next:null
}
export async function updateStudio(db,payload) {
  const item=await db.get(owner,'task',String(payload.id??''))
  if (!['studio-video','studio-image'].includes(item?.kind)||item.status!=='running'||item.lease!==payload.lease||item.expires<=new Date().toISOString()) return null
  const output={}
  if (typeof payload.file==='string') output.file=payload.file.slice(0,700)
  if (/^[a-f0-9]{64}$/.test(payload.sha256??'')) output.sha256=payload.sha256
  if (payload.metadata&&typeof payload.metadata==='object') {
    const {seconds,width,height,audio}=payload.metadata
    if ([seconds,width,height].every(Number.isFinite)) output.metadata={seconds,width,height,audio:audio===true}
  }
  if (/^[a-f0-9]{32}$/.test(payload.studioId??'')) output.studioId=payload.studioId
  if (/^GPU-[a-fA-F0-9-]{36}$/.test(payload.gpu??'')) output.gpu=payload.gpu
  if (typeof payload.waiting==='string') output.waiting=payload.waiting.slice(0,250)
  if (typeof payload.studioStatus==='string') output.studioStatus=payload.studioStatus.slice(0,40)
  const checkpoint=payload.checkpoint
  let next
  if (checkpoint) {
    if (!(item.phase==='queued'&&checkpoint==='submitting'||item.phase==='rendering'&&checkpoint==='uploading')) return null
    next={...item,...output,phase:checkpoint}
  } else {
    const {phase}=payload
    if (!allowed.includes(phase)) return null
    const done=['delivered','verified'].includes(phase)
    const pending=['rendering','queued'].includes(phase)
    if (phase==='delivered'&&(!Number.isSafeInteger(payload.messageId)||payload.messageId<=0||!output.file||!output.metadata)) return null
    const {lease,expires,waiting,...rest}=item
    next={...rest,...output,phase,status:pending?'pending':done?'done':'failed',finishedAt:pending?null:new Date().toISOString(),
      nextAttempt:pending?future(Math.min(60,Math.max(2,Number(payload.retry)||5))*1000):null,
      error:typeof payload.error==='string'?payload.error.slice(0,300):null,
      ...(phase==='delivered'?{telegramDelivery:'sent',telegramMessageId:payload.messageId}:{})}
  }
  return await db.change(owner,'task',item,next)?next:null
}
