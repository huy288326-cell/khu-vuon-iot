import * as THREE from 'three';
import {definitions,makeMotor,deviceIcon} from './device-kit.js';

export function setupDevices({model,stage,canvas,camera,request}) {
  const {events}=window.gardenTwin;
  const hero=stage.closest('.hero');
  const panel=hero.querySelector('#device-panel');
  const strip=hero.querySelector('.device-strip');
  const close=panel.querySelector('#close-device');
  const motors=['water','fert'].map(id=>[id,makeMotor(model.rootGroup,id)]);
  const markers={}, anchors={}, ray=new THREE.Raycaster();
  const canopy=model.partMap.get('roof-canopy').children[0];
  const status=panel.querySelector('#device-status');
  const el=id=>document.getElementById(id);
  let tracking=null,focusZoom=1,selected=null, returnTo=null, start=0, from=null, flying=false;
  const baseCamera=new THREE.Vector3(),look=new THREE.Vector3();
  const controls={water:'water-pump',fert:'fertilizer'};
  function refresh(){
    if(!selected)return;
    status.textContent=el('live-'+selected).textContent;
  }
  events.addEventListener('change',refresh);
  function beginFlight(){
    from={eye:camera.position.clone(),target:look.clone()};
    start=performance.now();
    flying=true;
    request();
  }
  // Bám điểm trong không gian 3D, độc lập với lựa chọn gửi lệnh.
  function track(id){
    if(id && (!window.gardenTwin.replaying||!Object.hasOwn(definitions,id)))return;
    if(id===tracking)return;
    tracking=id;
    focusZoom=1;
    if(!first)beginFlight();
  }
  function select(id,source){
    if(window.gardenTwin.replaying || (!id && !selected))return;
    const url=new URL(location.href);
    if(id) url.searchParams.set('device',id);
    else url.searchParams.delete('device');
    if(url.href!==location.href) history.replaceState(history.state,'',url);
    if(id) returnTo=source;
    focusZoom=1;
    stage.querySelector('.twin-tools span').textContent=id?'↺ Toàn cảnh':'Chạm điểm sáng · Kéo xoay';
    selected=id;
    beginFlight();
    hero.classList.toggle('show-device',!!id);
    panel.hidden=!id;
    for(const b of strip.children)b.setAttribute('aria-pressed',String(b.dataset.pick===id));
    if(id){
      const [name,color]=definitions[id];
      el('device-lab').href='https://ndhquag.github.io/smartgd/?device='+id+'#studio';
      panel.style.setProperty('--device',color);
      el('device-title').textContent=({water:'Máy bơm tưới nước',fert:'Động cơ phân bón'})[id]||name;
      el('device-kind').textContent=({water:'GPIO19',fert:'GPIO23',light:'GPIO21'})[id]||'ESP32';
      el('device-note').textContent=controls[id]?'Điều khiển thủ công qua MQTT.':'Bấm nút bên dưới sẽ chuyển thiết bị sang chế độ thủ công.';
      panel.querySelector('.btn-on').textContent=id==='roof'?'Mở mái':'Bật';
      panel.querySelector('.btn-off').textContent=id==='roof'?'Đóng mái':'Tắt';
      refresh();
      close.focus({preventScroll:true});
      if (panel.getBoundingClientRect().top<0) hero.scrollIntoView({block:'start'});
    }else returnTo?.focus({preventScroll:true});
    request();
  }
  for(const [id,[name,color,x,y,z]] of Object.entries(definitions)){
    anchors[id]=new THREE.Vector3(x,y,z);
    for(const parent of [stage,strip]){
      const b=document.createElement('button');
      b.type='button';
      b.dataset.pick=id;
      b.style.setProperty('--device',color);
      b.setAttribute('aria-label','Điều khiển '+name);
      b.title=name;
      if(parent===strip)b.innerHTML=deviceIcon(id)+'<span>'+name+'<small></small></span>';
      else {markers[id]=b;b.tabIndex=-1;b.setAttribute('aria-hidden','true');}
      if(parent===strip)b.onclick=()=>select(id,b);
      parent.append(b);
    }
  }
  strip.hidden=false;
  close.onclick=()=>select(null);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&selected)select(null);});
  new MutationObserver(()=>{if(!hero.closest('.view').classList.contains('active')&&selected)select(null);})
    .observe(hero.closest('.view'),{attributes:true,attributeFilter:['class']});
  // Cùng một đường gửi lệnh với các nút ở mục Điều khiển.
  for(const button of panel.querySelectorAll('.ctrl-btn')){
    button.onclick=()=>{
      if(!selected||window.gardenTwin.replaying)return;
      const card=el('dev-'+(controls[selected]||selected));
      card.querySelector(button.classList.contains('btn-on')?'.btn-on':'.btn-off').click();
    };
  }
  function pick(e){
    if(window.gardenTwin.replaying)return;
    if(!selected){
      for(const [id,b] of Object.entries(markers)){
        if(b.hidden)continue;
        const box=b.getBoundingClientRect();
        if(Math.hypot(e.clientX-box.x-16,e.clientY-box.y-16)<=17){select(id,canvas);return;}
      }
    }
    const r=canvas.getBoundingClientRect();
    ray.setFromCamera({x:2*(e.clientX-r.left)/r.width-1,y:1-2*(e.clientY-r.top)/r.height},camera);
    for(const {object} of ray.intersectObject(model.rootGroup,true)){
      if(!object.visible||!object.isMesh)continue;
      const {device,partId=''}=object.userData;
      const id=device|| (partId.startsWith('roof-')?'roof':partId.startsWith('mist-')?'mist':
        object.material?.emissive?.getHex()===0x624bff?'light':null);
      if(id){select(id,canvas);return;}
      if(!object.material?.transparent)break;
    }
  }
  const initial=new URLSearchParams(location.search).get('device');
  let first=true;
  function frame(center,elapsed,still,now){
    const state=window.gardenTwin.visual;
    for(const [id,update] of motors)update(state[id],elapsed);
    anchors.roof.set(.92,0,0).applyMatrix4(canopy.matrixWorld);
    baseCamera.copy(camera.position);
    const focus=selected||tracking;
    const target=focus?anchors[focus]:center;
    if(focus){
      const [,,,,,az,alt,span]=definitions[focus];
      baseCamera.setFromSphericalCoords(span*Math.max(1,1.5/camera.aspect)/focusZoom,Math.PI/2-alt,az).add(target);
    }
    const p=still?1:Math.min(1,Math.max(0,(now-start)/(tracking?900:680)));
    if(flying&&p<1){
      const k=p*p*p*(p*(6*p-15)+10);
      look.lerpVectors(from.target,target,k);
      const a=from.eye.clone().sub(from.target), b=baseCamera.clone().sub(target);
      const len=THREE.MathUtils.lerp(a.length(),b.length(),k);
      const q=new THREE.Quaternion().setFromUnitVectors(a.normalize(),b.normalize());
      camera.position.copy(a).applyQuaternion(new THREE.Quaternion().slerp(q,k)).multiplyScalar(len).add(look);
    }else{
      flying=false;look.copy(target);camera.position.copy(baseCamera);
    }
    camera.lookAt(look);
    camera.updateMatrixWorld();
    if(!selected){
      const w=canvas.clientWidth,h=canvas.clientHeight;
      const placed=[];
      for(const [id,b] of Object.entries(markers)){
        const pt=anchors[id].clone();
        if(id==='roof') pt.set(.38,0,.62).applyMatrix4(canopy.matrixWorld);
        if(id==='mist') pt.x=.86;
        pt.project(camera);
        b.hidden=Math.abs(pt.x)>.97||Math.abs(pt.y)>.97||pt.z>1;
        if(b.hidden)continue;
        const anchorX=(pt.x+1)*w/2, anchorY=(1-pt.y)*h/2;
        let x=anchorX,y=anchorY;
        // Tách các điểm trùng nhau ở góc nhìn nghiêng.
        for(let i=0;i<24 && placed.some(p=>Math.hypot(x-p.x,y-p.y)<33);i++){
          const r=36+Math.floor(i/8)*18;
          x=THREE.MathUtils.clamp(anchorX+Math.cos(i*Math.PI/4)*r,16,w-16);
          y=THREE.MathUtils.clamp(anchorY+Math.sin(i*Math.PI/4)*r,16,h-16);
        }
        placed.push({x,y});
        b.style.transform='translate('+(x-16)+'px,'+(y-16)+'px)';
      }
    }
    if(first){
      first=false;
      if(Object.hasOwn(definitions,initial) && location.hash==='#overview')
        select(initial,strip.querySelector('[data-pick='+initial+']'));
    }
    return flying||(!still&&(state.water||state.fert));
  }
  function zoom(key){
    if(!(selected||tracking)||!['+','=','-','in','out'].includes(key))return false;
    focusZoom=THREE.MathUtils.clamp(focusZoom*(['-','out'].includes(key)?1/1.14:1.14),.65,1.65);
    request();
    return true;
  }
  return {pick,frame,zoom,track,reset:()=>tracking?track(null):select(null),focused:()=>!!(selected||tracking)};
}
