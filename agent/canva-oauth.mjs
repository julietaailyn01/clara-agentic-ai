import {execFileSync} from 'node:child_process'
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto'
import {createServer} from 'node:http'
import {mkdir,readFile,writeFile,rename} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const dir=resolve('.dev','canva')
const file=resolve(dir,'oauth.dpapi')
const origin='http://127.0.0.1:8790'
const redirect=origin+'/oauth/redirect'
const scopes='design:content:write design:content:read design:meta:read'
export const canvaSetup=origin
const api='https://api.canva.com/rest/v1'
const random=()=>randomBytes(32).toString('base64url')
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b))
let oauthSerial=Promise.resolve()
const serial=fn=>{
  const result=oauthSerial.then(fn,fn)
  oauthSerial=result.catch(()=>{})
  return result
}

function dpapi(input,method) {
  const script='Add-Type -AssemblyName System.Security; $inputText=[Console]::In.ReadToEnd().Trim(); '+
    '$buffer=[Convert]::FromBase64String($inputText); '+
    '$output=[System.Security.Cryptography.ProtectedData]::'+method+
    '($buffer,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Write([Convert]::ToBase64String($output))'
  return Buffer.from(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
    input:Buffer.from(input).toString('base64'),encoding:'utf8',windowsHide:true,timeout:10000
  }).trim(),'base64')
}

export async function readCanva() {
  try{return JSON.parse(dpapi(await readFile(file),'Unprotect').toString('utf8'))}
  catch(error){if(error.code==='ENOENT')return null;throw new Error('Windows no pudo leer la conexiÃ³n de Canva.')}
}
async function saveCanva(data) {
  await mkdir(dir,{recursive:true})
  const temp=resolve(dir,random()+'.tmp')
  await writeFile(temp,dpapi(JSON.stringify(data),'Protect'),{flag:'wx'})
  await rename(temp,file)
}

