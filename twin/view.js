import { setupDevices } from './devices.js?v=archive1';
import { setupDiary } from './diary.js?v=archive1';
import * as THREE from 'three';
import { RoomEnvironment } from './RoomEnvironment.js';
import { buildSmartGardenModel } from './garden-models.js?v=archive1';

const stage = document.querySelector('.orbit');
const canvas = stage.querySelector('.garden-model');
const message = stage.querySelector('.twin-msg');
const tools = stage.querySelector('.twin-tools');
const {events} = window.gardenTwin;
const clamp = THREE.MathUtils.clamp;
function start() {
  const renderer = new THREE.WebGLRenderer({canvas,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
  renderer.shadowMap.autoUpdate = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34,1,.1,60);
  const room = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room,.04).texture;
  scene.environmentIntensity = .48;
  room.dispose();
  pmrem.dispose();
  const model = buildSmartGardenModel();
  scene.add(model.rootGroup,new THREE.HemisphereLight(0xe4fdf0,0x102f24,.95));
  const key = new THREE.DirectionalLight(0xfff3dc,2.35);
  key.position.set(5,9,6);
  const rim = new THREE.DirectionalLight(0x73ffdf,1.45);
  rim.position.set(-5,4,-5);
  scene.add(key,rim);

  let yaw=.54, pitch=.37, zoom=1, drag=null;
  let visible=false, lost=false, frame=0, last=0, elapsed=0;
  let progress=window.gardenTwin.state.roof==='OPEN'?1:0, direction=0;
  const center = new THREE.Vector3();
  function request() {
    if (!frame && visible && !lost && !document.hidden) frame=requestAnimationFrame(draw);
  }
  const devices=setupDevices({model,stage,canvas,camera,request});
  setupDiary(stage,devices);
  let savedProgress=null;
  function draw(now) {
    const {visual:state,replaying}=window.gardenTwin;
    // Quay về góc mái trực tiếp trước đó nếu bản ghi cuối không có vị trí xác nhận.
    if(replaying && savedProgress===null) savedProgress=progress;
    if(!replaying && savedProgress!==null){
      progress=savedProgress;
      savedProgress=null;
      direction=0;
    }
    frame=0;
    if (!visible || document.hidden || lost) return;
    const still=document.documentElement.classList.contains('still');
    const dt=clamp((now-last)/1000,0,.08);
    last=now;
    if (!still) elapsed+=dt;
    // Không có encoder. Chỉ chốt 0°/180° khi nhận CLOSED/OPEN.
    const open=state.roof==='OPEN', closed=state.roof==='CLOSED';
    const moving=state.roof==='OPENING'?1:state.roof==='CLOSING'?-1:0;
    if (moving && moving!==direction && !still) {
      if (moving>0 && progress===1) progress=.5;
      if (moving<0 && progress===0) progress=.5;
    }
    direction=moving;
    let goal=progress;
    if (open || closed) goal=open?1:0;
    else if (moving) goal=moving>0 ? .94 : .06;
    else if (state.roof==='BACKOFF') goal=.025;
    else if (state.roof==='BACKOFF_OPEN') goal=.975;
    const step=still ? 1 : dt*(moving ? .18 : 1.12);
    progress+=clamp(goal-progress,-step,step);
    model.updateSimulation(still?0:dt,elapsed,{
      device:state,roofOpen:progress,openLimit:open,closeLimit:closed,
      mist:state.mist===true, light:state.light===true
    });
    const rise=Math.sin(Math.PI*progress);
    center.set(-.24*progress,.5+.78*rise,0);
    const span=Math.max(3.82+rise*.95,6.1/camera.aspect);
    const distance=span/(2*Math.tan(17*Math.PI/180))/zoom/(1+.24*(stage.depth||0));
    camera.position.setFromSphericalCoords(distance,Math.PI/2-pitch,yaw).add(center);
    model.rootGroup.updateMatrixWorld(true);
    const active=devices.frame(center,elapsed,still,now);
    renderer.render(scene,camera);
    message.hidden=true;
    tools.hidden=false;
    if (active || progress!==goal || (!still && state.mist)) request();
  }
  function resize() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if (!w||!h) return;
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    renderer.setSize(w,h,false);
    request();
  }
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([e])=>{visible=e.isIntersecting;request();}).observe(canvas);
  new MutationObserver(request).observe(document.documentElement,{attributes:true,attributeFilter:['class']});
  document.addEventListener('visibilitychange',request);
  stage.addEventListener('depthchange',request);
  events.addEventListener('change',request);
  events.addEventListener('frame',request);
  canvas.addEventListener('webglcontextlost',e=>{
    e.preventDefault();lost=true;message.hidden=false;message.textContent='Đang khôi phục 3D…';
  });
  canvas.addEventListener('webglcontextrestored',()=>{lost=false;resize();});
  function stop() {
    if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    drag=null;
    canvas.classList.remove('dragging');
  }
  canvas.addEventListener('pointerdown',e=>{
    if (e.button!==0 || !e.isPrimary || drag) return;
    drag={sx:e.clientX,sy:e.clientY,moved:false,id:e.pointerId,x:e.clientX,y:e.clientY};
    canvas.setPointerCapture(drag.id);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove',e=>{
    if (!drag || e.pointerId!==drag.id) return;
    if (e.pointerType==='mouse' && e.buttons!==1) return stop();
    if(!drag.moved && Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)<6)return;
    drag.moved=true;
    if(devices.focused())devices.reset();
    yaw-=(e.clientX-drag.x)*.012;
    pitch=clamp(pitch+(e.clientY-drag.y)*.009,-.65,1.48);
    drag.x=e.clientX;drag.y=e.clientY;
    request();
  });
  canvas.addEventListener('pointerup',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const tap=!drag.moved&&Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)<6;
    stop();
    if(tap)devices.pick(e);
  });
  for (const type of ['pointercancel','lostpointercapture','contextmenu']) canvas.addEventListener(type,stop);
  window.addEventListener('blur',stop);
  function adjust(key) {
    if(devices.zoom(key))return true;
    switch(key) {
      case 'home':case 'Home': yaw=.54;pitch=.37;zoom=1;break;
      case 'in':case '+':case '=': zoom=Math.min(2.4,zoom*1.18);break;
      case 'out':case '-':zoom=Math.max(.7,zoom/1.18);break;
      case 'ArrowRight':yaw+=.18;break;
      case 'ArrowLeft':yaw-=.18;break;
      case 'ArrowUp':pitch=Math.min(1.48,pitch+.13);break;
      case 'ArrowDown':pitch=Math.max(-.65,pitch-.13);break;
      default:return false;
    }
    devices.reset();
    request();
    return true;
  }
  canvas.addEventListener('keydown',e=>{if (!e.ctrlKey&&!e.metaKey&&adjust(e.key)) e.preventDefault();});
  tools.addEventListener('click',e=>adjust(e.target.dataset.camera));
  resize();
}
try { start(); } catch (error) {
  console.error(error);
  message.textContent='Không mở được WebGL 3D. Bạn vẫn có thể xem trạng thái thiết bị.';
  canvas.hidden=true;
}
