const test=require('node:test');
const assert=require('node:assert/strict');
const {createLog}=require('./diary');

test('Only confirmed output states survive storage',()=>{
  const log=createLog();
  log.receive({hubOnline:true,roofCmd:'OPEN',lightCmd:'ON'},1000);
  assert.equal(log.rows.length,0);
  const packet={hubOnline:true,ip:'ignored',roofOnline:true,roofState:'OPEN',pumpOnline:true,waterPumpOn:false,fertPumpOn:true,lightOnline:false,lightOn:true};
  log.receive(packet,2000);
  log.receive(packet,3500);
  assert.deepEqual(log.rows,[{time:2000,until:3500,state:{roof:'OPEN',mist:null,light:null,water:false,fert:true}}]);
  log.receive({...packet,waterPumpOn:true},5000);
  log.receive({hubOnline:false},5300);
  log.receive(packet,6300);
  log.receive(packet,20000);
  assert.equal(log.rows.length,4);
  log.prune(31*86400000);
  assert.equal(log.rows.length,0);
});
