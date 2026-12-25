import * as THREE from 'three';

const definitions={
  roof:['Mái che','#7cddff',.44,1.2,0,.45,.74,3.8],
  mist:['Phun sương','#a1f565',.32,1.05,-.53,2.85,.55,2.65],
  light:['Đèn UV','#d8a9ff',.4,.55,.42,.08,-.12,2.15],
  water:['Bơm tưới','#53dfff',-.09,.29,1.07,-.35,.25,1.26],
  fert:['Phân bón','#ffbf65',.94,.29,1.07,.33,.25,1.26]
};

// Cụm minh họa lắp rời, không thay đổi 34 partId gốc.
function makeMotor(root,id) {
  const [,color,x,y,z]=definitions[id];
  const group=new THREE.Group();
  root.add(group);
  group.position.set(x,y,z);
  const casing=new THREE.MeshStandardMaterial({color:0x21333d,metalness:.48,roughness:.36});
  const metal=new THREE.MeshStandardMaterial({color:0xb2c7ce,metalness:.55,roughness:.32});
  const tint=new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:0});
  function mesh(geo,mat,x,y,z,parent=group){
    const m=new THREE.Mesh(geo,mat);
    m.position.set(x,y,z);
    m.userData.device=id;
    parent.add(m);
    return m;
  }
  function disk(r,d,z,mat){
    mesh(new THREE.CylinderGeometry(r,r,d,36),mat,0,0,z).rotation.x=Math.PI/2;
  }
  mesh(new THREE.BoxGeometry(.39,.06,.32),metal,0,-.17,-.12);
  disk(.145,.25,-.13,casing);
  disk(.168,.052,0,metal);
  disk(.146,.025,.034,casing);
  mesh(new THREE.TorusGeometry(.14,.009,8,40),tint,0,0,.05);
  const rotor=new THREE.Group();
  group.add(rotor);
  for(let i=0;i<6;i++){
    const a=i*Math.PI/3;
    mesh(new THREE.BoxGeometry(.085,.03,.022),tint,.074*Math.cos(a),.074*Math.sin(a),.06,rotor).rotation.z=a+.38;
  }
  disk(.038,.05,.067,metal);
  if(id==='fert'){
    mesh(new THREE.CylinderGeometry(.11,.045,.15,24),tint,0,.21,-.07);
    mesh(new THREE.CylinderGeometry(.12,.12,.035,24),casing,0,.30,-.07);
  }
  const side=id==='water'?1:-1;
  const tube=new THREE.CatmullRomCurve3([[.11,0,-.05],[.26,0,-.05],[.31,.1,-.16],[.31,.1,-.46]].map(([x,y,z])=>new THREE.Vector3(side*x,y,z)));
  mesh(new THREE.TubeGeometry(tube,28,.023,10,false),tint,0,0,0);
  const bead=mesh(new THREE.SphereGeometry(.032,12,10),metal,0,0,0);
  return (on,t)=>{
    tint.emissiveIntensity=on ? .65 : .02;
    bead.visible=!!on;
    if(on){rotor.rotation.z=t*(id==='water'?6:-3);tube.getPointAt(t%1,bead.position);}
  };
}

export function setupDevices({model,stage,canvas,camera,request}) {
  const {events,state}=window.gardenTwin;
  const hero=stage.closest('.hero');
  const panel=hero.querySelector('#device-panel');
  const strip=hero.querySelector('.device-strip');
  const close=panel.querySelector('#close-device');
  const motors=['water','fert'].map(id=>[id,makeMotor(model.rootGroup,id)]);
  const markers={}, anchors={}, ray=new THREE.Raycaster();
  const canopy=model.partMap.get('roof-canopy').children[0];
  const status=panel.querySelector('#device-status');
  const el=id=>document.getElementById(id);
  let focusZoom=1,selected=null, returnTo=null, start=0, from=null, flying=false;
  const baseCamera=new THREE.Vector3(),look=new THREE.Vector3();
  const controls={water:'water-pump',fert:'fertilizer'};
  function refresh(){
    if(!selected)return;
    status.textContent=el('live-'+selected).textContent;
  }
  events.addEventListener('change',refresh);
  function select(id,source){
    if(id===selected && !id)return;
    if(id) returnTo=source;
    focusZoom=1;
    stage.querySelector('.twin-tools span').textContent=id?'↺ Toàn cảnh':'Chạm điểm sáng · Kéo xoay';
    selected=id;
    from={eye:camera.position.clone(),target:look.clone()};
    start=performance.now();
    flying=true;
    hero.classList.toggle('show-device',!!id);
    panel.hidden=!id;
    for(const b of strip.children)b.setAttribute('aria-pressed',String(b.dataset.pick===id));
    if(id){
      const [name,color]=definitions[id];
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
      if(parent===strip)b.textContent=name;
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
      if(!selected)return;
      const card=el('dev-'+(controls[selected]||selected));
      card.querySelector(button.classList.contains('btn-on')?'.btn-on':'.btn-off').click();
    };
  }
  function pick(e){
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
  function frame(center,elapsed,still,now){
    for(const [id,update] of motors)update(state[id],elapsed);
    anchors.roof.set(.92,0,0).applyMatrix4(canopy.matrixWorld);
    baseCamera.copy(camera.position);
    const target=selected?anchors[selected]:center;
    if(selected){
      const [,,,,,az,alt,span]=definitions[selected];
      baseCamera.setFromSphericalCoords(span*Math.max(1,1.5/camera.aspect)/focusZoom,Math.PI/2-alt,az).add(target);
    }
    const p=still?1:Math.min(1,Math.max(0,(now-start)/680));
    if(flying&&p<1){
      const k=p*p*(3-2*p);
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
    return flying||(!still&&(state.water||state.fert));
  }
  function zoom(key){
    if(!selected||!['+','=','-','in','out'].includes(key))return false;
    focusZoom=THREE.MathUtils.clamp(focusZoom*(['-','out'].includes(key)?1/1.14:1.14),.65,1.65);
    request();
    return true;
  }
  return {pick,frame,zoom,reset:()=>select(null),focused:()=>!!selected};
}
