import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {desks,units,scenarios,compatibility,demoSignals,suggestions} from '../devices/catalog.js';
import {unitOverview,deviceIndex} from '../devices/inspection.js';
import {bands,classify,compareRuns,observations} from '../trials/analysis.js';
import {experience} from '../desk/service.js';

const north=desks[0];
const south=desks[1];
const wide=desks[2];
const captions=scenarios[0];
const navigation=scenarios[1];
const gestures=scenarios[2];
const iris=units[0];
const drained=units[1];
const sparrow=units[2];
const loop=units[3];
const cobble=units[4];

function fixture(t,path=':memory:') {
  let time=0;
  const model=experience(path,()=>new Date(Date.UTC(2026,11,12,6,0,time++)));
  t.after(()=>model.close());
  return model;
}

function refused(code,fn) {
  assert.throws(fn,error=>{
    assert.equal(error.code,code);
    return true;
  });
}

function operator(model,room) {
  let n=0;
  const run=(kind,fields={})=>model.dispatch(room,kind,room+'-order-'+(++n),
    {revision:model.work(room).revision,...fields});
  return {
    choose:(device,scenario='captions')=>run('choose',{device,scenario}),
    window:(from,through)=>run('window',{from,through}),
    cancel:()=>run('cancel'),
    sign:()=>run('sign'),
    handover:target=>run('handover',{target}),
    accept:(source,device='iris-east')=>run('accept',{source,device}),
    sendBack:(source,device)=>run('return',source?{source,device}:{}),
  };
}

test('catalog distinguishes physical fit, allowed space, charge, and capability',()=>{
  assert.deepEqual(compatibility(north,iris,captions),{ready:true,reasons:[]});
  assert.deepEqual(compatibility(north,drained,captions).reasons,['电量不足以完成体验']);
  assert.deepEqual(compatibility(north,cobble,captions).reasons,['设备缺少任务能力']);
  assert.deepEqual(compatibility(south,iris,navigation).reasons,['场地不支持']);
  assert.deepEqual(compatibility(wide,sparrow,navigation).reasons,['样机佩戴范围不适配']);
  assert.deepEqual(compatibility(south,loop,gestures),{ready:true,reasons:[]});
  assert.deepEqual(compatibility(north,iris,captions,false).reasons,['样机正在另一体验位使用']);
  assert.deepEqual(compatibility(north,loop,captions).reasons,['设备缺少任务能力']);
  assert.deepEqual(compatibility(wide,drained,captions).reasons,['场地不支持','电量不足以完成体验']);
});

test('station suggestions list reasons and do not hide an occupied unit',()=>{
  const free=suggestions(north,captions,new Set());
  assert.equal(free.length,units.length);
  assert.deepEqual(free.filter(row=>row.ready).map(row=>row.id),['iris-east','sparrow']);
  const occupied=suggestions(north,captions,new Set(['iris-east','cobble']));
  assert.deepEqual(occupied.filter(row=>row.ready).map(row=>row.id),['sparrow']);
  const irisView=occupied.find(row=>row.id==='iris-east');
  assert.equal(irisView.firmware,'2.1');
  assert.equal(irisView.charge,68);
  assert.deepEqual(irisView.reasons,['样机正在另一体验位使用']);
  const cobbleView=occupied.find(row=>row.id==='cobble');
  assert.deepEqual(cobbleView.reasons,['设备缺少任务能力','样机正在另一体验位使用']);
  assert.equal(free.find(row=>row.id==='iris-east').ready,true);
});

test('synthetic clock and identities align signals without erasing device lag',()=>{
  const first=demoSignals(captions,iris);
  const second=demoSignals(captions,sparrow);
  assert.deepEqual(first.map(row=>row.id),second.map(row=>row.id));
  assert.deepEqual(first.map(row=>row.second),[2,5,8,12,17,21]);
  assert.deepEqual(first.map(row=>row.registered),second.map(row=>row.registered));
  for (let i=0;i<first.length;i++) {
    assert.equal(second[i].response-first[i].response,128);
    assert.equal(first[i].quality-second[i].quality,5);
  }
  assert.equal(demoSignals(navigation,iris).at(-1).second,17);
  assert.equal(demoSignals(gestures,loop)[0].response,135);
});

