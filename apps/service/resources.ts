const scope='core-resources', key='gpu'
const cleanTelemetry=t=>({at:t.at,ramFreeMiB:t.ramFreeMiB,cpuPercent:t.cpuPercent,
 gpus:t.gpus.map(({id,name,freeMiB,temperature})=>({id,name,freeMiB,temperature})),
 models:t.models.filter(x=>typeof x==='string'&&/^[a-z0-9:._/-]{1,100}$/i.test(x)).slice(0,12)})
const validLane=lane=>['inference','multimedia'].includes(lane)
const finite=n=>Number.isFinite(n)&&n>=0
function fit(lane,telemetry,requirements,now){
 if(!telemetry||!Number.isFinite(telemetry.at)||telemetry.at>now||now-telemetry.at>10000||
    !finite(telemetry.ramFreeMiB)||!finite(telemetry.cpuPercent)||
    !Array.isArray(telemetry.models)||typeof telemetry.studioActive!=='boolean'||
    typeof telemetry.inferenceActive!=='boolean'||!Array.isArray(telemetry.gpus)||!telemetry.gpus.length)return false
 if(telemetry.studioActive||telemetry.inferenceActive||lane==='multimedia'&&telemetry.models.length)return false
 if(!finite(requirements.ramMiB)||telemetry.ramFreeMiB<requirements.ramMiB||!Array.isArray(requirements.gpus))return false
 if(!telemetry.gpus.every(g=>g&&typeof g==='object')||!requirements.gpus.every(g=>g&&typeof g==='object'))return false
 if(new Set(telemetry.gpus.map(g=>g.id)).size!==telemetry.gpus.length)return false
 if(!telemetry.gpus.every(g=>typeof g.id==='string'&&typeof g.name==='string'&&finite(g.freeMiB)&&finite(g.temperature)&&
    g.temperature<(g.name.includes('RTX 3060')?70:76)))return false
 if(new Set(requirements.gpus.map(g=>g.id)).size!==requirements.gpus.length)return false
 return requirements.gpus.every(g=>finite(g.freeMiB)&&telemetry.gpus.some(x=>x.id===g.id&&x.freeMiB>=g.freeMiB))
}
export async function reserveGPU(db,input,now=Date.now()){
 if(!input||typeof input!=='object')return null
 const {lane,telemetry,requirements,recover=false,consumer,expectedExpires}=input
 if(!validLane(lane)||!requirements||!fit(lane,telemetry,requirements,now))return null
 const old=await db.get(scope,'lease',key)
 if(recover&&expectedExpires!==undefined&&old?.expires!==expectedExpires)return null
 if(old?.lease&&(!recover||old.expires>now||telemetry.models.length))return null
 const next={id:key,lane,consumer,lease:crypto.randomUUID(),expires:now+60000,telemetry:cleanTelemetry(telemetry)}
 const saved=old?await db.change(scope,'lease',old,next):await db.create(scope,'lease',next)
 return saved?next:null
}
export async function updateGPU(db,input,now=Date.now()){
 const old=await db.get(scope,'lease',key)
 if(!input||!old?.lease||old.lease!==input.lease||!['renew','release'].includes(input.op))return false
 if(input.op==='renew'&&old.expires<=now)return false
 if(input.op==='release'&&(!fit(old.lane,input.telemetry,{ramMiB:0,gpus:[]},now)||
    old.lane==='inference'&&input.telemetry.models.length))return false
 return db.change(scope,'lease',old,input.op==='release'?{id:key,lease:null,telemetry:cleanTelemetry(input.telemetry)}:{...old,expires:now+60000})
}
export async function gpuStatus(db,now=Date.now()){
 const row=await db.get(scope,'lease',key)
 return !row?.lease?{state:'unreserved',telemetry:row?.telemetry}:{lane:row.lane,state:row.expires>now?'reserved':'requires_verification',expires:row.expires,telemetry:row.telemetry}
}

export async function requireGPU(db,lease,consumer,now=Date.now()){
 const row=await db.get(scope,'lease',key)
 return !!lease&&row?.lease===lease&&row.consumer===consumer&&row.lane===(consumer==='agent'?'inference':'multimedia')&&row.expires>now
}
