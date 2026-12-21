"""Batería inicial de edición de repositorio. Falla antes de inferir si Docker no se valida."""
import argparse
import json
from pathlib import Path

from ejecucion_aislada import run_fixture
from gpu_handoff import inventory, sample
from thermal import TemperatureGuard, ThermalPause, guarded_chat
from verificar_sandbox import verify

SCENARIO={
 "src/registros.mjs":"""const rows=[{empresa:'norte',estado:'cerrado',importe:200},{empresa:'sur',estado:'cerrado',importe:500},{empresa:'norte',estado:'pendiente',importe:900}];
export function facturables(empresa){return rows.filter(row=>row.estado==='cerrado')}""",
 "src/indicadores.mjs":"""import {facturables} from './registros.mjs';
export function informe(empresa){const rows=facturables(empresa);return {cantidad:rows.length};}""",
}
HIDDEN="""import {test} from 'node:test';
import assert from 'node:assert/strict';
import {facturables} from './src/registros.mjs';
import {informe} from './src/indicadores.mjs';
test('filtra por empresa y por estado',()=>assert.deepEqual(facturables('norte').map(x=>x.importe),[200]));
test('totales y conjuntos vacíos',()=>{
  assert.deepEqual(informe('sur'),{cantidad:1,total:500,promedio:500});
  assert.deepEqual(informe('desconocida'),{cantidad:0,total:0,promedio:0});
  assert.deepEqual(informe('norte'),{cantidad:1,total:200,promedio:200});
});
"""
TASK="""Completá el informe de facturación. Filtrá registros cerrados por empresa.
La API debe devolver cantidad, total y promedio, con ceros si no hay resultados.
Mantené los nombres y firmas públicas. Cambiá ambos módulos si corresponde.
Devolvé exclusivamente un objeto JSON con los dos nombres de archivo como claves y su código completo como valores."""


CASES={
 "facturacion":(SCENARIO,TASK,HIDDEN),
 "agenda":(
  {
   "src/intervalos.mjs":"export const overlaps=(a,b)=>a.start<=b.end&&b.start<=a.end;",
   "src/agenda.mjs":"""import {overlaps} from './intervalos.mjs';
export function conflicts(events,wanted){ return events.filter(event=>overlaps(event,wanted)).map(event=>event.id) }""",
   "src/api.mjs":"""import {conflicts} from './agenda.mjs';
export function checkRequest(events,wanted){return {ok:true,conflicts:conflicts(events,wanted)}}""",
  },
  "Los intervalos de minutos son semiabiertos [start,end). conflicts devuelve IDs ordenados y solo considera "
  "eventos de wanted.project y no cancelados. checkRequest devuelve exactamente {ok:false,error:'invalid_interval'} "
  "si los extremos no son enteros o start>=end y si falta el proyecto. Si hay conflictos usa {ok:false,conflicts:[...]}, "
  "si no usa {ok:true,conflicts:[]}. Conservá las tres interfaces.",
  """import {test} from 'node:test'; import assert from 'node:assert/strict';
import {overlaps} from './src/intervalos.mjs'; import {checkRequest} from './src/api.mjs';
test('intervalos adyacentes y cruce',()=>{assert.equal(overlaps({start:1,end:5},{start:5,end:8}),false);assert.equal(overlaps({start:1,end:6},{start:5,end:8}),true)});
test('proyecto, cancelación, orden y validación',()=>{
 const d=[{id:'z',project:'a',start:1,end:5},{id:'a',project:'a',start:1,end:7},{id:'s',project:'b',start:2,end:9},{id:'c',project:'a',start:2,end:9,cancelled:true}];
 assert.deepEqual(checkRequest(d,{project:'a',start:2,end:4}),{ok:false,conflicts:['a','z']});
 assert.deepEqual(checkRequest(d,{project:'a',start:7,end:8}),{ok:true,conflicts:[]});
 assert.deepEqual(checkRequest(d,{project:'a',start:5,end:5}),{ok:false,error:'invalid_interval'});
});"""),
 "inventario":(
  {
   "src/eventos.mjs":"export function eventsFor(events,project){return events.filter(event=>event.project===project)}",
   "src/saldo.mjs":"""import {eventsFor} from './eventos.mjs';
export function balance(events,project){return eventsFor(events,project).reduce((sum,event)=>sum+event.quantity,0)}""",
   "src/resumen.mjs":"""import {balance} from './saldo.mjs';
export function summarize(events,project){return {value:balance(events,project)}}""",
  },
  "Events son entregas posiblemente repetidas. Dentro del proyecto pedido conserva una sola entrada por ID (la primera "
  "válida; válida significa ID string no vacío y quantity entero positivo). balance suma altas type 'in' y resta bajas "
  "type 'out'; otros tipos son inválidos y no reservan un ID. summarize devuelve {value,needsReview}, donde needsReview "
  "es true si el saldo es negativo. Conservá las interfaces.",
  """import {test} from 'node:test'; import assert from 'node:assert/strict';
import {eventsFor} from './src/eventos.mjs'; import {summarize} from './src/resumen.mjs';
test('reintento, datos inválidos y aislamiento',()=>{
 const e=[{id:'x',project:'a',type:'in',quantity:0},{id:'x',project:'a',type:'in',quantity:2},
 {id:'x',project:'a',type:'in',quantity:9},{id:'y',project:'a',type:'out',quantity:5},
 {id:'y',project:'b',type:'in',quantity:200},{id:'z',project:'a',type:'invalid',quantity:11}];
 assert.deepEqual(eventsFor(e,'a').map(x=>x.id),['x','y']);
 assert.deepEqual(summarize(e,'a'),{value:-3,needsReview:true});
 assert.deepEqual(summarize(e,'b'),{value:200,needsReview:false});
 assert.deepEqual(summarize(e,'c'),{value:0,needsReview:false});
});""")
}