test('class assignment handles inclusive thresholds and prioritizes missed events',()=>{
  const exactly={registered:true,quality:75,response:850};
  assert.equal(classify(exactly,captions),'valid');
  assert.equal(classify({...exactly,quality:74},captions),'quality');
  assert.equal(classify({...exactly,response:851},captions),'late');
  assert.equal(classify({...exactly,registered:false},captions),'missed');
  assert.equal(classify({registered:false,quality:0,response:999},captions),'missed');
  assert.equal(classify({registered:true,quality:0,response:999},captions),'quality');
  assert.equal(classify({registered:true,quality:80,response:621},navigation),'late');
});

test('sample windows are half-open and statistics ignore rejected records',()=>{
  const entire=observations(captions,iris,{from:0,through:24});
  const segment=observations(captions,iris,{from:5,through:17});
  const empty=observations(captions,iris,{from:22,through:24});
  assert.equal(entire.coverage,100);
  assert.equal(entire.successRate,66.7);
  assert.equal(entire.medianLatency,530);
  assert.equal(entire.minQuality,79);
  assert.equal(entire.sufficient,true);
  assert.deepEqual(entire.counts,{valid:4,missed:1,quality:1,late:0});
  assert.deepEqual(segment.included.map(row=>row.second),[5,8,12]);
  assert.equal(segment.coverage,50);
  assert.equal(segment.sufficient,false);
  assert.equal(segment.medianLatency,620);
  assert.equal(empty.sufficient,false);
  assert.equal(empty.considered,0);
  assert.equal(empty.successRate,null);
  assert.equal(empty.minQuality,null);
  assert.equal(empty.medianLatency,null);
});

test('timeline bands include quiet intervals with no samples and retain exact boundaries',()=>{
  const result=observations(captions,iris,{from:7,through:22});
  const byTime=bands(captions,result);
  assert.deepEqual(byTime.map(row=>[row.from,row.through]),[[7,8],[8,16],[16,22]]);
  assert.deepEqual(byTime.map(row=>row.considered),[0,2,2]);
  assert.deepEqual(byTime.map(row=>row.valid),[0,2,1]);
  assert.deepEqual(byTime.map(row=>row.medianLatency),[null,620,540]);
  assert.equal(byTime.reduce((total,row)=>total+row.considered,0),result.considered);
  assert.equal(byTime.reduce((total,row)=>total+row.valid,0),result.counts.valid);
});

test('inspection distinguishes physical compatibility from actual room occupancy',()=>{
  const before=unitOverview([]);
  const free=before.find(row=>row.id==='iris-east');
  assert.deepEqual(free.counters,{supported:4,total:6,available:4});
  assert.equal(free.holder,null);
  const after=unitOverview([{id:'north',state:'held',device:'iris-east'}]);
  const borrowed=after.find(row=>row.id==='iris-east');
  assert.deepEqual(borrowed.holder,{id:'north',name:north.title});
  assert.deepEqual(borrowed.counters,{supported:4,total:6,available:2});
  const check=borrowed.stations.find(row=>row.id==='south').checks.find(row=>row.id==='captions');
  assert.equal(check.support,true);
  assert.equal(check.available,false);
  assert.deepEqual(check.reasons,[]);
  assert.deepEqual(deviceIndex(after,'held').map(row=>row.id),['iris-east']);
  assert.equal(deviceIndex(after,'ready').some(row=>row.id==='iris-east'),false);
  assert.equal(deviceIndex(after,'all').some(row=>row.stations),false);
  assert.equal(deviceIndex(after,'invalid'),null);
});

