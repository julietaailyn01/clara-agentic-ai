const busy=new WeakSet()
export async function cycle(db, stages, log=()=>{}) {
  if(busy.has(db)) return false
  busy.add(db)
  const operation=crypto.randomUUID()
  try {
    for(const [component,run] of Object.entries(stages)){
      const start=Date.now()
      log({component,operation,event:'start'})
      let result='ok'
      try {await run()} catch {result='adapter_failed'}
      log({component,operation,event:'finish',result,duration:Date.now()-start})
    }
    return true
  } finally {busy.delete(db)}
}

export async function renew(db,{kind,id,lease},now=Date.now()){
  if(!['chat','task','visual'].includes(kind)||!lease||typeof id!=='string')return false
  const row=await db.get('owner',kind,id)
  if(row?.lease!==lease)return false
  const visual=kind==='visual'
  if((visual?row.state:row.status)!=='running'||!((visual?row.leaseUntil:Date.parse(row.expires))>now))return false
  const extension=visual?{leaseUntil:now+240000}:{expires:new Date(now+180000).toISOString()}
  return db.change('owner',kind,row,{...row,...extension})
}

export async function recover(db,now){
  const {results}=await db.query("SELECT scope,data FROM records WHERE kind='inbox' AND json_extract(data,'$.status')='sending'").all()
  for(const {scope,data} of results){
    const row=JSON.parse(data)
    if(now-Date.parse(row.attemptAt)>600000)
      await db.change(scope,'inbox',row,{...row,status:'delivery_review'})
  }
  for(const [kind,active,field,status] of [
    ['work_notice','sending','at','delivery_review'],
    ['reminder','sending','attemptAt','delivery_review'],
    ['publication','working','startedAt','review'],
    ['chat','applying','startedAt','delivery_review']
  ]){
    for(const row of await db.list('owner',kind)){
      if(row.status===active&&now-Date.parse(row[field])>600000)
        await db.change('owner',kind,row,{...row,status,lease:null})
    }
  }
}
