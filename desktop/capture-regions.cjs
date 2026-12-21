'use strict';

function createRegionCapture({ appState, capture, screen }) {
  let lastRegion = null, busy = false;
  const displays = () => JSON.stringify(screen.getAllDisplays().map(d => ({ id: d.id, bounds: d.bounds, scaleFactor: d.scaleFactor, rotation: d.rotation })).sort((a, b) => a.id - b.id));
  const status = () => ({ canRepeat: !!lastRegion && lastRegion.displays === displays() });
  async function run({ area = true, repeat = false } = {}) {
    if (busy) throw new Error('正在截图，请完成或取消当前选区');
    if (repeat && !status().canRepeat) throw new Error('请先选择截图区域；显示器或缩放变化后需要重新选择');
    const helper = appState.cropperWindowHelper;
    const original = helper?.showCropper;
    let selected;
    const signature = displays();
    busy = true;
    try {
      if (area !== false) helper.showCropper = async (...args) => {
        selected = repeat ? { ...lastRegion.bounds } : await original.apply(helper, args);
        return selected;
      };
      const image = await (area === false ? capture.takeScreenshot(appState, false) : capture.takeSelectiveScreenshot(appState, false));
      if (signature !== displays()) throw new Error('显示器或缩放已改变，截图未发送，请重新截图。');
      if (selected) lastRegion = { bounds: { ...selected }, displays: signature };
      return image;
    } finally { if (area !== false && helper) helper.showCropper = original; busy = false; }
  }
  return { run, status };
}
// Chromium can give a different non-empty display_id to the only Windows
// screen. No ordering assumption is safe when there is more than one source.
function soleCaptureSource(target, displays, sources) {
  if (displays.length !== 1 || sources.length !== 1 || displays[0].id !== target.id) {
    throw new Error('无法确定截图对应的显示器，未发送图片。请检查显示器连接后重试。');
  }
  return sources[0];
}
function pixelBounds(screen, target, area) {
  const { bounds:b, scaleFactor:scale } = target;
  const rect = area || b;
  const origin = screen.dipToScreenPoint({x:b.x+8, y:b.y+8});
  const px = dip => Math.round(dip * scale);
  if (rect.width <= 0 || rect.height <= 0 || rect.x < b.x || rect.y < b.y ||
      rect.x + rect.width > b.x + b.width || rect.y + rect.height > b.y + b.height) {
    throw new Error('选区已超出目标屏幕，请在单块屏幕内重新框选。');
  }
  return { x:origin.x-px(8), y:origin.y-px(8), width:px(b.width), height:px(b.height),
    left:px(rect.x-b.x), top:px(rect.y-b.y),
    cropWidth:px(rect.width)+(area ? 0 : 2), cropHeight:px(rect.height)+(area ? 0 : 2) };
}

// Some hybrid-GPU configurations expose only one of several screens to
// Chromium. Capture the missing display by verified physical bounds.
async function captureWindows(screen, target, area, file) {
  const rect = pixelBounds(screen, target, area);
  const path = require('node:path');
  const script = require('node:fs').readFileSync(path.join(__dirname,'windows-capture.ps1'),'utf8');
  const program = path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  await new Promise((resolve,reject) => {
    require('node:child_process').execFile(program,['-NoProfile','-NonInteractive','-Command',script],{
      windowsHide:true, timeout:9000, maxBuffer:65536,
      env:{...process.env, STUDIO_SCREEN_RECT:JSON.stringify(rect), STUDIO_SCREEN_FILE:file},
    }, error => error ? reject(new Error('Windows 未能读取这块屏幕，图片未发送。请确认显示器已连接且桌面未锁定。')) : resolve());
  });
}
module.exports = { createRegionCapture, soleCaptureSource, pixelBounds, captureWindows };