test('workspace summaries avoid evidence payload until requested',t=>{
  const model=fixture(t);
  assert.deepEqual(model.rooms().map(row=>row.state),['idle','idle','idle']);
  assert.equal(model.rooms().some(row=>Object.hasOwn(row,'scenarios')),false);
  assert.equal(model.rooms().some(row=>Object.hasOwn(row,'window')),false);
  const choices=model.work('south').scenarios;
  assert.deepEqual(choices.map(row=>[row.id,row.supported]),
    [['captions',true],['navigation',false],['gestures',true]]);
  assert.equal(model.work('north').window,null);
  assert.deepEqual(model.timeline('north'),[]);
  assert.deepEqual(model.records(),[]);
  assert.equal(model.inventory('all').length,5);
  refused('filter',()=>model.inventory('bad'));
  refused('unit',()=>model.inspect('bad'));
  refused('desk',()=>model.work('bad'));
});

test('incompatible replacement does not release currently held unit',t=>{
  const model=fixture(t);
  const first=operator(model,'north');
  first.choose('iris-east');
  const original=model.work('north');
  refused('compatibility',()=>first.choose('iris-west'));
  refused('compatibility',()=>first.choose('sparrow','gestures'));
  refused('unit',()=>first.choose('unknown'));
  refused('scenario',()=>first.choose('iris-east','unknown'));
  assert.deepEqual(model.work('north'),original);
  assert.equal(model.timeline('north').length,1);
  assert.equal(model.inspect('iris-east').holder.id,'north');
  assert.equal(model.devices('south','captions').find(row=>row.id==='iris-east').ready,false);
});

test('selection replacement releases old unit and resets range under one revision',t=>{
  const model=fixture(t);
  const first=operator(model,'south');
  first.choose('iris-east');
  first.window(1,19);
  assert.deepEqual(model.work('south').window,{from:1,through:19});
  first.choose('loop','gestures');
  const work=model.work('south');
  assert.equal(work.revision,3);
  assert.equal(work.device,'loop');
  assert.equal(work.scenario,'gestures');
  assert.deepEqual(work.window,{from:0,through:22});
  assert.equal(model.inspect('iris-east').holder,null);
  assert.equal(model.inspect('loop').holder.id,'south');
  assert.equal(model.timeline('south').at(-1).old,'iris-east');
  assert.equal(model.timeline('south').at(-1).device,'loop');
});

test('releasing a unit lets another station reserve it without a fabricated record',t=>{
  const model=fixture(t);
  const first=operator(model,'north');
  const next=operator(model,'south');
  first.choose('iris-east');
  refused('compatibility',()=>next.choose('iris-east'));
  assert.equal(model.work('south').revision,0);
  assert.equal(model.timeline('south').length,0);
  const cancelled=first.cancel();
  assert.equal(cancelled.revision,2);
  assert.equal(cancelled.state,'idle');
  assert.equal(cancelled.record,null);
  assert.equal(model.work('north').device,null);
  assert.equal(model.work('north').window,null);
  next.choose('iris-east');
  assert.equal(model.inspect('iris-east').holder.id,'south');
  assert.equal(model.records().length,0);
  refused('idle',()=>first.cancel());
});

test('preview leaves current evidence unchanged and rejects invalid ranges',t=>{
  const model=fixture(t);
  const op=operator(model,'north');
  refused('idle',()=>model.sample('north',{from:0,through:5}));
  refused('idle',()=>op.window(0,5));
  op.choose('iris-east');
  const before=model.work('north');
  const ranges=[
    {from:-1,through:7},
    {from:4,through:4},
    {from:7,through:4},
    {from:1.1,through:16},
    {from:0,through:25},
    {from:'0',through:24},
    {through:9},
  ];
  for (const input of ranges) {
    refused('window',()=>model.sample('north',input));
    refused('window',()=>op.window(input.from,input.through));
  }
  assert.equal(model.sample('north',{from:0,through:5}).considered,1);
  assert.equal(model.sample('north',{from:0,through:24}).sufficient,true);
  assert.deepEqual(model.work('north'),before);
  assert.equal(model.timeline('north').length,1);
});

