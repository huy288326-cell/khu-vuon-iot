// Kho mốc xác nhận. Mỗi mốc có thời điểm nhận đầu và cuối, không nội suy qua chỗ mất kết nối.
window.createGardenArchive = (events,roof) => {
  const ids=['roof','mist','light','water','fert'];
  const limit=10000, lifespan=30*86400000;
  const info={storage:'loading',relay:'loading'};
  const notify=()=>events.dispatchEvent(new Event('archive'));
  const changed=()=>events.dispatchEvent(new Event('record'));
  const same=(a,b)=>ids.every(k=>a.state[k]===b.state[k]);
  let rows=[], db, active, fetching=false, lastSync=0;
  function valid(row){
    if(!row?.state || !Number.isSafeInteger(row.time)||!Number.isSafeInteger(row.until)||
       row.time>row.until||row.until>Date.now()+60000||row.until<Date.now()-lifespan)return false;
    return ids.some(k=>row.state[k]!=null)&&ids.every(k=>{
      const v=row.state[k];
      return v===null || (k==='roof'?typeof v==='string'&&Object.hasOwn(roof,v):typeof v==='boolean');
    });
  }
  function fail(){info.storage='memory';notify();}
  function write(add,remove=[]){
    if(!db)return;
    try {
      const tx=db.transaction('events','readwrite');
      tx.onabort=fail;
      const store=tx.objectStore('events');
      for(const key of remove)store.delete(key);
      for(const row of add)store.put(row);
    }catch{fail();}
  }
  function prune(){
    const stale=[];
    while(rows.length && (rows.length>limit || rows[0].until<Date.now()-lifespan))stale.push(rows.shift().time);
    return stale;
  }
  function merge(incoming,local=false){
    const stored=new Map((local?incoming:rows).map(r=>[r.time,r.until]));
    const known=new Map(rows.map(r=>[r.time,r]));
    const expired=[];
    for(const row of incoming){
      if(!valid(row)){
        if(local&&Number.isSafeInteger(row?.time))expired.push(row.time);
        continue;
      }
      const old=known.get(row.time);
      if(old && same(old,row))old.until=Math.max(old.until,row.until);
      else if(!old)known.set(row.time,row);
    }
    rows=[];
    for(const row of Array.from(known.values()).sort((a,b)=>a.time-b.time)){
      const last=rows.at(-1);
      // Gộp cùng phản hồi nhận ở máy chủ và trình duyệt vào các thời điểm hơi lệch nhau.
      if(last && row.time<=last.until+1500 && same(last,row)){
        last.until=Math.max(last.until,row.until);
        if(active===row)active=last;
        expired.push(row.time);
      }else rows.push(row);
    }
    const remove=expired.concat(prune());
    write(rows.filter(r=>stored.get(r.time)!==r.until),remove);
    changed();
  }
  function open(){
    return new Promise(resolve=>{
      try{
        const req=indexedDB.open('smart-garden-diary',1);
        req.onupgradeneeded=()=>req.result.createObjectStore('events',{keyPath:'time'});
        req.onerror=req.onblocked=()=>{fail();resolve();};
        req.onsuccess=()=>{
          db=req.result;
          db.onversionchange=()=>{db.close();db=null;fail();};
          const get=db.transaction('events').objectStore('events').getAll();
          get.onerror=()=>{fail();resolve();};
          get.onsuccess=()=>{
            info.storage='saved';
            merge(get.result,true);
            notify();resolve();
          };
        };
      }catch{fail();resolve();}
    });
  }
  async function sync(){
    if(fetching||Date.now()-lastSync<60000)return;
    fetching=true;
    const ctrl=new AbortController(), timeout=setTimeout(()=>ctrl.abort(),30000);
    try{
      const res=await fetch('https://khu-vuon-cam.onrender.com/diary',{cache:'no-store',signal:ctrl.signal});
      const body=await res.json();
      if(!res.ok||body.version!==1||!Array.isArray(body.records))throw Error();
      if(body.records.length)merge(body.records.slice(-limit));
      info.relay=body.subscribed===false?'disconnected':'ok';lastSync=Date.now();
    }catch{info.relay='offline';}
    finally{clearTimeout(timeout);fetching=false;notify();}
  }
  function capture(state){
    if(ids.every(k=>state[k]===null)){active=null;return;}
    const now=Date.now();
    if(active && now-active.until<=8000 && same(active,{state})){
      active.until=Math.max(active.until,now);
      write([active]);return;
    }
    const time=Math.max(now,(rows.at(-1)?.time||0)+1);
    active={time,until:time,state:{...state}};
    rows.push(active);
    write([active],prune());
    changed();
  }
  open().then(sync);
  window.addEventListener('online',sync);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync();});
  return {snapshot:()=>rows.slice(),capture,sync,info};
};
