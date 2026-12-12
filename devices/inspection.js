import {compatibility,desks,scenarios,units} from './catalog.js';

export function unitOverview(work) {
  const occupied = new Map();
  for (const row of work) {
    if (row.state === 'held') occupied.set(row.device,{id:row.id});
    else if (row.state === 'handover') occupied.set(row.device,{id:row.id,target:row.target});
  }

  return units.map(unit => {
    const hold = occupied.get(unit.id);
    const office = hold ? desks.find(desk => desk.id === hold.id) : null;
    const destination = hold?.target ? desks.find(desk => desk.id === hold.target) : null;
    const holder = office ? {id:office.id,name:office.title,
      ...(destination?{target:{id:destination.id,name:destination.title}}:{})} : null;
    const counters = {supported: 0, total: 0, available: 0};
    const stations = desks.map(desk => {
      const available = !holder || (holder.id === desk.id && !holder.target);
      const choices = scenarios.filter(scene => desk.spaces.includes(scene.space));
      const checks = choices.map(scene => {
        const physical = compatibility(desk,unit,scene);
        counters.total++;
        if (physical.ready) counters.supported++;
        if (physical.ready && available) counters.available++;
        return {
          id: scene.id,
          title: scene.title,
          support: physical.ready,
          available: physical.ready && available,
          reasons: physical.reasons,
          chargeRequired: scene.charge,
        };
      });

      return {
        id: desk.id,
        name: desk.title,
        checks,
        fit: desk.fit,
      };
    });

    return {
      id: unit.id,
      title: unit.title,
      family: unit.family,
      serial: unit.serial,
      firmware: unit.firmware,
      charge: unit.charge,
      range: [unit.minFit,unit.maxFit],
      holder,
      counters,
      stations,
    };
  });
}

const topRows = new Set(['all','ready','held','limited']);

export function deviceIndex(rows,filter) {
  if (!topRows.has(filter)) return null;
  const items = rows.filter(row => {
    if (filter === 'ready') return row.counters.available>0&&!row.holder;
    if (filter === 'limited') return row.counters.available===0;
    if (filter === 'held') return Boolean(row.holder);
    return true;
  });
  return items.map(({stations,range,...head}) => head);
}
