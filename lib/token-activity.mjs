import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';

if(!isMainThread && workerData?.type==='token-index'){
  const {buildActivity}=await import('./token-activity-index.mjs');
  const final=await buildActivity({progress:data=>parentPort.postMessage({...data,busy:true})});
  parentPort.postMessage({...final,busy:false});
}

let result={rows:[],busy:false,updated:0,done:0,total:0,failed:0},worker;
export function readTokenActivity({refresh=false}={}){
  if(!worker && (!result.updated||refresh||Date.now()-result.updated>60000)){
    worker=new Worker(new URL(import.meta.url),{workerData:{type:'token-index'},execArgv:[]});
    result={...result,busy:true,error:false};
    worker.on('message',data=>{result=data;});
    worker.on('error',()=>{result={...result,busy:false,error:true,updated:Date.now()};});
    worker.on('exit',code=>{
      worker=null;
      if(code||result.busy)result={...result,busy:false,error:true,updated:Date.now()};
    });
    worker.unref();
  }
  return result;
}
