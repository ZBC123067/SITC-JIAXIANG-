(function (root) {
  'use strict';
  const bookingOptions=typeof module==='object'&&module.exports?require('./booking-options.js'):root.SitcBookingOptions;
  const thaiDG=typeof module==='object'&&module.exports?require('./thai-dg.js'):root.SitcThaiDG;
  const letterText=typeof module==='object'&&module.exports?require('./letter-text.js'):root.SitcLetterText;
  const VERSION = '0.8.49';
  const SCHEDULE_RANGE_WEEKS=Object.freeze([1,2,3,4]),DEFAULT_SCHEDULE_RANGE_WEEKS=2,DEFAULT_WORKBENCH_RANGE_WEEKS=4;
  const REGIONS = Object.freeze({
    TH: {label:'泰国', name:'泰国', source:'微信群消息',dateOrder:'AUTO'},
    ID: {label:'印尼', name:'印尼', source:'Excel',dateOrder:'AUTO'},
    MY_WEST: {label:'西马', name:'西马', source:'Word / 文本',dateOrder:'AUTO'},
    // 0.8.39: 上海 books from 上海 iLog (业务编号 or 船东提单号) under the standard rules, like 香港 / 印尼 / 西马's iLog.
    SH: {label:'上海', name:'上海', source:'iLog 订舱',dateOrder:'AUTO'}
  });
  const fieldLabels = {pol:'起始港',pod:'目的港（最终收货港）',etd:'预计开航日期',etdRaw:'原始开航日期',vessel:'船名航次',actualShipper:'实际发货人',bookingParty:'订舱方',shipper:'发货人名称',consignee:'收货人名称',notify:'通知方',commodity:'货描',commodityName:'品名名称',shippingMark:'唛头',packages:'件数',packageType:'包装类型',packageDesc:'包装描述',grossWeight:'总毛重 KG',netWeight:'总净重 KG',volume:'总体积 CBM',hsCode:'HS CODE',payType:'付款方式',transportTerms:'运输条款',billType:'提单类型',freeTime:'F/T审批号',remark:'备注',priceRemark:'价格备注',testOnly:'仅供测试'};
  const TH_FORM_GROUPS=[
    {id:'thai-basic',title:'基础信息',keys:['actualShipper','transportTerms','payType','freeTime','pol','pod']},
    {id:'thai-shipper',title:'发货人信息',keys:['shipper']},
    {id:'thai-consignee',title:'收货人信息',keys:['consignee']},
    {id:'thai-cargo',title:'货物信息',keys:['commodity','grossWeight','packageType','packageDesc','commodityName']}
  ];
  const TH_REQUIRED_FIELD_PATHS=Object.freeze(TH_FORM_GROUPS.flatMap(group=>group.keys.map(key=>'fields.'+key)));
  const CONTAINER_SECTION='下货纸箱信息';
  const SITC_EQUIPMENT_TYPES=Object.freeze([
    '20FR','20GP','20HC','20HH','20HR','20OT','20RF','20TK',
    '40FH','40FR','40GP','40HC','40HH','40HR','40OH','40OT','40RF','40T1','40TK','45HC','45HR','45TK'
  ]);
  const SITC_EQUIPMENT_ALIASES=Object.freeze({'40HQ':'40HC','200T':'20OT','400H':'40OH','400T':'40OT'});
  // Visible choices in SITC Booking Details. Special cargo keeps the site's exact label.
  const SITC_CONTAINER_CARGO_TYPES=Object.freeze([
    {value:'半开门',label:'半开门',aliases:['DOOR OPEN']},
    {value:'DRY',label:'普通',category:'DRY',aliases:['普货','GENERAL','GENERAL CARGO']},
    {value:'空箱',label:'空箱',aliases:['EMPTY']},
    {value:'空箱半危',label:'空箱半危',aliases:['EMPTY&DG']},
    {value:'FR超高和超宽',label:'FR超高和超宽',aliases:['FR(FV)']},
    {value:'FR超高',label:'FR超高',aliases:['FR(OH)']},
    {value:'FR超宽',label:'FR超宽',aliases:['FR(OW)']},
    {value:'FR(OL)[FR超长]',label:'FR(OL)[FR超长]',aliases:['FR-4(OL)']},
    {value:'FR-5[FR超长和超宽]',label:'FR-5[FR超长和超宽]',aliases:['FR-5(OL AND OW)']},
    {value:'FR-6[FR超长超宽超高]',label:'FR-6[FR超长超宽超高]',aliases:['FR-6(OL AND OW AND OH)']},
    {value:'FR-7[FR超长和超高]',label:'FR-7[FR超长和超高]',aliases:['FR-7(OL AND OH)']},
    {value:'HAZARDOUS',label:'全危',category:'DG'},
    {value:'单挂衣',label:'单挂衣',aliases:['HG-1(ONE BAR)']},
    {value:'双挂衣',label:'双挂衣',aliases:['HG-2(TWO BARS)']},
    {value:'OT超高',label:'OT超高',aliases:['OT(OH)','0T超高']},
    {value:'REEFER',label:'冻货',category:'REEFER',aliases:['冷柜','RF']},
    {value:'废品',label:'废品',aliases:['SCRAPS']},
    {value:'SEMI-HAZ',label:'半危',category:'DG'},
    {value:'废纸',label:'废纸',aliases:['WASTE PAPER']}
  ]);
  const containerLabels={type:'箱型',quantity:'数量',cargoType:'货类'};
  function containerFieldLocation(path) {
    const match=/^containers\.(\d+)\.(type|quantity|cargoType)$/.exec(path);
    return match?`${CONTAINER_SECTION} · 序号 ${Number(match[1])+1} · ${containerLabels[match[2]]}`:'';
  }
  const reeferFields={temperatureDegree:['温度单位','Temperature degree'],temperature:['温度','Temperature'],maxTemperature:['最高温度','Max temperature'],minTemperature:['最低温度','Min temperature'],ventilation:['通风口','Ventilation'],humidity:['湿度','Humidity']};
  const socFields={direction:['方向','Direction'],returnToPort:['还箱港代码','Return to port code'],returnToPortName:['还箱港名称','Return to port name'],contactPerson:['联系人','Contact person / OPR code'],containerManager:['箱属公司','Container manager'],fullEmptyType:['SOC空重类型','Full/empty type'],containerSize:['箱尺寸','Container size']};
  const hangingFields={containerType:['箱型','Container type'],quantity:['数量','Quantity'],type:['挂衣杆类型','Bar type'],rope:['绳子','Rope'],ties:['绳结个数','Ties']};
  const reeferLabels = {...Object.fromEntries(Object.entries(reeferFields).map(([key,labels])=>[key,labels[0]])),ventilationMode:'通风方式',ventilationUnit:'通风单位',humidityControl:'湿度控制',precooling:'预冷',drainHole:'排水孔',equipmentRequirements:'设备要求'};
  // Required columns in the SITC dangerous goods table. Package description is filled by SITC.
  const dgRequiredLabels = {
    imoClass:'IMO Class',unNo:'UN No',packageGroup:'包装种类',packageType:'包装类型',
    properShippingName:'运输品名',chemicalName:'化学品名',emsCode:'应急措施编号',emergencyTel:'紧急联系方式',
    quantity:'件数',grossWeight:'毛重 (KG)',netWeight:'净重 (KG)',packagingCode:'Packaging Code',casNo:'CAS No',
    size:'尺寸（立方米）',contactName:'联系人姓名',contactNumber:'联系人电话',contactType:'通讯方式代码',limitedQuantity:'是否限量'
  };
  const dgRequiredKeys = Object.freeze(Object.keys(dgRequiredLabels));
  const dgTemperatureKeys = Object.freeze(['sadt','sapt','maxStorageTemperature']);
  const dgLabels = Object.freeze({...dgRequiredLabels,packageDesc:'包装描述',subsidiaryRisk:'副危险品等级',
    marinePollutant:'是否海洋污染物',flashPoint:'闪点',flashPointUnit:'闪点单位',
    reeferTemperature:'冻柜温度（摄氏度）',vent:'通风口',approvalKey:'快速审批密钥',shippingNameRemarks:'运输品名（补充说明）',
    sadt:'SADT (°C)',sapt:'SAPT (°C)',maxStorageTemperature:'储存温度上限 (°C)'});
  const FIELD_DEFS = Object.entries(fieldLabels).map(([key,label])=>({path:'fields.'+key,label,group:['shipper','consignee','notify','actualShipper','bookingParty'].includes(key)?'收发通':'基础资料',multiline:['shipper','consignee','notify','commodity','remark','priceRemark'].includes(key)}))
    .concat([{path:'cargo.type',label:'货物属性',group:'货物属性'},{path:'cargo.subtype',label:'网站货类原值',group:'货物属性'},...Object.entries(reeferLabels).map(([key,label])=>({path:'cargo.reefer.'+key,label,group:'冷柜资料'})),...Object.entries({hint:'客户路径提示',providedPOR:'客户接货地 POR',providedPOT:'客户中转港 POT',service:'服务分支'}).map(([key,label])=>({path:'routing.'+key,label,group:'路径资料'}))]);
  const aliases = {
    pol:['POL','Port of Loading','POL Port of Loading','装港','起运港','起始港'],pod:['POD','Port of Discharge','POD Port of Discharge','卸货港','目的港','最终目的港'],
    etd:['ETD','船期','Sailing Date','Shipping Date'],vessel:['VESSEL NAME','Vessel and Voyage','Vessel / Voyage',
      'Vessel / Voyage No.','Vessel Name / Voyage No.','Vessel Name / Voyage Number','VSL/VOY','VESSEL','VVL','船名航次','船名'],
    actualShipper:['Actual Shipper','实际发货人'],bookingParty:['Booking Party'],shipper:['Shipper','Shipper Name','发货人','发货人名称'],consignee:['Consignee','Consignee Name','收货人','收货人名称','收货人名称 Consignee Name'],notify:['Notify Party','Notify','通知方'],
    commodity:['Commodity','Cargo Description','Cargo Desc','货描','货物描述'],commodityName:['Commodity Name','品名名称','品名'],shippingMark:['Shipping Mark','Shipping Marks','Marks & Numbers','唛头'],
    packages:['Package Count','No. of Packages','Quantity Packages','包装件数','件数'],packageType:['Package Type','包装类型','包装类型Package Type'],packageDesc:['Package Desc','Package Description','包装描述'],
    grossWeight:['G.W.','G.W. KGS','Gross Weight','Gross Weight KG','Gross Weight KGS','毛重 Total Gross Weight for All Containers KGS','Total Gross Weight for All Containers KGS','毛重'],netWeight:['N.W. KGS','Net Weight','Net Weight KG','Net Weight KGS','净重'],volume:['Vol','CBM','Size CBM','Volume'],
    hsCode:['HS CODE','HS'],payType:['Pay Type','Collect / Prepaid','Payment Terms','付款方式','付费方式','MBL付款方式'],transportTerms:['Transport Terms','运输条款 Transport Terms','运输条款'],billType:['Bill Type','提单类型'],freeTime:['Free Time No','Free Time','F/T No','F/T Approval No','F/T审批号','F/T审批编号'],remark:['Remark','Remarks','备注'],priceRemark:['Price Remark','Price Remarks'],testOnly:['Test Only','仅供测试'],
    'routing.hint':['Shipping Mode','运输模式'], 'routing.providedPOR':['POR','Place of Receipt','接货地'], 'routing.providedPOT':['POT','POT Port of Transshipment','Port of Transshipment','Transshipment Port','Transhipment Port','中转港'], 'routing.service':['Service','Terminal Branch','服务分支'],
    '@container':['Container Type& Quantity','Container Type & Quantity','Container Type and Quantity','箱型箱量'], '@containerType':['Container','Container Type','箱型'], '@quantity':['QTY','箱量','箱数量','数量'], '@cargo':['Cargo Type','货物类型','货物属性','货类'],'@reefer':['Is Reefer','Reefer','是否冷柜'],'@equalWeight':['Net Weight = Gross Weight'],
    'cargo.reefer.temperature':['Temp Set Temperature','Temperature','Temp','Set Temperature','设定温度','温度','设温'], 'cargo.reefer.temperatureDegree':['Temperature Degree','Temperature Unit'], 'cargo.reefer.ventilation':['Ventilation'], 'cargo.reefer.ventilationMode':['Ventilation Mode'], 'cargo.reefer.ventilationUnit':['Ventilation Unit'], 'cargo.reefer.humidity':['Humidity'], 'cargo.reefer.humidityControl':['Humidity Control'], 'cargo.reefer.precooling':['Pre-cooling','Pre cooling'], 'cargo.reefer.drainHole':['Drain Hole'], 'cargo.reefer.equipmentRequirements':['Equipment','Equipment Requirements'],
    'dg.imoClass':['IMO Class','IMO','危险品等级'], 'dg.unNo':['UN No','UN Number','UN','UN编号','联合国编号'], 'dg.packageGroup':['Package Group','Packing Group'], 'dg.properShippingName':['Proper Shipping Name'], 'dg.chemicalName':['Chemical Name'], 'dg.emsCode':['EMS Code','EMS'], 'dg.emergencyTel':['Emergency Tel','Emergency Telephone'], 'dg.packagingCode':['Packaging Code'], 'dg.casNo':['CAS No','CAS No.1'], 'dg.contactName':['Contact Name'], 'dg.contactNumber':['Contact Number'], 'dg.contactType':['Contact Type','Contact Type Code'], 'dg.limitedQuantity':['Limit Quantity','Limited Quantity'], 'dg.quantity':['Quantity']
  };
  const norm = s=>String(s??'').normalize('NFKC').toUpperCase().replace(/[\s_*().,:：/\\&=\-]+/g,'');
  aliases['dg.imoClass'].push('Class','IMDG Class','危险品类别');
  Object.assign(aliases,{'dg.flashPoint':['Flash point','闪点'],'dg.flashPointUnit':['Flash point unit','闪点单位'],
    'dg.temperatureControlled':['Temperature controlled','Temperature control required','是否需要温控','运输是否需要温控','是否需要控温','运输是否需要控温']});
  for(const [key,names] of Object.entries(reeferFields)) (aliases['cargo.reefer.'+key]||=[]).push(...names);
  aliases['cargo.reefer.temperatureDegree'].push('温标');
  aliases['cargo.reefer.ventilation'].push('Airvent','Air Vent');
  // Shared labels such as 件数 and 包装类型 are scoped to DG by applyField once a DG row starts.
  aliases.grossWeight.push('毛重 (KG)');aliases.netWeight.push('净重 (KG)');
  aliases['@vent']=['Vent','通风口'];
  for(const key of ['packageGroup','properShippingName','chemicalName','emsCode','emergencyTel','contactName','contactNumber','contactType','limitedQuantity']){
    aliases['dg.'+key].push(dgLabels[key]);
  }
  aliases['dg.packageGroup'].push('包装等级');
  Object.assign(aliases,{'dg.size':['尺寸(立方米)','Size(m~3)'],'dg.sadt':['SADT','SADT (°C)','自加速分解温度(摄氏度)'],
    'dg.sapt':['SAPT','SAPT (°C)','自行加速聚合温度(摄氏度)'],'dg.maxStorageTemperature':['Max Storage Temperature','Max Storage Temperature (°C)','储存温度上限 (°C)','储存温度(摄氏度)'],
    'dg.reeferTemperature':['RF Temperature (°C)','冻柜温度(摄氏度)'],'dg.vent':['DG Vent','危险品通风口'],
    'dg.approvalKey':['Approve Key','快速审批密钥'],'dg.shippingNameRemarks':['Shipping Name (additional remarks)','运输品名（补充说明）'],
    'dg.subsidiaryRisk':['Subsidiary Risk','副危险品等级'],'dg.marinePollutant':['Marine Pollutant','Is Marine Pollutant','是否海洋污染物','是否海污']});
  const aliasMap = new Map(Object.entries(aliases).flatMap(([field,names])=>names.map(name=>[norm(name),field.includes('.')||field.startsWith('@')?field:'fields.'+field])));
  const string = s=>String(s??'').trim();
  function resolveContainerCargoType(value,explicitSubtype) {
    const key=string(value).normalize('NFKC').toUpperCase();
    if(key==='DG'){
      if(!explicitSubtype)return undefined;
      const subtype=resolveContainerCargoType(explicitSubtype);
      return subtype?.category==='DG'?subtype:undefined;
    }
    if(!key)return undefined;
    return SITC_CONTAINER_CARGO_TYPES.find(option=>[option.value,option.label,...(option.aliases||[])].some(label=>label.toUpperCase()===key));
  }
  const nonempty = s=>s!==undefined && s!==null && string(s)!=='';
  const clone = value=>JSON.parse(JSON.stringify(value));
  const positive = value=>Number.isFinite(Number(value))&&Number(value)>0;
  function regionCode(input) {
    const key=norm(input||'TH');
    const code=({TH:'TH',THAILAND:'TH',泰国:'TH',ID:'ID',INDONESIA:'ID',印尼:'ID',印度尼西亚:'ID',MY:'MY_WEST',MYWEST:'MY_WEST',MALAYSIA:'MY_WEST',WESTMALAYSIA:'MY_WEST',西马:'MY_WEST',马来西亚:'MY_WEST',SH:'SH',SHANGHAI:'SH',上海:'SH'})[key];
    if(!code) throw Error('不支持的地区 region: '+input);
    return code;
  }
  // The carrier's special-equipment table uses one row per size/weight declaration.
  // The Thai attachment identifies individual containers; each confirmed row represents one unit.
  const specialFields={
    containerNo:['箱号','Container number'],equipmentType:['箱型','Container type'],commodityName:['品名名称','Commodity name'],
    grossWeight:['材料货物毛重 (kg)','Cargo gross weight in attachment (kg)'],
    totalWeight:['含箱皮总重 (kg)','Total weight including tare (kg)'],cargoWeight:['含包装及绑扎货重 (kg)','Cargo weight including packing and lashing (kg)'],
    length:['货物长 (cm)','Cargo length (cm)'],width:['货物宽 (cm)','Cargo width (cm)'],height:['货物高 (cm)','Cargo height (cm)'],
    overLengthFront:['前超 (cm)','Front overhang (cm)'],overLengthBack:['后超 (cm)','Rear overhang (cm)'],
    overWidthLeft:['左超 (cm)','Portside overhang (cm)'],overWidthRight:['右超 (cm)','Starboard overhang (cm)'],overHeight:['超高 (cm)','Overheight (cm)'],
    quantity:['数量','Quantity'],isWallsFold:['挡板是否折叠','End-walls folded'],isPointCover:['吊点是否遮挡','Lifting point covered'],
    stowageRequired:['积载要求','Stowage requirements'],specialLoadRequired:['特殊装载要求','Special loading requirements'],securingMethod:['绑扎方式','Securing method'],cellphone:['联系电话','Contact phone'],oceanFreight:['海运费','Ocean freight'],other:['其他','Other']
  };
  const specialRequired=['equipmentType','commodityName','length','width','height','cargoWeight','quantity','overLengthFront','overLengthBack','overWidthLeft','overWidthRight','overHeight'];
  const normalizedBoxNo=value=>string(value).trim().toUpperCase();
  function specialRows(doc){
    const types=[...new Set((doc.containers||[]).map(row=>containerType(row.type)).filter(Boolean))];
    return (doc.cargo.special||[]).map(row=>({...row,containerNo:normalizedBoxNo(row.containerNo),
      equipmentType:containerType(row.equipmentType)||(types.length===1?types[0]:''),
      commodityName:row.commodityName||doc.fields.commodityName||'',quantity:row.quantity||(row.containerNo?'1':'')}));
  }
  function specialGradeByType(doc){
    const result=new Map();
    if(!sectionEnabled(doc,'special'))return result;
    const rows=specialRows(doc),numbers=rows.map(row=>row.containerNo);
    if(numbers.some(id=>!/^[A-Z]{4}\d{7}$/.test(id))||new Set(numbers).size!==rows.length)return result;
    const categories=['','FR超高','FR超宽','FR超高和超宽','FR(OL)[FR超长]','FR-7[FR超长和超高]','FR-5[FR超长和超宽]','FR-6[FR超长超宽超高]'];
    const keys=['overLengthFront','overLengthBack','overWidthLeft','overWidthRight','overHeight'];
    for(const group of doc.containers){
      const type=containerType(group.type),boxes=rows.filter(row=>row.equipmentType===type);
      if(!/^(20|40)FR$/.test(type)||doc.containers.filter(row=>containerType(row.type)===type).length!==1||boxes.length!==Number(group.quantity))continue;
      const grades=boxes.map(row=>{
        if(keys.some(key=>!/^\d+(?:\.\d+)?$/.test(string(row[key]))))return '';
        const [front,back,left,right,height]=keys.map(key=>Number(row[key]));
        return categories[(front||back?4:0)+(left||right?2:0)+(height?1:0)];
      });
      if(grades[0]&&grades.every(grade=>grade===grades[0]))result.set(type,grades[0]);
    }
    return result;
  }
  function specialIssues(doc){
    const rows=specialRows(doc),issues=[];
    const issue=(key,path,label)=>issues.push(makeIssue(key,path,label));
    if(!rows.length)issue('required','cargo.special','特种箱逐箱明细未提供。');
    const ids=new Set(),counts=new Map(),expected=new Map();
    for(const group of doc.containers||[]){
      const type=containerType(group.type);
      if(doc.cargo.type!=='SPECIAL'&&!/FR|OT/.test(type)&&!rows.some(row=>row.equipmentType===type))continue;
      if(type&&/^\d+$/.test(group.quantity))expected.set(type,(expected.get(type)||0)+Number(group.quantity));
    }
    rows.forEach((row,i)=>{
      const prefix='cargo.special.'+i+'.',location='特种箱第 '+(i+1)+' 行'+(row.containerNo?'（'+row.containerNo+'）':'')+' · ';
      for(const key of specialRequired)if(!nonempty(row[key]))issue('required',prefix+key,location+specialFields[key][0]+'未提供。');
      if(row.containerNo){
        if(!/^[A-Z]{4}\d{7}$/.test(row.containerNo)||ids.has(row.containerNo))issue('special-id',prefix+'containerNo',location+'箱号格式有误或重复。');
        ids.add(row.containerNo);
      }
      if(row.quantity&&(!/^[1-9]\d*$/.test(row.quantity)||row.containerNo&&Number(row.quantity)!==1))
        issue('number',prefix+'quantity',location+'数量须为正整数，逐箱箱号对应一只箱。');
      if(row.equipmentType&&positive(row.quantity))counts.set(row.equipmentType,(counts.get(row.equipmentType)||0)+Number(row.quantity));
      if(row.equipmentType&&(!SITC_EQUIPMENT_TYPES.includes(row.equipmentType)||expected.size&&!expected.has(row.equipmentType)))
        issue('dictionary',prefix+'equipmentType',location+'箱型与下货纸箱信息不匹配。');
      for(const key of ['length','width','height','totalWeight','cargoWeight','grossWeight','overLengthFront','overLengthBack','overWidthLeft','overWidthRight','overHeight']){
        const n=string(row[key]);
        if(n&&(!/^\d+(?:\.\d+)?$/.test(n)||(!key.startsWith('over')&&Number(n)<=0)))issue('number',prefix+key,location+specialFields[key][0]+'数值无效。');
      }
      if(Number(row.cargoWeight)>Number(row.totalWeight)&&nonempty(row.totalWeight))issue('number',prefix+'totalWeight',location+'含箱皮总重小于货重。');
    });
    if(rows.length&&[...expected].some(([type,n])=>doc.cargo.type==='SPECIAL'?(counts.get(type)||0)!==n:(counts.get(type)||0)>n))
      issue('special-count','cargo.special','特种箱逐箱明细与下货纸各箱型的箱量不符。');
    const expectedGrades=specialGradeByType(doc);
    doc.containers.forEach((group,index)=>{
      const expectedGrade=expectedGrades.get(containerType(group.type));
      if(expectedGrade&&group.cargoType&&resolveContainerCargoType(group.cargoType)?.value!==expectedGrade)
        issue('fr-mismatch',`containers.${index}.cargoType`,'下货纸箱信息 · 序号 '+(index+1)+' · 货类与逐箱超限尺寸对应的 '+expectedGrade+' 不符。');
    });
    return issues;
  }
  function emptyStrings(labels) {return Object.fromEntries(Object.keys(labels).map(key=>[key,'']));}
  function emptyDocument(region='TH') {
    return {schemaVersion:2,region:regionCode(region),fields:emptyStrings(fieldLabels),cargo:{type:'',subtype:'',reefer:emptyStrings(reeferLabels),dg:[],special:[],sections:{},soc:[],hanging:[],extraReefers:[]},containers:[],routing:{hint:'',providedPOR:'',providedPOT:'',service:''},evidence:{},conflicts:[],notes:[],raw:''};
  }
  function pathParts(path) {
    const parts=String(path).split('.');
    if(!parts.length||parts.some(p=>!p||['__proto__','prototype','constructor'].includes(p))) throw Error('无效的字段路径 path');
    return parts;
  }
  function getPath(object,path) {return pathParts(path).reduce((value,key)=>value==null?undefined:value[key],object);}
  function setPath(object,path,value) {
    const parts=pathParts(path); let target=object;
    for(let i=0;i<parts.length-1;i++) {if(target[parts[i]]==null)target[parts[i]]=/^\d+$/.test(parts[i+1])?[]:{};target=target[parts[i]];}
    target[parts.at(-1)]=value;return object;
  }
  function sanitizeText(input) {
    const lines=String(input??'').replace(/\r/g,'').split('\n'),out=[];
    let pendingCredential=false;
    for(const line of lines) {
      const raw=line.trim();
      if(/(?:^|\b)(?:cookie|set-cookie|authorization|api[-_ ]?key|(?:access|refresh|booking)[-_ ]?token|client[-_ ]?secret)(?:\s*[:：=]|\s*$)|(?:密钥|验证码)\s*[:：=]/i.test(raw)){
        pendingCredential=/[:：=]\s*$/.test(raw);continue;
      }
      if(/(?:^|\b)(?:password|passwd|pwd|username|user\s*(?:id|name)|login\s*(?:id|name|account)|account\s*(?:name|id)?)(?:\s*[:：=]|\s*$)|(?:账号|帐号|用户名|登录名|密码)\s*[:：=]?/i.test(raw)) {
        pendingCredential=/[:：=]\s*$/.test(raw)||/^(?:password|passwd|pwd|username|user\s*(?:id|name)|账号|帐号|用户名|密码)$/i.test(raw);continue;
      }
      if(pendingCredential&&raw&&!/[:：]/.test(raw)){pendingCredential=false;continue;}
      pendingCredential=false;
      if(/^@|No response from OpenClaw|^AI客服|已接到您的订舱|正在搜索船期|您的订舱已入队/.test(raw))continue;
      out.push(line.replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi,'$1[redacted]@'));
    }
    return out.join('\n').trim();
  }
  function cleanObject(value) {
    if(typeof value==='string')return sanitizeText(value);
    if(Array.isArray(value))return value.map(cleanObject);
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!['__proto__','constructor','prototype'].includes(key)).map(([key,val])=>[key,cleanObject(val)]));
    return value;
  }
  function fieldFor(label) {return aliasMap.get(norm(label));}
  const looseMap=new Map(Object.entries(letterText.looseNames).flatMap(([path,names])=>names.map(name=>[norm(name),path])));
  // The field of a label with its value. "Volume: 2x40HC" names containers, "FREIGHT: USD 500" is no payment term.
  function labelledField(label,value){
    const known=fieldFor(label),loose=looseMap.get(norm(label));
    if(['fields.volume','@quantity','dg.quantity'].includes(known)&&letterText.fits('@container',value))return '@container';
    return known||(loose&&letterText.fits(loose,value)?loose:undefined);
  }
  const amountUnit=/^(?:KGS?|CMS?|CBM|M3|DEGREES?|°?[CF]|PALLETS?|BAGS?|BOX(?:ES)?|CARTONS?|PKGS?|PACKAGES?)?$/i;
  function numeric(value) {
    const reading=letterText.readNumber(value);
    return reading&&amountUnit.test(reading.unit)?String(Number(Number(reading.value).toPrecision(14))):string(value);
  }
  const cargoNumberUnits={
    grossWeight:/^(?:KGS?\.?|KILOGRAMS?|公斤|千克)$/i,
    netWeight:/^(?:KGS?\.?|KILOGRAMS?|公斤|千克)$/i,
    volume:/^(?:CBM\.?|M\^?3|CU\.?\s*M\.?|立方米)$/i
  };
  function packageUnit(value) {
    const unit=string(value).toUpperCase().replace(/\.$/,'');
    const shorthand={CTN:'CTNS',CARTON:'CTNS',CARTONS:'CTNS',BAG:'BAGS',BOXES:'BOX',PALLET:'PALT',PALLETS:'PALT',
      PLT:'PALT',PLTS:'PALT',PKG:'PKGS',PACKAGE:'PKGS',PACKAGES:'PKGS',PCS:'PIECE',PIECES:'PIECE'};
    // SITC lists DRUM and CASE(S). A letter says 100 DRUMS and 20 CASES.
    const names=[Object.hasOwn(shorthand,unit)?shorthand[unit]:unit,unit.replace(/S$/,''),unit.replace(/S$/,'(S)')];
    return names.map(name=>bookingOptions.resolve('fields.packageType',name)).find(Boolean)||null;
  }
  function normalizeHsCode(raw) {
    const value=string(raw).normalize('NFKC');
    const tokens=value.match(/(?<![\p{L}\p{N}.])(?:\d{4}\.\d{2}(?:\.(?:\d{4}|\d{2}(?:\.\d{2})?))?|\d{6,10}|\d{4})(?![\p{L}\p{N}.])/gu)||[];
    const codes=new Set(tokens.map(token=>token.replaceAll('.','')));
    if(codes.size!==1)return '';
    const code=codes.values().next().value;
    return code.length>4||value===code?code:'';
  }
  function normalizeBookingCargoField(key,raw) {
    if(key!=='hsCode'&&key!=='packages'&&!Object.hasOwn(cargoNumberUnits,key))return raw;
    const value=string(raw).normalize('NFKC');
    if(key==='hsCode')return normalizeHsCode(value)||value;
    const reading=letterText.readNumber(value,key==='packages');
    if(!reading)return value;
    const {unit}=reading;
    if(unit&&(key==='packages'?!(unit==='件'||packageUnit(unit)):!cargoNumberUnits[key].test(unit)))return value;
    const plainNumber=reading.value.replace(/^\+/,'');
    if(key!=='packages')return numeric(plainNumber);
    const [integer,decimal='']=plainNumber.split('.');
    const whole=integer.replace(/^(-?)0+(?=\d)/,'$1'),fraction=decimal.replace(/0+$/,'');
    return fraction?whole+'.'+fraction:whole;
  }
  function normalizeBookingCargo(doc) {
    for(const key of ['packages','grossWeight','netWeight','volume','hsCode'])
      if(nonempty(doc.fields[key]))doc.fields[key]=normalizeBookingCargoField(key,doc.fields[key]);
    return doc;
  }
  function canonical(path,value) {
    value=string(value).normalize('NFKC');
    const key=path.split('.').at(-1);
    if(path.startsWith('fields.')&&(key==='hsCode'||key==='packages'||Object.hasOwn(cargoNumberUnits,key)))
      return normalizeBookingCargoField(key,value);
    if(/^cargo\.dg\.\d+\./.test(path)){
      const choice=bookingOptions.resolve(path,value);
      if(choice)return choice.value;
      if(key==='unNo')return value.replace(/^UN\s*(?=\d{4}$)/i,'');
      if(key==='size')return numeric(value);
      if(key==='quantity')return normalizeBookingCargoField('packages',value);
      if(key==='grossWeight'||key==='netWeight')return normalizeBookingCargoField(key,value);
    }
    if(specialNumber.test(path))return numeric(value);
    if(['grossWeight','netWeight','volume','packages','quantity','temperature','humidity'].includes(key))return numeric(value);
    if(key==='payType')return letterText.payTerm(value)||value.toUpperCase();
    if(key==='transportTerms')return value.toUpperCase().replace(/\s*\/\s*/g,'-');
    if(path==='fields.packageType')return bookingOptions.resolve(path,value)?.value||value.toUpperCase();
    if(key==='billType')return ({'ORIGINAL BL':'ORIGINAL B/L','ORIGINAL B/L':'ORIGINAL B/L'})[value.toUpperCase()]||value.toUpperCase();
    if(key==='temperatureControlled')return thaiDG.temperatureControlSetting(value)||value;
    if(['packageType','packageGroup','temperatureDegree','ventilationMode','ventilationUnit','humidityControl','precooling','drainHole','service','testOnly','limitedQuantity'].includes(key))return value.toUpperCase();
    return value;
  }
  function addEvidence(doc,path,raw,{source='message',locator=''}={}) {
    (doc.evidence[path]||=[]).push({raw:sanitizeText(raw),source:sanitizeText(source),locator:string(locator)});
  }
  // Figures of which a letter can leave open whether 18.000 means eighteen thousand. Nobody but a person can tell.
  const specialNumber=/^cargo\.special\.\d+\.(?:grossWeight|totalWeight|cargoWeight|length|width|height|over(?:LengthFront|LengthBack|WidthLeft|WidthRight|Height))$/;
  const askedNumber=path=>/^fields\.(?:grossWeight|netWeight|packages)$|^cargo\.dg\.\d+\.(?:grossWeight|netWeight|quantity)$/.test(path)||specialNumber.test(path);
  const numberQuestion=(doc,path)=>doc.conflicts.find(item=>item.path===path&&item.source==='number-format');
  function otherReading(path,value,next){
    if(!askedNumber(path)||!/^[+-]?\d+(?:\.\d+)?$/.test(next))return '';
    return letterText.readNumber(value,/(?:packages|quantity)$/.test(path))?.other.replace(/^\+/,'')||'';
  }
  function add(doc,path,value,meta={}) {
    addEvidence(doc,path,meta.raw??value,meta);
    const literalGroup=/^cargo\.dg\.\d+\.packageGroup$/.test(path)&&string(value)==='-';
    if(!nonempty(value)||(!literalGroup&&/^(?:N\/?A|NOT APPLICABLE|-)$/i.test(string(value))))return;
    const next=canonical(path,sanitizeText(value));if(!next)return;
    const previous=getPath(doc,path),asked=numberQuestion(doc,path),raw=sanitizeText(value);
    const other=meta.exact?'':otherReading(path,raw,next);
    if(!nonempty(previous)){
      setPath(doc,path,next);
      if(other)doc.conflicts.push({path,previous:next,next:other,source:'number-format',raw});
      return;
    }
    const known=asked?[asked.previous,asked.next]:[previous],agreed=(other?[next,other]:[next]).filter(item=>known.includes(item));
    // A figure that is clear in one place answers the question about the same figure in another.
    if(agreed.length===1){
      setPath(doc,path,agreed[0]);
      doc.conflicts=doc.conflicts.filter(item=>item!==asked);
    }else if(!agreed.length)doc.conflicts.push({path,previous:asked?.raw||previous,next:other?raw:next,source:sanitizeText(meta.source||'message')});
  }
  // The same question for a figure that was typed into a form or taken from a longer quote: value is what was taken.
  function askNumber(doc,path,figure,value=figure){
    const next=canonical(path,figure),other=otherReading(path,figure,next),taken=canonical(path,value);
    if(!other||numberQuestion(doc,path)||![next,other].includes(taken))return;
    setPath(doc,path,taken);
    doc.conflicts.push({path,previous:taken,next:taken===next?other:next,source:'number-format',raw:sanitizeText(figure)});
  }
  function settleNumbers(left,right){
    for(const [doc,other] of [[left,right],[right,left]])doc.conflicts=doc.conflicts.filter(item=>{
      const value=item.source==='number-format'&&!specialNumber.test(item.path)&&getPath(other,item.path);
      if(!value||![item.previous,item.next].includes(value)||doc===left&&numberQuestion(other,item.path))return true;
      setPath(doc,item.path,value);
      return false;
    });
  }
  // A full container carries between 100 kg and 35 t, a flat rack up to 50 t.
  function boxLoad(doc){
    let count=0,limit=0;
    for(const {type,quantity} of doc.containers){
      if(!/^[1-9]\d*$/.test(string(quantity)))return null;
      count+=Number(quantity);
      limit+=Number(quantity)*(/FR$/.test(containerType(type))?50000:35000);
    }
    return count?{count,limit}:null;
  }
  // Fills in the likelier of two readings until a person has answered.
  function chooseReadings(doc){
    const open=doc.conflicts.filter(item=>item.source==='number-format'),{count,limit}=boxLoad(doc)||{count:1,limit:35000};
    const readings=({previous,next})=>[previous,next].map(Number).sort((a,b)=>a-b),likely=([low,high],from,to)=>low<from&&high<=to;
    const gross=open.find(item=>item.path==='fields.grossWeight'),heavy=!!gross&&likely(readings(gross),100*count,limit);
    for(const item of [...(gross?[gross]:[]),...open.filter(item=>item!==gross)]){
      const key=item.path.split('.').at(-1),values=readings(item),total=Number(doc.fields.grossWeight);
      const thousands=item===gross||key==='packages'||key==='quantity'?heavy
        :specialNumber.test(item.path)?(/Weight$/.test(key)?likely(values,100,50000):likely(values,10,2000))
          :total>0?values[1]<=total:likely(values,100*count,limit);
      const chosen=String(values[thousands?1:0]);
      if([item.previous,item.next].includes(getPath(doc,item.path)))setPath(doc,item.path,chosen);
      Object.assign(item,{previous:chosen,next:String(values[thousands?0:1])});
    }
  }
  // Asks about a gross weight that these containers cannot have: a wrong unit, a lost digit or a decimal point too many.
  // Once a person has confirmed the weight, only a new edit of it or of the containers asks again.
  function checkBoxWeight(doc,edited=false){
    const path='fields.grossWeight',weight=Number(doc.fields.grossWeight),load=boxLoad(doc);
    const open=doc.conflicts.some(item=>item.source==='weight-per-box');
    doc.conflicts=doc.conflicts.filter(item=>item.source!=='weight-per-box');
    const confirmed=!edited&&!open&&['operator-edit','operator-conflict-choice'].includes(doc.evidence[path]?.at(-1)?.source);
    if(!(weight>0)||!load||confirmed||doc.conflicts.some(item=>item.path===path)||weight>=100*load.count&&weight<=load.limit)return doc;
    doc.conflicts.push({path,previous:doc.fields.grossWeight,next:String(Math.round(weight/load.count*10)/10),count:load.count,source:'weight-per-box'});
    return doc;
  }
  const equipmentSections={
    soc:{prefix:'SOC',fields:socFields},hanging:{prefix:'挂衣箱|Hanging(?: Garment)?(?: Container)?|GOH',fields:hangingFields},
    reefer:{prefix:'冷箱|冷柜|Reefer',fields:reeferFields},special:{prefix:'特种箱|Special(?: Container)?|OOG',fields:specialFields}
  };
  const equipmentFieldNames={
    direction:['单程/双程','往返方式'],contactPerson:['联系人姓名','Contact person','OPR code'],fullEmptyType:['空重类型'],type:['类型','Type'],containerType:['箱型代码'],
    ventilation:['Airvent','Air Vent'],temperatureDegree:['温标','Temperature unit'],commodityName:['品名'],totalWeight:['箱货总重/单箱(KGS)'],cargoWeight:['货重/单箱(KGS)']
  };
  const equipmentLabels=Object.entries(equipmentSections).map(([name,{prefix,fields}])=>({
    name,pattern:new RegExp('^(?:'+prefix+')(?:信息|明细|资料| info)?\\s*(?:第\\s*)?(\\d{1,3})?\\s*(?:行)?\\s*[·.\\-]?\\s*(.*)$','i'),
    keys:new Map(Object.entries(fields).flatMap(([key,names])=>[key,...names,...(equipmentFieldNames[key]||[])].map(label=>[norm(label),key])))
  }));
  function equipmentHeading(text){
    for(const {name,pattern} of equipmentLabels){
      const match=text.replace(/[:：]\s*$/,'').trim().match(pattern);
      if(match&&!match[2])return {name,index:match[1]||'1'};
    }
    return null;
  }
  function equipmentLine(doc,label,value,meta,state){
    for(const {name:section,pattern,keys} of equipmentLabels){
      const match=label.match(pattern);
      if(!match)continue;
      const index=match[1]?Number(match[1])-1:0;
      if(index<0||index>=(section==='reefer'?1+(doc.cargo.extraReefers?.length||0):doc.cargo[section]?.length||0)+1)return false;
      const target=norm(match[2]);
      if(!target&&/^(?:YES|Y|是|NO|N|否)$/i.test(value)){
        doc.cargo.sections[section]=/^(?:YES|Y|是)$/i.test(value);
        if(section==='reefer'&&doc.cargo.sections.reefer&&!doc.cargo.type)add(doc,'cargo.type','REEFER',meta);
        addEvidence(doc,'cargo.sections.'+section,value,meta);
        state.inDg=false;
        return true;
      }
      const key=keys.get(target);
      if(!key)continue;
      const path=section==='reefer'?(index===0?'cargo.reefer.':'cargo.extraReefers.'+(index-1)+'.'):'cargo.'+section+'.'+index+'.';
      doc.cargo.sections[section]=true;
      state.inDg=false;
      if(section==='soc'&&key==='direction'){
        if(/^(?:单程|ONE[ -]WAY|SOC[ -]ONE[ -]WAY)$/i.test(value))value='0';
        if(/^(?:双程|往返|TWO[ -]WAY|(?:SOC[ -])?ROUND[ -]TRIP)$/i.test(value))value='1';
      }
      if(section==='hanging'&&key==='type'){
        if(/^(?:单杠|单挂衣|HORIZONTAL BAR|ONE BAR)$/i.test(value))value='0';
        if(/^(?:双杠|双挂衣|PARALLEL BARS|TWO BARS)$/i.test(value))value='1';
      }
      if(section==='reefer'&&key==='temperature'){
        const temp=letterText.readTemperature(value);
        if(temp?.unit)add(doc,path+'temperatureDegree',temp.unit,meta);
        if(temp)value=temp.degrees;
      }
      add(doc,path+key,value,meta);
      return true;
    }
    return false;
  }
  function validDate(value) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return false;
    const date=new Date(value+'T00:00:00Z');return !isNaN(date)&&date.toISOString().slice(0,10)===value;
  }
  function validPortCode(value){return /^[A-Z]{2}[A-Z0-9]{3}$/i.test(string(value));}
  // A normalized name can identify more than one port. Only unique names can confirm a code.
  const transferPortIndexes=new WeakMap();
  function transferPortIndex(rows) {
    if(transferPortIndexes.has(rows))return transferPortIndexes.get(rows);
    const known=new Map();
    for(const port of rows||[]){
      for(const name of [port.code,port.name,port.localName]){
        const key=norm(name);
        if(key)known.set(key,known.has(key)&&known.get(key)!==port.code?'':port.code);
      }
    }
    if(rows)transferPortIndexes.set(rows,known);
    return known;
  }
  // Preserve the letter's POT text and evidence. Only split when a route is needed.
  function transferPortNames(value) {
    const source=string(value).normalize('NFKC');
    if(!source||/^(?:N\/?A|NOT APPLICABLE|-)$/i.test(source))return [];
    const ports=typeof module==='object'&&module.exports?require('./sitc-ports.js'):root.SitcPorts;
    const known=transferPortIndex(ports?.all);
    const pairedCode=(left,right)=>{
      const a=norm(left),b=norm(right),code=known.get(a);
      return a!==b&&code&&(a===code||b===code)&&known.get(b)===code?code:'';
    };
    const names=[];
    let start=0,lastEnd=0;
    const append=end=>{
      const raw=source.slice(start,end),part=raw.trim();
      if(!part)return;
      const pos=start+raw.indexOf(part),separator=source.slice(lastEnd,pos),symbol=separator.trim();
      lastEnd=pos+part.length;
      const previous=names.at(-1);
      if(previous&&/^[,\/&-]$/.test(symbol)){
        const code=(symbol===','||symbol==='-')&&pairedCode(previous,part);
        if(code){names[names.length-1]=code;return;}
        const joined=previous+separator+part;
        // Punctuation also occurs inside names (ORMOC/TACLOBAN, PASIR GUDANG - JOHOR)
        // and before countries (SHANGHAI, CHINA). SINGAPORE can itself be the next port.
        const country=symbol===','&&ports?.qualifiedName(joined)?.explicit&&!known.has(norm(part));
        const hyphen=separator==='-'&&!known.has(norm(previous))&&!known.has(norm(part));
        if(known.has(norm(joined))||country||hyphen){
          names[names.length-1]=joined;
          return;
        }
      }
      const pair=part.match(/^([^()]+)\(([^()]+)\)$/u);
      names.push(pair&&pairedCode(pair[1],pair[2])||part);
    };
    // Match parenthesized terminal names as a unit so SP-ITC and similar names survive.
    for(const match of source.matchAll(/\([^()]*\)|\[[^\[\]]*\]|[\/\\|,;、+&~→⇒➜➝➔=>–—\r\n\t-]+/gu)){
      if(match[0].startsWith('(')||match[0].startsWith('['))continue;
      append(match.index);
      start=match.index+match[0].length;
    }
    append(source.length);
    return names;
  }
  // Letters for direct sailings often repeat the final port in the POT cell.
  // Only a port other than POL and POD makes the booking a transshipment.
  function hasTransshipment(doc) {
    const ports=typeof module==='object'&&module.exports?require('./sitc-ports.js'):root.SitcPorts;
    const key=value=>ports?.resolve(value).port?.code||norm(value);
    const names=transferPortNames(doc?.routing?.providedPOT);
    if(!names.length)return false;
    const ends=[doc.fields?.pol,doc.fields?.pod].filter(nonempty).map(key);
    return names.some(name=>!ends.includes(key(name)));
  }
  const dateValue=letterText.readDate;
  function cargoCategory(value,choice=resolveContainerCargoType(value)) {
    if(choice?.category)return choice.category;
    const raw=string(value).normalize('NFKC').toUpperCase();
    if(choice?.value.startsWith('FR')||/^(?:特种箱(?:\s*SPECIAL)?|SPECIAL(?: EQUIPMENT| CONTAINER)?|FLAT RACK)$/.test(raw))return 'SPECIAL';
    if(/^(?:冻代干|NOR|NON[\s-]+OPERATING[\s-]+REEFER)$/.test(raw))return 'REEFER';
    const bilingual={普货DRY:'DRY',DRY普货:'DRY',冷柜REEFER:'REEFER',REEFER冷柜:'REEFER',危险品DG:'DG',DG危险品:'DG'};
    const label=raw.replace(/\s+/g,'');
    if(Object.hasOwn(bilingual,label))return bilingual[label];
    if(/^(?:普柜|普通货物)$/.test(raw))return 'DRY';
    if(/^(?:DG(?: GOODS| CARGO)?|DNGR|SDGR|EMDG|HAZ|HAZMAT|HAZARDOUS(?: GOODS| CARGO)?|DANGEROUS (?:GOODS|CARGO)|HAZARDOUS\s*\/\s*SEMI-HAZ|危险品|危险货物|危品|危化品|空箱半危|EMPTY&DG)$/.test(raw))return 'DG';
    if(/^(?:REFRIGERATED(?: CARGO)?|冷藏柜|冷冻柜|冷藏货|冷冻货|冻柜)$/.test(raw))return 'REEFER';
    return '';
  }
  const standardFields=Object.freeze({freeTime:'NIL',transportTerms:'CY-CY'});
  // Cargo Desc = Commodity Name for every region (user 2026-12-09: Indonesian DO is issued from the Commodity Name), and
  // Package Desc follows the SITC description of the package type. Both stay derived until the operator or a file says otherwise.
  function applyIndonesiaCommodityName(doc){
    applyPackageDescription(doc);
    const path='fields.commodityName',derived=doc.defaultedFields?.commodityName;
    if(!derived&&(doc.fields.commodityName||doc.evidence[path]?.some(entry=>entry.source==='operator-edit')))return;
    const description=doc.fields.commodity;
    if(description){
      doc.fields.commodityName=description;
      (doc.defaultedFields||={}).commodityName=true;
      doc.evidence[path]=(doc.evidence['fields.commodity']||[]).map(entry=>({...entry}));
    }else if(derived){
      doc.fields.commodityName='';
      delete doc.defaultedFields.commodityName;
      delete doc.evidence[path];
    }
  }
  function packageDescription(type){
    const options=typeof module==='object'&&module.exports?require('./package-options.js'):globalThis.SitcPackageOptions;
    const key=norm(type);if(!key||!Array.isArray(options))return '';
    const match=options.find(option=>norm(option.value)===key)||options.find(option=>norm(option.label)===key);
    return match?match.label:'';
  }
  function applyPackageDescription(doc){
    if(!doc?.fields)return;
    const path='fields.packageDesc',derived=doc.defaultedFields?.packageDesc;
    if(!derived&&(doc.fields.packageDesc||doc.evidence?.[path]?.some(entry=>entry.source==='operator-edit')))return;
    const description=packageDescription(doc.fields.packageType);
    if(description){
      doc.fields.packageDesc=description;
      (doc.defaultedFields||={}).packageDesc=true;
      (doc.evidence||={})[path]=(doc.evidence['fields.packageType']||[]).map(entry=>({...entry}));
    }else if(derived){
      doc.fields.packageDesc='';
      delete doc.defaultedFields.packageDesc;
      delete doc.evidence?.[path];
    }
  }
  function applyFieldDefaults(doc){
    for(const [key,value] of Object.entries(standardFields)){
      if(doc.fields[key]||doc.evidence['fields.'+key]?.at(-1)?.source==='operator-edit')continue;
      doc.fields[key]=value;
      (doc.defaultedFields||={})[key]=true;
    }
    applyIndonesiaCommodityName(doc);
    return doc;
  }
  function sectionEnabled(doc,key){
    const cargo=doc.cargo;
    if(key==='reefer'&&cargo.reeferMode==='NOR')return false;
    if(typeof cargo.sections?.[key]==='boolean')return cargo.sections[key];
    if(key==='hanging')return !!(cargo.hanging?.length||[cargo.subtype,...(doc.containers||[]).map(row=>row.cargoType)].some(value=>['单挂衣','双挂衣'].includes(resolveContainerCargoType(value)?.value)));
    if(key==='soc')return !!cargo.soc?.length;
    return cargo.type===({reefer:'REEFER',special:'SPECIAL',dg:'DG'})[key];
  }
  function operatingReefer(doc){return sectionEnabled(doc,'reefer');}
  function reeferRows(doc){
    return [doc.cargo.reefer||{},...(doc.cargo.extraReefers||[])].map(row=>{
      const quantity=string(row.ventilation),unit=string(row.ventilationUnit).toUpperCase();
      let ventilation=quantity.toUpperCase();
      if(/^(?:CLOSED|关闭)$/i.test(quantity||row.ventilationMode||unit))ventilation='CLOSED';
      else if(quantity&&/^\d+(?:\.\d+)?$/.test(quantity)&&unit)ventilation=quantity+unit;
      const humidity=string(row.humidity);
      return {...row,ventilation,humidity:/^\d+(?:\.\d+)?$/.test(humidity)?humidity+'%':humidity};
    });
  }
  function reeferPath(index){return index?'cargo.extraReefers.'+(index-1)+'.':'cargo.reefer.';}
  function thaiOrigin(doc,route){
    const pol=string(route?.polCode||doc.fields.pol).toUpperCase();
    if(validPortCode(pol))return pol.startsWith('TH');
    const code=root.SitcPorts?.resolve(pol)?.port?.code;
    if(code)return code.startsWith('TH');
    return /THAILAND|泰国|林查班|曼谷|LAEM CHABANG|BANGKOK/i.test(pol)||doc.region==='TH';
  }
  function equipmentRequired(doc,section,route){
    if(section==='hanging')return ['containerType','quantity'];
    const required=['direction'];
    if(thaiOrigin(doc,route))required.push('contactPerson');
    if((doc.cargo.soc||[]).some(row=>String(row.direction)==='1'))required.push('fullEmptyType');
    return required;
  }
  function equipmentIssues(doc,route){
    const issues=[];
    const issue=(code,path,group,enGroup,i,labels,zh='未提供。',en=' is missing.')=>issues.push({
      ...makeIssue(code,path,group+'第 '+(i+1)+' 行 · '+labels[0]+zh),english:enGroup+' row '+(i+1)+' · '+labels[1]+en});
    if(operatingReefer(doc)){
      for(const [i,row] of reeferRows(doc).entries()){
        const add=(code,key,zh,en)=>issue(code,reeferPath(i)+key,'冷箱','Reefer',i,reeferFields[key],zh,en);
        for(const key of ['temperatureDegree','temperature','ventilation'])if(!nonempty(row[key]))add('required',key);
        if(nonempty(row.temperature)&&!/^[-+]?\d+(?:\.\d{1,2})?$/.test(row.temperature))add('number','temperature','需填写最多两位小数的温度。',' must be a temperature with up to two decimal places.');
        if(row.temperatureDegree&&!['C','F'].includes(row.temperatureDegree))add('dictionary','temperatureDegree','需要核对 C/F。',' must be C or F.');
        else if(row.temperatureDegree==='F'&&thaiOrigin(doc,route))add('temperature-unit','temperatureDegree','请按泰国订舱手册核对为摄氏温度及单位 C。',' must use Celsius for Thai bookings. Verify the set point and unit.');
        if(row.ventilation&&!/^(?:CLOSED|\d+(?:\.\d+)?\s*(?:%|CBM\/H))$/i.test(row.ventilation))add('format','ventilation','须填写百分比、CBM/H 或 CLOSED。',' must specify %, CBM/H or CLOSED.');
        if(row.humidity&&!/^\d+(?:\.\d+)?\s*%$/.test(row.humidity))add('format','humidity','须填写百分比。',' must be a percentage.');
        for(const key of ['minTemperature','maxTemperature'])if(nonempty(row[key])&&!/^[-+]?\d+$/.test(row[key]))add('number',key,'须填写整数。',' must be a whole number.');
      }
    }
    for(const section of ['soc','hanging']){
      if(!sectionEnabled(doc,section))continue;
      const soc=section==='soc',fields=soc?socFields:hangingFields,rows=doc.cargo[section]||[];
      const required=equipmentRequired(doc,section,route);
      for(let i=0;i<Math.max(1,rows.length);i++){
        const row=rows[i]||{},add=(code,key,zh,en)=>issue(code,`cargo.${section}.${i}.${key}`,soc?'SOC ':'挂衣箱',soc?'SOC':'Hanging garment',i,fields[key],zh,en);
        for(const key of required)if(!nonempty(row[key]))add('required',key);
        const key=soc?'direction':'type';
        if(nonempty(row[key])&&!['0','1'].includes(String(row[key])))add('dictionary',key,'需要核对网站选项。',' must match a SITC option.');
        if(!soc){
          if(row.containerType&&!SITC_EQUIPMENT_TYPES.includes(containerType(row.containerType)))add('dictionary','containerType','需核对箱型代码。',' must match a SITC equipment code.');
          for(const key of ['quantity','rope','ties'])if(nonempty(row[key])&&(!/^\d+$/.test(row[key])||Number(row[key])>(key==='quantity'?9999999:99999)||key==='quantity'&&Number(row[key])===0))
            add('number',key,'须填写有效整数。',' must be a valid whole number.');
        }
      }
    }
    return issues;
  }
  function norDeclaration(raw){
    const clean=string(raw).normalize('NFKC')
      .replace(/(?:\b(?:NO|NOT|WITHOUT)\s+|(?:非|不是|不用)\s*)(?:冻代干|NOR\b|NON[\s-]+OPERATING[\s-]+REEFER\b)/gi,'')
      .replace(/(?:冻代干|\bNOR\b|\bNON[\s-]+OPERATING[\s-]+REEFER\b)\s*[:=]\s*(?:否|无|NO\b|FALSE\b)/gi,'');
    return /冻代干|\b(?:NOR|NON[\s-]+OPERATING[\s-]+REEFER)\b/i.test(clean);
  }
  function linkDeclaredContainers(doc){
    if(doc.region!=='TH'||!doc.cargo.dgContainers?.length)return;
    const physical=new Map();
    for(const item of doc.cargo.dgContainers){
      const id=normalizedBoxNo(item.containerNo),type=containerType(item.equipmentType);
      if(!/^[A-Z]{4}\d{7}$/.test(id)||!type||!thaiDG.unList(item.unNos).length)continue;
      const box=physical.get(id)||{type,uns:new Set()};
      if(box.type!==type)box.type='';
      for(const un of thaiDG.unList(item.unNos))box.uns.add(un);
      physical.set(id,box);
    }
    for(const [i,row] of doc.containers.entries()){
      if(row.unNosFromDeclaration){delete row.unNos;delete row.unNosFromDeclaration;}
      if(!sectionEnabled(doc,'dg')||thaiDG.unList(row.unNos).length||doc.evidence['containers.'+i+'.unNos']?.length)continue;
      const type=containerType(row.type),sameGroup=doc.containers.filter(group=>containerType(group.type)===type);
      if(sameGroup.length!==1)continue;
      const boxes=[...physical.values()].filter(box=>box.type===type);
      if(!boxes.length||boxes.length!==Number(row.quantity))continue;
      row.unNos=[...new Set(boxes.flatMap(box=>[...box.uns]))];
      row.unNosFromDeclaration=true;
    }
  }
  function comparableContainers(rows,excludeGrade=false){
    return JSON.stringify(rows.map(row=>Object.entries(row)
      .filter(([key])=>!['thaiDgGrade','frGrade','unNosFromDeclaration'].includes(key)&&!(excludeGrade&&key==='cargoType'))
      .sort(([left],[right])=>left.localeCompare(right))));
  }
  function isolateGradeConflicts(issue){
    if(issue.path!=='containers')return [issue];
    try{
      const previous=JSON.parse(issue.previous),next=JSON.parse(issue.next);
      if(comparableContainers(previous,true)===comparableContainers(next,true))
        return previous.flatMap((row,i)=>row.cargoType===next[i].cargoType?[]:[{...issue,path:'containers.'+i+'.cargoType',previous:row.cargoType||'',next:next[i].cargoType||''}]);
    }catch{ /* Keep an unrecognized historical conflict for operator review. */ }
    return [issue];
  }
  function applyContainerDefaults(doc){
    linkDeclaredContainers(doc);
    const fallback=containerCargoFallback(doc);
    const frGrades=specialGradeByType(doc);
    if(doc.region==='TH'&&sectionEnabled(doc,'dg')&&doc.cargo.dg.length&&doc.conflicts.length)
      doc.conflicts=doc.conflicts.flatMap(isolateGradeConflicts);
    const {rows}=thaiDG.evaluate(doc);
    if(rows.length&&doc.conflicts.length)doc.conflicts=doc.conflicts.filter(issue=>{
      const box=/^containers\.(\d+)\.cargoType$/.exec(issue.path);
      if(box)return !rows[Number(box[1])]?.grade;
      if(issue.path==='cargo.subtype'&&rows.every(row=>row.grade))
        return ![issue.previous,issue.next].every(value=>cargoCategory(value)==='DG');
      return true;
    });
    doc.containers.forEach((row,i)=>{
      const evidence=doc.evidence[`containers.${i}.cargoType`];
      if(row.frGrade){
        if(row.cargoType===row.frGrade&&evidence?.at(-1)?.source!=='operator-edit')row.cargoType='';
        delete row.frGrade;
      }
      if(row.thaiDgGrade){
        if(row.cargoType===row.thaiDgGrade)row.cargoType='';
        delete row.thaiDgGrade;
      }
      if(rows[i]?.grade){
        row.cargoType=row.thaiDgGrade=rows[i].grade;
        return;
      }
      if(!evidence?.length&&(!row.cargoType||['DRY','REEFER','DG','SPECIAL'].includes(row.cargoType)))row.cargoType=fallback;
      if(!row.cargoType&&!evidence?.length&&frGrades.has(containerType(row.type)))row.cargoType=row.frGrade=frGrades.get(containerType(row.type));
    });
    return doc;
  }
  function removeContainer(doc,index){
    if(!Number.isInteger(index)||index<0||index>=doc.containers.length)return;
    doc.containers.splice(index,1);
    const reindex=path=>{
      const parts=/^containers\.(\d+)(\..+)?$/.exec(path);
      if(!parts||Number(parts[1])<index)return path;
      return Number(parts[1])===index?'':'containers.'+(Number(parts[1])-1)+(parts[2]||'');
    };
    doc.evidence=Object.fromEntries(Object.entries(doc.evidence).map(([path,rows])=>[reindex(path),rows]).filter(([path])=>path));
    doc.conflicts=doc.conflicts.map(issue=>({...issue,path:reindex(issue.path)})).filter(issue=>issue.path);
  }
  function applyCargoClassification(doc,{checkExplicit=false}={}) {
    const {cargo,containers}=doc;
    const settleWords=()=>{doc.conflicts=doc.conflicts.filter(issue=>issue.source!=='cargo-words'||cargo.type!=='DG'&&cargo.sections?.dg!==true);};
    settleWords();
    doc.conflicts=doc.conflicts.filter(issue=>issue.source!=='cargo-classification'||cargo.sections?.[issue.next.toLowerCase()]!==true);
    if(cargo.type&&!cargo.typeOrigin&&!checkExplicit)return applyContainerDefaults(doc);
    const declares=type=>cargoCategory(cargo.subtype)===type||containers.some((row,i)=>
      !row.thaiDgGrade&&cargoCategory(row.cargoType)===type&&(!['DRY','REEFER','DG','SPECIAL'].includes(row.cargoType)||doc.evidence[`containers.${i}.cargoType`]?.length));
    const dg=declares('DG')||cargo.dg.some(row=>{
      const imoClass=doc.region==='TH'?thaiDG.normalizeClass(row.imoClass):string(row.imoClass);
      return /^(?:UN\s*)?\d{4}$/i.test(string(row.unNo))||/^[1-9](?:\.\d)?[A-S]?$/i.test(imoClass);
    });
    const cold=cargo.reeferMode==='NOR'||declares('REEFER')||containers.some(row=>/^(?:20|40|45)(?:RF|HR|RH)$/i.test(row.type))||
      /^[+-]?\d+(?:\.\d+)?(?:\s*(?:°?\s*[CF]|℃|℉|度))?$/i.test(string(cargo.reefer.temperature));
    const special=(!cargo.type||cargo.typeOrigin||cargo.type==='SPECIAL')&&(declares('SPECIAL')||containers.some(row=>/^(?:20|40)FR$/i.test(row.type)));
    const detected=[...(dg?['DG']:[]),...(cold?['REEFER']:[]),...(special?['SPECIAL']:[])];
    if(!cargo.type||cargo.typeOrigin){
      cargo.type=detected[0]||'DRY';
      cargo.typeOrigin=detected.length?'detected':'default';
    }
    settleWords();
    doc.conflicts=doc.conflicts.filter(item=>item.source!=='cargo-classification');
    for(const type of detected){
      if(type!==cargo.type&&cargo.sections?.[type.toLowerCase()]!==true&&!doc.conflicts.some(item=>item.path==='cargo.type'&&item.next===type)){
        doc.conflicts.push({path:'cargo.type',previous:cargo.type,next:type,source:'cargo-classification'});
      }
    }
    return applyContainerDefaults(doc);
  }
  function containerCargoFallback(doc) {
    if(doc.cargo.type==='REEFER'&&doc.cargo.reeferMode==='NOR')return 'DRY';
    if(doc.region==='TH'&&sectionEnabled(doc,'dg')&&doc.cargo.dg?.some(row=>nonempty(row.imoClass)))return '';
    const subtype=resolveContainerCargoType(doc.cargo.subtype);
    const category=cargoCategory(doc.cargo.subtype,subtype);
    if(!doc.cargo.type)return '';
    if(subtype&&category===doc.cargo.type)return subtype.value;
    if(subtype&&!category&&!['SPECIAL','DG','REEFER'].includes(doc.cargo.type))return subtype.value;
    return ['DRY','REEFER'].includes(doc.cargo.type)?doc.cargo.type:'';
  }
  function setCargo(doc,value,meta) {
    const raw=string(value).toUpperCase();if(!raw)return;
    const choice=resolveContainerCargoType(raw),category=cargoCategory(raw,choice);
    const type=doc.cargo.reeferMode==='NOR'&&category==='DRY'?'REEFER':category;
    add(doc,'cargo.type',type,meta);add(doc,'cargo.subtype',raw,meta);
    if(!choice&&!type&&!/^(?:NON[- ]?(?:DG|HAZ(?:ARDOUS)?)|NOT DANGEROUS(?: GOODS)?|非危(?:险品|险货物|品)?)$/.test(raw))doc.notes.push('货物类型尚未匹配：'+raw);
  }
  function containerType(value) {
    const code=string(value).normalize('NFKC').toUpperCase();
    return Object.hasOwn(SITC_EQUIPMENT_ALIASES,code)?SITC_EQUIPMENT_ALIASES[code]:letterText.boxType(code)||code;
  }
  const boxUnit=/^(?:UNITS?|CONTAINERS?|CNTRS?|SETS?|BOX(?:ES)?|个|只|台)\.?$/i;
  function addContainer(doc,type,quantity,meta={}) {
    const count=letterText.readNumber(quantity);
    const item={type:containerType(type),quantity:count&&boxUnit.test(count.unit)?count.value:numeric(quantity),cargoType:''};
    if(!item.type&&!item.quantity)return;
    const index=doc.containers.length;doc.containers.push(item);
    addEvidence(doc,`containers.${index}.type`,meta.raw??type,meta);addEvidence(doc,`containers.${index}.quantity`,meta.raw??quantity,meta);
  }
  // Adds the containers of a text and returns what else it says, or null when it names none. Lines under the same label, or
  // under none, add up. A second label names the containers again: the same ones book nothing more, others need a person.
  function parseContainer(doc,value,meta,state,labelled=false) {
    const {rows,rest}=letterText.readBoxes(value,labelled),label=labelled?meta.label||'@':'';
    if(labelled)state.containerGroupStart=doc.containers.length;
    if(!rows.length)return labelled?rest:null;
    if(doc.containers.length&&label!==(state.boxLabel||'')&&(label||rows.length===doc.containers.length)){
      const list=items=>items.map(item=>item.quantity+'×'+item.type).sort().join(', ');
      const known=list(doc.containers),named=list(rows.map(row=>({...row,type:containerType(row.type)})));
      if(label||named===known){
        if(named!==known)doc.conflicts.push({path:'containers',previous:known,next:named,source:sanitizeText(meta.source||'message')});
        state.containerGroupStart=0;
        addEvidence(doc,'containers.0.type',meta.raw,meta);
        return rest;
      }
    }
    state.boxLabel||=label;
    state.containerGroupStart=doc.containers.length;
    for(const row of rows)addContainer(doc,row.type,row.quantity,meta);
    return rest;
  }
  function ensureDg(doc,index=0) {while(doc.cargo.dg.length<=index)doc.cargo.dg.push(emptyStrings(dgLabels));return index;}
  function dgPath(doc,key,state) {
    let index=state.dgIndex??0;
    if(key==='unNo'&&getPath(doc,`cargo.dg.${index}.unNo`))index++;
    if(key==='imoClass'&&getPath(doc,`cargo.dg.${index}.imoClass`)&&getPath(doc,`cargo.dg.${index}.unNo`))index++;
    state.dgIndex=ensureDg(doc,index);return `cargo.dg.${index}.${key}`;
  }
  const notApplicable=/^(?:N\/?A|N\.A\.?|NOT APPLICABLE|NIL|NONE|-*|\/|无|没有|不适用)$/i;
  const countsPackages=value=>{
    const unit=letterText.readNumber(value,true)?.unit;
    return !!unit&&!boxUnit.test(unit)&&(unit==='件'||!!packageUnit(unit));
  };
  // Returns the part of a container value that it could not read.
  function applyField(doc,path,value,meta,state,options) {
    if(path==='@vent')path=state.inDg?'dg.vent':'cargo.reefer.ventilation';
    if(path==='@quantity'&&state.inDg)path='dg.quantity';
    // Without dangerous goods in the letter, a quantity counts containers or packages.
    else if(path==='dg.quantity'&&!state.inDg&&(state.containerType||!state.dgLetter))path='@quantity';
    // A form for any cargo has these labels too. Blank or N/A, they do not start a dangerous goods row.
    if(path.startsWith('dg.')&&!state.inDg&&notApplicable.test(string(value)))return;
    if(path==='fields.etd') {add(doc,'fields.etdRaw',value,meta);const iso=dateValue(string(value),options.dateOrder||'AUTO',options.today);if(iso)add(doc,path,iso,meta);return;}
    if(path==='@cargo'){
      if(meta.boxCargo&&string(value)){
        const choice=resolveContainerCargoType(value);
        const raw=string(value).toUpperCase(),type=cargoCategory(raw,choice);
        if(type&&type!=='SPECIAL'&&!(type==='DRY'&&doc.cargo.reeferMode==='NOR'))add(doc,'cargo.type',type,meta);
        const field={value:choice?.value||raw,meta};
        if(state.containerGroupStart===undefined)(state.defaultBoxCargoFields||=[]).push(field);
        else{
          const start=state.containerGroupStart,end=Math.max(start+1,doc.containers.length);
          (state.boxCargoFields||=[]).push({start,end,...field});
        }
      }else setCargo(doc,value,meta);
      return;
    }
    if(path==='@reefer'){if(/^(?:Y(?:ES)?|是)$/i.test(string(value)))add(doc,'cargo.type','REEFER',meta);return;}
    if(path==='@container')return parseContainer(doc,value,meta,state,true);
    if(path==='@containerType'){
      state.fullBoxes=letterText.fits('@container',value);
      if(state.fullBoxes)return parseContainer(doc,value,meta,state,true);
      state.boxLabel||=meta.label||'@';
      state.containerGroupStart=doc.containers.length;state.containerType=value;state.containerMeta=meta;if(state.quantity){addContainer(doc,value,state.quantity,meta);state.containerType='';state.quantity='';}return;
    }
    if(path==='@quantity'){
      if(countsPackages(value)){state.counts.push({value,meta});return;}
      if(state.containerType){addContainer(doc,state.containerType,value,state.containerMeta||meta);state.containerType='';state.quantity='';return;}
      if(state.fullBoxes){
        // The type cell already said 1x40HC. A quantity beside it repeats the number or contradicts it.
        const rows=doc.containers.slice(state.containerGroupStart);
        if(rows.length===1)add(doc,`containers.${state.containerGroupStart}.quantity`,value,meta);
        else if(rows.reduce((sum,row)=>sum+Number(row.quantity),0)!==Number(value))return string(value);
        return;
      }
      state.quantity=value;state.quantityMeta=meta;return;
    }
    if(path==='@equalWeight'){addEvidence(doc,'fields.netWeightEqualsGross',value,meta);return;}
    if(path==='routing.hint'){
      const mode=/TRANSIT|TRANSFER|TRANSSHIP/i.test(value)||value==='中转'?'TRANSFER':/DIRECT/i.test(value)||value==='直达'?'DIRECT':value;
      add(doc,path,mode,meta);return;
    }
    if(path.startsWith('dg.')){
      state.inDg=true;path=dgPath(doc,path.slice(3),state);
      if(path.endsWith('.flashPoint')){
        const reading=thaiDG.readFlashPoint(value);
        if(reading?.unit){
          add(doc,path,reading.number,meta);
          add(doc,path+'Unit',reading.unit,meta);
          return;
        }
      }
    }
    else if(state.inDg&&['fields.packageType','fields.packageDesc','fields.grossWeight','fields.netWeight','fields.volume','fields.packages'].includes(path)) {
      const key=({'fields.volume':'size','fields.packages':'quantity'})[path]||path.split('.').at(-1);path=dgPath(doc,key,state);
    }
    if(path==='cargo.reefer.temperature'){
      const reading=letterText.readTemperature(value);
      if(reading){add(doc,path,reading.degrees,meta);if(reading.unit)add(doc,'cargo.reefer.temperatureDegree',reading.unit,meta);return;}
    }
    if((path==='cargo.reefer.ventilation'||path==='cargo.reefer.ventilationUnit')&&/^CLOSED$/i.test(value)) {add(doc,'cargo.reefer.ventilationMode','CLOSED',meta);if(path.endsWith('Unit'))add(doc,path,'CLOSED',meta);return;}
    add(doc,path,value,meta);
    if(path==='fields.remark'&&/DRAIN\s+HOLE\s+CLOSED/i.test(value)&&!doc.cargo.reefer.drainHole)add(doc,'cargo.reefer.drainHole','CLOSED',meta);
  }
  // The material speaks of dangerous goods and the cargo is set to something else: a person decides.
  function askDangerous(doc,raw){
    if(doc.cargo.type==='DG'||doc.cargo.sections.dg===true||doc.conflicts.some(item=>item.path==='cargo.type'&&item.next==='DG'))return;
    doc.conflicts.push({path:'cargo.type',previous:doc.cargo.type,next:'DG',source:'cargo-words',raw});
  }
  function finish(doc,state,options) {
    if(state.containerType||state.quantity)addContainer(doc,state.containerType||'',state.quantity||'',state.containerMeta||{});
    for(const {start,end,value,meta} of state.boxCargoFields||[]){
      for(let i=start;i<end&&i<doc.containers.length;i++)add(doc,`containers.${i}.cargoType`,value,meta);
    }
    for(const [i,item] of doc.containers.entries()){
      if(item.cargoType)continue;
      if(state.defaultBoxCargoFields)
        for(const field of state.defaultBoxCargoFields)add(doc,`containers.${i}.cargoType`,field.value,field.meta);
    }
    applyFieldDefaults(applyCargoClassification(doc,options));
    if(state.danger)askDangerous(doc,state.danger);
    chooseReadings(doc);
    return checkBoxWeight(doc);
  }
  // Everything in the evidence except the plain copy of the letter, its unused lines and the words to remind of.
  const isFieldEvidence=path=>path!=='raw'&&path!=='unused'&&!path.startsWith('words.');
  const partyFields=new Set(['actualShipper','bookingParty','shipper','consignee','notify','shippingMark'].map(key=>'fields.'+key));
  const cargoTextFields=new Set(['fields.commodity','fields.commodityName','fields.packageDesc','fields.remark','fields.priceRemark','cargo.reefer.equipmentRequirements','@cargo','@container','@containerType']);
  // One record per line of a letter: the text in which cargo words are looked for, and whether the form took all of it.
  function letterRow(raw,meta,path,value,rest){
    const boxes=path==='@container'||path==='@containerType',names=partyFields.has(path);
    return {raw,meta,boxes,names,text:!path||names||cargoTextFields.has(path)?value:'',rest,unused:letterText.says(rest||'')};
  }
  function addDangerousGoods(doc,{unNo,imoClass,packageGroup},meta){
    const rows=doc.cargo.dg;
    let index=rows.findIndex(row=>unNo&&row.unNo===unNo);
    if(index<0)index=rows.findIndex(row=>!row.unNo&&(!row.imoClass||!imoClass||row.imoClass===imoClass));
    if(index<0)index=rows.length;
    ensureDg(doc,index);
    for(const [key,value] of Object.entries({unNo,imoClass,packageGroup}))if(value&&!rows[index][key])add(doc,`cargo.dg.${index}.${key}`,value,meta);
  }
  // What the letter says about its cargo outside the fields for it: PAINT UN1263 as goods description, SOC beside the container,
  // FROZEN in a remark. A UN number makes a dangerous goods row. Mere words put a question to the person who books.
  function readCargoWords(doc,rows,state){
    let sure='',hint='',denied=false;
    for(const {text,meta,boxes,names} of rows)for(const line of string(text).split('\n')){
      if(!line.trim())continue;
      const danger=letterText.readDangerous(line),quote=found=>letterText.excerpt(line,found);
      const mentions=part=>{const words=letterText.readDangerous(part);return !!(words.uns.length||words.imoClass||words.mentioned);};
      if(names){if(danger.uns.length)sure||=quote(mentions);continue;}
      denied||=danger.denied;
      if(danger.uns.length&&danger.denied)sure||=quote(mentions);
      else for(const goods of danger.uns)addDangerousGoods(doc,goods,meta);
      if(boxes&&danger.mentioned){
        add(doc,'cargo.type','DG',meta);
        if(danger.imoClass&&!danger.uns.length)addDangerousGoods(doc,danger,meta);
      }else if(danger.declared)sure||=quote(mentions);
      else if(!danger.uns.length&&(danger.mentioned||danger.imoClass))hint||=quote(mentions);
      const equipment=letterText.readEquipment(line,boxes);
      for(const key of ['soc','hanging'])if(equipment[key]&&typeof doc.cargo.sections[key]!=='boolean'){
        doc.cargo.sections[key]=true;addEvidence(doc,'cargo.sections.'+key,meta.raw,meta);
      }
      for(const key of ['oversize','cold'])if(equipment[key])
        addEvidence(doc,'words.'+key,quote(part=>letterText.readEquipment(part)[key]),meta);
    }
    state.danger=sure||(denied?'':hint);
  }
  const measuredField=unit=>/^(?:M?TS?|TONS?|TONNES?|吨)$/i.test(unit)||cargoNumberUnits.grossWeight.test(unit)?'fields.grossWeight'
    :cargoNumberUnits.volume.test(unit)?'fields.volume':unit==='件'||packageUnit(unit)?'fields.packages':'';
  // The figure and the unit of a line such as "Package Count: 500 CTNS".
  function packageCount(raw){
    const text=string(raw).normalize('NFKC'),pair=text.match(/^([^:=]+)[:=]\s*(.*)$/);
    return letterText.readNumber(pair&&['fields.packages','@quantity','dg.quantity'].includes(labelledField(pair[1],pair[2]))?pair[2]:text,true);
  }
  // rows: {raw, meta} and, where only a part of the line was not understood, that part as rest
  function noteUnused(doc,rows){
    for(const {raw,meta} of letterText.unusedLines(rows))addEvidence(doc,'unused',raw,meta);
    return doc;
  }
  // Reads what needs the whole letter, then lists what no field took.
  function finishLetter(doc,rows,state,options){
    const unread=meta=>{for(const row of rows)if(row.meta===meta)Object.assign(row,{unused:true,rest:row.raw});};
    // Several lines of packages and weights are a packing list. Only its total counts.
    const totals=state.measures.filter(row=>row.total),[line]=totals.length?totals:state.measures;
    const single=(totals.length||state.measures.length)===1&&line.parts.every(part=>measuredField(part.unit));
    for(const row of state.measures)if(!row.kept&&(row!==line||!single))unread(row.meta);
    if(single)for(const {text,unit} of line.parts)add(doc,measuredField(unit),text,{...line.meta,raw:text});
    // "Quantity" can count the containers, the packages or the pieces in them. A figure under a clearer label comes first.
    if(state.quantity&&!state.containerType&&doc.containers.length){
      if(Number(state.quantity)!==doc.containers.reduce((sum,row)=>sum+Number(row.quantity),0))state.counts.push({value:state.quantity,meta:state.quantityMeta});
      state.quantity='';
    }
    for(const {value,meta} of state.counts){
      if(!nonempty(doc.fields.packages))add(doc,'fields.packages',value,meta);
      else if(canonical('fields.packages',value)!==doc.fields.packages)unread(meta);
    }
    // 500 CTNS names the packaging as well, unless the letter names it itself.
    if(!nonempty(doc.fields.packageType))for(const {raw,source,locator} of doc.evidence['fields.packages']||[]){
      const unit=packageCount(raw)?.unit,packaging=unit&&packageUnit(unit);
      if(packaging)add(doc,'fields.packageType',packaging.value,{raw,source,locator});
    }
    readCargoWords(doc,rows,state);
    return noteUnused(finish(doc,state,options),rows);
  }
  // The fields of one line. A row copied from a sheet holds several, with tabs between the labels and the values.
  function lineParts(line){
    const cells=line.split(/\t| {3,}/).map(string).filter(Boolean),parts=[];
    const isLabel=(text,next)=>{
      const [name,...value]=text.split(/[:：=＝]/);
      return !!labelledField(name,value.join(' ').trim()||next||'');
    };
    for(const [i,cell] of cells.entries()){
      const plain=cell.replace(/^(?:\d{1,2}[.)、]|[-*•·●◆▪►>]+)\s*/,''),text=!isLabel(cell,cells[i+1])&&isLabel(plain,cells[i+1])?plain:cell;
      if(!parts.length||isLabel(text,cells[i+1])){parts.push(text);continue;}
      const last=parts.pop(),value=text.replace(/^[:：=＝]\s*/,'');
      parts.push(last+(/[:：=＝]$/.test(last)?' ':value!==text||labelledField(last,value)?': ':' ')+value);
    }
    return parts.length?parts:[''];
  }
  const newState=dgLetter=>({dgLetter,counts:[],measures:[]});
  function parseText(text,options={}) {
    const doc=emptyDocument(options.region||'TH');doc.raw=sanitizeText(text);
    const source=options.source||'message';let block=null,equipmentScope=null;
    const lines=doc.raw.split('\n'),read=[];
    const state=newState(lines.some(line=>['dg.unNo','dg.imoClass'].includes(fieldFor(line.split(/[:：=＝]/,1)[0]))||/\bUN\s*\d{4}\b/i.test(line)));
    const norLine=lines.findIndex(line=>norDeclaration(line));
    if(norLine>=0){
      add(doc,'cargo.reeferMode','NOR',{raw:lines[norLine],source,locator:`line ${norLine+1}`});
      const operatingLine=lines.findIndex(line=>/\bOPERATING\s+REEFER\b|带电冷柜|运行制冷/i.test(
        line.replace(/\bnon[\s-]+operating[\s-]+reefer\b/gi,'')));
      if(operatingLine>=0)add(doc,'cargo.reeferMode','OPERATING',{raw:lines[operatingLine],source,locator:`line ${operatingLine+1}`});
    }
    for(let i=0;i<lines.length;i++)for(const raw of lineParts(lines[i])) {
      if(!raw){block=null;equipmentScope=null;continue;}
      const meta={raw,source,locator:`line ${i+1}`,exact:options.exact?.[i]};
      const note=(path,value='',rest='')=>{read.push(letterRow(raw,meta,path,value,rest));};
      const header=equipmentHeading(raw);
      if(header){
        equipmentScope=header;state.inDg=false;block=null;
        doc.cargo.sections[header.name]=true;
        if(!doc.cargo.type&&['reefer','special'].includes(header.name))setCargo(doc,header.name,meta);
        note('heading');continue;
      }
      if(/^(?:危险品(?:信息|明细|资料)|DG\s+Details?|Dangerous Goods (?:Info(?:rmation)?|Details?))\s*[:：]?(?:\s*)$/i.test(raw)){
        state.inDg=true;block=null;note('heading');continue;
      }
      if(/^(?:[\d.\s]+)?(?:Transshipment|Transhipment|Transit)(?:\s+(?:case|booking|shipment))?\s*[:：]?$/i.test(raw)) {add(doc,'routing.hint','TRANSFER',meta);block=null;note('heading');continue;}
      const declaration=raw.split(/[,，。；;]/,1)[0].replace(/^(?:这是|(?:本票|这票|这批)(?:货物|货)?\s*(?:是|为|用)?)\s*/,'').trim();
      const declaredType=cargoCategory(declaration);
      if(!/[?？]/.test(raw)&&(declaredType||/^UN\s*\d{4}(?!\d)/i.test(raw))){
        if(declaredType)setCargo(doc,declaration,meta);
        const un=raw.match(/(?:^|[\s,，;；])UN\s*(\d{4})(?!\d)/i);
        if(un)applyField(doc,'dg.unNo',un[1],meta,state,options);
        const imo=raw.match(/(?:^|[\s,，;；])([1-9](?:\.\d)?[A-Z]?)\s*类(?:$|[\s,，。;；])/i)||
          raw.match(/(?:^|[\s,，;；])(?:IMO\s*|IMDG\s*)?CLASS\s*[:=：＝]?\s*([1-9](?:\.\d)?[A-Z]?)(?=$|[\s,，。;；])/i);
        if(imo)applyField(doc,'dg.imoClass',imo[1],meta,state,options);
        if(declaredType||un||imo){
          const rest=declaredType?raw.slice(raw.indexOf(declaration)+declaration.length):raw;
          const boxes=parseContainer(doc,raw,meta,state);
          note(boxes===null?'':'@container',raw,letterText.readBoxes(rest).rest);
          block=null;continue;
        }
      }
      const pair=raw.match(/^([^:：]{1,120})\s*[:：]\s*(.*)$/)||raw.match(/^([^=＝]{1,120})\s*[=＝]\s*(.*)$/)||
        raw.match(/^(CLASS|IMO CLASS|IMDG CLASS)\s+([1-9](?:\.\d)?[A-Z]?)$/i),path=pair&&labelledField(pair[1],pair[2]);
      if(pair&&equipmentLine(doc,pair[1].trim(),pair[2].trim(),meta,state)){block=null;equipmentScope=null;note('equipment');continue;}
      if(pair&&equipmentScope){
        const prefix={soc:'SOC',hanging:'挂衣箱',special:'特种箱',reefer:'冷箱'}[equipmentScope.name];
        if(equipmentLine(doc,prefix+' '+equipmentScope.index+' '+pair[1].trim(),pair[2].trim(),meta,state)){block=null;note('equipment');continue;}
        equipmentScope=null;
      }
      const party=block&&partyFields.has(block),measures=!path&&letterText.readMeasures(raw);
      if(path) {
        meta.label=norm(pair[1]);
        if(path==='@cargo'&&meta.label==='货类')meta.boxCargo=true;
        note(path,pair[2],applyField(doc,path,pair[2],meta,state,options));
        block=['fields.shipper','fields.consignee','fields.notify','fields.remark','fields.priceRemark','cargo.reefer.equipmentRequirements'].includes(path)?path:null;
        continue;
      }
      const boxes=parseContainer(doc,raw,meta,state);
      if(boxes!==null){note('@container',raw,boxes);block=null;continue;}
      // The freight term, or packages with weight and volume, on a line of their own. In a remark the line stays there too.
      const freight=!/^[A-Z]{2}$/i.test(raw)&&letterText.payTerm(raw),remark=block&&!party;
      if(freight)add(doc,'fields.payType',raw,meta);
      if(measures)state.measures.push({...measures,meta,kept:remark});
      if((freight||measures)&&!remark){block=null;note('totals');continue;}
      if(block) {
        // Unknown address/ATTN labels belong to the party block, not to a new role.
        if(/^[A-Z][A-Z\s]*CASE\b|^(?:DRY|REEFER|TRANSSHIPMENT|DG)\s*$/i.test(raw)){block=null;note('',raw,raw);continue;}
        const prev=getPath(doc,block)||'';setPath(doc,block,prev+(prev?'\n':'')+raw);addEvidence(doc,block,raw,meta);
        note(block,raw);
      }else note('',raw,raw);
    }
    finishLetter(doc,read,state,{checkExplicit:true});
    if(norLine>=0&&doc.containers.length>1){
      const scopedRows=doc.containers.map((_,index)=>doc.evidence[`containers.${index}.type`]?.some(item=>norDeclaration(item.raw)));
      if(scopedRows.some(Boolean)&&scopedRows.some(scoped=>!scoped)&&!doc.conflicts.some(item=>item.path==='cargo.reeferMode')){
        const rows=scopedRows.flatMap((scoped,index)=>scoped?[index+1]:[]);
        doc.conflicts.push({path:'cargo.reeferMode',previous:'NOR',next:'OPERATING',source:'仅部分箱行注明冻代干 NOR ('+rows.join(', ')+')'});
      }
    }
    return doc;
  }
  function position(ref) {
    const m=string(ref).toUpperCase().match(/^([A-Z]+)([1-9]\d*)$/);if(!m)throw Error('无效单元格坐标：'+ref);
    let col=0;for(const c of m[1])col=col*26+c.charCodeAt(0)-64;return {row:Number(m[2]),col};
  }
  function instruction(value) {return /^(?:Fill |With |For DG |Enter |Select |Leave blank|One line|\* required|Note:|Shipping Mode:|[IVX]+\.|[ABC]\.\s)/i.test(string(value));}
  const voyageLabels=new Set(['Voyage','Voyage No.','Voyage Number','Voy.','Voy. No.','航次','航次号','航次编号'].map(norm));
  function isVoyageNumber(value){
    return /^(?=.*\d)[A-Z0-9]+(?:[-.][A-Z0-9]+)*$/i.test(value)&&value.length<=16;
  }
  function vesselCellText(value){
    const name=string(value).normalize('NFKC').replace(/\s+/g,' ');
    return /[\p{L}]/u.test(name)&&!/[,;:：]|^(?:example\b|e\.g\.|sample\b|示例|填写)/i.test(name)&&
      !instruction(name)&&!fieldFor(name)&&!voyageLabels.has(norm(name))?name:'';
  }
  function completeVesselVoyage(value){
    const name=vesselCellText(value),match=/^(.+?)(?:\s*\/\s*|\s+)([^ /]+)$/.exec(name);
    return match&&vesselCellText(match[1])&&isVoyageNumber(match[2])?match[1].trim()+' '+match[2]:'';
  }
  function hasTransferPlaceholder(value){
    return /(?:^|[^a-z0-9])T\s*\/\s*S(?![a-z])/i.test(string(value).normalize('NFKC'));
  }
  function isTransferSailing(value){
    const match=/^(.+?)\s+(\S+)$/.exec(string(value).normalize('NFKC').trim());
    if(!match||hasTransferPlaceholder(value)||!isVoyageNumber(match[2])||!/\p{L}/u.test(match[1]))return false;
    // A feeder service can have a real ship. Only the name itself is checked.
    return !['FEEDER','TS','TBA','TBD','TBN','NA','UNKNOWN','待定','支线'].includes(norm(match[1]));
  }
  // T/S is a service designation, never a vessel name. Only a verified
  // feeder at the end of a domestic connection can use it.
  function isDomesticFeederRow(legs,index){
    if(!Array.isArray(legs)||index<1||index!==legs.length-1)return false;
    const leg=legs[index],previous=legs[index-1];
    return !!(previous&&leg?.feeder===true&&leg.vessel==='T/S'&&typeof leg.carrier==='string'&&
      leg.carrier.trim()&&!hasTransferPlaceholder(leg.carrier)&&norm(leg.carrier)!=='FEEDER'&&
      /^CN[A-Z0-9]{3}$/.test(leg.from)&&/^CN[A-Z0-9]{3}$/.test(leg.to)&&
      leg.from!==leg.to&&previous.to===leg.from);
  }
  function isDomesticFeeder(legs,index){
    if(!isDomesticFeederRow(legs,index))return false;
    const leg=legs[index],previous=legs[index-1];
    if(![previous.eta,leg.etd,leg.eta].every(validDate)||leg.etd>leg.eta||previous.eta>leg.etd)return false;
    if([previous.etaTime,leg.etdTime,leg.etaTime].some(t=>t&&!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(t)))return false;
    if(leg.etd===leg.eta&&leg.etdTime&&leg.etaTime&&leg.etdTime>=leg.etaTime)return false;
    return previous.eta<leg.etd||!!(previous.etaTime&&leg.etdTime&&previous.etaTime<leg.etdTime);
  }
  // The date on the original Batam–Shanghai booking can survive a change
  // of POD to Xiamen. This identifies the date, not proof of a corrected POD.
  // The portal must separately verify the original form and its read-only field.
  function matchesFirstLegPodEta(route,page){
    const legs=page?.transferLegs;
    if(!Array.isArray(legs)||legs.length!==3||!legs.every(Boolean)||
       route?.mode!=='DIRECT'||route.polCode!=='IDBAT'||route.podCode!=='CNSHA'||route.delCode!=='CNSHA'||
       !page.transfer||page.pol!=='IDBAT'||page.pod!=='CNXMN'||page.del!=='CNFOC')return false;
    const [first,second,last]=legs;
    const day=stamp=>string(stamp).slice(0,10);
    return first.from==='IDBAT'&&first.to==='CNSHA'&&second.from==='CNSHA'&&second.to==='CNXMN'&&
      last.from==='CNXMN'&&last.to==='CNFOC'&&[first,second].every(leg=>!leg.feeder&&isTransferSailing(leg.vessel))&&
      (last.feeder?isDomesticFeeder(legs,2):isTransferSailing(last.vessel))&&
      norm(page.vessel)===norm(first.vessel)&&norm(route.vessel)===norm(first.vessel)&&
      day(page.etd)===first.etd&&route.etd===first.etd&&
      validDate(first.eta)&&validDate(second.eta)&&first.eta<second.eta&&
      day(route.podEta||route.eta)===first.eta&&day(page.podEta)===first.eta&&
      (!page.eta||day(page.eta)===last.eta);
  }
  function firstLegArrivalNotice(page){
    return 'SITC 表头仍为抵沪日 '+page.transferLegs[0].eta+'，抵厦日应为 '+page.transferLegs[1].eta+'。已暂停提交。表头更新后点「复核表头日期」，通过后才能提交。';
  }
  // Legs of an open transfer out of Indonesia, only when every leg is a real
  // sailing and they still run from the header's POL to its DEL on its vessel.
  function indonesianItinerary(page){
    const legs=page?.transferLegs,same=(a,b)=>!!a&&norm(a)===norm(b);
    if(!page?.transfer||!/^ID[A-Z0-9]{3}$/i.test(string(page.pol))||!Array.isArray(legs)||legs.length<2)return null;
    const connected=legs.every((leg,i)=>leg&&!leg.feeder&&isTransferSailing(leg.vessel)&&
      validDate(leg.etd)&&validDate(leg.eta)&&leg.etd<=leg.eta&&
      (!i||same(legs[i-1].to,leg.from)&&legs[i-1].eta<=leg.etd));
    return connected&&same(legs[0].from,page.pol)&&same(legs.at(-1).to,page.del)&&
      same(legs[0].vessel,page.vessel)&&legs[0].etd===string(page.etd).slice(0,10)?legs:null;
  }
  // SITC can move the header POD to another leg's port while the form is open.
  // Return that leg only when both ports belong to the same itinerary.
  function movedDischarge(route,page){
    const legs=route?.mode==='TRANSFER'?indonesianItinerary(page):null;
    const arrival=code=>legs?.find(leg=>norm(leg.to)===norm(code));
    return norm(route?.podCode)!==norm(page?.pod)&&arrival(route?.podCode)&&arrival(page.pod)||null;
  }
  // After that move POD ETA can still be the first arrival. The legs hold the
  // real dates, so this one difference is reported and does not stop a booking.
  function keepsFirstArrival(page){
    const legs=indonesianItinerary(page),day=stamp=>string(stamp).slice(0,10);
    if(!legs||norm(page.pod)!==norm(page.del))return false;
    const first=legs[0].eta,last=legs.at(-1).eta;
    return first<last&&day(page.podEta)===first&&(!page.eta||[first,last].includes(day(page.eta)));
  }
  function headerArrivalNotice(page){
    const legs=page.transferLegs,first=legs[0],last=legs.at(-1);
    return `SITC 表头抵港日显示 ${first.eta}，是首程抵 ${first.to} 的日期。第 ${legs.length} 程抵 ${last.to} 为 ${last.eta}，本票按航段日期继续。`;
  }
  // Date-only rule for the third leg. The first two sailings have already
  // been read back from SITC. Never replace a time returned by the carrier.
  function estimateXiamenFeederDates(legs){
    if(!isDomesticFeederRow(legs,2))return null;
    const [first,second,branch]=legs;
    if(branch.from!=='CNXMN'||branch.to!=='CNFOC'||branch.etd||branch.eta||
       !isTransferSailing(first?.vessel)||!isTransferSailing(second.vessel)||
       first.to!==second.from||!validDate(second.eta))return null;
    const date=new Date(second.eta+'T00:00:00Z');
    const advance=days=>{
      date.setUTCDate(date.getUTCDate()+days);
      return date.toISOString().slice(0,10);
    };
    const etd=advance(1),eta=advance(3);
    return validDate(etd)&&validDate(eta)?{etd,eta}:null;
  }
  function importVesselCell(doc,cell,at,rightOf,source,used){
    const inline=/^([^:：=＝]+)\s*[:：=＝]\s*(.+)$/.exec(cell.value);
    if(inline&&fieldFor(inline[1])==='fields.vessel'){
      const name=vesselCellText(inline[2]);
      used.add(cell);
      if(name)add(doc,'fields.vessel',completeVesselVoyage(name)||name,{raw:inline[2],source,locator:cell.locator||cell.ref});
      return true;
    }
    if(fieldFor(cell.value)!=='fields.vessel')return false;
    used.add(cell);
    const {row,col}=cell,nextCol=rightOf(cell),right=at(row,nextCol),below=at(row+1,col),afterRight=at(row,nextCol+1);
    const valueAfter=label=>label&&at(label.row,rightOf(label));
    // Only adjoining header columns or explicitly labelled pairs in the same or next row.
    const pairs=[[right,below,at(row+1,nextCol)],[afterRight,right,valueAfter(afterRight)],[below,right,valueAfter(below)]];
    let matched=false;
    for(const [header,nameCell,voyageCell] of pairs){
      if(!voyageLabels.has(norm(header?.value)))continue;
      const name=vesselCellText(nameCell?.value),voyage=string(voyageCell?.value).normalize('NFKC');
      if(!name||!isVoyageNumber(voyage))continue;
      for(const taken of [header,nameCell,voyageCell])used.add(taken);
      const complete=completeVesselVoyage(name),embedded=complete.split(' ').at(-1);
      const sameVoyage=embedded.toUpperCase()===voyage.toUpperCase();
      const otherVoyage=!sameVoyage&&embedded&&(/\d{3,}[A-Z]$/i.test(embedded)||/\/\s*\S+$/.test(name));
      if(otherVoyage)add(doc,'fields.vessel',complete,{raw:nameCell.value,source,locator:nameCell.locator||nameCell.ref});
      const ship=otherVoyage?complete.slice(0,-embedded.length-1):name;
      const value=sameVoyage?complete:ship+' '+voyage;
      add(doc,'fields.vessel',value,{raw:value,source,locator:(nameCell.locator||nameCell.ref)+' + '+voyageCell.ref});
      matched=true;
    }
    if(matched)return true;
    const nameCell=voyageLabels.has(norm(right?.value))?below:right;
    const name=vesselCellText(nameCell?.value),vertical=!right&&completeVesselVoyage(below?.value);
    if(name||vertical){
      const found=name?nameCell:below,value=name?completeVesselVoyage(name)||name:vertical;
      add(doc,'fields.vessel',value,{raw:found.value,source,locator:found.locator||found.ref});
      used.add(found);
    }
    return true;
  }
  // The cells that no field took, a label together with the text beside it.
  function unusedCells(positioned,used,source){
    const template=positioned.some(cell=>/^[IVX]+\.\s/.test(cell.value)),dgForm=positioned.some(cell=>['dg.unNo','dg.imoClass'].includes(fieldFor(cell.value)));
    const groups=[];
    for(const [i,cell] of positioned.entries()){
      if(used.has(cell)||template&&(instruction(cell.value)||/^[IVX]+\.\s/.test(cell.value)))continue;
      const previous=positioned[i-1],group=groups.at(-1);
      if(group?.at(-1)===previous&&previous?.row===cell.row)group.push(cell);
      else groups.push([cell]);
    }
    return groups.map(group=>{
      const place=group.length===2?group[1]:group[0],[label,...values]=group.map(cell=>cell.value);
      const raw=[values.length===1?label.replace(/\s*[:：]$/,'')+': '+values[0]:label,...(values.length>1?values:[])].join(' | ');
      const row=letterRow(raw,{raw,source:place.source||source,locator:place.locator||place.ref},'',raw,raw);
      // Beside the blank fields of a dangerous goods form, DANGEROUS GOODS is a heading.
      return {...row,alone:!values.length,text:!values.length&&dgForm&&label.length<40?'':raw};
    });
  }
  function parseCells(cells,options={}) {
    const doc=emptyDocument(options.region||'TH');
    const positioned=cells.map(c=>({...c,value:sanitizeText(c.value),...position(c.ref)})).filter(c=>c.value).sort((a,b)=>a.row-b.row||a.col-b.col);
    doc.raw=sanitizeText(positioned.map(c=>`${c.ref}: ${c.value}`).join('\n'));
    const byPosition=new Map(positioned.map(c=>[`${c.row}:${c.col}`,c]));
    const at=(row,col)=>byPosition.get(`${row}:${col}`),mergedRight=new Map();
    for(const ref of options.worksheetMerges||[]){
      const range=/^([A-Z]{1,3}[1-9]\d{0,6}):([A-Z]{1,3}[1-9]\d{0,6})$/.exec(ref);
      if(!range)continue;
      const start=position(range[1]),end=position(range[2]);
      if(start.row===end.row&&start.col<end.col)mergedRight.set(range[1],end.col+1);
    }
    const rightOf=cell=>mergedRight.get(cell.ref)||cell.col+1;
    const dgSection=positioned.find(c=>/^[IVX]+\.\s*Dangerous Goods Info/i.test(c.value));
    let dgStarted=false,containerHeader=null;
    const used=new Set(),read=[],state=newState(positioned.some(cell=>['dg.unNo','dg.imoClass'].includes(fieldFor(cell.value))));
    for(const cell of positioned) {
      const meta={raw:cell.value,source:cell.source||options.source||'excel',locator:cell.locator||cell.ref};
      if(importVesselCell(doc,cell,at,rightOf,meta.source,used))continue;
      const adjacent=byPosition.get(`${cell.row}:${cell.col+1}`);
      if(adjacent&&!fieldFor(adjacent.value)&&equipmentLine(doc,cell.value,adjacent.value,{...meta,raw:adjacent.value,locator:adjacent.ref,exact:adjacent.exact},state)){used.add(cell);used.add(adjacent);continue;}
      if(dgSection&&cell.row>=dgSection.row){state.inDg=true;dgStarted=true;}
      if(dgStarted&&/^[IVX]+\.\s*(?:Price )?Remarks/i.test(cell.value))state.inDg=false;
      if(/PP collect/i.test(cell.value)&&/PPD prepaid/i.test(cell.value))doc.notes.push('template-payment: PPD prepaid / PP collect 说明相互冲突，按实际付款字典核对。');
      const section=cell.value.match(/^[IVX]+\.\s*(Shipper Info|Consignee Info|Notify Party Info|Remarks|Price Remarks)/i);
      if(section) {
        const target=/Shipper/i.test(section[1])?'shipper':/Consignee/i.test(section[1])?'consignee':/Notify/i.test(section[1])?'notify':/Price/i.test(section[1])?'priceRemark':'remark';
        const after=positioned.find(c=>c.col===cell.col&&c.row>cell.row&&c.row<=cell.row+4&&!instruction(c.value)&&norm(c.value)!=='SAMEASCONSIGNEE'&&!fieldFor(c.value));
        if(after){
          const place={...meta,raw:after.value,locator:after.ref};
          add(doc,'fields.'+target,after.value,place);
          used.add(after);read.push(letterRow(after.value,place,'fields.'+target,after.value));
        }
        continue;
      }
      if(norm(cell.value)==='SAMEASCONSIGNEE') {
        const val=byPosition.get(`${cell.row}:${cell.col+1}`);used.add(cell);if(val)used.add(val);if(val&&/^Y(?:ES)?$/i.test(val.value))add(doc,'fields.notify',doc.fields.consignee,{...meta,raw:'Same as Consignee: '+val.value});continue;
      }
      const beside=column=>at(cell.row,column)?.value;
      const field=labelledField(cell.value,beside(cell.col+1)||'');
      if(!field||used.has(cell))continue;
      used.add(cell);
      const next=at(cell.row,['fields.pol','fields.pod','routing.providedPOT'].includes(field)?rightOf(cell):cell.col+1);
      // The DG template has headers and one or more value rows rather than adjacent pairs.
      if(field==='@containerType'&&(!next||fieldFor(next.value))) {
        const headers=positioned.filter(c=>c.row===cell.row),qty=headers.find(c=>fieldFor(c.value)==='@quantity'),cargo=headers.find(c=>fieldFor(c.value)==='@cargo');
        if(qty) {
          containerHeader={row:cell.row,typeCol:cell.col,quantityCol:qty.col,cargoCol:cargo&&cargo.col};
          for(const value of positioned.filter(c=>c.col===cell.col&&c.row>cell.row&&c.row<=cell.row+5&&(letterText.boxType(c.value)||/^\d{2}[A-Z0-9]{2,3}$/i.test(c.value)))) {
            const quantity=byPosition.get(`${value.row}:${qty.col}`),cargoValue=cargo&&byPosition.get(`${value.row}:${cargo.col}`);
            for(const taken of [value,quantity,cargoValue])if(taken)used.add(taken);
            addContainer(doc,value.value,quantity?quantity.value:'',{...meta,raw:value.value,locator:value.ref});
            if(cargoValue){
              const cargoType=resolveContainerCargoType(cargoValue.value)?.value||
                (cargoCategory(cargoValue.value)||cargoValue.value.toUpperCase());
              add(doc,`containers.${doc.containers.length-1}.cargoType`,cargoType,{...meta,raw:cargoValue.value,locator:cargoValue.ref});
            }
          }
        }
        continue;
      }
      if(containerHeader&&cell.row===containerHeader.row&&['@quantity','@cargo'].includes(field))continue;
      const value=next&&!fieldFor(next.value)&&!instruction(next.value)?next.value:'';
      if(value)used.add(next);
      const label=norm(cell.value),place={...meta,raw:value,exact:next?.exact,label,boxCargo:label==='货类',locator:next?`${cell.ref} → ${next.ref}`:cell.ref};
      read.push(letterRow(cell.value.replace(/\s*[:：]$/,'')+': '+value,place,field,value,applyField(doc,field,value,place,state,options)));
    }
    return finishLetter(doc,[...read,...unusedCells(positioned,used,options.source||'excel')],state,{checkExplicit:true});
  }
  function mergeDocument(oldDoc,newDoc,{overwriteFields=[]}={}) {
    const result=cleanObject(clone(oldDoc)),incoming=cleanObject(newDoc),overwrites=new Set(overwriteFields);
    const mergeValue=(path,value)=>{
      if(!nonempty(value))return;
      const previous=getPath(result,path);
      if(overwrites.has(path)) {setPath(result,path,value);result.conflicts=result.conflicts.filter(x=>x.path!==path);}
      else if(!nonempty(previous))setPath(result,path,value);
      else if(previous!==value)result.conflicts.push({path,previous,next:value,source:incoming.evidence?.[path]?.[0]?.source||'supplement'});
    };
    settleNumbers(result,incoming);
    for(const [key,value] of Object.entries(incoming.fields||{})){
      if(incoming.defaultedFields?.[key]||!nonempty(value))continue;
      const derivedName=['commodityName','packageDesc'].includes(key)&&result.defaultedFields?.[key];
      if(derivedName||result.defaultedFields?.[key]&&result.fields[key]===standardFields[key]){
        result.fields[key]=value;
        delete result.defaultedFields[key];
        if(derivedName)delete result.evidence['fields.'+key];
      }else mergeValue('fields.'+key,value);
    }
    mergeValue('cargo.reeferMode',incoming.cargo?.reeferMode);
    const incomingType=incoming.cargo?.type;
    if(incomingType&&!incoming.cargo.typeOrigin) {
      if(result.cargo.typeOrigin){
        result.cargo.type=incomingType;
        delete result.cargo.typeOrigin;
      }else mergeValue('cargo.type',incomingType);
    }
    mergeValue('cargo.subtype',incoming.cargo?.subtype);
    for(const [key,value] of Object.entries(incoming.cargo?.reefer||{}))mergeValue('cargo.reefer.'+key,value);
    for(const [key,value] of Object.entries(incoming.cargo?.sections||{}))mergeValue('cargo.sections.'+key,value);
    for(const section of ['soc','hanging','extraReefers']){
      const rows=incoming.cargo?.[section]||[],path='cargo.'+section;
      if(rows.length&&overwrites.has(path))setPath(result,path,clone(rows));
      else for(const [index,row] of rows.entries())for(const [key,value] of Object.entries(row))mergeValue(path+'.'+index+'.'+key,value);
    }
    for(const [key,value] of Object.entries(incoming.routing||{}))mergeValue('routing.'+key,value);
    if(incoming.containers?.length) {
      incoming.containers.forEach((item,i)=>{
        const previous=result.containers[i],sameBox=previous?.type===item.type&&previous.quantity===item.quantity;
        if(!incoming.evidence?.[`containers.${i}.cargoType`]?.length&&(sameBox||!item.cargoType)){
          item.cargoType=sameBox?previous.cargoType:containerCargoFallback(result);
          delete item.thaiDgGrade;
          if(sameBox&&previous.thaiDgGrade)item.thaiDgGrade=previous.thaiDgGrade;
        }
        if(sameBox&&previous.unNos&&!item.unNos){
          item.unNos=previous.unNos;
          if(previous.unNosFromDeclaration)item.unNosFromDeclaration=true;
        }
      });
      if(!result.containers.length||overwrites.has('containers'))result.containers=clone(incoming.containers);
      else {
        if(comparableContainers(result.containers)!==comparableContainers(incoming.containers))
          result.conflicts.push({path:'containers',previous:JSON.stringify(result.containers),next:JSON.stringify(incoming.containers),source:'supplement'});
      }
    }
    if(incoming.cargo?.dg?.length) {
      if(!result.cargo.dg.length||overwrites.has('cargo.dg'))result.cargo.dg=clone(incoming.cargo.dg);
      else for(let i=0;i<incoming.cargo.dg.length;i++){ensureDg(result,i);for(const [key,value]of Object.entries(incoming.cargo.dg[i]))mergeValue(`cargo.dg.${i}.${key}`,value);}
    }
    const specialIndices=[];
    const materialBoxes=incoming.cargo?.special||[];
    for(const [i,row] of materialBoxes.entries()){
      const rows=(result.cargo.special ||= []),id=normalizedBoxNo(row.containerNo);
      const matches=id?rows.map((box,index)=>normalizedBoxNo(box.containerNo)===id?index:-1).filter(index=>index>=0):[];
      let target=matches.length===1&&materialBoxes.filter(box=>normalizedBoxNo(box.containerNo)===id).length===1?matches[0]:-1;
      if(!id){
        // An unnumbered row is never identified by its position; only an exact replay of the same source can be ignored.
        const entries=Object.entries(incoming.evidence||{}).filter(([key])=>key.startsWith('cargo.special.'+i+'.'));
        if(entries.length)target=rows.findIndex((box,index)=>!normalizedBoxNo(box.containerNo)
          &&Object.keys({...box,...row}).every(key=>box[key]===row[key])
          &&entries.every(([key,refs])=>refs.length&&refs.every(ref=>(result.evidence[key.replace('cargo.special.'+i+'.','cargo.special.'+index+'.')]||[]).some(previous=>ref.source===previous.source&&ref.locator===previous.locator&&ref.raw===previous.raw))));
      }
      if(target<0){target=rows.length;rows.push(clone(row));}
      else for(const [key,value]of Object.entries(row))if(key!=='containerNo'&&Object.hasOwn(specialFields,key))mergeValue('cargo.special.'+target+'.'+key,value);
      specialIndices[i]=target;
    }
    const dgBoxIndices=[];
    for(const [i,row] of (incoming.cargo?.dgContainers||[]).entries()){
      const boxes=result.cargo.dgContainers||=[],boxNo=normalizedBoxNo(row.containerNo);
      const identity=item=>thaiDG.unList(item.unNos).slice().sort().join(',');
      let target=boxNo?boxes.findIndex(box=>normalizedBoxNo(box.containerNo)===boxNo&&identity(box)===identity(row)):-1;
      if(target<0&&!boxNo){
        const ref=incoming.evidence?.['cargo.dgContainers.'+i+'.equipmentType']?.[0];
        if(ref)target=boxes.findIndex((box,j)=>!box.containerNo&&JSON.stringify(box)===JSON.stringify(row)&&
          result.evidence['cargo.dgContainers.'+j+'.equipmentType']?.some(prev=>prev.source===ref.source&&prev.locator===ref.locator));
      }
      if(target<0){target=boxes.length;boxes.push(clone(row));}
      else for(const key of ['seal','equipmentType','netWeight','grossWeight','quantity'])
        mergeValue('cargo.dgContainers.'+target+'.'+key,row[key]);
      dgBoxIndices[i]=target;
    }
    const mappedPath=path=>path.replace(/^cargo\.(special|dgContainers)\.(\d+)\./,(_,table,i)=>{
      const indices=table==='special'?specialIndices:dgBoxIndices;
      return 'cargo.'+table+'.'+(indices[Number(i)]??i)+'.';
    });
    for(const [path,evidence]of Object.entries(incoming.evidence||{})){
      if(['fields.commodityName','fields.packageDesc'].includes(path)&&incoming.defaultedFields?.[path.slice(7)])continue;
      const entries=result.evidence[mappedPath(path)]||=[];
      if(/^cargo\.(special|dgContainers)\./.test(path)){
        for(const value of evidence)if(!entries.some(x=>JSON.stringify(x)===JSON.stringify(value)))entries.push(value);
      }else entries.push(...evidence);
    }
    result.conflicts.push(...(incoming.conflicts||[]).map(conflict=>({...conflict,path:mappedPath(conflict.path)})).filter(x=>!overwrites.has(x.path)&&
      !(['number-format','cargo-words'].includes(x.source)&&result.conflicts.some(item=>item.path===x.path&&item.source===x.source&&item.raw===x.raw))));
    result.notes=[...new Set([...(result.notes||[]),...(incoming.notes||[])])];
    result.raw=[result.raw,incoming.raw].filter(Boolean).join('\n');
    return finish(result,{},{checkExplicit:!!incomingType&&incoming.cargo.typeOrigin!=='default'});
  }
  function makeIssue(code,path,message,level='error',phase='data') {return {code,path,level,phase,message};}
  function routeRequirements(doc,route) {
    const transferRequired=!!route&&(doc.region!=='TH'||route.mode!=='DIRECT')&&(route.mode==='TRANSFER'||route.transferRequired===true||route.legs?.length>1);
    const porRequired=doc.region==='TH'?transferRequired:route?.porRequired===true,expectedPOR=porRequired?string(route.porCode):'',issues=[];
    if(porRequired&&!doc.routing.providedPOR&&!expectedPOR)issues.push(makeIssue('por-required','routing.providedPOR','所选服务需要接货地 POR，请读取并核实页面候选。','error','route'));
    if(porRequired&&expectedPOR&&doc.routing.providedPOR&&norm(expectedPOR)!==norm(doc.routing.providedPOR))issues.push(makeIssue('por-conflict','routing.providedPOR','客户接货地与所选服务 POR 不一致，请核对。','error','route'));
    if(route?.bookable===false)issues.push(makeIssue('route-unavailable','routing','该服务当前不可订舱。','error','route'));
    return {transferRequired,porRequired,expectedPOR,issues};
  }
  function contextPath(key) {
    if(key&&typeof key==='object') {
      if(key.kind==='unknown')return '';
      if(key.kind==='attachment')return /^(?:MSDS|SDS)$/i.test(key.attachmentKind||'MSDS')?'attachments.msds':'';
      key=key.path||key.name||key.field||key.label||'';
    }
    key=string(key);if(!key)return '';
    if(norm(key)==='MSDS'||key==='attachments.msds')return 'attachments.msds';
    if(key==='cargoType')return 'cargo.type';
    if(key==='containerType')return 'containers.0.type';if(key==='quantity')return 'containers.0.quantity';
    if(key==='por')return 'routing.providedPOR';if(key==='pot')return 'routing.providedPOT';
    if(fieldLabels[key])return 'fields.'+key;
    const custom={DEL:'route.delCode',ETA:'route.eta',TRANSFER:'route.mode',TRANSFERINFO:'route.mode'};
    if(custom[norm(key)])return custom[norm(key)];
    const alias=fieldFor(key);
    if(alias?.startsWith('dg.'))return 'cargo.dg.*.'+alias.slice(3);
    if(alias)return ({'@cargo':'cargo.type','@containerType':'containers.0.type','@quantity':'containers.0.quantity'})[alias]||(!alias.startsWith('@')?alias:'');
    return key;
  }
  function knownWebsitePath(path) {
    if(path==='attachments.msds'||path==='cargo.type'||path==='cargo.subtype')return true;
    if(path.startsWith('fields.'))return Object.hasOwn(fieldLabels,path.slice(7));
    if(path.startsWith('cargo.reefer.'))return Object.hasOwn(reeferLabels,path.slice('cargo.reefer.'.length));
    const equipment=path.match(/^cargo\.(soc|hanging|extraReefers)\.\d+\.([A-Za-z]+)$/);
    if(equipment)return Object.hasOwn(({soc:socFields,hanging:hangingFields,extraReefers:reeferFields})[equipment[1]],equipment[2]);
    if(path.startsWith('routing.'))return ['hint','providedPOR','providedPOT','service'].includes(path.slice(8));
    if(/^containers\.\d+\.(?:type|quantity|cargoType)$/.test(path))return true;
    const special=path.match(/^cargo\.special\.\d+\.([A-Za-z]+)$/);if(special)return Object.hasOwn(specialFields,special[1])||special[1]==='quantity';
    const dg=path.match(/^cargo\.dg\.(?:\*|\d+)\.([A-Za-z]+)$/);if(dg)return Object.hasOwn(dgLabels,dg[1])||['flashPoint','flashPointUnit','subsidiaryRisk','marinePollutant','sadt','sapt','maxStorageTemperature'].includes(dg[1]);
    return /^route\.(?:mode|polCode|podCode|porCode|delCode|originName|destinationName|finalDestination|vessel|etd|eta|lane|terminal|service)$/.test(path);
  }
  function inactiveWebsiteColumn(doc,path){
    const group=/^cargo\.(reefer|extraReefers|special|dg|soc|hanging)\./.exec(path)?.[1];
    const section=group==='extraReefers'?'reefer':group;
    return section&&(doc.cargo.sections?.[section]===false||section==='reefer'&&doc.cargo.reeferMode==='NOR');
  }
  // SITC disables akGrossWeight and calculates it from the selected equipment's tare and cargo weight.
  const siteCalculatedColumn=path=>/^cargo\.special\.\d+\.totalWeight$/.test(path);
  function requiredFieldPaths(doc,{route=null,context=null}={}) {
    const paths=new Set(doc.region==='TH'?TH_REQUIRED_FIELD_PATHS:['fields.pol','fields.pod','fields.commodity','fields.grossWeight']);
    paths.add('cargo.type');
    if(sectionEnabled(doc,'dg'))for(const [i] of (doc.cargo.dg||[]).entries()){
      for(const key of dgRequiredKeys)paths.add(`cargo.dg.${i}.${key}`);
      if(sectionEnabled(doc,'reefer')&&doc.cargo.reeferMode!=='NOR')for(const key of dgTemperatureKeys)paths.add(`cargo.dg.${i}.${key}`);
    }
    if(sectionEnabled(doc,'special'))for(const [i] of (doc.cargo.special||[]).entries())for(const key of specialRequired)paths.add('cargo.special.'+i+'.'+key);
    if(operatingReefer(doc))for(const [i] of reeferRows(doc).entries())for(const key of ['temperature','temperatureDegree','ventilation'])paths.add(reeferPath(i)+key);
    for(const section of ['soc','hanging'])if(sectionEnabled(doc,section)){
      const count=Math.max(1,doc.cargo[section]?.length||0);
      for(let i=0;i<count;i++)for(const key of equipmentRequired(doc,section,route))paths.add('cargo.'+section+'.'+i+'.'+key);
    }
    for(let index=0;index<(doc.containers||[]).length;index++)for(const key of doc.region==='TH'?['type','quantity','cargoType']:['type','quantity'])paths.add(`containers.${index}.${key}`);
    const needsPOR=routeRequirements(doc,route).porRequired;
    if(needsPOR)paths.add('routing.providedPOR');
    for(const required of Array.isArray(context?.requiredFields)?context.requiredFields:[]) {
      const path=contextPath(required);if(!knownWebsitePath(path))continue;
      if(inactiveWebsiteColumn(doc,path)||siteCalculatedColumn(path))continue;
      if(doc.region==='TH'&&['routing.providedPOR','route.porCode'].includes(path)&&!needsPOR)continue;
      if(path.startsWith('cargo.dg.*.'))for(let index=0;index<(doc.cargo.dg||[]).length;index++)paths.add(path.replace('*',String(index)));
      else paths.add(path);
    }
    return [...paths];
  }
  function matchesMSDS(attachment,doc,index,requireReview=false) {
    if(!attachment||typeof attachment!=='object')return false;
    if(requireReview&&attachment.reviewed!==true&&!(attachment.reviewed===undefined&&attachment.selected===true))return false;
    const types=[attachment.kind,attachment.purpose,attachment.category].filter(nonempty);
    if(!types.some(type=>/^(?:MSDS|SDS)$/i.test(string(type)))&&(types.length||!/(?:^|[^A-Z])(?:MSDS|SDS)(?:[^A-Z]|$)/i.test(attachment.name||'')))return false;
    if(index===null)return true;
    const un=string(doc.cargo.dg[index]?.unNo),cleanUN=value=>string(value).replace(/^UN\s*/i,''),unNos=Array.isArray(attachment.unNos)?attachment.unNos:[];
    const hasUN=nonempty(attachment.unNo),hasIndex=nonempty(attachment.dgIndex);
    if(hasUN&&cleanUN(attachment.unNo)!==un)return false;
    if(unNos.length&&!unNos.some(value=>cleanUN(value)===un))return false;
    if(hasIndex&&Number(attachment.dgIndex)!==index)return false;
    return hasUN||unNos.length>0||hasIndex||doc.cargo.dg.length===1;
  }
  const numberNames={grossWeight:'Gross weight (kg)',netWeight:'Net weight (kg)',volume:'Volume (m³)',packages:'Package count',quantity:'Package count'};
  const typeNames={DRY:['普货','general cargo'],REEFER:['冷柜','reefer cargo'],SPECIAL:['特种箱','special equipment']};
  // What a question calls its field, in Chinese and English.
  function fieldName(path){
    const [,table,row,key]=path.split('.'),line=Number(row)+1;
    if(table==='dg'&&key)return [`危险品第 ${line} 行 · ${dgLabels[key]||key}`,`Dangerous goods row ${line} · ${numberNames[key]||key}`];
    if(table==='special'&&specialFields[key])return [`特种箱第 ${line} 行 · ${specialFields[key][0]}`,`Special container row ${line} · ${specialFields[key][1]}`];
    return [path==='containers'?'箱型箱量':FIELD_DEFS.find(item=>item.path===path)?.label,numberNames[table]];
  }
  // One side of a conflict. Two sides of any length fit into the message, and containers read as a person writes them.
  function sideText(path,value){
    let text=string(value).replace(/\s+/g,' ');
    if(path==='containers')try{
      text=JSON.parse(text).map(row=>[row.quantity+'×'+row.type,row.cargoType,row.unNos?.length&&'UN '+row.unNos.join(', ')].filter(Boolean).join(' ')).join(' + ');
    }catch{ /* It is written out already. */ }
    return text.length>140?text.slice(0,139)+'…':text;
  }
  // The questions that a letter itself raises, in Chinese and English. Other conflicts name their two values.
  function questionText(doc,{path,previous,next,count,source,raw}){
    if(source==='number-format'){
      const [zh,en]=fieldName(path);
      return [`${zh}：原文「${raw}」可能是 ${previous}，也可能是 ${next}。现按 ${previous} 填写，请对照原件核对。`,
        `${en}: “${raw}” can mean ${previous} or ${next}. ${previous} is filled in. Check the original.`];
    }
    if(source==='weight-per-box')return [`毛重 ${previous} kg 分到 ${count} 个箱，平均每箱 ${next} kg，不在常见范围内。请核对毛重、单位和箱量。`,
      `${previous} kg in ${count} container${count===1?'':'s'} is ${next} kg each, which is unusual. Check the weight, its unit and the containers.`];
    if(source==='cargo-words'){
      const [zh,en]=typeNames[doc.cargo.type]||typeNames.DRY;
      return [`原文「${raw}」提到危险品，货物属性现为${zh}。是危险品请改为「危险品」并填写明细，不是请确认保留当前值。`,
        `“${raw}” speaks of dangerous goods, and the cargo is set to ${en}. Change it to dangerous goods and enter the details, or confirm that it is not.`];
    }
    return null;
  }
  function validate(doc,{route=null,context=null,attachments=[]}={}) {
    const issues=[],f=doc.fields;
    const thai=thaiDG.evaluate(doc);
    for(const issue of thai.issues)issues.push({...makeIssue(issue.code,issue.path,issue.zh),english:issue.en});
    const add=(code,path,message,level='error',phase='data')=>{
      const containerLocation=containerFieldLocation(path);
      const section=doc.region==='TH'&&path.startsWith('fields.')?TH_FORM_GROUPS.find(group=>group.keys.includes(path.slice(7))):null;
      const display=containerLocation?containerLocation+message:section?section.title+' · '+message:message;
      issues.push(makeIssue(code,path,display,level,phase));
    };
    const requiredBase=doc.region==='TH'?TH_REQUIRED_FIELD_PATHS:['fields.pol','fields.pod','fields.commodity','fields.grossWeight'];
    for(const path of requiredBase)if(!nonempty(f[path.slice(7)]))add('required',path,fieldLabels[path.slice(7)]+'未提供。');
    if(doc.region==='TH')for(const key of ['actualShipper','shipper','consignee']) {
      const firstLine=string(f[key]).split(/\r?\n/)[0];
      if(/^(?:ADDRESS|ADDR|ATTN|ATTENTION|TEL(?:EPHONE)?|PHONE|E-?MAIL|FAX|CONTACT(?: NAME| NUMBER)?|地址|联系人|联系电话|电话|邮箱|传真)\s*[:：]/i.test(firstLine))add('party-name','fields.'+key,fieldLabels[key]+'首行像是地址或联系方式，请核对并补充公司名称。');
    }
    if(sectionEnabled(doc,'special'))issues.push(...specialIssues(doc));
    if(!doc.cargo.type)add('required','cargo.type','请核对货物属性。');
    if(!doc.containers.length)add('required','containers',CONTAINER_SECTION+' · 序号 1 · 箱型、数量、货类未提供，请添加一行。');
    if(!f.etd) {
      if(!f.etdRaw&&!route?.etd)add('required','fields.etd','请先查询并选择真实船期，确定本票实际开航日期。','error','route');
      else if(f.etdRaw) {
        if(/^\d{1,2}[/.\-]\d{1,2}(?:[/.\-](?:\d{4}|\d{2}))?$/.test(f.etdRaw)&&f.etdRaw.split(/[/.\-]/).slice(0,2).every(x=>Number(x)<=12))add('ambiguous-date','fields.etd','原始日期存在日月歧义：'+f.etdRaw+'；请明确 DMY/MDY 并核对真实船期。');
        else add(/^\d{4}|\d{4}$/.test(f.etdRaw)?'invalid-date':'incomplete-date','fields.etd','日期已提供但年份或日期有效性需要核对：'+f.etdRaw);
      }
    } else if(!validDate(f.etd))add('invalid-date','fields.etd','开航日期不是有效的 YYYY-MM-DD。');
    if(f.etd&&route?.etd&&f.etd!==route.etd)add('schedule-conflict','fields.etd','客户开航日期与所选船期不一致。','error','route');
    if(f.vessel&&route?.vessel&&norm(f.vessel)!==norm(route.vessel))add('schedule-conflict','fields.vessel','客户船名航次与所选服务不一致。','error','route');
    if(f.transportTerms&&!bookingOptions.matches('fields.transportTerms',f.transportTerms))add('dictionary','fields.transportTerms','运输条款 '+f.transportTerms+' 不能直接映射网站实际选项。');
    if(f.payType&&!['PP','CC'].includes(f.payType))add('dictionary','fields.payType','付款方式需要匹配实际网站预付/到付字典。');
    for(const key of ['grossWeight','netWeight','volume','packages']){
      const value=string(f[key]);
      if(!value)continue;
      const integer=key==='packages',decimal=integer?/^\d+$/:/^\d+(?:\.\d+)?$/;
      const net=key==='netWeight',number=Number(value);
      if(decimal.test(value)&&Number.isFinite(number)&&(net||number!==0))continue;
      // A figure with another unit, such as 18 T, is left as the customer wrote it.
      const written=/^\d/.test(value)&&!decimal.test(value)&&(integer?['请只填整数','Enter the whole number only']
        :key==='volume'?['请换算成立方米，只填数字','Enter the cubic metres as a plain number']:['请换算成公斤，只填数字','Enter the kilograms as a plain number']);
      add('number','fields.'+key,fieldLabels[key]+(written?`：现为「${value.slice(0,40)}」，${written[0]}。`
        :net?'可留空，填写时须为 0 或正数。':'必须为有效正'+(integer?'整数':'数')+'。'));
      if(written)issues.at(-1).english=`${fieldName('fields.'+key)[1]}: “${value.slice(0,40)}” is filled in. ${written[1]}.`;
    }
    if(f.hsCode&&!normalizeHsCode(f.hsCode))add('format','fields.hsCode','请核对 HS CODE，只填写一个明确的商品编码。');
    for(let i=0;i<doc.containers.length;i++) {
      const item=doc.containers[i];
      if(!nonempty(item.type))add('required',`containers.${i}.type`,'未提供。');
      else if(!SITC_EQUIPMENT_TYPES.includes(containerType(item.type)))add('dictionary',`containers.${i}.type`,' '+item.type+' 未匹配，请核对箱型代码。');
      if(!nonempty(item.quantity))add('required',`containers.${i}.quantity`,'未提供。');
      else if(!positive(item.quantity)||!Number.isInteger(Number(item.quantity)))add('number',`containers.${i}.quantity`,'必须为正整数。');
      const rowCargo=string(item.cargoType);
      const cargoChoice=resolveContainerCargoType(rowCargo,doc.cargo.subtype);
      const path=`containers.${i}.cargoType`;
      const expected=thai.rows[i]?.grade;
      if(expected&&cargoChoice&&expected!==cargoChoice.value){
        const classes=thai.rows[i].classes;
        issues.push({...makeIssue('thai-dg-mismatch',path,'第 '+(i+1)+' 行货类与 Class '+classes+' 的'+thaiDG.hazardLabel(expected)+'不符，请核对。'),
          english:'Container row '+(i+1)+': Class '+classes+' calls for '+thaiDG.hazardEnglish(expected)+' cargo. Verify the declared grade.'});
      }
      if(doc.cargo.type==='SPECIAL'&&!cargoChoice?.value.startsWith('FR'))add('fr-required',path,'请按实际超限情况选择 FR 货类。');
      else if(sectionEnabled(doc,'dg')&&!thai.rows[i]?.nonDangerous&&!['SEMI-HAZ','HAZARDOUS'].includes(cargoChoice?.value))add('dg-grade',path,'请核对并选择半危或全危。');
      else if(doc.region==='TH'&&!rowCargo)add('required',path,'未提供。');
      if(rowCargo&&rowCargo.toUpperCase()!=='DG'&&!cargoChoice)add('dictionary',`containers.${i}.cargoType`,' '+rowCargo+' 未匹配，请从 SITC 货类中选择。');
      const category=cargoChoice?.category||(rowCargo.toUpperCase()==='DG'?'DG':'');
      if(doc.cargo.reeferMode==='NOR'&&doc.cargo.type==='REEFER'){
        if(rowCargo&&cargoChoice?.value!=='DRY')add('nor-row',path,'冻代干应按普通货类订舱，请核对。');
      }else if(category&&doc.cargo.type&&category!==doc.cargo.type&&!sectionEnabled(doc,category.toLowerCase())&&!(category==='DRY'&&thai.rows[i]?.nonDangerous)&&!['DG','SPECIAL'].includes(doc.cargo.type))add('cargo-conflict',path,'与整票货物属性不一致。');
    }
    const packaging=bookingOptions.resolve('fields.packageType',f.packageType);
    if(f.packageType&&!packaging){
      const name=string(f.packageType).toUpperCase();
      const sameName=bookingOptions.optionsFor('fields.packageType').filter(option=>
        [option.label,option.localName].some(label=>label&&label.toUpperCase()===name));
      if(sameName.length>1)add('dictionary','fields.packageType','包装类型 '+f.packageType+' 有多个代码，请核对 '+sameName.map(option=>option.value).join('、')+'。');
    }
    if(f.packages&&f.packageType){
      const entries=doc.evidence['fields.packages']||[];
      const lastEdit=entries.findLastIndex(entry=>['operator-edit','operator-conflict-choice'].includes(entry.source));
      const expectedUnit=(packaging||packageUnit(f.packageType))?.value;
      const mismatch=entries.slice(Math.max(lastEdit,0)).map(entry=>packageCount(entry.raw)).find(reading=>{
        const unit=reading&&packageUnit(reading.unit);
        return unit&&unit.value!==expectedUnit&&[reading.value,reading.other].some(value=>value&&Number(value)===Number(f.packages));
      });
      if(mismatch)add('package-conflict','fields.packageType',`件数原文单位 ${mismatch.unit} 与包装类型 ${f.packageType} 冲突。`);
    }
    if(doc.cargo.reeferMode==='NOR'&&(doc.cargo.type!=='REEFER'||nonempty(doc.cargo.reefer.temperature)||doc.cargo.dg.some(row=>row.unNo||row.imoClass)))
      add('nor-conflict','cargo.reeferMode','冻代干与危险品或制冷要求冲突，请核对对应箱行。');
    issues.push(...equipmentIssues(doc,route));
    if(sectionEnabled(doc,'dg')) {
      if(!(thai.rows.length&&thai.rows.every(row=>row.grade))&&!resolveContainerCargoType(doc.cargo.subtype)&&/HAZARDOUS\s*\/\s*SEMI|SEMI-HAZ/i.test(doc.cargo.subtype))
        add('cargo-subtype','cargo.subtype','危险品货类无法唯一匹配，请核对全危或半危。');
      if(!doc.cargo.dg.length)add('required','cargo.dg','危险品分类和 UN 明细未提供。');
      for(let i=0;i<doc.cargo.dg.length;i++) {
        const item=doc.cargo.dg[i],path='cargo.dg.'+i;
        const location='危险品第 '+(i+1)+' 行 · ';
        const required=sectionEnabled(doc,'reefer')&&doc.cargo.reeferMode!=='NOR'?[...dgRequiredKeys,...dgTemperatureKeys]:dgRequiredKeys;
        for(const key of required)if(!nonempty(item[key]))add('required',path+'.'+key,location+dgLabels[key]+'未提供。');
        if(item.unNo&&!/^\d{4}$/.test(item.unNo))add('dictionary',path+'.unNo',location+'UN No 应为四位数字。');
        if(item.casNo&&!/^\d{2,6}-\d{2}-\d$/.test(item.casNo))add('dictionary',path+'.casNo',location+'CAS No 需要按三段数字填写。');
        for(const key of ['packageGroup','contactType','limitedQuantity','packageType']){
          if(nonempty(item[key])&&!bookingOptions.matches(path+'.'+key,item[key])){
            // The DG packaging dictionary is account-dependent. Preserve exact customer codes for the site's picker.
            if(key==='packageType')add('dictionary',path+'.'+key,location+'包装类型 '+item[key]+' 未列入本地清单，请核对 SITC 的同名选项。','warning');
            else add('dictionary',path+'.'+key,location+dgLabels[key]+' '+item[key]+' 未匹配 SITC 选项。');
          }
        }
        const matches=attachments.some(a=>matchesMSDS(a,doc,i));
        if(!matches)add('msds-required',path,location+'该 UN 明细必须关联 MSDS 附件。');
        const perContainer=item.size&&/\/\s*(?:container|cntr)|per\s*(?:container|cntr)/i.test(item.size);
        if(perContainer)add('volume-basis',path+'.size',location+'体积含每箱口径，需与整票体积核对，不能直接覆盖或相乘。');
        for(const key of ['quantity','grossWeight','netWeight','size']){
          if(nonempty(item[key])&&!(key==='size'&&perContainer)&&(!positive(item[key])||(key==='quantity'&&!Number.isInteger(Number(item[key])))))
            add('number',path+'.'+key,location+dgLabels[key]+(key==='quantity'?'必须为正整数。':'必须为有效正数。'));
        }
      }
    }
    if((doc.evidence['fields.netWeightEqualsGross']||[]).some(x=>/^Y(?:ES)?$/i.test(x.raw))&&positive(f.netWeight)&&f.grossWeight&&Number(f.netWeight)!==Number(f.grossWeight))add('weight-equality-conflict','fields.netWeight','模板声明净重等于毛重，但提供数值不同；不得推测吨或千克转换。');
    const cargoWords=key=>doc.evidence['words.'+key]?.[0]?.raw,boxTypes=doc.containers.map(row=>containerType(row.type));
    const oversize=cargoWords('oversize'),cold=cargoWords('cold');
    if(oversize&&!sectionEnabled(doc,'special')&&!doc.containers.some(row=>/^(?:FR|OT超高)/.test(resolveContainerCargoType(row.cargoType)?.value||''))){
      add('oversize-words','containers',`原文「${oversize}」提到超限，但箱型和货类都不是超限选项，请核对。`,'warning');
      issues.at(-1).english=`“${oversize}” speaks of oversize cargo, but neither the container nor its cargo type is an oversize one.`;
    }
    if(cold&&doc.cargo.reeferMode!=='NOR'&&!operatingReefer(doc)&&!boxTypes.some(type=>/(?:RF|HR|RH)$/.test(type))){
      add('reefer-words','cargo.type',`原文「${cold}」提到冷冻或冷藏，但本票不是冷柜，请核对。`,'warning');
      issues.at(-1).english=`“${cold}” speaks of chilled or frozen cargo, but this booking has no reefer container.`;
    }
    for(const conflict of doc.conflicts||[]){
      const question=questionText(doc,conflict);
      if(question){add('conflict',conflict.path,question[0]);issues.at(-1).english=question[1];continue;}
      const scoped=conflict.path==='cargo.reeferMode'&&String(conflict.source).startsWith('仅部分箱行注明冻代干');
      if(scoped){add('conflict',conflict.path,conflict.source+'，请核对整票冷柜运行方式。');continue;}
      const [name]=fieldName(conflict.path),sides=[conflict.previous,conflict.next].map(value=>sideText(conflict.path,value)).join(' / ');
      add('conflict',conflict.path,(name?name+' · ':'')+'来源冲突：'+sides);
      issues.at(-1).english='Sources differ: '+sides;
    }
    for(const note of doc.notes||[])add(note.startsWith('template-payment:')?'template-payment':'source-note','fields.payType',note,'warning');
    const visiblePOR=context?.defaults?.por||context?.defaults?.['routing.providedPOR']||context?.por||'';
    const effectiveRoute=route&&visiblePOR&&!route.porCode?{...route,porCode:visiblePOR}:route;
    issues.push(...routeRequirements(doc,effectiveRoute).issues);
    if(context) {
      const requiredFields=context.requiredFields||[];
      if(!Array.isArray(requiredFields)){add('website-unmapped','context.requiredFields','网站必要字段结构未能识别，请重新读取页面。','error','website');return issues;}
      for(const required of requiredFields) {
        const path=contextPath(required),label=sanitizeText(typeof required==='string'?required:required?.label||required?.path||'未标注字段');
        if(required?.kind==='schedule-field'){
          if(required.filled!==true)add('website-schedule-required','route.legs','SITC 船期未带入必要船段字段：'+label+'，请核对所选船期。','error','website');
          continue;
        }
        if(!knownWebsitePath(path)){add('website-unmapped','context.requiredFields','网站出现尚未映射的必要字段：'+(label||'未标注字段')+'，请核对页面。','error','website');continue;}
        if(inactiveWebsiteColumn(doc,path)||siteCalculatedColumn(path))continue;
        if(doc.region==='TH'&&['routing.providedPOR','route.porCode'].includes(path)&&!routeRequirements(doc,effectiveRoute).porRequired)continue;
        if(path==='attachments.msds') {
          if(sectionEnabled(doc,'dg')&&doc.cargo.dg.length)doc.cargo.dg.forEach((item,index)=>{if(!attachments.some(a=>matchesMSDS(a,doc,index,true)))add('attachment-required',path,'当前网站需要已人工核对并关联 '+(item.unNo?'UN '+item.unNo:'第 '+(index+1)+' 项危险品')+' 的 MSDS 附件。','error','website');});
          else if(!attachments.some(a=>matchesMSDS(a,doc,null,true)))add('attachment-required',path,'当前网站需要已人工核对的 MSDS 附件。','error','website');
          continue;
        }
        const defaults=context.defaults||{},short=path.split('.').at(-1);
        if(/^cargo\.(?:reefer|extraReefers)\./.test(path)){
          const index=path.startsWith('cargo.extraReefers.')?Number(path.split('.')[2])+1:0;
          if(!nonempty(reeferRows(doc)[index]?.[short])&&!nonempty(defaults[path])&&!issues.some(issue=>issue.path===path))
            add('required',path,'冷箱第 '+(index+1)+' 行 · '+(reeferLabels[short]||label)+'未提供。','error','website');
          continue;
        }
        if(path.startsWith('cargo.dg.')) {
          const match=path.match(/^cargo\.dg\.(\*|\d+)\.([A-Za-z]+)$/),indices=match[1]==='*'?doc.cargo.dg.map((_,index)=>index):[Number(match[1])];
          if(!indices.length)add('required','cargo.dg','当前网站需要危险品 UN 明细。','error','website');
          for(const index of indices){const actualPath=`cargo.dg.${index}.${short}`,fallback=defaults[actualPath]??(doc.cargo.dg.length<=1?(defaults[path]??defaults[short]):'');if(!nonempty(getPath(doc,actualPath))&&!nonempty(fallback))add('required',actualPath,'危险品第 '+(index+1)+' 行 · '+(dgLabels[short]||label)+'未提供。','error','website');}
          continue;
        }
        if(path.startsWith('cargo.special.')){
          const row=specialRows(doc)[Number(path.split('.')[2])];
          if(!nonempty(row?.[short])&&!issues.some(issue=>issue.path===path))add('required',path,label+'未提供。','error','website');
          continue;
        }
        const routeKey=path.startsWith('route.')?path.slice(6):'',contextKey={delCode:'del',porCode:'por',polCode:'pol',podCode:'pod'}[routeKey]||routeKey;
        const routeFallback=routeKey?(route?.[routeKey]??context[contextKey]??(routeKey==='mode'&&typeof context.transfer==='boolean'?(context.transfer?'TRANSFER':'DIRECT'):'')):'';
        const fallback=defaults[path]??defaults[short]??(path==='routing.providedPOR'?(visiblePOR||route?.porCode):routeFallback);
        const provided=routeKey?route?.[routeKey]:getPath(doc,path);
        if(!nonempty(provided)&&!nonempty(fallback)&&!issues.some(issue=>issue.path===path&&issue.code==='required')){
          const message=containerFieldLocation(path)?'未提供，SITC 页面要求填写。':(fieldLabels[short]||label||short)+'未提供，SITC 页面要求填写。';
          add('required',path,message,'error','website');
        }
      }
    }
    return issues;
  }
  function isTestDocument(doc,taskId='') {
    const fields=doc?.fields||{};
    return /^TEST(?:-|\b)/i.test(taskId)||/^(?:Y|YES|TRUE|1|TEST)$/i.test(fields.testOnly)||
      /TEST ONLY|NO ACTUAL SHIPMENT|DRAFT ONLY|SOFTWARE TEST|仅供测试/i.test(Object.values(fields).join('\n'))||
      /\bTEST\s+ONLY\b|测试资料|DO NOT SUBMIT/i.test([fields.remark,fields.commodity].join('\n'));
  }
  const api={VERSION,REGIONS,FIELD_DEFS,TH_FORM_GROUPS,TH_REQUIRED_FIELD_PATHS,CONTAINER_SECTION,SITC_EQUIPMENT_TYPES,SITC_EQUIPMENT_ALIASES,SITC_CONTAINER_CARGO_TYPES,containerFieldLocation,normalizeContainerType:containerType,resolveContainerCargoType,applyCargoClassification,containerCargoFallback,cargoCategory,requiredFieldPaths,emptyDocument,parseText,parseCells,mergeDocument,validate,routeRequirements,sanitizeText,isTestDocument,fieldFor,getPath,setPath,validDate,validPortCode};
  Object.assign(api,{SCHEDULE_RANGE_WEEKS,DEFAULT_SCHEDULE_RANGE_WEEKS,DEFAULT_WORKBENCH_RANGE_WEEKS,dateValue,applyFieldDefaults,applyIndonesiaCommodityName,normalizeHsCode,normalizeBookingCargo,normalizeBookingCargoField,operatingReefer,norDeclaration,removeContainer,specialFields,specialRows,thaiDG,dgLabels,dgRequiredKeys,dgTemperatureKeys});
  Object.assign(api,{sectionEnabled,reeferRows,reeferFields,socFields,hangingFields,matchesMSDS});
  api.specialRequired=Object.freeze([...specialRequired]);
  api.completeVesselVoyage=completeVesselVoyage;
  api.packageUnit=packageUnit;
  Object.assign(api,{add,askNumber,askDangerous,labelledField,isFieldEvidence,noteUnused,chooseReadings,checkBoxWeight});
  api.hasTransferPlaceholder=hasTransferPlaceholder;
  api.isTransferSailing=isTransferSailing;
  api.isDomesticFeederRow=isDomesticFeederRow;
  api.isDomesticFeeder=isDomesticFeeder;
  api.estimateXiamenFeederDates=estimateXiamenFeederDates;
  api.matchesFirstLegPodEta=matchesFirstLegPodEta;
  api.firstLegArrivalNotice=firstLegArrivalNotice;
  Object.assign(api,{movedDischarge,keepsFirstArrival,headerArrivalNotice});
  api.skippedTransferMessage=(number,from,to)=>{
    const kept=number>1?`已保留 ${number-1} 程，`:'';
    return `第 ${number} 程 ${from}→${to} 未找到可衔接的实船，已跳过。${kept}请补齐航段后再保存。`;
  };
  Object.assign(api,{transferPortNames,hasTransshipment});
  root.ShipmentCore=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
