import {safeCanvaEdit} from '../apps/service/canva-link.mjs'
import {execFileSync} from 'node:child_process'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {canvaSetup,canvaToken} from './canva-oauth.mjs'

const api='https://api.canva.com/rest/v1'
const b64=value=>Buffer.from(value).toString('base64')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))

export function makeCatPdf({width,height}) {
  if(![width,height].every(n=>Number.isFinite(n)&&n>=5&&n<=200))throw new Error('Medida fuera de rango')
  const [w,h]=[width,height].map(cm=>Number((cm*72/2.54).toFixed(5)))
  const scale=Math.min(w,h)/500
  const content=[
    '0.97 0.94 0.88 rg 0 0 '+w+' '+h+' re f',
    'q '+scale+' 0 0 '+scale+' '+((w-500*scale)/2)+' '+((h-500*scale)/2)+' cm',
    '0.87 0.78 0.62 rg 250 70 m 350 70 398 145 398 245 c 398 355 333 423 250 423 c 160 423 102 350 102 245 c 102 145 155 70 250 70 c f',
    '0.16 0.19 0.22 rg 267 120 m 211 120 181 147 180 192 c 179 222 206 254 240 255 c 281 258 302 229 306 191 c 310 149 302 119 267 120 c f',
    '0.16 0.19 0.22 RG 18 w 1 J 277 130 m 345 119 373 152 359 199 c S',
    '0.16 0.19 0.22 rg 173 266 m 159 296 161 349 165 361 c 170 372 206 347 220 333 c 235 337 250 337 265 333 c 282 348 315 372 321 362 c 326 347 327 296 311 266 c 298 238 274 230 242 230 c 212 230 188 240 173 266 c f',
    '0.89 0.57 0.51 rg 175 341 m 197 328 l 179 317 l h f 311 341 m 290 328 l 307 317 l h f',
    '0.96 0.82 0.56 RG 4 w 209 291 m 215 301 226 301 233 291 c S 252 291 m 259 301 270 301 276 291 c S',
    '0.89 0.57 0.51 rg 236 280 m 250 280 l 243 273 l h f',
    '0.96 0.94 0.87 RG 2 w 187 280 m 149 290 l S 188 272 m 150 269 l S 297 280 m 335 290 l S 296 272 m 334 269 l S',
    'Q'
  ].join('\n')
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] /Resources << >> /Contents 4 0 R >>',
    '<< /Length '+Buffer.byteLength(content)+' >>\nstream\n'+content+'\nendstream'
  ]
  let pdf='%PDF-1.4\n'
  const offsets=[]
  for(const [i,object] of objects.entries()){
    offsets.push(Buffer.byteLength(pdf))
    pdf+=(i+1)+' 0 obj\n'+object+'\nendobj\n'
  }
  const xref=Buffer.byteLength(pdf)
  pdf+='xref\n0 5\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n'
  return Buffer.from(pdf)
}

async function request(path,token,options={}) {
  const response=await fetch(api+path,{...options,redirect:'error',
    headers:{Authorization:'Bearer '+token,...options.headers},signal:AbortSignal.timeout(20000)})
  if(!response.ok)throw Object.assign(new Error('Canva API '+response.status),{status:response.status})
  return response.json()
}

async function waitJob(type,job,token) {
  for(let i=0;i<19;i++){
    if(job?.status==='success')return job
    if(job?.status!=='in_progress'||!/^[\w-]{8,100}$/.test(job.id))throw new Error('Canva no completó la operación '+type)
    await sleep(1700)
    ;({job}=await request('/'+type+'/'+job.id,token))
  }
  throw new Error('Canva sigue procesando '+type)
}

export async function officialCanva(job,folder,python,evidence,pause) {
  let token=await canvaToken()
  if(!token)pause('Conectá Canva en '+canvaSetup+' y retomo el diseño.')
  const ask=async(path,options)=>{
    try{return await request(path,token,options)}
    catch(error){
      if(error.status!==401)throw error
      token=await canvaToken(true)
      if(!token)throw Object.assign(new Error('Canva desconectado'),{status:401})
      return request(path,token,options)
    }
  }
  const stateFile=join(folder,'canva-connect-job.json')
  let state
  try{state=JSON.parse(await readFile(stateFile,'utf8'))}catch(error){if(error.code!=='ENOENT')throw error}
  if(!state){
    const body=makeCatPdf(job.custom)
    await writeFile(stateFile,JSON.stringify({submitting:true}),{flag:'wx'})
    let created
    try{({job:created}=await ask('/imports',{method:'POST',headers:{'Content-Type':'application/octet-stream',
      'Import-Metadata':JSON.stringify({title_base64:b64('Gato ilustrado · '+job.custom.width+' × '+job.custom.height+' cm'),mime_type:'application/pdf'})},body}))
    }catch(error){
      if([400,401,403,429].includes(error.status))await unlink(stateFile)
      if(error.status===401)pause('Volvé a conectar Canva en '+canvaSetup+' y retomo el diseño.')
      if(error.status===403)pause('Autorizá los permisos de lectura y escritura de diseños en '+canvaSetup+' para que Clara pueda continuar.')
      if(error.status===429)pause('Canva limitó temporalmente los pedidos; Clara va a reintentar.')
      throw error
    }
    if(!/^[\w-]{8,100}$/.test(created?.id))throw new Error('Canva no devolvió identificador de importación')
    state={id:created.id}
    await writeFile(stateFile,JSON.stringify(state))
  }
  if(!/^[\w-]{8,100}$/.test(state.id??''))pause('Canva no confirmó la importación; necesito verificar si creó el diseño antes de reintentarlo.')
  const imported=await waitJob('imports',(await ask('/imports/'+state.id)).job,token)
  const [item,extra]=imported.result?.designs??[]
  if(extra||!/^[\w-]+$/.test(item?.id??''))throw new Error('La importación no confirmó un diseño único')
  const {design}=await ask('/designs/'+item.id)
  const edit=design?.urls?.edit_url
  if(design?.id!==item.id||design.page_count!==1||!safeCanvaEdit(edit))throw new Error('El usuario conectado no tiene un diseño editable de una página')
  const response=await ask('/exports',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({design_id:item.id,format:{type:'png',pages:[1]}})})
  const exported=await waitJob('exports',response.job,token)
  const download=new URL(exported.urls?.[0])
  if(download.protocol!=='https:'||!download.hostname.endsWith('.canva.com'))throw new Error('La exportación no proviene de Canva')
  const png=await fetch(download,{redirect:'error',signal:AbortSignal.timeout(20000)})
  if(!png.ok)throw new Error('No pude revisar la exportación de Canva')
  const bytes=Buffer.from(await png.arrayBuffer())
  const path=join(folder,'canva-verificacion.png')
  await writeFile(path,bytes)
  const proof=JSON.parse(execFileSync(python,['-B','agent/canva-proof.py',path,String(job.custom.width),String(job.custom.height)],
    {encoding:'utf8',windowsHide:true,timeout:10000}))
  evidence.push('Canva Connect: importación privada, acceso editable y exportación verificados · '+proof.pixels.join(' × ')+' px')
  await writeFile(join(folder,'verified-canva.json'),JSON.stringify({id:item.id,edit,...proof}))
  return {edit}
}