test('short sample cannot be signed and does not release unit',t=>{
  const model=fixture(t);
  const op=operator(model,'north');
  op.choose('iris-east');
  op.window(1,5);
  const failed=model.work('north');
  assert.equal(model.sample('north',{from:1,through:5}).sufficient,false);
  refused('insufficient',()=>op.sign());
  assert.deepEqual(model.work('north'),failed);
  assert.equal(model.inspect('iris-east').holder.id,'north');
  assert.deepEqual(model.records(),[]);
  op.window(0,24);
  const signed=op.sign();
  assert.equal(signed.record,'north-4');
  assert.equal(model.inspect('iris-east').holder,null);
  assert.equal(model.work('north').lastCode,signed.record);
  assert.equal(model.timeline('north').length,4);
});

test('signing captures unit identity and prior record survives new uses',t=>{
  const model=fixture(t);
  const op=operator(model,'north');
  op.choose('iris-east');
  const signed=op.sign();
  const first=model.signed(signed.record);
  assert.equal(first.code,'north-2');
  assert.equal(first.firmware,'2.1');
  assert.equal(first.serial,'I-201');
  assert.equal(first.at,'2026-12-12T06:00:01.000Z');
  assert.deepEqual(first.window,{from:0,through:24});
  assert.equal(first.summary.included.length,6);
  assert.equal(first.summary.bands.length,3);
  const printed=model.printable(first.code);
  assert.ok(printed.includes('序列号 I-201'));
  assert.ok(printed.includes('采样范围 0 至 24 秒'));
  assert.ok(printed.includes('S4\t12\t720\t81\tvalid'));
  op.choose('sparrow','navigation');
  const later=op.sign();
  assert.equal(later.record,'north-4');
  assert.equal(model.signed(later.record).scenario,'navigation');
  assert.deepEqual(model.signed(first.code),first);
  assert.equal(model.printable(first.code),printed);
  assert.equal(model.records()[0].code,first.code);
  assert.equal(Object.hasOwn(model.records()[0],'summary'),false);
  refused('record',()=>model.signed('north-1'));
});

test('same task and window supports sample-by-sample comparison in either direction',t=>{
  const model=fixture(t);
  const left=operator(model,'north');
  const right=operator(model,'south');
  left.choose('iris-east');
  right.choose('sparrow');
  const a=left.sign().record;
  const b=right.sign().record;
  const result=model.comparison(a,b);
  assert.equal(result.comparable,true);
  assert.equal(result.outcome,'left');
  assert.equal(result.common,6);
  assert.equal(result.numberOfSharedSuccesses,3);
  assert.deepEqual(result.rates,{left:66.7,right:50});
  assert.deepEqual(result.latency,{left:530,right:648});
  assert.equal(result.rows[0].lagDifference,128);
  assert.equal(result.rows[1].lagDifference,null);
  assert.equal(result.rows[5].right,'quality');
  const reverse=model.comparison(b,a);
  assert.equal(reverse.outcome,'right');
  assert.equal(reverse.rows[0].lagDifference,-128);
});

test('comparison requires identical windows and task; separate equivalent runs can tie',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  const south=operator(model,'south');
  north.choose('iris-east');
  const original=north.sign().record;
  south.choose('iris-east');
  south.window(1,24);
  const altered=south.sign().record;
  north.choose('iris-east','navigation');
  const other=north.sign().record;
  north.choose('iris-east');
  const repeated=north.sign().record;
  assert.equal(model.comparison(original,altered).comparable,false);
  assert.equal(model.comparison(original,other).comparable,false);
  assert.equal(model.comparison(original,repeated).outcome,'tie');
  refused('same_record',()=>model.comparison(original,original));
  refused('record',()=>model.comparison(original,'south-1'));
});

