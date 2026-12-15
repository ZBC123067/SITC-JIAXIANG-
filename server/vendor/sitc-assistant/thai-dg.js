(function(root){
  'use strict';
  const half='SEMI-HAZ',full='HAZARDOUS';
  const normalized=value=>String(value??'').normalize('NFKC').trim().toUpperCase();
  const normalizeUN=value=>normalized(value).replace(/^UN\s*/, '');
  const normalizeClass=value=>normalized(value)
    .replace(/^(?:(?:IMO|IMDG)\s*)?CLASS\s*[:=]?\s*|^(?:IMO|IMDG)\s+/,'')
    .replace(/\s*类$/,'').replace(/\s+/g,'');
  const hazardLabel=value=>value===half?'半危':'全危';
  const hazardEnglish=value=>value===half?'semi-hazardous':'hazardous';
  function unList(value){
    const entries=Array.isArray(value)?value:String(value??'').split(/[,，;；/\n]+/);
    return [...new Set(entries.map(normalizeUN).filter(Boolean))];
  }
  // SITC Form 44 (2021.06), from 泰国/危险品类别.pdf. This is a carrier list, separate from grading.
  const listedByClass={
    '2.1':'1001 1057 1075 1961 1964 1965 1966 1971 1972 3138 3161 2203',
    '3':'1113 1127 1131 1146 1154 1159 1160 1164 1190 1194 1234 1261 1265 1275 1277 1298 1865 2461 2402 2246 2612 2347 2398 3343 3357 3379',
    '4.1':'3097 3221-3241 3242 3251 3533 3534',
    '4.2':'1380 1381 1383 1854 1855 2008 2447 2545 2546 2845 2846 2870 2881 3088 3126 3127 3128 3190 3194 3200 3254 3255 3313 3341 3391 3392 3393 3394',
    '4.3':'1295 1408 1418 3129 3130 3131 3132 3134 3135 3148 3208 3209',
    '5.1':'1457 1479 1512 1748 1942 2067 2208 2426 2880 3100 3121 3137 3375 3210 3211 3212 3485 3486 3487 3377 3388',
    '5.2':'3101-3120','6.1':'1163 1259 1614 3124 3315','8':'1826','9':'2071 3151 3152 3257 3258'
  };
  const listed=new Map();
  for(const [cls,entries] of Object.entries(listedByClass)){
    for(const entry of entries.split(' ')){
      const [first,last=first]=entry.split('-').map(Number);
      for(let n=first;n<=last;n++)listed.set(String(n),cls);
    }
  }
  const temperatureUnit=value=>({C:'C',CELSIUS:'C','摄氏度':'C',F:'F',FAHRENHEIT:'F','华氏度':'F'})[normalized(value).replace(/^°\s*/,'')];
  function temperatureControlSetting(value){
    const setting=normalized(value);
    if(['YES','Y','是','需要','需温控','需控温','需要温控','需要控温'].includes(setting))return 'YES';
    if(['NO','N','否','不需要','无需温控','无需控温','不需温控','不需控温','不需要温控','不需要控温'].includes(setting))return 'NO';
    return '';
  }
  function readFlashPoint(value){
    const raw=normalized(value).replace('−','-');
    const match=/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(?:°\s*)?(CELSIUS|FAHRENHEIT|[CF]|摄氏度|华氏度)?$/.exec(raw);
    return match?{number:match[1],unit:temperatureUnit(match[2])}:null;
  }
  function flashPointC(item){
    const reading=readFlashPoint(item.flashPoint);
    if(!reading)return null;
    const inline=reading.unit,declared=temperatureUnit(item.flashPointUnit);
    if((item.flashPointUnit&&!declared)||(declared&&inline&&inline!==declared)||!(declared||inline))return null;
    const degrees=Number(reading.number);
    if(!Number.isFinite(degrees))return null;
    return (declared||inline)==='F'?(degrees-32)*5/9:degrees;
  }
  function analyse(item){
    const cls=normalizeClass(item.imoClass),un=normalizeUN(item.unNo),issues=[];
    const add=(code,field,zh,en)=>issues.push({code:'thai-dg-'+code,field,zh,en});
    let grade='';
    // The ticks in 泰国/危险品参考.jpg give the carrier cargo type. Class 3 and 4.1 have exceptions.
    if(/^1(?:\.[1-6](?:[A-HJ-LNS])?)?$/.test(cls))grade=full;
    else if(['2.1','2.2','2.3','4.2','4.3','5.1','5.2','6.2','7'].includes(cls))grade=full;
    else if(['6.1','8','9'].includes(cls))grade=half;
    else if(cls==='3'){
      const c=flashPointC(item);
      if(c===null){
        const suppliedNumber=readFlashPoint(item.flashPoint);
        if(suppliedNumber)add('flash','flashPointUnit','Class 3 请核对闪点温标（°C / °F）。','Verify the flash point unit (°C / °F) for Class 3.');
        else add('flash','flashPoint','Class 3 请核对实测闪点数值及温标。','Class 3 requires a measured flash point and its unit.');
      }
      else {
        // The grading reference includes −18 °C. Form 44 restricts values strictly below it.
        grade=c<=-18?full:half;
        if(c< -18)add('restricted','flashPoint','闪点低于 −18 °C，Form 44 列为受限，请向 SITC 确认承运。','Form 44 restricts flash points below −18 °C. Confirm carrier acceptance.');
      }
    }else if(cls==='4.1'){
      const setting=temperatureControlSetting(item.temperatureControlled);
      if(setting==='YES')grade=full;
      else if(setting==='NO')grade=half;
      else add('temperature','temperatureControlled','Class 4.1 请确认运输是否需要温控。','For Class 4.1, confirm whether temperature control is required.');
    }else if(cls)add('class','imoClass','请核对完整 IMO Class 及适用子类。','Verify the full IMO class and division.');

    const ref='SITC Form 44 (2021.06)';
    if(['2.3','6.2','7'].includes(cls)||un==='2203')
      add('prohibited',un==='2203'?'unNo':'imoClass',ref+' 列为禁运，已暂停自动提交。',ref+' lists this as prohibited. Automatic submission is paused.');
    else if(cls.startsWith('1')&&grade){
      const exception=/^(?:1|1\.4[SG]?|1\.6[A-Z]?)$/.test(cls);
      if(exception)add('restricted','imoClass','Class 1 例外须按具体子类、当地口岸及船舶规则与 SITC 确认。','Confirm the exact Class 1 division, local port and vessel acceptance with SITC.');
      else add('prohibited','imoClass',ref+' 将该 Class 1 子类列为禁运。',ref+' lists this Class 1 division as prohibited.');
    }
    const listedClass=listed.get(un);
    if(listedClass){
      if(cls&&cls!==listedClass)add('class-conflict','imoClass','UN '+un+' 在 Form 44 中列为 Class '+listedClass+'，请核对申报的 Class '+cls+'。','Form 44 lists UN '+un+' under Class '+listedClass+'. Verify declared Class '+cls+'.');
      if(un!=='2203'){
        let zh='请与 SITC 核对该票的承运条件。',en='Confirm acceptance for this shipment with SITC.';
        if(un==='1057'){zh='请与 SITC 核对罐箱限制、7–9 月箱型例外及装箱检验。';en='Confirm tank restrictions, July–September equipment conditions and packing inspection with SITC.';}
        else if(['2.1','3'].includes(listedClass)){zh='仅接受罐箱，须核对罐箱定检报告和承运条件。';en='Tank containers only. Verify the tank survey report and carrier acceptance.';}
        else if(['3377','3388'].includes(un)){zh='须核对生产商 MSDS 与 SADT 大于 60 °C 的要求。';en='Verify the manufacturer MSDS and the requirement for SADT above 60 °C.';}
        add('restricted','unNo','UN '+un+' 列入 '+ref+'。'+zh,'UN '+un+' is listed in '+ref+'. '+en);
      }
    }
    return {cls,un,grade,issues};
  }
  function evaluate(doc){
    if(doc.region!=='TH')return {items:[],rows:[],issues:[]};
    if(doc.cargo.sections?.dg===false||(doc.cargo.type!=='DG'&&doc.cargo.sections?.dg!==true)){
      const declared=doc.cargo.dg.some(item=>String(item.unNo||item.imoClass||'').trim());
      const issues=declared||doc.cargo.type==='DG'?[{code:'thai-dg-declaration',path:'cargo.type',zh:'本票有危险品申报，请核对并启用危险品明细。',
        en:'This booking declares dangerous goods. Verify the declaration and enable the dangerous goods details.'}]:[];
      return {items:[],rows:[],issues};
    }
    const disputed=new Set((doc.conflicts||[]).map(issue=>issue.path));
    const items=doc.cargo.dg.map((declaration,index)=>{
      const item=analyse(declaration);
      const inputs=['imoClass','unNo'];
      if(item.cls==='3')inputs.push('flashPoint','flashPointUnit');
      if(item.cls==='4.1')inputs.push('temperatureControlled');
      if(disputed.has('cargo.dg')||inputs.some(key=>disputed.has('cargo.dg.'+index+'.'+key))||
          item.issues.some(issue=>issue.code==='thai-dg-class-conflict'))item.grade='';
      return item;
    });
    const issues=items.flatMap((item,index)=>item.issues.map(issue=>({...issue,path:'cargo.dg.'+index+'.'+issue.field,
      zh:'危险品明细 '+(index+1)+(item.un?'（UN '+item.un+'）':'')+' · '+issue.zh,
      en:'DG row '+(index+1)+(item.un?' (UN '+item.un+')':'')+': '+issue.en})));
    const declarations=new Set(items.map(item=>item.un));
    const contradictory=new Set();
    const classesByUN=new Map();
    for(const item of items){
      if(!item.un||!item.cls)continue;
      if(classesByUN.has(item.un)&&classesByUN.get(item.un)!==item.cls)contradictory.add(item.un);
      classesByUN.set(item.un,item.cls);
    }
    for(const [index,item] of items.entries())if(contradictory.has(item.un))
      issues.push({code:'thai-dg-class-conflict',path:'cargo.dg.'+index+'.imoClass',zh:'UN '+item.un+' 的 IMO Class 在申报资料中不一致，请核对。',en:'Conflicting IMO classes were declared for UN '+item.un+'. Verify the declarations.'});
    const assigned=doc.containers.map(row=>unList(row.unNos));
    const hasAssignments=assigned.some(list=>list.length);
    const confirmedOther=doc.containers.map((row,index)=>{
      if(!row.cargoType||[half,full,'DG','全危','半危','危险品'].includes(normalized(row.cargoType)))return false;
      return (doc.evidence?.['containers.'+index+'.cargoType']||[]).some(ref=>normalized(ref.raw));
    });
    const oneContainer=doc.containers.length===1&&Number(doc.containers[0].quantity)===1;
    const mixedSections=doc.cargo.type!=='DG'||doc.cargo.sections?.reefer===true||doc.cargo.sections?.special===true;
    const mixedShipment=mixedSections||doc.containers.length>1&&confirmedOther.some(Boolean);
    const needsAllocation=items.length>0&&(hasAssignments||mixedShipment&&!oneContainer);
    const rows=assigned.map((ids,index)=>{
      let matching=items;
      let problem='';
      if(ids.length){
        matching=items.filter(item=>ids.includes(item.un));
        if(ids.some(un=>!/^\d{4}$/.test(un)||!declarations.has(un)))problem='unknown';
      }else if(needsAllocation){
        if(confirmedOther[index]&&(mixedSections||hasAssignments))return {grade:'',classes:'',nonDangerous:true};
        problem='missing';
      }
      const grades=new Set(matching.map(item=>item.grade));
      if(!problem&&matching.length>1&&grades.size>1)problem='mixed';
      if(problem){
        const message={unknown:['所填 UN 编号无法对应本票危险品明细。','The assigned UN numbers do not match this shipment.'],
          missing:['请填写该箱行所装 UN 编号；如该行为非危险品，请确认该行货类。','Enter the UN numbers for this row, or confirm its non-DG cargo type.'],
          mixed:['含多项货类或未定级的 UN，请核对分箱。实际混装须请 SITC 确认同箱货类。','Verify the UN allocation. Mixed grades in a physical container require confirmation by SITC.']}[problem];
        issues.push({code:'thai-dg-allocation',path:'containers.'+index+'.unNos',zh:'第 '+(index+1)+' 行箱 · '+message[0],en:'Container row '+(index+1)+': '+message[1]});
      }
      const allocationDisputed=disputed.has('containers')||disputed.has('containers.'+index+'.unNos');
      const grade=!problem&&!allocationDisputed&&grades.size===1&&!matching.some(item=>contradictory.has(item.un))?matching[0].grade:'';
      return {grade,classes:[...new Set(matching.map(item=>item.cls).filter(Boolean))].join(' / ')};
    });
    if(needsAllocation){
      const used=new Set(assigned.flat());
      for(const [i,item] of items.entries()){
        if(item.un&&!used.has(item.un))issues.push({code:'thai-dg-allocation',path:'cargo.dg.'+i+'.unNo',zh:'UN '+item.un+' 尚未关联到箱行。',en:'Assign UN '+item.un+' to a container row.'});
      }
    }
    return {items,rows,issues};
  }
  const api={evaluate,normalizeClass,unList,hazardLabel,hazardEnglish,readFlashPoint,temperatureUnit,temperatureControlSetting};
  if(typeof module==='object'&&module.exports)module.exports=api;
  root.SitcThaiDG=api;
})(typeof globalThis==='object'?globalThis:this);
