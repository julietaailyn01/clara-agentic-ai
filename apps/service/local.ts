import {repoPolicy} from './code-projects.ts'
import {runLocalVisual} from '../../agent/visual-local-p02.mjs'
import {fileAPI} from './project-files.ts'
import {journal,transitions} from './journal.ts'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync, existsSync, readdirSync, writeFileSync, renameSync, lstatSync } from 'node:fs'
import { loadEnvFile } from 'node:process'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import worker, {tick,telegramUpdate} from './worker.ts'
import {projectTelegramEnabled,receiveProjectTelegram} from './telegram-projects.ts'
import {pollTelegram} from './telegram-local.ts'

export function sqlite(path = ':memory:') {
  const db = new DatabaseSync(path)
  db.exec(readFileSync(new URL('../../migrations/0001_initial.sql', import.meta.url), 'utf8'))
  return {
    prepare(sql) {
      const statement = db.prepare(sql)
      return {bind(...args) {
        return {
          first: () => statement.get(...args),
          all: () => ({results: statement.all(...args)}),
          run: () => ({meta: statement.run(...args)})
        }
      }}
    }
  }
}
function assets() {
  const dir = new URL('../panel/', import.meta.url)
  const types = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8'}
  const allowed = new Set(readdirSync(dir).filter(name => /\.(html|js|css)$/.test(name)))
  return {fetch(request) {
    const name = new URL(request.url).pathname.slice(1) || 'index.html'
    if (!allowed.has(name)) return new Response('PÃ¡gina no encontrada', {status: 404})
    return new Response(readFileSync(new URL(name, dir)), {headers: {'Content-Type': types[name.slice(name.lastIndexOf('.'))]}})
  }}
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let integrationSettings,repoSettings,runtimeEnv
  if (existsSync('.env')) loadEnvFile('.env')
  const profilePath='.dev/pedido01-operativo.json'
  if(!existsSync(profilePath))throw new Error('Run npm run local:setup first. A strict local profile is required.')
  if(existsSync(profilePath)){
    const profile=JSON.parse(readFileSync(profilePath,'utf8'))
    const tokens=[profile.owner,profile.agent]
    if(tokens.some(token=>typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))||tokens[0]===tokens[1])
      throw new Error('Perfil operativo invÃ¡lido.')
    Object.assign(process.env,{CLARA_CORE_ONLY:'1',CLARA_STRICT_APPROVALS:'1',CLARA_GPU_COORDINATION:'1',
      CLARA_OWNER_TOKEN:profile.owner,CLARA_AGENT_TOKEN:profile.agent})
    // Existing values never activate an integration by themselves.
    const previous={...process.env}
    if(!previous.CLARA_P02_CALENDARS&&previous.CLARA_GOOGLE_CALENDAR_ID)
      previous.CLARA_P02_CALENDARS=JSON.stringify({personal:previous.CLARA_GOOGLE_CALENDAR_ID})
    const choicesPath='.dev/pedido02-vinculaciones.json'
    const choicesKeys=['telegram','calendar','mail','research','ocr','visual','telegramFiles','voice','privateCalendarDirect','creative','dailyBriefing']
    const readChoices=()=>{
      if(!existsSync(choicesPath))return {version:1}
      const info=lstatSync(choicesPath)
      if(!info.isFile()||info.isSymbolicLink()||info.size>8192)throw new Error('ConfiguraciÃ³n indirecta o invÃ¡lida.')
      const value=JSON.parse(readFileSync(choicesPath,'utf8').replace(/^\uFEFF/,''))
      if(value.version!==1)throw new Error('VersiÃ³n de configuraciÃ³n invÃ¡lida.')
      return value
    }
    const required={telegram:['CLARA_TELEGRAM_TOKEN','CLARA_TELEGRAM_USER','CLARA_TELEGRAM_CHAT'],calendar:['CLARA_P02_CALENDARS','CLARA_GOOGLE_CLIENT_ID','CLARA_GOOGLE_CLIENT_SECRET','CLARA_GOOGLE_REFRESH_TOKEN'],mail:['CLARA_P02_MAIL_ACCOUNTS','CLARA_P02_MAIL_PERMISSIONS'],research:['CLARA_P02_RESEARCH_HOSTS'],ocr:[],visual:['CLARA_P02_VISUAL_APPS'],voice:['CLARA_P02_WHISPER_MODEL','CLARA_P02_FFMPEG'],telegramFiles:[],privateCalendarDirect:[],creative:['CLARA_P02_FFMPEG'],dailyBriefing:[]}
    const applyCalendar=(choice,target)=>{
      for(const key of ['CLARA_P02_CALENDAR','CLARA_P02_CALENDARS','CLARA_P02_TG_CALENDAR','CLARA_P02_TG_CALENDAR_DIRECT'])delete target[key]
      if(choice.calendar!==true||!required.calendar.every(name=>Boolean(previous[name])))return
      target.CLARA_P02_CALENDAR='1'
      target.CLARA_P02_CALENDARS=previous.CLARA_P02_CALENDARS
      if(choice.telegram===true&&target.CLARA_P02_TELEGRAM==='1'){
        target.CLARA_P02_TG_CALENDAR='1'
        if(choice.privateCalendarDirect===true)target.CLARA_P02_TG_CALENDAR_DIRECT='1'
      }
    }
    integrationSettings=(method,body)=>{
      const current=readChoices()
      const available=Object.fromEntries(choicesKeys.map(key=>[key,required[key].every(name=>Boolean(previous[name]))]))
      if(method==='GET')return {available,active:{calendar:runtimeEnv?.CLARA_P02_CALENDAR==='1',privateCalendarDirect:runtimeEnv?.CLARA_P02_TG_CALENDAR_DIRECT==='1',telegram:runtimeEnv?.CLARA_P02_TELEGRAM==='1'},selected:Object.fromEntries(choicesKeys.map(key=>[key,current[key]===true]))}
      if(!body||Object.keys(body).some(key=>!choicesKeys.includes(key)||typeof body[key]!=='boolean')||choicesKeys.some(key=>body[key]===true&&!available[key]))
        throw Object.assign(new Error('RevisÃ¡ los componentes y credenciales locales requeridos.'),{status:400})
      const next={...current,...body,version:1}
      if(next.privateCalendarDirect&&(!next.calendar||!next.telegram)||next.voice&&!next.telegram||next.telegramFiles&&!next.telegram||next.dailyBriefing&&!next.telegram)
        throw Object.assign(new Error('ActivÃ¡ primero la integraciÃ³n de base.'),{status:400})
      const temp=choicesPath+'.'+randomUUID()+'.tmp'
      writeFileSync(temp,JSON.stringify(next,null,2),{flag:'wx',encoding:'utf8'})
      renameSync(temp,choicesPath)
      if(runtimeEnv)applyCalendar(next,runtimeEnv)
      return {restartRequired:Object.keys(body).some(key=>!['calendar','privateCalendarDirect'].includes(key)&&current[key]!==next[key]),calendarActive:runtimeEnv?.CLARA_P02_CALENDAR==='1'}
    }
    for(const name of Object.keys(process.env)){
      if(/^CLARA_P02_/i.test(name))delete process.env[name]
    }
    process.env.CLARA_P02_FILES='1'
    repoSettings=(project,method,body)=>{
      const location='.dev/pedido02-codigo.json'
      if(existsSync(location)){const info=lstatSync(location);if(!info.isFile()||info.isSymbolicLink()||info.size>131072)throw new Error('Registro de repositorios invÃ¡lido.')}
      const config=existsSync(location)?JSON.parse(readFileSync(location,'utf8').replace(/^\uFEFF/,'')):{cache:'',projects:{}}
      if(method==='GET')return {cacheConfigured:Boolean(config.cache),repositories:Object.entries(config.projects[project]??{}).map(([id,row])=>({id,path:row.path,read:row.read,edit:row.edit,test:row.test}))}
      if(!body||body.authorize!==true||typeof body.repository!=='string'||!(/^[a-z][a-z0-9-]{1,47}$/).test(body.repository))throw Object.assign(new Error('ConfirmÃ¡ el repositorio exacto.'),{status:400})
      const cache=body.cache||config.cache
      if(typeof cache!=='string'||!(/^[A-Z]:[\\/]/i).test(cache)||!existsSync(cache))throw Object.assign(new Error('ElegÃ­ el cachÃ© aislado existente.'),{status:400})
      const next={cache,projects:{...config.projects,[project]:{...config.projects[project]}}}
      if(body.operation==='remove')delete next.projects[project][body.repository]
      else{
        const row={path:body.path,read:body.read,edit:body.edit,test:body.test}
        next.projects[project][body.repository]=row
        repoPolicy({CODE_CONFIG:next},project,body.repository)
        if(!existsSync(row.path)||!existsSync(row.path+'/.git'))throw Object.assign(new Error('No se encontrÃ³ el repositorio Git.'),{status:400})
      }
      const temp=location+'.'+randomUUID()+'.tmp'
      writeFileSync(temp,JSON.stringify(next,null,2),{flag:'wx',encoding:'utf8'});renameSync(temp,location)
      return {restartRequired:true}
    }
    if(existsSync('.dev/pedido02-vinculaciones.json')){
      let choice
      try{choice=readChoices()}catch{}
      const allowed={
        telegram:['CLARA_P02_TELEGRAM'],
        calendar:['CLARA_P02_CALENDAR','CLARA_P02_CALENDARS'],
        mail:['CLARA_P02_MAIL','CLARA_P02_MAIL_ACCOUNTS','CLARA_P02_MAIL_PERMISSIONS'],
        research:['CLARA_P02_RESEARCH','CLARA_P02_RESEARCH_HOSTS'],
        ocr:['CLARA_P02_OCR_NATIVE'],
        visual:['CLARA_P02_VISUAL','CLARA_P02_VISUAL_APPS','CLARA_P02_BROWSER_EXECUTABLE']
      }
      if(choice?.version===1){
        for(const [name,[flag,...config]] of Object.entries(allowed)){
          if(choice[name]!==true)continue
          if(config.some(key=>key!=='CLARA_P02_BROWSER_EXECUTABLE'&&!previous[key]))continue
          process.env[flag]='1'
          for(const key of config)if(previous[key])process.env[key]=previous[key]
        }
        if(choice.telegram===true&&process.env.CLARA_P02_TELEGRAM==='1'){
          process.env.CLARA_P02_TELEGRAM_ACK='1'
          if(choice.dailyBriefing===true)process.env.CLARA_P02_DAILY_BRIEFING='1'
          if(choice.telegramFiles===true)process.env.CLARA_P02_TELEGRAM_MEDIA='1'
          if(choice.calendar===true&&process.env.CLARA_P02_CALENDAR==='1'){
            process.env.CLARA_P02_TG_CALENDAR='1'
            if(choice.privateCalendarDirect===true)process.env.CLARA_P02_TG_CALENDAR_DIRECT='1'
          }
          if(choice.voice===true&&previous.CLARA_P02_WHISPER_MODEL&&previous.CLARA_P02_FFMPEG){
            process.env.CLARA_P02_TELEGRAM_MEDIA='1'
            for(const key of ['CLARA_P02_WHISPER_MODEL','CLARA_P02_FFMPEG'])process.env[key]=previous[key]
            if(previous.CLARA_P02_PIPER_MODEL){
              process.env.CLARA_P02_PIPER_MODEL=previous.CLARA_P02_PIPER_MODEL
              process.env.CLARA_P02_TELEGRAM_AUDIO_OUT='1'
            }
          }
        }
        if(choice.creative===true&&previous.CLARA_P02_FFMPEG){
          process.env.CLARA_P02_FFMPEG=previous.CLARA_P02_FFMPEG
          process.env.CLARA_P02_CREATIVE='1'
        }
        applyCalendar(choice,process.env)
        if(choice.ocr===true&&previous.CLARA_P02_TESSERACT){
          process.env.CLARA_P02_TESSERACT=previous.CLARA_P02_TESSERACT
        }
      }
    }
  }
  mkdirSync('.dev', {recursive: true})
  const env = {...process.env, CLARA_OWNER_TOKEN: process.env.CLARA_OWNER_TOKEN || 'clara-local',
    CLARA_AGENT_TOKEN: process.env.CLARA_AGENT_TOKEN || 'agente-local', LOCAL_SIM: '1',
    DB: sqlite('.dev/clara.sqlite'), ASSETS: assets(), integrationSettings,repoSettings}
  runtimeEnv=env
  if(env.CLARA_P02_VISUAL==='1'){
    env.visualRun=async(app,steps,options)=>{
      const {chromium}=await import('playwright-core')
      const browser=await chromium.launch({executablePath:env.CLARA_P02_BROWSER_EXECUTABLE||undefined,
        headless:true,timeout:5000,args:['--disable-background-networking','--disable-sync',
         '--force-webrtc-ip-handling-policy=disable_non_proxied_udp']})
      try{return await runLocalVisual(browser,app,steps,options)}
      finally{await browser.close()}
    }
  }
  if(env.CLARA_CORE_ONLY==='1'&&existsSync('.dev/pedido02-codigo.json')){
    try{ env.CODE_CONFIG=JSON.parse(readFileSync('.dev/pedido02-codigo.json','utf8').replace(/^\uFEFF/,'')) }catch{}
  }
  env.log=journal('.dev/logs')
  env.DB.transition=transitions(env.log)
  createServer(async (incoming, outgoing) => {
    try {
      const address=new URL('http://127.0.0.1:8787'+incoming.url)
      if(address.pathname.startsWith('/api/project-files/'))return fileAPI(incoming,outgoing,env,address)
      const chunks = []
      let bytes = 0
      for await (const chunk of incoming) {
        bytes += chunk.length
        if (bytes > 256000) {
          outgoing.writeHead(413).end()
          return
        }
        chunks.push(chunk)
      }
      const method = incoming.method ?? 'GET'
      const response = await worker.fetch(new Request('http://127.0.0.1:8787' + incoming.url, {
        method, headers: incoming.headers, body: method === 'POST' ? Buffer.concat(chunks) : undefined
      }), env)
      outgoing.writeHead(response.status, Object.fromEntries(response.headers))
      outgoing.end(Buffer.from(await response.arrayBuffer()))
    } catch { outgoing.writeHead(500).end('Error interno') }
  }).listen(8787, '127.0.0.1', () => {
    console.log('Clara disponible en http://127.0.0.1:8787')
    if ((env.CLARA_CORE_ONLY!=='1'||projectTelegramEnabled(env)) && env.CLARA_TELEGRAM_MODE === 'polling' && env.CLARA_TELEGRAM_TOKEN && env.CLARA_TELEGRAM_USER && env.CLARA_TELEGRAM_CHAT) {
      const abort = new AbortController()
      process.once('SIGINT',()=>{abort.abort();process.exit(0)})
      pollTelegram(env,env.CLARA_CORE_ONLY==='1'?receiveProjectTelegram:telegramUpdate,abort.signal).catch(()=>console.error('No se pudo iniciar Telegram.'))
    }
  })
  setInterval(() => tick(env).catch(error => console.error(error.name)), 15000).unref()
}