test('insufficient evidence never receives a winner in lower-level diagnostic comparison',()=>{
  const window={from:0,through:9};
  const sample=device=>({scenario:'captions',window,summary:observations(captions,device,window)});
  const result=compareRuns(sample(iris),sample(sparrow));
  assert.equal(result.comparable,true);
  assert.equal(result.common,3);
  assert.equal(result.outcome,'insufficient');
  assert.equal(result.numberOfSharedSuccesses,2);
});

test('old receipts replay after a newer operation but different signatures fail',t=>{
  const model=fixture(t);
  const original={device:'iris-east',scenario:'captions',revision:0};
  const begin=model.dispatch('north','choose','same-order',original);
  const stop=model.dispatch('north','cancel','other-order',{revision:1});
  const repeated=model.dispatch('north','choose','same-order',{revision:0,scenario:'captions',device:'iris-east'});
  assert.deepEqual(repeated,{...begin,reused:true});
  assert.equal(stop.revision,2);
  assert.equal(model.work('north').state,'idle');
  assert.equal(model.timeline('north').length,2);
  refused('different_order',()=>model.dispatch('north','choose','same-order',{...original,device:'sparrow'}));
  refused('different_order',()=>model.dispatch('south','choose','same-order',original));
  refused('stale',()=>model.dispatch('north','choose','fresh-order',original));
  assert.equal(model.work('north').revision,2);
  assert.equal(model.inspect('iris-east').holder,null);
});

test('revision checks and receipt survive a reopen on the native SQLite database',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bench-reopen-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const path=join(directory,'bench.sqlite');
  const first=experience(path);
  const input={device:'iris-east',scenario:'captions',revision:0};
  const begin=first.dispatch('north','choose','persist-choose',input);
  const original=first.work('north');
  first.close();

  const second=experience(path);
  try {
    assert.deepEqual(second.work('north'),original);
    assert.deepEqual(second.dispatch('north','choose','persist-choose',input),{...begin,reused:true});
    refused('stale',()=>second.dispatch('north','sign','persist-sign',{revision:0}));
    assert.equal(second.records().length,0);
    const signed=second.dispatch('north','sign','persist-sign',{revision:1});
    assert.equal(signed.record,'north-2');
    assert.equal(second.timeline('north').length,2);
  } finally {second.close();}

  const last=fixture(t,path);
  assert.equal(last.work('north').state,'idle');
  assert.equal(last.signed('north-2').summary.counts.valid,4);
  assert.equal(last.inspect('iris-east').holder,null);
  assert.equal(last.dispatch('north','sign','persist-sign',{revision:1}).record,'north-2');
  assert.equal(last.records().length,1);
});

test('in-transit handover locks the unit at every counter until the new desk accepts',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  const south=operator(model,'south');
  const wide=operator(model,'wide');
  north.choose('iris-east');
  north.window(1,19);
  const handed=north.handover('south');
  assert.equal(handed.state,'handover');
  const transit=model.work('north');
  assert.equal(transit.target,'south');
  assert.equal(transit.device,'iris-east');
  assert.deepEqual(transit.window,{from:1,through:19});
  assert.equal(model.rooms().find(row=>row.id==='north').handover.target,'south');

  refused('compatibility',()=>south.choose('iris-east'));
  refused('compatibility',()=>wide.choose('iris-east'));
  refused('transit',()=>north.choose('sparrow'));
  refused('transit',()=>north.window(0,24));
  refused('transit',()=>north.cancel());
  refused('transit',()=>north.sign());
  refused('transit',()=>model.sample('north',{from:0,through:5}));
  for (const id of ['north','south','wide'])
    assert.equal(model.devices(id,'captions').find(row=>row.id==='iris-east').ready,id==='north');

  const view=model.inspect('iris-east');
  assert.deepEqual(view.holder,{id:'north',name:'北窗体验位',target:{id:'south',name:'南桌体验位'}});
  assert.equal(view.counters.available,0);
  assert.ok(view.stations.every(desk=>desk.checks.every(check=>!check.available)));
  assert.deepEqual(model.inventory('held').map(row=>row.id),['iris-east']);
  assert.equal(model.inventory('ready').some(row=>row.id==='iris-east'),false);

  const receipt=south.accept('north');
  assert.equal(receipt.state,'idle');
  assert.deepEqual(receipt.peers,[{id:'north',state:'idle',revision:4}]);
  assert.equal(model.work('north').state,'idle');
  assert.equal(model.work('north').device,null);
  assert.equal(model.work('south').state,'idle');
  assert.equal(model.inspect('iris-east').holder,null);
  assert.equal(model.inspect('iris-east').counters.available,4);

  const next=model.devices('south','captions').find(row=>row.id==='iris-east');
  assert.equal(next.ready,true);
  south.choose('iris-east');
  assert.equal(model.inspect('iris-east').holder.id,'south');
  assert.deepEqual(model.timeline('north').map(row=>row.kind),['choose','window','handover','accept']);
  assert.deepEqual(model.timeline('south').map(row=>row.kind),['accept','choose']);
  assert.equal(model.timeline('north').at(-1).target,'south');
  assert.equal(model.timeline('south')[0].source,'north');
  assert.equal(model.timeline('south')[0].unit,'iris-east');
});

