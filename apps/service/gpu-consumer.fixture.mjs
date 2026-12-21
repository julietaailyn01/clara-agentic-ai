const args=JSON.parse(process.argv[1])
const response=await fetch(args.url+'/api/agent/'+args.path,{method:'POST',
 headers:{Authorization:'Bearer agent','Content-Type':'application/json'},body:JSON.stringify(args.body)})
process.stdout.write(JSON.stringify({status:response.status,data:await response.json(),pid:process.pid})+'\n')
if(args.hold)await new Promise(resolve=>setTimeout(resolve,180000))
