import {ebookArtifact} from './ebook.ts'
const types = new Set(['draft','app','video','instagram-profile','code','ebook'])
const maxSize = 90000

export function newTask(text, kind, id = crypto.randomUUID()) {
  if (typeof text !== 'string' || !text.trim() || !types.has(kind)) return null
  return {id, text:text.trim().slice(0, 4000), kind, status:'pending', createdAt:new Date().toISOString()}
}

export function artifact(kind, value) {
  if (typeof value !== 'string' || !value.length || value.length > maxSize) return null
  if (kind === 'app') {
    if (!/<html[\s>]/i.test(value) || !/<\/html>\s*$/i.test(value)) return null
    return {filename:'index.html', content:value}
  }
  if (kind === 'video') {
    let scenes
    try { scenes = JSON.parse(value) } catch { return null }
    if (!Array.isArray(scenes) || scenes.length < 2 || scenes.length > 8 ||
      !scenes.every(scene => scene && typeof scene.text === 'string' && scene.text.trim() && scene.text.length <= 140)) return null
    return {filename:'guion.json', content:JSON.stringify(scenes.map(({text}) => ({text})), null, 2)}
  }
  return {filename:kind === 'instagram-profile' ? 'perfil-instagram.md' : kind === 'code' ? 'revision.diff.txt' : 'borrador.md', content:value}
}

export async function claimTask(db,commercialOpen=true) {
  const now = new Date().toISOString()
  for (const task of await db.list('owner','task')) {
    if (['studio-video','studio-image'].includes(task.kind)|| !commercialOpen&&task.company) continue
    if (task.status !== 'pending' && !(task.status === 'running' && task.expires < now)) continue
    if (task.nextAttempt && task.nextAttempt > now) continue
    if(task.status==='running'&&['code','codex'].includes(task.kind)){
      await db.change('owner','task',task,{...task,status:'review',lease:null})
      continue
    }
    const job = {...task,operation:crypto.randomUUID(),attempt:(task.attempt??0)+1,startedAt:new Date().toISOString(), kind:task.kind ?? 'draft', status:'running', lease:crypto.randomUUID(),
      expires:new Date(Date.now()+180000).toISOString()}
    if (await db.change('owner','task',task,job)) return job
  }
  return null
}

export async function finishTask(db, payload) {
  const task = await db.get('owner','task',String(payload.id ?? ''))
  if (!task || task.status !== 'running' || task.lease !== payload.lease ||
      task.expires <= new Date().toISOString()) return null
  const output = payload.output != null ? (task.kind==='ebook' && typeof payload.output==='string' && payload.output.trim() ? ebookArtifact(task.text.split('·')[0].trim(),payload.output) : artifact(task.kind,payload.output)) : null
  const {lease,expires,...base} = task
  const pending = payload.paused === true
  const next = {...base, model:payload.model,status:pending ? 'pending' : output ? 'done' : 'failed',
    artifact:output, finishedAt:pending ? null : new Date().toISOString(),
    nextAttempt:pending ? new Date(Date.now()+15000).toISOString() : null,
    error:output || pending ? null : String(payload.error ?? 'El modelo devolvió un formato incompleto. Volvé a intentarlo con un encargo más específico.').slice(0,300)}
  return await db.change('owner','task',task,next) ? next : null
}