test('resubmitting the acceptance retrieves the original receipt',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  north.choose('iris-east');
  north.handover('south');
  const input={source:'north',device:'iris-east',revision:model.work('south').revision};
  const first=model.dispatch('south','accept','accept-once',input);
  assert.equal(first.reused,false);
  assert.deepEqual(first.peers,[{id:'north',state:'idle',revision:3}]);
  const replay=model.dispatch('south','accept','accept-once',input);
  assert.deepEqual(replay,{...first,reused:true});
  refused('different_order',()=>model.dispatch('south','accept','accept-once',{...input,device:'sparrow'}));
  assert.equal(model.work('south').revision,1);
  assert.equal(model.work('north').revision,3);
  assert.equal(model.inspect('iris-east').holder,null);
});

test('failed reception returns the unit to the original counter with the trial intact',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  const south=operator(model,'south');
  north.choose('iris-east');
  north.window(1,19);
  north.handover('south');
  south.choose('sparrow');
  refused('busy',()=>south.accept('north'));
  const returned=south.sendBack('north','iris-east');
  assert.equal(returned.state,'held');
  assert.deepEqual(returned.peers,[{id:'north',state:'held',revision:4}]);
  const work=model.work('north');
  assert.equal(work.state,'held');
  assert.equal(work.device,'iris-east');
  assert.deepEqual(work.window,{from:1,through:19});
  assert.equal(model.inspect('iris-east').holder.id,'north');
  assert.equal(model.inspect('iris-east').holder.target,undefined);
  assert.equal(model.devices('south','captions').find(row=>row.id==='iris-east').ready,false);
  assert.equal(model.devices('north','captions').find(row=>row.id==='iris-east').ready,true);

  north.window(0,24);
  const signed=north.sign();
  assert.equal(signed.record,'north-6');
  assert.equal(model.signed('north-6').desk,'north');
  assert.deepEqual(model.timeline('north').map(row=>row.kind),
    ['choose','window','handover','return','window','sign']);
  assert.deepEqual(model.timeline('south').map(row=>row.kind),['choose','return']);
  assert.equal(model.timeline('south').at(-1).source,'north');
});

test('the original counter can recall an in-transit handover',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  north.choose('iris-east');
  north.handover('south');
  const recalled=north.sendBack();
  assert.equal(recalled.state,'held');
  assert.equal(model.work('north').device,'iris-east');
  assert.equal(model.inspect('iris-east').holder.id,'north');
  assert.deepEqual(model.timeline('north').map(row=>row.kind),['choose','handover','return']);
  refused('path',()=>north.sendBack());
  refused('path',()=>operator(model,'south').sendBack());
});

