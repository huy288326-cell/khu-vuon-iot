// Chỉ nhận trạng thái đã phản hồi. Không giữ gói gốc, địa chỉ mạng hoặc dữ liệu camera.
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const mqtt = require('mqtt');
const topic = 'khu-vuon-iot/huy288326/hub/state';
const roofStates = new Set(['CLOSED','OPEN','CLOSING','OPENING','BACKOFF','BACKOFF_OPEN','STOPPED']);
const retention = 30*86400000;

function readState(packet) {
  if (packet?.hubOnline !== true) return null;
  const bit=(online,on)=>online===true && typeof on==='boolean'?on:null;
  const state={
    roof:packet.roofOnline===true && roofStates.has(packet.roofState)?packet.roofState:null,
    mist:bit(packet.mistOnline,packet.mistOn),
    light:bit(packet.lightOnline,packet.lightOn),
    water:bit(packet.pumpOnline,packet.waterPumpOn),
    fert:bit(packet.pumpOnline,packet.fertPumpOn)
  };
  return Object.values(state).some(v=>v!==null)?state:null;
}

function createLog(rows=[]) {
  let continuous=false;
  function prune(now){
    while(rows.length && (rows.length>10000 || rows[0].until<now-retention)) rows.shift();
  }
  function receive(packet, now=Date.now()) {
    const state=readState(packet);
    if(!state){continuous=false;return;}
    const last=rows.at(-1);
    if(continuous && last && now-last.until<=8000 && Object.keys(state).every(k=>last.state[k]===state[k])){
      last.until=now;
    }else{
      rows.push({time:now,until:now,state});
    }
    continuous=true;
    prune(now);
  }
  return {rows,receive,prune,subscribed:false};
}

async function start(log) {
  const file=path.join(process.env.DIARY_DIR||os.tmpdir(),'khu-vuon-diary-v1.json');
  try {
    const saved=JSON.parse(await fs.readFile(file,'utf8'));
    if(Array.isArray(saved)) log.rows.push(...saved.slice(-10000));
    log.prune(Date.now());
  }catch(e){if(e.code!=='ENOENT') console.warn('Diary read failed',e.code);}
  let writing=false, savedUntil=0;
  setInterval(async()=>{
    const until=log.rows.at(-1)?.until;
    if(writing || !until || savedUntil===until)return;
    writing=true;
    try {
      await fs.writeFile(file+'.new', JSON.stringify(log.rows), {mode:0o600});
      await fs.rename(file+'.new',file);
      savedUntil=until;
    } catch(e){console.warn('Diary write failed',e.code);}
    finally {writing=false;}
  },30000).unref();
  const client=mqtt.connect('wss://broker.emqx.io:8084/mqtt',{
    clean:true,reconnectPeriod:8000,connectTimeout:15000,resubscribe:false
  });
  client.on('connect',()=>client.subscribe(topic,(error,granted)=>{
    log.subscribed=!error && client.connected && granted?.[0]?.qos<=2;
  }));
  client.on('error',e=>console.warn('Diary MQTT',e.code));
  client.on('close',()=>{log.subscribed=false;log.receive(null);});
  client.on('message',(name,body,packet)=>{
    if(name!==topic || packet.retain || body.length>8192)return;
    try {log.receive(JSON.parse(body.toString()));}catch{}
  });
  return client;
}
module.exports={createLog,start};
