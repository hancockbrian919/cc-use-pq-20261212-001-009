import {get} from './api.js';
import {action,button,heading,interval,node,p,select} from './dom.js';

export async function trial(host,work,events) {
  const detail=document.createElement('div');
  detail.setAttribute('aria-live','polite');
  const session=work.scenarios.find(row=>row.id===work.scenario);
  let local;
  const form=interval(work.window,undefined,()=>{
    local?.abort();
    detail.replaceChildren();
    sign.disabled=true;
  });
  const send=(kind,data={})=>events.dispatch(work.id,kind,{revision:work.revision,...data});
  const sign=button('签发体验记录',()=>send('sign'),{'data-sign':true});
  sign.disabled=true;
  async function inspect() {
    if(!form.valid()) return;
    local?.abort();
    local=new AbortController();
    const signal=AbortSignal.any([events.signal,local.signal]);
    detail.textContent='正在读取采样…';
    try {
      const {showSample}=await import('./samples.js');
      if(signal.aborted) return;
      const query=new URLSearchParams(form.input());
      const data=await get('room/'+work.id+'/sample?'+query,{signal});
      if(signal.aborted) return;
      showSample(detail,data);
      const {from,through}=data.window;
      sign.disabled=!data.sufficient||work.revision!==data.revision||
        from!==work.window.from||through!==work.window.through;
    } catch(error) {
      if(!signal.aborted) detail.textContent=error.message;
    }
  }
  const target=select('target',work.counters??[],()=>{});
  host.replaceChildren(heading(3,session.title,{'data-trial':true}),
    p('样机 '+work.device+' · 参考体验 '+session.minutes+' 分钟'),
    form.block,action(button('查看采样',inspect,{'data-sample':true}),
      button('保存区间',()=>{if(form.valid())void send('window',form.input());},{class:'secondary','data-window':true}),
      button('归还样机',()=>send('cancel'),{class:'secondary','data-cancel':true})),
    detail,action(sign),
    node('fieldset',{},node('legend',{},'交接归还'),
      p('离开时可把样机移交给另一体验位；接收完成前样机锁定，接收失败会退回本柜台。',{class:'hint'}),
      node('label',{},'接收柜台',target),
      action(button('登记交接',()=>send('handover',{target:target.value}),{'data-handover':true}))));
}

export function transit(host,work,events) {
  const target=(work.counters??[]).find(row=>row.id===work.target);
  const send=(kind,data={})=>events.dispatch(work.id,kind,{revision:work.revision,...data});
  host.replaceChildren(heading(3,'交接途中',{'data-transit':work.device}),
    p('样机 '+work.device+' 正移交至 '+(target?.title??work.target)+'，完成接收前任何体验位都不能领取。'),
    p('接收失败可退回本柜台，当前试用进度会保留。',{class:'hint'}),
    action(button('退回交接',()=>send('return'),{'data-recall':true})));
}
