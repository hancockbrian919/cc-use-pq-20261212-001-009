import {availableScenarios,desks,suggestions} from '../devices/catalog.js';
import {adjust,attempt,choose,ensure,handover,requireDesk,requireHeld,requireScenario,requireUnit,versionIs} from '../trials/rules.js';
import {compare,indexRecord,print,sign} from '../trials/records.js';
import {bands} from '../trials/analysis.js';
import {openStore} from './store.js';
import {deviceIndex,unitOverview} from '../devices/inspection.js';

function clear(trial) {
  const {target,...rest}=trial;
  return {...rest,state:'idle',scenario:null,device:null,window:null};
}

function restore(trial) {
  const {target,...rest}=trial;
  return {...rest,state:'held'};
}

export function experience(path,clock=()=>new Date()) {
  const store=openStore(path);
  const occupied=except=>new Set(store.all().filter(row=>
    (row.state==='held'||row.state==='handover')&&row.id!==except).map(row=>row.device));

  function rooms() {
    return store.all().map(({id,state,revision,lastCode,device,target})=>{
      const desk=requireDesk(id);
      return {id,title:desk.title,state,revision,lastCode,
        ...(state==='handover'?{handover:{device,target}}:{})};
    });
  }
  function work(id) {
    const {history,...row}=store.group(id);
    const desk=requireDesk(id);
    const incoming=store.all()
      .filter(entry=>entry.state==='handover'&&entry.target===id)
      .map(entry=>({source:entry.id,sourceTitle:requireDesk(entry.id).title,
        device:entry.device,deviceTitle:requireUnit(entry.device).title}));
    return {...row,desk:desk.title,scenarios:availableScenarios(desk),incoming,
      counters:desks.filter(other=>other.id!==id).map(other=>({id:other.id,title:other.title}))};
  }
  function devices(id,scenario) {
    return suggestions(requireDesk(id),requireScenario(scenario),occupied(id));
  }
  function sample(id,input) {
    const row=store.group(id);
    const result = attempt(row,input);
    return {...result,bands:bands(requireScenario(row.scenario),result),revision:row.revision};
  }
  function transit(trial,input,read) {
    const source=requireDesk(input.source);
    ensure(source.id!==trial.id,409,'path','交接路径须来自另一体验位');
    const unit=requireUnit(input.device);
    const origin=read(source.id);
    ensure(origin.state==='handover'&&origin.target===trial.id&&origin.device===unit.id,
      409,'path','没有该样机正在受理的交接');
    return {origin,source,unit};
  }
  function receive(trial,input,read,at) {
    ensure(trial.state==='idle',409,'busy','本柜台正忙，没法接收交接');
    const {origin,source,unit}=transit(trial,input,read);
    const settled={...clear(origin),history:[...origin.history,
      {kind:'accept',at,old:origin.device,device:null,record:null,target:trial.id}],
      revision:origin.revision+1};
    const next={...trial,history:[...trial.history,
      {kind:'accept',at,old:trial.device,device:trial.device,record:null,source:source.id,unit:unit.id}],
      revision:trial.revision+1};
    return {next,peers:[{id:source.id,next:settled}]};
  }
  function sendBack(trial,input,read,at) {
    if (input.source===undefined||input.source===trial.id) {
      ensure(trial.state==='handover',409,'path','没有在途交接可退回');
      const restored=restore(trial);
      return {next:{...restored,history:[...trial.history,
        {kind:'return',at,old:trial.device,device:trial.device,record:null,target:trial.target}],
        revision:trial.revision+1}};
    }
    const {origin,source,unit}=transit(trial,input,read);
    const restored=restore(origin);
    const peer={...restored,history:[...origin.history,
      {kind:'return',at,old:origin.device,device:origin.device,record:null,target:origin.target}],
      revision:origin.revision+1};
    const next={...trial,history:[...trial.history,
      {kind:'return',at,old:trial.device,device:trial.device,record:null,source:source.id,unit:unit.id}],
      revision:trial.revision+1};
    return {next,peers:[{id:source.id,next:peer}]};
  }
  function dispatch(id,kind,key,input) {
    return store.mutate(id,kind,key,input,(trial,read)=>{
      versionIs(trial,input.revision);
      const at=clock().toISOString();
      if (kind==='accept') return receive(trial,input,read,at);
      if (kind==='return') return sendBack(trial,input,read,at);
      let next;
      let document;
      let extra;
      if (kind==='choose') next=choose(trial,input,occupied(id));
      else if (kind==='window') next=adjust(trial,input);
      else if (kind==='cancel') {
        requireHeld(trial);
        next=clear(trial);
      } else if (kind==='handover') {
        next=handover(trial,input);
        extra={target:next.target};
      } else {
        ensure(kind==='sign',404,'action','没有该办理动作');
        document=sign(trial,id+'-'+(trial.revision+1),at);
        next={...clear(trial),lastCode:document.code};
      }
      const history=[...trial.history,{kind,at,old:trial.device,device:next.device,record:document?.code??null,...extra}];
      return {next:{...next,history,revision:trial.revision+1},document};
    });
  }
  function inventory(filter) {
    const result = deviceIndex(unitOverview(store.all()), filter);
    ensure(result, 422, 'filter', '请选择有效的样机状态。');
    return result;
  }
  function inspect(id) {
    requireUnit(id);
    return unitOverview(store.all()).find(row => row.id === id);
  }
  return {
    rooms,work,devices,sample,dispatch,inventory,inspect,
    timeline:id=>store.group(id).history,
    signed:store.signed,
    records:()=>store.records().map(indexRecord),
    comparison:(first,second)=>compare(store.signed(first),store.signed(second)),
    printable:code=>print(store.signed(code)),
    close:store.close,
  };
}
