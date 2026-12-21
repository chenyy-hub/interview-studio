'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createActivity} = require('./activity.js');

test('only active numeric levels are retained for at most 12 seconds and 48 updates',()=>{
  let now=0;
  const a=createActivity(()=>now);
  const sample=(level,start=1)=>a.event({kind:'audio-level',audio:{startedAt:start,level,raw:'private'}});
  assert.equal(sample(82),false);
  a.sync({sessionActive:true,audio:{startedAt:1}});
  for(let i=0;i<60;i++){now+=250;sample(i);}
  assert.equal(a.read().samples.length,48);
  assert.deepEqual(a.read().samples.at(-1),{at:now,level:59});
  sample(120,2);assert.equal(a.read().samples.length,1);assert.equal(a.read().level,100);
  now+=1600;assert.equal(a.read().level,null);assert.equal(a.read().stalled,true);
  now+=10400;assert.equal(a.read().samples.length,0);
  sample(0,2);assert.equal(a.read().level,0);
  a.event({kind:'transcription-state',value:{paused:true}});
  assert.equal(sample(80,2),false);
  assert.equal(a.read().samples.length,0);
  assert.equal(a.read().active,true);
  a.event({kind:'transcription-state',value:{paused:false}});
  sample(35);assert.equal(a.read().level,35);
  a.sync({sessionActive:false});assert.equal(a.read().samples.length,0);
});

test('a late completion cannot overwrite a newer, failed text-only request',()=>{
  const a=createActivity();
  a.event({kind:'started',id:'a',imageCount:1,model:'test',question:'private'});
  a.event({kind:'first',id:'a',ms:152});
  a.event({kind:'first',id:'a',ms:250});
  assert.equal(a.read().request.first,152);
  assert.equal(a.read().request.question,undefined);
  a.event({kind:'started',id:'b',imageCount:0});
  assert.equal(a.event({kind:'done',id:'a',ms:600,ok:true}),false);
  assert.equal(a.read().request.images,0);
  assert.equal(a.read().request.first,undefined);
  a.event({kind:'error',id:'b',message:'private'});
  a.event({kind:'done',id:'b',ok:false,ms:900});
  assert.equal(a.read().request.ok,false);
  assert.equal(a.read().request.total,900);
  assert.equal(a.read().request.error,true);
  assert.equal(a.read().request.message,undefined);
  a.event({kind:'reset'});assert.equal(a.read().request,null);
});

test('restore the earliest token across both columns and mark partial completion',()=>{
  const a=createActivity();
  a.sync({generation:{id:'a',first:{quick:225,deep:170},model:'fixture',partial:true,ms:3200,ok:false,running:false}});
  assert.equal(a.read().request.first,170);
  assert.equal(a.read().request.partial,true);
  assert.equal(a.read().request.total,3200);
  a.event({kind:'started',id:'b',model:'second'});
  a.sync({generation:{id:'a',running:false,ms:3200}});
  assert.equal(a.read().request.model,'second');
});
