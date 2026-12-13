import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const src=html.slice(html.indexOf('const slug = "jouzuni_kakerukana";'),html.indexOf('const playStarts = createPlayStartHandoff'));
const expose=vm.runInNewContext(src+'\ncreatePlayStartHandoff');
const prefix='jouzuni_kakerukana:play-start-handoff:v1:';
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
const at=Date.parse('2026-12-09T14:59:59Z');
const raw=i=>JSON.stringify({startedAt:at+i,legacyAttempted:false});
function fixture(write,arr=[[prefix+a,raw(0)],[prefix+b,raw(1)]]){
 const rows=new Map(arr),events=[],timers=[];let clock=at,loads=0;
 const win={navigator:{onLine:true},localStorage:{get length(){return rows.size;},key:i=>[...rows.keys()][i]??null,
  getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)},
  addEventListener(){},dispatchEvent:e=>events.push(e),setTimeout:(_f,d)=>{timers.push(d);return 1;},clearTimeout(){}};
 const handoff=expose(win,{enabled:true,now:()=>clock,load:async()=>{loads++;return {PLAY_START_DURABLE_HANDOFF:1,recordPlayStart:write};}});
 return {rows,handoff,timers,move:ms=>{clock=at+ms;},loads:()=>loads};
}
for(const throws of [false,true])test('a '+(throws?'throw':'negative receipt')+' cannot stop the following start',async()=>{
 const calls=[];
 const f=fixture(async (slug,p)=>{
   calls.push([slug,p.id,p.startedAt]);
   if(p.id===a){if(throws)throw Error('deferred');return false;}
   return true;
 });
 await f.handoff.flush();
 assert.deepEqual(calls,[['jouzuni_kakerukana',a,at],['jouzuni_kakerukana',b,at+1]]);
 assert.equal(f.rows.get(prefix+a),raw(0));
 assert.equal(f.rows.has(prefix+b),false);
});
test('a concurrent different value is not deleted after handing off the earlier receipt',async()=>{
 let release, entered;
 const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 const f=fixture(async()=>{entered();await gate;return true;},[[prefix+a,raw(0)]]);
 await started;
 f.rows.set(prefix+a,raw(12));
 release();
 await f.handoff.flush();
 assert.equal(f.rows.get(prefix+a),raw(12));
});

test('a valid module is reused across retrying one deferred start',async()=>{
 let accepted=false;
 const f=fixture(async()=>accepted,[[prefix+a,raw(0)]]);
 await f.handoff.flush();
 assert.ok(f.rows.has(prefix+a));
 accepted=true;
 f.move(40000);
 await f.handoff.flush();
 assert.equal(f.rows.has(prefix+a),false);
 assert.equal(f.loads(),1);
});

test('a synchronous storage denial falls back to the durable receiver with the same ID and time',async()=>{
 const offered=[];
 const receiver=async()=>false;
 receiver.durable=async (slug,data)=>{offered.push([slug,data.id,data.startedAt]);return true;};
 const f=fixture(receiver,[[prefix+a,raw(0)]]);
 await f.handoff.flush();
 assert.deepEqual(offered,[['jouzuni_kakerukana',a,at]]);
 assert.equal(f.rows.has(prefix+a),false);
});

test('an unreadable saved start is kept while an independent valid start is adopted',async()=>{
 const calls=[];
 const f=fixture(async (_slug,data)=>{calls.push(data.id);return true;},[[prefix+a,'{unfinished'],[prefix+b,raw(1)]]);
 await f.handoff.flush();
 assert.deepEqual(calls,[b]);
 assert.equal(f.rows.get(prefix+a),'{unfinished');
 assert.equal(f.rows.has(prefix+b),false);
});

