const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {attachResizeBorder}=require('../src/resize-border.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
class Window extends EventEmitter{
 constructor(){super();this.colors=[];this.visible=true;this.focused=true;this.resizable=true;this.fullscreen=false;this.maximized=false;this.destroyed=false;this.hooks=new Map([[0x20,()=>{}],[0x200,()=>{}]]);}
 hookWindowMessage(message,fn){assert.equal(this.hooks.has(message),false);this.hooks.set(message,fn);}
 unhookWindowMessage(message){this.hooks.delete(message);}
 isDestroyed(){return this.destroyed;}
 isVisible(){return this.visible;}
 isFocused(){return this.focused;}
 isResizable(){return this.resizable;}
 isFullScreen(){return this.fullscreen;}
 isMaximized(){return this.maximized;}
 setAccentColor(color){this.colors.push(color);}
}
const colors={idleColor:'#304040',hoverColor:'#80c0c0'};
function setup(t){
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const host=new Window(),pointer={hit:1,reads:0};
 const border=attachResizeBorder(host,colors,()=>{pointer.reads++;return pointer.hit;},{duration:0});
 t.after(()=>border.dispose());
 return {host,pointer,border};
}
test('native pointer samples detect all edges and corners without mouse messages',async t=>{
 const {host,pointer}=setup(t);
 for(const hit of [10,11,12,13,14,15,16,17]){
  pointer.hit=hit;t.mock.timers.tick(50);t.mock.timers.tick(150);await tick();assert.equal(host.colors.at(-1),colors.hoverColor);
  pointer.hit=1;t.mock.timers.tick(50);await tick();assert.equal(host.colors.at(-1),colors.idleColor);
 }
 pointer.hit=2;t.mock.timers.tick(300);await tick();assert.equal(host.colors.at(-1),colors.idleColor);
});
test('top edge requires continuous intent, survives missing events, and rejects brief crossings',async t=>{
 const {host,pointer}=setup(t);
 pointer.hit=12;t.mock.timers.tick(50);t.mock.timers.tick(149);await tick();assert.deepEqual(host.colors,[]);
 t.mock.timers.tick(1);await tick();assert.deepEqual(host.colors,[colors.hoverColor]);
 t.mock.timers.tick(1000);await tick();assert.equal(host.colors.length,1);
 pointer.hit=0;t.mock.timers.tick(50);await tick();assert.equal(host.colors.at(-1),colors.idleColor);
 const before=host.colors.length;pointer.hit=12;t.mock.timers.tick(50);t.mock.timers.tick(75);pointer.hit=1;
 t.mock.timers.tick(50);t.mock.timers.tick(500);await tick();assert.equal(host.colors.length,before);
});
test('focus, fullscreen and visibility changes suppress sampling and restore muted borders',async t=>{
 const {host,pointer}=setup(t);
 pointer.hit=12;t.mock.timers.tick(50);t.mock.timers.tick(150);await tick();assert.equal(host.colors.at(-1),colors.hoverColor);
 host.focused=false;host.emit('blur');await tick();assert.equal(host.colors.at(-1),colors.idleColor);
 const reads=pointer.reads;t.mock.timers.tick(1000);assert.equal(pointer.reads,reads);
 host.focused=true;host.emit('focus');t.mock.timers.tick(150);await tick();assert.equal(host.colors.at(-1),colors.hoverColor);
 host.fullscreen=true;host.emit('enter-full-screen');await tick();assert.equal(host.colors.at(-1),colors.idleColor);
 host.fullscreen=false;host.emit('leave-full-screen');t.mock.timers.tick(150);await tick();assert.equal(host.colors.at(-1),colors.hoverColor);
 host.visible=false;host.emit('hide');await tick();assert.equal(host.colors.at(-1),colors.idleColor);
});
test('disposal cancels confirmation timers, stops queries and preserves cursor hooks',async t=>{
 const {host,pointer,border}=setup(t);const hooks=[...host.hooks];
 pointer.hit=12;t.mock.timers.tick(50);const reads=pointer.reads;
 host.destroyed=true;host.emit('closed');t.mock.timers.tick(1000);await tick();
 assert.equal(pointer.reads,reads);assert.deepEqual(host.colors,[]);assert.deepEqual([...host.hooks],hooks);border.dispose();
});

test('confirmed resize latches immediately despite pointer drift and clears on resize end',async t=>{
 const {host,pointer}=setup(t);
 pointer.hit=12;t.mock.timers.tick(50);t.mock.timers.tick(100);await tick();assert.deepEqual(host.colors,[]);
 host.hooks.get(0x214)();assert.deepEqual(host.colors,[colors.hoverColor]);
 const reads=pointer.reads;pointer.hit=0;t.mock.timers.tick(2000);await tick();
 assert.equal(pointer.reads,reads);assert.deepEqual(host.colors,[colors.hoverColor]);
 host.hooks.get(0x232)();await tick();assert.equal(host.colors.at(-1),colors.idleColor);
});
test('resize release keeps an edge highlighted, while focus loss and disposal clear the latch',async t=>{
 const {host,pointer,border}=setup(t);
 pointer.hit=12;host.hooks.get(0x214)();assert.equal(host.colors.at(-1),colors.hoverColor);
 host.hooks.get(0x232)();await tick();assert.equal(host.colors.length,1);
 host.hooks.get(0x214)();host.focused=false;host.emit('blur');await tick();assert.equal(host.colors.at(-1),colors.idleColor);
 host.hooks.get(0x232)();await tick();assert.equal(host.colors.at(-1),colors.idleColor);
 host.focused=true;host.emit('focus');host.hooks.get(0x214)();assert.equal(host.colors.at(-1),colors.hoverColor);
 border.dispose();assert.equal(host.colors.at(-1),colors.idleColor);
 assert.equal(host.hooks.has(0x214),false);assert.equal(host.hooks.has(0x232),false);
 assert.equal(host.hooks.has(0x20),true);assert.equal(host.hooks.has(0x200),true);
});
