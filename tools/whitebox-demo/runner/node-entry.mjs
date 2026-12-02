import http from 'node:http';
import { takeCoverage } from 'node:v8';
import { readdirSync, mkdirSync, copyFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { listenLoopback } from '../lib/network.mjs';
const listen=http.Server.prototype.listen;
let server;
http.Server.prototype.listen=function(...args){
  server=this;
  const callback = args.find(arg => typeof arg === 'function');
  if (callback) this.once('listening', callback);
  void listenLoopback(this, { listen: (...values) => listen.apply(this, values) })
    .then(() => process.send?.({type:'ready',port:this.address().port,pid:process.pid}))
    .catch(error => { console.error(error); process.exit(1); });
  return this;
};
process.on('message',message=>{
  if(message?.type==='shutdown') { server?.close(()=>process.exit(0));server?.closeIdleConnections(); }
  if(message?.type==='coverage-flush') {
    try {
      takeCoverage();const raw=process.env.NODE_V8_COVERAGE,captured=resolve(raw,'../captured');mkdirSync(captured,{recursive:true});
      const rawFiles=readdirSync(raw).filter(n=>n.startsWith(`coverage-${process.pid}-`)&&n.endsWith('.json'));
      for(const name of rawFiles)copyFileSync(resolve(raw,name),resolve(captured,name));
      process.send?.({type:'coverage-flushed',requestId:message.requestId,pid:process.pid,rawFiles});
    }catch(e){process.send?.({type:'coverage-flushed',requestId:message.requestId,error:e.message});}
  }
});
await import(pathToFileURL(process.env.WHITEBOX_NODE_ENTRY).href);