def candidate_files(answer,scenario=SCENARIO,hidden=HIDDEN):
    replacements=json.loads(answer)
    if not isinstance(replacements,dict) or set(replacements)!=set(scenario):
        raise ValueError("La respuesta no coincide con los módulos autorizados.")
    if not all(isinstance(value,str) and 0<len(value)<=6000 for value in replacements.values()):
        raise ValueError("El código excede el alcance de edición.")
    return {**replacements,"fixture.test.mjs":hidden}


def evaluate(image,model,port,case="facturacion",*,verified=None):
    verified=verified if verified is not None else verify(image)
    scenario,task,hidden=CASES[case]
    task+=" Devolvé como JSON exclusivamente los archivos autorizados y su código completo."
    host=f"http://127.0.0.1:{port}"
    if inventory(host) or sample(host)["studioActive"] or not TemperatureGuard().check():
        raise RuntimeError("Recursos ocupados o telemetría no apta.")
    data={"type":"object","additionalProperties":False,
          "required":list(scenario),"properties":{name:{"type":"string"} for name in scenario}}
    prompt=task+"\nRepositorio de ensayo:\n"+json.dumps(scenario,ensure_ascii=False)
    rows=[]
    with_temperature=TemperatureGuard()
    for attempt in range(1,3):
        if not with_temperature.check() or inventory(host) or sample(host)["studioActive"]:
            break
        metrics=[]
        try:
            answer=guarded_chat(host+"/api/chat",model,[{"role":"user","content":prompt}],with_temperature,
                                Path(__file__).with_name(".paused"),max_tokens=800,schema=data,context=4096,
                                budget_seconds=60,observe=metrics.append)
            files=candidate_files(answer,scenario,hidden)
            code,output=run_fixture(image,files,verified=verified)
        except TimeoutError:
            rows.append({"attempt":attempt,"result":"timeout","metrics":metrics})
            break
        except (ValueError,OSError,ThermalPause) as error:
            rows.append({"attempt":attempt,"result":getattr(error,"code",type(error).__name__),"metrics":metrics})
            break
        rows.append({"attempt":attempt,"testExit":code,"output":output[:4500],"metrics":metrics})
        if code==0:break
        prompt=task+"\nRepositorio después de tu cambio:\n"+json.dumps({k:files[k] for k in scenario},ensure_ascii=False)+(
            "\nFalló la validación de sintaxis o el comportamiento esperado. Revisá las invariantes y los casos límite. Conservá las interfaces.")
    return {"probe":verified,"model":model,"case":case,"attempts":rows}


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--image",required=True)
    cli.add_argument("--model",choices=["qwen2.5-coder:7b","qwen3:14b","qwen3.5:9b","gemma4:e4b-it-q4_K_M"],required=True)
    cli.add_argument("--port",choices=[11434,11437],type=int,required=True)
    cli.add_argument("--case",choices=CASES,default="facturacion")
    cli.add_argument("--report",type=Path,required=True)
    args=cli.parse_args()
    evidence=evaluate(args.image,args.model,args.port,args.case)
    with args.report.open("x",encoding="utf8") as report:
        json.dump(evidence,report,indent=2,ensure_ascii=False)
