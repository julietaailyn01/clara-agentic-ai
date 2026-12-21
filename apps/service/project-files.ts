import {createHash,randomUUID,timingSafeEqual} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {lstat,mkdir,open,realpath,rename,unlink} from 'node:fs/promises'
import {dirname,join,resolve,isAbsolute,basename} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {Store} from './store.ts'
import {approve,permit} from './approval.ts'

const runExtractor=promisify(execFile)
const activeUploads=new Set()
const activeMoves=new Set()
let creativeBusy=false
const idPattern=/^[a-z][a-z0-9-]{1,47}$/
const uuidPattern=/^[a-f0-9-]{36}$/
const fail=(status,message)=>Object.assign(new Error(message),{status})
const check=(condition,status,message)=>{if(!condition)throw fail(status,message)}
const directory=async path=>{
 const absolute=resolve(path)
 const previous=dirname(absolute)
 if(previous!==absolute)check((await realpath(previous)).toLowerCase()===previous.toLowerCase(),409,'Almacenamiento con ruta indirecta.')
 try{await mkdir(absolute)}catch(error){if(error.code!=='EEXIST')throw error}
 check((await realpath(absolute)).toLowerCase()===absolute.toLowerCase()&&(await lstat(absolute)).isDirectory(),
  409,'Almacenamiento con ruta indirecta.')
 return absolute
}
const positive=(value,fallback,cap)=>Number.isSafeInteger(Number(value))&&Number(value)>0?Math.min(Number(value),cap):fallback

