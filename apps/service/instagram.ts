import {approve,permit,pendingApproval,verifiedSubmission} from './approval.ts'
import { Store } from './store.ts'

const result = (error, status) => Object.assign(new Error(error), {status})
function config(env, company) {
  const account = env.CLARA_INSTAGRAM_COMPANY === company && env.CLARA_INSTAGRAM_ACCOUNT
  const version = env.CLARA_INSTAGRAM_VERSION
  return account && /^\d+$/.test(account) && /^v\d+\.\d+$/.test(version) && env.CLARA_INSTAGRAM_TOKEN
    ? {account, version, token:env.CLARA_INSTAGRAM_TOKEN} : null
}
async function graph(connection, path, fields) {
  const response = await fetch('https://graph.instagram.com/' + connection.version + '/' + path, {
    method:fields ? 'POST':'GET', headers:{Authorization:'Bearer '+connection.token,
      ...(fields ? {'Content-Type':'application/x-www-form-urlencoded'} : {})},
    body:fields && new URLSearchParams(fields), signal:AbortSignal.timeout(8000)
  })
  const body = await response.json()
  if (!response.ok || body.error) throw new Error('Meta rechazó la solicitud.')
  return body
}
function effect(company,post,connection,container=null){
  return {project:company,operation:'publish',destination:connection.account,
    args:{provider:'instagram',version:connection.version,id:post.id,url:post.url,caption:post.caption,format:post.format,container}}
}
export async function instagramAction(db, env, company, body) {
  const scope = 'real:' + company
  if (!body) return {connected:!!config(env,company), posts:await db.list(scope,'instagram')}
  if (body.action === 'draft') {
    let url
    try { url = new URL(body.url) } catch { throw result('Ingresá una URL pública HTTPS.',400) }
    if (url.protocol !== 'https:' || url.username || url.password || !['photo','reel'].includes(body.format) ||
        typeof body.caption !== 'string' || body.caption.length > 2200) throw result('Revisá formato, enlace y texto.',400)
    const connection = config(env,company)
    if (!connection) throw result('Configurá la cuenta de Instagram para esta empresa.',409)
    return db.put(scope,'instagram',{url:url.href, caption:body.caption, format:body.format,
      account:connection.account,status:'draft',createdAt:new Date().toISOString()})
  }
  const post = await db.get(scope,'instagram',String(body.id ?? ''))
  const connection = config(env,company)
  if (body.action !== 'approve' || post?.status !== 'draft' || connection?.account !== post.account)
    throw result('La publicación o la cuenta cambió.',409)
  const queued = {...post,status:'queued',approvedAt:new Date().toISOString()}
  if(env.CLARA_STRICT_APPROVALS==='1'){
    const proposal=effect(company,post,connection),expires=Date.now()+900000
    const grant=await approve(db,{...proposal,source:'owner',expires},proposal)
    queued.creationGrant={id:grant.id,expires}
  }
  if (!await db.change(scope,'instagram',post,queued)) throw result('La publicación ya fue procesada.',409)
  return queued
}
export async function runInstagram(env) {
  const company = env.CLARA_INSTAGRAM_COMPANY
  const connection = config(env,company)
  if (!company || !connection) return
  const db = new Store(env.DB)
  const scope = 'real:' + company
  for (const post of await db.list(scope,'instagram')) {
    if (post.account !== connection.account) continue
    if (['uploading','publishing'].includes(post.status) && Date.now()-Date.parse(post.attemptAt) > 120000) {
      await db.change(scope,'instagram',post,{...post,status:'review'})
      continue
    }
    if (!['queued','processing'].includes(post.status)) continue
    const active = {...post,status:post.status === 'queued' ? 'uploading' : 'publishing',attemptAt:new Date().toISOString()}
    if (!await db.change(scope,'instagram',post,active)) continue
    let next
    try {
      const strict=env.CLARA_STRICT_APPROVALS==='1'
      const creation=effect(company,post,connection)
      if (!post.container) {
        if(strict&&!await permit(db,{...creation,source:'owner',expires:post.creationGrant?.expires},post.creationGrant,creation))
          throw new Error('Carga sin aprobación exacta.')

        const media = post.format === 'reel' ? {media_type:'REELS',video_url:post.url} : {image_url:post.url}
        const {id} = await graph(connection,connection.account+'/media',{...media,caption:post.caption})
        if (!/^\d+$/.test(id ?? '')) throw new Error('Falta el identificador del contenido.')
        next = {...active,container:id,status:'processing'}
        if(strict){
          const publish=effect(company,post,connection,id),expires=post.creationGrant.expires
          const grant=await approve(db,{...publish,source:'owner',expires},publish)
          next.publishGrant={id:grant.id,expires}
        }
      } else {
        const publish=effect(company,post,connection,post.container)
        if(strict&&(!await verifiedSubmission(db,post.creationGrant,creation)||
            !await pendingApproval(db,post.publishGrant,publish)))throw new Error('El comprobante o el destino cambió.')
        const {status_code} = await graph(connection,post.container+'?fields=status_code')
        if (status_code === 'FINISHED') {
          if(strict&&!await permit(db,{...publish,source:'owner',expires:post.publishGrant?.expires},post.publishGrant,publish))
            throw new Error('Publicación fuera de alcance.')
          const {id} = await graph(connection,connection.account+'/media_publish',{creation_id:post.container})
          next = id ? {...active,status:'published',mediaId:id,publishedAt:new Date().toISOString()} : {...active,status:'review'}
        } else {
          const waiting = status_code === 'IN_PROGRESS' && Date.now()-Date.parse(post.approvedAt) < 600000
          next = {...active,status:waiting ? 'processing' : 'review',providerStatus:status_code}
        }
      }
    } catch {
      next = {...active,status:'review'}
    }
    await db.change(scope,'instagram',active,next)
  }
}
