(function(root){
  'use strict';
  const clone=value=>JSON.parse(JSON.stringify(value));
  const str=value=>String(value??'').trim();
  const upper=value=>str(value).toUpperCase();
  const confirmedStatuses=new Set(['ACCEPTED','CONFIRMED','BOOKING CONFIRMED','订舱已确认','确认订舱','已确认']);
  const submittedStatuses=new Set(['APPLYING','SUBMITTED','BKG LOCKED','LOCKED','已提交','申请中','锁定','已锁定',...confirmedStatuses]);
  const cancelledStatuses=new Set(['取消订舱','已取消','CANCELLED','CANCELED','BOOKING CANCELLED','BOOKING CANCELED']);
  const officialKeys=['applicationNo','carrierBookingNo','billOfLadingNo','siteBookingNo'];
  const identifierKeys=[...officialKeys,'draftId'];
  function identifiers(record){
    const draftId=str(record?.draftId||record?.identifiers?.draftId);
    const siteBookingNo=str(record?.siteBookingNo||record?.identifiers?.siteBookingNo);
    return {applicationNo:str(record?.applicationNo||record?.identifiers?.applicationNo),carrierBookingNo:str(record?.carrierBookingNo||record?.identifiers?.carrierBookingNo),billOfLadingNo:str(record?.billOfLadingNo||record?.identifiers?.billOfLadingNo),...(siteBookingNo?{siteBookingNo}:{}),...(/^\d{15,22}$/.test(draftId)?{draftId}:{})};
  }
  function normalized(record){
    const r=record||{};return {...clone(r),...identifiers(r),status:str(r.status),routeName:str(r.routeName||r.lane),vessel:str(r.vessel),etd:str(r.etd),eta:str(r.eta),containers:(r.containers||[]).map(c=>({type:upper(c.type||c.containerType),quantity:str(c.quantity)})),source:clone(r.source||{})};
  }
  function parseTime(value){
    const s=str(value);if(!/^\d{4}-\d{2}-\d{2}(?:$|[ T])/.test(s))return NaN;
    const day=s.slice(0,10),d=new Date(day+'T00:00:00Z');if(isNaN(d)||d.toISOString().slice(0,10)!==day)return NaN;
    // Keep the carrier's wall time intact; compare only equally specified units.
    return Date.parse(s.length===10?s+'T00:00:00Z':s.replace(' ','T')+(s.match(/Z$|[+-]\d\d:\d\d$/)?'':'Z'));
  }
  function validObservedAt(value){
    if(typeof value!=='string')return false;
    const match=value.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/);
    if(!match||Number(match[2])>23||Number(match[3])>59||Number(match[4])>59)return false;
    const day=new Date(match[1]+'T00:00:00Z');
    return Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===match[1]&&Number.isFinite(Date.parse(value.replace(' ','T')));
  }
  function sourceIdentityMatches(record){
    const identity=record.source.recordIdentity;
    const keys=['DRAFT','草稿'].includes(upper(record.status))?identifierKeys:officialKeys;
    if(typeof identity==='string')return !!str(identity)&&keys.some(key=>record[key]&&upper(identity)===upper(record[key]));
    if(!identity||typeof identity!=='object'||Array.isArray(identity))return false;
    const provided=keys.filter(key=>str(identity[key]));
    return provided.length>0&&provided.every(key=>record[key]&&upper(identity[key])===upper(record[key]));
  }
  function validSourceReference(source){
    if(source.kind==='sitc-visible'){
      try{const url=new URL(source.url);return url.protocol==='https:'&&url.hostname==='ebusiness.sitcline.com'&&!url.port&&!url.username&&!url.password;}
      catch(_){return false;}
    }
    return [source.reference,source.url].some(value=>typeof value==='string'&&value.trim());
  }
  function check(record,stage='booking'){
    const r=normalized(record),issues=[];
    const add=(path,code,message)=>issues.push({path,code,level:'error',phase:'receipt',message});
    if(!['booking','confirmed'].includes(stage)){add('stage','stage','未知回执阶段。');return issues;}
    if(r.source.verified!==true||!['sitc-visible','booking-export','operator-confirmed'].includes(r.source.kind))add('source','unverified','尚未从对应船公司记录或人工核实资料取得可信来源。');
    if(!validSourceReference(r.source))add('source','source-reference','来源缺少有效引用；网页来源须为 SITC 实际 HTTPS 页面。');
    if(!validObservedAt(r.source.observedAt))add('source.observedAt','source-time','来源需要有效且含时区的实际读取时间。');
    if(!sourceIdentityMatches(r))add('source.recordIdentity','source-identity','来源身份未能严格关联本票编号，或存在编号矛盾。');
    if(!submittedStatuses.has(upper(r.status)))add('status','not-submitted','当前状态未核实为正式提交；未知、失败或草稿状态不能生成成功回执。');
    if(!/^BKSIT[A-Z0-9-]+$/i.test(r.carrierBookingNo))add('carrierBookingNo','booking-number','尚未取得可核实的 BKSIT 订舱号；网站申请号不能替代。');
    if(r.carrierBookingNo&&r.applicationNo===r.carrierBookingNo)add('carrierBookingNo','identifier-conflict','申请号与正式订舱号相同，号码类型尚待核实。');
    if(r.billOfLadingNo&&(/^(EGBK|BKSIT)/i.test(r.billOfLadingNo)||!/^[A-Z0-9][A-Z0-9\-/]{3,39}$/i.test(r.billOfLadingNo)||[r.carrierBookingNo,r.applicationNo,r.siteBookingNo].some(id=>upper(id)===upper(r.billOfLadingNo))))add('billOfLadingNo','identifier-conflict','提单号不得使用任何 EGBK 申请号或 BKSIT 订舱号，且必须是有效的独立编号。');
    for(const [path,label] of [['routeName','航线'],['vessel','船名航次'],['etd','ETD'],['eta','最终目的地 ETA']])if(!r[path])add(path,'required',`回执缺少${label}。`);
    const etd=parseTime(r.etd),eta=parseTime(r.eta);
    if(r.etd&&!Number.isFinite(etd))add('etd','date','ETD 需要核实为有效日期时间。');
    if(r.eta&&!Number.isFinite(eta))add('eta','date','ETA 需要核实为有效日期时间。');
    if(Number.isFinite(etd)&&Number.isFinite(eta)&&eta<etd)add('eta','time-order','最终 ETA 早于 ETD，请核对港口、日期和时区。');
    if(!r.containers.length||r.containers.some(c=>!c.type||!Number.isInteger(Number(c.quantity))||Number(c.quantity)<=0))add('containers','containers','回执缺少有效箱型箱量。');
    if(stage==='confirmed'){
      if(r.confirmationVerified!==true||!confirmedStatuses.has(upper(r.status)))add('status','not-confirmed','尚未核实船公司确认；申请中或锁定状态不能代替确认。');
      if(!r.billOfLadingNo)add('billOfLadingNo','bill-number','已确认记录仍需真实提单号才能形成完整确认回执。');
    }
    return issues;
  }
  function build(record,stage='booking'){
    if(check(record,stage).length)return null;
    const r=normalized(record),confirmed=r.confirmationVerified===true&&confirmedStatuses.has(upper(r.status));
    const data={applicationNo:r.applicationNo,...(r.siteBookingNo?{siteBookingNo:r.siteBookingNo}:{}),carrierBookingNo:r.carrierBookingNo,billOfLadingNo:stage==='confirmed'?r.billOfLadingNo:'',routeName:r.routeName,vessel:r.vessel,etd:r.etd,eta:r.eta,containers:r.containers,status:r.status,confirmation:confirmed?'已确认':'待船公司确认',legs:r.legs||[],source:r.source};
    if(r.estimatedFeederEta)data.estimatedFeederEta=true;
    // A first-stage receipt omits the B/L, even when the matched website row already has one.
    const identity=data.source.recordIdentity;
    if(stage==='booking'&&r.billOfLadingNo&&(identity===r.billOfLadingNo||identity?.billOfLadingNo)){
      data.source.recordIdentity=typeof identity==='string'?r.carrierBookingNo:{...identity,carrierBookingNo:r.carrierBookingNo};
      if(typeof data.source.recordIdentity==='object')delete data.source.recordIdentity.billOfLadingNo;
    }
    const signature=JSON.stringify([stage,data.carrierBookingNo,data.billOfLadingNo,data.routeName,data.vessel,data.etd,data.eta,data.containers,data.confirmation,...(data.estimatedFeederEta?['estimated-feeder']:[])]);
    return {stage,title:stage==='confirmed'?'订舱确认回执':'订舱成功回执',data,signature,createdAt:new Date().toISOString(),version:1};
  }
  function verifiedSiteRecord(record){
    return record?.source?.kind==='sitc-visible'&&!check(record).some(issue=>issue.path==='source'||issue.path.startsWith('source.'));
  }
  function apply(task,record,{allowInitialLink=false,siteReceiptsOnly=false}={}){
    const next=clone(task),incoming=normalized(record),previous=next.record&&normalized(next.record);
    if(previous){
      const old=identifiers(previous),fresh=identifiers(incoming);
      if(Object.values(old).some(Boolean)){
        const renumbered=old.siteBookingNo&&fresh.siteBookingNo&&old.siteBookingNo!==fresh.siteBookingNo&&
          (/^EGBK/i.test(old.siteBookingNo)||/^BKSIT/i.test(fresh.siteBookingNo))&&
          incoming.source.kind==='sitc-visible'&&incoming.source.verified===true&&upper(incoming.source.taskMarker)===upper(next.id)&&!!str(next.id)&&incoming.source.recordIdentity?.siteBookingNo===fresh.siteBookingNo;
        for(const key of Object.keys(old))if(!(key==='siteBookingNo'&&renumbered)&&old[key]&&fresh[key]&&old[key]!==fresh[key])throw Error('当前结果与本票编号不一致，不能关联其他申请。');
        const shared=identifierKeys.some(key=>old[key]&&old[key]===fresh[key]);
        if(!shared&&!renumbered)throw Error('未能通过真实编号关联本票，停止更新。');
        if(cancelledStatuses.has(upper(previous.status))&&!cancelledStatuses.has(upper(incoming.status))&&
          !(Date.parse(incoming.source.observedAt)>Date.parse(previous.source.observedAt)))return next;
        const carryForward=!siteReceiptsOnly||incoming.source.kind!=='sitc-visible'||verifiedSiteRecord(previous);
        if(carryForward)for(const key of Object.keys(old))if(!incoming[key])incoming[key]=old[key];
        if(!carryForward)for(const key of incoming.source.lookupOnlyIdentifiers||[])if(identifierKeys.includes(key))incoming[key]='';
        if(carryForward&&previous.source.verified&&incoming.source.verified){
          for(const key of ['routeName','vessel','etd','eta','siteCreatedAt'])if(!incoming[key]&&previous[key])incoming[key]=previous[key];
          for(const key of ['containers','legs'])if(!incoming[key]?.length&&previous[key]?.length)incoming[key]=previous[key];
        }
      }else{
        const sourceInvalid=check(incoming).some(issue=>issue.path==='source'||issue.path.startsWith('source.'));
        if(previous.source.kind!=='legacy-local'||previous.source.verified===true||!allowInitialLink||!Object.values(fresh).some(Boolean)||sourceInvalid)throw Error('旧记录尚无真实编号，请先明确核实对应来源后首次关联。');
        (next.recordHistory||=[]).push(clone(next.record));
      }
    }else if(!allowInitialLink)throw Error('请先明确关联对应的船公司记录，不能自动认领页面首行。');
    const feeder=next.route?.legs?.at(-1);
    if(feeder?.estimatedDates&&feeder.eta===incoming.eta.slice(0,10)&&
       /^\d{4}-\d\d-\d\d(?:[ T]00:00(?::00)?)?$/.test(incoming.eta))incoming.estimatedFeederEta=true;
    else delete incoming.estimatedFeederEta;
    next.record=incoming;next.receipts ||= [];
    const generate=!siteReceiptsOnly||incoming.source.kind==='sitc-visible';
    if(siteReceiptsOnly)next.receipts=next.receipts.filter(receipt=>receipt.data?.source?.kind==='sitc-visible');
    for(const stage of generate?['booking','confirmed']:[]){
      const receipt=build(incoming,stage);if(!receipt)continue;
      const history=next.receipts.filter(x=>x.stage===stage),last=history.at(-1);
      if(last?.signature===receipt.signature)continue;
      receipt.version=history.length?Math.max(...history.map(x=>x.version||1))+1:1;
      next.receipts.push(receipt);
    }
    next.updatedAt=new Date().toISOString();return next;
  }
  function formatEta(data,language='zh'){
    return data.estimatedFeederEta?data.eta.slice(0,10)+(language==='en'?' (estimated feeder arrival)':'（支线日期按抵厦日推算）'):data.eta;
  }
  function format(receipt,language='zh'){
    if(!receipt?.data)return '';
    const d=receipt.data;
    if(language==='en'){
      const lines=[receipt.stage==='confirmed'?'Booking confirmation receipt':'Booking submission receipt',
        'Booking number: '+d.carrierBookingNo,'Lane: '+d.routeName,'Vessel / voyage: '+d.vessel,'ETD: '+d.etd,
        'Final ETA: '+formatEta(d,language),'Containers: '+d.containers.map(c=>c.quantity+' × '+c.type).join(', '),
        'Confirmation: '+(confirmedStatuses.has(upper(d.status))&&d.confirmation==='已确认'?'Confirmed':'Awaiting carrier confirmation')];
      if(receipt.stage==='confirmed')lines.push('Bill of lading number: '+d.billOfLadingNo);
      if(d.applicationNo)lines.push('Application number: '+d.applicationNo);
      lines.push('Source: '+(d.source.kind==='operator-confirmed'?'Carrier documents verified by the operator':'Carrier record'),'Read at: '+(d.source.observedAt||receipt.createdAt),'Receipt version: '+receipt.version);
      return lines.join('\n');
    }
    const lines=[receipt.title,`订舱号：${d.carrierBookingNo}`,`航线：${d.routeName}`,`船名航次：${d.vessel}`,`ETD：${d.etd}`,`最终 ETA：${formatEta(d)}`,`箱型箱量：${d.containers.map(c=>`${c.quantity} × ${c.type}`).join('，')}`,`确认状态：${d.confirmation}`];
    if(receipt.stage==='confirmed')lines.push(`提单号：${d.billOfLadingNo}`);
    if(d.applicationNo)lines.push(`网站申请号：${d.applicationNo}`);
    lines.push(`来源：${d.source.kind==='operator-confirmed'?'操作员核对的船公司资料':'船公司记录'}`,`资料读取时间：${d.source.observedAt||receipt.createdAt}`,`回执版本：${receipt.version}`);
    return lines.join('\n');
  }
  const api={check,build,apply,format,formatEta,identifiers,normalized,verifiedSiteRecord,confirmedStatuses,submittedStatuses,cancelledStatuses};
  if(typeof module==='object')module.exports=api;else root.ShipmentReceipts=api;
})(globalThis);
