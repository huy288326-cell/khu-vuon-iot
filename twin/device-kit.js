import * as THREE from 'three';

export const definitions={
  roof:['Mái che','#7cddff',.44,1.2,0,.45,.74,3.8],
  mist:['Phun sương','#a1f565',.32,1.05,-.53,2.85,.55,2.65],
  light:['Đèn UV','#d8a9ff',.4,.55,.42,.08,-.12,2.15],
  water:['Bơm tưới','#53dfff',-.09,.29,1.07,-.35,.25,1.26],
  fert:['Phân bón','#ffbf65',.94,.29,1.07,.33,.25,1.26]
};

// Cụm minh họa lắp rời, không thay đổi 34 partId gốc.
export function makeMotor(root,id) {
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


const paths = {
  roof:'M2 11 12 3l10 8M5 9v11h14V9M9 20v-7h6v7',
  mist:'M12 2C10 6 5 10 5 14a7 7 0 0 0 14 0c0-4-5-8-7-12ZM9 14q0 3 3 3',
  light:'M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9zM10 21h4',
  water:'M3 10h18M6 10a6 6 0 0 1 12 0M12 4V2M6 14l-1 2M12 14v2M18 14l1 2M4 19l-1 2M12 19v2M20 19l1 2',
  fert:'M12 22V12M12 16Q1 17 2 6q10 0 10 10M12 12Q12 2 22 2q0 10-10 10'
};
export function deviceIcon(id){
  return '<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7"><path d="'+paths[id]+'"/></svg>';
}
