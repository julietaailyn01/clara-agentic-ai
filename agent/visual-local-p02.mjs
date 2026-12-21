/** Ensayo del corredor visual en un navegador efímero y una aplicación local autorizada. */
export async function runLocalVisual(browser,policy,actions,{signal,log=()=>{}}={}){
 const origin=new URL(policy.origin)
 if(origin.protocol!=='http:'||origin.hostname!=='127.0.0.1'||!origin.port||origin.origin!==policy.origin||
    !Array.isArray(actions)||actions.length<1||actions.length>12)throw new Error('Ámbito visual inválido.')
 const routes=new Set(policy.getPaths)
 if(!routes.has(policy.entry))throw new Error('Página inicial no autorizada.')
 const context=await browser.newContext({acceptDownloads:false,serviceWorkers:'block'})
 const abort=()=>{void context.close().catch(()=>{})}
 const deadline=setTimeout(abort,12000)
 signal?.addEventListener('abort',abort,{once:true})
 const operation=crypto.randomUUID()
 try{
  if(signal?.aborted)throw new Error('Operación cancelada.')
  await context.route('**/*',route=>{
   const request=route.request()
   const url=new URL(request.url())
   return url.origin===policy.origin&&!url.search&&request.method()==='GET'&&routes.has(url.pathname)?
    route.continue():route.abort()
  })
  if(typeof context.routeWebSocket==='function')await context.routeWebSocket('**/*',socket=>socket.close())
  const page=await context.newPage()
  page.setDefaultTimeout(2500)
  await page.goto(policy.origin+policy.entry,{timeout:3500})
  for(const [index,step] of actions.entries()){
   if(signal?.aborted)throw new Error('Operación cancelada.')
   const rule=Object.hasOwn(policy.controls,step.control)?policy.controls[step.control]:null
   if(!rule||!rule.operations.includes(step.operation))throw new Error('Acción visual fuera de alcance.')
   const target=page.locator(rule.selector)
   log({operation,index,event:'start',type:step.operation})
   try{
    if(step.operation==='fill'){
     if(typeof step.text!=='string'||step.text.length>240)throw new Error('Entrada fuera del presupuesto.')
     await target.fill(step.text)
    }else if(step.operation==='click')await target.click()
    else if(step.operation==='verify'){
     if(typeof step.text!=='string'||step.text.length>240||await target.innerText()!==step.text)
      throw new Error('Resultado visual distinto del esperado.')
    }else throw new Error('Acción visual desconocida.')
    log({operation,index,event:'finish',result:'ok'})
   }catch(error){
    log({operation,index,event:'finish',result:'failed'})
    throw error
   }
  }
  const screenshot=policy.screenshot?await page.screenshot({timeout:2000}):null
  return {ok:true,screenshot}
 }finally{
  clearTimeout(deadline)
  signal?.removeEventListener('abort',abort)
  await context.close().catch(()=>{})
 }
}
