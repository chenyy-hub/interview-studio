const test = require('node:test');
const assert = require('node:assert/strict');
const { createRegionCapture } = require('./capture-regions.cjs');

test('repeat capture reuses the confirmed region without opening another cropper, and never requests focus', async () => {
  let selections = 0, scale = 1;
  const bounds = {x:10,y:10,width:200,height:100}, used = [];
  const original = async () => { selections++; return bounds; };
  const state = { cropperWindowHelper: { showCropper: original } };
  const capture = { takeSelectiveScreenshot: async (state, focus) => { assert.equal(focus,false); used.push(await state.cropperWindowHelper.showCropper()); return 'image.png'; } };
  const controller = createRegionCapture({ appState: state, capture, screen: { getAllDisplays: () => [{id:1,bounds:{x:0,y:0,width:1920,height:1080},scaleFactor:scale}] } });
  await assert.rejects(controller.run({repeat:true}), /请先选择/);
  await controller.run(); await controller.run({repeat:true});
  assert.equal(selections, 1); assert.deepEqual(used, [bounds,bounds]); assert.equal(state.cropperWindowHelper.showCropper, original);
  scale = 1.25; assert.equal(controller.status().canRepeat, false);
  await assert.rejects(controller.run({repeat:true}), /缩放变化/);
});

test('cancelled selection restores the helper and cannot overwrite a previous region', async () => {
  const original = async () => null;
  const state = { cropperWindowHelper: { showCropper: original } };
  const controller = createRegionCapture({appState: state, screen:{getAllDisplays:()=>[]}, capture:{takeSelectiveScreenshot:async state=>{await state.cropperWindowHelper.showCropper();throw new Error('Selection cancelled');}}});
  await assert.rejects(controller.run(), /cancelled/); assert.equal(controller.status().canRepeat,false); assert.equal(state.cropperWindowHelper.showCropper,original);
});

test('full capture skips the cropper and rejects concurrent or changed displays', async () => {
  let display = 1, finish;
  const screen = { getAllDisplays: () => [{id:display}] };
  const state = {};
  const capture = {takeScreenshot: (app, focus) => {
    assert.equal(app, state); assert.equal(focus, false);
    return new Promise(resolve => { finish = resolve; });
  }};
  const controller = createRegionCapture({appState:state, screen, capture});
  const active = controller.run({area:false});
  await assert.rejects(controller.run({area:false}),/正在截图/);
  display = 2; finish('wrong.png');
  await assert.rejects(active,/未发送/);
  const second = controller.run({area:false});
  finish('correct.png');
  assert.equal(await second,'correct.png');
  assert.equal(controller.status().canRepeat,false);
});

test('single Windows screen with different nonempty Chromium IDs is unambiguous', () => {
  const { soleCaptureSource } = require('./capture-regions.cjs');
  const display = {id:101}, source = {display_id:'202'};
  assert.equal(soleCaptureSource(display,[display],[source]),source);
  assert.equal(soleCaptureSource(display,[display],[{display_id:''}]).display_id,'');
  for (const [screens, sources] of [
    [[display,{id:2}],[source]], [[display],[source,source]], [[{id:5}],[source]], [[],[]], [[display],[]],
  ]) assert.throws(() => soleCaptureSource(display,screens,sources), /未发送/);
});

test('mixed DPI uses physical bounds, including monitors to the left of primary', () => {
  const { pixelBounds } = require('./capture-regions.cjs');
  const display = {bounds:{x:-1746,y:0,width:1746,height:982},scaleFactor:1.1};
  const monitor = {dipToScreenPoint:()=>({x:-1911,y:9})};
  const r = pixelBounds(monitor, display, {x:-1646,y:100,width:300,height:200});
  assert.deepEqual(r,{x:-1920,y:0,width:1921,height:1080,left:110,top:110,cropWidth:330,cropHeight:220});
  assert.throws(()=>pixelBounds(monitor,display,{x:-40,y:1,width:80,height:50}),/超出/);
});
