const json = x => {
 if(x===null||['string','boolean'].includes(typeof x)||Number.isFinite(x))return JSON.stringify(x)
 if(Array.isArray(x))return '['+x.map(json).join(',')+']'
 if(x&&Object.getPrototypeOf(x)===Object.prototype)
  return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+json(x[k])).join(',')+'}'
 throw new TypeError('Valor fuera del contrato')
}
const canonical = ({project,operation,destination,args}) => json({project,operation,destination,args})
const same = (a,b) => canonical(a)===canonical(b)
async function fingerprint(value){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
 return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
}
export async function permit(db,authority,approval,proposal,now=Date.now()){
 if(authority?.source!=='owner'||authority.expires<=now||!Number.isFinite(authority.expires))return false
 try{if(!same(authority,proposal))return false}catch{return false}
 if(!approval?.id||proposal.operation==='transfer'||proposal.operation==='purchase')return false
 const data=await db.get('project:'+authority.project,'approval',approval.id)
 if(!data||data.status!=='approved'||!Number.isFinite(data.expires)||data.expires<=now||data.fingerprint!==await fingerprint(canonical(proposal)))return false
 return db.change('project:'+authority.project,'approval',data,{...data,status:'used',usedAt:new Date(now).toISOString()})
}
// Solo un canal humano autenticado puede crear la aprobación.
export async function approve(db,authority,proposal,now=Date.now()){
 if(authority?.source!=='owner'||!same(authority,proposal)||!Number.isFinite(authority.expires)||authority.expires<=now||
    !['send','publish','production-change','calendar-create','calendar-update','calendar-cancel','visual-local','research-public','code-local','creative-local'].includes(proposal.operation))throw new Error('Aprobación fuera del alcance')
 const expires=Math.min(authority.expires,now+900000)
 const row={id:crypto.randomUUID(),fingerprint:await fingerprint(canonical(proposal)),expires,status:'approved'}
 if(!await db.create('project:'+authority.project,'approval',row))throw new Error('Aprobación ya registrada')
 return row
}

export async function verifiedSubmission(db,approval,proposal,now=Date.now()){
 if(!approval?.id)return false
 const row=await db.get('project:'+proposal.project,'approval',approval.id)
 return row?.status==='used'&&row.expires>now&&row.fingerprint===await fingerprint(canonical(proposal))
}


export async function pendingApproval(db,approval,proposal,now=Date.now()){
 if(!approval?.id)return false
 const row=await db.get('project:'+proposal.project,'approval',approval.id)
 return row?.status==='approved'&&row.expires>now&&row.fingerprint===await fingerprint(canonical(proposal))
}