for(const kind of ['timer','pagehide','indexeddb request in flight'])test('local save recovers while offline: '+kind,()=>{
 const rows=new Map(),callbacks=new Map(),listeners=new Map();let writable=false,k=0,loads=0,current=at+981;
 const win={navigator:{onLine:false},indexedDB:kind.startsWith('indexeddb')?{open:()=>({})}:undefined,
  get localStorage(){if(!writable)throw Error('temporarily unavailable');return {get length(){return rows.size},key:i=>[...rows.keys()][i],getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v)};},
  addEventListener:(event,fn)=>listeners.set(event,fn),dispatchEvent(){},
  setTimeout(fn){callbacks.set(++k,fn);return k;},clearTimeout:n=>callbacks.delete(n)};
 const queue=expose(win,{enabled:true,now:()=>current,load:async()=>{loads++;throw Error('offline');}});
 queue.record(a);assert.equal(rows.size,0);
 writable=true;current+=2000;
 if(kind==='pagehide')listeners.get('pagehide')();
 else for(const [n,fn] of [...callbacks]){callbacks.delete(n);fn();}
 assert.equal(rows.get(prefix+a),raw(981));assert.equal(callbacks.size,0);assert.equal(loads,0);
});

function drawingWindow(){
  const events={},timers=[],starts=[],ticks=[];
  let width=0,now=100,questions=0;
  const eventHost={addEventListener:(k,f)=>events[k]=f};
  const ctx={window:eventHost,document:{...eventHost,hidden:false},performance:{now:()=>now},
    state:{screen:'countdown',flowRevision:1,chosenName:'A',play:null},
    setTimeout:f=>timers.push(f),showScreen:s=>ctx.state.screen=s,
    resizeGameCanvas:()=>ctx.state.canvasSize=width,loadQuestion:()=>{questions++;ctx.state.drawingLocked=false},
    el:{drawCanvas:{parentElement:{},getBoundingClientRect:()=>({width,height:width})},submitButton:{}},
    rememberPlayerName:()=>{},startGameTimer:()=>ticks.push(now),playStarts:{record:()=>starts.push(now)}};
  const slice=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+1);assert.ok(i>=0&&j>i);return html.slice(i,j)};
  vm.runInNewContext(slice('window.addEventListener("resize"', 'function preventGestureProblems').split('\n')[0]+'\n'+
    slice('const playStarts = createPlayStartHandoff(window);','function startGameTimer()').replace('const playStarts = createPlayStartHandoff(window);',''),ctx);
  return {state:ctx.state,starts,ticks,questions:()=>questions,
    begin:()=>ctx.startGame(),paint:()=>timers.shift()(),emit:k=>events[k]?.(),
    hide:v=>ctx.document.hidden=v,layout:v=>width=v,now:v=>now=v};
}

test('zero-width first question cannot be timed or counted until resize unlocks drawing',()=>{
  const w=drawingWindow();w.begin();w.paint();assert.deepEqual(w.starts,[]);assert.deepEqual(w.ticks,[]);
  assert.equal(w.state.drawingLocked,true);
  w.layout(310);w.now(1500);w.emit('resize');w.emit('resize');w.emit('pageshow');
  assert.deepEqual(w.starts,[1500]);assert.deepEqual(w.ticks,[1500]);assert.equal(w.questions(),1);
  assert.equal(w.state.gameStartTime,1500);assert.equal(w.state.play.name,'A');
  w.now(4300);w.emit('pagehide');w.emit('pageshow');assert.equal(w.state.gameStartTime,1500);
});

test('hidden before first paint stays uncounted until foreground and page return',()=>{
  const w=drawingWindow();w.layout(320);w.begin();w.hide(true);w.paint();
  assert.deepEqual(w.starts,[]);assert.deepEqual(w.ticks,[]);
  w.emit('pagehide');w.hide(false);w.emit('visibilitychange');assert.deepEqual(w.starts,[]);
  w.now(2000);w.emit('pageshow');w.emit('visibilitychange');assert.deepEqual(w.starts,[2000]);
});

test('retire and replay abandon the old pending layout without charging time',()=>{
  const w=drawingWindow();w.begin();w.state.screen='result';w.layout(300);w.emit('resize');
  w.state.flowRevision++;w.state.play=null;w.state.screen='countdown';w.begin();w.paint();
  assert.deepEqual(w.starts,[]);w.now(2700);w.paint();assert.deepEqual(w.starts,[2700]);
  assert.deepEqual(w.ticks,[2700]);assert.equal(w.questions(),1);
});
