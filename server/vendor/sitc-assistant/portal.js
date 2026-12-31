(function (root) {
  'use strict';
  const KIND = 'SITC_ASSISTANT_V2';
  const VERSION = '0.8.49';
  // SITC-JIAXIANG loads this module in its dedicated carrier-page browser world.
  const Core=typeof module==='object'&&module.exports?require('./core.js'):root.ShipmentCore;
  const BookingOptions=typeof module==='object'&&module.exports?require('./booking-options.js'):root.SitcBookingOptions;
  const MyBooking=typeof module==='object'&&module.exports?require('./my-booking.js'):root.SitcMyBooking;
  const Ports=typeof module==='object'&&module.exports?require('./sitc-ports.js'):root.SitcPorts;
  const {validPortCode}=Core;
  const text = value => String(value ?? '').trim();
  const norm = value => text(value).toUpperCase().replace(/[\s*.:/()\-_,，：]/g, '');
  const equal = (a, b) => !!text(a) && norm(a) === norm(b);
  function fieldMatches(actual,expected) {
    const a=text(actual),b=text(expected),numeric=/^[+-]?\d+(?:\.\d+)?$/;
    if(numeric.test(a)&&numeric.test(b))return Number(a)===Number(b);
    return a.toUpperCase().replace(/\s+/g,' ')===b.toUpperCase().replace(/\s+/g,' ');
  }
  function phoneDigits(value){
    const phone=text(value).replace(/[^\S\r\n]+/g,' ');
    return /^\+?\d[\d -]*$/.test(phone)?phone.replace(/\D/g,''):'';
  }
  function bookingValueMatches(key,actual,expected){
    if(key==='netWeight'&&!text(actual)&&fieldMatches(expected,'0'))return true;
    if(key==='hsCode'){
      const code=Core.normalizeHsCode(expected);
      return !!code&&Core.normalizeHsCode(actual)===code;
    }
    if(key==='phone'){
      const digits=phoneDigits(expected);
      return !!digits&&phoneDigits(actual)===digits;
    }
    if(key==='scheduleRange')return fieldMatches(actual,expected)||rangeLabelWeeks(actual)===expected;
    // The SITC packing group dictionary supplies a localized display label for its code.
    if(key==='packageGroup'){
      const path='cargo.dg.*.packageGroup';
      const expectedGroup=BookingOptions.resolve(path,text(expected).normalize('NFKC'));
      return !!expectedGroup&&BookingOptions.resolve(path,text(actual).normalize('NFKC'))?.value===expectedGroup.value;
    }
    if(fieldMatches(actual,expected))return true;
    const equivalents={lineType:[['Feeder','支线'],['Ocean','干线']],
      flashPointUnit:[['C','℃','°C','摄氏度'],['F','℉','°F','华氏度']],
      limitedQuantity:[['YES','Y','是','1'],['NO','N','否','0']],marinePollutant:[['YES','Y','是','1'],['NO','N','否','0']],
      contactType:[['TE','Tel','Telephone'],['EM','Email'],['FX','Fax']],
      direction:[['0','One Way','ONEWAY','单程'],['1','Two Way','Round trip','ROUNDTRIP','双程']],
      hangerType:[['0','Horizontal bar','单杠'],['1','Parallel bars','双杠']]};
    if(equivalents[key])return equivalents[key].some(group=>group.some(x=>fieldMatches(x,actual))&&group.some(x=>fieldMatches(x,expected)));
    if(key==='containerType')return Core.normalizeContainerType(actual)===Core.normalizeContainerType(expected);
    if(key==='cargoType'){
      const choice=Core.resolveContainerCargoType(expected);
      return !!choice&&Core.resolveContainerCargoType(actual)?.value===choice.value;
    }
    if(['payType','billType','transportTerms'].includes(key)){
      const path='fields.'+key;
      // SITC's BILL OF LADING (document method 1) is the original bill, the same as ORIGINAL BL.
      const option=raw=>{const found=BookingOptions.resolve(path,raw)?.value;return key==='billType'&&found==='BILL OF LADING'?'ORIGINAL B/L':found;};
      const expectedOption=option(expected);
      return !!expectedOption&&option(actual)===expectedOption;
    }
    return false;
  }
  function selectionMatches(input,key,expected){
    return bookingValueMatches(key,value(input),expected)||
      (input?.tagName==='SELECT'&&bookingValueMatches(key,input.selectedOptions?.[0]?.textContent,expected));
  }
  const clone = value => JSON.parse(JSON.stringify(value));
  const newBookingPlans = new WeakSet();
  // Only inputs this adapter actually filled and read back on the same form may be updated by a correction.
  const writtenForms = new WeakMap();
  function previousWrite(checks,input,label){
    const prior=checks.previous?.get(input);
    if(!prior?.owned||prior.label!==label)return false;
    try{verifyFieldWrites([prior]);return true;}catch{return false;}
  }
  const LABELS = {
    actualShipper:['Actual Shipper','实际发货人'], bookingParty:['Booking Party','订舱方'], transportTerms:['Transport Terms','运输条款'], payType:['Pay Type','付费方式'], billType:['Bill Type','单证类型'], freeTime:['Free Time No','F/T审批号'],
    commodity:['Cargo Desc','货描'], commodityName:['Commodity Name','品名名称'], shippingMark:['Shipping Mark','Shipping Marks','唛头'], packages:['Package Count','件数'], packageType:['Package Type','包装类型'], packageDesc:['Package Desc','包装描述'],
    grossWeight:['Total Gross Weight for All Containers(KGS)','Gross Weight(KG)','毛重(KGS)'], netWeight:['Net Weight(KGS)','净重(KGS)'], volume:['Size(CBM)','尺寸(CBM)'], hsCode:['HS CODE','HS CODE(CN)'], remark:['Remark','备注','订舱备注'], priceRemark:['Price Remark','价格备注'],
    shipperName:['Shipper Name','发货人名称'],shipperAddress:['Shipper Address','发货人地址'],consigneeName:['Consignee Name','收货人名称'],consigneeAddress:['Consignee Address','收货人地址'],notifyName:['Notify 1 Name','通知人1名称','通知人名称'],notifyAddress:['Notify 1 Address','通知人1地址','通知人地址'],
    pol:['POL','装货港','起运港'],pod:['POD','卸货港'],por:['POR','起始港','接货地'],del:['DEL','目的港','交货地'],vessel:['VVL','船名航次'],etd:['POL ETD','开航时间'],eta:['DEL ETA','Final ETA'],podEta:['POD ETA','抵港时间'],transfer:['Transfer','Transfer Info','中转信息','中转'],
    temperature:['Temperature'],temperatureDegree:['Temperature Degree','Temperature Unit'],ventilationMode:['Ventilation Mode'],ventilation:['Ventilation'],ventilationUnit:['Ventilation Unit'],humidity:['Humidity'],humidityControl:['Humidity Control'],precooling:['Pre-cooling','Pre Cooling'],drainHole:['Drain Hole'],equipmentRequirements:['Equipment Requirements'],
    applicationNo:['Application No.','Application No','BK NO.','申请号','订舱申请号'],carrierBookingNo:['Carrier Booking No.','Carrier Booking No','SITC Booking No.','Booking No.','订舱号'],billOfLadingNo:['B/L No.','B/L NO.','Bill of Lading No.','提单号'],status:['Status','Booking Status','订舱状态'],lane:['Lane','Service','Route','航线'],
    containerType:['Container Type','箱型'],quantity:['Quantity','Container Quantity','数量'],cargoType:['Cargo Type','货类'],
    unNo:['UN No.','UN No'],imoClass:['IMO Class'],packageGroup:['Package Group','Packing Group'],properShippingName:['Proper Shipping Name'],chemicalName:['Chemical Name'],emsCode:['EMS Code','EMS'],emergencyTel:['Emergency Tel','Emergency Telephone'],packagingCode:['Packaging Code'],casNo:['CAS No.','CAS No'],size:['Size(CBM)'],contactName:['Contact Name'],contactNumber:['Contact Number'],contactType:['Contact Type'],limitedQuantity:['Limited Quantity','Limit Quantity']
  };
  const SAVE_BUTTONS={draft:['Save Draft','保存草稿'],submit:['Save and Submit','保存并提交']};
  const dgColumns=[
    ['imoClass',LABELS.imoClass],['unNo',LABELS.unNo],['subsidiaryRisk',['Subsidiary Risk','副危险品等级']],
    ['packageGroup',['Package Group','Packing Group','包装种类'],'choose'],['packageType',['Package Type','包装类型'],'choose'],
    ['packageDesc',['Package Desc','包装描述'],'derived'],['properShippingName',['Proper Shipping name','运输品名']],
    ['chemicalName',['Chemical Name','化学品名']],['emsCode',['EMS CODE','应急措施编号']],['emergencyTel',['Emergency Tel','紧急联系方式'],'phone'],
    ['quantity',['Quantity','件数']],['grossWeight',['Gross Weight(KG)','Gross Weight(KGS)','Gross Weight','毛重(KG)']],
    ['netWeight',['Net Weight(KG)','Net Weight(KGS)','Net Weight','净重(KG)']],['flashPoint',['Flash Point','闪点']],
    ['flashPointUnit',['Rate Base','闪点单位'],'choose'],['marinePollutant',['Is Marine Pollutant','是否海污'],'choose'],
    ['packagingCode',LABELS.packagingCode],['casNo',['CAS No.'],'cas'],['size',['Size(m~3)','Size(CBM)','尺寸(立方米)']],
    ['contactName',['Contact Name','联系人姓名']],['contactNumber',['Contact Number','联系人电话'],'phone'],
    ['contactType',['Contact Type Code','通讯方式代码'],'choose'],['limitedQuantity',['Limit Quantity','是否限量'],'choose'],
    ['sadt',['SADT(℃)','自加速分解温度(摄氏度)']],['sapt',['SAPT(℃)','自行加速聚合温度(摄氏度)']],
    ['maxStorageTemperature',['Max Storage Temperature(℃)','储存温度(摄氏度)']],
    ['reeferTemperature',['RF Temperature(℃)','冻柜温度(摄氏度)']],['vent',['Vent','通风口']],
    ['approvalKey',['Approve Key','快速审批密钥']],['shippingNameRemarks',['Shipping Name(additional remarks)','运输品名(补充说明)']]
  ];
  const dimensions=['Length*Width*Height(CM)','长*宽*高*(CM)'];
  const overhang=['Over Front*Over After*Over Portside*Over Starboard*Over High(CM)','前超*后超*左超*右超*超高(cm)'];
  const specialColumns=[
    ['equipmentType',LABELS.containerType,'choose'],
    ...['length','width','height'].map((key,i)=>[key,dimensions,'text',i,3]),
    ['cargoWeight',['Cargo Weight/Per Container(KGS)','货重/单箱(KGS)']],
    ['totalWeight',['Total Weight/Per Container(incl tare)(KGS)','箱货总重/单箱(KGS)'],'derived'],['quantity',['Quantity','箱量']],
    ['commodityName',LABELS.commodityName],
    ...['overLengthFront','overLengthBack','overWidthLeft','overWidthRight','overHeight'].map((key,i)=>[key,overhang,'text',i,5]),
    ['isWallsFold',['End-walls Folded','挡板是否折叠'],'checkbox'],['isPointCover',['Lifting Point Covered','吊点是否遮挡'],'checkbox'],
    ['stowageRequired',['Stowage Required','特殊积载要求']],['specialLoadRequired',['Special LoadRequired','特殊装卸要求']],
    ['securingMethod',['Securing Method','绑扎方式']],['cellphone',['Cell phone','联系方式']],
    ['other',['Other','其他']],['oceanFreight',['Freight','Ocean Freight']]
  ];
  const reeferColumns=[
    ['temperatureDegree',['Temperature Degree','温度单位'],'choose'],['temperature',['Temp','冻柜温度']],
    ['maxTemperature',['Max Temperature','最高温度']],['minTemperature',['Min Temperature','最低温度']],
    ['ventilation',['Ventilation','通风口']],['humidity',['Humidity','湿度']]
  ];
  const socColumns=[
    ['direction',['Direction','方向'],'choose'],['returnToPort',['Return To Port Code','还箱港代码'],'port'],
    ['returnToPortName',['Return To Port Name','还箱港名称']],['contactPerson',['Contact Person/OPR Code','联系人']],
    ['containerManager',['Container Manager','箱属公司']],['fullEmptyType',['Full/Empty Type','SOC空重类型'],'choose'],
    ['containerSize',['Container Size','箱尺寸'],'choose']
  ];
  const hangingColumns=[
    ['containerType',['Container Type','箱型代码'],'choose'],['quantity',['Quantity','数量']],['type',['Type','类型'],'choose'],
    ['rope',['Rope','绳子']],['ties',['Ties','绳结个数']]
  ];
  const sections={
    dg:{labels:['Hazardous Cargo','危险品'],headers:[LABELS.unNo,LABELS.imoClass],columns:dgColumns},
    special:{labels:['Special Container Info','特种箱信息'],headers:[dimensions,overhang],columns:specialColumns},
    reefer:{labels:['Reefer','冷箱信息'],headers:[reeferColumns[0][1],reeferColumns[4][1]],columns:reeferColumns},
    soc:{labels:['SOC','SOC'],headers:[socColumns[0][1],socColumns[2][1]],columns:socColumns},
    hanging:{labels:['HANGERS GARMENTS','挂衣箱'],headers:[hangingColumns[3][1],hangingColumns[4][1]],columns:hangingColumns}
  };
  function detailPath(key,index,field){
    if(key==='reefer')return index===0?'cargo.reefer.'+field:'cargo.extraReefers.'+(index-1)+'.'+field;
    return 'cargo.'+key+'.'+index+'.'+field;
  }
  const ALL_LABELS = new Set(Object.values(LABELS).flat().map(norm));
  for(const section of Object.values(sections))for(const [,labels] of section.columns)for(const label of labels)ALL_LABELS.add(norm(label));
  ['Gross Weight(KGS)','Gross Weight','Net Weight','Package Desc','Package Type','Quantity','DG Info','Container Info','Reefer Info','MSDS'].forEach(x=>ALL_LABELS.add(norm(x)));
  function isTest(request) {
    return Core.isTestDocument(request.document||request,request.taskId);
  }
  function createPlan(request, context, previousAttempt) {
    const {document:doc, route, mode='fill'} = request || {};
    const fillAvailable=request?.fillAvailable===true;
    if (!['fill','submit'].includes(mode)) throw Error('未知执行方式。');
    if(fillAvailable&&mode==='submit')throw Error('已有字段预填仅支持填写。');
    if (!doc?.fields || !route) throw Error('缺少资料或真实船期，请先选择运输方案。');
    if (!text(request.taskId)) throw Error('缺少任务号。');
    if (!context || !context.newBooking || context.kind !== 'NEW_BOOKING' || Object.values(context.identifiers || {}).some(Boolean)) throw Error('仅允许空白新建表单；已有或现有记录禁止修改。');
    if(context.openedTaskId&&text(context.openedTaskId)!==text(request.taskId))throw Error('当前表单由另一票打开，请从本票船期重新进入。');
    if(context.taskMarkers?.some(id=>text(id).toUpperCase()!==text(request.taskId).toUpperCase()))throw Error('当前表单已被另一票资料占用，请从船期页重新进入。');
    if (previousAttempt) throw Error('本票已有保存尝试，须先查单核实；禁止重复保存。');
    if (route.evidence?.source !== 'sitc-visible' || !route.evidence.url || !route.evidence.observedAt || !route.bookable) throw Error('路线缺少真实可订船期的可见页面来源。');
    const f = doc.fields,transfer=route.mode==='TRANSFER';
    if(!transfer&&Core.hasTransshipment(doc)&&Core.transferPortNames(doc.routing.providedPOT).length>1)
      throw Error('托书有多个中转港，请按中转模式重新查询船期。');
    const intent=searchIntent(doc),query=route.evidence.query||{};
    if (!intentMatchesPort(intent.pod,route.delCode||route.podCode,query.pod)) throw Error('客户最终 POD 与实际查询目的地及运输方案不符，请重新查询。');
    if (!intentMatchesPort(intent.pol,route.polCode,query.pol)) throw Error('客户 POL 与实际查询起运港及运输方案不符，请重新查询。');
    if(transfer&&intent.por&&route.porCode&&!intentMatchesPort(intent.por,route.porCode,query.por))throw Error('实际服务 POR 与明确客户接货地或泰国服务接货地不符。');
    const delCode=route.delCode||route.podCode,discharge=Core.movedDischarge(route,context),podCode=discharge?.to||route.podCode;
    for (const [key,expected] of [['pol',route.polCode],['pod',podCode],['del',delCode]]) {
      if (!equal(context[key],expected)) throw Error(`网页 ${key.toUpperCase()} 与所选路径不一致，停止填写。`);
    }
    if(transfer&&route.legs?.length&&!sameTransferLegs(context.transferLegs,route.legs))throw Error('网页中转船段与选择船期时的港口或日期不一致，停止填写。');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text(route.etd)) || (f.etd && f.etd !== route.etd) || text(context.etd).slice(0,10) !== route.etd) throw Error('ETD 日期与资料/真实船期不一致。');
    if (!equal(route.vessel,context.vessel) || (f.vessel && !equal(f.vessel,route.vessel))) throw Error('船名航次发生变化，请重新匹配实际船期。');
    if (!['DIRECT','TRANSFER'].includes(route.mode)) throw Error('实际运输路径尚未确定。');
    const required = context.requiredFields || [];
    const unknown = required.filter(label=>label?.kind!=='schedule-field'&&!ALL_LABELS.has(norm(typeof label === 'string' ? label : label.label)));
    if (unknown.length&&!fillAvailable) throw Error('网站出现未核实必填字段：'+unknown.map(x=>typeof x==='string'?x:x.label).join('、'));
    const missingLegFields=required.filter(field=>field?.kind==='schedule-field'&&field.filled!==true);
    if(missingLegFields.length)throw Error('SITC 船期未带入必要船段字段：'+missingLegFields.map(field=>field.label).join('、'));
    const porRequired = transfer;
    const por = transfer?text(route.porCode || doc.routing?.providedPOR || context.defaults?.por || context.defaults?.['routing.providedPOR'] || context.por):'';
    if (porRequired && !por) throw Error('当前路径必要 POR 接货地无明确依据，请核对。');
    if (transfer && route.porCode && doc.routing?.providedPOR && !intentMatchesPort(doc.routing.providedPOR,route.porCode,query.por)) throw Error('POR 客户明确值与真实服务接货地冲突。');
    const letterVessel=text(request.letterVessel),requireExactLetterVessel=request.requireExactLetterVessel===true;
    if(requireExactLetterVessel&&(!transfer||!/\s+\S*\d\S*$/.test(letterVessel)||vesselKey(letterVessel)!==vesselKey(route.vessel)))
      throw Error('自动中转需要与托书船名航次完整一致的船期。');
    const firstLeg=route.evidence.firstLeg;
    if(context.podEtaFromFirstLeg){
      if(!firstLeg||doc.region!=='ID'||!Core.matchesFirstLegPodEta(firstLeg,context))
        throw Error('请在原订舱明细复核表头日期。');
      if(mode==='submit')throw Error(Core.firstLegArrivalNotice(context));
    }
    if(firstLeg&&(!transfer||!requireExactLetterVessel||!context.transfer||context.openedTaskId!==request.taskId||
       firstLeg.mode!=='DIRECT'||!firstLeg.bookable||firstLeg.evidence?.source!=='sitc-visible'||
       !firstLeg.evidence.rowSignature||firstLeg.evidence.rowSignature!==route.evidence.rowSignature||
       firstLeg.etd!==route.etd||!equal(firstLeg.vessel,route.vessel)||!equal(firstLeg.polCode,route.polCode)||
       !equal(firstLeg.podCode,firstLeg.delCode)||equal(firstLeg.delCode,route.delCode)||
       !route.legs?.length||!matchesSelectedFirstLeg(firstLeg,route.legs[0])||
       request.letterEtd&&request.letterEtd!==firstLeg.etd))
      throw Error('首程表单与本票不一致，请核对船名航次、开航日和最终交货地。');
    const plan={ taskId:request.taskId, mode, fillAvailable, document:clone(doc), route:{...clone(route),...(discharge?{podCode,podEta:discharge.eta,delCode}:{})}, ports:{pol:route.polCode,pod:podCode,del:delCode,por}, transfer, porRequired, testOnly:isTest(request), attachments:request.attachments||[], letterVessel,requireExactLetterVessel };
    // ETD on a selected through service is not necessarily a customer instruction.
    // Only a confirmed undated letter with a full first voyage may use a later ETD.
    plan.allowFirstLegDateShift=!firstLeg&&transfer&&request.allowFirstLegDateShift===true&&request.letterEtd===''&&
      !text(f.etdRaw)&&!!Core.completeVesselVoyage(letterVessel);
    if(doc.region==='TH'&&Core.sectionEnabled(doc,'dg'))Core.applyCargoClassification(plan.document);
    Core.normalizeBookingCargo(plan.document);
    Core.applyIndonesiaCommodityName(plan.document);
    newBookingPlans.add(plan);return plan;
  }
  function documentForPrefill(document,issues){
    const safe=clone(document);
    if(issues.some(issue=>issue.level==='error'&&issue.code?.startsWith('thai-dg-'))){
      // Unresolved declaration, allocation or carrier restriction makes derived grades unreliable.
      safe.containers.forEach(row=>{row.cargoType='';});
      if(safe.cargo.type==='DG')safe.cargo.subtype='';
    }
    for(const issue of issues){
      if(issue.level!=='error')continue;
      if(issue.path==='cargo.reeferMode'&&['nor-conflict','conflict'].includes(issue.code)){
        safe.containers.forEach(row=>{row.cargoType='';});
        safe.cargo.type='';
        continue;
      }
      if(['temperature-unit','dictionary'].includes(issue.code)&&issue.path.endsWith('.temperatureDegree')){
        const row=Core.getPath(safe,issue.path.slice(0,issue.path.lastIndexOf('.')));
        if(row)for(const key of ['temperature','temperatureDegree','minTemperature','maxTemperature'])row[key]='';
        continue;
      }
      if(!['conflict','format','number','dictionary','special-id','fr-mismatch','cargo-conflict','package-conflict','party-name','volume-basis','weight-equality-conflict','cargo-subtype','fr-required','dg-grade','nor-row'].includes(issue.code))continue;
      if(!/^(?:fields\.|containers(?:\.|$)|cargo\.)/.test(issue.path))continue;
      const value=Core.getPath(safe,issue.path);
      if(value!==undefined)Core.setPath(safe,issue.path,Array.isArray(value)?[]:'');
    }
    if(safe.defaultedFields?.commodityName&&!safe.fields.commodity)safe.fields.commodityName='';
    return safe;
  }
  function stable(value) {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
    return value;
  }
  // Hashed by SHA-256 before persistence; the canonical string is never a storage key.
  function fingerprint(request) {
    const d=request.document||{};
    return JSON.stringify(stable({fields:d.fields,cargo:d.cargo,containers:d.containers,routing:d.routing}));
  }
  function readValues(values, aliases) {
    const found=Object.entries(values||{}).filter(([label])=>aliases.some(a=>norm(label)===norm(a))).map(([,v])=>text(v)).filter(Boolean);
    return [...new Set(found)].length===1 ? found[0] : '';
  }
  function intentMatchesPort(requested,actualCode,dictionary) {
    if(!validPortCode(actualCode))return false;
    if(fieldMatches(requested,actualCode))return true;
    return !!dictionary&&validPortCode(dictionary.code)&&fieldMatches(dictionary.code,actualCode)&&
      matchingPortRows(requested,[dictionary]).length===1;
  }
  function finalEta(values) {
    const finalAliases=LABELS.eta,hasFinal=Object.entries(values||{}).some(([label,current])=>finalAliases.some(alias=>equal(label,alias))&&text(current));
    if(hasFinal)return readValues(values,finalAliases);
    const pod=readValues(values,LABELS.pod),del=readValues(values,LABELS.del);
    return pod&&del&&equal(pod,del)?readValues(values,LABELS.podEta):'';
  }
  function bookingDetailParams(href) {
    try {
      const url=new URL(href),[path,query]=url.hash.slice(1).split('?');
      if(url.origin!=='https://ebusiness.sitcline.com'||url.pathname!=='/'||path!=='/bookingSpace/bookingSpaceDetail')return null;
      return new URLSearchParams(query);
    }catch{return null;}
  }
  function bookingDetailId(href) {
    const ids=bookingDetailParams(href)?.getAll('id')||[];
    return ids.length===1&&/^\d{15,22}$/.test(ids[0])?ids[0]:'';
  }
  const isDraftStatus=status=>['DRAFT','草稿'].some(label=>equal(status,label));
  function visibleDraftStatus() {
    const marks=all('.status-container.main-status .status-text').filter(mark=>visible(mark)&&isDraftStatus(mark.textContent));
    return marks.length===1?'DRAFT':'';
  }
  function extractRecord(scope, expected={}) {
    if (!scope || !['current-record','list-row'].includes(scope.kind)) return null;
    const read=key=>readValues(scope.values,LABELS[key]||[]);
    const siteBookingNo=MyBooking.siteNumber(readValues(scope.values,['BK NO.','订舱号']));
    const application=read('applicationNo')||siteBookingNo, booking=read('carrierBookingNo')||siteBookingNo, bill=read('billOfLadingNo');
    const applicationNo=/^EGBK[A-Z0-9]+$/i.test(application)?application:'';
    const carrierBookingNo=/^BKSIT[A-Z0-9]+$/i.test(booking)?booking:'';
    const billOfLadingNo=bill&&bill!==siteBookingNo&&!/^(EGBK|BKSIT)/i.test(bill)&&/^[A-Z0-9][A-Z0-9\-/]{3,39}$/i.test(bill)?bill:'';
    const status=read('status');
    const draftId=scope.kind==='current-record'&&isDraftStatus(status)?bookingDetailId(scope.source?.url):'';
    const identifiers={applicationNo,carrierBookingNo,billOfLadingNo,draftId,...(siteBookingNo?{siteBookingNo}:{})};
    const known=Object.entries(expected||{}).filter(([k,v])=>k in identifiers&&text(v));
    if (scope.kind==='list-row'&&!known.length) return null;
    if (known.some(([k,v])=>text(identifiers[k]).toUpperCase()!==text(v).toUpperCase())) return null;
    const identity=applicationNo||carrierBookingNo||billOfLadingNo||siteBookingNo||draftId;
    if (!identity || !scope.source?.url || !scope.source?.observedAt) return null;
    return {applicationNo,carrierBookingNo,billOfLadingNo,...(siteBookingNo?{siteBookingNo}:{}),...(draftId?{draftId}:{}),status,confirmationVerified:/^(ACCEPTED|CONFIRMED|BOOKING CONFIRMED|订舱已确认|确认订舱|已确认)$/i.test(status),routeName:read('lane'),vessel:read('vessel'),etd:read('etd'),eta:finalEta(scope.values),containers:clone(scope.containers||[]),source:{kind:'sitc-visible',url:scope.source.url,observedAt:scope.source.observedAt,verified:true,recordIdentity:identity}};
  }
  function verifyScheduleRow(route, signature) {
    if (!route?.evidence?.rowSignature || route.evidence.rowSignature!==signature) throw Error('可见船期行内容已变化，请重新搜索并选择。');
    return true;
  }
  function parseScheduleCells(headers,cells) {
    const values=Object.fromEntries(headers.map((h,i)=>[h,text(cells[i])])),read=aliases=>readValues(values,aliases);
    const ports=read(['POL → POD','POL -> POD','POL POD','起运港 → 目的港','起运港 目的港','起运港→目的港']),times=read(['POL ETD → POD ETA','POL ETD -> POD ETA','POL ETD POD ETA','开航时间 → 抵港时间','开航时间 抵港时间','开航时间→抵港时间']);
    const portPair=ports.match(/^POL\s*:?\s*([\s\S]+?)\s*POD\s*:?\s*([\s\S]+)$/i),timePair=times.match(/^POL\s*ETD\s*:?\s*(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?)\s*POD\s*ETA\s*:?\s*(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?)$/i);
    const pol=read(['POL','Port of Loading','起运港','起始港'])||text(portPair?.[1]),pod=read(['POD','Port of Discharge','目的港'])||text(portPair?.[2]),del=read(['DEL','Place of Delivery','Final Destination','交货地'])||pod;
    const podEta=read(['POD ETA','ETA'])||text(timePair?.[2]);
    return {pol,pod,del,vessel:read(['VVL','Vessel/Voyage','Vessel / Voyage','船名航次']),etd:read(['POL ETD','ETD'])||text(timePair?.[1]),podEta,eta:read(['DEL ETA','Final ETA'])||(equal(del,pod)?podEta:''),lane:read(['Lane','Service','Route','航线']),terminal:read(['Terminal','码头']),rowNumber:read(['No.','#','序号']),por:read(['POR','Place of Receipt','接货地']),mode:read(['Mode','Shipping Mode','运输模式'])};
  }
  function matchesSavedTask(record,values,request) {
    const markers=MyBooking.taskMarkers(readValues(values,LABELS.remark));
    return !!record&&markers.length===1&&markers[0].toUpperCase()===text(request.taskId).toUpperCase()&&equal(record.vessel,request.route.vessel)&&text(record.etd).slice(0,10)===request.route.etd;
  }
  function searchIntent(doc,scheduleQuery) {
    const service=text(doc.routing?.service).toUpperCase(),feeder={SHT:'THSHT',TPT:'THTPT',LKB:'THLKB'};
    const explicit=feeder[service];
    if(explicit&&doc.routing?.providedPOR&&!equal(explicit,doc.routing.providedPOR))throw Error('客户明确 POR 与所选泰国服务接货地冲突，请核对。');
    const intent={pol:explicit?'THLCH':service==='PAT'?'THBKK':doc.fields.pol,pod:doc.fields.pod,por:service==='PAT'?'':text(doc.routing?.providedPOR||explicit),modes:explicit?['TRANSFER']:service==='PAT'?['DIRECT']:['DIRECT','TRANSFER']};
    if(scheduleQuery===undefined&&Core.hasTransshipment(doc)){
      if(service==='PAT')throw Error('PAT 服务应选择直达。');
      intent.pot=text(doc.routing.providedPOT);intent.modes=['TRANSFER'];intent.por||=intent.pol;
    }
    if(scheduleQuery!==undefined){
      const mode=text(scheduleQuery.mode).toUpperCase();
      if(!['DIRECT','TRANSFER'].includes(mode))throw Error('请先明确选择直达或中转模式。');
      if((explicit&&mode!=='TRANSFER')||(service==='PAT'&&mode!=='DIRECT'))throw Error('所选直达/中转模式与泰国码头服务不一致，请核对。');
      const por=mode==='TRANSFER'?text(scheduleQuery.por||intent.por):'';
      if(mode==='TRANSFER'&&!por)throw Error('中转查询必须先填写 POR 接货地。');
      if(explicit&&!equal(por,explicit))throw Error('POR 接货地与所选泰国服务不符。');
      const pot=text(scheduleQuery.pot??doc.routing?.providedPOT);
      if(pot&&mode!=='TRANSFER')throw Error('已提供中转港 POT，请选择中转。');
      if(pot&&Core.transferPortNames(pot).length>1)throw Error('船期筛选只能选一个中转港。多个中转港请按顺序填入托书中转港。');
      if(pot)intent.pot=pot;
      intent.modes=[mode];intent.por=por;
    }
    return intent;
  }
  function leaving(el) {
    for(let node=el;node;node=node.parentElement){
      const name=node.className;
      if(typeof name==='string'&&/-leave-active\b/.test(name))return true;
    }
    return false;
  }
  // A Vue leave transition never finishes in a background tab, so a closed dialog or dropdown stays in the page with a *-leave-active class.
  function visible(el){
    if(!el||!el.getClientRects().length)return false;
    const style=root.getComputedStyle(el);
    return style.visibility!=='hidden'&&style.display!=='none'&&!leaving(el);
  }
  const all = (selector, scope=root.document) => scope ? [...scope.querySelectorAll(selector)] : [];
  const value = el => el?.isContentEditable ? text(el.innerText) : text(el?.value ?? el?.textContent);
  const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
  async function wait(check,message,timeout=7000) { const started=Date.now(); do { const result=check(); if(result)return result; await delay(120); } while(Date.now()-started<timeout); throw Error(message); }
  const buttons = (name, scope=root.document) => all('button,a[role="button"]',scope).filter(el=>visible(el)&&equal(el.textContent,name));
  const namedButtons = (names,scope=root.document) => all('button,a[role="button"]',scope).filter(el=>visible(el)&&names.some(name=>equal(text(el.textContent).replace(/[\uE000-\uF8FF]/g,''),name)));
  const bookingButtons = scope => namedButtons(['Booking','订舱'],scope);
  const bookingDisabled = button => button.disabled || button.matches?.('[disabled],[aria-disabled="true"],.is-disabled');
  const searchButtons = scope => namedButtons(['Search','查询'],scope);
  function unique(items,message) { if(items.length!==1)throw Error(message);return items[0]; }
  function form() {
    const forms=all('form').filter(el=>{
      if(!visible(el))return false;
      const labels=all('label',el);
      return labels.some(l=>LABELS.vessel.some(alias=>equal(l.textContent,alias)))&&
        !labels.some(l=>['Start Date','起始时间'].some(alias=>equal(l.textContent,alias)));
    });
    return forms.length===1?forms[0]:null;
  }
  function formItems(scope=form()) { return all('.el-form-item',scope).filter(visible); }
  const itemLabel=item=>text(item.querySelector('label')?.textContent);
  function findItem(aliases,scope=form(),optional=false,items=all('.el-form-item',scope)) {
    // Reading layout for every unrelated field after a write forces a full
    // reflow. Match label text first and check visibility only for candidates.
    const names=aliases.map(norm);
    const matches=items.filter(el=>names.includes(norm(itemLabel(el)))&&visible(el));
    if(optional&&!matches.length)return null;
    return unique(matches,`网页字段 ${aliases.join('/')} 不存在或定位不唯一，停止操作。`);
  }
  function transferControl(scope,items) {
    const item=findItem(LABELS.transfer,scope,true,items);
    const labeled=all('label',scope).filter(label=>LABELS.transfer.some(name=>equal(label.textContent,name))&&visible(label))
      .flatMap(label=>all('input[type="checkbox"]',label));
    const matches=[...new Set([...all('input[type="checkbox"]',item),...labeled])];
    return matches.length===1?matches[0]:null;
  }
  function inputFor(item) { return unique(all('input:not([type="hidden"]),textarea,select,[contenteditable="true"]',item).filter(visible),'字段控件未知或不唯一，请人工核实。'); }
  function bookingPortInput(inputs) {
    const named=inputs.filter(input=>input.name==='port');
    if(named.length===1)return named[0];
    const codes=inputs.filter(input=>validPortCode(value(input)));
    return codes.length===1?codes[0]:inputs.length===1?inputs[0]:null;
  }
  const bookingPortKeys=['pol','pod','por','del'];
  const labeledInputs=item=>all('input:not([type="password"]):not([type="hidden"]),textarea,select',item).filter(visible);
  const inLegTable=item=>!!item.closest?.('table,.el-table');
  function field(key,scope=form(),optional=false) { const item=findItem(LABELS[key]||[key],scope,optional); return item?inputFor(item):null; }
  const portLabels=new Set(bookingPortKeys.flatMap(key=>LABELS[key]).map(norm));
  const dateLabels=new Set([...LABELS.etd,...LABELS.podEta,...LABELS.eta].map(norm));
  const scheduleLabels=new Set(['applicationNo','carrierBookingNo','billOfLadingNo','status','remark',
    ...bookingPortKeys,'vessel','etd','eta','podEta','transfer'].flatMap(key=>LABELS[key]).map(norm));
  function labeledValues(scope,items=all('.el-form-item',scope),allowed) {
    const values={};
    for(const item of items) {
      const label=itemLabel(item),key=norm(label);
      if(!label||allowed&&!allowed.has(key)||!visible(item))continue;
      // Transfer rows can use the same Chinese date labels as the header.
      if(dateLabels.has(key)&&inLegTable(item))continue;
      const inputs=labeledInputs(item);
      const control=portLabels.has(key)?bookingPortInput(inputs):inputs.length===1?inputs[0]:null;
      if(label&&control) values[label]=value(control);
      else if(label&&!inputs.length){
        const editors=all('[contenteditable="true"]',item).filter(visible),content=item.querySelector('.el-form-item__content');
        if(editors.length===1)values[label]=value(editors[0]);
        else if(!editors.length&&content&&!content.querySelector('button,table'))values[label]=text(content.textContent);
      }
    }
    for(const dt of all('dt',scope)){const dd=dt.nextElementSibling;if(dd?.tagName==='DD')values[text(dt.textContent)]=text(dd.textContent);}
    return values;
  }
  function pageSource() { return {url:root.location?.href||'',observedAt:new Date().toISOString()}; }
  function requiredItems(scope=form(),items=all('.el-form-item',scope)) {
    return items.filter(el=>(el.classList.contains('is-required')||el.classList.contains('is-error')||all('[required],[aria-required="true"]',el).length)&&visible(el));
  }
  function requiredFields(scope=form()) {
    return requiredItems(scope).map(el=>text(el.querySelector('label')?.textContent)||'(无标签必填控件)');
  }
  // Only index the fixed label vocabulary. Required state, inputs and values
  // are always read from the current form. First alias wins, including Size(CBM).
  function descriptorPaths(){
    const special={unNo:LABELS.unNo,imoClass:LABELS.imoClass,packageGroup:LABELS.packageGroup,properShippingName:LABELS.properShippingName,chemicalName:LABELS.chemicalName,emsCode:LABELS.emsCode,emergencyTel:LABELS.emergencyTel,quantity:LABELS.quantity,grossWeight:['Gross Weight(KGS)','Gross Weight'],netWeight:['Net Weight(KGS)','Net Weight'],packageType:LABELS.packageType,packageDesc:LABELS.packageDesc,packagingCode:LABELS.packagingCode,casNo:LABELS.casNo,size:LABELS.size,contactName:LABELS.contactName,contactNumber:LABELS.contactNumber,contactType:LABELS.contactType,limitedQuantity:LABELS.limitedQuantity};
    const dedicated=new Set(['unNo','imoClass','packageGroup','properShippingName','chemicalName','emsCode','emergencyTel','packagingCode','casNo','contactName','contactNumber','contactType','limitedQuantity']);
    const base=new Set(['actualShipper','bookingParty','transportTerms','payType','billType','freeTime','commodity','commodityName','shippingMark','packages','packageType','packageDesc','grossWeight','netWeight','volume','hsCode','remark','priceRemark','vessel','etd']);
    const reefer=new Set(['temperature','temperatureDegree','ventilationMode','ventilation','ventilationUnit','humidity','humidityControl','precooling','drainHole','equipmentRequirements']);
    const custom={por:'routing.providedPOR',pol:'route.polCode',pod:'route.podCode',del:'route.delCode',eta:'route.eta',transfer:'route.mode',containerType:'containers.0.type',quantity:'containers.0.quantity',cargoType:'cargo.type',shipperName:'fields.shipper',shipperAddress:'fields.shipper',consigneeName:'fields.consignee',consigneeAddress:'fields.consignee',notifyName:'fields.notify',notifyAddress:'fields.notify'};
    const normal=new Map(),dangerous=new Map();
    for(const [key,names] of Object.entries(special)){
      for(const name of names){
        const alias=norm(name),path='cargo.dg.*.'+key;
        if(!dangerous.has(alias))dangerous.set(alias,path);
        if(dedicated.has(key)&&!normal.has(alias))normal.set(alias,path);
      }
    }
    for(const [key,names] of Object.entries(LABELS)){
      const path=base.has(key)?'fields.'+key:reefer.has(key)?'cargo.reefer.'+key:custom[key];
      for(const name of names)if(!normal.has(norm(name)))normal.set(norm(name),path);
    }
    return {normal,dangerous};
  }
  const fieldPaths=descriptorPaths();
  function requiredDescriptor(label,{dg=false}={}) {
    const alias=norm(label);
    if(alias==='MSDS')return {label,kind:'attachment',attachmentKind:'MSDS',path:'attachments.msds'};
    const path=(dg&&fieldPaths.dangerous.get(alias))||fieldPaths.normal.get(alias);
    return path?{label,path}:{label,kind:'unknown'};
  }
  const requiredControls=item=>all('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]),textarea,select,[contenteditable="true"]',item).filter(visible);
  const containerColumns={containerType:'type',quantity:'quantity',cargoType:'cargoType'};
  const legColumns={from:['Port From','起始港'],to:['Port To','抵达港'],etd:['Sailling Date','Sailing Date','开航时间'],eta:['To ETA','抵港时间'],voyageLeg:['Voyage Leg','航段']};
  const requiredLegColumns=[['Trip No','程次'],['Line Type','干支线'],['Lane','航线'],['Vessel Code','船舶代码'],['Vessel Name','船舶名称'],['Voyage No','航次'],legColumns.voyageLeg,legColumns.from,legColumns.to,['Carrier','承运人']];
  const matchingLabel=(label,aliases)=>[].concat(aliases).some(alias=>equal(label,alias));
  const hasHeaders=(headers,columns)=>columns.every(aliases=>headers.some(header=>matchingLabel(header,aliases)));
  function descriptorForItem(item) {
    const table=item.closest?.('.el-table')||item.closest?.('table'),headers=table?scheduleHeaders(table):[];
    const contains=label=>headers.some(header=>equal(header,label));
    const label=text(item.querySelector('label')?.textContent);
    const cell=item.closest?.('td'),row=cell?.closest?.('tr');
    const column=headers[cell?.cellIndex],index=row?.sectionRowIndex;
    if(column&&Number.isInteger(index)&&index>=0){
      for(const [sectionKey,section] of Object.entries(sections)){
        if(!hasHeaders(headers,section.headers))continue;
        const entries=section.columns.filter(([,aliases])=>matchingLabel(column,aliases));
        const items=all('.el-form-item',cell).filter(visible);
        const columnField=entries.length===1?entries[0]:entries.find(([, , ,position,total])=>total===items.length&&position===items.indexOf(item));
        if(columnField)return {label:columnField[1][0],path:detailPath(sectionKey,index,columnField[0])};
      }
      const containerKey=Object.keys(containerColumns).find(key=>LABELS[key].some(alias=>equal(column,alias)));
      if(containerKey&&Object.keys(containerColumns).every(key=>LABELS[key].some(contains))){
        return {label:LABELS[containerKey][0],path:'containers.'+index+'.'+containerColumns[containerKey]};
      }
      const legColumn=requiredLegColumns.find(aliases=>matchingLabel(column,aliases));
      if(!label&&legColumn&&hasHeaders(headers,[...requiredLegColumns,legColumns.etd,legColumns.eta])){
        const inputs=requiredControls(item);
        const port=legColumn===legColumns.from||legColumn===legColumns.to;
        return {label:text(column.replace(/^\*\s*/,''))+'（中转第 '+(index+1)+' 段）',kind:'schedule-field',filled:port?!!value(bookingPortInput(inputs)):inputs.length===1&&!!value(inputs[0])};
      }
    }
    const dg=headers.some(h=>LABELS.unNo.some(alias=>equal(alias,h)))&&headers.some(h=>LABELS.imoClass.some(alias=>equal(alias,h)));
    return requiredDescriptor(label||(dg&&column?text(column.replace(/^\*\s*/,'')):'(无标签必填控件)'),{dg});
  }
  function missingRequiredFields(scope,uploadProofs=[]) {
    const missing=[];
    for(const item of requiredItems(scope)) {
      const descriptor=descriptorForItem(item),label=descriptor.label;
      if(item.classList.contains('is-error')){missing.push({...descriptor,validationError:text(item.querySelector('.el-form-item__error')?.textContent)});continue;}
      if(descriptor.kind==='unknown'){missing.push(descriptor);continue;}
      if(descriptor.kind==='schedule-field'){if(!descriptor.filled)missing.push(descriptor);continue;}
      if(descriptor.kind==='attachment') {
        const files=all('input[type="file"]',item),successful=all('.el-upload-list__item.is-success',item).filter(visible);
        const selected=files.length===1?[...(files[0].files||[])]:[];
        const verified=files.length===1&&uploadProofs.some(proof=>proof.input===files[0]&&proof.originalSelected===true&&(!selected.length||selected.some(file=>file.name===proof.name&&file.size===proof.size))&&successful.some(entry=>entry===proof.successEntry&&text(entry.textContent).includes(proof.name)));
        if(!verified&&!(!files.length&&/MSDS/i.test(label)&&uploadProofs.some(proof=>proof.dialog&&proof.time&&proof.originalSelected)))missing.push(descriptor);
        continue;
      }
      const controls=requiredControls(item);
      if(bookingPortKeys.some(key=>LABELS[key].some(alias=>equal(alias,label)))){
        if(!value(bookingPortInput(controls)))missing.push(descriptor);
        continue;
      }
      if(!controls.length||controls.some(control=>!value(control)))missing.push(descriptor);
    }
    return missing;
  }
  function requiredLocation(descriptor){
    const match=/^cargo\.(dg|special|soc|hanging|extraReefers|reefer)\.(?:(\d+)\.)?(\w+)$/.exec(descriptor.path||'');
    if(match){
      const [,key,row,field]=match,section=sections[key==='extraReefers'?'reefer':key];
      const col=section.columns.find(([name])=>name===field);
      const label=key==='special'?Core.specialFields[field]?.[0]:key==='dg'?Core.dgLabels[field]:null;
      return section.labels[1]+'第 '+(Number(row||0)+(key==='extraReefers'?2:1))+' 行 · '+(label||col?.[1][1]||descriptor.label);
    }
    return Core.containerFieldLocation(descriptor.path)||descriptor.label;
  }
  function requiredMissing(scope=form(),uploadProofs=[]) {
    return missingRequiredFields(scope,uploadProofs).map(requiredLocation);
  }
  function missingFieldNotice(descriptor) {
    const location=Core.containerFieldLocation(descriptor.path)||(/^cargo\.(dg|special|soc|hanging|reefer|extraReefers)\./.test(descriptor.path||'')?requiredLocation(descriptor):'');
    if(location)return {path:descriptor.path,message:descriptor.validationError?location+' · '+descriptor.validationError:location+'在 SITC 网页未填入。'};
    const path=descriptor.kind==='schedule-field'?'route.legs':
      /^(?:fields|cargo\.reefer|route|routing)\./.test(descriptor.path||'')?descriptor.path:undefined;
    return {path,label:descriptor.label,message:'SITC 必填 · '+descriptor.label};
  }
  function inspectPage({scheduleOnly=false}={}) {
    if(!root.document)return {kind:'UNAVAILABLE',newBooking:false,identifiers:{},requiredFields:[],defaults:{}};
    if(all('input[type="password"]').some(visible))return {kind:'LOGIN_REQUIRED',newBooking:false,identifiers:{},requiredFields:[],defaults:{}};
    if(MyBooking.isListPage())return {kind:'BOOKING_LIST',newBooking:false,identifiers:{},requiredFields:[],defaults:{},url:root.location.href};
    const current=form();
    if(!current)return {kind:searchForm()?'SCHEDULE_SEARCH':bookingTables().length?'BOOKING_LIST':'UNSUPPORTED',newBooking:false,identifiers:{},requiredFields:[],defaults:{},url:root.location?.href||''};
    // This list is local to one synchronous read. Never keep controls across
    // a write, a Vue update or the next pre-save verification.
    const items=all('.el-form-item',current);
    const values=labeledValues(current,items,scheduleOnly?scheduleLabels:ALL_LABELS),read=key=>readValues(values,LABELS[key]);
    const detailId=bookingDetailId(root.location?.href),draft=visibleDraftStatus();
    const identifiers={applicationNo:read('applicationNo'),carrierBookingNo:read('carrierBookingNo'),billOfLadingNo:read('billOfLadingNo'),...(detailId&&draft?{draftId:detailId}:{})};
    // Any identifier, even an unknown future format, prevents writing existing records.
    const hasRecordId=bookingDetailParams(root.location?.href)?.getAll('id').some(text);
    const newBooking=namedButtons(SAVE_BUTTONS.draft).length===1&&!hasRecordId&&!draft&&!Object.values(identifiers).some(Boolean)&&!read('status');
    const check=transferControl(current,items);
    const required=scheduleOnly?[]:requiredItems(current,items).map(descriptorForItem);
    const defaults=scheduleOnly?{}:{por:read('por'),billType:read('billType'),freeTime:read('freeTime')};
    if(!scheduleOnly)for(const [label,currentValue]of Object.entries(values)){const descriptor=requiredDescriptor(label);if(descriptor.path&&!descriptor.path.includes('*')&&!descriptor.kind&&currentValue)defaults[descriptor.path]=currentValue;}
    const transferLegs=readTransferLegs(current),transfer=check?check.checked:transferLegs.length>=2?true:null;
    const taskMarkers=MyBooking.taskMarkers(read('remark'));
    const openedTaskId=openedSchedule?.form===current&&openedSchedule.url===root.location.href?openedSchedule.taskId:'';
    const page={kind:newBooking?'NEW_BOOKING':'EXISTING_BOOKING',newBooking,accountHint:'当前员工会话',vessel:read('vessel'),etd:read('etd'),eta:finalEta(values),podEta:read('podEta'),pol:read('pol'),pod:read('pod'),por:read('por'),del:read('del'),transfer,transferLegs:transfer?transferLegs:[],requiredFields:required,requiredFieldLabels:required.map(x=>x.label),defaults,identifiers,taskMarkers,openedTaskId,url:root.location.href};
    if(newBooking&&page.transferLegs.length>=2){
      const prepared=openedSchedule?.preparedItinerary;
      if(prepared?.lockedPodEta&&isLockedFirstArrival(page,openedSchedule,prepared,items)){
        page.podEtaFromFirstLeg=true;
        page.headerArrival={port:page.pod,date:page.podEta,leg:page.transferLegs.find(leg=>equal(leg.to,page.pod)).eta};
      }
      const warnings=transferDateConflicts(page);
      if(warnings.length===1&&Core.keepsFirstArrival(page)){
        page.arrivalNotice=Core.headerArrivalNotice(page);
        // SITC-JIAXIANG shows both dates before the submission and takes the last leg's date for the receipt.
        page.headerArrival={port:page.pod,date:page.podEta,leg:page.transferLegs.at(-1).eta};
      }else if(warnings.length)page.transferDateWarnings=warnings;
    }
    return page;
  }
  function setText(input,expected,blur=true) {
    if(!input)throw Error('网页缺少目标输入框。');
    const siteEditor=input.isContentEditable&&input.classList.contains('inputText')&&!input.classList.contains('non-editable');
    if(fieldMatches(value(input),expected)&&!siteEditor)return;
    if(input.disabled||input.readOnly||input.classList.contains('non-editable'))throw Error('字段为禁用/字典控件，不能直接填入 '+expected);
    input.focus();
    if(input.isContentEditable){
      input.textContent=String(expected);
      input.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:String(expected)}));
      // SITC light-input commits via compositionend or native blur, not input.
      // A background tab may have no native focus transition to trigger blur.
      if(siteEditor)input.dispatchEvent(new Event('compositionend',{bubbles:true}));
    }
    else { const proto=input.tagName==='TEXTAREA'?root.HTMLTextAreaElement.prototype:root.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(input,String(expected));input.dispatchEvent(new Event('input',{bubbles:true})); }
    input.dispatchEvent(new Event('change',{bubbles:true}));if(blur)input.blur();
  }
  async function choose(input,expected,{dictionary=false,optionKey}={}) {
    const matches=actual=>bookingValueMatches(optionKey,actual,expected);
    if(selectionMatches(input,optionKey,expected))return;
    if(input.disabled)throw Error('下拉/字典字段已禁用：'+expected);
    if(input.tagName==='SELECT') {
      const option=unique([...input.options].filter(o=>!o.disabled&&
        (optionKey?[o.textContent,o.value].some(matches):equal(o.textContent,expected)||equal(o.value,expected))),`字典 ${expected} 无唯一选项`);
      input.value=option.value;input.dispatchEvent(new Event('change',{bubbles:true}));return;
    }
    if(dictionary&&input.name==='glPackType'&&input.closest('.gl-associate')){
      await choosePackageType(input,expected);
      return;
    }
    const item=input.closest('.el-form-item,td,.cell');
    const select=input.closest('.el-select');
    if(!dictionary&&!select)throw Error('无法识别下拉控件：'+expected);
    const popups=()=>all(optionKey?'.el-select-dropdown,[role="listbox"]':'.el-select-dropdown,.el-autocomplete-suggestion,[role="listbox"],.el-dialog').filter(visible);
    const alreadyOpen=new Set(optionKey?popups():[]);
    const ownedIds=new Set([input,select].filter(Boolean).flatMap(el=>['aria-controls','aria-owns']
      .flatMap(attr=>text(el.getAttribute?.(attr)).split(/\s+/).filter(Boolean))));
    input.click();
    if(dictionary){await wait(()=>!input.readOnly,'字典未进入可查询状态');setText(input,expected,false);}
    const candidate=await wait(()=>{
      const opened=popups().filter(p=>!optionKey||!alreadyOpen.has(p)||select?.contains?.(p)||ownedIds.has(p.id));
      const candidates=[...new Set(opened.flatMap(p=>all('.el-select-dropdown__item,[role="option"],.el-autocomplete-suggestion__list li,tbody tr',p)))].filter(el=>
        visible(el)&&!el.classList.contains('is-disabled')&&el.getAttribute?.('aria-disabled')!=='true'&&
        (matches(el.textContent)||all('td,span',el).some(c=>matches(c.textContent))));
      if(candidates.length<2)return candidates[0]||null;
      const exact=candidates.filter(el=>fieldMatches(el.textContent,expected));
      return exact.length===1?exact[0]:null;
    },`字典 ${expected} 未找到唯一候选；停止并保留当前资料。`);
    candidate.click();
    await wait(()=>selectionMatches(input,optionKey,expected),`字段 ${item?.querySelector('label')?.textContent||expected} 回读不一致`);
  }
  async function choosePackageType(input,expected) {
    const control=input.closest('.gl-associate'),popup=control.querySelector('.el-select-dropdown');
    if(!popup)throw Error('未找到包装类型字典。');
    input.click();input.focus();
    await wait(()=>visible(popup)&&!input.readOnly,'包装类型字典未进入可查询状态。');
    setText(input,expected,false);
    input.dispatchEvent(new Event('keyup',{bubbles:true}));
    const row=await wait(()=>{
      const heads=all('.gl-associate-thead .gl-associate-th',popup);
      const codeColumn=heads.findIndex(head=>['Packaging type','Package Type','包装类型'].some(label=>equal(head.textContent,label)));
      if(codeColumn<0||all('.gl-associate-loading',popup).some(visible))return null;
      const matches=all('.gl-associate-tbody .el-select-dropdown__item',popup).filter(item=>visible(item)&&
        fieldMatches(all('.gl-associate-td',item)[codeColumn]?.textContent,expected));
      return matches.length===1?matches[0]:null;
    },`包装类型字典中没有唯一的 ${expected} 代码。`);
    row.click();
    await wait(()=>!visible(popup)&&fieldMatches(value(input),expected),'包装类型选择未回读。');
  }
  const selectedPortDictionaries=new WeakMap();
  function portTags(input) {
    const select=input.closest?.('.el-select');
    return select?all('.el-select__tags .el-tag,.el-select__selection .el-tag',select).filter(visible):[];
  }
  function selectedPortValues(input) {
    const tags=portTags(input);
    const selected=tags.map(tag=>text(tag.querySelector('.el-tag__content')?.textContent||tag.textContent).replace(/[×✕]$/,'').trim()).filter(Boolean);
    return selected.length?selected:[value(input)].filter(Boolean);
  }
  const portPopups=()=>all('.el-dialog,.el-popover,[role="dialog"],.el-select-dropdown,[role="listbox"]').filter(visible);
  const PORT_CODE_LABELS=['Code','Port Code','代码','港口代码'];
  const PORT_NAME_LABELS=['Name','Port Name','English Name','名称','港口名称','英文名称','港口英文名称'];
  const portKeyword=value=>text(Ports.qualifiedName(value)?.port||value).replace(/[-_]+/g,' ').replace(/\s+/g,' ').trim();
  function matchingPortRows(requested,ports) {
    const exact=value=>{
      const codes=ports.filter(port=>equal(value,port.code));
      return codes.length?codes:ports.filter(port=>[port.name,port.localName].some(name=>equal(value,name)));
    };
    const qualified=Ports.qualifiedName(requested);
    if(!qualified?.explicit){
      const matches=exact(requested);
      if(matches.length||!qualified)return matches;
    }
    const matches=exact(qualified.port).filter(port=>!port.country||port.country===qualified.country);
    return matches.length===1&&matches[0].country===qualified.country?matches:[];
  }
  function portCells(row,cells,headings) {
    const idx=aliases=>headings.findIndex(heading=>aliases.some(alias=>equal(alias,heading)));
    const code=text(cells[idx(PORT_CODE_LABELS)]?.textContent);
    const name=text(cells[idx(PORT_NAME_LABELS)]?.textContent);
    const localName=text(cells[idx(['Port Name(CN)','港口名称(CN)'])]?.textContent);
    const country=text(cells[idx(['Country Code','国家代码'])]?.textContent).toUpperCase();
    return validPortCode(code)&&name?{row,code,name,...(localName?{localName}:{}),...(/^[A-Z]{2}$/.test(country)?{country}:{})}:null;
  }
  function associatePortRows(popup) {
    const columns=all('.gl-associate-thead .gl-associate-th',popup)
      .filter(cell=>!cell.classList.contains('gl-associate-th-checkbox'));
    if(columns.length!==4||all('.gl-associate-loading',popup).some(visible))return [];
    return all('.gl-associate-tbody .el-select-dropdown__item',popup).filter(visible).flatMap(row=>{
      const cells=all('.gl-associate-td',row).filter(cell=>!cell.classList.contains('gl-associate-td-checkbox'));
      const [country,code,name,localName]=cells.map(cell=>text(cell.textContent));
      if(cells.length!==4||!name||!validPortCode(code))return [];
      return [{row,code,name,...(localName?{localName}:{}),...(/^[A-Z]{2}$/.test(country)?{country}:{})}];
    });
  }
  function portCandidate(requested) {
    const candidates=new Map();
    const add=match=>{if(match)candidates.set(match.row,match);};
    for(const popup of portPopups()){
      if(all('.gl-associate-thead .gl-associate-th',popup).length){
        for(const match of associatePortRows(popup))add(match);
        continue;
      }
      for(const table of all('.el-table,table',popup).filter(t=>!t.parentElement?.closest('.el-table'))){
        const headers=tableHeaders(table);
        for(const row of bodyRows(table))add(portCells(row,all('td',row),headers));
      }
      // SITC's keyword dropdown also renders its visible dictionary as rows of DIV cells.
      const groups=all('div',popup).filter(visible);
      const childrenOf=group=>[...(group.children||[])].filter(visible);
      const headers=groups.map(childrenOf).filter(cells=>cells.some(c=>PORT_CODE_LABELS.some(a=>equal(a,c.textContent)))&&
        cells.some(c=>PORT_NAME_LABELS.some(a=>equal(a,c.textContent))));
      if(headers.length===1){
        const labels=headers[0].map(cell=>text(cell.textContent));
        for(const row of groups){
          const cells=childrenOf(row);
          if(cells.length===labels.length)add(portCells(row,cells,labels));
        }
      }
      for(const option of all('.el-select-dropdown__item,[role="option"]',popup).filter(visible)){
        const parts=text(option.innerText||option.textContent).split(/\n/).map(text).filter(Boolean);
        const code=parts.find(validPortCode),name=parts.find(p=>p!==code);
        if(code&&name&&!candidates.has(option))add({row:option,code,name});
      }
    }
    const matches=matchingPortRows(requested,[...candidates.values()]);
    return matches.length===1?matches[0]:null;
  }
  async function portDictionary(input,requested,{requireName=false}={}) {
    const prior=selectedPortDictionaries.get(input),selected=selectedPortValues(input);
    if(selected.length===1&&equal(selected[0],requested)&&input.readOnly&&validPortCode(requested)){if(prior&&equal(prior.code,requested))return clone(prior);if(!requireName)return {code:text(requested).toUpperCase(),name:''};}
    if(input.disabled)throw Error('港口字典控件禁用。');
    if(selected.length>1)throw Error('港口字典选中了多个接货地，请先核对唯一 POR。');
    const select=input.closest?.('.el-select'),tags=portTags(input);
    if(tags.length&&selected.length===1&&!equal(selected[0],requested)){
      const close=unique(all('.el-tag__close',tags[0]).filter(visible),'当前接货地无法明确替换，请先在网站选择正确 POR。');close.click();
      await wait(()=>!all('.el-select__tags .el-tag,.el-select__selection .el-tag',select).some(visible),'旧接货地未清除，停止添加新的 POR。');
    }
    const magnifier=select?.querySelector?.('.el-icon-search');
    if(visible(magnifier)&&input.readOnly)magnifier.click();
    else input.click();
    input.focus?.();
    const aliases=validPortCode(Ports.qualifiedName(requested)?.port||requested)?PORT_CODE_LABELS:PORT_NAME_LABELS;
    const ready=await wait(()=>{
      const editable=(select?all('input',select):[input]).filter(control=>visible(control)&&!control.readOnly&&!control.disabled&&control.type!=='hidden');
      if(editable.length===1)return {keyword:editable[0]};
      if(portCandidate(requested))return {visibleMatch:true};
      const queries=portPopups().flatMap(popup=>formItems(popup)
        .filter(item=>aliases.some(alias=>equal(item.querySelector('label')?.textContent,alias)))
        .filter(()=>searchButtons(popup).length===1).map(item=>({popup,item})));
      return queries.length===1?queries[0]:null;
    },`SITC 港口字典的关键字输入框未就绪：${requested}。`);
    const keyword=portKeyword(requested);
    if(ready.keyword){
      if(fieldMatches(value(ready.keyword),keyword))ready.keyword.dispatchEvent(new Event('input',{bubbles:true}));
      else setText(ready.keyword,keyword,false);
      // The site's single-select ElAssociate queries on keyup (or paste).
      // Its multiple-select keyword control already queries on input.
      if(select?.classList.contains('gl-associate')&&!ready.keyword.classList.contains('el-select__input')){
        ready.keyword.dispatchEvent(new Event('keyup',{bubbles:true}));
      }
    }else if(ready.item){
      setText(inputFor(ready.item),keyword);
      const action=unique(searchButtons(ready.popup),'港口字典查询按钮不唯一。');
      if(action.disabled)throw Error('港口字典查询按钮禁用。');
      action.click();
    }
    const match=await wait(()=>portCandidate(requested),`港口 ${requested} 未在已核实的代码/名称列中唯一匹配；请人工核对港口字典。`).catch(error=>{
      const suggestions=[...new Set(portPopups().flatMap(associatePortRows)
        .map(port=>port.code+' '+port.name))].slice(0,5);
      throw Error(error.message+(suggestions.length?' 页面候选 '+suggestions.join('、')+'。':''));
    });
    // Selecting a checked multi-select option again would remove its POR tag.
    const existingTag=portTags(input).length===1&&equal(selectedPortValues(input)[0],match.code);
    if(!existingTag)match.row.click();
    await wait(()=>{
      const choices=selectedPortValues(input);
      const chosen=choices.length===1&&[match.code,match.name,match.localName].some(port=>equal(choices[0],port));
      return chosen&&(portTags(input).length===1||!visible(match.row.closest?.('.el-select-dropdown')));
    },`港口 ${requested} 字典选择回读失败`);
    if(ready.keyword?.classList.contains('el-select__input')&&select?.classList.contains('gl-associate')){
      ready.keyword.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}));
    }
    const {row,...dictionary}=match;selectedPortDictionaries.set(input,dictionary);return dictionary;
  }
  async function lookupPortField(scope,aliases,requested,options) {
    try{return await portDictionary(searchInput(scope,aliases),requested,options);}
    catch(cause){const error=Error(aliases[0]+'：'+cause.message,{cause});error.code='PORT_DICTIONARY';throw error;}
  }
  const SEARCH = {pol:['POL','Port of Loading','起运港','起始港'],pod:['POD','Port of Discharge','目的港'],por:['POR','接货地'],pot:['POT','Port of Transshipment','中转港'],date:['Start Date','起始时间'],range:['Date Range','Weeks','时间范围'],mode:['Shipping Mode','Mode','运输模式']};
  const rangeLabels=[['+1 Week','及后一周内'],['+2 Weeks','及后两周内'],['+3 Weeks','及后三周内'],['+4 Weeks','及后四周内']];
  const rangeLabelWeeks=label=>Core.SCHEDULE_RANGE_WEEKS.find(weeks=>matchingLabel(label,rangeLabels[weeks-1]));
  function scheduleRangeWeeks(requested) {
    if(requested===undefined)return Core.DEFAULT_SCHEDULE_RANGE_WEEKS;
    if(!Core.SCHEDULE_RANGE_WEEKS.includes(requested))throw Error('船期查询时间范围须为 1 至 4 周。');
    return requested;
  }
  function scheduleEndDate(date,weeks) {
    const end=new Date(date+'T00:00:00Z');
    end.setUTCDate(end.getUTCDate()+7*scheduleRangeWeeks(weeks));
    return end.toISOString().slice(0,10);
  }
  function searchItems(scope,aliases) {
    const matches=formItems(scope).filter(item=>aliases.some(alias=>equal(item.querySelector('label')?.textContent,alias)));
    // SITC puts the POD and date captions beside their radio groups, outside the form item.
    for(const caption of all('.filter-label > span',scope).filter(visible)){
      if(!aliases.some(alias=>equal(caption.textContent,alias)))continue;
      const item=caption.parentElement?.nextElementSibling;
      if(item&&formItems(caption.parentElement.parentElement).includes(item))matches.push(item);
    }
    return [...new Set(matches)];
  }
  function searchInput(scope,aliases,optional=false) {
    const items=searchItems(scope,aliases);
    if(optional&&!items.length)return null;
    const item=unique(items,`SITC 查询字段 ${aliases[0]} 缺失或不唯一。`);
    const inputs=all('input:not([type="hidden"]),textarea,select,[contenteditable="true"]',item)
      .filter(input=>visible(input)&&!['radio','checkbox'].includes(input.type));
    const dateInputs=aliases.includes('Start Date')?inputs.filter(input=>input.closest?.('.el-date-editor')):[];
    const fields=dateInputs.length?dateInputs:inputs.filter(input=>!input.classList.contains('el-select__input'));
    return unique(fields.length?fields:inputs,`SITC 查询字段 ${aliases[0]} 的输入框不唯一。`);
  }
  function searchRangeInput(scope) {
    const labelled=searchInput(scope,SEARCH.range,true);
    if(labelled)return labelled;
    // SITC places this unlabelled Element select beside the Start Date picker.
    const controls=all('.el-select input[readonly]',scope).filter(input=>visible(input)&&rangeLabelWeeks(value(input)));
    return controls.length?unique(controls,'SITC 查询时间范围控件不唯一。'):null;
  }
  function confirmSearchRange(scope,weeks,linked=false) {
    const input=searchRangeInput(scope);
    if(input&&!selectionMatches(input,'scheduleRange',scheduleRangeWeeks(weeks)))throw Error('SITC 页面未回读到本票查询时间范围。');
    if(!input&&weeks!==undefined&&!linked)throw Error('SITC 页面未找到查询时间范围控件。');
  }
  async function setSearchRange(scope,weeks,linked=false) {
    const input=searchRangeInput(scope);
    if(input)await choose(input,scheduleRangeWeeks(weeks),{optionKey:'scheduleRange'});
    confirmSearchRange(scope,weeks,linked);
  }
  function searchForm() {
    const forms=all('form').filter(scope=>visible(scope)&&searchButtons(scope).length===1&&
      [SEARCH.pol,SEARCH.pod,SEARCH.date].every(aliases=>searchItems(scope,aliases).length===1));
    return forms.length===1?forms[0]:null;
  }
  function tableHeaders(table) { return all('thead tr',table)[0] ? all('th',all('thead tr',table)[0]).map(h=>text(h.textContent)) : []; }
  function bodyRows(table) { return all('tbody tr',table).filter(visible); }
  function rowValues(table,row) { const headers=tableHeaders(table),cells=all('td',row);return Object.fromEntries(headers.map((h,i)=>[h,text(cells[i]?.innerText||cells[i]?.textContent)])); }
  // Compare times only at the same port. SITC can show a day in the list
  // and a local time including seconds in the confirmed row.
  function legDates(departure,arrival){
    const dates={};
    for(const [key,raw] of [['etd',departure],['eta',arrival]]){
      const stamp=text(raw),match=/^(\d{4}-\d\d-\d\d)(?:[ T]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?)?$/.exec(stamp);
      dates[key]=match?.[1]||'';
      if(match?.[2])dates[key+'Time']=match[2]+':'+match[3]+':'+(match[4]||'00');
    }
    return dates;
  }
  // Rows may be re-rendered when SITC renumbers them. Keep proof of an
  // explicit midnight only for the same sailing and the same unsaved form.
  const midnightArrivals=new WeakMap();
  // A date in the page controls cannot by itself prove that SITC supplied
  // it. Retain its origin only on the same form with the same three legs.
  const estimatedFeeders=new WeakMap();
  const arrivalKey=leg=>JSON.stringify([leg.from,leg.to,leg.vessel,leg.etd,leg.eta]);
  function readTransferLegs(scope) {
    const tables=all('.el-table,table',scope).filter(table=>
      visible(table)&&!table.parentElement?.closest?.('.el-table')&&
      hasHeaders(scheduleHeaders(table),Object.values(legColumns)));
    if(tables.length!==1)return [];
    const table=tables[0],headers=scheduleHeaders(table);
    const legs=scheduleRows(table).map(row=>{
      const cells=all('td',row);
      const read=key=>value(legInput(headers,cells,key));
      const leg={from:read('from'),to:read('to'),...legDates(read('etd'),read('eta'))};
      // A date-only ETA must be entered as midnight in this editor. It cannot
      // establish a same-day connection on a later read of the form.
      if(headers.some(header=>matchingLabel(header,vesselNameLabels))){
        const sailing=readLegVessel(headers,cells);
        leg.vessel=sailing.vvl;
        if(sailing.feeder)Object.assign(leg,{feeder:true,carrier:sailing.carrier,vessel:'T/S'});
      }
      if(leg.etaTime==='00:00:00'&&!midnightArrivals.get(scope)?.has(arrivalKey(leg)))delete leg.etaTime;
      return leg;
    });
    if(legs[2]?.feeder&&estimatedFeeders.has(scope)&&estimatedFeeders.get(scope)===JSON.stringify(legs.slice(0,3)))
      legs[2].estimatedDates=true;
    return legs;
  }
  function sameTransferLegs(actual,selected) {
    return Array.isArray(actual)&&actual.length===selected.length&&actual.every((leg,index)=>
      ['from','to'].every(key=>equal(leg[key],selected[index][key]))&&
      ['etd','eta'].every(key=>equal(leg[key],selected[index][key])||
        selected[index].feeder&&!leg[key]&&!selected[index][key])&&
      (!selected[index].feeder||leg.feeder===true&&leg.carrier===selected[index].carrier)&&
      ['vessel','etdTime','etaTime'].every(key=>!selected[index][key]||leg[key]===selected[index][key]));
  }
  function draftTransferTimes(scope,values,route) {
    const legs=readTransferLegs(scope),first=legs[0],last=legs.at(-1);
    if(!first||!sameTransferLegs(legs,route.legs))return null;
    if(![['pol',route.polCode],['pod',route.podCode],['por',route.porCode],['del',route.delCode]]
      .every(([key,expected])=>equal(readValues(values,LABELS[key]),expected)))return null;
    return {etd:first.etd,eta:last.eta,headerEtd:readValues(values,LABELS.etd),
      headerPodEta:readValues(values,LABELS.podEta),legPodEta:legs.find(leg=>leg.to===route.podCode)?.eta};
  }
  function scheduleHeaders(table) {
    const mainHeader = all('.el-table__header-wrapper', table).find(visible);
    return tableHeaders(mainHeader || table);
  }
  function scheduleTables() {
    return all('.el-table,table').filter(table =>
      visible(table) && !table.parentElement?.closest?.('.el-table') &&
      scheduleHeaders(table).some(header => ['VVL','Vessel/Voyage','船名航次'].some(alias => equal(header, alias)))
    );
  }
  function scheduleRows(table) {
    const main = all('.el-table__body-wrapper', table).filter(wrapper =>
      visible(wrapper) && !wrapper.closest?.('.el-table__fixed,.el-table__fixed-right')
    );
    if (main.length > 1) return [];
    if (main.length === 1) return bodyRows(main[0]);
    return bodyRows(table).filter(row => !row.closest?.('.el-table__fixed,.el-table__fixed-right'));
  }
  function scheduleResultState() {
    const tables = scheduleTables();
    const rows = tables.flatMap(table => scheduleRows(table).map(row => ({table,row})));
    const empty = !!tables.length && tables.every(table =>
      !scheduleRows(table).length && all('.el-table__empty-text', table).some(el =>
        visible(el) && ['No Data','No Records','暂无数据','无数据'].some(label => equal(el.textContent,label))
      )
    );
    return {tables, rows, empty};
  }
  function scheduleRowBookingButtons(table,row) {
    const inline = bookingButtons(row);
    if (inline.length) return inline;
    // Element UI's fixed action column clones the main table by row.
    const fixed = all('.el-table__fixed-right',table).filter(visible);
    if (fixed.length !== 1) return [];
    const originalRows = scheduleRows(table), fixedRows = bodyRows(fixed[0]);
    const index = originalRows.indexOf(row);
    if (index < 0 || fixedRows.length !== originalRows.length) return [];
    const actionRow = fixedRows[index];
    const originalKey = row.getAttribute?.('data-row-key'), actionKey = actionRow.getAttribute?.('data-row-key');
    if ((originalKey || actionKey) && originalKey !== actionKey) return [];
    const mainCells = all('td',row), fixedCells = all('td',actionRow);
    if (mainCells.length !== fixedCells.length) return [];
    const identityColumns = ['#','序号','VVL','Vessel/Voyage','船名航次','POL','POD','POL → POD','起运港 目的港','起运港 → 目的港','POL ETD','开航时间 → 抵港时间'];
    const headers = scheduleHeaders(table);
    for (const [column,cell] of fixedCells.entries()) {
      if (!identityColumns.some(alias => equal(headers[column],alias))) continue;
      const copy = text(cell.textContent);
      if (copy && !equal(mainCells[column].textContent,copy)) return [];
    }
    return bookingButtons(actionRow);
  }
  function bookingTables() { return all('.el-table,table').filter(t=>visible(t)&&!t.parentElement?.closest('.el-table')&&tableHeaders(t).some(h=>[...LABELS.applicationNo,...LABELS.carrierBookingNo].some(a=>equal(h,a)))); }
  function rowSignature(table,row) { return JSON.stringify([scheduleHeaders(table),all('td',row).map(c=>text(c.textContent))]); }
  const schedules=new Map();
  let latestVerifiedSearch=null;
  let openedSchedule=null;
  root.addEventListener?.('hashchange',event=>{
    if(openedSchedule?.form&&event.oldURL===openedSchedule.url&&event.newURL!==openedSchedule.url)openedSchedule=null;
  });
  function routesFromVisible(query,searchMode,queryPorts,scheduleQuery) {
    const result=[];
    const visibleResults = scheduleResultState();
    const endDate=scheduleQuery?scheduleEndDate(scheduleQuery.startDate,scheduleQuery.rangeWeeks):'';
    let vesselFiltered = 0;
    for(const {table,row} of visibleResults.rows){
      const parsed=parseScheduleCells(scheduleHeaders(table),all('td',row).map(c=>c.innerText||c.textContent));
      const vessel=parsed.vessel,etd=parsed.etd.slice(0,10),pod=parsed.pod,del=parsed.del,eta=parsed.eta;
      if(!vessel||!/^\d{4}-\d{2}-\d{2}$/.test(etd))continue;
      // A search query is evidence for final destination only when the row's DEL/POD confirms the selected dictionary code.
      const matches=(display,selected)=>[selected.code,selected.name,selected.localName].some(port=>equal(display,port));
      const finalMatches=matches(del,queryPorts.pod),originMatches=matches(parsed.pol,queryPorts.pol);
      if(!finalMatches||!originMatches)continue;
      const signature=rowSignature(table,row),source=pageSource(),id='route-'+searchMode+'-'+schedules.size+'-'+etd+'-'+norm(vessel),mode=parsed.mode;
      const portCode=(display,selected)=>matches(display,selected)?selected.code:validPortCode(display)?display.toUpperCase():'';
      const polCode=portCode(parsed.pol,queryPorts.pol),podCode=portCode(pod,queryPorts.pod),delCode=portCode(del,queryPorts.pod);
      if(!polCode||!podCode||!delCode)continue;
      const actualMode=/transfer|transit|中转/i.test(mode)?'TRANSFER':/direct|直达/i.test(mode)?'DIRECT':searchMode;
      if(actualMode!==searchMode)continue;
      const porCode=searchMode==='TRANSFER'?(parsed.por?portCode(parsed.por,queryPorts.por||{}):queryPorts.por?.code||''):'';
      if(searchMode==='TRANSFER'&&queryPorts.por&&(!porCode||!equal(porCode,queryPorts.por.code)))continue;
      if(scheduleQuery ? etd<scheduleQuery.startDate||etd>endDate : query.fields.etd&&query.fields.etd!==etd)continue;
      const selectedVessel = scheduleQuery ? scheduleQuery.vessel : query.fields.vessel;
      if(selectedVessel && !equal(selectedVessel,vessel)){vesselFiltered++;continue;}
      const actions = scheduleRowBookingButtons(table,row);
      const route={id,mode:actualMode,polCode,podCode,porCode,delCode,originName:queryPorts.pol.name||parsed.pol,
        destinationName:queryPorts.pod.name||del,finalDestination:del,vessel,etd,etdTime:parsed.etd,eta,podEta:parsed.podEta,
        lane:parsed.lane,terminal:parsed.terminal,rowNumber:parsed.rowNumber,transferRequired:searchMode==='TRANSFER',
        porRequired:searchMode==='TRANSFER',legs:[],bookable:actions.length===1&&!bookingDisabled(actions[0]),
        evidence:{source:'sitc-visible',...source,query:clone(queryPorts),...(scheduleQuery?{scheduleQuery:clone(scheduleQuery)}:{}),
          summary:all('td',row).map(c=>text(c.innerText||c.textContent)).join(' | '),rowSignature:signature}};
      schedules.set(id,{table,row,signature,route:clone(route)});result.push(route);
    }
    return {candidates:result,summary:{rows:visibleResults.rows.length,matched:result.length,empty:visibleResults.empty,vesselFiltered}};
  }
  async function setSearchMode(scope,mode) {
    const aliases=mode==='TRANSFER'?['Transfer','中转']:['Direct','直达'];
    const labels=all('label',scope).filter(el=>visible(el)&&aliases.some(alias=>equal(el.textContent,alias)));
    const label=unique(labels,`当前查询缺少唯一 ${mode==='TRANSFER'?'Transfer':'Direct'} 控件，请在网站打开船期查询。`);
    const input=label.querySelector('input[type="radio"]');
    if(!input)throw Error('未知的船期模式控件，停止查询。');
    if(!input.checked){
      // The booking page starts a search when its route radio changes.
      if(scope.querySelector('.gl-associate input[name="port"]')){
        await runSearch(scope,{modeChange:()=>label.click()});
      }else label.click();
    }
    await wait(()=>input.checked,'船期查询模式回读失败');
  }
  function validQueryDate(date) {if(!/^\d{4}-\d{2}-\d{2}$/.test(text(date)))return false;const parsed=new Date(date+'T00:00:00Z');return !Number.isNaN(parsed.valueOf())&&parsed.toISOString().slice(0,10)===date;}
  const calendarMonths=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
  const datePanelSelector='.el-picker-panel.el-date-picker',dateBodySelector='.el-picker-panel__body-wrapper';
  const visibleDateBodies=()=>all(dateBodySelector).filter(visible);
  function visibleDatePanels(){
    const panels=all(datePanelSelector).filter(visible);
    return [...new Set([...panels,...visibleDateBodies().map(body=>body.closest?.(datePanelSelector)).filter(Boolean)])];
  }
  const datePickerIsOpen=()=>visibleDateBodies().length>0||all(datePanelSelector).some(visible);
  const datePanelError=message=>Object.assign(Error(message),{code:'DATE_PANEL'});
  function calendarMonth(panel) {
    const labels=all('.el-date-picker__header-label',panel).filter(visible);
    if(labels.length!==2)return null;
    const year=Number(text(labels[0].textContent).match(/^\d{4}/)?.[0]);
    const monthText=text(labels[1].textContent);
    const month=Number(monthText.match(/^\d{1,2}/)?.[0])||
      calendarMonths.indexOf(monthText.slice(0,3).toUpperCase())+1;
    return year&&month>=1&&month<=12?year*12+month-1:null;
  }
  async function commitSearchDate(input,expected) {
    const editor=input.closest?.('.el-date-editor');
    if(!editor){setText(input,expected);return;}
    if(input.disabled)throw Error('SITC 查询起始日期控件不可用。');
    const controls=[input,editor].flatMap(control=>['aria-controls','aria-owns'].flatMap(name=>text(control.getAttribute?.(name)).split(/\s+/).filter(Boolean)));
    const currentPanel=()=>{
      const open=visibleDatePanels();
      const matching=open.filter(panel=>controls.some(id=>panel.id===id||panel.contains?.(root.document.getElementById?.(id))));
      if(matching.length===1)return matching[0];
      return open.length===1?open[0]:null;
    };
    let panel=currentPanel();
    if(!panel&&!datePickerIsOpen()){
      input.blur();input.focus();
      panel=await wait(currentPanel,'日历未就绪。',420).catch(()=>null);
      if(!panel&&!datePickerIsOpen())input.click();
    }
    panel=panel||await wait(currentPanel,'SITC 日历未就绪。',root.document?.visibilityState==='hidden'?650:7000).catch(()=>null);
    if(!panel){
      throw datePanelError(datePickerIsOpen()?'SITC 日期面板无法与「起始时间」唯一对应，请关闭其他日历后重试。':'SITC 未打开「起始时间」日历，请在对应订舱页点开日历后重试。');
    }
    const [year,month,day]=expected.split('-').map(Number);
    const target=year*12+month-1;
    let current=await wait(()=>calendarMonth(panel),'无法识别 SITC 日历的当前年月。');
    if(Math.abs(target-current)>12*30)throw Error('SITC 日历的起始日期超出可定位范围，请核对。');
    while(current!==target){
      const difference=target-current,step=Math.abs(difference)>=12?12:1;
      const direction=difference>0?'right':'left',icon='.el-icon-'+(step===12?'d-arrow-':'arrow-')+direction;
      const control=unique(all('button'+icon,panel).filter(visible),'无法唯一定位 SITC 日历的年月切换按钮。');
      if(control.disabled)throw Error('SITC 不允许切换到所选查询月份。');
      const expectedMonth=current+Math.sign(difference)*step;
      control.click();
      current=await wait(()=>calendarMonth(panel)===expectedMonth&&expectedMonth,'SITC 日历年月切换后回读不一致。');
    }
    const days=all('.el-date-table td.available:not(.disabled):not(.prev-month):not(.next-month)',panel)
      .filter(cell=>visible(cell)&&text(cell.textContent)===String(day));
    const dayCell=unique(days,'SITC 日历无法唯一选择 '+expected+'，请核对该日期是否开放。');
    (dayCell.querySelector?.('span')||dayCell).click();
    try{await wait(()=>!datePickerIsOpen()&&value(input)===expected,'SITC 日历选定日期后未完成回读。');}
    catch(error){if(datePickerIsOpen())throw datePanelError('SITC 已选择 '+expected+'，但日期面板仍未关闭。请核对日历后重试。');throw error;}
  }
  async function confirmSearchDate(scope,expected,previousInput){
    const start=searchInput(scope,SEARCH.date);
    if(value(start)!==expected||datePickerIsOpen()||previousInput&&start!==previousInput)await commitSearchDate(start,expected);
    if(datePickerIsOpen())throw datePanelError('SITC 起始时间日历仍然打开，请选定具体日期后重试。');
    if(value(searchInput(scope,SEARCH.date))!==expected)throw Error('SITC 页面未回读到本票查询起始日期。');
  }
  async function setSearchDateBasis(scope) {
    const labels=all('label',scope).filter(label=>visible(label)&&['ETD','ETA'].some(alias=>equal(label.textContent,alias))&&label.querySelector('input[type="radio"]'));
    if(!labels.length)return;
    const label=unique(labels.filter(candidate=>equal(candidate.textContent,'ETD')),'日期依据 ETD 控件不唯一或不存在，停止查询。'),input=label.querySelector('input[type="radio"]');
    if(!input.checked){if(input.disabled)throw Error('ETD 日期依据控件已禁用，不能以 ETA 查询代替。');label.click();}
    await wait(()=>input.checked,'查询日期依据未切换为 ETD。');
  }
  async function syncSearchPot(scope,requested){
    if(requested)return lookupPortField(scope,SEARCH.pot,requested);
    const input=searchInput(scope,SEARCH.pot,true);
    if(!input||!selectedPortValues(input).length)return null;
    // If the previous ticket left a POT, clear only its own control. A fresh
    // schedule entry is the fallback for sites without an available clear action.
    const clears=all('.el-tag__close,.el-input__clear',input.closest('.el-form-item')).filter(visible);
    if(clears.length!==1)throw Object.assign(Error('上一票的中转港未清除，需要重新打开船期查询页。'),{code:'PORT_DICTIONARY'});
    clears[0].click();
    await wait(()=>!selectedPortValues(input).length,'SITC 中转港仍有旧值，请核对。');
    return null;
  }
  async function prepareSearch(scope,intent,queryDate,mode,explicit=false,weeks) {
    // The search page is configured before entering any booking form.
    const polPort=await lookupPortField(scope,SEARCH.pol,intent.pol),podPort=await lookupPortField(scope,SEARCH.pod,intent.pod);
    await setSearchDateBasis(scope);
    const dateInput=searchInput(scope,SEARCH.date);
    await commitSearchDate(dateInput,queryDate);
    await setSearchRange(scope,weeks);
    await setSearchMode(scope,mode);
    const queryPorts={pol:polPort,pod:podPort};
    if(mode==='TRANSFER'){
      const por=searchInput(scope,SEARCH.por,true);
      if(explicit&&!por)throw Error('中转查询缺少 POR 接货地控件，停止查询。');
      if(por){const selected=selectedPortValues(por),expected=intent.por||(selected.length===1?selected[0]:'');if(!expected)throw Error('Transfer 查询当前需要 POR，请先核实必要接货地。');queryPorts.por=await lookupPortField(scope,SEARCH.por,expected);}
    }
    const pot=await syncSearchPot(scope,intent.pot);
    if(pot)queryPorts.pot=pot;
    await confirmSearchDate(scope,queryDate,dateInput);
    await setSearchRange(scope,weeks);
    return queryPorts;
  }
  const SITE_ORIGIN='https://ebusiness.sitcline.com';
  const SCHEDULE_PATH='#/bookingSpace/bookingSpaceList';
  async function readSitePort(requested) {
    const keyword=portKeyword(requested),params=new URLSearchParams({currentPage:'1',pageSize:'50'});
    for(const field of ['portCode','portName','portNameCn'])params.set(field,'%'+keyword+'%');
    const response=await root.fetch(SITE_ORIGIN+'/api/ebusiness/autocomplete/queryListPort?'+params,
      {credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error('SITC 港口字典暂不可用。');
    const payload=await response.json(),records=payload?.data?.records;
    if(payload?.success!==true||!Array.isArray(records))throw Error('SITC 港口字典未返回可核对的记录。');
    const ports=records.map(record=>({
      code:text(record?.portCode),name:text(record?.portName),localName:text(record?.portNameCn),country:text(record?.countryCode).toUpperCase()
    }))
      .filter(port=>validPortCode(port.code)&&port.name);
    const exact=matchingPortRows(requested,ports);
    const total=Number(payload.data.totalRecord);
    if(exact.length!==1||(!equal(requested,exact[0].code)&&(!Number.isInteger(total)||total>records.length))){
      const candidates=[...new Set(ports.map(port=>port.code+' '+port.name))].slice(0,5);
      throw Error('SITC 字典无法唯一确认 '+requested+'。'+(candidates.length?' 候选 '+candidates.join('、')+'。':''));
    }
    return exact[0];
  }
  async function prepareScheduleLink(doc,query) {
    if(inspectPage().kind!=='SCHEDULE_SEARCH')throw Error('请先在 SITC 打开船期查询页。');
    const intent=searchIntent(doc,query);
    if(!validQueryDate(query.startDate))throw Error('查询起始日无效。');
    const endDate=scheduleEndDate(query.startDate,query.rangeWeeks);
    const lookups=new Map();
    const lookup=(keyword)=>{
      if(!lookups.has(keyword))lookups.set(keyword,readSitePort(keyword));
      return lookups.get(keyword);
    };
    const [pol,pod,por]=await Promise.all([lookup(intent.pol),lookup(intent.pod),intent.por?lookup(intent.por):null]);
    const parameters=new URLSearchParams({pol:pol.code,pod:pod.code,delSearch:pod.code,
      porSearch:por?.code||pol.code,por:por?.code||'',isTs:query.mode==='TRANSFER'?'1':'0',
      startDate:query.startDate,endDate,serviceLineCode:'ALL'});
    const url=new URL(SITE_ORIGIN+'/');
    // A document navigation is needed because this SITC route initializes on mount.
    url.searchParams.set('bookingQuery',String(Date.now()));
    url.hash=SCHEDULE_PATH+'?'+parameters;
    return {url:url.href,queryPorts:{pol,pod,...(por?{por}:{})}};
  }
  const scheduleWaitMs=45000;
  async function verifyLinkedSearch(linked,mode,date,intent,weeks) {
    // The linked SITC form uses route-query dates for its API request, even after changing the dropdown.
    const params=new URLSearchParams(new URL(linked.url).hash.split('?')[1]);
    if((weeks!==undefined||params.has('endDate'))&&
      (params.getAll('startDate').length!==1||params.get('startDate')!==date||
        params.getAll('endDate').length!==1||params.get('endDate')!==scheduleEndDate(date,weeks)))
      throw freshSearchError('SITC 船期入口的起始日期或时间范围与本票不符，请重新查询。');
    const ports=linked.queryPorts;
    const entries=[['pol',SEARCH.pol],['pod',SEARCH.pod],...(mode==='TRANSFER'?[['por',SEARCH.por]]:[])];
    for(const [key,aliases] of entries){
      const port=ports?.[key];
      if(!port||!intentMatchesPort(intent[key],port.code,port))throw Error('SITC 字典回读与本票 '+aliases[0]+' 不一致。');
    }
    const desired=mode==='TRANSFER'?['Transfer','中转']:['Direct','直达'];
    let observedResultLoading=false;
    function waitingFor(scope){
      if(!scope)return 'SITC 船期入口等待 45 秒后仍未显示唯一的查询表单。';
      const wrapper=scope.closest?.('.app-container-sitc')?.querySelector('.table-container-new');
      if(wrapper&&all('.el-loading-mask',wrapper).some(visible))observedResultLoading=true;
      if(scheduleLoading(scope,searchButtons(scope)[0]))return 'SITC 船期入口等待 45 秒后仍在加载或查询按钮不可用，请查看网站提示后重试。';
      try{
        for(const [key,aliases] of entries){
          const input=searchInput(scope,aliases,true);
          const values=input?selectedPortValues(input):[];
          if(values.length!==1||!equal(values[0],ports[key].code))return 'SITC 页面未回读到 '+aliases[0]+' '+ports[key].code+'。';
        }
        searchInput(scope,SEARCH.date);
      }catch(error){return error.message;}
      const checked=all('label',scope).filter(label=>visible(label)&&label.querySelector('input[type="radio"]')?.checked);
      if(!checked.some(label=>desired.some(name=>equal(label.textContent,name)))||
        !checked.some(label=>equal(label.textContent,'ETD')))return 'SITC 页面的运输方式或日期依据与本票不符。';
      // On mount SITC checks POL asynchronously before it displays the result mask.
      // An empty placeholder during that gap is not a completed initial search.
      if(wrapper&&!observedResultLoading&&!completedVoyageRequest(0,{requireSuccess:false})&&
        !scheduleTables().some(table=>wrapper.contains(table)&&scheduleRows(table).length))
        return '等待 45 秒后，SITC 仍未完成入口自动查询，请查看船期结果区后重试。';
      return '';
    }
    // The linked route can replace its initial form while applying the URL filters.
    const deadline=Date.now()+scheduleWaitMs;
    let previous=null,readySince=0,reason='';
    do{
      if(root.location.href!==linked.url)throw Error('SITC 船期页已切换，请重新查询。');
      const scope=searchForm();
      reason=waitingFor(scope);
      if(reason||previous!==scope)readySince=Date.now();
      previous=scope;
      if(!reason&&Date.now()-readySince>=240){
        await confirmSearchDate(scope,date);
        await setSearchRange(scope,weeks,true);
        const pot=await syncSearchPot(scope,intent.pot);
        if(root.location.href!==linked.url)throw Error('SITC 船期页已切换，请重新查询。');
        if(searchForm()===scope&&!waitingFor(scope))return {scope,queryPorts:{...ports,...(pot?{pot}:{})}};
        previous=null;
      }
      await delay(120);
    }while(Date.now()<deadline);
    throw Error(reason||'SITC 船期查询表单持续变化，请在页面稳定后重试。');
  }
  function completedVoyageRequest(since,{requireSuccess=true}={}) {
    if(!Number.isFinite(since)||!root.location?.href)return false;
    const origin=new URL(root.location.href).origin;
    return (root.performance?.getEntriesByType?.('resource')||[]).some(entry=>{
      if(entry.startTime<since||!entry.responseEnd||
        requireSuccess&&(!Number.isInteger(entry.responseStatus)||entry.responseStatus<200||entry.responseStatus>=300)||
        !['fetch','xmlhttprequest'].includes(entry.initiatorType))return false;
      let url;
      try{url=new URL(entry.name);}catch{return false;}
      return url.origin===origin&&url.pathname.endsWith('/ebusiness/svlVoyagePlan/queryVoyagePlanPage');
    });
  }
  function scheduleLoading(scope,action) {
    if(!action||action.disabled||action.classList.contains('is-loading')||all('body > .el-loading-mask').some(visible))return true;
    const page=scope.closest?.('.app-container-sitc')||scope.parentElement||scope;
    const masks=all('.el-loading-mask',page).filter(visible);
    if(!masks.length)return false;
    const tables=scheduleTables();
    return masks.some(mask=>{
      const owner=mask.parentElement;
      return !owner||owner===page||owner.matches?.('.table-container-new')||
        owner.contains?.(scope)||scope.contains?.(owner)||
        tables.some(table=>owner.contains?.(table)||table.contains?.(owner));
    });
  }
  function scheduleFilterSnapshot(scope,mode){
    const port=aliases=>{
      const input=searchInput(scope,aliases,true);
      return input?selectedPortValues(input).map(norm):[];
    };
    try{
      const selectedRadios=all('label',scope).filter(label=>visible(label)&&label.querySelector('input[type="radio"]')?.checked).map(label=>norm(label.textContent));
      const date=value(searchInput(scope,SEARCH.date));
      const range=value(searchRangeInput(scope));
      return JSON.stringify([port(SEARCH.pol),port(SEARCH.pod),mode==='TRANSFER'?port(SEARCH.por):[],port(SEARCH.pot),date,range,selectedRadios]);
    }catch{return '';}
  }
  function matchingScheduleRows(route){
    return scheduleResultState().rows.filter(({table,row})=>rowSignature(table,row)===route.evidence.rowSignature);
  }
  function canUseVerifiedSchedule(scope,entry){
    if(!entry.searchProof||entry.searchProof!==latestVerifiedSearch)return false;
    const {filters}=entry.searchProof;
    if(scope!==entry.searchProof.scope||root.location.href!==entry.route.evidence.url||!filters||filters!==scheduleFilterSnapshot(scope,entry.route.mode))return false;
    const action=searchButtons(scope)[0];
    if(!action||scheduleLoading(scope,action))return false;
    const matches=matchingScheduleRows(entry.route);
    return matches.length===1&&matches[0].table===entry.table&&matches[0].row===entry.row;
  }
  function visibleScheduleHasOtherPages(scope) {
    const page=scope.closest?.('.app-container-sitc')||root.document;
    return all('.el-pagination',page).filter(visible).some(pager=>
      all('button.btn-prev,button.btn-next',pager).some(button=>visible(button)&&!button.disabled));
  }
  async function settleDateBeforeBooking(scope,date){
    if(value(searchInput(scope,SEARCH.date))!==date)throw Error('SITC 起始日期已变化，请重新查询船期。');
    if(!datePickerIsOpen())return;
    await confirmSearchDate(scope,date);
    await wait(()=>{
      const action=searchButtons(scope);
      return action.length===1&&!scheduleLoading(scope,action[0]);
    },'确认起始日期后，SITC 船期结果仍在加载，请稍后重查。');
  }
  async function runSearch(scope,{modeChange}={}) {
    const action=unique(searchButtons(scope),'当前页面没有唯一 Search/查询 按钮，不能猜测查询入口。');
    if(action.disabled)throw Error('查询按钮不可用。');

    // The live site's result table and its loading mask are siblings of the filters.
    const page=scope.closest?.('.app-container-sitc');
    const loading=()=>scheduleLoading(scope,action);
    if(loading())throw Error('SITC 正在处理上一次查询，请等结果刷新后再试。');
    const snapshot=()=>{
      const state=scheduleResultState();
      return {...state,signatures:state.rows.map(({table,row})=>rowSignature(table,row))};
    };
    const changed=(previous,current)=>current.empty!==previous.empty||current.rows.length!==previous.rows.length||
      current.tables.length!==previous.tables.length||current.tables.some((table,index)=>table!==previous.tables[index])||
      current.rows.some(({row},index)=>row!==previous.rows[index].row||current.signatures[index]!==previous.signatures[index]);
    const before=snapshot();
    const errors=()=>all('.el-message--error,.el-form-item__error').filter(visible);
    const existingErrors=new Map(errors().map(error=>[error,text(error.textContent)]));
    let sawLoading=false;
    let settledAt=0;
    let lastResult=null;
    const recordLoading=()=>{
      if(loading()){
        sawLoading=true;
        settledAt=0;
      }
    };
    const observer=page&&root.MutationObserver?new root.MutationObserver(recordLoading):null;
    try{
      observer?.observe(page,{subtree:true,childList:true,attributes:true,attributeFilter:['style','class','disabled']});
      if(observer&&root.document.body&&root.document.body!==page)observer.observe(root.document.body,{childList:true});
      const requestedAt=root.performance?.now?.();
      if(modeChange)modeChange();
      else action.click();
      recordLoading();
      await wait(()=>{
        if(scope.isConnected===false)throw Error('SITC 查询页已切换，请重新打开订舱查询。');
        if(loading()){
          recordLoading();
          return false;
        }
        if(modeChange){
          settledAt ||= Date.now();
          // Validation on a mode change can skip its preliminary search entirely.
          return Date.now()-settledAt>=(sawLoading?180:700);
        }
        const newErrors=errors().filter(error=>text(error.textContent)!==existingErrors.get(error));
        if(newErrors.length)throw Error('SITC 查询校验：'+newErrors.map(error=>text(error.textContent)).join('；'));
        const current=snapshot();
        if(!current.rows.length&&!current.empty){
          settledAt=0;
          return false;
        }
        if(page&&current.tables.some(table=>!page.contains(table)))return false;
        if(page&&!sawLoading&&!changed(before,current)&&!completedVoyageRequest(requestedAt))return false;
        if(!settledAt||!lastResult||changed(lastResult,current))settledAt=Date.now();
        lastResult=current;
        return Date.now()-settledAt>=180;
      },modeChange?'切换直达或中转后，SITC 查询区仍未就绪。':
        '点击查询后，SITC 页面未确认本次船期查询已完成，请先核对网站提示与查询条件。',modeChange?12000:scheduleWaitMs);
    }finally{
      observer?.disconnect();
    }
  }
  async function resolveResultPortNames(scope,queryPorts) {
    const parsed=scheduleResultState().rows.map(({table,row})=>parseScheduleCells(scheduleHeaders(table),all('td',row).map(cell=>cell.innerText||cell.textContent)));
    // A preselected code is not proof of the spelling of a name-only result cell.
    // Resolve that relationship through the visible dictionary, never a guessed code map.
    for(const [key,aliases] of [['pol',SEARCH.pol],['pod',SEARCH.pod],['por',SEARCH.por]]){
      const selected=queryPorts[key];if(!selected||selected.name||!parsed.some(row=>row[key]&&!equal(row[key],selected.code)))continue;
      const resolved=await lookupPortField(scope,aliases,selected.code,{requireName:true});
      if(!equal(resolved.code,selected.code))throw Error('港口名称核实改变了查询代码，请重新查询。');queryPorts[key]=resolved;
    }
  }
  // 0.7.26: the schedule list is read from SITC's own API (the request its page makes, authorised by the Booking-Token
  // cookie). Edge does not draw a SITC tab that is behind other tabs, and the result table never appears there, so the
  // query and the step into the booking form work without bringing SITC to the front. The visible table is the fallback.
  function siteToken(){return decodeURIComponent((String(root.document?.cookie||'').split(/;\s*/).find(part=>part.startsWith('Booking-Token='))||'').slice(14));}
  async function siteApi(path,{method='GET',body}={}){
    const token=siteToken();
    if(!token)throw Object.assign(Error('SITC 登录已失效，请在网站完成登录。'),{code:'LOGIN'});
    const response=await root.fetch(SITE_ORIGIN+path,{method,credentials:'include',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{...(body?{'Content-Type':'application/json;charset=UTF-8'}:{}),Authorization:token},...(body?{body:JSON.stringify(body)}:{})});
    if(response.status===401)throw Object.assign(Error('SITC 登录已失效，请在网站完成登录。'),{code:'LOGIN'});
    if(!response.ok)throw Error('SITC 接口暂不可用（'+response.status+'）。');
    const payload=await response.json();
    // SITC reports an expired sign-in with HTTP 200 and errorCode 10000.
    if(String(payload?.errorCode)==='10000')throw Object.assign(Error('SITC 登录已失效，请在网站完成登录。'),{code:'LOGIN'});
    if(payload?.success!==true)throw Error('SITC 接口返回：'+(text(payload?.message||payload?.msg)||'未成功')+'。');
    return payload.data;
  }
  const SITC_SPACE={'1':'No Space','2':'Space Tight','3':'Space'};
  const siteDateTime=value=>text(value).replace('T',' ').slice(0,16);
  async function readScheduleApiRows(body,requireAll) {
    const readPage=currentPage=>siteApi('/api/ebusiness/svlVoyagePlan/queryVoyagePlanPage',{method:'POST',body:{...body,currentPage}});
    let data=await readPage(1);
    if(!Array.isArray(data?.records))throw Error('SITC 船期接口未返回记录。');
    if(!requireAll&&data.totalRecord==null)return {records:data.records,incomplete:true};
    const count=text(data.totalRecord),total=/^\d+$/.test(count)?Number(count):NaN;
    const incomplete=()=>Object.assign(Error('SITC 船期分页未能完整核实，需人工核对所需船名航次。'),{code:'SCHEDULE_PAGES'});
    if(!Number.isSafeInteger(total)||total>10000)throw incomplete();
    const result=[],seen=new Set();
    for(let currentPage=1;;currentPage++){
      const records=data?.records,expected=Math.min(body.pageSize,total-result.length);
      if(text(data?.totalRecord)!==count||data?.currentPage!=null&&Number(data.currentPage)!==currentPage||
        !Array.isArray(records)||records.length!==expected||records.some(row=>!row||typeof row!=='object'||Array.isArray(row)))
        throw incomplete();
      const signatures=records.map(row=>JSON.stringify(stable(row)));
      if(signatures.some(signature=>seen.has(signature)))throw incomplete();
      for(const signature of signatures)seen.add(signature);
      result.push(...records);
      if(result.length===total)return {records:result,incomplete:false};
      try{data=await readPage(currentPage+1);}catch{throw incomplete();}
    }
  }
  async function routesFromApi(mode,intent,queryDate,scheduleQuery,allowAlternativeVessels){
    // Without the SITC sign-in cookie the API cannot answer; the visible page is read straight away instead.
    if(!siteToken())throw Object.assign(Error('SITC 登录已失效，请在网站完成登录。'),{code:'LOGIN'});
    const ports=new Map();
    const port=keyword=>{if(!ports.has(keyword))ports.set(keyword,readSitePort(keyword));return ports.get(keyword);};
    const queryPorts={pol:await port(intent.pol),pod:await port(intent.pod)};
    if(mode==='TRANSFER'&&intent.por)queryPorts.por=await port(intent.por);
    if(intent.pot)queryPorts.pot=await port(intent.pot);
    const endDate=scheduleEndDate(queryDate,scheduleQuery?.rangeWeeks);
    const body={etdTo:endDate,pol:queryPorts.pol.code,pod:queryPorts.pod.code,etd:queryDate,pageSize:100,
      vesselCode:'',voyageNo:'',voyageLeg:'',eta:'',etaTo:'',serviceLineCode:[],isTs:mode==='TRANSFER'?'1':'0',
      pot:queryPorts.pot?.code||'',por:mode==='TRANSFER'&&queryPorts.por?[queryPorts.por.code]:[]};
    const selectedVessel=scheduleQuery?.vessel;
    const {records,incomplete}=await readScheduleApiRows(body,!!selectedVessel);
    // Booking is open only where this SITC account may book from the POL, as on SITC's own 订舱 button.
    const permitted=records.length?await siteApi('/api/sitceb-system-service/ebSysAccountRolePort/validatePortPermission/'+encodeURIComponent(queryPorts.pol.code))===true:false;
    // SITC names the POR of a transfer, and a name such as BATAM would pass for a code.
    const portCodes=(value,asked)=>(Array.isArray(value)?value:[value]).map(item=>text(item).toUpperCase())
      .filter(code=>validPortCode(code)&&(equal(code,asked?.code)||!equal(code,asked?.name)));
    const rows=records.flatMap((row,index)=>{
      const polCode=text(row.polHidden).toUpperCase(),podCode=text(row.podHidden).toUpperCase();
      const delCode=validPortCode(text(row.del))?text(row.del).toUpperCase():podCode;
      if(!equal(polCode,queryPorts.pol.code)||!equal(delCode,queryPorts.pod.code))return [];
      const isTs=text(row.isTs);
      if(['0','1'].includes(isTs)&&isTs!==body.isTs)return [];
      const porCodes=portCodes(row.porHidden||row.por,queryPorts.por),potCodes=portCodes(row.potHidden||row.pot,queryPorts.pot);
      // Where the cargo changes ships. SITC leaves the columns for it empty, the legs behind the row tell it.
      const onward=mode==='TRANSFER'&&Array.isArray(row.routeList)?portCodes(row.routeList.slice(0,-1).map(leg=>leg?.podCode)):[];
      const viaCodes=onward.length?onward:potCodes;
      if(queryPorts.por&&porCodes.length&&!porCodes.includes(queryPorts.por.code))return [];
      if(queryPorts.pot&&viaCodes.length&&!viaCodes.includes(queryPorts.pot.code))return [];
      const vessel=text([text(row.vesselName),text(row.voyageNo)+text(row.voyageLeg)].join(' '));
      const etdTime=siteDateTime(row.polEtdStr||row.etd),etd=etdTime.slice(0,10),podEta=siteDateTime(row.podEtaStr||row.eta);
      if(!text(row.vesselName)||!/^\d{4}-\d{2}-\d{2}$/.test(etd)||etd<queryDate||etd>endDate)return [];
      return [{row,index,polCode,podCode,delCode,vessel,etdTime,etd,podEta,potCodes,viaCodes}];
    });
    const matches=selectedVessel?rows.filter(candidate=>equal(selectedVessel,candidate.vessel)):rows;
    const unmatchedVessel=allowAlternativeVessels&&selectedVessel&&!matches.length&&rows.length?selectedVessel:'';
    const resolvedQuery=unmatchedVessel?{...scheduleQuery,vessel:''}:scheduleQuery;
    const source=pageSource(),result=[];
    for(const {row,index,polCode,podCode,delCode,vessel,etdTime,etd,podEta,potCodes,viaCodes} of unmatchedVessel?rows:matches){
      const signature=JSON.stringify(['sitc-api',text(row.voyagePlanId),vessel,etdTime,polCode,podCode,delCode,mode,viaCodes,text(row.status)]);
      const id='route-'+mode+'-'+schedules.size+'-'+etd+'-'+norm(vessel);
      const space=SITC_SPACE[text(row.status)]||text(row.status);
      const route={id,mode,polCode,podCode,porCode:mode==='TRANSFER'?queryPorts.por?.code||'':'',delCode,
        originName:queryPorts.pol.name||text(row.pol),destinationName:queryPorts.pod.name||text(row.pod),finalDestination:text(row.del)||text(row.pod),
        vessel,etd,etdTime,eta:equal(delCode,podCode)?podEta:'',podEta,potCodes,viaCodes,lane:text(row.serviceLineCode||row.polLane),
        // SITC's own Terminal column. terminalCodeF lists one terminal per leg, each on a line of its own.
        terminal:text(row.terminalCode||String(row.terminalCodeF||'').split('\n')[0]),spaceStatus:text(row.status),
        rowNumber:String(index+1),transferRequired:mode==='TRANSFER',porRequired:mode==='TRANSFER',legs:[],
        bookable:permitted&&['2','3'].includes(text(row.status)),
        evidence:{source:'sitc-visible',via:'sitc-api',...source,query:clone(queryPorts),...(resolvedQuery?{scheduleQuery:clone(resolvedQuery)}:{}),
          summary:[vessel,text(row.pol)+' → '+text(row.pod),etdTime+' → '+podEta,space,!permitted?'无订舱权限':''].filter(Boolean).join(' | '),rowSignature:signature}};
      schedules.set(id,{api:clone(row),signature,route:clone(route),queryDate});result.push(route);
    }
    return {candidates:result,permitted,unmatchedVessel,incomplete,summary:{rows:records.length,matched:result.length,empty:!records.length,vesselFiltered:rows.length-result.length}};
  }
  function noticeText(data){
    const parts=[];
    const walk=item=>{if(typeof item==='string'){const clean=text(item.replace(/<[^>]*>/g,' '));if(clean)parts.push(clean);}else if(Array.isArray(item))item.forEach(walk);else if(item&&typeof item==='object')Object.values(item).forEach(walk);};
    walk(data);
    return parts.filter(part=>part.length>6).join(' ').slice(0,400);
  }
  async function search(doc,scheduleQuery,linked,{allowAlternativeVessels=false}={}) {
    schedules.clear();latestVerifiedSearch=null;openedSchedule=null;
    try {
      if(!doc?.fields?.pol||!doc.fields.pod)throw Error('船期查询需要客户起运港及最终 POD。');
      const explicit=scheduleQuery!==undefined,intent=searchIntent(doc,scheduleQuery);
      if(inspectPage().kind==='LOGIN_REQUIRED')throw Error('请员工登录 SITC，助手不读取账号密码。');
      let scope=searchForm();
      const queryDate=explicit?text(scheduleQuery.startDate):doc.fields.etd||(!doc.fields.etdRaw&&doc.fields.vessel&&scope?value(searchInput(scope,SEARCH.date)):'');
      if(!validQueryDate(queryDate))throw Error('请先填写有效的查询起始时间（YYYY-MM-DD），查询起始日不等于最终所选船期 ETD。');
      const weeks=scheduleQuery?.rangeWeeks,range=scheduleRangeWeeks(weeks);
      const normalized=explicit?{startDate:queryDate,mode:intent.modes[0],por:intent.modes[0]==='TRANSFER'?intent.por:'',...(intent.pot?{pot:intent.pot}:{}),vessel:text(scheduleQuery.vessel),...(weeks===undefined?{}:{rangeWeeks:range})}:undefined;
      const candidates=[],warnings=[],apiNotes=[];
      let apiFailure='',dictionaryFailure=false,datePanelFailure=false,unmatchedVessel='',incompleteVesselSearch=false;
      const summary={rows:0,matched:0,empty:false,vesselFiltered:0};
      for(const mode of intent.modes) {try {
        latestVerifiedSearch=null;
        let apiFound=null;
        try{
          apiFound=await routesFromApi(mode,intent,queryDate,normalized,allowAlternativeVessels);
          unmatchedVessel||=apiFound.unmatchedVessel;
        }catch(error){
          incompleteVesselSearch||=error.code==='SCHEDULE_PAGES';
          // SITC refused the token itself, so its visible page cannot answer either.
          if(error.code==='LOGIN'&&siteToken())return {ok:false,error:error.message,candidates:[],context:{...inspectPage(),kind:'LOGIN_REQUIRED'}};
          if(error.code!=='LOGIN')apiNotes.push(`${mode==='DIRECT'?'直达':'中转'}船期接口未取得结果（${error.message}），改读网站页面。`);
          apiFailure||=error.message;
        }
        if(apiFound){
          incompleteVesselSearch||=apiFound.incomplete===true;
          candidates.push(...apiFound.candidates);
          summary.rows+=apiFound.summary.rows;summary.matched+=apiFound.summary.matched;
          summary.vesselFiltered+=apiFound.summary.vesselFiltered;summary.empty=summary.empty||apiFound.summary.empty;
          if(apiFound.summary.rows&&!apiFound.permitted){
            summary.permissionDenied=true;
            apiNotes.push('当前 SITC 账号没有 '+intent.pol+' 的订舱权限，船期只能查看，不能订舱。');
          }
          continue;
        }
        if(!scope&&!linked)throw Error('请在 SITC 打开可见的 Booking 船期查询表单。');
        let queryPorts;
        if(linked)({scope,queryPorts}=await verifyLinkedSearch(linked,mode,queryDate,intent,weeks));
        else queryPorts=await prepareSearch(scope,intent,queryDate,mode,explicit,weeks);
        await runSearch(scope);
        confirmSearchRange(scope,weeks,!!linked);
        if(visibleScheduleHasOtherPages(scope))incompleteVesselSearch=true;
        if(queryPorts.pot){
          const selected=selectedPortValues(searchInput(scope,SEARCH.pot));
          if(selected.length!==1||![queryPorts.pot.code,queryPorts.pot.name,queryPorts.pot.localName].some(alias=>alias&&equal(selected[0],alias)))
            throw Error('查询后 SITC 中转港与本票不一致，请重新查询。');
        }
        if(!linked)await resolveResultPortNames(scope,queryPorts);
        let found=routesFromVisible(doc,mode,queryPorts,normalized);
        if(allowAlternativeVessels&&normalized?.vessel&&!found.candidates.length&&found.summary.vesselFiltered){
          unmatchedVessel=normalized.vessel;
          found=routesFromVisible(doc,mode,queryPorts,{...normalized,vessel:''});
        }
        latestVerifiedSearch={scope,filters:scheduleFilterSnapshot(scope,mode)};
        for(const candidate of found.candidates)Object.assign(schedules.get(candidate.id),{queryDate,linked,searchProof:latestVerifiedSearch});
        candidates.push(...found.candidates);
        summary.rows+=found.summary.rows;
        summary.matched+=found.summary.matched;
        summary.vesselFiltered+=found.summary.vesselFiltered;
        summary.empty=summary.empty||found.summary.empty;
      }catch(error){dictionaryFailure||=error.code==='PORT_DICTIONARY';datePanelFailure||=error.code==='DATE_PANEL';warnings.push(`${mode==='DIRECT'?'直达':'中转'}查询暂停：${error.message}`);}}
      for(const route of candidates) {const entry=schedules.get(route.id);if(entry)entry.query=clone(doc);}
      summary.empty=summary.empty&&!summary.rows&&!warnings.length;
      const vesselLogs=unmatchedVessel?[{stage:'船名航次',message:'未匹配 '+unmatchedVessel+'，已列出同次查询的其他航次，等待选择。'}]:[];
      return {ok:candidates.length>0||!warnings.length,error:!candidates.length&&warnings.length?warnings.join('；'):undefined,apiFailure,dictionaryFailure,datePanelFailure,candidates,summary,unmatchedVessel,incompleteVesselSearch,context:inspectPage(),logs:[{stage:'查询条件',message:`起运港 ${intent.pol}，最终目的港 ${intent.pod}，查询起始时间 ${queryDate}，时间范围 ${range} 周，${intent.modes.map(mode=>mode==='DIRECT'?'直达':'中转').join('/')} ${intent.por?'，POR '+intent.por:''}。`},{stage:'搜索船期',message:`SITC 显示 ${summary.rows} 条船期，本票匹配 ${summary.matched} 条${summary.vesselFiltered?'，另有 '+summary.vesselFiltered+' 条被船名筛选排除':''}。`},...vesselLogs,...apiNotes.map(message=>({stage:'SITC 船期接口',message})),...warnings.map(message=>({stage:'待核对',message}))]};
    } catch(error) {return {ok:false,error:error.message,candidates:[],context:inspectPage()};}
  }
  function freshSearchError(message){
    return Object.assign(Error(message),{code:'FRESH_SEARCH_REQUIRED'});
  }
  function missingRouteFields(context,route,firstLegOnly=false){
    const fields={pol:'装货港',pod:'卸货港',del:'目的港',vessel:'船名航次',etd:'开航时间'};
    // A direct first leg may not populate DEL until the onward rows exist.
    // The completed transfer must still pass the normal DEL check before fill.
    if(firstLegOnly&&route.mode==='DIRECT')delete fields.del;
    const missing=Object.entries(fields).filter(([key])=>!context[key]).map(([,label])=>label);
    if(route.mode==='TRANSFER'&&context.pod&&equal(route.podCode,route.delCode)&&!equal(context.pod,route.podCode)){
      const legs=context.transferLegs;
      if(!legs?.length||!equal(legs.at(-1).to,route.delCode)||
        legs.some(leg=>!leg.from||!leg.to||!leg.etd||!leg.eta))missing.push('中转航段');
    }
    return missing;
  }
  async function selectedBookingContext(selection){
    let pending;
    return wait(()=>{
      const current=inspectPage();pending=current;
      if(selection!==openedSchedule)throw freshSearchError('本次选择的船期已变化。');
      if(current.kind!=='NEW_BOOKING')return null;
      const currentForm=form();
      if(selection.form&&(selection.form!==currentForm||selection.url!==current.url))throw freshSearchError('SITC 已切换到另一张订舱明细。');
      if(current.taskMarkers.some(id=>!fieldMatches(id,selection.taskId)))throw freshSearchError('当前订舱明细已有其他资料的任务号。');
      selection.form=currentForm;selection.url=current.url;
      return missingRouteFields(current,selection.entry.route,selection.firstLegOnly).length?null:{...current,openedTaskId:selection.taskId};
    },'网站尚未打开新建订舱表单，或表单航线仍未加载完成',12000).catch(error=>{
      if(error.code||pending?.kind!=='NEW_BOOKING')throw error;
      throw Error('已打开订舱明细，但 SITC 尚未回读：'+missingRouteFields(pending,selection.entry.route,selection.firstLegOnly).join('、')+'。');
    });
  }
  async function selectSchedule(route,taskId,firstLegOnly=false) {
    try {
      const page=inspectPage();
      if(!['NEW_BOOKING','SCHEDULE_SEARCH'].includes(page.kind))throw Error('请在 SITC 船期查询页或本票新建订舱明细中选择航次。');
      const known=schedules.get(route?.id);
      if(!known||JSON.stringify(stable(known.route))!==JSON.stringify(stable(route)))throw freshSearchError('当前页面没有本次所选船期行的查询记录。');
      if(firstLegOnly&&(!text(taskId)||route.mode!=='DIRECT'||!equal(route.podCode,route.delCode)||!route.bookable))
        throw Error('SITC 当前表单与本票选中的首程不一致，请重新查询首程。');
      if(page.kind==='NEW_BOOKING'){
        if(!text(taskId)||openedSchedule?.taskId!==taskId||openedSchedule.entry!==known||openedSchedule.firstLegOnly!==firstLegOnly||
          openedSchedule.form!==form()||openedSchedule.url!==page.url)throw freshSearchError('当前明细与所选任务、船期行的打开记录不一致。');
        const context=await selectedBookingContext(openedSchedule);
        return {ok:true,context,logs:[{stage:'进入订舱',message:'已核对本票所选航次先前打开的同一张新建明细，继续填写。'}]};
      }
      route=known.route;
      if(known.api){
        // Same steps as SITC's 订舱 button: POL permission, the route notice, then the new booking form for this voyage.
        const row=known.api;
        if(!route.bookable)throw Error('此船期当前不可订。');
        const allowed=await siteApi('/api/sitceb-system-service/ebSysAccountRolePort/validatePortPermission/'+encodeURIComponent(text(row.polHidden)||route.polCode));
        if(allowed!==true)throw Error('当前 SITC 账号没有 '+route.polCode+' 的订舱权限。');
        let notice='';
        try{notice=noticeText(await siteApi('/api/ebusiness/webNoticeConfig/queryNotice',{method:'POST',body:{pol:text(row.polHidden),del:text(row.isTs)==='1'?text(row.del):text(row.podHidden),singleContainerFlag:0}}));}catch{}
        openedSchedule={taskId,entry:known,firstLegOnly,form:null,url:''};
        root.location.hash='#/bookingSpace/bookingSpaceDetail?bookingInfo='+encodeURIComponent(JSON.stringify({...row,extend:false}));
        const context=await selectedBookingContext(openedSchedule);
        return {ok:true,context,logs:[{stage:'进入订舱',message:`已在后台打开 ${route.vessel} / ${route.etd} 的 SITC 新建订舱明细。`},
          ...(notice?[{stage:'SITC 航线提示',message:notice}]:[])]};
      }
      let {table,row}=known,usedVerifiedRow=false;
      if(known.query) {
        let scope=searchForm();if(!scope)throw Error('候选行已离开当前页面，请重新搜索。');
        const intent={pol:route.polCode,pod:route.delCode,por:route.mode==='TRANSFER'?route.porCode:'',pot:route.evidence.scheduleQuery?.pot};
        const date=known.queryDate||known.query.fields.etd,weeks=route.evidence.scheduleQuery?.rangeWeeks;
        if(canUseVerifiedSchedule(scope,known)){
          await settleDateBeforeBooking(scope,date);
          usedVerifiedRow=canUseVerifiedSchedule(scope,known);
        }
        if(!usedVerifiedRow){
          // Mode changes and replaced rows require a fresh search before using the action column.
          latestVerifiedSearch=null;
          if(known.linked)({scope}=await verifyLinkedSearch(known.linked,route.mode,date,intent,weeks));
          else await prepareSearch(scope,intent,date,route.mode,!!route.evidence.scheduleQuery,weeks);
          await runSearch(scope);
          await settleDateBeforeBooking(scope,date);
          ({table,row}=unique(matchingScheduleRows(route),'原候选船期已变化或不唯一，请重新搜索。'));
        }
        confirmSearchRange(scope,weeks,!!known.linked);
      }
      verifyScheduleRow(route,rowSignature(table,row));
      if(datePickerIsOpen())throw datePanelError('SITC 起始时间日历仍然打开，请选定具体日期后重试。');
      const booking=unique(scheduleRowBookingButtons(table,row),'同一船期行没有唯一 Booking/订舱 按钮，停止选择。');
      if(bookingDisabled(booking))throw freshSearchError('此船期当前不可订。');
      booking.click();
      openedSchedule={taskId,entry:known,firstLegOnly,form:null,url:''};
      const context=await selectedBookingContext(openedSchedule);
      return {ok:true,context,logs:[{stage:'进入订舱',message:`${usedVerifiedRow?'沿用已核实的船期结果。':''}已点击 ${route.vessel} / ${route.etd} 所在行的订舱，并核实打开新建订舱明细。`}]};
    }catch(error){return {ok:false,error:error.message,needsFreshSearch:error.code==='FRESH_SEARCH_REQUIRED',datePanelFailure:error.code==='DATE_PANEL',context:inspectPage()};}
  }
  function readTableContainers(scope) {
    const tables=all('.el-table,table',scope).filter(t=>!t.parentElement?.closest('.el-table')&&hasHeaders(scheduleHeaders(t),Object.keys(containerColumns).map(key=>LABELS[key])));
    return tables.flatMap(t=>scheduleRows(t).map(row=>{
      const vals=rowValues(t,row),read=key=>{const aliases=LABELS[key],headers=scheduleHeaders(t),index=headers.findIndex(h=>matchingLabel(h,aliases)),cell=all('td',row)[index],controls=all('input,select',cell).filter(visible);return controls.length===1?value(controls[0]):readValues(vals,aliases);};
      return {type:read('containerType'),quantity:read('quantity'),cargoType:read('cargoType')};
    })).filter(c=>c.type&&c.quantity);
  }
  function capture(expectedIdentifiers={}) {
    try {
      const expected=expectedIdentifiers.identifiers||expectedIdentifiers;
      const current=form(),records=[];
      if(current){
        const values=labeledValues(current),draft=visibleDraftStatus();
        if(draft&&!readValues(values,LABELS.status))values.Status=draft;
        const record=extractRecord({kind:'current-record',values,containers:readTableContainers(current),source:pageSource()},expected);
        if(record&&draft&&expected.route?.mode==='TRANSFER'&&expected.route.legs?.length){
          const verified=draftTransferTimes(current,values,expected.route);
          if(!verified)throw Error('草稿的中转分段与所选船期不一致，请核对页面。');
          record.etd=verified.etd;
          record.eta=verified.eta;
          if(verified.headerEtd.slice(0,10)!==verified.etd)record.source.headerEtd=verified.headerEtd;
          if(expected.route.evidence?.firstLeg&&verified.legPodEta&&verified.headerPodEta.slice(0,10)!==verified.legPodEta){
            record.source.headerPodEta=verified.headerPodEta;
            record.source.legPodEta=verified.legPodEta;
          }
        }
        if(record&&(!expected.taskId||matchesSavedTask(record,values,expected)))records.push(record);
      }
      if(!current)for(const table of bookingTables())for(const row of bodyRows(table)) {const record=extractRecord({kind:'list-row',values:rowValues(table,row),containers:[],source:pageSource()},expected);if(record)records.push(record);}
      if(records.length!==1)return {ok:false,error:records.length?'同一标识匹配多条记录，暂停关联。':'当前页面未找到明确对应的记录；请打开同票详情或列表。',records:[],context:inspectPage()};
      return {ok:true,record:records[0],records,context:inspectPage()};
    }catch(error){return {ok:false,error:error.message,context:inspectPage()};}
  }
  function poll(payload={}){
    const expected=payload.expectedIdentifiers||payload;
    if(!MyBooking.isListPage())return capture(expected);
    const context=inspectPage();
    if(context.kind==='LOGIN_REQUIRED')return {ok:false,error:'SITC 登录已失效，请重新登录后重试。',context};
    return {...MyBooking.captureVisible({identifiers:expected,taskId:payload.taskId,route:payload.route}),context};
  }
  async function setTransfer(plan) {
    const check=transferControl(form());
    if(!check){if(plan.transfer&&inspectPage({scheduleOnly:true}).transfer!==true)throw Error('此路径需要中转，但未找到中转控件或核实的船段。');return;}
    if(check.checked!==plan.transfer){const label=check.closest('label');if(!label)throw Error('Transfer 缺少可操作标签。');label.click();await wait(()=>check.checked===plan.transfer,'Transfer 回读失败');await delay(150);}
  }
  // A direct schedule is only the opening vessel. Convert the *same* unsaved
  // form through SITC's controls, then verify every leg before returning it.
  const reviewFirstLegFeeder=request=>prepareFirstLegTransfer(request,{reviewOnly:true});
  const reviewFirstLegHeader=request=>prepareFirstLegTransfer(request,{reviewOnly:true,reviewHeader:true});
  async function prepareFirstLegTransfer(request,{reviewOnly=false,reviewHeader=false}={}){
    const logs=[];
    try{
      const result=await withBookingWriteLock(async()=>{
        const {taskId,route,document:doc,letterVessel,letterEtd,porCode,delCode}=request||{};
        const selection=openedSchedule,entry=selection?.entry;
        const mismatch='SITC 当前表单与本票选中的首程不一致，请重新查询首程。';
        const unavailable='SITC 不支持将此首程转为中转订舱，未保存或提交。';
        const receiptError='SITC 首程表单的接货地 POR 与 '+porCode+' 不一致，未保存或提交。';
        const deliveryError='SITC 无法将首程表单的最终交货地设为 '+delCode+'，未保存或提交。';
        const stops=Core.transferPortNames(doc?.routing?.providedPOT);
        if(!selection?.firstLegOnly||!text(taskId)||taskId!==selection.taskId||
           !route?.bookable||route.mode!=='DIRECT'||entry!==schedules.get(route.id)||
           JSON.stringify(stable(route))!==JSON.stringify(stable(entry.route))||
           route.evidence?.source!=='sitc-visible'||!route.evidence.rowSignature||
           !Core.isTransferSailing(route.vessel)||!equal(Core.completeVesselVoyage(letterVessel),route.vessel)||
           (letterEtd&&letterEtd!==route.etd)||!stops.length||doc?.region!=='ID'||!doc.fields||
           ![route.polCode,route.podCode,porCode,delCode].every(validPortCode)||
           equal(route.podCode,delCode)||equal(route.polCode,delCode))throw Error(mismatch);
        const expectedPath=[doc.fields.pol,...stops,doc.fields.pod].map(name=>Ports.resolve(name).port?.code);
        if(expectedPath.some(code=>!code)||new Set(expectedPath).size!==expectedPath.length||
           expectedPath[0]!==route.polCode||expectedPath[1]!==route.podCode||expectedPath.at(-1)!==delCode||
           doc.routing.providedPOR&&Ports.resolve(doc.routing.providedPOR).port?.code!==porCode)throw Error(mismatch);
        const read=(full=false)=>{
          const page=inspectPage({scheduleOnly:!full});
          if(selection!==openedSchedule||selection.form!==form()||selection.url!==page.url||
             page.kind!=='NEW_BOOKING'||!page.newBooking||page.openedTaskId!==taskId||
             page.taskMarkers.some(id=>!fieldMatches(id,taskId))||
             !equal(page.pol,route.polCode)||!equal(page.vessel,route.vessel)||text(page.etd).slice(0,10)!==route.etd)
            throw Error(mismatch);
          return page;
        };
        const key=JSON.stringify([porCode,delCode,stops]);
        let itinerary=selection.preparedItinerary,justBuilt=false;
        if(itinerary&&itinerary.key!==key)throw Error(mismatch);
        if(reviewHeader){
          itinerary=selection.pendingHeader;
          if(!itinerary||itinerary.key!==key)throw Error(mismatch);
        }else if(selection.pendingHeader){
          throw Error('请在原订舱明细复核表头日期。');
        }else if(reviewOnly&&!itinerary){
          // Only the two date controls of the original feeder may change.
          // Never fall back to the form-writing or schedule-lookup branch.
          const pending=selection.pendingFeeder,page=read(),legs=page.transferLegs;
          if(!pending||pending.key!==key||legs.length!==expectedPath.length-1||
             pending.rows!==feederReviewRows(legs)||!matchesSelectedFirstLeg(route,legs[0])||
             !Core.isDomesticFeederRow(legs,legs.length-1))throw Error(mismatch);
          if(!Core.isDomesticFeeder(legs,legs.length-1))throw Error(feederDateWarning(legs.at(-1)));
          itinerary={key,path:expectedPath,legs,initialPodEta:pending.initialPodEta};
        }else if(!itinerary){
          if(selection.pendingFeeder)throw Error('请在原订舱明细补齐支线时间后复核。');
          const initial=read();
          if(!equal(initial.pod,route.podCode)||initial.del&&![route.podCode,delCode].some(code=>equal(initial.del,code)))
            throw Error(mismatch);
          const toggle=transferControl(selection.form);
          if(!initial.transfer&&(!toggle||toggle.disabled))throw Error(unavailable);
          await setTransfer({transfer:true});
          if(!read().transfer)throw Error(unavailable);
          const choosePort=async(field,code,message)=>{
            const page=read();
            if(equal(page[field],code))return true;
            if(page[field]&&!equal(page[field],field==='del'?route.podCode:route.polCode))throw Error(message);
            const item=findItem(LABELS[field],selection.form,true);
            const input=bookingPortInput(all('input:not([type="password"]):not([type="hidden"]),textarea,select',item).filter(visible));
            // Dictionary inputs may be readonly until clicked. Never force a
            // disabled or plain locked text field. DEL can update from the legs.
            const dictionary=input?.name==='port'||input?.closest?.('.gl-associate,.el-select')||item?.querySelector('.el-icon-search');
            if(!input||input.disabled||!dictionary){
              if(field==='del')return false;
              throw Error(message);
            }
            try{await portDictionary(input,code);}catch{throw Error(message);}
            if(!equal(read()[field],code))throw Error(message);
            return true;
          };
          await choosePort('por',porCode,receiptError);
          const deliveryChosen=await choosePort('del',delCode,deliveryError);
          if(!equal(read().por,porCode))throw Error(receiptError);
          try{
            itinerary={key,initialPodEta:initial.podEta,...await buildFirstLegItinerary(request,logs,read)};
            justBuilt=true;
          }catch(error){
            if(error.feederRows){
              read();
              selection.pendingFeeder={key,rows:error.feederRows,initialPodEta:initial.podEta};
            }
            throw error;
          }
          if(!deliveryChosen)await choosePort('del',delCode,deliveryError);
        }
        const {path,legs}=itinerary;
        if(path.length!==expectedPath.length||path.some((code,i)=>code!==expectedPath[i]))throw Error(mismatch);
        const readItinerary=(settling=false,full=false)=>{
          const page=read(full);
          if(!page.transfer)throw Error(unavailable);
          if(!equal(page.por,porCode))throw Error(receiptError);
          if(!equal(page.del,delCode))throw Error(deliveryError);
          if(!settling&&itinerary.expectXiamen&&page.pod!=='CNXMN')
            throw Error('SITC 卸货港未切换到厦门 CNXMN，已保留原表，请核对后再保存。');
          const validPod=itinerary.arrivalPort?equal(page.pod,itinerary.arrivalPort):
            path.slice(1).some(port=>equal(page.pod,port));
          if(!(validPod||settling&&!page.pod)||JSON.stringify(page.transferLegs)!==JSON.stringify(legs))throw Error(mismatch);
          return page;
        };
        if(itinerary!==selection.preparedItinerary&&!reviewHeader)
          await settleFirstLegArrival(itinerary,route,readItinerary,justBuilt);
        const context=readItinerary(false,true);
        if(itinerary.arrivalPort){
          const index=legs.findIndex(leg=>equal(leg.to,itinerary.arrivalPort)),expected=legs[index].eta;
          const actual=legDates('',context.podEta).eta;
          if(context.arrivalNotice)logs.push({stage:'中转航段',message:context.arrivalNotice});
          else if(actual!==expected&&!reviewHeader&&isLockedFirstArrival(context,selection,itinerary)){
            // Retain the actual header and the entire original itinerary.
            // The person sees this exact read-only mismatch before saving.
            itinerary.lockedPodEta=context.podEta;
            context.podEtaFromFirstLeg=true;
            const remaining=transferDateConflicts(context);
            if(remaining.length)throw Error(remaining.join('\n'));
            delete context.transferDateWarnings;
            logs.push({stage:'中转航段',message:Core.firstLegArrivalNotice(context)});
          }else if(actual!==expected){
            selection.pendingHeader=itinerary;
            delete selection.pendingFeeder;
            throw Error(`SITC 表头 ${context.pod} 抵港日仍为 ${actual||'（空）'}，航段抵港日为 ${expected}。已保留原表，未保存或提交。请核对后点「复核表头日期」。`);
          }else logs.push({stage:'中转航段',message:`SITC 表头 ${context.pod} 抵港日已与第 ${index+1} 程核对一致，为 ${expected}。`});
        }
        verifyTransferLegs({transferPath:path,transferVessel:route.vessel,arrivalPort:itinerary.arrivalPort,mode:'fill'},context);
        selection.preparedItinerary=itinerary;
        delete selection.pendingFeeder;
        delete selection.pendingHeader;
        return {ok:true,context,logs};
      });
      if(!result.ok)throw Error(result.error);
      return result;
    }catch(error){
      let context;
      try{
        context=inspectPage();
        if(openedSchedule?.pendingFeeder&&context.openedTaskId===request?.taskId&&context.newBooking)
          context.pendingFeederId=openedSchedule.entry.route.id;
        if(openedSchedule?.pendingHeader&&context.openedTaskId===request?.taskId&&context.newBooking)
          context.pendingHeaderId=openedSchedule.entry.route.id;
      }catch{}
      return {ok:false,beforeSave:true,error:error.message,logs,context};
    }
  }
  function tableFor(headers,scope=form()) {
    return unique(all('.el-table,table',scope).filter(t=>visible(t)&&!t.parentElement?.closest('.el-table')&&hasHeaders(scheduleHeaders(t),headers)),`未找到唯一 ${headers.map(labels=>[].concat(labels)[0]).join('/')} 明细表，停止填写。`);
  }
  function sectionToggles(section,scope,labels=all('label',scope)){
    return labels.filter(el=>matchingLabel(el.textContent,section.labels)&&el.querySelector('input[type="checkbox"]')&&visible(el));
  }
  function verifySectionSelection(doc,scope,{requireActive=true}={}){
    const labels=all('label',scope);
    for(const [key,section] of Object.entries(sections)){
      const toggles=sectionToggles(section,scope,labels);
      if(toggles.length>1)throw Error('SITC '+section.labels[1]+'勾选项不唯一，请核对当前明细。');
      const enabled=Core.sectionEnabled(doc,key),checked=toggles[0]?.querySelector('input[type="checkbox"]').checked;
      if(!enabled&&checked)
        throw Error('SITC 已勾选'+section.labels[1]+'，与本票资料不符，请核对该栏目后继续。');
      if(requireActive&&enabled&&checked===false)throw Error('SITC '+section.labels[1]+'尚未勾选，请核对本票明细。');
    }
  }
  async function openSection(section,scope=form()){
    const findTable=()=>all('.el-table,table',scope).filter(table=>visible(table)&&!table.parentElement?.closest('.el-table')&&hasHeaders(scheduleHeaders(table),section.headers));
    const awaitingSoc=()=>section===sections.soc&&all('.el-message-box.bookInfo-wider-confirm-box').some(box=>visible(box)&&/我司拒绝接载以下箱号前缀的SOC箱|refuses to accept SOC containers with the following container number prefixes/i.test(box.textContent));
    function checkSocNotice(){
      if(awaitingSoc())throw Error('请核对 SITC 提示的 SOC 拒载箱号前缀，在网站确认后继续填写本票。');
    }
    checkSocNotice();
    const existing=findTable();
    if(existing.length&&(section!==sections.soc||existing.some(table=>scheduleRows(table).length)))return unique(existing,section.labels[1]+'表不唯一。');
    const label=unique(sectionToggles(section,scope),'未找到唯一的'+section.labels[1]+'勾选项。');
    const checkbox=label.querySelector('input[type="checkbox"]');
    if(!checkbox.checked){if(checkbox.disabled)throw Error(section.labels[1]+'勾选项不可用。');label.click();}
    return wait(()=>{checkSocNotice();const tables=findTable();return checkbox.checked&&tables.length===1&&(section!==sections.soc||scheduleRows(tables[0]).length)&&tables[0];},section.labels[1]+'明细尚未打开。');
  }
  function cellsForValue(cell,expected,kind,position,count){
    if(!cell)throw Error('未找到对应列。');
    if(kind==='checkbox')return [[unique(all('input[type="checkbox"]',cell),'未识别该列复选框。'),expected]];
    if(kind==='port'){
      const input=bookingPortInput(requiredControls(cell));
      if(!input)throw Error('无法定位还箱港代码字典。');
      return [[input,expected]];
    }
    if(kind!=='cas'&&position===undefined)return [[inputFor(cell),expected]];
    const inputs=requiredControls(cell);
    if(kind==='cas'){
      const parts=/^(\d{2,6})-(\d{2})-(\d)$/.exec(text(expected));
      if(!parts||inputs.length!==3)throw Error('CAS 编号或三段输入框无法确认。');
      return inputs.map((input,i)=>[input,parts[i+1]]);
    }
    if(inputs.length!==count)throw Error('此列的输入框数量与 SITC 模板不符。');
    return [[inputs[position],expected]];
  }
  async function writeTable(table,data,mapping,checks,addNames,sectionLabel='明细') {
    const headers=scheduleHeaders(table);
    const isContainer=hasHeaders(headers,Object.keys(containerColumns).map(key=>LABELS[key]));
    const tableLabel=isContainer?Core.CONTAINER_SECTION:sectionLabel;
    let rows=scheduleRows(table);
    if(rows.length>data.length)throw Error(`${tableLabel} · 序号 ${data.length+1} 起超出本票资料，请核对网页现有行。`);
    while(rows.length<data.length){
      const rowLabel=`${tableLabel} · 序号 ${rows.length+1}`;
      const area=table.closest('.filter-container-content')||table.closest('.el-form-item')||table.parentElement;
      const add=unique(namedButtons(addNames,area),rowLabel+' · 未识别到唯一新增行入口。');
      if(add.disabled)throw Error(rowLabel+' · 新增行按钮不可用。');
      const count=rows.length;
      add.click();
      rows=await wait(()=>{
        const current=scheduleRows(table);
        return current.length===count+1?current:null;
      },rowLabel+' · 新增行未回读。');
    }
    for(let i=0;i<data.length;i++)for(const [key,aliases,kind,position,count] of mapping){
      const expected=data[i][key],provided=expected!=null&&expected!=='';
      const generatedWeight=key==='totalWeight'&&!!data[i].equipmentType&&Number(data[i].cargoWeight)>0;
      if(!provided&&!generatedWeight)continue;
      const label=isContainer?Core.containerFieldLocation(`containers.${i}.${containerColumns[key]}`):`${tableLabel} · 序号 ${i+1} · ${(position!==undefined&&Core.specialFields[key]?.[0])||aliases[1]||aliases[0]}`;
      try {
        const columns=headers.map((header,index)=>matchingLabel(header,aliases)?index:-1).filter(index=>index>=0);
        const index=unique(columns,'目标表列缺失或不唯一。'),cell=all('td',rows[i])[index];
        const optionKey=kind==='choose'?({equipmentType:'containerType',type:'hangerType'}[key]||key):undefined;
        for(const [input,part] of cellsForValue(cell,expected,kind,position,count)){
          if(kind==='derived'&&(input.disabled||input.readOnly)){
            // Vue recalculates gross weight after both box type and cargo weight have committed.
            await delay(0);
            const actual=value(input);
            if(!actual||(key==='totalWeight'&&(!Number.isFinite(Number(actual))||Number(actual)<=0)))
              throw Error('SITC 尚未回填有效值，请核对同一行的来源字段。');
            if(provided&&!fieldMatches(actual,part))throw Error('SITC 自动回填「'+actual+'」与资料「'+part+'」不符，请核对。');
            checks.push({input,expected:actual,label});
            continue;
          }
          if(!provided)continue;
          if(kind==='checkbox'){
            const raw=text(part).toUpperCase(),bool=['1','YES','Y','是','TRUE'].includes(raw);
            const owned=previousWrite(checks,input,label),changed=bool!==input.checked;
            if(!bool&&!['0','NO','N','否','FALSE'].includes(raw))throw Error('复选项需要明确的是或否。');
            if(bool!==input.checked){
              if(input.disabled||input.checked&&!(owned&&checks.allowEdit))throw Error('请核对网站已有复选值。');
              input.click();
            }
            checks.push({input,expected:bool,label,checkbox:true,owned:changed||owned});
            continue;
          }
          if(kind==='port'){
            const selected=selectedPortValues(input);
            if(selected.length&&!selected.some(code=>equal(code,part)))throw Error('已有还箱港与本票不符。');
            const port=await portDictionary(input,part);
            checks.push({input,expected:port.code,label});
            continue;
          }
          // CAS components are identifiers: leading zeros must survive on re-read.
          const exact=kind==='cas'||key==='unNo';
          const matchKey=kind==='phone'?'phone':optionKey;
          if(kind==='phone'&&!phoneDigits(part))throw Error('请核对电话并提供单一号码，可使用前置加号、数字、空格和连字符。');
          const match=exact?value(input)===text(part):selectionMatches(input,matchKey,part);
          const owned=previousWrite(checks,input,label),wasEmpty=!value(input);
          if(!wasEmpty&&!match&&!(owned&&checks.allowEdit)){
            const actual=input.selectedOptions?.[0]?.textContent||value(input);
            throw Error(`SITC 当前值「${text(actual)}」与客户值「${part}」不一致，请核对。`);
          }
          if(kind==='choose')await choose(input,part,{optionKey});
          else if(kind!=='phone'||!match)setText(input,part);
          checks.push({input,expected:exact?text(part):part,label,key:matchKey,exact,owned:owned||wasEmpty});
        }
      } catch(error) {
        throw Error(label+' · '+error.message);
      }
    }
  }
  function attachmentPlan(attachment) {
    if(!attachment || attachment.purpose!=='MSDS'||attachment.selected!==true)throw Error('只处理员工明确选择并标注为 MSDS 的附件。');
    if(!text(attachment.name)||!text(attachment.base64))throw Error('MSDS 附件内容未就绪，请重新选择原件。');
    if(!/\.(pdf|docx?|png|jpe?g)$/i.test(attachment.name)||!/^[A-Za-z0-9+/\r\n]*={0,2}$/.test(attachment.base64))throw Error('MSDS 文件格式或 base64 内容无效。');
    return attachment;
  }
  async function writeConditionalRows(doc,checks,scope=form()){
    let dgTable;
    if(Core.sectionEnabled(doc,'dg')&&doc.cargo.dg.length){
      dgTable=await openSection(sections.dg,scope);
      await writeTable(dgTable,doc.cargo.dg,dgColumns,checks,sections.dg.labels,'危险品');
    }
    if(Core.sectionEnabled(doc,'special')&&doc.cargo.special?.length){
      const table=await openSection(sections.special,scope);
      await writeTable(table,Core.specialRows(doc),specialColumns,checks,sections.special.labels,'特种箱');
    }
    for(const key of ['reefer','soc','hanging']){
      if(!Core.sectionEnabled(doc,key))continue;
      const rows=key==='reefer'?Core.reeferRows(doc):doc.cargo[key]||[];
      if(!rows.length)continue;
      const section=sections[key],table=await openSection(section,scope);
      await writeTable(table,rows,section.columns,checks,section.labels,section.labels[1]);
    }
    if(dgTable)await validateDgTemperatures(dgTable);
  }
  async function validateDgTemperatures(table){
    // One header star covers several UN rows. SITC's blur validator evaluates each UN separately.
    await delay(0);
    const headers=scheduleHeaders(table),rows=scheduleRows(table),pending=[];
    for(const [key,labels] of dgColumns){
      if(!Core.dgTemperatureKeys.includes(key))continue;
      const index=headers.findIndex(label=>label.includes('*')&&matchingLabel(label,labels));
      if(index<0)continue;
      for(const [i,row] of rows.entries()){
        const cell=all('td',row)[index],input=inputFor(cell);
        if(value(input))continue;
        const item=input.closest('.el-form-item'),location='危险品第 '+(i+1)+' 行 · '+labels[1];
        if(!item||input.disabled)throw Error(location+'的条件必填状态无法核实。');
        input.dispatchEvent(new Event('blur'));
        pending.push({item,location});
      }
    }
    if(!pending.length)return;
    await delay(0);
    await wait(()=>{
      const unsettled=pending.find(({item})=>!item.classList.contains('is-error')&&!item.classList.contains('is-success'));
      return !unsettled;
    },'SITC 尚未返回危险品逐行温度校验，请核对 '+pending.map(entry=>entry.location).join('、')+'。');
  }
  const attachmentProofByForm=new WeakMap();
  const preparedUploads=new WeakMap();
  function verifyDeclaredRows(doc,scope,attachment){
    if(!Core.sectionEnabled(doc,'dg')||!doc.cargo.dg?.length)throw Error('请先填写本票危险品明细。');
    const table=tableFor(sections.dg.headers,scope),headers=scheduleHeaders(table),rows=scheduleRows(table);
    const unColumn=unique(headers.flatMap((heading,index)=>matchingLabel(heading,LABELS.unNo)?[index]:[]),'SITC 危险品 UN 列不唯一。');
    if(rows.length!==doc.cargo.dg.length)throw Error('SITC 危险品明细行数已变化，请重新核对。');
    for(const [index,item] of doc.cargo.dg.entries()){
      if(!/^\d{4}$/.test(item.unNo)||!Core.matchesMSDS(attachment,doc,index,true)||
        text(value(inputFor(all('td',rows[index])[unColumn])))!==item.unNo)throw Error('请核对 SITC 危险品第 '+(index+1)+' 行 UN 与本票 MSDS。');
    }
  }
  function selectAttachment(file,a){
    const bytes=Uint8Array.from(atob(a.base64),c=>c.charCodeAt(0));
    if(!bytes.length||bytes.length>10*1024*1024)throw Error('MSDS 原件为空或超过 SITC 的 10 MB 限制。');
    const transfer=new DataTransfer();transfer.items.add(new File([bytes],a.name,{type:a.mimeType||'application/octet-stream'}));file.files=transfer.files;
    if(![...(file.files||[])].some(selected=>selected.name===a.name&&selected.size===bytes.length))
      throw Error('MSDS '+a.name+' 原件选择未回读，停止上传。');
    return bytes.length;
  }
  async function uploadInDialog(attachments,scope,open,taskId,readOnly=false){
    const originals=readOnly?attachments:attachments.map(attachmentPlan),a=originals[0];
    if(originals.some(x=>x.name!==a.name||x.base64!==a.base64))
      throw Error('SITC 的本票 MSDS 附件窗口只接受一个文件，请核对覆盖全部 UN 明细的原件。');
    const signature=readOnly?a.signature:await digest(a.base64),prior=attachmentProofByForm.get(scope);
    if(prior?.pending&&(prior.taskId!==taskId||prior.signature!==signature||prior.name!==a.name))
      throw Error('上次 MSDS 上传结果待核实，请先查看 SITC 附件窗口。');
    const visibleDialogs=()=>all('.el-dialog,[role="dialog"]').filter(visible);
    const before=new Set(visibleDialogs());
    const current=prior?.dialog&&before.has(prior.dialog)?prior.dialog:null;
    if(!current)open.click();
    const dialog=current||await wait(()=>{
      const found=visibleDialogs().filter(d=>!before.has(d)&&['attachments','attachment','附件'].some(label=>equal(d.querySelector('.drag-head .dialog-title,.el-dialog__title')?.textContent||d.getAttribute?.('aria-label'),label))&&
        all('input[type="file"]',d).length===1);
      // Element's dialog role and its inner panel can describe the same picker.
      const inputs=new Set(found.map(d=>d.querySelector('input[type="file"]')));
      return inputs.size===1&&found.find(d=>!found.some(other=>other!==d&&d.contains?.(other)));
    },'MSDS 附件上传窗口未打开或不唯一。');
    // The carrier loads existing attachments from the booking in the dialog's opened hook.
    await wait(()=>!dialog.closest?.('.dialog-fade-enter-active,.dialog-fade-enter'),'MSDS 附件窗口尚未就绪。');
    if(scope.isConnected===false||!visible(dialog))throw Error('本票订舱表单或 MSDS 附件窗口已切换。');
    const fileLabels=['Filename','Attachment','Attachment Name','文件名','附件名称'],timeLabels=['Upload time','Time','上传时间'];
    const table=tableFor([fileLabels,timeLabels],dialog);
    const headers=scheduleHeaders(table),fileIndex=headers.findIndex(h=>matchingLabel(h,fileLabels)),
      timeIndex=headers.findIndex(h=>matchingLabel(h,timeLabels));
    const records=()=>scheduleRows(table).map(row=>{const cells=all('td',row);return {row,name:text(cells[fileIndex]?.textContent),time:text(cells[timeIndex]?.textContent)};});
    const file=unique(all('input[type="file"]',dialog),'MSDS 附件上传控件不唯一。');
    const existing=records();
    const closeButtons=()=>all('.drag-head .dialog-opt .el-icon-close,.el-dialog__headerbtn',dialog).filter(visible);
    let proof;
    if(existing.length&&!prior?.pending){
      const saved=existing[0];
      if(existing.length!==1||!prior||prior.taskId!==taskId||prior.signature!==signature||prior.name!==a.name||saved.name!==a.name||saved.time!==prior.time)
        throw Error('SITC 已有 MSDS 附件，无法确认与本票所选原件一致，请核对附件窗口。');
      proof={...prior,input:file,successEntry:saved.row};
    }else{
      if(readOnly)throw Error('未能重新核对本票 MSDS 文件名和上传时间，停止保存。');
      const warnings=()=>all('.el-message--error,.el-message--warning').filter(visible);
      const beforeUpload=new Map(warnings().map(el=>[el,text(el.textContent)]));
      let size=prior?.size;
      if(!prior?.pending){
        if(file.disabled)throw Error('MSDS 附件上传控件已禁用。');
        size=selectAttachment(file,a);
        attachmentProofByForm.set(scope,{taskId,signature,name:a.name,size,dialog,pending:true});
        file.dispatchEvent(new Event('change',{bubbles:true}));
      }
      const saved=await wait(()=>{
        const rows=records();
        if(rows.length===1&&rows[0].name===a.name&&/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(rows[0].time))return rows[0];
        const rejected=warnings().find(el=>text(el.textContent)&&text(el.textContent)!==beforeUpload.get(el));
        if(rejected){
          attachmentProofByForm.delete(scope);
          const close=closeButtons();if(close.length===1)close[0].click();
          throw Error('SITC 上传提示：'+text(rejected.textContent));
        }
        return false;
      },'MSDS '+a.name+' 上传结果待核实，请先查看 SITC 附件窗口中的文件名和上传时间。',60000);
      proof={input:file,successEntry:saved.row,taskId,name:a.name,size,originalSelected:true,signature,time:saved.time,dialog};
      attachmentProofByForm.set(scope,proof);
    }
    const closer=unique(closeButtons(),'MSDS 已核对，未找到唯一的关闭附件窗口按钮。');
    closer.click();await wait(()=>!visible(dialog),'MSDS 附件窗口尚未关闭。');
    return [{...proof,attachments:originals.map(({id,name})=>({id,name,time:proof.time}))}];
  }
  async function uploadAttachments(attachments,taskId) {
    const scope=form(),opener=namedButtons(['MSDS Upload','Upload MSDS','MSDS 附件上传','MSDS 上传','上传 MSDS 附件'],scope);
    if(opener.length)return uploadInDialog(attachments,scope,unique(opener,'MSDS 上传入口不唯一。'),taskId);
    const proofs=[];
    for(const original of attachments){const a=attachmentPlan(original),item=findItem(['MSDS'],form());const file=unique(all('input[type="file"]',item),'MSDS 上传入口未知或不唯一，停止操作。');
      const previousSuccess=new Set(all('.el-upload-list__item.is-success',item));
      if(previousSuccess.size||file.files?.length)throw Error('SITC 已有 MSDS 文件，停止重复上传。');
      const size=selectAttachment(file,a);
      file.dispatchEvent(new Event('change',{bubbles:true}));
      const successEntry=await wait(()=>all('.el-upload-list__item.is-success',item).find(el=>!previousSuccess.has(el)&&visible(el)&&text(el.textContent).includes(a.name)),`MSDS ${a.name} 原件上传尚未取得新的成功记录；停止保存。`);
      proofs.push({input:file,name:a.name,size,originalSelected:true,successEntry,attachments:[{id:a.id,name:a.name,time:''}]});
    }
    return proofs;
  }
  async function digest(value) {const result=await root.crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return [...new Uint8Array(result)].map(n=>n.toString(16).padStart(2,'0')).join('');}
  function fieldReplacement(plan,key,input,current,generatedDesc,checks) {
    if(!newBookingPlans.has(plan))return null;
    if(checks?.previous?.has(input)){
      if(checks.allowEdit&&previousWrite(checks,input,LABELS[key]?.[0]||key))return {kind:'verified-edit',previous:current};
      if(!generatedDesc)return null;
    }
    if((key==='freeTime'&&fieldMatches(current,'NIL'))||(key==='packageDesc'&&fieldMatches(current,'PACKAGE(S)')))return {kind:'known-new-booking-default',previous:current};
    if(['packages','volume','grossWeight','netWeight'].includes(key)&&fieldMatches(current,'0'))return {kind:'known-new-booking-default',previous:current};
    // 0.7.28: SITC presets these choices on a new booking (e.g. Bill Type ORIGINAL BL, CY-CY); the booking's own choice replaces them.
    if(['transportTerms','payType','billType'].includes(key))return {kind:'known-new-booking-default',previous:current};
    if(key==='packageType'&&fieldMatches(current,'PKGS')&&fieldMatches(value(field('packageDesc')),'PACKAGE(S)')){
      return {kind:'known-new-booking-default',previous:current};
    }
    if(key==='packageDesc'&&generatedDesc?.input===input&&fieldMatches(current,generatedDesc.generated)) {
      const {before,generated,packageTypeBefore,packageTypeAfter}=generatedDesc;
      return {kind:'package-type-autofill',before,generated,packageTypeBefore,packageTypeAfter};
    }
    return null;
  }
  async function writeField(key,expected,checks,kind='text',{plan,generatedDesc,skipped,notes}={}) {
    if(expected===undefined||expected==='')return;
    let fullHsCode='';
    if(key==='hsCode'){
      expected=Core.normalizeHsCode(expected);
      if(!expected){
        const message='HS CODE 无法识别唯一编码，请核对';
        if(skipped){skipped.push(message);return;}
        throw Error(message+'。');
      }
      // Both HS CODE labels identify SITC's eight-byte hsCodeCn field. JP and KR are separate.
      if(expected.length===10&&newBookingPlans.has(plan)&&plan.document.region==='ID'&&
        /^ID[A-Z0-9]{3}$/i.test(plan.ports.pol)&&/^CN[A-Z0-9]{3}$/i.test(plan.ports.del)){
        fullHsCode=expected;
        expected=expected.slice(0,8);
      }
    }
    const label=LABELS[key]?.[0]||key,input=field(key,form(),!!skipped||key==='bookingParty');
    if(!input){
      if(key==='bookingParty'){notes?.push({stage:'可选资料',message:'当前 SITC 表单未提供独立的订舱方字段，原值保留在任务资料中。'});return;}
      skipped.push(label+' 未找到填写位置');return;
    }
    const current=value(input),matched=bookingValueMatches(key,current,expected);
    // 0.7.29: a choice SITC locks on the form (Bill Type on a new booking) is left as SITC set it; the rest still fills.
    if((kind==='choose'||kind==='dictionary')&&input.disabled){
      if(!matched)notes?.push({stage:'网站锁定',message:`${label} 由 SITC 锁定为「${current||'空'}」，本票资料「${expected}」未写入此栏。`});
      return;
    }
    let replacement=current&&!matched?fieldReplacement(plan,key,input,current,generatedDesc,checks):null;
    if(fullHsCode&&Core.normalizeHsCode(current)===fullHsCode)
      replacement={kind:'cn-tariff-line',previous:current};
    if(current&&!matched&&!replacement){
      const detail=key==='hsCode'?`，SITC 为「${current}」，本票预期为「${expected}」`:'';
      const message=label+' 已有不同资料'+detail;
      if(skipped){skipped.push(message+'，请核对');return;}
      throw Error(message+'，停止以避免混单。');
    }
    if(kind==='choose'||kind==='dictionary'){
      if(!matched)await choose(input,expected,{dictionary:kind==='dictionary',optionKey:kind==='choose'?key:undefined});
    }else setText(input,expected);
    checks.push({input,expected,key,label,owned:!current||!!replacement||previousWrite(checks,input,label),...(replacement?{replacement}:{})});
    if(fullHsCode)notes?.push({stage:'SITC 字段格式',message:`HS CODE 使用八位中国税则号列「${expected}」，原商品编码「${fullHsCode}」保留在本票资料。`});
  }
  async function revealCommodityName(scope,optional=false) {
    const findCommodityName=()=>findItem(LABELS.commodityName,scope,true);
    if(findCommodityName())return;
    const openers=all('#cargoInfo button.openClick',scope).filter(button=>visible(button)&&!button.disabled&&
      button.querySelector('i.el-icon-arrow-down')&&matchingLabel(button.textContent,['Expand/Collapse','Pack other information','展开其他信息']));
    if(openers.length!==1)return;
    openers[0].click();
    const shown=wait(findCommodityName,'展开其他信息后仍未找到 Commodity Name，请核对页面。');
    // 「填写并回读」 lists a field that stays missing and still fills the rest.
    await (optional?shown.catch(()=>{}):shown);
  }
  async function revealParties(scope) {
    const findShipper=()=>findItem(LABELS.shipperName,scope,true);
    if(findShipper())return;
    const toggles=all('#consignerInfo .consignerInfo-button',root.document).filter(el=>visible(el)&&el.querySelector('i.el-icon-arrow-down'));
    if(toggles.length!==1)return;
    toggles[0].click();
    await wait(findShipper,'展开 Shipper/Consignee 后仍未找到 Shipper Name，请核对页面。');
  }
  async function writeBookingFields(plan,checks=[],skipped,notes,checkpoint) {
    if(plan.transfer) {
      if(!text(plan.ports?.por))throw Error('中转服务需要接货地 POR，停止填写。');
      const item=findItem(LABELS.por);
      const por=bookingPortInput(all('input:not([type="hidden"]),textarea,select,[contenteditable="true"]',item).filter(visible));
      if(!por)throw Error('接货地 POR 输入控件不唯一，请核对。');
      if(!equal(value(por),plan.ports.por))await choose(por,plan.ports.por,{dictionary:true});
      checks.push({input:por,expected:plan.ports.por,label:'POR'});
    }
    const f=plan.document.fields,plain=async(key,expected,kind='text')=>{
      if(expected===undefined||expected==='')return;
      if(checkpoint)await checkpoint();
      return writeField(key,expected,checks,kind,{plan,skipped,notes});
    };
    if(f.commodityName&&newBookingPlans.has(plan))await revealCommodityName(form(),!!skipped);
    let packageDescBefore=null;
    let skipPackage=false;
    if(f.packageDesc!==undefined&&f.packageDesc!==''){
      const input=field('packageDesc',form(),!!skipped),current=value(input);
      if(current&&!fieldMatches(current,f.packageDesc)&&!fieldReplacement(plan,'packageDesc',input,current,undefined,checks)){
        if(!skipped)throw Error('Package Desc 已有不同资料，停止以避免混单。');
        skipped.push('Package Desc 已有不同资料，请核对包装描述和包装类型');skipPackage=true;
      }
      if(input)packageDescBefore={input,value:current};
    }
    for(const key of ['actualShipper','bookingParty','freeTime','commodity','commodityName','shippingMark','packages','grossWeight','netWeight','volume','hsCode','priceRemark'])await plain(key,f[key]);
    for(const key of ['transportTerms','payType','billType'])await plain(key,f[key],'choose');
    if(!skipPackage){
      const packageType=BookingOptions.resolve('fields.packageType',f.packageType)?.value||f.packageType;
      const packageTypeInput=packageType?field('packageType',form(),!!skipped):null,packageTypeBefore=value(packageTypeInput);
      await plain('packageType',packageType,'dictionary');
      let generatedDesc=null;
      if(packageDescBefore&&packageTypeInput&&!fieldMatches(packageTypeBefore,packageType)){
        const packageTypeAfter=value(packageTypeInput),input=field('packageDesc',form(),!!skipped),generated=value(input);
        if(fieldMatches(packageTypeAfter,packageType)&&generated&&!fieldMatches(packageDescBefore.value,generated))generatedDesc={input,before:packageDescBefore.value,generated,packageTypeBefore,packageTypeAfter};
      }
      await writeField('packageDesc',f.packageDesc,checks,'text',{plan,generatedDesc,skipped});
    }
    if(['shipper','consignee','notify'].some(key=>f[key]))await revealParties(form());
    for(const key of ['shipper','consignee','notify'])if(f[key]){const [name,...address]=f[key].split('\n');await plain(key+'Name',name);if(address.length)await plain(key+'Address',address.join('\n'));}
    return checks;
  }
  function verifyFieldWrites(checks) {
    for(const check of checks){
      const matches=check.checkbox?check.input.checked===check.expected:check.exact?value(check.input)===check.expected:selectionMatches(check.input,check.key,check.expected);
      if(check.input.isConnected===false||!matches)throw Error(check.label+' 回读不一致，停止保存。');
    }
    return true;
  }
  const {hasTransferPlaceholder}=Core;
  const laneLabels=['Lane','航线'],vesselCodeLabels=['Vessel Code','船舶代码'];
  function sailingName(name,voyage,direction){
    if(!name||!voyage||!/\d/.test(voyage)||[name,voyage,direction].some(hasTransferPlaceholder))return '';
    const suffix=direction&&direction!=='-'&&!voyage.toUpperCase().endsWith(direction.toUpperCase())?direction:'';
    const vvl=text(name+' '+voyage+suffix);
    return Core.isTransferSailing(vvl)?vvl:'';
  }
  // The combined VVL column usually starts with a code. Keep the full text
  // for comparison with the actual vessel returned by the confirmation.
  function combinedSailing(raw){
    if(hasTransferPlaceholder(raw))return '';
    const words=text(raw).split(/\s+/);
    if(words.length<2)return '';
    const short=words.length>2?words.slice(1).join(' '):raw;
    return Core.isTransferSailing(short)?short:'';
  }
  const vesselKey=value=>norm(value).replace(/\s+/g,'');
  const vesselName=value=>text(value).replace(/\s+\S*\d\S*$/,'');
  const vesselNameLabels=['Vessel Name','船舶名称','船名'];
  function transferLegTable(){
    return unique(all('.el-table,table',form()).filter(table=>visible(table)&&!table.parentElement?.closest?.('.el-table')&&
      hasHeaders(scheduleHeaders(table),requiredLegColumns)),'未找到唯一的 SITC 中转明细表。');
  }
  function openVvlDialog(){
    return all('.el-dialog').filter(dialog=>visible(dialog)&&/VVL|船期/i.test(text(dialog.querySelector('.el-dialog__header')?.textContent)));
  }
  // 0.7.37: the Choose VVL window shows 10 sailings a page. Every page is read, so a second leg later in the list (e.g. a
  // HO CHI MINH→XIAMEN sailing after the first leg arrives) is found; the chosen row is then picked on its own page.
  const VVL_MAX_PAGES=10,VVL_MAX_WEEKS=4;
  const vvlTable=dialog=>all('.el-table',dialog).filter(visible)[0]||null;
  const vvlSignature=dialog=>JSON.stringify(bodyRows(vvlTable(dialog)||dialog).map(row=>text(row.textContent)));
  const vvlLoading=dialog=>all('.el-loading-mask',dialog).some(visible);
  function vvlPager(dialog,kind){
    const pager=all('.el-pagination',dialog).filter(visible)[0],button=pager?.querySelector('button.btn-'+kind);
    return button&&visible(button)&&!button.disabled?button:null;
  }
  function readVvlRows(dialog,page,from,to){
    const current=vvlTable(dialog);if(!current)return [];
    const headers=tableHeaders(current),col=aliases=>headers.findIndex(header=>aliases.some(alias=>equal(header,alias)));
    const index={lane:col(laneLabels),code:col(vesselCodeLabels),name:col(vesselNameLabels),voyage:col(['Voyage No','航次','VVL','船名航次']),direction:col(legColumns.voyageLeg),
      type:col(['Line Type','干支线']),carrier:col(['Carrier','承运人']),
      pol:col(['POL','起运港','起始港','装货港']),pod:col(['POD','目的港','抵达港','卸货港']),etd:col(['POL ETD','ETD','开航时间']),eta:col(['POD ETA','ETA','抵港时间'])};
    const rows=bodyRows(current).filter(row=>!row.querySelector('input[type="checkbox"]')?.disabled&&
      !row.querySelector('.el-checkbox.is-disabled')).map((row,position)=>{
      const cells=all('td',row).map(cell=>text(cell.textContent));
      const name=text(cells[index.name]),voyageText=text(cells[index.voyage]),direction=text(cells[index.direction]);
      const placeholder=[cells[index.lane],cells[index.code]].some(hasTransferPlaceholder);
      const vessel=placeholder?'':index.name>=0?sailingName(name,voyageText,direction):combinedSailing(voyageText);
      const feeder=!vessel&&(index.type<0||bookingValueMatches('lineType',cells[index.type],'Feeder'))&&
        (index.name>=0?/^(?:T\/S|FEEDER)$/i.test(name):
          /^(?:[A-Z0-9]+\s+)?(?:T\/S|FEEDER)(?:\s+(?:T\/S|\S*\d\S*))?$/i.test(voyageText));
      return {row,page,position,signature:text(row.textContent),vessel,feeder,carrier:text(cells[index.carrier]),voyageText:index.name>=0?vessel:voyageText,
        ...legDates(cells[index.etd],cells[index.eta]),pol:text(cells[index.pol]),pod:text(cells[index.pod])};
    }).filter(item=>validQueryDate(item.etd)&&(!item.eta||validQueryDate(item.eta)&&item.eta>=item.etd));
    // The window can retain the previous results during a new search. SITC
    // normally displays names here (including five-letter names like BATAM).
    const matches=(displayed,expected)=>{
      if(!displayed||equal(displayed,expected))return true;
      const code=Ports.resolve(displayed).port?.code;
      return code?equal(code,expected):!portCodePattern.test(displayed);
    };
    return rows.filter(item=>matches(item.pol,from)&&matches(item.pod,to));
  }
  const portCodePattern=/^[A-Z]{2}[A-Z0-9]{3}$/;
  async function turnVvlPage(dialog,button){
    const before=vvlSignature(dialog);
    button.click();
    await wait(()=>!vvlLoading(dialog)&&vvlSignature(dialog)!==before,'SITC 选船期窗口翻页超时。',15000);
    await delay(200);
  }
  const vvlStartLabels=[...SEARCH.date,'Sailing Date','Sailling Date','开航时间','开航日期','起始日期'];
  const vvlEndLabels=['End Date','结束时间','结束日期'];
  function vvlDateInputs(dialog){
    const pair=all('.el-range-input',dialog).filter(visible);
    if(pair.length){
      if(pair.length!==2)throw Error('选船期窗口的日期范围不唯一。');
      return pair;
    }
    return [searchInput(dialog,vvlStartLabels),searchInput(dialog,vvlEndLabels,true)];
  }
  async function closeTransferCalendar(outside){
    if(!datePickerIsOpen())return;
    // Element's datetime editor stays open on blur. A complete click outside
    // commits it without selecting a day in the previous leg's calendar.
    for(const type of ['mousedown','mouseup'])outside?.dispatchEvent(new MouseEvent(type,{bubbles:true}));
    await wait(()=>!datePickerIsOpen(),'SITC 选船期日期范围面板未关闭。',2500);
  }
  function transferDateInput(index,key){
    const table=transferLegTable(),row=scheduleRows(table)[index];
    return row?legInput(scheduleHeaders(table),all('td',row),key):null;
  }
  async function setTransferDate(index,key,expected,{estimated=false,beforeWrite}={}){
    const input=transferDateInput(index,key);
    if(value(input)===expected)return expected;
    if(input?.closest?.('.el-date-editor')&&!input.disabled&&!input.readOnly){
      // The first focus mounts Element's parser asynchronously. A change
      // dispatched in the same tick only updates the transient display text.
      input.focus();
      await wait(datePickerIsOpen,'SITC 未打开中转明细日期时间控件。',2500);
    }
    if(beforeWrite){
      try{beforeWrite(input);}
      catch(error){
        input.blur();
        await closeTransferCalendar(transferLegTable().querySelector('thead tr'));
        throw error;
      }
    }
    setText(input,expected,false);
    await delay(120);
    input.blur();
    await closeTransferCalendar(transferLegTable().querySelector('thead tr'));
    await delay(120);
    await wait(()=>{
      const actual=value(transferDateInput(index,key));
      return actual===expected||estimated&&[expected.slice(0,10),expected.slice(0,16)].includes(actual);
    },'SITC 中转明细日期时间回读不一致。',3000);
    return value(transferDateInput(index,key));
  }
  async function setVvlDates(dialog,startDate,endDate){
    if(!startDate)return;
    await closeTransferCalendar(dialog.querySelector('.el-dialog__header'));
    await setSearchDateBasis(dialog);
    const [,end]=vvlDateInputs(dialog);
    // A range may still end before the next leg starts. Move that boundary first
    // so the picker never has to accept an inverted interval.
    const order=end&&value(end)<startDate?[1,0]:end?[0,1]:[0];
    for(const index of order){
      const input=vvlDateInputs(dialog)[index],expected=index?endDate:startDate;
      if(value(input)===expected)continue;
      if(input.classList.contains('el-range-input')){
        setText(input,expected);
        await delay(100);
        // Element's two text inputs share a picker. Blur alone can leave the
        // previous range active until focus moves outside the editor.
        await closeTransferCalendar(dialog.querySelector('.el-dialog__header'));
      }else await commitSearchDate(input,expected);
    }
    await wait(()=>{
      const [a,b]=vvlDateInputs(dialog);
      return !datePickerIsOpen()&&value(a)===startDate&&(!end||b&&value(b)===endDate);
    },'SITC 选船期日期回读不一致。',2500);
  }
  async function prepareVvlDialog(dialog,from,to){
    await lookupPortField(dialog,SEARCH.pol,from);
    await lookupPortField(dialog,SEARCH.pod,to);
    const direct=all('label',dialog).filter(label=>visible(label)&&['Direct','直达'].some(name=>equal(label.textContent,name))&&label.querySelector('input[type="radio"]'));
    if(direct.length===1&&!direct[0].querySelector('input').checked)direct[0].click();
  }
  async function searchVvlDialog(dialog,from,to){
    const before=vvlSignature(dialog);
    unique(searchButtons(dialog),'选船期窗口没有唯一的查询按钮。').click();
    const started=Date.now();
    await wait(()=>{
      if(vvlLoading(dialog))return false;
      if(vvlSignature(dialog)!==before)return true;
      return Date.now()-started>2500;
    },'SITC 选船期窗口查询超时。',20000);
    await delay(300);
    // Back to the first page when the window kept another page from an earlier search.
    for(let guard=0;guard<VVL_MAX_PAGES&&vvlPager(dialog,'prev');guard++)await turnVvlPage(dialog,vvlPager(dialog,'prev'));
    const found=[];let page=1;
    found.push(...readVvlRows(dialog,page,from,to));
    while(page<VVL_MAX_PAGES){
      const next=vvlPager(dialog,'next');if(!next)break;
      await turnVvlPage(dialog,next);page++;
      found.push(...readVvlRows(dialog,page,from,to));
    }
    found.page=page;
    return found;
  }
  // Brings the window back to the page of the chosen sailing and returns that row as it is now shown.
  async function showVvlChoice(dialog,found,pick){
    let page=found.page;
    while(page>pick.page){const prev=vvlPager(dialog,'prev');if(!prev)break;await turnVvlPage(dialog,prev);page--;}
    while(page<pick.page){const next=vvlPager(dialog,'next');if(!next)break;await turnVvlPage(dialog,next);page++;}
    const row=readVvlRows(dialog,page,pick.pol,pick.pod).find(candidate=>candidate.vessel&&candidate.signature===pick.signature&&candidate.position===pick.position)?.row;
    if(!row)throw Error(`选船期窗口未找到所选航次 ${pick.vessel}（${pick.etd}），请在 SITC 手动选择。`);
    return {...pick,row};
  }

  async function addVvlRow(dialog,choice,from,to){
    const table=transferLegTable(),count=scheduleRows(table).length;
    const box=unique(all('label.el-checkbox,.el-checkbox',choice.row).filter(visible),'选船期窗口的勾选框不唯一。');
    box.click();
    await wait(()=>choice.row.querySelector('input[type="checkbox"]')?.checked,'选船期窗口未勾选所选航次。');
    unique(namedButtons(['Confirm','确定','确认'],dialog),'选船期窗口没有唯一的确认按钮。').click();
    await wait(()=>scheduleRows(transferLegTable()).length===count+1,'SITC 中转明细未加入所选航次。');
    const legs=readTransferLegs(form()),added=legs.at(-1);
    if(!added||!equal(added.from,from)||!equal(added.to,to))throw Error('SITC 中转明细新加的航段港口与所选不一致。');
  }
  // Only set a missing arrival after the confirmed vessel and voyage match.
  async function fillTransferArrival(count,choice,beforeWrite){
    const eta=validQueryDate(choice.eta)?choice.eta+' '+(choice.etaTime||'00:00:00'):'';
    if(!eta)return;
    const input=transferDateInput(count,'eta');
    if(input&&!value(input))await setTransferDate(count,'eta',eta,{beforeWrite});
    const scope=form(),leg=readTransferLegs(scope)[count];
    if(leg?.vessel&&leg.eta===choice.eta){
      const key=arrivalKey(leg);
      if(choice.etaTime==='00:00:00'){
        if(!midnightArrivals.has(scope))midnightArrivals.set(scope,new Set());
        midnightArrivals.get(scope).add(key);
      }else midnightArrivals.get(scope)?.delete(key);
    }
  }
  function chooseFirstLeg(found,wanted,requireExact=false){
    // Some VVL columns have no leading code. Do not drop a word from a complete vessel match.
    if(wanted)found=found.map(item=>item.voyageText&&vesselKey(item.voyageText)===vesselKey(wanted)?
      {...item,vessel:item.voyageText}:item);
    const exact=found.filter(item=>wanted&&vesselKey(item.vessel)===vesselKey(wanted));
    if(requireExact)return exact.length===1?exact[0]:undefined;
    return exact[0]||
      found.find(item=>wanted&&vesselKey(vesselName(item.vessel))===vesselKey(vesselName(wanted)))||
      [...found].sort((a,b)=>a.etd.localeCompare(b.etd))[0];
  }
  const transferColumns={
    type:['Line Type','干支线'],lane:laneLabels,code:vesselCodeLabels,name:vesselNameLabels,
    voyage:['Voyage No','航次'],direction:legColumns.voyageLeg,carrier:['Carrier','承运人'],
    from:legColumns.from,to:legColumns.to,etd:legColumns.etd,eta:legColumns.eta,
    loadTerminal:['Pol Yard','POL Terminal','装港码头'],unloadTerminal:['Pod Yard','POD Terminal','卸港码头']
  };
  function legInput(headers,cells,key){
    const columns=cells.filter((cell,i)=>matchingLabel(headers[i],transferColumns[key]));
    if(columns.length!==1)return null;
    const controls=all('input:not([type="hidden"])',columns[0]).filter(visible);
    if(key==='from'||key==='to')return bookingPortInput(controls);
    return controls.length===1?controls[0]:null;
  }
  function readLegVessel(headers,cells) {
    const read=key=>value(legInput(headers,cells,key));
    const [name,voyage,direction,lane,code]=['name','voyage','direction','lane','code'].map(read);
    // Feeder is the line type, never the value to put in Vessel Name.
    if([lane,code,name,voyage].every(v=>v==='T/S')&&direction==='-'&&
       bookingValueMatches('lineType',read('type'),'Feeder')&&read('carrier'))
      return {name,feeder:true,carrier:read('carrier'),vvl:''};
    return {name,vvl:[lane,code].some(hasTransferPlaceholder)?'':sailingName(name,voyage,direction)};
  }
  function transferVesselFields(table,index) {
    const row=scheduleRows(table)[index];
    return row?readLegVessel(scheduleHeaders(table),all('td',row)):{};
  }
  const transferLegVessel=(table,index)=>transferVesselFields(table,index).vvl||'';
  function invalidTransferVessel(legs){
    const table=transferLegTable();
    const index=legs.findIndex((_,i)=>!transferLegVessel(table,i)&&!Core.isDomesticFeeder(legs,i));
    if(index<0)return '';
    const leg=legs[index];
    if(Core.isDomesticFeederRow(legs,index))return feederDateWarning(leg);
    return `SITC 中转第 ${index+1} 程 ${leg.from}→${leg.to} 缺少真实船名航次，不能使用 T/S 或 FEEDER，请重新选船期。`;
  }
  function matchesTransferPath(legs,path) {
    return legs?.length===path.length-1&&legs.every((leg,i)=>
      equal(leg.from,path[i])&&equal(leg.to,path[i+1]));
  }
  function connectedLeg(leg,previous) {
    return validQueryDate(leg.etd)&&validQueryDate(leg.eta)&&leg.eta>=leg.etd&&
      (leg.eta!==leg.etd||!leg.etdTime||!leg.etaTime||leg.etdTime<leg.etaTime)&&
      (!previous||equal(previous.to,leg.from)&&canDepartAfter(previous,leg));
  }
  function canDepartAfter(previous,leg,provisional=false){
    return previous.eta<leg.etd||previous.eta===leg.etd&&!!previous.etaTime&&
      (leg.etdTime?previous.etaTime<leg.etdTime:provisional);
  }
  const feederDateWarning=leg=>'SITC 国内支线 '+leg.from+'→'+leg.to+' 缺少可衔接的开航和抵港时间，请核对后再保存。';
  function transferDateConflicts(context){
    const legs=context.transferLegs,conflicts=[];
    if(!legs?.length)return conflicts;
    const last=legs.length-1;
    if(Core.isDomesticFeederRow(legs,last)&&!Core.isDomesticFeeder(legs,last))
      conflicts.push(feederDateWarning(legs[last]));
    const headerDate=text(context.etd).slice(0,10);
    if(headerDate!==legs[0].etd)
      conflicts.push(`SITC 表头开航日 ${headerDate||'（空）'} 与首程 ${legs[0].etd} 不一致，请核对船期。`);
    const arrivals=[[context.del,context.eta]];
    if(!context.podEtaFromFirstLeg)arrivals.unshift([context.pod,context.podEta]);
    for(const [port,date] of arrivals){
      const expected=legs.find(leg=>equal(leg.to,port))?.eta,actual=text(date).slice(0,10);
      if(expected&&actual&&actual!==expected)
        conflicts.push(`SITC 表头 ${port} 抵港日 ${actual} 与航段 ${expected} 不一致，请核对船期。`);
    }
    return [...new Set(conflicts)];
  }
  function verifyTransferLegs(plan,context) {
    const legs=context.transferLegs;
    if(!legs?.length||plan.transferPath&&!matchesTransferPath(legs,plan.transferPath))
      throw Error('SITC 中转明细回读与托书中转港顺序不一致，请核对。');
    const invalid=invalidTransferVessel(legs);
    if(invalid)throw Error(invalid);
    if(plan.feederFields)verifyFeederFields(plan.feederFields,-1);
    legs.forEach((leg,i)=>{
      if(!leg.from||!leg.to||!connectedLeg(leg,legs[i-1]))
        throw Error(`SITC 中转第 ${i+1} 程港口或日期不完整，或与前一程无法衔接。`);
      if(plan.verifiedVoyages&&vesselKey(leg.vessel)!==plan.verifiedVoyages[i])
        throw Error(`SITC 中转第 ${i+1} 程 ${leg.from}→${leg.to} 回读的船名航次与所选船期不一致，请核对。`);
    });
    if(plan.transferVessel||plan.requireExactLetterVessel){
      const target=plan.transferVessel||plan.letterVessel,wanted=vesselKey(target);
      if(vesselKey(context.vessel)!==wanted||vesselKey(transferLegVessel(transferLegTable(),0))!==wanted)
        throw Error(`SITC 中转一程的船名航次回读与所选 ${target} 不符。`);
    }
    if(context.podEtaFromFirstLeg&&(plan.mode!=='fill'||plan.arrivalPort!=='CNXMN'))
      throw Error(Core.firstLegArrivalNotice(context));
    if(plan.arrivalPort&&(!equal(context.pod,plan.arrivalPort)||
       !context.podEtaFromFirstLeg&&!context.arrivalNotice&&
       legDates('',context.podEta).eta!==legs.find(leg=>equal(leg.to,plan.arrivalPort))?.eta))
      throw Error('请在原订舱明细复核表头日期。');
    const conflicts=context.arrivalNotice?[]:transferDateConflicts(context);
    if(conflicts.length)throw Error(conflicts.join('\n'));
    return legs;
  }
  // Each onward sailing uses the previous leg's arrival, preferring a two-day connection when available.
  function chooseSecondLeg(found,arrival){
    if(!validQueryDate(arrival))return;
    const shifted=new Date(arrival+'T00:00:00Z');shifted.setUTCDate(shifted.getUTCDate()+2);
    const connect=shifted.toISOString().slice(0,10);
    const after=found.filter(item=>item.etd>=arrival).sort((a,b)=>a.etd.localeCompare(b.etd)||
      text(a.etdTime).localeCompare(text(b.etdTime))||text(a.eta).localeCompare(text(b.eta)));
    return after.find(item=>item.etd>=connect)||after[0];
  }

  function selectVvlLeg(found,leg,date,end){
    const {previous,firstEtd,wanted,requireExact,allowShift}=leg;
    if(previous){
      const candidates=found.filter(row=>row.etd>=date&&row.etd<=end&&canDepartAfter(previous,row,true));
      // The confirmation may reveal a missing clock time. Prefer a known
      // connection in this result before relying on that possibility.
      const confirmed=candidates.filter(row=>canDepartAfter(previous,row));
      const available=confirmed.length?confirmed:candidates;
      const connects=leg.nextFeeder&&available.filter(row=>canDepartAfter(row,leg.nextFeeder)&&validQueryDate(row.eta));
      const options=connects?.length?connects:available;
      const matching=leg.headerEta&&options.filter(row=>row.eta===leg.headerEta);
      return chooseSecondLeg(matching?.length?matching:options,previous.eta);
    }
    const sameDay=found.filter(row=>!firstEtd||row.etd===firstEtd);
    const exact=chooseFirstLeg(sameDay,wanted,requireExact);
    if(exact||!allowShift)return exact;
    // A different day is acceptable only for the very same, unique first voyage.
    return chooseFirstLeg(found.filter(row=>row.etd>=date&&row.etd<=end),wanted,true);
  }

  function appendScheduleButton(table){
    return unique(namedButtons(['Add Transfer Info By Schedule','选船期追加路径'],table.closest('.filter-container')||table.parentElement?.parentElement||root.document),'未找到唯一的「选船期追加路径」按钮。');
  }
  // One search per missing leg. Paging through this result is allowed, but
  // an empty result never advances the date or restarts an earlier search.
  async function appendVvlLeg(leg,checkForm){
    const {from,to,number,previous,firstEtd,wanted,allowShift}=leg;
    const start=previous?.eta||firstEtd,end=start&&scheduleEndDate(start,VVL_MAX_WEEKS);
    const label=`SITC 中转第 ${number} 程 ${from}→${to}`;
    checkForm();
    const table=transferLegTable(),count=scheduleRows(table).length;
    appendScheduleButton(table).click();
    const dialog=await wait(()=>{const open=openVvlDialog();return open.length===1?open[0]:null;},'未打开 SITC 选船期窗口。');
    let pick;
    try{
      await prepareVvlDialog(dialog,from,to);
      try{await setVvlDates(dialog,start,end);}
      catch(error){throw Error(`${label} 从 ${start} 查询时未能确认开航日期。${error.message}`);}
      checkForm();
      const found=await searchVvlDialog(dialog,from,to);
      if(previous&&leg.finalDomestic){
        // A manually added feeder does not get the VVL confirmation step.
        // Require both listed ports to resolve before copying its dates.
        const matches=(label,code)=>equal(label,code)||Ports.resolve(label).port?.code===code;
        const feeders=found.filter(row=>row.feeder&&matches(row.pol,from)&&matches(row.pod,to)&&row.etd<=end&&
          connectedLeg({...row,from,to},previous));
        leg.feederOffer=chooseSecondLeg(feeders,previous.eta);
      }
      const usable=found.filter(row=>row.vessel);
      pick=selectVvlLeg(usable,leg,start,end);
      if(!pick){
        // A conflict with an explicit first sailing still needs review.
        if(!previous&&!allowShift&&usable.length){
          if(!firstEtd)throw Error(`${label} 未找到唯一的托书船名航次 ${wanted}，请手动核对。`);
          const other=chooseFirstLeg(usable.filter(row=>row.etd>firstEtd&&row.etd<=end)
            .sort((a,b)=>a.etd.localeCompare(b.etd)),wanted);
          const hint=other?`窗口另有 ${other.vessel}（${other.etd} 开），未自动改选。`:'';
          throw Error(`${label} 在 ${firstEtd} 未找到唯一匹配的首程 ${wanted}。${hint}请核对首程并重新查船期。`);
        }
        return null;
      }
      const choice=await showVvlChoice(dialog,found,pick);
      checkForm();
      await addVvlRow(dialog,choice,from,to);
    }finally{
      if(openVvlDialog().includes(dialog)){
        const cancel=namedButtons(['Cancel','取消'],dialog);
        if(cancel.length===1)cancel[0].click();else dialog.querySelector('.el-dialog__headerbtn')?.click();
      }
      await wait(()=>!openVvlDialog().length,'SITC 选船期窗口未关闭。');
    }
    checkForm();
    const actual=await wait(()=>transferLegVessel(transferLegTable(),count),
      label+' 未回读到船舶名称。',3000).catch(()=>null);
    if(actual){
      if(![pick.vessel,pick.voyageText].some(v=>vesselKey(v)===vesselKey(actual)))
        throw Error(label+' 回读的船名航次与所选船期不一致，请核对。');
      checkForm();
      // When the direct booking still points at Shanghai, use the selected
      // ETA for the next search only. The first change should reach Xiamen.
      const defer=leg.deferArrival&&count===1&&validQueryDate(pick.eta)&&leg.deferArrival();
      if(!defer)await fillTransferArrival(count,pick);
      const added=readTransferLegs(form())[count];
      if(defer&&added){
        added.eta=pick.eta;
        if(pick.etaTime)added.etaTime=pick.etaTime;
        leg.arrivalPending=true;
      }
      if(!added||added.etd!==pick.etd||pick.eta&&added.eta!==pick.eta||
         pick.etdTime&&added.etdTime!==pick.etdTime||pick.etaTime&&pick.etaTime!==added.etaTime)
        throw Error(label+' 的港口或日期与所选船期不一致，请核对。');
      if(added.vessel&&added.vessel!==actual)
        throw Error(label+' 回读的船名航次与所选船期不一致，请核对。');
      if(added.vessel&&connectedLeg(added,previous))return added;
    }
    // Confirmation can change the name to a placeholder or reveal a missed connection.
    checkForm();
    if(scheduleRows(transferLegTable()).length!==count+1)throw Error('SITC 中转明细行已变化，请核对。');
    await removeTransferRow(count);
    return null;
  }
  async function removeTransferRow(index) {
    const rows=scheduleRows(transferLegTable());
    if(!rows.at(index))throw Error('SITC 中转明细行已变化，请核对。');
    const button=unique(all('i.el-icon-remove-outline',rows.at(index)).filter(visible),'SITC 中转明细的航段无法删除，请手动处理。');
    button.click();
    await wait(()=>scheduleRows(transferLegTable()).length===rows.length-1,'SITC 中转明细航段未删除。');
  }
  function numberTransferRows(){
    const table=transferLegTable(),headers=scheduleHeaders(table);
    const trip=headers.findIndex(header=>matchingLabel(header,['Trip No','程次']));
    const inputs=scheduleRows(table).map(row=>unique(all('input:not([type="hidden"])',all('td',row)[trip]).filter(visible),'无法确认 SITC 中转明细的程次。'));
    inputs.forEach((input,index)=>{if(value(input)!==String(index+1))setText(input,String(index+1));});
    if(inputs.some((input,i)=>value(input)!==String(i+1)))throw Error('SITC 中转程次回读不一致，请核对。');
  }
  async function resolveTransferPath(plan){
    const names=Core.transferPortNames(plan.document.routing?.providedPOT);
    if(!names.length)throw Error('未能识别托书中转港，请核对 POT。');
    const path=[plan.ports.pol];
    // Resolve every port before changing any existing SITC row. Do not skip an ambiguous waypoint.
    for(const [i,name] of names.entries()){
      let port;
      try{port=await readSitePort(name.toUpperCase());}
      catch(error){throw Error(`托书第 ${i+1} 个中转港「${name}」无法确认。${error.message}`);}
      if(path.some(code=>equal(code,port.code))||equal(port.code,plan.ports.del))
        throw Error(`托书第 ${i+1} 个中转港 ${port.code} 与其他港口重复，请核对 POT。`);
      path.push(port.code);
    }
    return [...path,plan.ports.del];
  }
  function transferInputs(index){
    const table=transferLegTable(),headers=scheduleHeaders(table),row=scheduleRows(table).at(index);
    if(!row)throw Error('SITC 中转明细行已变化，请核对。');
    const cells=all('td',row);
    return Object.fromEntries(Object.keys(transferColumns).map(key=>[key,legInput(headers,cells,key)]));
  }
  const transferValues=index=>Object.fromEntries(Object.entries(transferInputs(index)).map(([key,input])=>[key,value(input)]));
  function feederReviewRows(legs){
    const rows=legs.map((_,i)=>transferValues(i));
    delete rows.at(-1).etd;
    delete rows.at(-1).eta;
    return JSON.stringify(rows);
  }
  async function fillEstimatedFeeder(plan,legs,dates,checkForm,logs){
    const rows=feederReviewRows(legs),expected={...plan.feederFields};
    const checkRows=()=>{
      checkForm();
      const actual=readTransferLegs(form());
      if(actual.length!==3||feederReviewRows(actual)!==rows)
        throw Error('SITC 中转明细在追加过程中发生变化，请核对。');
      return actual;
    };
    for(const key of ['etd','eta']){
      checkRows();
      verifyFeederFields(expected,-1);
      // Use the date alone when possible. The datetime editor requires
      // a time component even when no specific sailing hour is available.
      const stamp=transferDateInput(2,key)?.type==='date'?dates[key]:dates[key]+' 00:00:00';
      try{
        expected[key]=await setTransferDate(2,key,stamp,{estimated:true});
      }catch(error){
        // Preserve the three rows for manual correction if a calendar
        // rejects a value. A changed form or changed route cannot resume.
        const actual=checkRows();
        if(plan.selectedFirstLeg&&!Core.isDomesticFeeder(actual,2))error.feederRows=rows;
        throw error;
      }
    }
    const actual=checkRows();
    verifyFeederFields(expected,-1);
    if(!Core.isDomesticFeeder(actual,2)||actual[2].etd!==dates.etd||actual[2].eta!==dates.eta)
      throw Error(feederDateWarning(actual[2]));
    plan.feederFields=expected;
    estimatedFeeders.set(form(),JSON.stringify(actual));
    logs.push({stage:'中转航段',message:'厦门到福州支线未取得可用船期，按第二程抵厦日 '+legs[1].eta+' 推算，'+dates.etd+' 开航，'+dates.eta+' 抵福州。'});
    return readTransferLegs(form());
  }
  function existingFeeder(legs,path){
    const leg=legs.at(-1);
    if(!leg||leg.from!==path.at(-2)||leg.to!==path.at(-1)||
       !leg.from.startsWith('CN')||!leg.to.startsWith('CN'))return null;
    const source=transferValues(-1);
    // FEEDER in the name column can supply dates only when SITC also
    // identifies the line as a feeder. Rebuild it as T/S before use.
    if(!leg.feeder&&!(bookingValueMatches('lineType',source.type,'Feeder')&&
       fieldMatches(source.name,'FEEDER')&&source.carrier))return null;
    return {leg,source,index:legs.length-1};
  }
  function verifyFeederFields(source,index){
    const actual=transferValues(index);
    if(Object.keys(source).some(key=>key==='type'?!bookingValueMatches('lineType',actual.type,'Feeder'):actual[key]!==source[key]))
      throw Error('SITC 原有支线 '+source.from+'→'+source.to+' 的船舶、港口或时间回读不一致，请核对。');
  }
  // VVL always appends at the bottom. If the first two legs were replaced,
  // recreate the site's last feeder after them before removing the old rows.
  async function appendFeeder(search,original,checkForm){
    const {from,to,previous,feederOffer}=search;
    const xiamenFuzhou=from==='CNXMN'&&to==='CNFOC';
    if(!original&&!feederOffer&&!xiamenFuzhou)return null;
    const table=transferLegTable(),count=scheduleRows(table).length;
    const names=['中转','Add Transfer Info','Transfer Info','Transfer'];
    const buttons=namedButtons([...names,...names.map(name=>'+'+name)],table.closest('.filter-container')||table.parentElement?.parentElement||root.document);
    if(buttons.length!==1||buttons[0].disabled){
      if(original||feederOffer)throw Error('SITC 未找到可用的「中转」按钮。');
      return null;
    }
    const reuse=original&&!original.leg.estimatedDates&&connectedLeg(original.leg,previous);
    const data=original?.source,dates=reuse?data:feederOffer;
    const inbound=transferValues(-1);
    const stamp=key=>!dates?'':reuse?dates[key]:dates[key]+' '+(dates[key+'Time']||'00:00:00');
    const source={type:'Feeder',lane:'T/S',code:'T/S',name:'T/S',voyage:'T/S',direction:'-',from,to,
      etd:stamp('etd'),eta:stamp('eta'),loadTerminal:data?.loadTerminal||'',unloadTerminal:data?.unloadTerminal||''};
    checkForm();
    if(original)verifyFeederFields(data,original.index);
    buttons[0].click();
    await wait(()=>scheduleRows(transferLegTable()).length===count+1,'SITC 未追加支线明细。');
    checkForm();
    await choose(transferInputs(count).type,source.type,{optionKey:'lineType'});
    await delay(150);
    for(const key of ['from','to']){
      checkForm();
      await portDictionary(transferInputs(count)[key],source[key]);
    }
    // Prefer the carrier on the feeder itself, then SITC's own default.
    source.carrier=(reuse?data.carrier:feederOffer?.carrier)||data?.carrier||value(transferInputs(count).carrier);
    if(!source.carrier&&xiamenFuzhou&&inbound.to===from&&inbound.carrier==='SIT')source.carrier=inbound.carrier;
    if(!source.carrier)throw Error('SITC 国内支线 '+from+'→'+to+' 未取得承运人，请核对。');
    for(const key of ['lane','code','name','voyage','direction','carrier','loadTerminal','unloadTerminal']){
      checkForm();
      if(!source[key])continue;
      setText(transferInputs(count)[key],source[key]);
      await delay(60);
    }
    for(const key of ['etd','eta']){
      checkForm();
      await setTransferDate(count,key,source[key]);
    }
    checkForm();
    verifyFeederFields(source,count);
    if(original)verifyFeederFields(data,original.index);
    return readTransferLegs(form())[count];
  }
  function matchesSelectedFirstLeg(route,leg){
    if(!leg||!equal(leg.from,route.polCode)||!equal(leg.to,route.podCode)||leg.etd!==route.etd||
       !equal(leg.vessel,route.vessel)||!connectedLeg(leg))return false;
    return [route.podEta,route.eta].every(stamp=>{
      if(!stamp)return true;
      const {eta,etaTime}=legDates('',stamp);
      return eta===leg.eta&&(!etaTime||!leg.etaTime||etaTime===leg.etaTime);
    });
  }
  function podArrivalItem(candidates=all('.el-form-item',form())){
    const items=candidates.filter(item=>LABELS.podEta.some(alias=>equal(itemLabel(item),alias))&&
      !inLegTable(item)&&visible(item));
    return items.length===1?items[0]:null;
  }
  function podArrivalInput(){
    const inputs=labeledInputs(podArrivalItem());
    return inputs.length===1?inputs[0]:null;
  }
  function editableArrival(input){
    return input&&visible(input)&&!input.disabled&&!input.readOnly&&!input.classList.contains('non-editable')&&
      !input.closest?.('.is-disabled,[aria-disabled="true"],[aria-readonly="true"]');
  }
  function isLockedFirstArrival(page,selection,itinerary,items){
    const route=selection.entry.route,legs=page.transferLegs;
    if(!selection.firstLegOnly||selection.form!==form()||page.url!==selection.url||!page.newBooking||
       page.openedTaskId!==selection.taskId||page.taskMarkers.some(id=>!fieldMatches(id,selection.taskId))||
       itinerary.arrivalPort!=='CNXMN'||itinerary.lockedPodEta&&itinerary.lockedPodEta!==page.podEta||
       JSON.stringify(legs)!==JSON.stringify(itinerary.legs)||!Core.matchesFirstLegPodEta(route,page)||
       !matchesSelectedFirstLeg(route,legs[0])||legs.some((leg,i)=>!connectedLeg(leg,legs[i-1])))return false;
    const previous=legDates('',itinerary.initialPodEta||route.podEta||route.eta),current=legDates('',page.podEta);
    if(!current.eta||previous.eta!==current.eta||
       current.etaTime&&current.etaTime!==(previous.etaTime||legs[0].etaTime))return false;
    return lockedPodArrival(page,items);
  }
  function lockedPodArrival(page,items){
    const item=podArrivalItem(items);
    if(!item)return false;
    const inputs=labeledInputs(item);
    if(inputs.length===1)return !editableArrival(inputs[0])&&value(inputs[0])===page.podEta;
    const display=item.querySelector('.el-form-item__content');
    return !inputs.length&&!!display&&!display.querySelector('input,select,textarea,button,[contenteditable="true"]')&&
      text(display.textContent)===page.podEta;
  }
  // In a converted direct booking SITC can change POD only after the next
  // row is added. Wait for the header to catch up before touching either date.
  async function settleFirstLegArrival(itinerary,route,read,allowWrite){
    const {legs,initialPodEta}=itinerary,first=legs[0];
    const settle=async()=>{
      const start=Date.now();
      let previous,stableSince;
      return wait(()=>{
        if(Date.now()-start>=2000)return read();
        const page=read(true),stamp=page.pod+'|'+page.podEta;
        if(previous!==stamp){previous=stamp;stableSince=Date.now();}
        if(page.pod&&!equal(page.pod,first.to)&&page.podEta&&!page.transferDateWarnings&&!page.arrivalNotice&&
           Date.now()-stableSince>=600)return page;
      },'SITC 首程信息仍在更新。');
    };
    const page=await settle();
    const index=legs.findIndex(leg=>equal(leg.to,page.pod)),leg=legs[index];
    if(index<1||!Core.isTransferSailing(leg.vessel)||!initialPodEta&&!page.podEta&&!podArrivalInput())return page;
    itinerary.arrivalPort=leg.to;
    // When the first header loaded late, both the selected schedule and
    // the confirmed first row must establish the original arrival instead.
    const originalEta=legDates('',initialPodEta||route.podEta||route.eta);
    const currentEta=legDates('',page.podEta);
    const firstTime=originalEta.etaTime||first.etaTime;
    if(originalEta.eta!==first.eta||currentEta.eta!==first.eta||
       currentEta.etaTime&&currentEta.etaTime!==firstTime)return page;
    const stale=current=>current.podEta===page.podEta&&first.eta!==leg.eta&&
      (current.transferDateWarnings?.length===1||!!current.arrivalNotice);
    if(!allowWrite||!stale(page)||datePickerIsOpen())return page;
    const header=podArrivalInput(),row=transferDateInput(index,'eta');
    const direct=editableArrival(header)&&header.tagName==='INPUT'&&['text','date','datetime-local'].includes(header.type);
    const input=direct?header:row,original=value(input);
    if(!editableArrival(input)||direct&&original!==page.podEta||
       !direct&&legDates('',original).eta!==leg.eta)return page;
    // A locked header may listen for changes to the discharge row. Replay
    // that row's own confirmed value once, without clearing or unlocking it.
    const time=leg.etaTime||legDates('',value(row)).etaTime;
    const expected=original.length===10?leg.eta:time&&leg.eta+original[10]+time.slice(0,original.length-11);
    if(direct&&!expected)return page;
    if(input.closest?.('.el-date-editor')){
      input.focus();
      const start=Date.now();
      await wait(()=>datePickerIsOpen()||Date.now()-start>=1500,'SITC 未打开中转明细日期时间控件。');
      if(!datePickerIsOpen()){input.blur();return read();}
    }
    try{
      if(!stale(read())||!editableArrival(input)||value(input)!==original||
         input!==(direct?podArrivalInput():transferDateInput(index,'eta')))return read();
      if(direct)setText(input,expected,false);
      else{
        input.focus();
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
      }
      await delay(120);
    }finally{
      input.blur();
      await closeTransferCalendar(transferLegTable().querySelector('thead tr'));
    }
    return settle();
  }
  // An actual DIRECT sailing initializes the read-only header. Build the
  // onward legs on this very form, without feeding the first port back as DEL.
  async function buildFirstLegItinerary(request,logs,read){
    const {document,route,porCode,delCode,letterVessel}=request;
    const plan={document,route,letterVessel,requireExactLetterVessel:true,selectedFirstLeg:route,readFirstLegForm:read,
      ports:{pol:route.polCode,por:porCode,pod:route.podCode,del:delCode}};
    await writePotLegs(plan,logs);
    if(plan.skippedTransfer)throw Error(plan.skippedTransfer.message);
    // SITC can derive DEL from the newly added rows after renumbering.
    const started=Date.now();
    await wait(()=>equal(inspectPage({scheduleOnly:true}).del,delCode)||Date.now()-started>=1600,
      'SITC 中转明细行已变化，请核对。',3000);
    const legs=readTransferLegs(form());
    if(!matchesTransferPath(legs,plan.transferPath)||!matchesSelectedFirstLeg(route,legs[0])||
       legs.some((leg,i)=>vesselKey(leg.vessel)!==plan.verifiedVoyages[i]||!connectedLeg(leg,legs[i-1])))
      throw Error('首程表单与本票不一致，请核对船名航次、开航日和最终交货地。');
    if(plan.feederFields)verifyFeederFields(plan.feederFields,-1);
    return {path:plan.transferPath,legs,expectXiamen:plan.expectXiamen};
  }
  function verifyPreparedItinerary(plan,context){
    const entry=openedSchedule,prepared=entry?.preparedItinerary;
    if(!entry?.firstLegOnly||!prepared||entry.taskId!==plan.taskId||entry.form!==form()||
       entry.url!==root.location.href||!sameTransferLegs(plan.route.legs,prepared.legs)||
       JSON.stringify(stable(entry.entry.route))!==JSON.stringify(stable(plan.route.evidence.firstLeg))||
       prepared.key!==JSON.stringify([plan.ports.por,plan.ports.del,Core.transferPortNames(plan.document.routing?.providedPOT)]))
      throw Error('首程表单与本票不一致，请核对船名航次、开航日和最终交货地。');
    plan.transferPath=prepared.path;
    plan.arrivalPort=prepared.arrivalPort;
    plan.verifiedVoyages=prepared.legs.map(leg=>vesselKey(leg.vessel));
    plan.transferVessel=plan.route.vessel;
    return verifyTransferLegs(plan,context);
  }
  function canDelayXiamenArrival(read,first){
    const page=read(),input=transferDateInput(1,'eta');
    if(page.pod!=='CNSHA'||legDates('',page.podEta).eta!==first.eta||
       !lockedPodArrival(page)||!editableArrival(input)||value(input))return false;
    const button=appendScheduleButton(transferLegTable());
    return !button.disabled&&!button.classList.contains('is-disabled')&&button.getAttribute?.('aria-disabled')!=='true';
  }
  function checkPendingXiamen(plan,legs){
    const page=plan.readFirstLegForm(),rows=page.transferLegs,second=rows[1],chosen=legs[1];
    if(!page.transfer||!equal(page.por,plan.ports.por)||!['','CNSHA','CNFOC'].includes(page.del)||
       !['','CNSHA','CNXMN'].includes(page.pod)||!second||
       JSON.stringify(rows[0])!==JSON.stringify(legs[0])||
       ['from','to','vessel','etd','etdTime'].some(key=>second[key]!==chosen[key])||
       second.eta&&second.eta!==chosen.eta||
       second.etaTime&&chosen.etaTime&&second.etaTime!==chosen.etaTime)
      throw Error('SITC 中转明细在追加过程中发生变化，请核对。');
    return rows;
  }
  async function finishXiamenArrival(plan,legs){
    const [first,chosen,last]=legs;
    const changed='SITC 中转明细在追加过程中发生变化，请核对。';
    const check=()=>{
      const rows=checkPendingXiamen(plan,legs);
      if(rows.length!==legs.length||JSON.stringify(rows[2])!==JSON.stringify(last))throw Error(changed);
      return rows[1];
    };
    // The site can switch POD after DEL. Do not retry a sailing search or
    // wait indefinitely if this form derives its POD from completed dates.
    if(last){
      const start=Date.now();
      await wait(()=>plan.readFirstLegForm().pod==='CNXMN'||Date.now()-start>=1800,'SITC 首程信息仍在更新。');
    }
    check();
    await fillTransferArrival(1,chosen,input=>{
      check();
      if(input!==transferDateInput(1,'eta')||!editableArrival(input)||value(input))throw Error(changed);
    });
    const actual=check();
    if(!sameTransferLegs([actual],[chosen])||!connectedLeg(actual,first)||
       last&&(!last.feeder||last.etd||last.eta)&&!connectedLeg(last,actual))throw Error(changed);
    // Only the new readback can enter the verified itinerary.
    legs[1]=actual;
    plan.expectXiamen=true;
  }
  async function writePotLegs(plan,logs){
    // A through service can show another ship. The letter's complete first
    // voyage takes precedence over that default, even for a manual entry.
    const requested=Core.completeVesselVoyage(plan.letterVessel);
    const wanted=requested||text(plan.route?.vessel||plan.letterVessel||plan.document.fields.vessel);
    const requireExact=plan.requireExactLetterVessel||!!requested||!!plan.route?.vessel;
    if(requireExact)plan.transferVessel=wanted;
    const originalForm=form(),url=root.location.href;
    let pendingArrival=false;
    const checkForm=()=>{
      if(!originalForm||form()!==originalForm||root.location.href!==url)
        throw Error('SITC 当前订舱表单已变化，请重新匹配船期。');
      if(pendingArrival)checkPendingXiamen(plan,retained);
    };
    const path=await resolveTransferPath(plan);
    checkForm();
    plan.transferPath=path;
    if(plan.selectedFirstLeg&&path[1]!==plan.selectedFirstLeg.podCode)
      throw Error('首程候选与托书或本次查询不一致，请重新查船期。');
    const firstEtd=plan.route?.etd;
    const allowShift=plan.allowFirstLegDateShift===true&&!!requested&&validQueryDate(firstEtd);
    const existing=readTransferLegs(form()),oldRows=scheduleRows(transferLegTable()).length;
    if(existing.length!==oldRows)throw Error('SITC 中转明细行已变化，请核对。');
    const first=existing[0],selected=plan.selectedFirstLeg;
    if(selected&&first&&!first.eta&&first.etd===selected.etd&&equal(first.from,path[0])&&
       equal(first.to,path[1])&&equal(first.vessel,selected.vessel)){
      const dates=legDates('',selected.podEta||selected.eta);
      if(validQueryDate(dates.eta)){
        await fillTransferArrival(0,dates);
        checkForm();
        existing[0]=readTransferLegs(form())[0];
      }
    }
    const original=existingFeeder(existing,path);
    // Only reuse real sailings before the lookup. If the final lookup has
    // no usable sailing, an existing domestic feeder may stay in place.
    let keep=0;
    while(keep<existing.length&&keep<path.length-1){
      const leg=existing[keep];
      if(!equal(leg.from,path[keep])||!equal(leg.to,path[keep+1])||
         !Core.isTransferSailing(leg.vessel)||!connectedLeg(leg,existing[keep-1]))break;
      if(!keep&&((firstEtd&&leg.etd!==firstEtd)||(requireExact&&vesselKey(leg.vessel)!==vesselKey(wanted))))break;
      if(!keep&&selected&&!matchesSelectedFirstLeg(selected,leg))
        throw Error('首程表单与本票不一致，请核对船名航次、开航日和最终交货地。');
      keep++;
    }
    const retained=existing.slice(0,keep),header=inspectPage({scheduleOnly:true});
    delete plan.skippedTransfer;
    delete plan.feederFields;
    try{
      while(retained.length<path.length-1){
        const i=retained.length,from=path[i],to=path[i+1],previous=retained.at(-1);
        const search={from,to,number:i+1,previous,firstEtd,wanted,requireExact,allowShift,
          finalDomestic:i>0&&i===path.length-2&&from.startsWith('CN')&&to.startsWith('CN'),
          nextFeeder:i===path.length-3&&original&&!original.leg.estimatedDates&&connectedLeg(original.leg)?original.leg:null,
          headerEta:text(equal(to,header.pod)?header.podEta:equal(to,header.del)?header.eta:'').slice(0,10)};
        if(selected&&i===1&&oldRows===keep&&path.join('/')==='IDBAT/CNSHA/CNXMN/CNFOC')
          search.deferArrival=()=>canDelayXiamenArrival(plan.readFirstLegForm,previous);
        let leg=await appendVvlLeg(search,checkForm);
        checkForm();
        if(!leg&&search.finalDomestic){
          const sameRow=original?.leg.feeder&&keep===i&&original.index===i;
          const keepDates=sameRow&&connectedLeg(original.leg,previous)&&(!original.leg.estimatedDates||!search.feederOffer);
          if(sameRow&&(keepDates||!search.feederOffer&&Core.estimateXiamenFeederDates(existing))){
            verifyFeederFields(original.source,i);
            leg=original.leg;
            keep++;
          }else leg=await appendFeeder(search,original,checkForm);
          if(leg){
            const sequence=[...retained,leg];
            if(!Core.isDomesticFeederRow(sequence,i)||leg.from!==from||leg.to!==to||
               (leg.etd||leg.eta)&&!Core.isDomesticFeeder(sequence,i))throw Error(feederDateWarning(leg));
            plan.feederFields=transferValues(-1);
            retained.push(leg);
            break;
          }
        }
        if(!leg){
          // A later leg has no verified origin time beyond this gap.
          const message=Core.skippedTransferMessage(i+1,from,to);
          plan.skippedTransfer={number:i+1,from,to,path,legs:retained,message};
          break;
        }
        if(!i&&requireExact&&vesselKey(leg.vessel)!==vesselKey(wanted))
          throw Error(`SITC 中转一程的船名航次回读与所选 ${wanted} 不符。`);
        if(!i&&selected&&!matchesSelectedFirstLeg(selected,leg))
          throw Error('首程表单与本票不一致，请核对船名航次、开航日和最终交货地。');
        if(!equal(leg.from,from)||!equal(leg.to,to)||!connectedLeg(leg,previous))
          throw Error(`SITC 中转第 ${i+1} 程 ${from}→${to} 的港口或日期与所选船期不一致，请核对。`);
        retained.push(leg);
        if(search.arrivalPending)pendingArrival=true;
      }
      if(pendingArrival){
        await finishXiamenArrival(plan,retained);
        pendingArrival=false;
      }
      plan.verifiedVoyages=retained.map(leg=>vesselKey(leg.vessel));
      // If the operator changed a row while the picker was open, don't replace it.
      const expected=existing.concat(retained.slice(keep)),current=readTransferLegs(form());
      if(JSON.stringify(current)!==JSON.stringify(expected))
        throw Error('SITC 中转明细在追加过程中发生变化，请核对。');
    }catch(error){
      // During the delayed arrival the operator or SITC may have changed
      // the new rows. Never remove those rows from under the operator.
      if(pendingArrival)throw error;
      try{
        checkForm();
        const extra=scheduleRows(transferLegTable()).length-oldRows;
        for(let i=0;i<extra;i++){checkForm();await removeTransferRow(-1);}
      }catch{
        throw Error(error.message+' 未能撤回全部新增航段，请在 SITC 手动核对。');
      }
      throw error;
    }
    // Replace only the obsolete default rows, after verifying the new route.
    for(let i=keep;i<oldRows;i++){checkForm();await removeTransferRow(keep);}
    checkForm();
    if(retained.length)numberTransferRows();
    let final=readTransferLegs(form());
    if(plan.feederFields)verifyFeederFields(plan.feederFields,-1);
    const changed=retained.findIndex((leg,i)=>leg.vessel!==final[i]?.vessel);
    if(changed>=0)throw Error(`SITC 中转第 ${changed+1} 程 ${path[changed]}→${path[changed+1]} 回读的船名航次与所选船期不一致，请核对。`);
    if(!sameTransferLegs(final,retained))
      throw Error('SITC 中转明细回读与所选船期不一致，请核对。');
    const estimate=plan.feederFields&&Core.estimateXiamenFeederDates(final);
    if(estimate)final=await fillEstimatedFeeder(plan,final,estimate,checkForm,logs);
    const details=final.map((leg,i)=>`第 ${i+1} 程 ${leg.from}→${leg.to} ${leg.vessel}（${leg.etd||'待核对'} 开，${leg.eta||'待核对'} 到）`);
    if(details.length)logs.push({stage:'中转航段',message:details.join('。\n')+'。'});
    if(plan.feederFields&&!Core.isDomesticFeeder(final,final.length-1)){
      const error=Error(feederDateWarning(final.at(-1)));
      if(selected&&Core.isDomesticFeederRow(final,final.length-1))error.feederRows=feederReviewRows(final);
      throw error;
    }
    if(plan.skippedTransfer){
      logs.push({stage:'中转航段',message:plan.skippedTransfer.message});
      return null;
    }
    return inspectPage({scheduleOnly:true}).vessel;
  }
  async function writePrecontainers(doc,issues,issuePaths,checks) {
    const unsafeDG=issues.some(issue=>issue.code?.startsWith('thai-dg-'));
    const rows=doc.containers.map((row,index)=>{
      const sourceCargo=unsafeDG?'':row.cargoType||(issuePaths.has(`containers.${index}.cargoType`)?'':Core.containerCargoFallback(doc));
      return {...row,containerType:Core.normalizeContainerType(row.type),
        cargoType:Core.resolveContainerCargoType(sourceCargo,doc.cargo.subtype)?.value||''};
    });
    if(rows.length)await writeTable(tableFor(Object.keys(containerColumns).map(key=>LABELS[key])),rows,
      [['containerType',LABELS.containerType,'choose'],['quantity',LABELS.quantity,'text'],['cargoType',LABELS.cargoType,'choose']],
      checks,['Precontainer','下货纸箱信息','Add','Add Container']);
  }
  function boundPreparedForm(request,context) {
    const selected=openedSchedule?.entry.route,route=request?.route?.evidence?.firstLeg||request?.route,currentForm=form();
    // The transfer workflow can replace the list POD with the exact discharge port from the opened form.
    if(!selected||openedSchedule.taskId!==request.taskId||!currentForm||openedSchedule.form!==currentForm||openedSchedule.url!==context.url||
      selected.id!==route?.id||!selected.evidence.rowSignature||selected.evidence.rowSignature!==route.evidence?.rowSignature||
      ['mode','polCode','delCode','porCode','vessel','etd'].some(key=>!Object.is(selected[key],route[key]))) {
      throw freshSearchError('请先重新选择本次查询中的可订航次。');
    }
    return currentForm;
  }
  function writeTaskRemark(plan,checks,skipped) {
    const input=field('remark'),current=value(input),provided=text(plan.document.fields.remark);
    if(MyBooking.taskMarkers(provided).length)throw Error('客户资料备注含助手任务标记，请移除后重新导入。');
    const marks=MyBooking.taskMarkers(current);
    if(marks.length>1||marks.some(id=>!fieldMatches(id,plan.taskId)))throw Error('当前表单备注已有其他任务标记，请重新选择航次。');
    const body=marks.length?text(current.split(/\r?\n|\\r\\n|\\n/i).filter(line=>!/^ASSISTANT TASK:/i.test(line.trim())).join('\n')):current;
    const prior=previousWrite(checks,input,'Remark');
    if(prior&&checks.allowEdit){
      const expected=[provided,'ASSISTANT TASK: '+plan.taskId].filter(Boolean).join('\n');
      setText(input,expected);
      checks.push({key:'remark',label:'Remark',input,expected,exact:true,owned:true});
      return;
    }
    if(body&&provided&&!fieldMatches(body,provided))skipped.push('Remark 已有不同资料，请核对');
    if(marks.length&&(!provided||body)){
      checks.push({key:'remark',label:'Remark',input,expected:current,exact:true,owned:prior});
      return;
    }
    const expected=[body||provided,`ASSISTANT TASK: ${plan.taskId}`].filter(Boolean).join('\n');
    setText(input,expected);
    checks.push({key:'remark',label:'Remark',input,expected,exact:true,owned:!body});
  }
  async function withBookingWriteLock(run) {
    if(!root.navigator?.locks)return {ok:false,beforeSave:true,error:'当前浏览器不支持跨标签串行执行锁，请更新 Chrome/Edge。'};
    return root.navigator.locks.request('sitc-assistant-v2-write',{ifAvailable:true},lock=>lock?run():{ok:false,beforeSave:true,error:'另一个 SITC 标签正在执行，请等待。'});
  }
  // Resolved promises do not let the browser paint. Yield between complete
  // field operations on long runs, then verify the live form before writing.
  function fillCheckpoint(request,original,url){
    const now=()=>root.performance?.now()??Date.now();
    let started=now();
    return async()=>{
      if(now()-started<16)return;
      if(root.scheduler?.yield)await root.scheduler.yield();
      else if(!root.document.hidden)await delay(0);
      if(form()!==original||root.location.href!==url)
        throw Error('SITC 当前订舱表单已变化，请重新匹配船期。');
      createPlan(request,inspectPage({scheduleOnly:true}));
      started=now();
    };
  }
  async function performFill(request) {
    const logs=[],checks=[],extra={};
    let verifiedForm=null,verifiedUrl='';
    const issuePaths=new Set();
    try {
      let context=inspectPage();
      boundPreparedForm(request,context);
      let plan=createPlan(request,context);
      if(plan.route.evidence.firstLeg)verifyPreparedItinerary(plan,context);
      const issues=Core.validate(plan.document,{route:plan.route,context,attachments:plan.attachments}).filter(x=>x.level==='error');
      for(const issue of issues)issuePaths.add(issue.path);
      if(issues.length)logs.push({stage:'待补资料',message:[...new Set(issues.map(issue=>issue.message))].join('\n')});
      if(context.transfer!==plan.transfer){
        await setTransfer(plan);
        context=inspectPage();
        plan=createPlan(request,context);
      }
      if(plan.route.evidence.firstLeg)verifyPreparedItinerary(plan,context);
      // The header POD can still move after the legs are verified. Return the
      // port it finally shows, so the task and its receipt match the booking.
      const verifyPage=page=>{
        const {podCode,podEta}=createPlan(request,page).route;
        if(extra.potLegs&&!equal(podCode,extra.potPodCode)){
          Object.assign(plan.route,{podCode,podEta});
          Object.assign(extra,{potPodCode:podCode,potPodEta:podEta});
        }
      };
      verifiedForm=form();verifiedUrl=root.location.href;
      if(verifiedForm!==boundPreparedForm(request,inspectPage()))throw Error('SITC 表单已经切换，请重新选择航次。');
      const prior=writtenForms.get(verifiedForm);
      checks.previous=prior?.taskId===request.taskId?prior.inputs:new Map();
      checks.allowEdit=request.replaceOwn===true;
      const skipped=[];
      plan.document=documentForPrefill(plan.document,issues);
      writeTaskRemark(plan,checks,skipped);
      const checkpoint=fillCheckpoint(request,verifiedForm,verifiedUrl);
      // Indonesian Excel can supply complete equipment rows even when a later cargo dictionary needs review.
      const fillContainersFirst=plan.document.region==='ID';
      if(fillContainersFirst){
        await writePrecontainers(plan.document,issues,issuePaths,checks);
        verifyFieldWrites(checks);
      }
      await writeBookingFields(plan,checks,skipped,logs,checkpoint);
      if(!fillContainersFirst)await writePrecontainers(plan.document,issues,issuePaths,checks);
      await checkpoint();
      await writeConditionalRows(plan.document,checks);
      if(plan.transfer&&text(plan.document.routing?.providedPOT)){
        if(!plan.route.evidence.firstLeg)await writePotLegs(plan,logs);
        if(plan.skippedTransfer){
          // Return a partial fill for every execution mode. Do not reach the
          // save button, or promote an incomplete itinerary to the route.
          await delay(150);
          if(form()!==verifiedForm||root.location.href!==verifiedUrl)throw Error('SITC 当前订舱表单已变化，请重新匹配船期。');
          const page=inspectPage(),legs=readTransferLegs(verifiedForm);
          if(!page.newBooking||!sameTransferLegs(legs,plan.skippedTransfer.legs)||legs.some(leg=>!Core.isTransferSailing(leg.vessel)))
            throw Error('SITC 中转明细回读与所选船期不一致，请核对。');
          verifyFieldWrites(checks);
          const pending=[{message:plan.skippedTransfer.message},...Array.from(new Set(skipped),message=>({message}))];
          skipped.push(plan.skippedTransfer.message);
          writtenForms.set(verifiedForm,{taskId:request.taskId,inputs:new Map(checks.map(check=>[check.input,check])),skipped});
          return {ok:true,partial:true,beforeSave:true,skippedTransfer:plan.skippedTransfer,
            pending,filledCount:Math.max(0,checks.length-1),logs,skipped,
            context:{...page,transfer:true,transferLegs:legs}};
        }
        // SITC can refresh VVL before refreshing either date, or leave the
        // original through-service dates on the header after all rows change.
        const started=Date.now();
        const readback=await wait(()=>{
          if(form()!==verifiedForm||root.location.href!==verifiedUrl)throw Error('SITC 当前订舱表单已变化，请重新匹配船期。');
          const page=inspectPage({scheduleOnly:true}),first=page.transferLegs?.[0];
          if(Date.now()-started>=2000||first&&!page.transferDateWarnings&&!page.arrivalNotice&&
             (!plan.transferVessel||vesselKey(page.vessel)===vesselKey(plan.transferVessel)))return page;
        },'SITC 首程信息仍在更新。');
        const legs=clone(plan.route.evidence.firstLeg?verifyPreparedItinerary(plan,readback):verifyTransferLegs(plan,readback));
        const vessel=text(readback.vessel);
        if(!vessel||!equal(readback.pol,plan.ports.pol)||!equal(readback.del,plan.ports.del))
          throw Error('SITC 中转首程船名、起运港或最终目的港回读不一致，请核对。');
        const discharge=legs.find(leg=>equal(leg.to,readback.pod));
        if(!discharge)throw Error(`SITC 表头卸货港 ${readback.pod||'（空）'} 不在中转路径 ${plan.transferPath.join(' → ')} 中，请核对。`);
        const etd=legs[0].etd;
        if(etd!==plan.route.etd&&!plan.allowFirstLegDateShift)throw Error('ETD 日期与资料/真实船期不一致。');
        const update={vessel,etd,legs,eta:legs.at(-1).eta,podCode:discharge.to,podEta:discharge.eta};
        request={...request,route:{...request.route,...update},document:{...request.document,fields:{...request.document.fields,vessel,etd}}};
        Object.assign(plan.route,update);
        Object.assign(plan.document.fields,{vessel,etd});
        Object.assign(extra,{potVessel:vessel,potEtd:etd,potLegs:legs,potPodCode:discharge.to,potPodEta:discharge.eta});
        // The selected DIRECT row remains immutable evidence for a first-leg fallback.
        if(!plan.route.evidence.firstLeg)Object.assign(openedSchedule.entry.route,update);
      }
      verifySectionSelection(plan.document,form(),{requireActive:false});
      await delay(150);
      verifyFieldWrites(checks);
      const inputs=new Map(checks.map(check=>[check.input,check]));
      for(const [input,old] of checks.previous){
        if(!old.owned||inputs.has(input)||input.isConnected===false||!visible(input))continue;
        if(old.checkbox?!input.checked:!value(input))continue;
        // An empty or now-inactive value in the editor must not silently leave old cargo in the live form.
        inputs.set(input,old);
        skipped.push(old.label+' 仍保留上次填写值，请在官网核对清除后重新填写。');
      }
      for(const check of checks.filter(item=>item.replacement))logs.push({stage:'填写新建默认值',message:check.label+(check.replacement.kind==='package-type-autofill'?'：已核对本次包装类型选择产生的回填变化，改用本票明确描述并回读一致。':'：已将新建表单的已知默认值替换为本票明确资料，并回读一致。')});
      const pending=[...new Set(skipped)].map(message=>({message}));
      const finalContext=inspectPage();
      for(const descriptor of missingRequiredFields(form())){
        const item=missingFieldNotice(descriptor);
        if(item.path&&issuePaths.has(item.path))continue;
        if(!pending.some(entry=>entry.message===item.message))pending.push(item);
      }
      if(pending.length)logs.push({stage:'SITC 表单待核对',message:pending.map(item=>item.message).join('\n')});
      const filledCount=checks.filter(item=>item.key!=='remark').length;
      logs.push({stage:'回读检查',message:`已填写并回读 ${filledCount} 个字段。`});
      verifyPage(finalContext);
      writtenForms.set(verifiedForm,{taskId:request.taskId,inputs,skipped});
      return {ok:true,beforeSave:true,partial:issues.length>0||pending.length>0,pending,skipped,filledCount,logs,context:finalContext,...extra};
    } catch(error){
      const context=inspectPage();
      let pending=[];
      if(verifiedForm&&context.kind==='NEW_BOOKING'&&context.url===verifiedUrl&&form()===verifiedForm){
        const inputs=new Map(checks.previous);
        for(const check of checks){
          try{verifyFieldWrites([check]);inputs.set(check.input,check);}catch{}
        }
        writtenForms.set(verifiedForm,{taskId:request.taskId,inputs,skipped:[error.message]});
        const blanks=missingRequiredFields(verifiedForm,[])
          .filter(item=>(Core.containerFieldLocation(item.path)||/^cargo\.(special|dg|reefer|extraReefers|soc|hanging)\./.test(item.path||''))&&!issuePaths.has(item.path));
        const byPath=new Map(blanks.map(item=>[item.path,missingFieldNotice(item)]));
        pending=[...byPath.values()];
        if(pending.length)logs.push({stage:'SITC 表单待核对',message:pending.map(item=>item.message).join('\n')});
      }
      return {ok:false,beforeSave:true,error:error.message,pending,logs,context};
    }
  }
  async function fill(request) {
    // Previewing customer data fills only; submission is a separately authorized action.
    if(request?.mode!=='fill'||request.fillAvailable!==true)return {ok:false,beforeSave:true,error:'当前连接仅支持官网表单预填与回读。'};
    if(request.attachments!==undefined&&(!Array.isArray(request.attachments)||request.attachments.length)){
      return {ok:false,beforeSave:true,error:'请在官网表单手动上传附件。'};
    }
    return withBookingWriteLock(()=>performFill(request));
  }

  function preparedSubmission(request,upload=false) {
    const context=inspectPage(),currentForm=boundPreparedForm(request,context);
    if(openedSchedule.submissionAttempted)throw Error('这张 SITC 表单已有提交尝试，请先核对官网记录。');
    const plan=createPlan({taskId:request.taskId,route:request.route,document:request.document,mode:'fill',fillAvailable:true,
      requireExactLetterVessel:request.requireExactLetterVessel,letterVessel:request.letterVessel},context);
    if(plan.route.evidence.firstLeg)verifyPreparedItinerary(plan,context);
    else if(plan.transfer&&text(plan.document.routing?.providedPOT)){
      const via=Core.transferPortNames(plan.document.routing.providedPOT).map(name=>
        validPortCode(name)?name:Ports.resolve(name).port?.code);
      plan.transferPath=[plan.ports.pol,...via,plan.ports.del];
      if(!via.length||via.some(code=>!code)||!plan.route.legs?.length||!sameTransferLegs(context.transferLegs,plan.route.legs))
        throw Error('请核对本票中转航段和托书中转港顺序。');
      plan.verifiedVoyages=plan.route.legs.map(leg=>vesselKey(leg.vessel));
      plan.transferVessel=plan.route.vessel;
      const legs=verifyTransferLegs(plan,context);
      if(legs[0].etd!==plan.route.etd)throw Error('中转首程开航日与所选航次不一致。');
    }
    const liveValues=labeledValues(currentForm);
    if(plan.testOnly||Core.isTestDocument({fields:{remark:readValues(liveValues,LABELS.remark),commodity:readValues(liveValues,LABELS.commodity)}},plan.taskId))
      throw Error('测试资料不能提交到正式 SITC 系统。');
    if(plan.transfer?context.transfer!==true:context.transfer===true)throw Error('SITC 表单的运输模式与所选航次不符。');
    if(plan.transfer&&!equal(context.por,plan.ports.por))throw Error('SITC 表单的接货地与所选航次不符。');
    verifySectionSelection(plan.document,currentForm);
    const written=writtenForms.get(currentForm);
    if(written){
      if(written.taskId!==request.taskId)throw Error('当前表单的填写记录属于其他订舱任务。');
      if(written.skipped.length)throw Error(written.skipped[0]);
      verifyFieldWrites([...written.inputs.values()]);
    }
    const original=preparedUploads.get(currentForm),dangerous=Core.sectionEnabled(plan.document,'dg');
    if(!upload&&original&&(!dangerous||original.taskId!==plan.taskId||!original.proof))throw Error('请核对本票 MSDS 上传状态和对应的危险品明细，勿重复上传。');
    if(!upload&&dangerous){
      if(!original)throw Error('请核对本票全部 UN 并上传 MSDS 原件。');
      verifyDeclaredRows(plan.document,currentForm,original.attachment);
      const proof=original.proof;
      if(!proof.dialog&&(proof.successEntry?.isConnected===false||!visible(proof.successEntry)||!text(proof.successEntry.textContent).includes(proof.name)))
        throw Error('SITC 的 MSDS 成功记录已改变，请核对原件。');
    }
    const pending=missingRequiredFields(currentForm,original?.proof?[original.proof]:[]).map(missingFieldNotice);
    if(upload||dangerous){
      const markers=MyBooking.taskMarkers(readValues(liveValues,LABELS.remark));
      if(markers.length!==1||!equal(markers[0],plan.taskId))throw Error('请先填入本票资料并核对任务标记。');
    }
    if(upload)return {currentForm,plan};
    const button=unique(namedButtons(SAVE_BUTTONS.submit),'未找到唯一的 SITC「保存并提交」按钮。');
    if(button.disabled||button.getAttribute?.('aria-disabled')==='true'||button.classList?.contains('is-disabled'))
      throw Error('SITC「保存并提交」按钮当前不可用。');
    return {context,currentForm,plan,pending,button};
  }

  async function uploadPrepared(request,attachment){
    const blocked=error=>({ok:false,beforeUpload:true,error});
    if(!root.navigator?.locks)return blocked('当前浏览器不支持跨标签串行执行锁。');
    return root.navigator.locks.request('sitc-assistant-v2-write',{ifAvailable:true},async lock=>{
      if(!lock)return blocked('另一个 SITC 标签正在执行，请等待。');
      let attempted=false;
      try{
        const {currentForm,plan}=preparedSubmission(request,true);
        if(preparedUploads.has(currentForm))throw Error('本票已有 MSDS 上传尝试，请先到官网核对附件。');
        attachmentPlan(attachment);
        if(!attachment.id||attachment.reviewed!==true)throw Error('请先人工核对原件。');
        verifyDeclaredRows(plan.document,currentForm,attachment);
        const {base64,...metadata}=attachment;
        const attempt={taskId:plan.taskId,attachment:metadata};
        preparedUploads.set(currentForm,attempt);attempted=true;
        const [proof]=await uploadAttachments([attachment],plan.taskId);
        if(boundPreparedForm(request,inspectPage())!==currentForm||!proof?.originalSelected)throw Error('无法确认本票 MSDS 上传结果。');
        verifyDeclaredRows(plan.document,currentForm,metadata);
        attempt.proof=proof;
        return {ok:true,uploaded:proof.attachments[0]};
      }catch(error){return {ok:false,beforeUpload:!attempted,error:error.message};}
    });
  }

  function reviewPrepared(request) {
    try {
      const {context,pending}=preparedSubmission(request);
      return {ok:true,readyToSubmit:pending.length===0,beforeSave:true,pending,context};
    } catch(error){return {ok:false,readyToSubmit:false,beforeSave:true,error:error.message};}
  }

  async function performSubmit(request) {
    // The Node bridge persists the reservation before invoking this action. The live form also guards itself.
    let clicked=false;
    try {
      const scope=boundPreparedForm(request,inspectPage()),original=preparedUploads.get(scope);
      if(original?.proof?.dialog){
        preparedSubmission(request);
        const open=unique(namedButtons(['MSDS Upload','Upload MSDS','MSDS 附件上传','MSDS 上传','上传 MSDS 附件'],scope),'MSDS 上传入口不唯一。');
        // This pass can only read the saved filename and time. It may never dispatch a file change.
        const [proof]=await uploadInDialog([{...original.attachment,signature:original.proof.signature}],scope,open,request.taskId,true);
        original.proof=proof;
      }
      const {context,currentForm,plan,pending,button}=preparedSubmission(request);
      if(pending.length)return {ok:false,readyToSubmit:false,beforeSave:true,pending,error:'请补齐 SITC 必填资料后重新核对。'};
      const priorDialogs=new Set(all('.el-message-box').filter(visible));
      const errors=()=>all('.el-message--error,.el-form-item__error').filter(visible);
      const priorErrors=new Map(errors().map(node=>[node,text(node.textContent)]));
      const submittedDetails={routeName:plan.route.lane,vessel:context.vessel,etd:context.etd,
        eta:context.arrivalNotice?context.transferLegs.at(-1).eta:context.eta||plan.route.eta,containers:readTableContainers(currentForm)};
      if(form()!==currentForm||root.location.href!==context.url||button.isConnected===false)
        throw Error('SITC 表单已变化，请重新选择航次。');
      openedSchedule.submissionAttempted=true;
      clicked=true;
      button.click();
      const receipt=await wait(()=>{
        // A fresh exact success dialog belongs to this click. Never use an existing or unrelated receipt.
        const confirmations=all('.el-message-box').filter(dialog=>visible(dialog)&&!priorDialogs.has(dialog)&&
          dialog.querySelector('.el-message-box__status.el-icon-success')).map(dialog=>{
          const line=all('.el-message-box__message p',dialog).find(p=>!p.querySelector('p'));
          return MyBooking.confirmation(line?.textContent);
        }).filter(ids=>ids&&Object.keys(ids).length);
        if(confirmations.length===1){
          const [ids]=confirmations;
          return {...submittedDetails,...ids,status:'SUBMITTED',source:{kind:'sitc-visible',verified:true,
            recordIdentity:ids,url:context.url,observedAt:new Date().toISOString()}};
        }
        const captured=capture({taskId:plan.taskId,route:plan.route});
        if(captured.ok&&/^(APPLYING|SUBMITTED|BKG LOCKED|LOCKED|ACCEPTED|CONFIRMED|BOOKING CONFIRMED|已提交|申请中|锁定|订舱已确认|确认订舱|已确认)$/i.test(captured.record.status)){
          return captured.record;
        }
        const freshErrors=errors().filter(node=>text(node.textContent)!==priorErrors.get(node)).map(node=>text(node.textContent)).filter(Boolean);
        if(freshErrors.length)throw Error('SITC 网站提示：'+freshErrors.join('；'));
        return null;
      },'已点击 SITC「保存并提交」，尚未取得本票可核实的回执。',15000);
      return {ok:true,beforeSave:false,submissionConfirmed:true,record:receipt};
    } catch(error) {
      return {ok:false,beforeSave:!clicked,submissionConfirmed:false,error:clicked?error.message+' 请先到「我的订舱」核对，避免重复提交。':error.message};
    }
  }

  async function submitPrepared(request) {
    if(openedSchedule?.submissionAttempted)return {ok:false,beforeSave:false,error:'这张 SITC 表单已有提交尝试，请先核对官网记录。'};
    if(!root.navigator?.locks)return {ok:false,beforeSave:true,error:'当前浏览器无法锁定提交，请更新 Chrome/Edge。'};
    return root.navigator.locks.request('sitc-assistant-v2-write',{ifAvailable:true},lock=>lock?performSubmit(request):
      {ok:false,beforeSave:true,error:'另一个 SITC 标签正在执行，请等待。'});
  }

  // The verified row and the DOM-free rules shared with booking over SITC's own endpoints (server/sitc-api-booking.mjs).
  function apiSchedule(route){
    const known=schedules.get(route?.id);
    return known?.api&&JSON.stringify(stable(known.route))===JSON.stringify(stable(route))?clone(known.api):null;
  }
  const bookingRules={bookingValueMatches,missingFieldNotice,noticeText,readSitePort,scheduleEndDate,legDates,sailingName,vesselKey,
    connectedLeg,chooseFirstLeg,chooseSecondLeg,selectVvlLeg,matchesTransferPath,matchesSelectedFirstLeg,sameTransferLegs,
    transferDateConflicts,feederDateWarning};

  const api={VERSION,KIND,LABELS,apiSchedule,bookingRules,inspectPage,search,prepareScheduleLink,selectSchedule,prepareFirstLegTransfer,reviewFirstLegFeeder,reviewFirstLegHeader,fill,reviewPrepared,uploadPrepared,submitPrepared,capture,poll,createPlan,documentForPrefill,writeBookingFields,verifyFieldWrites,extractRecord,fingerprint,fieldMatches,requiredDescriptor,requiredMissing,verifyScheduleRow,parseScheduleCells,matchesSavedTask,searchIntent,attachmentPlan,isTest};
  root.SitcPortal=api;
})(globalThis);
