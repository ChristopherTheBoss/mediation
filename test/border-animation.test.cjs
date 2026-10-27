const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createBorderAnimator}=require('../src/border-animation.cjs');
function setup(t){
 t.mock.timers.enable({apis:['setTimeout','Date']});
 const host={colors:[],destroyed:false,isDestroyed(){return this.destroyed;},setAccentColor(color){this.colors.push(color);}};
 const animator=createBorderAnimator(host,{idleColor:'#202020',hoverColor:'#a0a0a0'},{now:()=>Date.now()});
 t.after(()=>animator.dispose());return {host,animator};
}
test('border interpolates between colors and finishes both 250ms transitions',t=>{
 const {host,animator}=setup(t);
 animator.setHighlighted(true);t.mock.timers.tick(100);
 const mid=host.colors.at(-1);assert.notEqual(mid,'#202020');assert.notEqual(mid,'#a0a0a0');
 t.mock.timers.tick(150);assert.equal(host.colors.at(-1),'#a0a0a0');
 animator.setHighlighted(false);t.mock.timers.tick(100);
 assert.notEqual(host.colors.at(-1),'#202020');assert.notEqual(host.colors.at(-1),'#a0a0a0');
 t.mock.timers.tick(150);assert.equal(host.colors.at(-1),'#202020');
});
test('reversing a fade starts at the currently displayed color without a jump',t=>{
 const {host,animator}=setup(t);
 animator.setHighlighted(true);t.mock.timers.tick(100);
 const mid=host.colors.at(-1),count=host.colors.length;
 animator.setHighlighted(false);assert.equal(host.colors.length,count);
 t.mock.timers.tick(50);assert.ok(parseInt(host.colors.at(-1).slice(1),16)<parseInt(mid.slice(1),16));
 t.mock.timers.tick(200);assert.equal(host.colors.at(-1),'#202020');
});
test('native resize messages can advance the fade and disposal cancels all future writes',t=>{
 const {host,animator}=setup(t);
 animator.setHighlighted(true);t.mock.timers.tick(80);animator.advance();
 assert.notEqual(host.colors.at(-1),'#a0a0a0');
 animator.dispose();assert.equal(host.colors.at(-1),'#202020');
 const count=host.colors.length;t.mock.timers.tick(1000);assert.equal(host.colors.length,count);
});
