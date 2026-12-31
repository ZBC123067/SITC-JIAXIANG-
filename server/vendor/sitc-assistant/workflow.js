(function(root){
  'use strict';
  const C=typeof module==='object'&&module.exports?require('./core.js'):root.ShipmentCore;
  const Ports=typeof module==='object'&&module.exports?require('./sitc-ports.js'):root.SitcPorts;
  const {SCHEDULE_RANGE_WEEKS,DEFAULT_SCHEDULE_RANGE_WEEKS:DEFAULT_RANGE_WEEKS}=C;
  const text=value=>String(value??'').trim(),clean=value=>C.sanitizeText(text(value));
  const clone=value=>JSON.parse(JSON.stringify(value)),now=()=>new Date().toISOString();
  const norm=value=>text(value).toUpperCase().replace(/[\s*.:/()\-_,，：]/g,'');
  const same=(a,b)=>!!text(a)&&norm(a)===norm(b);
  const lockedStates=new Set(['attempting','unknown','saved','submitted']);
  const queryKeys=['startDate','mode','por','pot','vessel'];
  const labels={startDate:'查询起始时间',mode:'直达/中转',por:'接货地 POR',pot:'中转港 POT',vessel:'船名航次筛选',rangeWeeks:'查询时间范围（周）'};
  const feederPOR={SHT:'THSHT',TPT:'THTPT',LKB:'THLKB'};
  function assertEditable(task){
    if(!task?.document||task.record||lockedStates.has(task.execution?.state))throw Error('本票已有保存记录或结果待查单，资料已锁定。');
  }
  function service(task){return task.document.region==='TH'?text(task.document.routing?.service).toUpperCase():'';}
  function searchDate(value){
    const input=text(value),normalized=input.normalize('NFKC');
    const parts=normalized.match(/^(\d{4})(\d{2})(\d{2})$/)||
      normalized.match(/^(\d{4})(?:\s*[-/.,]\s*|\s+)(\d{1,2})(?:\s*[-/.,]\s*|\s+)(\d{1,2})$/)||
      normalized.match(/^(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/);
    if(!parts)return input;
    const [,year,month,day]=parts;
    const iso=year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');
    return C.validDate(iso)?iso:input;
  }
  function defaultTransferReceipt(task){
    const explicit=text(task.document.routing?.providedPOR||feederPOR[service(task)]);
    return explicit?{por:explicit}:{por:text(task.document.fields.pol),porFollowsPol:true};
  }
  function requestedSailing(task){
    const f=task.document.fields;
    const target={etd:f.etd||'',vessel:f.vessel||'',...task.customerSchedule};
    if(!target.etd&&f.etdRaw&&!task.document.evidence?.['fields.etd']?.some(entry=>entry.source==='operator-edit'))
      target.etd=C.dateValue(f.etdRaw,task.dateOrder,new Date(task.createdAt||Date.now()));
    return target;
  }
  function localDate(today){
    if(typeof today==='string'&&C.validDate(today))return today;
    const date=today instanceof Date&&Number.isFinite(today.getTime())?today:new Date();
    return [String(date.getFullYear()).padStart(4,'0'),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  }
  function initialMode(task){
    const branch=service(task),routing=task.document.routing||{},hint=text(routing.hint).toUpperCase();
    if(feederPOR[branch])return {mode:'TRANSFER'};
    if(C.hasTransshipment(task.document))return {mode:'TRANSFER',modeFromPot:true};
    if(branch==='PAT')return {mode:'DIRECT'};
    if(['DIRECT','TRANSFER'].includes(hint))return {mode:hint};
    return {mode:'DIRECT',autoMode:true};
  }
  // 托书写明未过期的 ETD 时，查询起始时间就是 ETD，查 1 周；否则从今天开始。
  const ETD_RANGE_WEEKS=1;
  function defaultStart(task,today){
    const now=localDate(today),etd=searchDate(requestedSailing(task).etd);
    if(!C.validDate(etd)||etd<now)return {startDate:now,startFollowsToday:true};
    return {startDate:etd,startFollowsEtd:true};
  }
  function queryState(task,{today,rangeWeeks}={}){
    const stored=task.scheduleQuery;
    const etdDriven=!stored?.manualStart&&!!defaultStart(task,today).startFollowsEtd;
    const range=etdDriven&&!stored?.rangeManual?ETD_RANGE_WEEKS:[rangeWeeks,stored?.rangeWeeks].find(weeks=>SCHEDULE_RANGE_WEEKS.includes(weeks))??DEFAULT_RANGE_WEEKS;
    if(stored&&typeof stored==='object'){
      const query=Object.fromEntries(queryKeys.map(key=>[key,text(stored[key])]));
      query.rangeWeeks=range;
      if(stored.rangeManual)query.rangeManual=true;
      // A letter POT stays with the leg plan; its vessel can also identify the matching through service.
      const letterPot=text(task.document.routing?.providedPOT);
      const requestedVessel=text(requestedSailing(task).vessel);
      const manuallyCleared=task.logs?.some(entry=>entry.stage==='船期查询条件'&&
        /^船名航次筛选：.* → 未填写；需要重新查询船期。$/.test(entry.message));
      if(stored.vesselManual===true||stored.vesselFollowsCustomer===false&&(query.vessel||manuallyCleared))query.vesselManual=true;
      query.vesselFollowsCustomer=!query.vesselManual&&(stored.vesselFollowsCustomer===true||!query.vessel||query.vessel===requestedVessel);
      if(query.vesselFollowsCustomer)query.vessel=requestedVessel;
      query.pot=text(stored.pot);
      if(stored.potManual)query.potManual=true;
      else if(letterPot&&same(query.pot,letterPot))query.pot='';
      if(!query.pot)delete query.pot;
      // A transfer taken from the POT lasts only while the letter or the filter names a transshipment port.
      const fromPot=!!stored.modeFromPot&&(!!query.pot||C.hasTransshipment(task.document));
      if(stored.modeFromPot&&!fromPot)query.mode='';
      if(!query.mode){
        Object.assign(query,initialMode(task));
        if(query.mode==='TRANSFER'&&!query.por)Object.assign(query,defaultTransferReceipt(task));
      }
      if(fromPot)query.modeFromPot=true;
      if(stored.autoMode&&initialMode(task).autoMode)query.autoMode=true;
      if(query.pot&&query.autoMode){query.mode='TRANSFER';delete query.autoMode;}
      if(!stored.manualStart&&(stored.startFollowsToday||stored.startFollowsEtd||!query.startDate)){
        Object.assign(query,defaultStart(task,today));
      }else{
        query.startDate=searchDate(query.startDate);
        if(stored.manualStart)query.manualStart=true;
      }
      if(query.mode!=='TRANSFER')query.por='';
      else if(stored.porFollowsPol===true){
        query.por=text(task.document.fields.pol);
        query.porFollowsPol=true;
      }
      return query;
    }
    const mode=initialMode(task);
    return {...defaultStart(task,today),...mode,por:'',vessel:text(requestedSailing(task).vessel),vesselFollowsCustomer:true,rangeWeeks:range,...(mode.mode==='TRANSFER'?defaultTransferReceipt(task):{})};
  }
  function normalizeQuery(task,options){
    const {porFollowsPol,autoMode,modeFromPot,startFollowsToday,startFollowsEtd,manualStart,rangeManual,vesselFollowsCustomer,vesselManual,potManual,...query}=queryState(task,options);
    return query;
  }
  function queryIssues(task,options){
    const query=normalizeQuery(task,options),issues=[],branch=service(task),add=(code,path,message)=>issues.push({code,path,message,level:'error',phase:'route'});
    if(!text(task.document.fields.pol))add('query-required','fields.pol','查询船期需要起运港。');
    if(!text(task.document.fields.pod))add('query-required','fields.pod','查询船期需要客户最终目的港。');
    if(!C.validDate(query.startDate))add('query-date','scheduleQuery.startDate',query.startDate?'查询起始时间不是有效日期。':'查询起始时间未提供。');
    if(!['DIRECT','TRANSFER'].includes(query.mode))add('query-mode','scheduleQuery.mode','运输路径需选择直达或中转。');
    if(query.mode==='TRANSFER'&&!query.por)add('query-por','scheduleQuery.por','中转查询必须先填写接货地 POR。');
    if(query.mode!=='TRANSFER'&&(query.pot||C.hasTransshipment(task.document)&&C.transferPortNames(task.document.routing.providedPOT).length>1))
      add('service-conflict','scheduleQuery.mode','已提供中转港 POT，请选择中转。');
    if(query.pot&&C.transferPortNames(query.pot).length>1)
      add('query-pot','scheduleQuery.pot','船期筛选只能选一个中转港。多个中转港请按顺序填入托书中转港。');
    if(feederPOR[branch]){
      if(query.mode!=='TRANSFER')add('service-conflict','scheduleQuery.mode',branch+' 驳船服务必须选择中转。');
      const porCode=Ports.resolve(query.por).port?.code||query.por;
      if(porCode&&!same(porCode,feederPOR[branch]))add('service-conflict','scheduleQuery.por',branch+' 驳船服务接货地应为 '+feederPOR[branch]+'，请核对。');
    }
    if(branch==='PAT'&&query.mode!=='DIRECT')add('service-conflict','scheduleQuery.mode','PAT 服务应选择直达。');
    return issues;
  }
  function evidence(document,path,raw,source,locator){
    document.evidence ||= {};(document.evidence[path]||=[]).push({raw,source,locator});
  }
  function syncRequestedPot(task,query,pot){
    // Only a manually selected single port belongs in the schedule search.
    if(pot)query.pot=pot;
    else delete query.pot;
    if(pot||C.hasTransshipment(task.document)){
      if(query.mode!=='TRANSFER'||query.autoMode){
        query.mode='TRANSFER';query.modeFromPot=true;delete query.autoMode;
        Object.assign(query,defaultTransferReceipt(task));
      }
    }else if(query.modeFromPot){
      delete query.modeFromPot;
      Object.assign(query,initialMode(task));
      if(query.mode!=='TRANSFER'){query.por='';delete query.porFollowsPol;}
    }
  }
  function editQuery(task,key,value,{today=new Date()}={}){
    assertEditable(task);if(!queryKeys.includes(key)&&key!=='rangeWeeks')throw Error('未知船期查询字段。');
    if(key==='rangeWeeks'&&!SCHEDULE_RANGE_WEEKS.includes(value))throw Error('查询时间范围需选择 1 至 4 周。');
    const next=clone(task),options={today},query=queryState(task,options),before=query[key];
    query[key]=key==='rangeWeeks'?value:key==='startDate'?searchDate(clean(value)):clean(value);
    if(key==='startDate'){delete query.startFollowsToday;delete query.startFollowsEtd;query.manualStart=true;}
    if(key==='rangeWeeks')query.rangeManual=true;
    if(key==='vessel'){query.vesselFollowsCustomer=false;query.vesselManual=true;}
    if(key==='pot'){
      // 0.7.31: the search POT is the operator's SITC search condition; the booking letter's POT stays as the leg plan.
      query.potManual=true;
      syncRequestedPot(next,query,query.pot);
    }
    if(key==='mode'){
      delete query.autoMode;delete query.modeFromPot;
      const automatic=!query.mode||query.mode==='AUTO';
      if(automatic)Object.assign(query,initialMode(next));
      if(automatic&&query.pot){query.mode='TRANSFER';query.modeFromPot=true;delete query.autoMode;}
      if(automatic||query.mode!=='TRANSFER'||before!=='TRANSFER'){
        query.por='';delete query.porFollowsPol;
        if(query.mode==='TRANSFER')Object.assign(query,defaultTransferReceipt(next));
      }
    }
    next.scheduleQuery=query;
    if(key==='por'&&query.mode==='TRANSFER'){
      delete query.porFollowsPol;
      next.document.routing.providedPOR=query.por;
      evidence(next.document,'routing.providedPOR',query.por,'operator-query-edit',now());
    }
    if(JSON.stringify(normalizeQuery(task,options))!==JSON.stringify(normalizeQuery(next,options))||!!queryState(task,options).autoMode!==!!query.autoMode){
      next.route=null;next.context=null;next.candidates=[];delete next.prefill;
      (next.logs||=[]).push({at:now(),stage:'船期查询条件',message:labels[key]+'：'+(before||'未填写')+' → '+(query[key]||'未填写')+'；需要重新查询船期。'});
    }
    next.updatedAt=now();return next;
  }
  function matchesPort(requested,code,dictionary){
    if(!C.validPortCode(code))return false;
    if(same(requested,code))return true;
    return !!dictionary&&same(dictionary.code,code)&&
      [dictionary.name,dictionary.localName].some(name=>same(name,requested));
  }
  // Resolve the complete request before isolating the POL → first POT lookup.
  function firstLegPlan(task,options){
    const doc=task?.document;
    if(doc?.region!=='ID'||!doc.fields||!doc.routing?.providedPOT||task.record||
       lockedStates.has(task.execution?.state)||task.execution?.state==='cancelled')return null;
    const q=normalizeQuery(task,options),target=requestedSailing(task);
    const vessel=C.completeVesselVoyage(target.vessel);
    if(q.mode!=='TRANSFER'||!C.validDate(q.startDate)||!C.isTransferSailing(vessel)||!same(q.vessel,vessel)||
       (target.etd?!C.validDate(target.etd):!!text(doc.fields.etdRaw))||
       doc.conflicts?.some(item=>['fields.etd','fields.etdRaw','fields.vessel','fields.pol','fields.pod',
         'routing.providedPOT','routing.providedPOR'].includes(item.path)))return null;
    const resolve=value=>Ports.resolve(value).port;
    const pol=resolve(doc.fields.pol),del=resolve(doc.fields.pod),por=resolve(q.por);
    const via=C.transferPortNames(doc.routing.providedPOT).map(resolve),filter=q.pot&&resolve(q.pot);
    if(!pol||!del||!por||!via.length||via.some(port=>!port)||
       (doc.routing.providedPOR&&resolve(doc.routing.providedPOR)?.code!==por.code)||
       (q.pot&&!via.some(port=>port.code===filter?.code)))return null;
    const path=[pol,...via,del].map(port=>port.code);
    if(new Set(path).size!==path.length)return null;
    const scheduleQuery={mode:'DIRECT',por:'',vessel:q.vessel,startDate:q.startDate,rangeWeeks:q.rangeWeeks,
      manualStart:true,rangeManual:true};
    return {pol,del,por,path,scheduleQuery,target};
  }
  function firstLegSearch(task,options={}){
    const plan=firstLegPlan(task,options);
    if(!plan)return null;
    const {por,del,path,scheduleQuery}=plan,document=clone(task.document);
    document.fields.pod=path[1];
    Object.assign(document.routing,{providedPOT:'',providedPOR:'',hint:'DIRECT',service:''});
    return {document,scheduleQuery,porCode:por.code,delCode:del.code,firstCode:path[1]};
  }
  function matchesFirstLeg(plan,route){
    const source=route?.evidence,captured=source?.scheduleQuery;
    if(!plan||route?.mode!=='DIRECT'||route.bookable!==true||route.transferRequired||source?.source!=='sitc-visible'||
       !source.url||!source.observedAt||!source.rowSignature||!captured||!C.validDate(route.etd))return false;
    const {pol,path,scheduleQuery:q,target}=plan;
    return queryKeys.every(key=>text(captured[key])===text(q[key]))&&captured.rangeWeeks===q.rangeWeeks&&
      source.query?.pol?.code===pol.code&&source.query?.pod?.code===path[1]&&
      route.polCode===pol.code&&route.podCode===path[1]&&route.delCode===path[1]&&
      C.isTransferSailing(route.vessel)&&same(route.vessel,target.vessel)&&(!target.etd||target.etd===route.etd)&&
      route.etd>=q.startDate&&Date.parse(route.etd)-Date.parse(q.startDate)<=q.rangeWeeks*7*86400000;
  }
  function isFirstLegCandidate(task,route,options={}){
    return matchesFirstLeg(firstLegPlan(task,options),route);
  }
  function checkedLegs(legs,path){
    return Array.isArray(legs)&&legs.length===path.length-1&&legs.every((leg,i)=>{
      const previous=legs[i-1];
      if(!leg||leg.from!==path[i]||leg.to!==path[i+1])return false;
      if(leg.feeder)return C.isDomesticFeeder(legs,i);
      return C.isTransferSailing(leg.vessel)&&C.validDate(leg.etd)&&C.validDate(leg.eta)&&leg.etd<=leg.eta&&
        [leg.etdTime,leg.etaTime].every(t=>!t||/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(t))&&
        (leg.etd!==leg.eta||!leg.etdTime||!leg.etaTime||leg.etdTime<leg.etaTime)&&
        (!previous||previous.eta<leg.etd||previous.eta===leg.etd&&previous.etaTime&&leg.etdTime&&previous.etaTime<leg.etdTime);
    });
  }
  function firstArrivalMatches(stamp,leg){
    if(!stamp)return true;
    const match=/^(\d{4}-\d{2}-\d{2})(?:[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?)?$/.exec(text(stamp));
    return !!match&&match[1]===leg.eta&&(!match[2]||!leg.etaTime||leg.etaTime===match[2]+':'+match[3]+':'+(match[4]||'00'));
  }
  // A direct result alone never authorizes a booking to a different port.
  // Only adopt the full route after reading every leg back from this task's form.
  function applyFirstLegSchedule(task,route,context,siteTabId,options={}){
    assertEditable(task);
    const plan=firstLegPlan(task,options);
    if(!matchesFirstLeg(plan,route))throw Error('首程候选与托书或本次查询不一致，请重新查船期。');
    const {pol,por,del,path}=plan,legs=context?.transferLegs;
    const discharge=Array.isArray(legs)&&legs.find(leg=>leg?.to===context.pod);
    const matchesDate=(stamp,date)=>!stamp||text(stamp).slice(0,10)===date;
    const keepsFirst=C.keepsFirstArrival(context);
    const podDateMatches=context?.podEtaFromFirstLeg===true?
      C.matchesFirstLegPodEta(route,context)&&firstArrivalMatches(context.podEta,legs[0]):
      keepsFirst||matchesDate(context?.podEta,discharge?.eta);
    if(!task.id||context?.kind!=='NEW_BOOKING'||context.newBooking!==true||context.transfer!==true||
       context.openedTaskId!==task.id||context.taskMarkers?.some(id=>id!==task.id)||
       Object.values(context.identifiers||{}).some(Boolean)||context.transferDateWarnings?.length||
       context.pol!==pol.code||context.por!==por.code||context.del!==del.code||!discharge||
       !same(context.vessel,route.vessel)||text(context.etd).slice(0,10)!==route.etd||
       !checkedLegs(legs,path)||!same(legs[0].vessel,route.vessel)||legs[0].etd!==route.etd||
       !firstArrivalMatches(route.podEta,legs[0])||!firstArrivalMatches(route.eta,legs[0])||
       !podDateMatches||!keepsFirst&&!matchesDate(context.eta,legs.at(-1).eta))
      throw Error('首程表单与本票不一致，请核对船名航次、开航日和最终交货地。');
    const transfer={...route,mode:'TRANSFER',transferRequired:true,porRequired:true,requireExactLetterVessel:true,
      porCode:por.code,podCode:discharge.to,delCode:del.code,podEta:discharge.eta,eta:legs.at(-1).eta,legs,
      destinationName:Ports.resolve(discharge.to).port?.name||discharge.to,finalDestination:del.name||del.code,
      evidence:{...route.evidence,firstLeg:route,query:{pol,por,pod:del}}};
    return attachSchedule(task,transfer,context,siteTabId,options);
  }
  // The new form can start with a different default itinerary. Compare it for display
  // and after filling, without preventing the portal from replacing those rows.
  function transferMismatch(task,legs=task.context?.transferLegs??task.route?.legs){
    const route=task.route;
    if(route?.mode!=='TRANSFER'||!Array.isArray(legs))return null;
    const names=C.transferPortNames(task.document.routing?.providedPOT);
    if(!names.length)return null;
    // Names missing from the local dictionary are resolved against SITC by the portal.
    const codes=names.map(name=>Ports.resolve(name).port?.code);
    const path=[route.polCode,...codes,route.delCode||route.podCode];
    const actual=[];
    for(const [index,leg] of legs.entries()){
      const from=text(leg?.from).toUpperCase()||'?';
      if(!index||actual.at(-1)!==from)actual.push(from);
      actual.push(text(leg?.to).toUpperCase()||'?');
    }
    if(legs.length===path.length-1&&actual.length===path.length&&!actual.includes('?')&&
       path.every((code,i)=>!code||code===actual[i]))return null;
    return {expected:path.map((code,i)=>code||names[i-1]),actual};
  }
  function applySchedule(task,route,context,siteTabId,{today=new Date(),rangeWeeks,unfilteredVessel=false}={}){
    const options={today,rangeWeeks};
    assertEditable(task);const issues=queryIssues(task,options);if(issues.length)throw Error('请先核对查询条件：'+issues.map(issue=>issue.message).join(' '));
    if(route?.bookable!==true||route.evidence?.source!=='sitc-visible'||!route.evidence.url||!route.evidence.observedAt)throw Error('此候选缺少真实可订船期来源。');
    if(context?.kind!=='NEW_BOOKING'||context.newBooking!==true||Object.values(context.identifiers||{}).some(Boolean))throw Error('请点击所选船期的订舱并等待空白新建表单；现有订单禁止修改。');
    const q=normalizeQuery(task,options),captured=route.evidence.scheduleQuery;
    if(unfilteredVessel&&captured?.vessel===''&&same(task.unmatchedScheduleVessel,q.vessel))q.vessel='';
    if(!captured||queryKeys.some(key=>text(captured[key])!==text(q[key])))throw Error('候选不属于当前查询条件，请重新查询。');
    const capturedRange=Object.hasOwn(captured,'rangeWeeks')?captured.rangeWeeks:DEFAULT_RANGE_WEEKS;
    if(capturedRange!==q.rangeWeeks)throw Error('候选不属于当前查询条件，请重新查询。');
    if(route.mode!==q.mode)throw Error('候选运输模式与查询条件不一致。');
    if(!C.validDate(route.etd)||route.etd<q.startDate)throw Error('候选实际开航日期早于查询起始时间或日期无效。');
    if(q.vessel&&!same(q.vessel,route.vessel))throw Error('候选船名航次与明确筛选条件不一致。');
    const branch=service(task),pol=feederPOR[branch]?'THLCH':branch==='PAT'?'THBKK':task.document.fields.pol,ports=route.evidence.query||{};
    if(!matchesPort(pol,route.polCode,ports.pol))throw Error('候选起运港与本票查询港口不一致。');
    if(!matchesPort(task.document.fields.pod,route.delCode||route.podCode,ports.pod))throw Error('候选最终目的港与本票查询港口不一致。');
    if(q.mode==='TRANSFER'&&!matchesPort(q.por,route.porCode,ports.por))throw Error('候选接货地与中转查询条件不一致。');
    if(q.pot&&!matchesPort(q.pot,ports.pot?.code,ports.pot))throw Error('候选中转港与本票查询条件不一致。');
    if(q.pot&&context.transferLegs?.length>=2&&!context.transferLegs.slice(0,-1).some(leg=>same(leg.to,ports.pot.code)))
      throw Error('订舱明细的中转航段与所选中转港 POT 不一致。');
    // The list can use the final destination as its POD while the new booking
    // form shows the vessel's intermediate discharge port and the onward legs.
    if(q.mode==='TRANSFER'&&context.transfer===true&&same(route.podCode,route.delCode)&&!same(context.pod,route.podCode)){
      const legs=context.transferLegs||[],first=legs[0],last=legs.at(-1);
      if(legs.length<2||!same(first.from,route.polCode)||first.etd!==route.etd||!same(last.to,route.delCode)||
        !legs.every((leg,i)=>C.validPortCode(leg.from)&&C.validPortCode(leg.to)&&
          C.validDate(leg.etd)&&C.validDate(leg.eta)&&leg.eta>=leg.etd&&
          (!i||(same(legs[i-1].to,leg.from)&&legs[i-1].eta<=leg.etd)))){
        throw Error('新建表单 POD 与所选船期不同，无法从实站中转船段核实最终交货地。');
      }
      // SITC's POD ETA can belong to a later leg before final delivery.
      const listedArrival=text(route.podEta||route.eta).slice(0,10);
      const detailArrival=text(context.podEta).slice(0,10);
      const discharge=legs.slice(0,-1).filter(leg=>same(leg.to,context.pod)&&
        (!listedArrival||leg.eta===listedArrival)&&(!detailArrival||leg.eta===detailArrival));
      if(discharge.length!==1)throw Error('所选船期的卸货港及抵港日期与明细中转船段无法唯一对应。');
      if(context.eta&&text(context.eta).slice(0,10)!==last.eta)throw Error('明细最终到港日期与最后一段中转船期不一致。');
      if(route.podEta&&route.eta&&route.eta!==route.podEta&&text(route.eta).slice(0,10)!==last.eta)throw Error('所选船期的最终到港日期与最后一段中转船期不一致。');
      route={...route,podCode:context.pod,podEta:discharge[0].eta,eta:last.eta,legs};
    }
    for(const [key,expected] of [['pol',route.polCode],['pod',route.podCode],['del',route.delCode||route.podCode],['vessel',route.vessel]])if(!same(context[key],expected))throw Error('新建表单 '+key.toUpperCase()+' 与所选船期不一致。');
    if(text(context.etd).slice(0,10)!==route.etd)throw Error('新建表单日期与所选船期不一致。');
    if(q.mode==='TRANSFER'&&context.por&&!same(context.por,route.porCode))throw Error('新建表单接货地与所选船期不一致。');
    if(typeof context.transfer==='boolean'&&context.transfer!==(q.mode==='TRANSFER'))throw Error('新建表单运输模式与所选船期不一致。');
    return attachSchedule(task,route,context,siteTabId,options);
  }
  function attachSchedule(task,route,context,siteTabId,options){
    if(!Number.isSafeInteger(siteTabId)||siteTabId<0)throw Error('缺少本票对应的 SITC 标签页。');
    const next=clone(task),at=now();next.scheduleQuery=queryState(task,options);
    next.customerSchedule=requestedSailing(task);
    for(const [key,value] of [['etd',route.etd],['vessel',route.vessel]]){
      const before=key==='etd'?(next.document.fields.etdRaw||next.document.fields.etd):next.document.fields[key];
      next.document.fields[key]=value;evidence(next.document,'fields.'+key,value,'operator-selected-schedule',route.id+' | '+route.evidence.url+' | '+at);
      if(before&&!same(before,value))(next.logs||=[]).push({at,stage:'采用实际船期',message:(key==='etd'?'ETD':'船名航次')+'：原资料 '+before+' → 已选船期 '+value+'；客户原文保留。'});
    }
    if(route.mode==='TRANSFER'&&!next.scheduleQuery.porFollowsPol){
      next.document.routing.providedPOR=route.porCode;
      evidence(next.document,'routing.providedPOR',route.porCode,'operator-selected-schedule',route.id+' | '+at);
    }
    next.route=clone(route);next.context=clone(context);next.siteTabId=siteTabId;next.updatedAt=at;
    delete next.prefill;
    (next.logs||=[]).push({at,stage:'进入订舱表单',message:'已按查询条件选择 '+route.vessel+' / '+route.etd+'，网站已打开新建订舱表单；继续补全必要资料。'});
    return next;
  }
  const api={SCHEDULE_RANGE_WEEKS,DEFAULT_RANGE_WEEKS,requestedSailing,defaultTransferReceipt,syncRequestedPot,normalizeQuery,queryState,queryIssues,editQuery,transferMismatch,applySchedule,
    firstLegSearch,isFirstLegCandidate,applyFirstLegSchedule};
  root.ShipmentWorkflow=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis);
