const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');

function fixture(t, count = 24) {
  const dom = new JSDOM('<main><div id="rows"></div></main>', {runScripts:'outside-only', pretendToBeVisual:true});
  const w = dom.window, doc = w.document, container = doc.querySelector('#rows'), scroll = container.parentElement;
  const time = {currentTime: 1000};
  Object.defineProperty(doc, 'timeline', {value: time});
  Object.defineProperty(scroll, 'clientHeight', {value: 800});
  let reduce, reduced = false;
  w.matchMedia = () => ({get matches() {return reduced;}, addEventListener(type, fn) {reduce = fn;}, removeEventListener() {}});
  w.Element.prototype.animate = function(frames, options) {
    const animation = {frames, options, cancel() {this.cancelled = true;}};
    this.lastAnimation = animation;
    return animation;
  };
  w.eval(fs.readFileSync(path.join(__dirname, '../src/album-reflow.js'), 'utf8'));
  const motion = w.createAlbumReflow(container, scroll);
  t.after(() => { motion.destroy(); dom.window.close(); });
  const tiles = new Map(Array.from({length:count}, (_, index) => {
    const tile = doc.createElement('section');
    tile.dataset.albumIndex = index;
    return [index, tile];
  }));
  let previous;
  function resize(columns) {
    const layout = {columns, rowHeight:100, pitch:110, coverSize:100, gap:10, margin:0};
    const rows = Array.from({length:Math.ceil(count / columns)}, (_,index) => ({index}));
    motion.arrange(rows, tiles, layout, previous && {previous, rowDelta:0, scrollDelta:0});
    previous = layout;
  }
  function row(index) {return +tiles.get(index).closest('.album-grid-row').dataset.albumRow;}
  resize(4);
  return {container, tiles, resize, time, row, reduce() {reduced = true; reduce();}};
}

test('wrapping cover stays in its source row until transparent; neighbors chase as a single row', t => {
  const f = fixture(t);
  f.resize(5);
  const tile = f.tiles.get(4), shift = f.tiles.get(5).parentElement;
  assert.equal(f.row(4), 1);
  assert.equal(shift, f.tiles.get(7).parentElement);
  assert.equal(shift.lastAnimation.options.delay, 100);
  assert.equal(shift.lastAnimation.options.duration, 300, 'one cell at a target speed of five cells/s');
  assert.equal(f.tiles.get(10).parentElement.lastAnimation.options.duration, 600);
  assert.equal(tile.lastAnimation.options.duration, 200);
  tile.lastAnimation.onfinish();
  assert.equal(f.row(4), 0);
  assert.equal(tile.style.gridColumnStart, '5');
  assert.equal(tile.classList.contains('album-warp-out'), false);
  assert.equal(tile.lastAnimation.frames[0].opacity, 0);
  f.reduce();
  assert.equal(f.container.querySelector('.album-warp-out'), null);
  assert.ok([...f.container.children].every(row => row.children.length === 1 && !row.track.motion));
  assert.deepEqual([...f.container.querySelectorAll('section')], [...f.tiles.values()]);
});

test('an unfinished departure follows its latest destination without restarting', t => {
  const f = fixture(t);
  f.resize(5);
  const tile = f.tiles.get(9), fade = tile.lastAnimation;
  f.time.currentTime += 90;
  f.resize(6);
  assert.equal(tile.lastAnimation, fade);
  assert.equal(f.row(9), 2);
  fade.onfinish();
  assert.equal(f.row(9), 1);
  assert.equal(tile.style.gridColumnStart, '4');
});

test('interrupted shift carries position and velocity through a reversal', t => {
  const f = fixture(t);
  f.resize(5);
  const first = f.tiles.get(5).parentElement.lastAnimation;
  f.time.currentTime += 250; // half of the one-cell slide, after the 100ms chase delay
  f.resize(4);
  const next = f.tiles.get(5).parentElement.lastAnimation;
  const x = frame => Number(frame.transform.match(/translate\(([^p]+)px/)[1]);
  assert.ok(first.cancelled);
  assert.equal(next.options.delay, 0);
  assert.equal(x(next.frames[0]), -55, 'cover is halfway between columns 0 and 1');
  assert.ok(x(next.frames[1]) < -55, 'still moving left before easing back right');
  assert.equal(x(next.frames.at(-1)), 0);
});

test('a trailing row survives until its last cover lands; reduced motion settles immediately', t => {
  const f = fixture(t, 5);
  f.resize(5);
  assert.equal(f.container.children.length, 2);
  assert.equal(f.row(4), 1);
  f.tiles.get(4).lastAnimation.onfinish();
  assert.equal(f.container.children.length, 1);
  f.reduce();
  f.resize(4);
  assert.equal(f.row(4), 1);
  assert.equal(f.container.querySelector('.album-warp-out'), null);
  assert.ok([...f.container.children].every(row => !row.track.motion));
});

test('one warp offset staggers every cover; two values stagger rows and siblings', t => {
  const f = fixture(t);
  f.container.style.setProperty('--album-warp-offset', '10ms');
  f.resize(5);
  const delay = i => f.tiles.get(i).lastAnimation.options.delay;
  assert.deepEqual([4,8,9,12].map(delay), [0,10,20,30]);
  const g = fixture(t);
  g.container.style.setProperty('--album-warp-offset', '20ms 5ms');
  g.resize(5);
  assert.deepEqual([4,8,9,12].map(i => g.tiles.get(i).lastAnimation.options.delay), [0,20,25,40]);
});
