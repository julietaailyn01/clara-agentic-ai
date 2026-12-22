import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(process.argv[2] ?? join(root, '../outputs/portfolio-clara'));
const ffmpeg = process.env.CLARA_FFMPEG || 'ffmpeg';
const ffprobe = process.env.CLARA_FFPROBE || (ffmpeg === 'ffmpeg' ? 'ffprobe' : join(dirname(ffmpeg), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'));
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath = process.env.CLARA_TEST_BROWSER || (existsSync(edge) ? edge : undefined);
const fps = 6;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const labels = {
 en: {overview:'Overview',assistant:'Assistant',memory:'Memory',workspaces:'Workspaces',workflows:'Workflows',approvals:'Approvals',activity:'Activity',infrastructure:'Infrastructure',coding:'Coding',select:'Select workspace',message:'Message',send:'Send',filter:'Filter memory',recall:'Recall from backend',objective:'Objective',draft:'Request AI draft',approve:'Approve',verify:'Verify',evidence:'Evidence',query:'What is our quarterly priority?',goal:'Review our fictional packaging supplier options',proof:'Reviewed the fictional supplier objective and recorded the evidence.',fixture:'DEMO FIXTURE',mode:'Demo mode'},
 es: {overview:'Resumen',assistant:'Asistente',memory:'Memoria',workspaces:'Espacios',workflows:'Flujos',approvals:'Aprobaciones',activity:'Actividad',infrastructure:'Infraestructura',coding:'Programación',select:'Seleccionar espacio',message:'Mensaje',send:'Enviar',filter:'Filtrar memoria',recall:'Buscar en memoria',objective:'Objetivo',draft:'Solicitar borrador IA',approve:'Aprobar',verify:'Verificar',evidence:'Evidencia',query:'¿Cuál es nuestra prioridad trimestral?',goal:'Revisar las opciones ficticias de proveedores de embalaje',proof:'Revisé el objetivo ficticio de proveedores y registré la evidencia.',fixture:'DEMO SIMULADA',mode:'Modo demo'},
};
const captions = {
 en: [
  'CLARA | Local agentic AI platform\nDemo with fictional data and simulated inference.',
  'The overview reads actual application records.\nA local arithmetic workflow has already completed.',
  'Memory is stored inside each workspace.\nRecall uses the real project-scoped API.',
  'The assistant retrieves project memory.\nThis reply is a fixture, not a live LLM response.',
  'Switching workspaces isolates saved knowledge.\nNo records cross the project boundary.',
  'Request a draft workflow in natural language.\nThe demo produces an explicitly labeled fixture.',
  'Human-in-the-loop: review the exact steps\nand approve the draft before execution.',
  'Steps depend on previous work.\nA human records evidence to verify completion.',
  'The audit trail reflects recorded operations.\nThe demo reports unavailable GPU telemetry honestly.',
  'CLARA separates intelligence, authorization and execution.\nCoding requires an authorized repository and isolated runtime.',
 ],
 es: [
  'CLARA | Plataforma local de IA agéntica\nDemo con datos ficticios e inferencia simulada.',
  'El resumen consulta registros reales de la aplicación.\nUn flujo de cálculo local ya está completado.',
  'La memoria pertenece a cada espacio.\nLa búsqueda usa la API real con aislamiento por proyecto.',
  'El asistente recupera memoria del proyecto.\nEsta respuesta es simulada, sin inferencia LLM en vivo.',
  'Cambiar de espacio mantiene los recuerdos aislados.\nLos registros no cruzan los límites del proyecto.',
  'Solicitamos un borrador de flujo en lenguaje natural.\nLa demo produce un resultado explícitamente simulado.',
  'Revisión humana: se evalúan los pasos exactos\ny se aprueba el borrador antes de ejecutar.',
  'Los pasos tienen dependencias.\nUna persona registra evidencia y verifica el avance.',
  'La auditoría refleja operaciones registradas.\nLa demo informa que no hay telemetría GPU disponible.',
  'CLARA separa inteligencia, autorización y ejecución.\nProgramar requiere un repositorio autorizado y aislamiento.',
 ],
};
function run(binary, args, cwd) {
  const result = spawnSync(binary, args, { cwd, encoding:'utf8', windowsHide:true, maxBuffer:4*1024*1024 });
  if (result.error || result.status!==0) throw new Error(`${binary} failed: ${result.error?.message ?? result.stderr?.slice(-1600)}`);
  return result.stdout;
}
function stamp(frame) {
  const ms=Math.round(frame*1000/fps);
  const hours=Math.floor(ms/3600000), minutes=Math.floor(ms/60000)%60, seconds=Math.floor(ms/1000)%60;
  return `${String(hours).padStart(2,'0')}:${String(minutes).padStart(2,'0')}:${String(seconds).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;
}
async function startDemo(language,port) {
  const proc=spawn(process.execPath,['--disable-warning=ExperimentalWarning','demo/start.mjs'],{cwd:root,env:{...process.env,CLARA_DEMO_LANGUAGE:language,CLARA_DEMO_PORT:String(port)},stdio:['ignore','pipe','pipe'],windowsHide:true});
  let token;
  try {
    token=await new Promise((resolve,reject)=>{
      let received=''; const timer=setTimeout(()=>reject(Error('Demo startup timed out')),15000);
      proc.stdout.on('data',chunk=>{received+=String(chunk);const match=received.match(/Panel token \(generated for this session\): ([a-f0-9]{64})/);if(match){clearTimeout(timer);resolve(match[1]);}});
      proc.once('exit',()=>{clearTimeout(timer);reject(Error('Demo exited before startup'));});
    });
    return {proc,token};
  } catch(error) {proc.kill();throw error;}
}
async function record(language, port) {
  const l=labels[language], messages=captions[language];
  const folder=mkdtempSync(join(tmpdir(),`clara-portfolio-${language}-`)), frames=join(folder,'frames'), screenshots=join(output,'screenshots');
  mkdirSync(frames,{recursive:true});mkdirSync(screenshots,{recursive:true});
  const {proc,token}=await startDemo(language,port);
  let browser;
  let index=0;
  const cues=[];
  try {
    browser=await chromium.launch({headless:true,executablePath});
    const context=await browser.newContext({viewport:{width:1440,height:900},deviceScaleFactor:1,locale:language==='es'?'es-AR':'en-US',reducedMotion:'reduce'});
    await context.route('**/*',route=>new URL(route.request().url()).origin===`http://127.0.0.1:${port}`?route.continue():route.abort());
    await context.addInitScript(({token,language})=>{sessionStorage.setItem('clara-token',token);localStorage.setItem('clara-language',language);localStorage.setItem('clara-theme','light');},{token,language});
    const page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${port}`);
    await page.getByText(l.mode,{exact:true}).waitFor();
    const nav=async(label)=>{await page.getByRole('navigation').getByRole('link',{name:label,exact:true}).click();await page.waitForTimeout(300);};
    const capture=async()=>{await page.screenshot({path:join(frames,`${String(index++).padStart(5,'0')}.png`),animations:'disabled'});};
    async function scene(message, action, hold=3.5, screenshot) {
      const start=index;let done=false, failure;
      const operation=Promise.resolve().then(action).catch(err=>{failure=err;}).finally(()=>{done=true;});
      while(!done){await capture();await pause(1000/fps);}
      await operation;if(failure)throw failure;
      if(screenshot)await page.screenshot({path:join(screenshots,`clara-${language}-${screenshot}.png`),animations:'disabled'});
      for(let i=0;i<Math.round(hold*fps);i++)await capture();
      cues.push({start,end:index,text:message});
    }
    await scene(messages[0],async()=>{await page.getByRole('heading',{name:language==='es'?'Resumen operativo':'Operations overview'}).waitFor();},3.5);
    await scene(messages[1],async()=>{await page.getByText(language==='es'?'Calcular el costo unitario':'Find unit economics',{exact:true}).waitFor();},3.5,'overview');
    await scene(messages[2],async()=>{await nav(l.memory);await page.getByLabel(l.filter).fill(language==='es'?'Prioridad':'Quarterly');await page.getByRole('button',{name:l.recall,exact:true}).click();await page.getByRole('heading',{name:language==='es'?'Prioridad trimestral':'Quarterly priority'}).waitFor();},3.5,'memory');
    await scene(messages[3],async()=>{await nav(l.assistant);await page.getByLabel(l.message,{exact:true}).pressSequentially(l.query,{delay:24});await page.getByRole('button',{name:l.send,exact:true}).click();await page.getByText(new RegExp(l.fixture)).waitFor({timeout:10000});},5,'assistant');
    await scene(messages[4],async()=>{await page.getByLabel(l.select).selectOption('moonleaf-studio');await nav(l.memory);await page.getByText(language==='es'?'No hay recuerdos guardados.':'No saved knowledge.',{exact:true}).waitFor();},3.5,'isolation');
    await scene(messages[5],async()=>{await page.getByLabel(l.select).selectOption('northstar-goods');await nav(l.workflows);await page.getByLabel(l.objective,{exact:true}).pressSequentially(l.goal,{delay:18});await page.getByRole('button',{name:l.draft,exact:true}).click();await page.getByText(l.goal,{exact:true}).waitFor();},3.5,'workflow-draft');
    await scene(messages[6],async()=>{await nav(l.approvals);await page.getByRole('heading',{name:l.goal}).waitFor({timeout:10000});await page.screenshot({path:join(screenshots,`clara-${language}-approval.png`),animations:'disabled'});await pause(1800);page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:l.approve,exact:true}).click();await page.getByRole('heading',{name:l.goal}).waitFor({state:'detached'});},3.5);
    await scene(messages[7],async()=>{await nav(l.workflows);await page.getByRole('heading',{name:l.goal,exact:true}).first().waitFor();const input=page.getByLabel(l.evidence,{exact:true}).first();await input.fill(l.proof);await page.getByRole('button',{name:l.verify,exact:true}).first().click();await page.getByText(l.proof,{exact:true}).waitFor();},4.5,'workflow');
    await scene(messages[8],async()=>{await nav(l.activity);await page.getByRole('table').waitFor();await page.screenshot({path:join(screenshots,`clara-${language}-activity.png`),animations:'disabled'});await pause(1300);await nav(l.infrastructure);await page.getByText(language==='es'?'No se recibió telemetría de hardware.':'No hardware telemetry has been reported.',{exact:true}).waitFor();},4,'infrastructure');
    await scene(messages[9],async()=>{await nav(l.coding);await page.getByRole('heading',{name:language==='es'?'Agente de programación':'Coding agent',exact:true}).waitFor();},4,'coding');
    assert.deepEqual(errors,[]);
    await context.close();
  }finally{if(browser)await browser.close();proc.kill();}
  const subtitle=cues.map((cue,i)=>`${i+1}\n${stamp(cue.start)} --> ${stamp(cue.end)}\n${cue.text}\n`).join('\n');
  writeFileSync(join(folder,'captions.srt'),subtitle,'utf8');writeFileSync(join(output,`clara-demo-${language}.srt`),subtitle,'utf8');
  const target=join(output,`clara-demo-${language}.mp4`);
  const filter="scale=1600:1000:flags=lanczos,pad=1920:1080:160:0:color=0x162c2b,subtitles=captions.srt:force_style='FontName=Arial,FontSize=10,PrimaryColour=&H00FFFFFF,OutlineColour=&H00162C2B,BackColour=&H00162C2B,BorderStyle=3,Outline=1,Shadow=0,MarginV=5,Alignment=2',fps=30";
  run(ffmpeg,['-hide_banner','-loglevel','error','-y','-framerate',String(fps),'-i','frames/%05d.png','-vf',filter,'-c:v','libx264','-preset','medium','-crf','21','-pix_fmt','yuv420p','-movflags','+faststart','-metadata',`title=CLARA demo ${language.toUpperCase()}`,'-an',target],folder);
  const media=JSON.parse(run(ffprobe,['-v','error','-show_streams','-show_format','-of','json',target],folder));
  assert.equal(media.streams[0].codec_name,'h264');assert.equal(media.streams[0].width,1920);assert.equal(media.streams[0].height,1080);assert.equal(media.streams.length,1);
  if(dirname(resolve(folder))===resolve(tmpdir())&&folder.includes(`clara-portfolio-${language}-`))rmSync(folder,{recursive:true,force:true});
  console.log(JSON.stringify({language,file:`clara-demo-${language}.mp4`,duration:Number(media.format.duration),bytes:Number(media.format.size),frames:index,cues:cues.length}));
}
mkdirSync(output,{recursive:true});
await record('en',8798);
await record('es',8799);
