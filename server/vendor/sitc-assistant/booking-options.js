(function(root){
  'use strict';
  // Values here are operator-facing choices. SITC resolves its own internal IDs on the booking form.
  const detail='SITC 订舱明细 · 2026-11-23 中文页面及 2026-11-19 英文页面';
  const snapshot='SITC 订舱明细 · 2026-11-19 英文页面';
  const conditional='SITC 订舱明细组件 · 2026-11-19 条件表单';
  const dgReported='操作员提供的 SITC 危险品下拉选项 · 2026-11-24';
  const packageOptions=typeof module==='object'&&module.exports?require('./package-options.js'):root.SitcPackageOptions;
  const option=(value,label=value,aliases=[])=>({value,label,aliases});
  const options=values=>values.map(value=>option(value));
  const list=(key,label,group,choices,settings={})=>({
    key,label,group,kind:'list',options:choices,source:detail,...settings
  });
  const lookup=(key,label,group,scope)=>list(key,label,group,[],{kind:'lookup',scope,source:snapshot});
  const yesNo=[option('NO','否'),option('YES','是')];
  const countries=[
    ['AD','安道尔','ANDORRA'],['AE','阿联酋','UNITED ARAB EMIRATES'],['AI','安圭拉','ANGUILLA'],
    ['AT','奥地利','AUSTRIA'],['AU','澳大利亚','AUSTRALIA'],['BD','孟加拉','BANGLADESH'],
    ['BN','文莱','BRUNEI'],['BT','不丹','BHUTAN'],['CA','加拿大','CANADA'],
    ['CH','瑞士','SWITZERLAND'],['CN','中国','CHINA'],['DE','德国','GERMANY'],
    ['GB','英国','GREAT BRITAIN (UNITED KINGDOM; ENGLAND)'],['GU','关岛','GUAM'],
    ['HK','香港','HONG KONG'],['ID','印度尼西亚','INDONESIA'],['IN','印度','INDIA'],['JP','日本','JAPAN'],
    ['KH','柬埔寨','CAMBODIA'],['KP','朝鲜','NORTH KOREA'],['KR','韩国','SOUTH KOREA'],
    ['LA','老挝','LAOS'],['MM','缅甸','MYANMAR'],['MY','马来西亚','MALAYSIA'],['NL','荷兰','NETHERLANDS'],
    ['NP','尼泊尔','NEPAL'],['PA','巴拿马','PANAMA'],['PH','菲律宾','THE PHILIPPINES'],['PK','巴基斯坦','PAKISTAN'],
    ['QA','卡塔尔','QATAR'],['RU','俄罗斯','RUSSIAN FEDERATION'],['SC','塞舌尔','SEYCHELLES'],
    ['SE','瑞典','SWEDEN'],['SG','新加坡','SINGAPORE'],['TH','泰国','THAILAND'],['TR','土耳其','TURKEY'],
    ['TW','中国台湾','TAIWAN'],['US','美国','UNITED STATES OF AMERICA (USA)'],
    ['UZ','乌兹别克斯坦','UZBEKISTAN'],['VN','越南','VIETNAM'],['WS','萨摩亚','SAMOA']
  ].map(([value,localName,label])=>({value,localName,label}));
  const thaiDepots=options([
    "LCB CONTAINER TERMINAL 1 LTD",
    "ADVANCE CONTAINER SERVICE CO.,LTD.",
    "LCB CONTAINER TERMINAL 1 LTD.(B1)",
    "LAEM CHABANG INTERNATIONAL TERMINAL CO.(B3)",
    "TIPS CO., LTD LAEM CHABANG PORT",
    "LAEM CHABANG INTERNATIONAL TERMINAL CO. LTD.(B5)",
    "BANGKOK CONTAINER DEPOT CO.,LTD",
    "BLUE OCEAN CONTAINER SERVICE LIMITED",
    "LAEM CHABANG INTERNATIONAL TERMINAL CO. LTD.(C3)",
    "C.D.S. DEPOT",
    "CIMC LCB (CIMC 1) 220/4 MOO 5 TAMBON BUENG AMPHUR, SRIRACHA CHONBURI 20230",
    "CIMC LOGOSITIC SERVICES (THAILAND) CO. LTD. LAEMCHABANG ADDRESS: 163 MOO 4 TAMBON BUENG, AMPHUR SIRACHA CHONBURI 20230",
    "CONTPOOL CO.,LTD",
    "CENTRAL CONTAINER WORLD (LCB) CO., LTD",
    "99 CONTAINER DEPOT",
    "D DEPOT CONTAINER SERVICE (THAILAND) LCB",
    "EVERGREEN CONTAINER TERMINAL (THAILAND) LTD.",
    "EASTERN SEA LAEM CHABANG TERMINAL",
    "EVERUP CONTAINER SERVICES (THAILAND) CO.,LTD.",
    "FORTRESS LAEM CHABANG CO.,LTD.",
    "G – FORTUNE LCB 2",
    "GREATING FORTUNE 3 CONTAINER SERVICE (THAILAND) CO.,LTD.(LCB)",
    "GREATING FORTUNE CONTAINER SERVICE (LCH4)",
    "GREATING FORTUNE CONTAINER (LCB2) 190/3 MOO 8 TAMBON TUNGSUKLA, AMPHUR SRILACHA, CHONBURI 20230",
    "GREATING FORTUNE CONTAINER SERVICE (THAILAND) CO.,LTD.(LCB)",
    "G FORTUNE LIMITED",
    "GREATING FORTUNE CONTAINER SERVICE (THAILAND- LAEM CHABANG) CO.,LTD.",
    "HLA CONTAINER SERVICES (THAILAND) LIMITED",
    "HUTCHISON LAEM CHABANG TERMINAL",
    "LAEMCHABANG INTER DEPOT AND TRANSPORT CO.,LTD. (LID)",
    "JWD INFOLOGISTICS CO.LTD.",
    "K.R.C. TRANSPORT&SERVICE CO.,LTD",
    "KERRY SIAM SEAPORT LIMITED",
    "KERRY SIAM SEAPORT LIMITED LAEM CHABANG, THAILAND",
    "ONE STOP SERVICE LOGISTICS CO.,LTD",
    "LCB CONTAINER TERMINAL 1 LTD.",
    "LAEM CHABANG INTERNATIONAL TERMINAL",
    "LID SERVICES COMPANY LIMITED.",
    "NONG KHAI",
    "ORCHID DEPOT",
    "PHOENIX GLOBAL MARINE GROUP",
    "REEFER INTERNATIONAL CA CO.,LTD. (REI)",
    "SRITHAI FREIGHT FORWARDER CO. LTD. (LCH)",
    "SRITHAI FREIGHT FORWARDER CO.,LTD",
    "SIAM COMMERCIAL TERMINAL",
    "SMA",
    "SMART LOGISTICS SERVICE THAILAND CO.,LTD",
    "STS LOGISTICS PLUS -LCB",
    "THAI BOHEMIAN LOGISTICS AND SUPPLY CO.,LTD.",
    "THAI ENGKONG LAEMCHABANG DEPOT",
    "TIPS CD1",
    "UNIWISE CONTAINER SERVICE",
    "UDON THANI",
    "YJC LCB"
  ]);
  const depot=(key,label)=>list(key,label,'场站信息',thaiDepots,{kind:'lookup',source:snapshot,scope:'泰国 THLCH 林查班样本。可用堆场随港口及业务条件变化。'});
  const ports='按当前订舱港口字典检索代码或名称';
  const fields=[
    list('site.bookingType','订舱类型','基础信息',options(['LCL CARGO','FCL CARGO','EMPTY'])),
    list('fields.transportTerms','运输条款','基础信息',options([
      'CFS-CFS','CFS-CY','CFS-DOOR','CY-CFS','CY-CY','CY-DOOR','CY-FO','CY-TKL',
      'DOOR-CFS','DOOR-CY','DOOR-DOOR','DOOR-FO','FI-CY','FI-FO','FI-TKL','TKL-CY','TKL-FO','TKL-TKL'
    ])),
    list('fields.payType','付费方式','基础信息',[
      option('PP','预付',['PREPAID','PPD']),option('CC','到付',['COLLECT'])
    ]),
    list('fields.billType','单证类型','基础信息',[
      option('BILL OF LADING'),option('SEA WAYBILL'),option('TELEX RELEASE BL'),
      option('ORIGINAL B/L','正本提单',['ORIGINAL BL','ORIGINAL'])
    ],{kind:'readOnly',scope:'本票由网站锁定，英文页面可见四个字典项。'}),
    list('site.stuffType','装箱类型','基础信息',options(['CFS','CSL'])),
    list('site.expCustomsCargoType','货物类型','基础信息',options(['Export','Reshipment'])),
    list('site.delAgentFlag','显示目的港代理资料','基础信息',yesNo,
      {kind:'readOnly',scope:'本票由网站锁定，英文页面可见 NO、YES。'}),
    list('site.transportType','运输类型','基础信息',[
      option('LOCAL','本港'),option('INTERNATIONAL TRANSFER','国际中转'),
      option('WATERAGE TRANSFER','水路中转(内支线)'),option('INLAND TRANSFER','公路中转(直通)'),
      option('RAILWAY TRANSFER','铁路中转'),option('FLIGHT TRANSFER','航空中转'),
      option('EMPTY REPOSITION','空箱调拨'),option('TRANSIT','过境'),
      option('TRANSFER CONSOLIDATION','转运集拼'),option('HIGHWAY TO SEA','陆改水'),
      option('COMBINED PORTS','组合港'),option('EXPRESS MAIL','快件'),option('HUB TRANS','集拼'),
      option('COASTAL FEEDER TRANSFER','沿海内支线')
    ]),
    lookup('site.paidPlace','付费地点','基础信息',ports),
    lookup('routing.providedPOR','接货地 / 起始港（POR）','基础信息',ports),
    lookup('site.pol','装货港（POL）','基础信息',ports),
    lookup('site.pod','卸货港（POD）','基础信息',ports),
    lookup('site.del','目的港（DEL）','基础信息',ports),
    list('site.partyCountry','国家/地区','收发通信息',countries,{kind:'lookup',
      source:'SITC 订舱明细 · 2026-11-23 泰国订舱国家/地区字典',scope:'当前泰国明细查询到的国家/地区代码、中英文名称'}),
    list('fields.packageType','包装类型','货物信息',packageOptions,
      {kind:'lookup',source:'SITC 订舱明细 · 2026-11-23 包装类型字典',scope:'按包装代码或中英文名称查询。重名时请选定包装代码。'}),
    lookup('site.commodityCode','品名代码','货物信息','按品名代码或中英文品名查询'),
    lookup('containers.*.cyDepot','提箱堆场','下货纸箱信息','按码头代码或中英文名称查询'),
    lookup('containers.*.returnTerminal','还箱堆场','下货纸箱信息','按码头代码或中英文名称查询'),
    depot('site.pickupCY','提箱地'),
    depot('site.returnCY','还箱地'),
    list('route.legs.*.lineType','干支线','中转航段',[option('Feeder','支线'),option('Ocean','干线')],{source:snapshot}),
    lookup('route.legs.*.lane','航线','中转航段','按当前航段查询航线'),
    lookup('route.legs.*.vesselCode','船舶代码','中转航段','按当前航段查找船舶'),
    lookup('route.legs.*.from','起始港','中转航段',ports),
    lookup('route.legs.*.to','抵达港','中转航段',ports),
    lookup('route.legs.*.polYard','装港码头','中转航段','按当前航段港口核对'),
    lookup('route.legs.*.podYard','卸港码头','中转航段','按当前航段港口核对'),
    list('cargo.reefer.temperatureDegree','温标','冷柜资料',options(['C','F']),{source:conditional}),
    list('site.dg.temperatureUnit','闪点温标','危险品资料',[option('C','摄氏度'),option('F','华氏度')],{source:conditional}),
    list('site.dg.isPollutant','海洋污染物标志','危险品资料',yesNo,{source:conditional}),
    list('cargo.dg.*.packageGroup','包装种类','危险品资料',options(['II','III','I','-']),{source:dgReported}),
    list('cargo.dg.*.limitedQuantity','是否限量','危险品资料',[option('YES','是',['1','Y']),option('NO','否',['0','N'])],{source:conditional}),
    list('cargo.dg.*.contactType','通讯方式代码','危险品资料',[
      option('EM','Email'),option('FX','Fax'),option('TE','Tel')
    ],{source:conditional}),
    list('cargo.dg.*.packageType','包装类型','危险品资料',options([
      'BAGS','BALE','BOX','BUKETS','BUNDLE','CASE','CR','CTNS','CY','DRUM','IT','JERRICANS','PAILS',
      'PALT','PC','PKGS','TANK','UNIT','UP','WA','WDCA','WP'
    ]),{kind:'lookup',source:dgReported,scope:'危险品专用包装代码'}),
    list('cargo.dg.*.packageDesc','包装描述','危险品资料',[],
      {kind:'readOnly',source:conditional,scope:'网站根据该行的包装类型带入说明'}),
    list('cargo.dg.*.marinePollutant','是否海洋污染物','危险品资料',yesNo,{source:conditional}),
    list('cargo.dg.*.flashPointUnit','闪点单位','危险品资料',[option('C','摄氏度'),option('F','华氏度')],{source:conditional}),
    list('cargo.soc.*.direction','单程/双程','自备箱资料',[
      option('0','单程',['ONEWAY','One way']),option('1','双程',['ROUNDTRIP','Round trip'])
    ],{source:conditional}),
    list('site.soc.fullEmptyType','空重类型','自备箱资料',[],
      {kind:'lookup',source:conditional,scope:'随当前业务加载自备箱空重类型字典'}),
    list('site.soc.containerSize','箱尺寸','自备箱资料',[],
      {kind:'lookup',source:conditional,scope:'随当前业务加载自备箱尺寸字典'}),
    list('cargo.hanging.*.type','挂衣杆类型','挂衣箱资料',[
      option('0','单杠',['Horizontal bar']),option('1','双杠',['Parallel bars'])
    ],{source:conditional})
  ];
  const byKey=new Map(fields.map(field=>[field.key,field]));
  const legacyPaths={'site.soc.direction':'cargo.soc.*.direction','site.hanger.type':'cargo.hanging.*.type'};
  const get=path=>byKey.get(legacyPaths[path]||String(path).replace(/\.\d+(?=\.|$)/g,'.*'));
  const optionsFor=path=>get(path)?.options||[];
  const normalize=value=>String(value??'').trim().toUpperCase();
  function resolve(path,raw){
    const value=normalize(raw);
    if(!value)return null;
    const options=optionsFor(path);
    const exact=options.find(item=>normalize(item.value)===value);
    if(exact)return exact;
    const found=options.filter(item=>[item.label,item.localName,...(item.aliases||[])].some(name=>normalize(name)===value));
    return found.length===1?found[0]:null;
  }
  const matches=(path,raw)=>!!resolve(path,raw);
  const api={fields,get,optionsFor,resolve,matches};
  root.SitcBookingOptions=api;
  if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis);
