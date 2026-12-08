const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createWindowGeometry, resizeBounds } = require('../src/window-geometry.cjs');

const start = { x: 230, y: 170, width: 1200, height: 800 };
const limits = { minWidth: 960, minHeight: 650 };

test('launch fits six by five pitches once, respecting zoom and the display work area', () => {
  for (const [screenWidth,screenHeight,zoom,width,height] of [
    [1920,1400,1,1272,1122], [1100,900,1,1088,900], [2000,1600,1.25,1590,1403],
  ]) {
    let bounds = { ...start };
    const workArea={x:-screenWidth,y:0,width:screenWidth,height:screenHeight};
    const grid={gridWidth:start.width/zoom-186,availableHeight:start.height/zoom-202,coverSize:166,gap:18};
    const geometry = createWindowGeometry({
      getBounds: () => bounds, setBounds: next => { bounds = next; }, isMaximized: () => false,
    }, {getDisplayMatching:()=>({workArea})}, limits);
    geometry.fitInitialGrid(grid,zoom);
    assert.deepEqual(bounds,{width,height,x:workArea.x+Math.round((screenWidth-width)/2),y:Math.round((screenHeight-height)/2)});
    const fitted = bounds;
    geometry.fitInitialGrid(grid,zoom);
    assert.equal(bounds, fitted);
  }
});

test('right-edge release snaps from the initial width at repeating half-column thresholds', () => {
  let bounds, point;
  const geometry = createWindowGeometry({
    getBounds: () => bounds, setBounds: next => { bounds = next; }, isMaximized: () => false,
  }, { getCursorScreenPoint: () => point }, limits);
  for (const [travel, expected] of [[99, 0], [100, 199], [298, 199], [299, 398], [-100, -199]]) {
    bounds = { ...start };
    point = { x: 0, y: 0 };
    geometry.begin('e');
    point = { x: travel, y: 0 };
    geometry.update(false);
    assert.equal(geometry.startSnap(199, travel), travel);
    geometry.stepSnap(0.5);
    assert.equal(bounds.width, Math.round(start.width + (travel + expected) / 2));
    geometry.stepSnap(1);
    assert.deepEqual(bounds, { ...start, width: start.width + expected });
    assert.equal(geometry.stepSnap(1), false);
  }
});

test('edge and corner resizing anchor the opposite side unless centered', () => {
  assert.deepEqual(resizeBounds(start, 'w', 30, 80, limits, false),
    { x: 260, y: 170, width: 1170, height: 800 });
  assert.deepEqual(resizeBounds(start, 'se', 30, 80, limits, false),
    { x: 230, y: 170, width: 1230, height: 880 });
  assert.deepEqual(resizeBounds(start, 'ne', 30, -40, limits, true),
    { x: 200, y: 130, width: 1260, height: 880 });
  assert.deepEqual(resizeBounds(start, 'nw', 900, 900, limits, false),
    { x: 470, y: 320, width: 960, height: 650 });
  assert.deepEqual(resizeBounds(start, 'nw', 900, 900, limits, true),
    { x: 350, y: 245, width: 960, height: 650 });
});

test('window gestures use the original cursor offset and support work-area maximize and restore', () => {
  const workArea = { x: 0, y: 0, width: 1600, height: 900 };
  let bounds = { ...start }, pointer = { x: 300, y: 190 }, restoreBounds;
  const locations = [];
  const window = {
    getBounds: () => ({ ...bounds }),
    setBounds: next => { bounds = { ...next }; },
    setPosition: (x, y) => { locations.push({ x, y }); bounds = { ...bounds, x, y }; },
    isMaximized: () => !!restoreBounds,
    maximize: () => { restoreBounds = bounds; bounds = { ...workArea }; },
    unmaximize: () => { bounds = restoreBounds; restoreBounds = null; },
  };
  const screen = {
    getCursorScreenPoint: () => pointer,
  };
  const geometry = createWindowGeometry(window, screen, limits);

  geometry.begin('move');
  pointer = { x: 307, y: 205 };
  geometry.update();
  assert.deepEqual(locations, [{ x: 237, y: 185 }]);
  geometry.end();
  pointer = { x: 500, y: 205 };
  geometry.update();
  assert.equal(locations.length, 1);

  geometry.begin('e');
  pointer = { x: 530, y: 210 };
  geometry.update(true);
  assert.deepEqual(bounds, { x: 207, y: 185, width: 1260, height: 800 });
  geometry.update(false);
  assert.deepEqual(bounds, { x: 237, y: 185, width: 1230, height: 800 });

  geometry.end();
  window.maximize();
  pointer = { x: 800, y: 26 };
  geometry.begin('move');
  pointer = { x: 810, y: 42 };
  geometry.update();
  assert.equal(window.isMaximized(), false);
  assert.deepEqual(bounds, { x: 195, y: 16, width: 1230, height: 800 });
});