async function exchange(config,params) {
  const response=await fetch(api+'/oauth/token',{method:'POST',redirect:'error',
    headers:{Authorization:'Basic '+Buffer.from(config.clientId+':'+config.clientSecret).toString('base64'),
      'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params),signal:AbortSignal.timeout(15000)})
  if(!response.ok)throw Object.assign(new Error('Canva OAuth rechazÃ³ la solicitud ('+response.status+').'),{status:response.status})
  const result=await response.json()
  if(!result.access_token||!result.refresh_token||!Number.isFinite(result.expires_in))throw new Error('Canva no devolviÃ³ un permiso renovable.')
  return {...config,access:result.access_token,refresh:result.refresh_token,expires:Date.now()+result.expires_in*1000}
}

export async function canvaToken(force=false) {
  return serial(async()=>{
    const config=await readCanva()
    if(!config?.refresh)return null
    if(!force&&config.expires-Date.now()>90000)return config.access
    try{
      const next=await exchange(config,{grant_type:'refresh_token',refresh_token:config.refresh})
      await saveCanva(next)
      return next.access
    }catch(error){
      if([400,401,403].includes(error.status)){
        await saveCanva({clientId:config.clientId,clientSecret:config.clientSecret})
        return null
      }
      throw error
    }
  })
}

const screen=(message,extra='')=>'<!doctype html><html lang="es"><meta charset="utf-8"><title>Conectar Canva Â· Clara</title><h1>Conectar Canva</h1><p>'+message+'</p>'+extra+'</html>'
const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; form-action 'self' https://www.canva.com/api/oauth/authorize; frame-ancestors 'none'; base-uri 'none'",
  'X-Content-Type-Options':'nosniff'}
let pending=null
const forms=new Map()
function show(res,code,content){res.writeHead(code,headers);res.end(content)}

export function canvaConnectServer() {
  return createServer(async(req,res)=>{
    const url=new URL(req.url,origin)
    if(req.headers.host!=='127.0.0.1:8790')return show(res,400,screen('UsÃ¡ la direcciÃ³n local de Clara.'))
    try{
      if(url.pathname==='/'&&req.method==='GET'){
        const config=await readCanva()
        const formToken=random()
        forms.set(formToken,Date.now()+1800000)
        while(forms.size>16)forms.delete(forms.keys().next().value)
        const configured=config?.clientId&&config?.clientSecret
        const details=configured?'':'<p>RegistrÃ¡ Clara como integraciÃ³n pÃºblica de prueba en el Portal de Canva, habilitÃ¡ Canva REST APIs y registrÃ¡ <code>'+redirect+'</code> como Redirect URL. PermitÃ­ scopes <code>'+scopes+'</code>.</p><p><a href="https://www.canva.com/developers/">Portal de Canva</a></p><label>Client ID <input name="clientId" required autocomplete="off"></label><p><label>Client secret de la integraciÃ³n <input type="password" name="clientSecret" required autocomplete="off"></label></p>'
        return show(res,200,screen(config?.refresh?'Hay una cuenta conectada.':'AutorizÃ¡ a Clara en el sitio oficial de Canva.',
          '<form method="post" action="/connect"><input type="hidden" name="token" value="'+formToken+'">'+details+'<button>Conectar Canva</button></form>'))
      }
      if(url.pathname==='/connect'&&req.method==='POST'){
        const from=req.headers.origin
        const site=req.headers['sec-fetch-site']
        const sameOrigin=from===origin||((from===undefined||from==='null')&&site==='same-origin')
        if(!sameOrigin||site==='cross-site')return show(res,403,screen('AbrÃ­ de nuevo http://127.0.0.1:8790/ y enviÃ¡ el formulario desde esa pÃ¡gina.'))
        let body=''
        for await(const chunk of req){body+=chunk;if(body.length>4096)return show(res,413,screen('Formulario demasiado grande.'))}
        const form=new URLSearchParams(body)
        const token=form.get('token')
        if(!(forms.get(token)>Date.now()))return show(res,403,screen('VolvÃ© a abrir el formulario.'))
        forms.delete(token)
        const saved=await readCanva()
        const config={clientId:form.get('clientId')||saved?.clientId,clientSecret:form.get('clientSecret')||saved?.clientSecret}
        if(!config.clientId||!config.clientSecret)return show(res,400,screen('Faltan las credenciales de la integraciÃ³n.'))
        const verifier=random(),state=random()
        pending={config,verifier,state,until:Date.now()+600000}
        const target=new URL('https://www.canva.com/api/oauth/authorize')
        target.search=new URLSearchParams({client_id:config.clientId,redirect_uri:redirect,response_type:'code',scope:scopes,state,
          code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'s256'}).toString()
        return res.writeHead(303,{...headers,'Referrer-Policy':'no-referrer',Location:target.href}).end()
      }
      if(url.pathname==='/oauth/redirect'&&req.method==='GET'){
        const flow=pending
        if(!flow||flow.until<Date.now()||!same(url.searchParams.get('state'),flow.state))
          return show(res,403,screen('La autorizaciÃ³n venciÃ³. VolvÃ© a Conectar Canva.'))
        pending=null
        const code=url.searchParams.get('code')
        if(!code)return show(res,400,screen('Canva no concediÃ³ acceso.'))
        await serial(async()=>{
          const next=await exchange(flow.config,{grant_type:'authorization_code',code,code_verifier:flow.verifier,redirect_uri:redirect})
          await saveCanva(next)
        })
        return res.writeHead(303,{...headers,Location:'/connected'}).end()
      }
      if(url.pathname==='/connected'&&req.method==='GET')return show(res,200,screen('Canva autorizÃ³ a Clara. Ya podÃ©s cerrar esta pestaÃ±a.'))
      return show(res,404,screen('PÃ¡gina no encontrada.'))
    }catch(error){return show(res,502,screen(error.status?'Canva rechazÃ³ la autorizaciÃ³n. RevisÃ¡ los permisos y la Redirect URL en la integraciÃ³n.':'No pude completar la conexiÃ³n de Canva.'))}
  })
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(existsSync(new URL('../.dev/pedido01-operativo.json',import.meta.url))) throw new Error('Canva deshabilitado en el perfil del Pedido 1.')
  canvaConnectServer().listen(8790,'127.0.0.1',()=>console.log('Conectar Canva: '+origin))
}