function authenticated(env,auth){
 const wanted=Buffer.from('Bearer '+env.CLARA_OWNER_TOKEN)
 const supplied=Buffer.from(auth??'')
 return typeof env.CLARA_OWNER_TOKEN==='string'&&env.CLARA_OWNER_TOKEN.length>=16&&
  wanted.length===supplied.length&&timingSafeEqual(wanted,supplied)
}
function writeJson(out,status,value){
 out.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
 out.end(JSON.stringify(value))
}
const normalizeText=value=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()
const metadata=row=>{const {index,...value}=row;return value}
function documentSearch(rows,query){
 const terms=[...new Set(normalizeText(query).match(/[\p{L}\p{N}]{2,}/gu)??[])].slice(0,12)
 if(!terms.length)return []
 return rows.flatMap(row=>{
  const content=normalizeText(row.name+' '+(row.index??''))
  const matches=terms.filter(term=>content.includes(term)).length
  return matches?[{...metadata(row),matches}]:[]
 }).sort((a,b)=>b.matches-a.matches).slice(0,30)
}
async function moveFile(db,scope,kind,row,restoring){
 const phases=restoring?['deleted','restoring','active']:['active','deleting','deleted']
 const [from,moving,final]=phases
 const current=row.state??'active'
 if(current===final)return metadata(row)
 check(current===from||current===moving,409,'Otra operación está modificando ese archivo.')
 check(!activeMoves.has(row.id),409,'El archivo ya se está moviendo.')
 activeMoves.add(row.id)
 try{
  let pending=row
  if(current===from){
   pending={...row,state:moving}
   check(await db.change(scope,kind,row,pending),409,'El archivo cambió.')
  }
  const base=await directory(join(await directory('.dev/attachments'),'p02-files'))
  const trash=await directory(join(base,'trash'))
  const live=join(base,row.id), archived=join(trash,row.id)
  const source=restoring?archived:live, target=restoring?live:archived
  const inspect=async location=>{
   try{
    const info=await lstat(location)
    check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size===row.bytes,409,'Archivo alterado.')
    return true
   }catch(error){if(error.code==='ENOENT')return false;throw error}
  }
  const atSource=await inspect(source),atTarget=await inspect(target)
  check(atSource!==atTarget,409,'No se puede verificar la ubicación del archivo.')
  if(atSource)await rename(source,target)
  const saved={...pending,state:final}
  check(await db.change(scope,kind,pending,saved),409,'Revisá el estado del archivo.')
  return metadata(saved)
 }finally{activeMoves.delete(row.id)}
}
export async function renderProjectFile(db,env,project,body){
 const scope='project:'+project, kind='stored_file'
 check((await db.get('workspaces','project',project))?.state==='active',404,'Proyecto no disponible.')
 check(body?.authorize===true&&uuidPattern.test(body.source??'')&&['image','video'].includes(body.format),400,'Elegí y autorizá la referencia exacta.')
 const ffmpeg=env.CLARA_P02_FFMPEG
 check(env.CLARA_P02_CREATIVE==='1'&&typeof ffmpeg==='string'&&isAbsolute(ffmpeg)&&/^ffmpeg(?:\.exe)?$/i.test(basename(ffmpeg)),403,'FFmpeg local no configurado.')
 const source=await db.get(scope,kind,body.source)
 check(source&&(!source.state||source.state==='active')&&/\.(png|jpe?g)$/i.test(source.name),404,'Referencia PNG o JPEG no disponible.')
 check(!creativeBusy&&!activeUploads.has(project),409,'Hay una operación creativa o de archivos en curso.')
 creativeBusy=true
 activeUploads.add(project)
 const id=randomUUID(), proposal={project,operation:'creative-local',destination:id,args:{source:source.id,sha256:source.sha256,format:body.format}}
 let target,temporary,installed=false
 try{
  const authority={...proposal,source:'owner',expires:Date.now()+90000}
  const grant=await approve(db,authority,proposal)
  check(await permit(db,authority,grant,proposal),403,'Render fuera de alcance.')
  const root=await directory(join(await directory('.dev/attachments'),'p02-files'))
  const input=join(root,source.id)
  const info=await lstat(input)
  check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size===source.bytes&&source.bytes<=20*1024**2,409,'Referencia alterada.')
  const file=await open(input,'r')
  try{
   const hash=createHash('sha256')
   for await(const data of file.createReadStream({autoClose:false,start:0}))hash.update(data)
   check(hash.digest('hex')===source.sha256,409,'Referencia alterada.')
  }finally{await file.close()}
  target=join(root,id);temporary=join(root,id+'.render')
  const video=body.format==='video'
  const filter='scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1'
  const args=['-nostdin','-v','error','-n','-protocol_whitelist','file','-hwaccel','none','-threads','2','-filter_threads','2',
   '-f','image2','-c:v',/\.png$/i.test(source.name)?'png':'mjpeg',...(video?['-loop','1','-framerate','24']:[]),'-i',input,'-vf',filter,'-an',
   ...(video?['-t','5','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-movflags','+faststart','-f','mp4']:['-frames:v','1','-c:v','png','-f','image2']),'-threads','2',temporary]
  const localEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>['PATH','SYSTEMROOT','SYSTEMDRIVE','WINDIR','TEMP','TMP','PATHEXT'].includes(key.toUpperCase())))
  await runExtractor(ffmpeg,args,{env:localEnv,timeout:30000,maxBuffer:30000,windowsHide:true})
  const ffprobe=join(dirname(ffmpeg),basename(ffmpeg).toLowerCase().endsWith('.exe')?'ffprobe.exe':'ffprobe')
  const inspected=await runExtractor(ffprobe,['-v','error','-show_streams','-show_format','-of','json',temporary],{env:localEnv,timeout:5000,maxBuffer:30000,windowsHide:true})
  const verified=JSON.parse(inspected.stdout)
  check(verified.streams?.length===1&&verified.streams[0].codec_type==='video'&&verified.streams[0].width===1080&&verified.streams[0].height===1920&&
   (!video||Math.abs(Number(verified.format?.duration)-5)<0.05),409,'No se pudo comprobar el formato generado.')
  const output=await lstat(temporary)
  check(output.isFile()&&output.size>0&&output.size<=20*1024**2,409,'Salida fuera del presupuesto.')
  const records=await db.list(scope,kind)
  check(records.length<2000&&records.reduce((sum,row)=>sum+row.bytes,0)+output.size<=positive(env.CLARA_P02_PROJECT_QUOTA,100*1024**2,1024**3),413,'Cuota del proyecto agotada.')
  const result=await open(temporary,'r');let sha256
  try{const hash=createHash('sha256');for await(const data of result.createReadStream({autoClose:false,start:0}))hash.update(data);sha256=hash.digest('hex')}finally{await result.close()}
  await rename(temporary,target);installed=true
  const item={id,name:'pieza-'+id.slice(0,8)+(video?'.mp4':'.png'),bytes:output.size,sha256,at:new Date().toISOString(),creative:{source:source.id,format:body.format,width:1080,height:1920,seconds:video?5:0,state:'review'}}
  check(await db.create(scope,kind,item),409,'No se pudo registrar la pieza.')
  installed=false
  return item
 }finally{
  if(installed)await unlink(target).catch(()=>{})
  if(temporary)await unlink(temporary).catch(()=>{})
  activeUploads.delete(project)
  creativeBusy=false
 }
}
export async function fileAPI(incoming,outgoing,env,url){
 try{
  check(env.CLARA_P02_FILES==='1'&&env.CLARA_CORE_ONLY==='1'&&env.CLARA_STRICT_APPROVALS==='1',403,'Archivos del Pedido 2 desactivados.')
  check(authenticated(env,incoming.headers.authorization),401,'Ingresá el token del panel.')
  const [, , , project,id]=url.pathname.split('/')
  check(idPattern.test(project??'')&&(!id||uuidPattern.test(id))&&url.pathname==='/api/project-files/'+project+(id?'/'+id:''),
   400,'Ruta de archivo inválida.')
  const db=new Store(env.DB)
  check((await db.get('workspaces','project',project))?.state==='active',404,'Proyecto no disponible.')
  const scope='project:'+project, kind='stored_file'
  if(incoming.method==='POST'&&!id&&url.searchParams.get('render')==='1'){
   const chunks=[];let bytes=0
   for await(const chunk of incoming){bytes+=chunk.length;check(bytes<=4096,413,'Solicitud demasiado grande.');chunks.push(chunk)}
   return writeJson(outgoing,201,await renderProjectFile(db,env,project,JSON.parse(Buffer.concat(chunks).toString('utf8'))))
  }
  if(incoming.method==='GET'&&!id){
   const rows=(await db.list(scope,kind)).filter(row=>url.searchParams.get('trash')==='1'?
    ['deleted','deleting','restoring'].includes(row.state):!row.state||row.state==='active')
   const query=url.searchParams.get('q')??''
   check(query.length<=160,400,'Consulta demasiado larga.')
   return writeJson(outgoing,200,query?documentSearch(rows,query):rows.map(metadata))
  }
  if(id&&incoming.method==='POST'&&url.searchParams.get('review')==='1'){
   const item=await db.get(scope,kind,id)
   check(item&&(!item.state||item.state==='active')&&item.creative?.state==='review',409,'La pieza no está pendiente de revisión.')
   const next={...item,creative:{...item.creative,state:'approved',reviewedAt:new Date().toISOString()}}
   check(await db.change(scope,kind,item,next),409,'La pieza cambió.')
   return writeJson(outgoing,200,metadata(next))
  }
  if(id&&['DELETE','POST'].includes(incoming.method)){
   const restoring=incoming.method==='POST'
   check(url.searchParams.get(restoring?'restore':'confirm')==='1',403,'Confirmá el archivo exacto.')
   const item=await db.get(scope,kind,id)
   check(item,404,'Archivo no encontrado en este proyecto.')
   return writeJson(outgoing,200,await moveFile(db,scope,kind,item,restoring))
  }
  if(incoming.method==='GET'&&id){
   const item=await db.get(scope,kind,id)
   check(item&&(!item.state||item.state==='active'),404,'Archivo no encontrado en este proyecto.')
   const base=await directory(join(await directory('.dev/attachments'),'p02-files'))
   const path=join(base,id)
   const info=await lstat(path)
   check(info.isFile()&&!info.isSymbolicLink()&&info.nlink===1&&info.size===item.bytes,409,'Archivo ausente o alterado.')
   const file=await open(path,'r')
   try{
    const hash=createHash('sha256')
    for await(const data of file.createReadStream({autoClose:false,start:0}))hash.update(data)
    check(hash.digest('hex')===item.sha256,409,'El archivo no coincide con su huella.')
    if(url.searchParams.get('extract')==='1'){
     try{
      const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>
       ['PATH','SYSTEMROOT','SYSTEMDRIVE','WINDIR','TEMP','TMP','PATHEXT','PYTHONPATH',
        'CLARA_P02_TESSERACT','CLARA_P02_OCR_NATIVE'].includes(key.toUpperCase())))
      const result=await runExtractor('python',['-B','agent/documentos_local.py',path,item.name],{
       env,timeout:12000,maxBuffer:200000,windowsHide:true,encoding:'utf8'})
      const extracted=JSON.parse(result.stdout)
      if(typeof extracted.texto_no_confiable==='string'){
       await db.change(scope,kind,item,{...item,index:extracted.texto_no_confiable.slice(0,12000),indexedAt:new Date().toISOString()})
      }
      return writeJson(outgoing,200,extracted)
     }catch{throw fail(415,'Formato no admitido o documento fuera de los límites de extracción.')}
    }
    outgoing.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename*=UTF-8\'\''+encodeURIComponent(item.name).replaceAll("'",'%27'),
     'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Length':item.bytes})
    await pipeline(file.createReadStream({autoClose:false,start:0}),outgoing)
   }finally{await file.close()}
   return
  }
  check(incoming.method==='PUT'&&!id,405,'Operación de archivos inválida.')
  const name=url.searchParams.get('name')??''
  check(name.length>0&&name.length<=120&&!/[\\/\x00-\x1F\x7F]/.test(name),400,'Nombre inválido.')
  const bytes=Number(incoming.headers['content-length'])
  const cap=positive(env.CLARA_P02_FILE_LIMIT,20*1024**2,64*1024**2)
  const quota=positive(env.CLARA_P02_PROJECT_QUOTA,100*1024**2,1024**3)
  check(Number.isSafeInteger(bytes)&&bytes>0&&bytes<=cap,413,'El tamaño declarado excede el límite de archivo.')
  check(!activeUploads.has(project),409,'Ya hay un archivo cargándose en este proyecto.')
  activeUploads.add(project)
  try{
   const records=await db.list(scope,kind)
   const used=records.reduce((total,row)=>total+row.bytes,0)
   check(used+bytes<=quota&&records.length<2000,413,'El proyecto alcanzó su cuota de almacenamiento.')
   const base=await directory(join(await directory('.dev/attachments'),'p02-files'))
   const key=randomUUID(), temporary=join(base,key+'.part'), target=join(base,key)
   const file=await open(temporary,'wx')
   let installed=false
   try{
    const hash=createHash('sha256')
    let written=0
    try{
     for await(const chunk of incoming){
      check(written+chunk.length<=bytes,413,'El cuerpo excede el tamaño declarado.')
      await file.writeFile(chunk)
      hash.update(chunk)
      written+=chunk.length
     }
     check(written===bytes,400,'La carga se interrumpió.')
     await file.sync()
    }finally{await file.close()}
    await rename(temporary,target)
    installed=true
    const item={id:key,name,bytes,sha256:hash.digest('hex'),at:new Date().toISOString()}
    check(await db.create(scope,kind,item),409,'El archivo ya existe.')
    installed=false
    return writeJson(outgoing,201,item)
   }finally{
    if(installed)await unlink(target).catch(()=>{})
    await unlink(temporary).catch(()=>{})
   }
  }finally{activeUploads.delete(project)}
 }catch(error){
  if(outgoing.headersSent){outgoing.destroy();return}
  writeJson(outgoing,error.status??500,{error:error.status?error.message:'No se pudo verificar el almacenamiento local.'})
 }
}