test('both counters can register and receive a handover in either direction',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  const south=operator(model,'south');
  south.choose('sparrow','gestures');
  south.handover('north');
  assert.equal(model.work('south').state,'handover');
  assert.equal(model.inspect('sparrow').holder.target.id,'north');
  refused('compatibility',()=>north.choose('sparrow','gestures'));
  const receipt=north.accept('south','sparrow');
  assert.equal(receipt.state,'idle');
  assert.deepEqual(receipt.peers,[{id:'south',state:'idle',revision:3}]);
  assert.equal(model.inspect('sparrow').holder,null);
  assert.equal(model.devices('north','gestures').find(row=>row.id==='sparrow').ready,false);
  assert.equal(model.devices('south','gestures').find(row=>row.id==='sparrow').ready,true);
  south.choose('sparrow','gestures');
  assert.equal(model.inspect('sparrow').holder.id,'south');
  assert.deepEqual(model.timeline('south').map(row=>row.kind),['choose','handover','accept','choose']);
  assert.deepEqual(model.timeline('north').map(row=>row.kind),['accept']);
});

test('handover paths are validated and only the registered path can proceed',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  const south=operator(model,'south');
  const wide=operator(model,'wide');
  refused('idle',()=>north.handover('south'));
  north.choose('iris-east');
  refused('target',()=>north.handover('north'));
  refused('desk',()=>north.handover('absent'));
  north.handover('south');
  refused('transit',()=>north.handover('wide'));
  refused('path',()=>wide.accept('north','iris-east'));
  refused('path',()=>wide.sendBack('north','iris-east'));
  refused('path',()=>south.accept('north','sparrow'));
  refused('unit',()=>south.accept('north','unknown'));
  refused('desk',()=>south.accept('absent','iris-east'));
  south.accept('north','iris-east');
  refused('path',()=>south.accept('north','iris-east'));
  assert.equal(model.inspect('iris-east').holder,null);
});

test('signed reports and timelines still distinguish experience and return locations',t=>{
  const model=fixture(t);
  const north=operator(model,'north');
  const south=operator(model,'south');
  north.choose('iris-east');
  const signed=north.sign();
  assert.equal(model.signed(signed.record).desk,'north');
  north.choose('iris-east');
  north.handover('south');
  south.accept('north','iris-east');
  assert.equal(model.signed(signed.record).desk,'north');
  assert.equal(model.signed(signed.record).summary.counts.valid,4);
  assert.deepEqual(model.timeline('north').map(row=>row.kind),
    ['choose','sign','choose','handover','accept']);
  assert.deepEqual(model.timeline('south').map(row=>row.kind),['accept']);
  assert.equal(model.timeline('south')[0].source,'north');
  assert.equal(model.timeline('north').at(-1).target,'south');
});

test('in-transit handover survives a reopen and settles on the registered path',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'bench-handover-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const path=join(directory,'bench.sqlite');
  const first=experience(path);
  first.dispatch('north','choose','h-choose',{device:'iris-east',scenario:'captions',revision:0});
  first.dispatch('north','handover','h-handover',{target:'south',revision:1});
  first.close();

  const second=experience(path);
  try {
    assert.equal(second.work('north').state,'handover');
    assert.equal(second.inspect('iris-east').holder.target.id,'south');
    const blocked=second.dispatch.bind(second);
    assert.throws(()=>blocked('south','choose','h-blocked',{device:'iris-east',scenario:'captions',revision:0}),
      error=>error.code==='compatibility');
    const receipt=second.dispatch('south','accept','h-accept',{source:'north',device:'iris-east',revision:0});
    assert.deepEqual(receipt.peers,[{id:'north',state:'idle',revision:3}]);
  } finally {second.close();}

  const last=fixture(t,path);
  assert.equal(last.work('north').state,'idle');
  assert.equal(last.inspect('iris-east').holder,null);
  const replay=last.dispatch('south','accept','h-accept',{source:'north',device:'iris-east',revision:0});
  assert.equal(replay.reused,true);
  assert.equal(replay.peers[0].state,'idle');
});
