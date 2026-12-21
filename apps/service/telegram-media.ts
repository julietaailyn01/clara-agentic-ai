import {mkdtemp,writeFile,unlink,rmdir,stat,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,isAbsolute,basename} from 'node:path'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
const run=promisify(execFile)

export function telegramMedia(message){
 if(message?.voice)return {kind:'voice',file:message.voice,name:'mensaje.oga'}
 if(message?.document)return {kind:'document',file:message.document,name:message.document.file_name??'adjunto'}
 const photo=message?.photo?.at(-1)
 return photo?{kind:'photo',file:photo,name:'imagen.jpg'}:null
}

export async function telegramMediaBytes(env,media){
 const {file_id:id,file_size:size}=media.file
 const kib=Number(env.CLARA_ATTACHMENT_LIMIT_KIB??64)
 const limit=media.kind==='voice'?1024**2:(Number.isInteger(kib)&&kib>=1&&kib<=160?kib:64)*1024
 if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(id)||!Number.isSafeInteger(size)||size<1||size>limit)
  throw new Error('El archivo excede el límite o carece de un tamaño verificable.')
 const api='https://api.telegram.org/'
 const meta=await fetch(api+'bot'+env.CLARA_TELEGRAM_TOKEN+'/getFile',{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({file_id:id}),
  redirect:'error',signal:AbortSignal.timeout(8000)})
 const result=await meta.json()
 const path=result.result?.file_path
 if(!meta.ok||!result.ok||result.result?.file_size!==size||typeof path!=='string'||
    !/^(?:documents|voice|photos)\/[A-Za-z0-9_-]+\.[A-Za-z0-9]{1,9}$/.test(path))
  throw new Error('Telegram no devolvió una referencia de archivo verificable.')
 const response=await fetch(api+'file/bot'+env.CLARA_TELEGRAM_TOKEN+'/'+path,{
  redirect:'error',signal:AbortSignal.timeout(10000)})
 if(!response.ok||!response.body||Number(response.headers.get('Content-Length'))>size)
  throw new Error('No se pudo verificar el tamaño del archivo.')
 const reader=response.body.getReader()
 const parts=[]
 let read=0
 try{
  while(true){
   const {value,done}=await reader.read()
   if(done)break
   read+=value.byteLength
   if(read>size)throw new Error('Telegram devolvió más bytes de los autorizados.')
   parts.push(Buffer.from(value))
  }
 }finally{await reader.cancel().catch(()=>{})}
 if(read!==size)throw new Error('El archivo llegó incompleto.')
 return Buffer.concat(parts)
}

export async function transcribeTelegramAudio(env,bytes){
 const ffmpeg=env.CLARA_P02_FFMPEG
 const model=env.CLARA_P02_WHISPER_MODEL
 if(typeof model!=='string'||!isAbsolute(model))throw new Error('La voz local no está configurada.')
 const folder=await mkdtemp(join(tmpdir(),'clara-voz-'))
 const wav=join(folder,'audio.wav'), compressed=join(folder,'audio.oga')
 const localEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  ['PATH','SYSTEMROOT','SYSTEMDRIVE','TEMP','TMP','PATHEXT','WINDIR','PYTHONPATH'].includes(key.toUpperCase())))
 try{
  if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WAVE')await writeFile(wav,bytes,{flag:'wx'})
  else{
   if(bytes.subarray(0,4).toString()!=='OggS'||typeof ffmpeg!=='string'||!isAbsolute(ffmpeg)||
      !/^ffmpeg(?:\.exe)?$/i.test(basename(ffmpeg)))throw new Error('No hay un decodificador Ogg local habilitado.')
   await writeFile(compressed,bytes,{flag:'wx'})
   await run(ffmpeg,['-nostdin','-v','error','-protocol_whitelist','file','-f','ogg','-i',compressed,'-vn',
    '-threads','1','-t','90','-ac','1','-ar','16000','-c:a','pcm_s16le','-n',wav],{
    env:localEnv,timeout:10000,maxBuffer:32000,windowsHide:true})
  }
  const result=await run('python',['-B','agent/voz_local.py','transcribir',wav,model],{
   env:localEnv,timeout:25000,maxBuffer:48000,windowsHide:true,encoding:'utf8'})
  const text=JSON.parse(result.stdout).text
  if(typeof text!=='string'||!text.trim()||text.length>3500)throw new Error('No se obtuvo una transcripción usable.')
  return text
 }finally{
  await unlink(wav).catch(()=>{})
  await unlink(compressed).catch(()=>{})
  await rmdir(folder).catch(()=>{})
 }
}

export async function synthesizeTelegramWav(env,text){
 const model=env.CLARA_P02_PIPER_MODEL
 if(typeof model!=='string'||!isAbsolute(model)||typeof text!=='string'||!text.trim()||text.length>1600)
  throw new Error('Audio de salida fuera del presupuesto.')
 const folder=await mkdtemp(join(tmpdir(),'clara-tts-'))
 const wav=join(folder,'respuesta.wav')
 try{
  const localEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>
   ['PATH','SYSTEMROOT','SYSTEMDRIVE','TEMP','TMP','PATHEXT','WINDIR','PYTHONPATH'].includes(key.toUpperCase())))
  await new Promise((resolve,reject)=>{
   const process=spawn('python',['-B','agent/voz_local.py','sintetizar',wav,model,'--stdin'],{
    env:localEnv,stdio:['pipe','ignore','ignore'],windowsHide:true})
   const timer=setTimeout(()=>process.kill(),18000)
   process.stdin.on('error',()=>{})
   process.on('error',error=>{clearTimeout(timer);reject(error)})
   process.on('close',code=>{
    clearTimeout(timer)
    if(code===0)resolve()
    else reject(new Error('Síntesis local no confirmada.'))
   })
   process.stdin.end(Buffer.from(text,'utf8'))
  })
  const info=await stat(wav)
  if(info.size<44||info.size>2*1024**2)throw new Error('Respuesta de audio fuera del presupuesto.')
  const bytes=await readFile(wav)
  if(bytes.subarray(0,4).toString()!=='RIFF'||bytes.subarray(8,12).toString()!=='WAVE')throw new Error('Audio local inválido.')
  return bytes
 }finally{
  await unlink(wav).catch(()=>{})
  await rmdir(folder).catch(()=>{})
 }
}
