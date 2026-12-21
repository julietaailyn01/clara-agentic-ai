import {mkdirSync,writeFileSync,existsSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:net'
const root=fileURLToPath(new URL('../',import.meta.url))
if(resolve(process.cwd())!==resolve(root))throw Error('Run from the public repository root.')
if(existsSync('.dev/pedido01-operativo.json'))throw Error('A local profile already exists; no changes made.')
const probe=createServer();await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(8787,'127.0.0.1',resolve)})
await new Promise(resolve=>probe.close(resolve))
mkdirSync('.dev',{recursive:true})
const profile={owner:randomBytes(32).toString('hex'),agent:randomBytes(32).toString('hex')}
writeFileSync('.dev/pedido01-operativo.json',JSON.stringify(profile),{flag:'wx',mode:0o600})
console.log('Local strict profile created. Panel token: '+profile.owner+'\nExternal integrations stay disabled. Do not share this token.')
