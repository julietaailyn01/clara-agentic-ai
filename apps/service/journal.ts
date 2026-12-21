import {mkdirSync,appendFileSync,existsSync,renameSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'

const tag=value=>createHash('sha256').update(String(value)).digest('hex').slice(0,24)
const models=new Set(['qwen3:14b','qwen3.5:9b','qwen3.5:4b','gemma:2b','qwen3-embedding:0.6b'])
const states=new Set('running pending done failed review queued applying processing working rendering submitting uploading verified delivered paused sent sending delivery_review published ok adapter_failed'.split(' '))
const reasons=new Set(["motor","pausa","temperatura","tiempo","pausa_manual","truncada","memoria","contexto","invalida","larga","vacia","interrumpida"])
export function journal(dir,limit=2097152){
  const file=join(dir,'events.jsonl')
  return ({component,event,operation,task,model,result,duration,attempt,delivery,reason})=>{
    try{
      const row={utc:new Date().toISOString(),component,event,operation:tag(operation??randomUUID()),
        task:task?tag(task):undefined,model:models.has(model)?model:undefined,
        result:states.has(result)?result:undefined,reason:reasons.has(reason)?reason:undefined,error:['failed','adapter_failed','delivery_review','review'].includes(result)?'check_'+result:undefined,
        durationMs:Number.isFinite(duration)?Math.max(0,duration):undefined,
        retries:Number.isInteger(attempt)?Math.max(0,attempt-1):undefined,
        delivery:states.has(delivery)?delivery:undefined,rssBytes:process.memoryUsage().rss}
      mkdirSync(dir,{recursive:true})
      if(existsSync(file)&&statSync(file).size>=limit){
        for(let n=4;n>=1;n--){
          const prev=n===1?file:file+'.'+(n-1)
          if(existsSync(prev))renameSync(prev,file+'.'+n)
        }
      }
      appendFileSync(file,JSON.stringify(row)+'\n')
    }catch{console.error('Registro local no disponible')}
  }
}

export function transitions(log){
  return (kind,before,after)=>{
    if(!['task','chat','visual','reminder','publication','instagram','inbox','work_notice'].includes(kind))return
    const result=after.phase==='review'?'review':after.status??after.state
    const start=after.startedAt??after.attemptAt??after.at
    const delivery=after.telegramDelivery??(kind==='reminder'||kind==='inbox'||kind==='work_notice'?result:undefined)
    const event=delivery&&delivery!==before.telegramDelivery&&after.status===before.status?'delivery':after.lease!==before.lease&&after.lease||['working','sending'].includes(result)?'start':
      result==='running'?'checkpoint':result==='applying'?'applying':'finish'
    log({component:kind,event,operation:after.operation??after.id,task:after.id,
      duration:['finish','delivery'].includes(event)?Date.now()-Date.parse(start):undefined,attempt:after.attempt,
      result,delivery,reason:after.error,model:after.model})
  }
}
