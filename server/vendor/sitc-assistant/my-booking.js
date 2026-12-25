(function(root){
  'use strict';
  const path='/bookingSpace/bookingSpaceMy';
  const url='https://ebusiness.sitcline.com/#'+path;
  const materialPath='#/bookingSpace/bookMaterialsDetail';
  const siRecordTimeout=6000;
  const norm=value=>String(value||'').trim().toUpperCase().replace(/[\s.:：/]/g,'');
  const identifiers=['applicationNo','carrierBookingNo','billOfLadingNo'];
  const columns={
    booking:['BK NO.','订舱号'],bill:['B/L NO.','提单号'],remark:['Remark','备注'],
    status:['Status','订舱状态'],siteCreatedAt:['Create Time','创建时间'],routeName:['Lane','航线'],
    vessel:['Vessel','船名'],voyage:['Voyage No','航次'],etd:['POL ETD Latest','装货港最新离港'],
    originalEtd:['POL ETD Org','装货港预计离港'],podEta:['POD ETA','卸货港ETA'],del:['DEL','目的港','交货地'],pol:['POL','装货港'],pod:['POD','卸货港'],
    ports:['POL POD','装货港 卸货港'],containers:['Container Type & Quantity','箱型箱量']
  };
  const columnMatches=(key,label)=>columns[key].some(alias=>norm(alias)===norm(label));
  const lockedStatus=status=>/^(BKG LOCKED|LOCKED|锁定|已锁定)$/i.test(status);
  function official(number){
    if(/^BKSIT[A-Z0-9-]+$/i.test(number))return {carrierBookingNo:number};
    if(/^EGBK[A-Z0-9-]+$/i.test(number))return {applicationNo:number};
    return {};
  }
  const siteNumber=value=>/^[A-Z0-9][A-Z0-9_/-]{1,63}$/i.test(value||'')&&!/^(NULL|NIL|NONE|N\/?A|PENDING|TBA|UNKNOWN)$/i.test(value)?value:'';
  function confirmation(message){
    const match=String(message||'').trim().match(/^(?:Save and submit successfully|保存并提交成功)\s*(?:【([^【】\s]+)】)?[.!。]?$/i);
    if(!match)return null;
    const number=siteNumber(match[1]);
    return number?{siteBookingNo:number,...official(number)}:{};
  }
  function rowData(headers,cells,route){
    return readRow(headers,cells,route);
  }
  function readRow(headers,cells,route,ilogPorts){
    const value=key=>{
      const indices=headers.map((label,i)=>columnMatches(key,label)?i:-1).filter(i=>i>=0);
      return indices.length===1?String(cells[indices[0]]||'').trim():'';
    };
    const bill=siteNumber(value('bill')),time=value('siteCreatedAt');
    const pod=value('pod')||value('ports'),del=value('del');
    const portCode=port=>{const codes=String(port||'').match(/\b[A-Z]{2}[A-Z0-9]{3}\b/g)||[];return codes.length===1?codes[0]:'';};
    const destination=portCode(route?.delCode);
    const finalPod=!!destination&&portCode(pod)===destination&&(!del||portCode(del)===destination);
    const siteBookingNo=siteNumber(value('booking'));
    return {siteBookingNo,...official(siteBookingNo),billOfLadingNo:/^[A-Z0-9][A-Z0-9\-/]{3,39}$/i.test(bill)&&!/^(BKSIT|EGBK)/i.test(bill)&&!sameReference(bill,siteBookingNo)?bill:'',
      status:value('status'),remark:value('remark'),siteCreatedAt:/^\d{4}[-/]\d{2}[-/]\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?$/.test(time)?time:'',
      routeName:value('routeName'),vessel:[value('vessel'),value('voyage')].filter(Boolean).join(' '),
      etd:value('etd')||value('originalEtd'),eta:finalPod?value('podEta'):'',containerText:value('containers'),
      ...(ilogPorts?{latestEtd:value('etd'),originalEtd:value('originalEtd'),vesselName:value('vessel'),voyage:value('voyage'),
        pol:value('pol')||ilogPorts.pol||'',pod:value('pod')||ilogPorts.pod||'',del}:{})};
  }
  function taskMarkers(remark){
    return String(remark||'').split(/\r?\n|\\r\\n|\\n/i).map(line=>line.trim().match(/^ASSISTANT TASK:\s*(.+)$/i)?.[1]?.trim()).filter(Boolean);
  }
  function matches(row,expected){
    const previous=expected.identifiers||{};
    if(identifiers.some(k=>previous[k]&&row[k]&&previous[k]!==row[k]))return false;
    const mark=String(expected.taskId||'').toUpperCase(),marks=taskMarkers(row.remark).map(mark=>mark.toUpperCase());
    if(marks.length&&(marks.length!==1||marks[0]!==mark))return false;
    const marker=!!mark&&marks.includes(mark);
    if(previous.siteBookingNo&&row.siteBookingNo&&previous.siteBookingNo!==row.siteBookingNo){
      if(!marker||!(/^EGBK/i.test(previous.siteBookingNo)||/^BKSIT/i.test(row.siteBookingNo)))return false;
    }
    return [...identifiers,'siteBookingNo'].some(k=>row[k]&&previous[k]===row[k])||marker;
  }
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const all=(scope,selector)=>Array.from(scope.querySelectorAll(selector));
  const visible=el=>!!el?.getClientRects?.().length&&root.getComputedStyle(el).visibility!=='hidden';
  const read=el=>String(el?.innerText||el?.textContent||'').trim();
  function isListPage(){
    try{
      const current=new URL(root.location?.href);
      return current.origin==='https://ebusiness.sitcline.com'&&current.hash.split('?')[0]==='#'+path;
    }catch{return false;}
  }
  function materialsUrl(value,{historyLookup=false}={}){
    try{
      const parsed=new URL(value,root.location?.href||url);
      const [route,query]=parsed.hash.split('?');
      const params=new URLSearchParams(query);
      if(parsed.origin==='https://ebusiness.sitcline.com'&&!parsed.username&&!parsed.password&&parsed.pathname==='/'&&route===materialPath&&
        params.getAll('id').length===1&&/^\d+$/.test(params.get('id'))&&
        params.getAll('type').length===1&&(historyLookup===true?/^(look|edit)$/i:/^look$/i).test(params.get('type')))return parsed.href;
    }catch{}
    return '';
  }
  function listForms(){
    return all(root.document,'.app-container-sitc form.listQuery-container').filter(el=>visible(el)&&
      all(el,'.el-form-item__label').some(label=>columnMatches('booking',read(label))));
  }
  function listForm(){
    const forms=listForms();
    return forms.length===1?forms[0]:null;
  }
  const listBusy=scope=>all(scope,'.el-loading-mask').some(visible);
  async function until(check,message,timeout=12000){
    const end=Date.now()+timeout;
    do{const value=check();if(value)return value;await delay(90);}while(Date.now()<end);
    throw Error(message);
  }
  function rows(scope,route,ilog=false,withElements=false){
    const tables=all(scope,'.table-container-new .el-table').filter(visible);
    const table=tables.length===1?tables[0]:null;
    const head=table?.querySelector('.el-table__header-wrapper thead tr');
    const headers=head?all(head,'th').map(th=>read(th.querySelector('.cell')||th)):[];
    const visibleRows=head?all(table,'.el-table__body-wrapper > table > tbody > tr.el-table__row').filter(visible):[];
    if(ilog||withElements){
      const recognized=['booking','status'].every(key=>headers.filter(label=>columnMatches(key,label)).length===1);
      if(!recognized)throw Error('无法识别「我的订舱」的订舱号和状态列表。');
      const empty=all(table,'.el-table__empty-text').some(el=>visible(el)&&/^(No Data|No Records|暂无数据|无数据)$/i.test(read(el)));
      if(!visibleRows.length&&!empty)throw Error('「我的订舱」列表尚未就绪，请加载后重试。');
    }
    const combinedPortColumn=label=>columnMatches('ports',label)||ilog&&columnMatches('ports',String(label||'').replace(/→|->/g,' '));
    const combinedPortCount=ilog?headers.filter(combinedPortColumn).length:0;
    const bookingColumn=headers.findIndex(label=>columnMatches('booking',label));
    return visibleRows.map((tr,index)=>{
      const ilogPorts=ilog?{}:undefined;
      const cells=Array.from(tr.cells).map((td,i)=>{
        const cell=td.querySelector('.main-status')||td.querySelector('.cell')||td;
        if(combinedPortColumn(headers[i])){
          const pair=all(cell,':scope > span');
          if(pair.length!==2)return '';
          if(combinedPortCount===1){
            ilogPorts.pol=read(pair[0]);
            ilogPorts.pod=read(pair[1]);
          }
          return read(pair[1]);
        }
        return columnMatches('remark',headers[i])?cell.textContent:read(cell);
      });
      const data=readRow(headers,cells,route,ilogPorts);
      return withElements?{data,element:tr,index,table,bookingColumn,rowCount:visibleRows.length}:data;
    });
  }
  function recordForRow(row,ids){
    const recordIdentity=Object.fromEntries([...identifiers,'siteBookingNo'].filter(k=>row[k]).map(k=>[k,row[k]]));
    if(!Object.keys(recordIdentity).length)return null;
    const {remark,containerText,...record}=row;
    // A missing value retained for matching is not an identifier seen on this page.
    const lookupOnlyIdentifiers=identifiers.filter(k=>!record[k]&&ids[k]);
    for(const key of lookupOnlyIdentifiers)record[key]=ids[key];
    const containers=root.ShipmentCore?.parseText('Container Type& Quantity: '+containerText).containers||[];
    return {...record,containers,confirmationVerified:/^(?:ACCEPTED|CONFIRMED|BOOKING CONFIRMED|订舱已确认|确认订舱|已确认)$/i.test(record.status),
      source:{kind:'sitc-visible',verified:true,recordIdentity,...(lookupOnlyIdentifiers.length?{lookupOnlyIdentifiers}:{}),taskMarker:taskMarkers(remark)[0],url:root.location.href,observedAt:new Date().toISOString()}};
  }
  function captureVisible(expected){
    if(!isListPage())return {ok:false,error:'请在 SITC 打开同票详情或「我的订舱」。'};
    const ids=expected?.identifiers||{};
    if(ids.draftId)return {ok:false,error:'请在 SITC 打开同票草稿详情后继续跟踪。'};
    if(![...identifiers,'siteBookingNo'].some(key=>ids[key]))return {ok:false,error:'只读跟踪需要本票已核实的订舱或提单编号。'};
    const form=listForm(),scope=form?.closest('.app-container-sitc');
    if(!scope)return {ok:false,error:'「我的订舱」页面尚未就绪，请在 SITC 核对后重试。'};
    if(form.querySelector('i.el-icon-s-operation'))return {ok:false,error:'请将 SITC「我的订舱」切换到列表模式后重试。'};
    if(listBusy(scope))return {ok:false,error:'「我的订舱」列表正在加载，请稍后重试。'};
    // Match only rows the employee can already see. Do not initiate a search or change the view.
    const matching=rows(scope,expected.route).filter(row=>matches(row,expected)).map(row=>recordForRow(row,ids)).filter(Boolean);
    if(matching.length!==1)return {ok:false,error:matching.length?'同一标识匹配多条记录，暂停关联。':'当前页面未找到明确对应的记录；请打开同票详情或列表。'};
    return {ok:true,record:matching[0]};
  }
  function recordForIlogRow(row,ids={}){
    const bill=siteNumber(row.billOfLadingNo);
    const billOfLadingNo=bill.toUpperCase()===row.siteBookingNo.toUpperCase()?'':bill;
    const {containerText}=row;
    // ShipmentCore reads quantity before equipment type. A list cell can show it in either order.
    const normalizedContainers=containerText.replace(/(^|[,;+、\n]\s*)(\d{2}[A-Z0-9]{2,3})\s*[x×*]\s*(\d+)(?=\s*(?:$|[,;+、\n]))/gi,'$1$3*$2');
    return {...recordForRow({...row,billOfLadingNo,containerText:normalizedContainers},ids),containerText};
  }
  function inputFor(form,key){
    const items=all(form,'.el-form-item').filter(el=>columns[key].some(a=>norm(a)===norm(read(el.querySelector('.el-form-item__label')))));
    if(items.length!==1)throw Error('我的订舱查询栏未能识别。');
    // 提单号 / B/L NO. is an Element UI el-textarea (el-input--mini); its textarea is the box to fill.
    const input=items[0].querySelector('.el-textarea textarea')||items[0].querySelector('textarea, input:not([type=hidden])');
    if(!input)throw Error('我的订舱查询栏未能识别。');
    return input;
  }
  function enter(input,value){
    input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));input.blur();
  }
  async function search(scope,form,key,value,referenceDay,route,ilog=false,withElements=false){
    const range=form.querySelector('.el-date-editor--daterange');
    if(key==='remark'){
      const radio=all(form,'label.el-radio').find(el=>columns.siteCreatedAt.some(a=>norm(read(el))===norm(a)));
      if(!radio)throw Error('我的订舱查询栏未能识别。');
      radio.click();await delay(100);
      if(referenceDay){
        const when=new Date(referenceDay);
        const inputs=range?all(range,'.el-range-input'):[];
        if(Number.isFinite(+when)&&inputs.length===2){
          const days=[-1,1].map(delta=>{const day=new Date(when);day.setDate(day.getDate()+delta);return [day.getFullYear(),String(day.getMonth()+1).padStart(2,'0'),String(day.getDate()).padStart(2,'0')].join('-');});
          enter(inputs[0],days[0]);enter(inputs[1],days[1]);await delay(120);
          if(inputs.some((input,i)=>input.value!==days[i]))throw Error('我的订舱日期范围未能核实。');
        }
      }
    }else if(range&&all(range,'.el-range-input').some(input=>input.value)){
      range.dispatchEvent(new MouseEvent('mouseenter'));await delay(80);
      const clear=range.querySelector('.el-range__close-icon.el-icon-circle-close');
      if(!clear)throw Error('我的订舱日期范围未能清除。');
      clear.click();await until(()=>all(range,'.el-range-input').every(input=>!input.value),'我的订舱日期范围未能清除。',2000);
    }
    const input=inputFor(form,key);
    // A booking search and a B/L search must not narrow each other.
    for(const other of ['booking','bill'].filter(name=>name!==key)){
      let box=null;
      try{box=inputFor(form,other);}catch{}
      if(box&&String(box.value||'').trim())enter(box,'');
    }
    enter(input,value);
    const buttons=all(form,'button').filter(el=>visible(el)&&/^(查询|Search)$/i.test(read(el)));
    if(buttons.length!==1)throw Error('我的订舱查询栏未能识别。');
    const busy=()=>listBusy(scope)||buttons[0].disabled||
      all(scope,'[aria-busy="true"].table-container-new,.table-container-new [aria-busy="true"]').some(visible);
    const incomplete='我的订舱查询尚未完成。';
    await until(()=>!busy(),incomplete);
    const snapshot=()=>{
      if(!isListPage()||listForm()!==form||input.isConnected===false||
          String(input.value||'').trim().toUpperCase()!==String(value).trim().toUpperCase()){
        throw Error('SITC 查询列表已变化，请重新查询本票。');
      }
      try{
        const entries=rows(scope,route,ilog,true),data=entries.map(row=>row.data);
        return {result:withElements?entries:data,signature:JSON.stringify(data)};
      }catch{return null;}
    };
    const previous=snapshot();
    // Element UI can reuse unchanged table rows for successive server responses.
    // Observe the loading mask as well as result rows, including changes between polling ticks.
    let activity=false;
    const observer=new MutationObserver(mutations=>{
      for(const change of mutations){
        const target=change.target.nodeType===1?change.target:change.target.parentElement;
        const loading=target?.closest('.el-loading-mask')||[...change.addedNodes,...change.removedNodes].some(n=>n.nodeType===1&&n.matches('.el-loading-mask'));
        const table=target?.closest('.el-table__body-wrapper');
        const busyTransition=change.type==='attributes'&&(
          change.attributeName==='aria-busy'&&(change.oldValue==='true'||target?.getAttribute('aria-busy')==='true')||
          change.attributeName==='disabled'&&target===buttons[0]||
          change.attributeName==='class'&&(/\bel-loading-parent--relative\b/.test(change.oldValue||'')||target?.classList?.contains('el-loading-parent--relative')));
        if(loading||busyTransition||(table&&change.type!=='attributes'))activity=true;
      }
    });
    observer.observe(scope,{childList:true,subtree:true,characterData:true,attributes:true,attributeOldValue:true,
      attributeFilter:['style','class','aria-busy','disabled']});
    try{
      buttons[0].click();
      await until(()=>{
        if(activity||busy())return true;
        const current=previous?snapshot():null;
        return current&&current.signature!==previous.signature;
      },incomplete);
      // A visible, unchanged result is not query evidence. Once the request starts,
      // wait for the result table to finish loading and settle before using its rows.
      let last=null,changedAt=0;
      return await until(()=>{
        const current=busy()?null:snapshot();
        if(!current||current.signature!==last){
          last=current?.signature??null;
          changedAt=Date.now();
          return null;
        }
        return Date.now()-changedAt>=180?current.result:null;
      },incomplete,25000);
    }finally{observer.disconnect();}
  }
  async function lookup(expected){
    if(!isListPage())throw Error('请登录 SITC 后刷新号码。');
    if(!/^[A-Z0-9_-]{1,160}$/i.test(expected?.taskId||''))throw Error('缺少本票任务标记。');
    // The DOM can still hold yesterday's blank B/L while the list redraws.
    // A complete exact-number result can be verified independently of that view.
    const ids=expected.identifiers||{};
    const known=siteNumber(ids.siteBookingNo||ids.carrierBookingNo||'');
    if(known&&!ids.draftId&&!expected.lookupReference){
      const row=await findHistoryApiRow(known,'',{rejectDuplicates:true});
      if(!isListPage())throw Error('SITC 查询列表已变化，请重新查询本票。');
      const record=row&&recordFromHistoryApi(row,apiBookingStatus(row.status),ids);
      if(record&&record.siteBookingNo===known){
        if(!matches({...record,remark:apiText(row.remark)},expected))throw Error('当前结果与本票编号不一致，不能关联其他申请。');
        if(record.source.recordIdentity.billOfLadingNo&&/^[A-Z0-9][A-Z0-9\-/]{3,39}$/i.test(record.billOfLadingNo)&&
           !/^(?:DRAFT|草稿)$/i.test(record.status))return {ok:true,record};
      }
    }
    const form=await until(()=>listForms()[0],'请登录 SITC 后刷新号码。');
    const scope=form.closest('.app-container-sitc');
    const listMode=form.querySelector('i.el-icon-s-operation');
    if(listMode&&visible(listMode))listMode.click();
    await until(()=>all(scope,'.table-container-new .el-table').some(visible),'我的订舱列表未加载。');
    // A manually supplied number only narrows this read. Keep the original
    // identifiers and task marker as the independent link to the booking.
    const hint=expected.lookupReference;
    const number=hint||ids.siteBookingNo||ids.carrierBookingNo||ids.billOfLadingNo;
    const key=hint?(expected.lookupWebsite||/^(EGBK|BKSIT)/i.test(hint)?'booking':'bill'):number?(ids.siteBookingNo||ids.carrierBookingNo?'booking':'bill'):'remark';
    const automaticLock=expected.trackingMode==='until-lock';
    const find=async (field,value,referenceDay)=>{
      const results=await search(scope,form,field,value,referenceDay,expected.route,automaticLock);
      if(automaticLock&&all(scope,'.el-pagination button.btn-prev, .el-pagination button.btn-next').some(el=>visible(el)&&!el.disabled)){
        throw Error('SITC 跟踪查到多页结果，无法核实唯一同票，请在我的订舱核对。');
      }
      return results.filter(row=>matches(row,expected)&&(!hint||[...identifiers,'siteBookingNo'].some(k=>row[k]===hint)));
    };
    let candidates=await find(key,number||'ASSISTANT TASK: '+expected.taskId.toUpperCase(),expected.referenceDay);
    if(!candidates.length&&key==='remark'&&ids.applicationNo){
      enter(inputFor(form,'remark'),'');
      candidates=await find('booking',ids.applicationNo);
    }else if(!hint&&!candidates.length&&key==='booking'&&ids.siteBookingNo&&!ids.carrierBookingNo){
      enter(inputFor(form,key),'');
      candidates=await find('remark','ASSISTANT TASK: '+expected.taskId.toUpperCase(),expected.referenceDay);
    }
    if(candidates.length>1)throw Error('我的订舱返回多条同票记录，请核对编号。');
    const row=candidates[0];
    if(!row)return {ok:true,pending:true};
    // A BK NO. can change from EGBK to BKSIT. Only a uniquely matched task marker bridges the two.
    const record=recordForRow(row,ids);
    return record?{ok:true,record}:{ok:true,matched:true,siteCreatedAt:row.siteCreatedAt,status:row.status};
  }
  // The booking list's read-only search returns the ID used by the shipping-instruction endpoint.
  async function readSiteApi(path,{method='GET',body,timeoutMs=siRecordTimeout,bare=false}={}){
    if(typeof root.fetch!=='function')return null;
    try{
      const token=decodeURIComponent((String(root.document?.cookie||'').split(/;\s*/).find(part=>part.startsWith('Booking-Token='))||'').slice(14));
      const signal=root.AbortSignal?.timeout?.(timeoutMs);
      const response=await root.fetch(path,{method,credentials:'include',headers:{...(body?{'Content-Type':'application/json;charset=UTF-8'}:{}),
        ...(token?{Authorization:token}:{})},...(body?{body:JSON.stringify(body)}:{}),...(signal?{signal}:{})});
      if(!response?.ok)return null;
      const result=await response.json();
      if(bare&&result&&result.success===undefined&&!result.errorCode)return result;
      return result?.success===true?result.data:null;
    }catch{return null;}
  }
  async function findHistoryApiRow(bookingNo,billOfLadingNo,{byBill=false,rejectDuplicates=false}={}){
    const query={pol:'',pod:'',bkNo:byBill?'':bookingNo,etd:'',etdTo:'',currentPage:1,pageSize:100,blNo:byBill?billOfLadingNo:'',remark:'',status:'',vesselCode:'',
      vesselName:'',vesselNameCn:'',voyageNo:'',voyageLeg:'',createdFrom:'',createdTo:'',preLock:''};
    const data=await readSiteApi('/api/ebusiness/webBookingHeadCom/searhBookingHeadWebComHistory',{method:'POST',body:query});
    const total=data?.totalRecord??data?.total;
    if(!Array.isArray(data?.records)||data.records.length>query.pageSize||
      (total!=null&&Number(total)!==data.records.length)||
      (total==null&&data.records.length===query.pageSize))return null;
    const matches=data.records.filter(row=>row&&(byBill?sameReference(row.blNo,billOfLadingNo):sameReference(row.bkNo,bookingNo)));
    if(rejectDuplicates&&matches.length>1)throw Error('我的订舱返回多条同票记录，请核对编号。');
    if(matches.length!==1)return null;
    const [row]=matches;
    if(billOfLadingNo&&!sameReference(row.blNo,billOfLadingNo))return null;
    return row;
  }
  // 按船名/航次/方向查「我的订舱」：与页面「查询」相同的只读列表接口，不限开航/创建日期，逐页取全。只读，不提交、不修改任何订舱。
  const sailingPageSize=100,sailingMaxPages=60;
  const sailingCancelled=status=>/CANCEL|取消/i.test(String(status||''));
  async function searchSailingPages(vessel,voyage,leg,field){
    const rows=[];
    for(let page=1;page<=sailingMaxPages;page++){
      const query={pol:'',pod:'',bkNo:'',etd:'',etdTo:'',currentPage:page,pageSize:sailingPageSize,blNo:'',remark:'',status:'',
        vesselCode:field==='code'?vessel:'',vesselName:field==='name'?vessel:'',vesselNameCn:'',voyageNo:voyage,voyageLeg:leg,
        createdFrom:'',createdTo:'',preLock:''};
      const data=await readSiteApi('/api/ebusiness/webBookingHeadCom/searhBookingHeadWebComHistory',{method:'POST',body:query,timeoutMs:20000});
      if(!Array.isArray(data?.records))throw Error('SITC「我的订舱」列表接口没有返回可核实的数据，请确认 SITC 已登录后重试。');
      rows.push(...data.records.filter(row=>row&&typeof row==='object'));
      const total=Number(data.totalRecord??data.total);
      if(Number.isFinite(total)&&total>=0?rows.length>=total:data.records.length<sailingPageSize)return rows;
      if(!data.records.length)throw Error('SITC「我的订舱」分页数据不完整，请稍后重试。');
    }
    throw Error('该船名航次在 SITC 的订舱超过 '+sailingPageSize*sailingMaxPages+' 条，请缩小查询范围。');
  }
  const sailingMaterialsBudget=40000;
  async function searchSailingForIlog({vessel,voyage,direction,includeMaterials}={}){
    try{
      const ship=String(vessel||'').trim().toUpperCase();
      const leg=String(direction||'').trim().toUpperCase();
      let trip=String(voyage||'').trim().toUpperCase();
      if(!leg&&/^\d+[NSEW]$/.test(trip))return searchSailingForIlog({vessel:ship,voyage:trip.slice(0,-1),direction:trip.slice(-1),includeMaterials});
      if(!/^[A-Z0-9][A-Z0-9 .-]{0,39}$/.test(ship))throw Error('请填写船名（如 STND）。');
      if(!/^[A-Z0-9-]{1,12}$/.test(trip))throw Error('请填写航次（如 2627）。');
      if(leg&&!/^[NSEW]$/.test(leg))throw Error('方向只能是 N、S、E 或 W。');
      if(!isListPage())throw Error('请登录 SITC 并打开「我的订舱」。');
      const sameShip=row=>[row.vesselCode,row.vesselName,row.vesselNameCn].some(value=>sameReference(value,ship));
      const sameTrip=row=>{
        const no=apiText(row.voyageNo).toUpperCase(),rowLeg=apiText(row.voyageLeg).toUpperCase();
        return leg?(no===trip&&(!rowLeg||rowLeg===leg))||no===trip+leg:no===trip||no.replace(/[NSEW]$/,'')===trip;
      };
      // 船名框可能对应船舶代码或英文船名：先按代码查，查不到再按船名查；接口忽略的条件在本地再核对一遍。
      let found=[];
      for(const field of ['code','name']){
        found=(await searchSailingPages(ship,trip,leg,field)).filter(row=>sameShip(row)&&sameTrip(row));
        if(found.length)break;
      }
      let dictionary=null;
      if(found.some(row=>!apiBookingStatus(row.status)&&/^\d+$/.test(apiText(row.status))))dictionary=await siDictionary(['BOOKING_WEB_STATUS_COM']);
      const seen=new Set(),bookings=[];
      for(const row of found){
        const code=apiText(row.status);
        const status=apiBookingStatus(code)||siDictionaryLabel(dictionary,'BOOKING_WEB_STATUS_COM',code)||code;
        const record=recordFromHistoryApi(row,status);
        if(!record||seen.has(record.siteBookingNo.toUpperCase()))continue;
        seen.add(record.siteBookingNo.toUpperCase());
        bookings.push({record,cancelled:sailingCancelled(status),locked:lockedStatus(status),detailUrl:detailUrlForApiRow(row)});
      }
      // 补料 of each locked booking with its B/L is read here, in this one tab, through the same SI endpoint as the SI page
      // (read only, a few at a time, within a time budget). A booking not read here is read later in its own background tab.
      if(includeMaterials===true){
        const pending=bookings.filter(entry=>!entry.cancelled&&entry.locked&&entry.detailUrl&&entry.record.billOfLadingNo);
        const until=Date.now()+sailingMaterialsBudget;
        const worker=async()=>{
          for(let entry=pending.shift();entry&&Date.now()<until;entry=pending.shift()){
            try{
              const detail=await readApiMaterials(entry.detailUrl,entry.record,false,{dictionaryTimeoutMs:3000});
              if(detail?.materials&&!detail.readOnly)entry.materials=detail.materials;
            }catch{}
          }
        };
        await Promise.all([worker(),worker(),worker(),worker()]);
      }
      return {ok:true,query:{vessel:ship,voyage:trip,direction:leg},bookings};
    }catch(error){return {ok:false,error:error.message};}
  }
  function detailUrlForApiRow(row,{historyLookup=false}={}){
    const id=String(row?.bookingHeadWebComId??'').trim();
    return /^\d+$/.test(id)?materialsUrl('https://ebusiness.sitcline.com/#/bookingSpace/bookMaterialsDetail?id='+id+'&type=Look',{historyLookup}):'';
  }
  const sameReference=(left,right)=>String(left??'').trim().toUpperCase()===String(right??'').trim().toUpperCase();
  const apiText=value=>typeof value==='number'||typeof value==='string'?String(value).trim():'';
  // SITC SI special cargo rows as "label：value" lines. Record keys and audit columns are left out; known names get Chinese labels.
  const reeferLabels=[[/humid/i,'湿度'],[/vent/i,'通风'],[/flash/i,'闪点'],[/^un(?:no|number|code)?$/i,'UN 号'],
    [/(?:imo|imdg|dg).*class|^class/i,'危险品等级'],[/proper|shipping.*name|psn/i,'运输品名'],[/chem/i,'化学品名'],
    [/marine|pollut/i,'海运污染'],[/label/i,'标签'],[/pack.*group|^pg$/i,'包装等级'],[/unit/i,'单位'],[/temp/i,'温度'],
    [/(?:over|oog)?.*length|^ol$/i,'超长'],[/(?:over|oog)?.*width|^ow$/i,'超宽'],[/(?:over|oog)?.*height|^oh$/i,'超高'],
    [/(?:cntr|container).*(?:no|number)/i,'箱号'],[/(?:cntr|container|ctn).*(?:type|size)/i,'箱型'],[/remark/i,'备注']];
  const reeferSkip=/(?:^id|Id|ID|Uuid|uuid)$|^(?:create|update|modify|del|is_?del|version|tenant|sort|seq|bk|booking)/i;
  function detailLines(rows){
    return [...new Set(rows.filter(row=>row&&typeof row==='object'&&!Array.isArray(row)).map(row=>Object.entries(row)
      .filter(([key,value])=>!reeferSkip.test(key)&&!/(?:token|password|secret|auth|key$)/i.test(key)&&apiText(value)&&!/^(?:null|undefined)$/i.test(apiText(value)))
      .map(([key,value])=>(reeferLabels.find(([pattern])=>pattern.test(key))?.[1]||key)+'：'+apiText(value)).join('，'))
      .filter(Boolean))].slice(0,32);
  }
  const apiVoyage=(voyage,leg)=>voyage&&/^[NSEW]$/i.test(leg)&&!/^[A-Z0-9-]+[A-Z]$/i.test(voyage)?voyage+leg.toUpperCase():voyage;
  function apiBookingStatus(value){
    const status=apiText(value);
    const labels=['PENDING','ACCEPTED','WAITING','CANCELED','BKG LOCKED','BKG UNLOCKED','M/F COMPLETED','FRT COMPLETED',
      'CHANGING','CANCELING','DRAFT','APPLYING','M/F LOCKED'];
    return /^\d+$/.test(status)?labels[Number(status)]||'':/^[a-z\u4e00-\u9fff][\w /\u4e00-\u9fff]{0,39}$/i.test(status)?status:'';
  }
  function recordFromHistoryApi(row,status,ids={}){
    const siteBookingNo=siteNumber(apiText(row?.bkNo));
    if(!siteBookingNo||!status)return null;
    const bill=siteNumber(apiText(row.blNo));
    const vesselName=apiText(row.vesselName),voyage=apiVoyage(apiText(row.voyageNo),apiText(row.voyageLeg));
    const latestEtd=apiText(row.etdLatest),originalEtd=apiText(row.latestEtdPol||row.etd);
    return recordForIlogRow({siteBookingNo,...official(siteBookingNo),billOfLadingNo:/^(?:BKSIT|EGBK)/i.test(bill)?'':bill,status,
      remark:apiText(row.remark),siteCreatedAt:apiText(row.createTime),routeName:apiText(row.serviceLineCode||row.lane),
      latestEtd,originalEtd,vesselName,vesselCode:apiText(row.vesselCode),voyage,vessel:[vesselName,voyage].filter(Boolean).join(' '),
      etd:latestEtd||originalEtd,eta:'',containerText:apiText(row.crnt),
      pol:apiText(row.pol),pod:apiText(row.pod),del:apiText(row.del)},ids);
  }
  function openIlogMaterials({data,element,index,table,bookingColumn,rowCount},{historyLookup=false,listUrl='',backgroundRead=false}={}){
    if(backgroundRead&&listUrl)return {detailUrl:listUrl};
    const actionNames=['查看/编辑补料','查看补料','S/I/Modify','View/Edit SI','View SI','View/Edit Shipping Instruction','View Shipping Instruction'];
    const matchesActionLabel=el=>{
      const name=read(el).replace(/[\uE000-\uF8FF]/g,'').trim()||el.getAttribute?.('aria-label')||el.getAttribute?.('title');
      return actionNames.some(label=>norm(label)===norm(name));
    };
    const findActions=row=>all(row,'a,button,[role="menuitem"]').filter(el=>visible(el)&&!el.disabled&&el.getAttribute?.('aria-disabled')!=='true'&&
      matchesActionLabel(el));
    let actions=findActions(element);
    if(!actions.length){
      // Element UI renders the fixed operation column in a separate clone.
      // Its row index follows the body table that supplied the booking identity.
      const fixed=all(table,':scope > .el-table__fixed-right .el-table__fixed-body-wrapper > table > tbody > tr.el-table__row').filter(visible);
      const row=fixed.length===rowCount?fixed[index]:null;
      const copiedBooking=siteNumber(read(row?.cells?.[bookingColumn]));
      if(row&&(!copiedBooking||copiedBooking.toUpperCase()===data.siteBookingNo.toUpperCase()))actions=findActions(row);
    }
    if(actions.length!==1)throw Error('未能在该订舱行找到唯一的查看补料入口，请核对 SITC 列表。');
    const action=actions[0],link=action.getAttribute?.('href')?.trim();
    if(link&&!/^(?:#|javascript:\s*;?|javascript:void\(0\);?)$/i.test(link)){
      const detailUrl=materialsUrl(link,{historyLookup});
      if(!detailUrl)throw Error(historyLookup?'该订舱行的补料入口不是可核实的 SITC 补料明细。':'该订舱行的补料入口不是 SITC 只读明细。');
      return {detailUrl};
    }
    if(listUrl)return {detailUrl:listUrl};
    if(backgroundRead)throw Error('SITC 未返回可在后台打开的补料明细地址，请稍后重试。');
    if(action.isConnected===false)throw Error('SITC 查看补料入口已变化，请重新查询本票。');
    const rect=action.getBoundingClientRect?.();
    const hit=rect&&root.document.elementFromPoint?.(rect.x+rect.width/2,rect.y+rect.height/2);
    // Element UI wraps its slot in a span; SITC binds the list click on the inner text span.
    const labels=[...new Set([action.firstElementChild,...all(action,'span')])].filter(label=>
      label?.tagName==='SPAN'&&visible(label)&&matchesActionLabel(label)&&typeof label.click==='function');
    const deepest=labels.filter(label=>!labels.some(other=>label!==other&&label.contains?.(other)));
    const target=deepest.length===1?deepest[0]:
      hit&&action.contains?.(hit)&&typeof hit.click==='function'?hit:action;
    target.click();
    return {detailOpened:true};
  }
  // With searchBill the B/L is entered in the 提单号 box itself and the booking is the one result row that carries it.
  async function verifyLockedForIlog(bookingNo,{openMaterials=false,includeMaterials=false,billOfLadingNo,historyLookup=false,searchBill=false,backgroundRead=false}={}){
    try{
      const historical=historyLookup===true;
      const byBill=searchBill===true;
      const acceptStatus=historical?status=>!!String(status||'').trim():lockedStatus;
      let number=typeof bookingNo==='string'&&siteNumber(bookingNo.trim());
      const expectedBill=typeof billOfLadingNo==='string'&&siteNumber(billOfLadingNo.trim());
      if(billOfLadingNo!==undefined&&!expectedBill||byBill&&!expectedBill)throw Error('缺少可核实的 SITC 提单号。');
      if(!byBill&&!number)throw Error('缺少可核实的 SITC 订舱号。');
      if(!isListPage())throw Error('请登录 SITC 并打开「我的订舱」。');
      const needsMaterials=openMaterials||includeMaterials;
      if(backgroundRead){
        const apiRow=await findHistoryApiRow(number,expectedBill,{byBill});
        const code=apiText(apiRow?.status);
        const status=apiBookingStatus(code)||(/^\d+$/.test(code)?siHistoryStatus(await siDictionary(['BOOKING_WEB_STATUS_COM']),code):'');
        const record=recordFromHistoryApi(apiRow,status);
        if(record){
          if(!acceptStatus(record.status))throw Error('SITC 当前订舱记录已不处于锁定状态。');
          if(!needsMaterials)return {ok:true,record};
          if(!historical&&!record.billOfLadingNo)throw Error('该锁定单缺少可核实的提单号，无法读取补料明细。');
          const detailUrl=detailUrlForApiRow(apiRow,{historyLookup:historical});
          if(detailUrl){
            const detail=await readApiMaterials(detailUrl,record,historical);
            if(!isListPage())throw Error('SITC 查询列表已变化，请重新查询本票。');
            return {ok:true,record,detailUrl,...(detail&&(!detail.readOnly||historical)?detail:{}),
              ...(detail?.missing?.length?{apiMissing:detail.missing}:!detail?{apiMissing:['补料接口无数据']}:{})};
          }
        }
      }
      const form=await until(listForm,'「我的订舱」页面尚未就绪，请在 SITC 核对后重试。');
      const scope=form.closest('.app-container-sitc');
      const listMode=form.querySelector('i.el-icon-s-operation');
      if(listMode&&visible(listMode))listMode.click();
      await until(()=>all(scope,'.table-container-new .el-table').some(visible),'我的订舱列表未加载。');
      let results;
      if(byBill){
        try{results=await search(scope,form,'bill',expectedBill,undefined,undefined,true,true);}
        catch(error){
          if(error.message==='我的订舱查询栏未能识别。')throw Error('SITC「我的订舱」查询栏找不到「提单号」输入框，无法按提单号查询，请改用订舱号。');
          throw error;
        }
        if(all(scope,'.el-pagination button.btn-prev, .el-pagination button.btn-next').some(el=>visible(el)&&!el.disabled)){
          throw Error('提单号 '+expectedBill+' 在 SITC「我的订舱」查到多页记录，请改用订舱号查询。');
        }
        const hits=results.filter(({data})=>siteNumber(data.billOfLadingNo).toUpperCase()===expectedBill.toUpperCase());
        const bookings=[...new Set(hits.map(({data})=>data.siteBookingNo.toUpperCase()))];
        if(!bookings.length)throw Error('SITC「我的订舱」没有提单号为 '+expectedBill+' 的订舱，请核对提单号。');
        if(bookings.length>1)throw Error('提单号 '+expectedBill+' 在 SITC 查到多票订舱（'+bookings.join('、')+'），请改用订舱号查询。');
        number=hits[0].data.siteBookingNo;
      }else{
        results=await search(scope,form,'booking',number,undefined,undefined,true,true);
        if(all(scope,'.el-pagination button.btn-prev, .el-pagination button.btn-next').some(el=>visible(el)&&!el.disabled)){
          throw Error('订舱号查询返回多页，请在 SITC 核对。');
        }
      }
      const candidates=results.filter(({data})=>data.siteBookingNo.toUpperCase()===number.toUpperCase());
      if(candidates.length>1)throw Error('我的订舱返回多条同一订舱号的记录，请在 SITC 核对。');
      const matched=candidates[0];
      if(!matched)throw Error('我的订舱未返回可核实的相同订舱号，请在 SITC 核对。');
      if(!acceptStatus(matched.data.status))throw Error(byBill&&!historical?'提单号 '+expectedBill+' 对应的订舱 '+number+' 不处于锁定状态。':
        historical?'SITC 当前订舱行的状态尚无法核实。':'SITC 当前订舱记录已不处于锁定状态。');
      const record=recordForIlogRow(matched.data);
      if(expectedBill&&record.billOfLadingNo.toUpperCase()!==expectedBill.toUpperCase()){
        throw Error('SITC 锁定单的提单号已变化，请重新查询本票。');
      }
      if(!needsMaterials)return {ok:true,record};
      if(!historical&&!record.billOfLadingNo)throw Error('该锁定单缺少可核实的提单号，无法读取补料明细。');
      // The fixed operation column can still be redrawn when the query loading mask first clears.
      await delay(800);
      if(!isListPage()||listForm()!==form||listBusy(scope))throw Error('SITC 查询列表已变化，请重新查询本票。');
      const current=rows(scope,undefined,true,true).filter(({data})=>data.siteBookingNo.toUpperCase()===number.toUpperCase());
      const latest=current.length===1&&acceptStatus(current[0].data.status)?recordForIlogRow(current[0].data):null;
      if(!latest||latest.billOfLadingNo.toUpperCase()!==record.billOfLadingNo.toUpperCase()||
        (historical&&norm(latest.status)!==norm(record.status))){
        throw Error('SITC '+(historical?'订舱行':'锁定单')+'的订舱号、状态或提单号已变化，请重新查询本票。');
      }
      const apiRow=await findHistoryApiRow(number,latest.billOfLadingNo);
      const listUrl=detailUrlForApiRow(apiRow,{historyLookup:historical});
      return {ok:true,record:latest,...openIlogMaterials(current[0],{historyLookup:historical,listUrl,backgroundRead})};
    }catch(error){return {ok:false,error:error.message};}
  }

  const shipmentFields={
    vesselVoyage:['船名航次','VVL','Vessel/Voyage'],etd:['开航时间','POL ETD'],eta:['抵港时间','POD ETA'],
    por:['起始港','接货地','POR'],pol:['装货港','起运港','POL'],pod:['卸货港','POD'],del:['目的港','交货地','DEL'],
    transportTerms:['运输条款','Transport Terms'],paymentTerm:['付费方式','Pay Type','Payment Term'],
    paymentPlace:['付费地点','Pay Place','Payment Place'],documentType:['单证类型','Bill Type','Document Type'],
    bookingType:['订舱类型','Booking Type'],bookingParty:['订舱方','Booking Party'],sales:['业务员','Sales','Salesman'],
    actualShipper:['实际发货人','Actual Shipper'],bookingContact:['订舱负责人','Booking Contact'],
    bookingPhone:['订舱电话','Booking Phone'],remark:['备注','订舱备注','Remark','Booking Remark'],priceRemark:['价格备注','Price Remark'],
    serviceContract:['船开前协议号','协议号','运价协议号','S/C No','Service Contract No','Agreement No'],
    freeTime:['F/T审批号','FT审批号','F/T No','Free Time No'],
    seaWaybillAgreement:['海运单协议号','Sea Waybill Agreement No'],cargoType:['货物类型','Cargo Type']
  };
  const cargoFields={
    description:['货描','货物描述','Cargo Desc','Cargo Description'],marks:['唛头','Shipping Mark','Shipping Marks'],
    quantity:['件数','Package Count','Quantity'],grossWeight:['毛重(KGS)','总毛重(KGS)','Total Gross Weight for All Containers(KGS)','Gross Weight(KGS)','Gross Weight(KG)'],
    volume:['尺寸(CBM)','体积(CBM)','Size(CBM)','Volume(CBM)'],netWeight:['净重(KGS)','Net Weight(KGS)'],
    packageType:['包装类型','Package Type','Packaging type'],packageDescription:['包装描述','包装类型名称','Package Desc','Package Description','Packaging name'],
    commodity:['品名名称','货物品名','Commodity Name'],hsCode:['HS CODE'],hsCodeJp:['HS CODE(JP)'],hsCodeKr:['HS CODE(KR)'],
    commodityCode:['品名代码','Commodity Code'],licensedCommodity:['许可证品名','Licensed Commodity Name']
  };
  const partyNames={
    shipper:['发货人名称','Shipper Name'],consignee:['收货人名称','Consignee Name'],
    notify:['通知人1名称','通知人名称','Notify 1 Name','Notify Party Name'],notify2:['通知人2名称','Notify 2 Name']
  };
  const materialPartyTitles={shipper:'发货人信息',consignee:'收货人信息',notify:'通知人1信息',notify2:'通知人2信息'};
  const partyDetails={
    country:['国家/地区','Country/Region','Country'],phone:['电话','Phone','Telephone','Tel'],fax:['传真','Fax'],
    email:['邮箱','电子邮件','Email','E-mail'],id:['企业代码','Company Code','Company ID','Enterprise Code'],aeo:['AEO代码','AEO Code'],
    city:['城市名称','City Name','City'],province:['省份名称','Province Name','Province'],postcode:['邮政编码','Postal Code','Postcode'],
    contact:['联系人名称','Contact Name'],contactPhone:['联系人电话','Contact Phone','Contact Telephone'],
    contactEmail:['联系人邮箱','Contact Email'],contactFax:['联系人传真','Contact Fax']
  };
  function materialPartyFields(role){
    return {name:partyNames[role],address:partyNames[role].map(name=>name.replace(/名称$/,'地址').replace(/Name$/i,'Address')),...partyDetails};
  }
  const containerFields={type:['箱型','Container Type'],quantity:['数量','箱量','Quantity','Container Quantity'],
    cargoType:['货类','Cargo Type'],pickupDate:['提箱日期','Pick up Date'],returnDate:['还箱日期','Return Date'],
    pickupDepot:['提箱堆场','Pick up Depot'],returnDepot:['还箱堆场','Return Depot']};
  const equipmentFields={number:['箱号','柜号','集装箱号','箱号/Container No','Container No','Container Number','CNTR No'],type:containerFields.type,
    seal:['封号1','封号','铅封号','封条号','Seal No. 1','Seal No','Seal 1','Seal Number'],
    quantity:['件数','Package Count'],grossWeight:['重量(KG)','重量(KGS)','Weight(KG)','Gross Weight(KG)'],volume:cargoFields.volume,
    packageType:cargoFields.packageType,
    owner:['箱属公司','Container Owner','Container Manager'],cargoType:containerFields.cargoType,status:['箱状态','Container Status'],
    direction:['SOC单双程','SOC Direction'],overFront:['前超(CM)','Over Front(CM)'],overBack:['后超(CM)','Over After(CM)'],
    overLeft:['左超(CM)','Over Portside(CM)'],overRight:['右超(CM)','Over Starboard(CM)'],overHigh:['超高(CM)','Over High(CM)'],
    contact:['联系人','Contact Person']};
  const routingFields={sequence:['程次','Trip No'],serviceType:['干支线','Line Type'],lane:['航线','Lane'],vesselCode:['船舶代码','Vessel Code'],
    vessel:['船舶名称','Vessel Name'],voyage:['航次','Voyage No'],leg:['航段','Voyage Leg'],from:['起始港','Port From'],to:['抵达港','Port To'],
    etd:['开航时间','Sailing Date','Sailling Date'],eta:['抵港时间','To ETA'],carrier:['承运人','Carrier'],
    polTerminal:['装港码头','POL Terminal'],podTerminal:['卸港码头','POD Terminal']};
  const normalizedLabel=value=>norm(String(value||'').replace(/^[*\s]+/,'').replace(/[\uE000-\uF8FF]/g,'')
    .replace(/\s*(?:用英文分号分隔|Separate with an English semicolon).*$/i,''));
  const labelIs=(label,aliases)=>aliases.some(alias=>normalizedLabel(label)===normalizedLabel(alias));
  const clean=value=>String(value??'').replace(/[\uE000-\uF8FF]/g,'').trim();
  const equipmentNumber=row=>clean(row?.number).replace(/\s+/g,'').toUpperCase();
  const portCode=value=>/^[A-Z]{2}[A-Z0-9]{3}$/i.test(value||'');
  const materialControls='input:not([type="hidden"]):not([type="password"]):not([type="file"]),textarea,select,[contenteditable]';
  function materialValues(scope){
    const controls=all(scope,materialControls).filter(control=>visible(control)||
      (['checkbox','radio'].includes(control.type)&&visible(control.closest?.('label'))));
    return controls.flatMap(control=>{
      if(control.type==='checkbox')return [control.checked?'是':'否'];
      if(control.type==='radio')return control.checked?[clean(read(control.closest('label'))||control.value)]:[];
      if(control.tagName==='SELECT')return control.value?[clean(read(control.selectedOptions?.[0])||control.value)]:[];
      const value=clean(typeof control.value==='string'?control.value:read(control));
      return value?[value]:[];
    });
  }
  function materialFields(scope){
    return all(scope,'.el-form-item,label.el-checkbox,label.el-radio').filter(item=>visible(item)&&!item.closest?.('table')).flatMap(item=>{
      if(item.tagName==='LABEL'){
        if(item.closest?.('.el-form-item'))return [];
        const control=item.querySelector('input[type="checkbox"],input[type="radio"]');
        const label=clean(read(item));
        if(!control||!label||control.type==='radio'&&!control.checked)return [];
        const value=control.checked?'是':'否';
        return [{label,values:[value],value}];
      }
      const label=clean(read(item.querySelector('label, .el-form-item__label'))).replace(/^\*\s*/,'');
      const values=materialValues(item),content=item.querySelector('.el-form-item__content');
      if(!values.length&&content&&!content.querySelector('input,textarea,select,[contenteditable],button,table')){
        const value=clean(read(content));
        if(value)values.push(value);
      }
      return [{label,values,value:values.join('\n')}];
    });
  }
  function uniqueMaterialField(fields,aliases){
    const matching=fields.filter(field=>labelIs(field.label,aliases));
    return matching.length===1?matching[0]:null;
  }
  function materialMap(fields,aliasesByKey){
    const values={};
    for(const [key,aliases] of Object.entries(aliasesByKey)){
      const field=uniqueMaterialField(fields,aliases);
      if(field?.value)values[key]=field.value;
    }
    return values;
  }
  function materialHeaders(head){
    const headerRows=all(head,'thead tr').filter(visible);
    const matrix=headerRows.map(()=>[]);
    for(const [line,row] of headerRows.entries()){
      let column=0;
      for(const cell of Array.from(row.cells||[])){
        if(cell.classList?.contains('gutter'))continue;
        while(column in matrix[line])column++;
        const value=clean(read(cell.querySelector('.cell')||cell)).replace(/^\*\s*/,'');
        const rowspan=cell.rowSpan||1,colspan=cell.colSpan||1;
        for(let down=line;down<Math.min(line+rowspan,matrix.length);down++){
          for(let across=column;across<column+colspan;across++)matrix[down][across]=value;
        }
        column+=colspan;
      }
    }
    return Array.from(matrix.at(-1)||[],value=>value||'');
  }
  function materialTable(head,body){
    const headers=materialHeaders(head);
    if(!headers.some(Boolean))return null;
    const rows=all(body,'tbody > tr').filter(visible).map(row=>Array.from(row.cells||[]).map(cell=>{
      const content=cell.querySelector('.cell')||cell;
      const values=materialValues(content);
      return values.length?values.join('\n'):clean(read(content));
    })).filter(cells=>cells.length===headers.length&&cells.some(Boolean));
    return rows.length?{headers,rows}:null;
  }
  function materialTables(scope){
    const tables=all(scope,'.el-table').filter(visible).map(table=>{
      const head=table.querySelector(':scope > .el-table__header-wrapper');
      const body=table.querySelector(':scope > .el-table__body-wrapper');
      return head&&body?materialTable(head,body):null;
    });
    for(const table of all(scope,'table').filter(table=>visible(table)&&!table.closest?.('.el-table'))){
      tables.push(materialTable(table,table));
    }
    return tables.filter(Boolean);
  }
  function formatMaterialSections(fields,tables,includeEmpty=false){
    const sections=[],parties={};
    let section={title:'基础信息',fields:[],tables:[]},party='';
    sections.push(section);
    for(const field of fields){
      const key=Object.keys(partyNames).find(name=>labelIs(field.label,partyNames[name]));
      if(key||labelIs(field.label,cargoFields.description)||labelIs(field.label,shipmentFields.remark)){
        const title=key?materialPartyTitles[key]:labelIs(field.label,cargoFields.description)?'货物信息':'其他信息';
        if(section.title!==title){section={title,fields:[],tables:[]};sections.push(section);}
        party=key||'';
      }
      if(party)parties[party]??=[];
      if(party)parties[party].push(field);
      if(field.label&&(field.value||includeEmpty))section.fields.push({label:field.label,value:field.value});
    }
    for(const {title,headers,rows} of tables){
      let current=sections.find(section=>section.title===title);
      if(!current){current={title,fields:[],tables:[]};sections.push(current);}
      current.tables.push({headers,rows});
    }
    const mapped={};
    for(const [key,partyFields] of Object.entries(parties)){
      const values=materialMap(partyFields,materialPartyFields(key));
      if(Object.keys(values).length)mapped[key]=values;
    }
    return {sections:sections.filter(section=>section.fields.length||section.tables.length),parties:mapped};
  }
  // The SITC container table can be paged. Read every page so that each physical container reaches iLog,
  // and record the total the page announces so a short read is never mistaken for the full list.
  async function collectEquipmentPages(scope,materials,record,keepEquipmentExtras=false){
    const equipmentTable=all(scope,'.el-table').filter(visible).find(table=>{
      const head=table.querySelector(':scope > .el-table__header-wrapper');
      return head&&materialHeaders(head).some(header=>labelIs(header,equipmentFields.number));
    });
    if(!equipmentTable)return materials;
    let container=equipmentTable.parentElement,pagination=null;
    for(let depth=0;container&&depth<5&&!pagination;depth++,container=container.parentElement){
      pagination=Array.from(container.querySelectorAll('.el-pagination')).find(visible)||null;
    }
    if(!pagination)return {...materials,equipmentTotal:materials.equipment.length};
    const totalText=clean(read(pagination.querySelector('.el-pagination__total')));
    const total=Number((/\d[\d,]*/.exec(totalText)||[])[0]?.replace(/,/g,''));
    const head=equipmentTable.querySelector(':scope > .el-table__header-wrapper');
    const body=equipmentTable.querySelector(':scope > .el-table__body-wrapper');
    if(!body)return materials;
    const extra=keepEquipmentExtras?extraEquipmentTable(materialTable(head,body)):null;
    if(!Number.isSafeInteger(total)){
      const next=pagination.querySelector('.btn-next');
      return {...materials,equipmentTotal:materials.equipment.length,
        ...(next&&!next.disabled&&next.getAttribute('disabled')===null?{
          unreadEquipment:{headers:materialHeaders(head).slice(0,12),rows:1}
        }:{})};
    }
    if(total<=materials.equipment.length||(!extra&&recordCoversEquipment(record,materials.equipment,total)))
      return {...materials,equipmentTotal:Math.max(total,materials.equipment.length)};
    const key=equipmentNumber;
    const collected=new Map(materials.equipment.map(row=>[key(row),row]));
    const numberColumn=materialHeaders(head).findIndex(label=>labelIs(label,equipmentFields.number));
    const firstBox=()=>{
      const cell=body.querySelector('tbody > tr')?.cells?.[numberColumn];
      return clean(read(cell?.querySelector('.cell')||cell));
    };
    for(let page=0;page<30&&collected.size<total;page++){
      const next=pagination.querySelector('.btn-next');
      if(!next||next.disabled||next.getAttribute('disabled')!==null)break;
      const before=firstBox();
      next.click();
      const started=Date.now();
      while(Date.now()-started<3000&&firstBox()===before)await delay(90);
      await delay(150);
      const table=materialTable(head,body);
      if(!table)break;
      if(extra){
        const additional=extraEquipmentTable(table);
        if(additional&&JSON.stringify(additional.headers)===JSON.stringify(extra.headers)){
          const existing=new Set(extra.rows.map(row=>key({number:row[0]})));
          for(const row of additional.rows){
            const number=key({number:row[0]});
            if(!existing.has(number)){extra.rows.push(row);existing.add(number);}
          }
        }
      }
      for(const cells of table.rows){
        const row=materialMap(table.headers.map((label,index)=>({label,value:cells[index]})),equipmentFields);
        if(key(row)&&!collected.has(key(row)))collected.set(key(row),row);
      }
    }
    const equipment=[...collected.values()];
    const sections=extra?materials.sections.map(section=>section.title!==extra.title?section:{...section,
      tables:section.tables.map(table=>JSON.stringify(table.headers)===JSON.stringify(extra.headers)?{headers:extra.headers,rows:extra.rows}:table)}):materials.sections;
    return {...materials,equipment,equipmentTotal:total,sections,
      ...(equipment.length<total?{unreadEquipment:{headers:materialHeaders(head).slice(0,12),rows:total-equipment.length}}:{})};
  }
  // The SI page loads its data from GET /api/ebusiness/webBookingHeadCom/loadBookingHeadWebInitProps/{id}
  // (the same read the SITC page makes, authorised by its Booking-Token cookie). It carries every port and container,
  // independent of tabs, folding or paging on the page. Nothing is written.
  async function readSiRecord(url,number,bill,historyLookup,strict=false){
    const id=new URLSearchParams((new URL(url).hash.split('?')[1])||'').get('id');
    if(!/^\d+$/.test(id||''))return null;
    const data=await readSiteApi('/api/ebusiness/webBookingHeadCom/loadBookingHeadWebInitProps/'+id);
    if(!data||typeof data!=='object'||Array.isArray(data))return null;
    const reference=value=>String(value??'').trim().toUpperCase();
    const actualBill=reference(data.blNo);
    const bookingFields=(reference(data.bkNo)?[data.bkNo]:[data.bookingNo,data.carrierBookingNo]).map(reference).filter(Boolean);
    const sameBooking=bookingFields.includes(reference(number));
    const sameBill=!!bill&&actualBill===reference(bill);
    if((bookingFields.length&&!sameBooking)||(bill&&actualBill&&!sameBill)||
      (strict&&data.bookingHeadWebComId!=null&&String(data.bookingHeadWebComId)!==id)){
      if(historyLookup||strict)throw Error('SITC 补料接口的订舱号或提单号与本票不一致。');
      return null;
    }
    if(strict)return sameBooking&&(!bill||sameBill)?data:null;
    return sameBill||(historyLookup&&sameBooking)?data:null;
  }
  const approvalPlaceholder=/^(?:NIL|NULL|NONE|NO|N\/?A|-+|\/|无|没有|空)$/i;
  function firstApprovalValue(values){
    const candidates=values.map(apiText).filter(Boolean);
    return candidates.find(value=>!approvalPlaceholder.test(value))||candidates[0]||'';
  }
  function siRecordMaterials(data,cargoLabel=()=>undefined){
    const text=value=>value===null||value===undefined?'':String(value).trim();
    const list=value=>Array.isArray(value)?value:[];
    const equipmentRows=list(data.webBkContainerComs);
    const equipment=equipmentRows.filter(row=>row&&typeof row==='object').map(row=>({
      number:text(row.containerNo),type:text(row.containerType),seal:text(row.sealNo1||row.sealNo),
      quantity:text(row.packageCount??row.quantity),grossWeight:text(row.weight??row.grossWeight),
      volume:text(row.containerVolume??row.volume??row.measurement??row.cntrSize),packageType:text(row.packageType||row.packageCode),
      status:text(row.containerStatus),owner:text(row.containerManager),cargoType:text(row.cargoTypeCode||row.cargoType),
      direction:text(row.socReturn),overFront:text(row.overForeward),overBack:text(row.overAftward),
      overLeft:text(row.overLeft),overRight:text(row.overRight),overHigh:text(row.overHeight)
    })).filter(row=>row.number);
    const containers=list(data.webBkPreContainerComs).filter(row=>row&&typeof row==='object').map(row=>({type:text(row.containerType||row.cntrSize),
      quantity:text(row.quantity??row.containerQuantity),cargoType:cargoLabel(text(row.cargoTypeCode))||text(row.cargoType)})).filter(row=>row.type&&row.quantity);
    const ports={vessel:text(data.vesselName),
      // iLog voyages carry the direction (2633N); SITC keeps it in voyageLeg next to voyageNo (2633).
      voyage:/^[NSEW]$/i.test(text(data.voyageLeg))&&!/[A-Z]$/i.test(text(data.voyageNo))?text(data.voyageNo)+text(data.voyageLeg).toUpperCase():text(data.voyageNo),
      // 船开前协议号 is the SI record's agreementNo; F/T审批号 is its freeTimeNo.
      serviceContract:firstApprovalValue([data.agreementNo,data.agreementNumber,data.scNo,data.contractNo,data.serviceContractNo]),
      freeTime:firstApprovalValue([data.freeTimeNo,data.ftNo,data.ftApprovalNo,data.freeTimeApprovalNo])};
    for(const key of ['por','pol','pod','del']){
      const value=text(data[key]);
      if(portCode(value))ports[key]=value.toUpperCase();
      ports[key+'Name']=text(data[key+'Name'])||(!portCode(value)?value:'');
    }
    const cargo=Object.fromEntries(Object.entries({description:data.cargoDesc,marks:data.cargoShippingMark,
      quantity:data.cargoQuantity,grossWeight:data.cargoGrossWeight,volume:data.cargoSize,
      packageType:data.cargoPackageType,packageDescription:data.cargoPackageDesc})
      .map(([key,value])=>[key,text(value)]).filter(([,value])=>value!==''));
    const parties={};
    // The four SI party panels use customerType 0–3 and these catalogue field sequences.
    const catalogueFields={1:'name',2:'address',3:'city',5:'province',6:'postcode',7:'country',8:'phone',9:'email',
      10:'fax',11:'contact',12:'contactPhone',13:'contactEmail',14:'contactFax',15:'id',16:'aeo'};
    for(const [index,role] of ['shipper','consignee','notify','notify2'].entries()){
      const matched=list(data.webBkCustomerComs).filter(row=>row&&text(row.customerType)===String(index));
      if(matched.length!==1)continue;
      const catalogue=list(matched[0].webBkCusCatalogComs);
      const party={};
      for(const [sequence,key] of Object.entries(catalogueFields)){
        const values=new Set(catalogue.filter(item=>item&&text(item.sequence)===sequence).map(item=>text(item.catalogContent)).filter(Boolean));
        if(values.size===1)party[key]=[...values][0];
      }
      if(Object.keys(party).length)parties[role]=party;
    }
    return {equipment,equipmentTotal:equipmentRows.length,containers,ports,cargo,parties,billOfLadingNo:siteNumber(text(data.blNo))};
  }
  async function siDictionary(types,timeoutMs){
    if(!types.length)return null;
    return readSiteApi('/api/sitceb-system-service/dict/getMultiDictCode?codeTypes='+encodeURIComponent(types.join(',')),{timeoutMs});
  }
  // SITC sends these lists as they are, without the success and data around its other replies.
  const bookingDictionary=types=>types.length?readSiteApi('/api/sitceb-system-service/dict/getMultiDictCode?codeTypes='+
    encodeURIComponent(types.join(',')),{timeoutMs:8000,bare:true}):null;
  const SITC_DOCUMENT_TYPES={'1':'BILL OF LADING','2':'SEA WAYBILL','3':'电放提单'};
  function siDictionaryLabel(data,type,value){
    const rows=Array.isArray(data?.[type])?data[type].filter(row=>apiText(row?.codeValue)===value):[];
    // 0.7.22: a code listed more than once (e.g. once per language) is read when every row gives the same label.
    const labels=[...new Set(rows.map(row=>apiText(row.displayValue||row.displayValueCn)).filter(Boolean))];
    return labels.length===1?labels[0]:'';
  }
  function siHistoryStatus(dictionary,code){
    const label=siDictionaryLabel(dictionary,'BOOKING_WEB_STATUS_COM',code);
    // Only the confirmed server lock code and the recognized textual lock states establish a new write.
    return lockedStatus(label)?'':label;
  }
  const enabled=value=>/^(?:1|true)$/i.test(apiText(value)||String(value));
  function specialFromApi(data){
    const cargoRows=Array.isArray(data.webBkCargoComs)?data.webBkCargoComs:[];
    const grouped=(key,nested)=>data[key]?.length||cargoRows.some(row=>row?.[nested||key]?.length);
    const flags=[['危险品','dgCheckFlag','webBkImoComs'],['冷箱信息','rfCheckFlag','webBkReeferComs'],
      ['特种箱信息','akCheckFlag','webBkAkComs'],['SOC','socCheckFlag','webBkSocComs'],['挂衣箱','hgCheckFlag','webBkHgComs']];
    const specialCargo=flags.filter(([,key,group])=>enabled(data[key])||grouped(group)).map(([label])=>label);
    // 0.8.8: special cargo details (DG, reefer, special equipment, SOC, hanging garments) have no iLog API field; they are kept
    // as text for the operator to fill in iLog by hand after the API write.
    const specialDetails=Object.fromEntries(flags.map(([label,,group])=>[label,detailLines([
      ...(Array.isArray(data[group])?data[group]:[]),...cargoRows.flatMap(row=>Array.isArray(row?.[group])?row[group]:[])])])
      .filter(([,lines])=>lines.length));
    return {specialCargo,specialDetails,flags};
  }
  async function readApiMaterials(url,ticket,historyLookup,{dictionaryTimeoutMs,onRecord}={}){
    const data=await readSiRecord(url,ticket.siteBookingNo,ticket.billOfLadingNo,historyLookup,true);
    if(!data)return null;
    const statusCode=apiText(data.status),knownStatus=apiBookingStatus(statusCode);
    const documentMethod=apiText(data.deliveryDocumentMethod);
    const cargoCodes=Array.isArray(data.webBkPreContainerComs)?data.webBkPreContainerComs.map(row=>apiText(row?.cargoTypeCode)).filter(Boolean):[];
    const dictionaryTypes=[...(documentMethod?['DELIVERY_DOCMENT_METHOD']:[]),...(cargoCodes.length?['CARGO_GROUP']:[]),
      ...(!knownStatus&&/^\d+$/.test(statusCode)?['BOOKING_WEB_STATUS_COM']:[])];
    // 0.7.9: a slow dictionary is asked once more with more time instead of sending the read to the 补料明细 page.
    const dictionary=await siDictionary(dictionaryTypes,dictionaryTimeoutMs).catch(()=>null)||
      await siDictionary(dictionaryTypes,Math.max(6000,dictionaryTimeoutMs||0)).catch(()=>null);
    const status=knownStatus||siHistoryStatus(dictionary,statusCode);
    if(!status)return null;
    if(lockedStatus(status)!==lockedStatus(ticket.status))throw Error('SITC 补料接口的锁定状态与订舱列表不一致，请重新查询本票。');
    const cargoLabel=code=>siDictionaryLabel(dictionary,'CARGO_GROUP',code);
    // 0.7.22: SITC's own booking page lists 单证类型 1 = BILL OF LADING and 2 = SEA WAYBILL (3 = 电放提单 as SITC shows it); those are used when the
    // dictionary does not answer, so the stored 补料 carries the name instead of the bare number.
    const documentType=siDictionaryLabel(dictionary,'DELIVERY_DOCMENT_METHOD',documentMethod)||(SITC_DOCUMENT_TYPES[documentMethod]||'');
    const knownDocument=/^(?:海运提单|BILL OF LADING|B\/L|C|正本|正本提单|ORIGINAL|ORIGINAL BILL|ORIGINAL B\/L|OBL|B|电放|电放提单|TELEX|TELEX RELEASE|SURRENDERED|TLX|A|海运单|海放提单|SEA WAYBILL|SEAWAY BILL|SWB)$/i.test(documentType);
    const parsed=siRecordMaterials(data,cargoLabel);
    const {equipment,equipmentTotal,containers,ports,cargo,parties,billOfLadingNo}=parsed;
    const extend=data.webBkExtendComs?.[0]||{};
    const shipping={...ports,vesselVoyage:[ports.vessel,ports.voyage].filter(Boolean).join(' '),
      etd:apiText(data.etd||data.saillingDate),eta:apiText(data.eta),paymentTerm:({'0':'PP','1':'CC'})[apiText(data.paidType)],
      paymentPlace:apiText(data.paidPalce),transportTerms:apiText(data.transportationTerms),
      documentType,
      remark:apiText(data.remark),priceRemark:apiText(data.priceRemark),actualShipper:apiText(data.actualShipper),
      bookingContact:apiText(extend.bookingFwdPerson),bookingPhone:apiText(extend.bookingFwdTel)};
    for(const key of ['por','pol','pod','del'])shipping[key+'Name']||=apiText(extend[key+'Name']);
    const shipment=Object.fromEntries(Object.entries(shipping).filter(([,value])=>!!value));
    for(const [key,value] of Object.entries({commodity:data.docCommodity,hsCode:data.hsCode||data.hsCodeCn,hsCodeJp:data.hsCodeJp,
      licensedCommodity:data.licenseCommodity,commodityCode:data.webBkCargoComs?.[0]?.commodityCode,netWeight:data.cargoNetWeight})){
      const text=apiText(value);
      if(text)cargo[key]=text;
    }
    const routes=Array.isArray(data.webBkRoutingComs)?data.webBkRoutingComs:[];
    const routing=routes.filter(row=>row&&typeof row==='object').map(row=>Object.fromEntries(Object.entries({
      sequence:row.tripNumber,serviceType:row.lineType,lane:row.serviceLineCode,vesselCode:row.vesselCode,vessel:row.vesselName,
      voyage:row.voyageNo,leg:row.voyageLeg,from:row.portFrom,to:row.portTo,etd:row.portFromEtd,eta:row.portToEta,
      carrier:row.carrier,polTerminal:row.polTerminal,podTerminal:row.podTerminal}).map(([key,value])=>[key,apiText(value)])
      .filter(([,value])=>!!value)));
    const {specialDetails,specialCargo,flags}=specialFromApi(data);
    const reefer=specialDetails['冷箱信息']||[];
    const safeEquipment=equipment.length===equipmentTotal&&new Set(equipment.map(equipmentNumber)).size===equipmentTotal;
    const seenFields=Array.isArray(data.webBkCustomerComs)&&Array.isArray(data.webBkPreContainerComs)&&Array.isArray(data.webBkContainerComs)&&
      Array.isArray(data.webBkRoutingComs)&&flags.every(([,key])=>/^(?:0|1|true|false)$/i.test(apiText(data[key])||String(data[key])));
    const countComplete=containers.length===data.webBkPreContainerComs?.length&&containers.length>0&&
      containers.every(row=>/^\d+[A-Z0-9]{2,4}$/i.test(row.type)&&/^\d+$/.test(row.quantity)&&Number(row.quantity)>0);
    const billPresent=!!ticket.billOfLadingNo&&!!billOfLadingNo;
    const needsTables=!seenFields||!safeEquipment||!countComplete||cargoCodes.some(code=>!cargoLabel(code))||
      !!parties.notify2?.name||specialCargo.length>0||enabled(data.tsFlag)||routing.length>1||routing.length!==routes.length;
    onRecord?.(parsed,needsTables);
    // 0.7.9: SITC's SI API is what its 补料明细 page itself shows, and SITC data is taken as correct. The read is complete when
    // it has what an iLog write needs; special cargo, transshipment and a second notify party are stopped by the write itself
    // with their own reason, and a 提单类型 label this list does not know is kept as SITC gives it. Only a record missing
    // these fields is still read from the 补料明细 page, and the missing fields are named.
    const missing=[['船名',shipment.vessel],['航次',shipment.voyage],['装货港',shipment.pol],['卸货港',shipment.pod],
      ['货物描述',cargo.description],['发货人',parties.shipper?.name],['收货人',parties.consignee?.name],
      ['箱型箱量',countComplete],['箱号明细',safeEquipment],
      // A transshipment SI whose legs the API does not list could otherwise pass for a direct sailing.
      ['中转航线',!enabled(data.tsFlag)||routing.length>1],['航线',routing.length===routes.length]]
      .filter(([,value])=>!value).map(([label])=>label);
    if(!documentType&&documentMethod)shipping.documentType=shipment.documentType=documentMethod;
    void knownDocument;
    const partial=missing.length>0;
    const readOnly=!billPresent||!lockedStatus(status)||!lockedStatus(ticket.status)||partial;
    if(!Object.keys(cargo).length&&!Object.keys(parties).length&&!containers.length&&!equipment.length&&!routing.length)return null;
    let sections=fillMaterialSection([],'基础信息',{booking:ticket.siteBookingNo,bill:billOfLadingNo,status},columns);
    sections=fillMaterialSection(sections,'订舱资料',shipment,shipmentFields);
    sections=fillMaterialSection(sections,'货物信息',cargo,cargoFields);
    for(const [role,party] of Object.entries(parties))sections=fillMaterialSection(sections,materialPartyTitles[role],party,materialPartyFields(role));
    const materials={siteBookingNo:ticket.siteBookingNo,bookingNo:ticket.siteBookingNo,billOfLadingNo,status,
      shipment,cargo,parties,containers,equipment,equipmentTotal,routing,specialCargo,specialDetails,reefer,sections,tablesSeen:[],dataSource:'sitc-api',
      ...(!safeEquipment?{unreadEquipment:{headers:['箱号'],rows:Math.max(1,equipmentTotal-equipment.length)}}:{}),
      source:{kind:'sitc-materials',verified:true,url,observedAt:new Date().toISOString(),...(readOnly?{readOnly:true}:{})}};
    return {materials,readOnly,...(partial?{partial:true,missing}:{})};
  }
  function mergeSiShipment(visible,record){
    const shipment={...visible};
    // The SI record fills missing route fields. Visible port codes take precedence over SITC internal codes.
    for(const [key,value] of Object.entries(record?.ports||{})){
      if(!value)continue;
      // Keep a voyage read with its direction letter when the record gives only the number.
      if(key==='voyage'&&shipment.voyage&&String(shipment.voyage).toUpperCase().startsWith(value.toUpperCase()))continue;
      // Port codes shown on the SI page win: the record can hold SITC's internal code (CNCTU) where the page shows CNCDU.
      if(['por','pol','pod','del','porName','polName','podName','delName'].includes(key)&&shipment[key])continue;
      // SI records can carry placeholders even when the visible form has a real approval number.
      shipment[key]=key==='serviceContract'||key==='freeTime'?firstApprovalValue([value,shipment[key]]):value;
    }
    return shipment;
  }
  function recordCoversEquipment(record,pageRows,total){
    if(!record?.equipment.length||record.equipment.length<total||record.equipment.length!==record.equipmentTotal)return false;
    const numbers=new Set(record.equipment.map(equipmentNumber));
    return !numbers.has('')&&numbers.size===record.equipment.length&&pageRows.every(row=>numbers.has(equipmentNumber(row)));
  }
  function mergeSiRecord(materials,record,historyLookup=false){
    const pageRows=materials.equipment,apiRows=record?.equipment||[];
    const pageByNumber=new Map(pageRows.filter(equipmentNumber).map(row=>[equipmentNumber(row),row]));
    const apiByNumber=new Map(apiRows.map(row=>[equipmentNumber(row),row]));
    const unread=materials.unreadEquipment;
    const total=Math.max(materials.equipmentTotal||0,record?.equipmentTotal||0,pageRows.length,apiRows.length,unread?.rows||0);
    const union=[...new Set([...pageByNumber.keys(),...apiByNumber.keys()])];
    const roster=union.length===total&&total>Math.max(pageRows.length,apiRows.length)
      ? union.map(number=>pageByNumber.get(number)||apiByNumber.get(number))
      : apiRows.length>pageRows.length?apiRows:pageRows;
    const equipment=roster.map(row=>{
      const number=equipmentNumber(row);
      const page=pageByNumber.get(number),api=apiByNumber.get(number);
      return page&&api?{...api,...page}:row;
    });
    const completeApi=recordCoversEquipment(record,pageRows,total);
    const conflicting=union.length>equipment.length;
    const parties={...materials.parties};
    let sections=materials.sections;
    for(const [role,party] of Object.entries(record?.parties||{})){
      parties[role]={...party,...parties[role]};
      if(historyLookup)sections=fillMaterialSection(sections,materialPartyTitles[role],party,materialPartyFields(role));
    }
    const merged={...materials,shipment:mergeSiShipment(materials.shipment,record),equipment,cargo:{...record?.cargo,...materials.cargo},parties,sections,
      containers:materials.containers.length?materials.containers:record?.containers||[],
      dataSource:record?'sitc-api':'page',equipmentTotal:total};
    if(equipment.length<total||conflicting){
      merged.unreadEquipment=unread||{headers:['箱号'],rows:Math.max(1,total-equipment.length)};
    }else if(completeApi||roster.length>Math.max(pageRows.length,apiRows.length)){
      delete merged.unreadEquipment;
    }
    return merged;
  }
  function fillMaterialSection(sections,title,values,aliasesByKey){
    const entries=Object.entries(values||{}).filter(([key,value])=>aliasesByKey[key]&&value!==undefined&&value!==null&&value!=='');
    if(!entries.length)return sections;
    const section=sections.find(item=>item.title===title);
    const fields=[...(section?.fields||[])];
    for(const [key,value] of entries){
      const labels=aliasesByKey[key];
      const index=fields.findIndex(field=>labelIs(field.label,labels));
      if(index<0)fields.push({label:labels[0],value:String(value)});
      else if(fields[index].value==='')fields[index]={...fields[index],value:String(value)};
    }
    return section?sections.map(item=>item===section?{...item,fields}:item):[...sections,{title,fields,tables:[]}];
  }
  function extraEquipmentTable(table){
    if(!table)return null;
    const number=table.headers.findIndex(label=>labelIs(label,equipmentFields.number));
    const shown=['number','type','seal','quantity','grossWeight','volume','cargoType','packageType','status','owner'];
    const extra=table.headers.flatMap((label,index)=>label&&!labelIs(label,['序号','No.','#'])&&
      !shown.some(key=>labelIs(label,equipmentFields[key]))?[index]:[]);
    if(number<0||!extra.length)return null;
    const indices=[number,...extra];
    return {title:'实装箱补充字段',headers:indices.map(index=>table.headers[index]),
      rows:table.rows.filter(row=>clean(row[number])).map(row=>indices.map(index=>row[index]))};
  }
  function normalizeMaterialTables(raw,keepEquipmentExtras=false){
    const containers=[],equipment=[],routing=[],tables=[];
    for(const table of raw){
      const has=aliases=>table.headers.some(header=>labelIs(header,aliases));
      let target,aliases,title;
      if(has(equipmentFields.number)){
        target=equipment;aliases=equipmentFields;title='箱信息';
      }else if(has(routingFields.from)&&has(routingFields.to)&&has(routingFields.sequence)){
        target=routing;aliases=routingFields;title='中转';
      }else if(has(containerFields.type)&&has(containerFields.quantity)){
        target=containers;aliases=containerFields;title='下货纸箱信息';
      }else if(has(['UN No','UN编号'])&&has(['IMO Class','危险品等级']))title='危险品';
      else if(has(['Temp','Temperature','冻柜温度']))title='冷箱信息';
      else if(has(['前超*后超*左超*右超*超高(cm)','Over Front*Over After*Over Portside*Over Starboard*Over High(CM)']))title='特种箱信息';
      else title='其他表格';
      if(target){
        for(const cells of table.rows){
          const row=materialMap(table.headers.map((label,index)=>({label,value:cells[index]})),aliases);
          if(Object.keys(row).length)target.push(row);
        }
      }
      tables.push({title,...table});
      if(keepEquipmentExtras&&title==='箱信息'){
        const extra=extraEquipmentTable(table);
        if(extra)tables.push(extra);
      }
    }
    return {containers,equipment,routing,tables};
  }
  function materialPorts(fields,shipment){
    const ports=['por','pol','pod','del'];
    const lastPort=fields.findIndex(field=>labelIs(field.label,shipmentFields.del));
    const firstParty=fields.findIndex(field=>labelIs(field.label,partyNames.shipper));
    const unlabelled=lastPort>=0&&firstParty>lastPort?fields.slice(lastPort+1,firstParty).filter(field=>!field.label&&/^[A-Z][A-Z .,'()\-]+$/i.test(field.value)):[];
    for(const [index,port] of ports.entries()){
      const field=uniqueMaterialField(fields,shipmentFields[port]);
      const code=field?.values.find(portCode);
      if(code)shipment[port]=code.toUpperCase();
      else delete shipment[port];
      const name=field?.values.find(value=>value!==code&&value)||
        (unlabelled.length===ports.length?unlabelled[index].value:'');
      if(name)shipment[port+'Name']=name;
    }
  }
  function retainMaterialPanel(base,current){
    if(!base)return current;
    const parties={...base.parties};
    for(const [role,party] of Object.entries(current.parties))parties[role]={...parties[role],...party};
    const sections=new Map(base.sections.map(section=>[section.title,section]));
    for(const section of current.sections){
      const previous=sections.get(section.title);
      if(!previous||section.fields.length+section.tables.length>=previous.fields.length+previous.tables.length)sections.set(section.title,section);
    }
    return {...current,shipment:{...base.shipment,...current.shipment},parties,cargo:{...base.cargo,...current.cargo},
      containers:current.containers.length?current.containers:base.containers,equipment:current.equipment.length?current.equipment:base.equipment,
      routing:current.routing.length?current.routing:base.routing,
      unreadEquipment:current.unreadEquipment||base.unreadEquipment,
      specialCargo:[...new Set([...base.specialCargo,...current.specialCargo])],
      reefer:current.reefer?.length?current.reefer:base.reefer||[],
      specialDetails:{...base.specialDetails,...current.specialDetails},sections:[...sections.values()],
      tablesSeen:[...new Set([...base.tablesSeen,...current.tablesSeen])].slice(0,8)};
  }
  async function readIlogMaterials({bookingNo,billOfLadingNo,historyLookup=false,backgroundRead=false,ticket}={}){
    try{
      historyLookup=historyLookup===true;
      const number=siteNumber(typeof bookingNo==='string'?bookingNo.trim():'');
      const billInput=typeof billOfLadingNo==='string'?billOfLadingNo.trim():'';
      const bill=siteNumber(billInput);
      if(!number||(!bill&&(!historyLookup||billInput)))throw Error(historyLookup?'请提供可核实的订舱号或提单号。':'请提供锁定单的订舱号和提单号。');
      const routeOptions={historyLookup};
      const url=materialsUrl(root.location?.href,routeOptions);
      if(!url)throw Error('请打开 SITC「补料明细」的只读页面。');
      const isEdit=/^edit$/i.test(new URLSearchParams(new URL(url).hash.split('?')[1]).get('type'));
      const background=backgroundRead===true;
      if(background&&(ticket?.source?.kind!=='sitc-visible'||ticket.source.verified!==true||
        !sameReference(ticket.siteBookingNo,number)||!sameReference(ticket.billOfLadingNo,bill)||
        !apiText(ticket.status)||(!historyLookup&&!lockedStatus(ticket.status)))){
        throw Error('SITC 补料明细与已核实订舱列表的编号或状态不一致。');
      }
      const document=root.document;
      const bookingLabels=[...columns.booking,'船司订舱号','船公司订舱号','Booking No.','Booking Number'];
      const billLabels=[...columns.bill,'船东提单号','Bill of Lading No.','B/L Number'];
      const statusLabels=[...columns.status,'状态','Booking Status'];
      const compareRef=value=>String(value||'').trim().toUpperCase();
      function readIdentity(fields,aliases){
        if(!historyLookup)return uniqueMaterialField(fields,aliases)?.value||'';
        const values=fields.filter(field=>field.value&&labelIs(field.label,aliases)).map(field=>field.value);
        if(new Set(values.map(compareRef)).size>1)throw Error('SITC 补料明细存在不一致的订舱号或提单号，请核对。');
        return values[0]||'';
      }
      const identity=fields=>({siteBookingNo:readIdentity(fields,bookingLabels),billOfLadingNo:readIdentity(fields,billLabels)});
      const identityPending='SITC 补料明细尚未加载，无法核实订舱号和提单号。';
      const lockPending='SITC 补料明细无法核实当前锁定状态。';
      let pending=identityPending,seenBill=bill,recordError=null,backgroundResult=null,apiNeedsTables=false;
      const capture=()=>{
        if(materialsUrl(root.location?.href,routeOptions)!==url)throw Error('SITC 补料明细已切换，请重新读取。');
        const loading=listBusy(document);
        if(loading&&!background)return null;
        const scopes=all(document,'.app-container-sitc').filter(visible);
        const candidates=scopes.map(scope=>({scope,fields:materialFields(scope)})).filter(({fields})=>{
          const found=identity(fields);
          return found.siteBookingNo&&(historyLookup||found.billOfLadingNo);
        });
        if(candidates.length>1)throw Error('SITC 补料明细存在多个可见订舱编号，请核对后重试。');
        const {scope,fields}=candidates[0]||{scope:document,fields:materialFields(document)};
        const identified=identity(fields);
        const inheritedIdentity=Boolean(historyLookup&&basePanel&&!identified.siteBookingNo);
        if(inheritedIdentity){
          // Opening a box tab can unmount the header. Its already verified identity is usable for preview within the same URL.
          identified.siteBookingNo=basePanel.siteBookingNo;
          identified.billOfLadingNo||=basePanel.billOfLadingNo;
        }
        if(identified.siteBookingNo&&compareRef(identified.siteBookingNo)!==compareRef(number)||
          identified.billOfLadingNo&&(!siteNumber(identified.billOfLadingNo)||seenBill&&compareRef(identified.billOfLadingNo)!==compareRef(seenBill))){
          throw Error(historyLookup?'SITC 补料明细的订舱号或提单号与本票不一致。':'SITC 补料明细的订舱号或提单号与锁定单不一致。');
        }
        if(!identified.siteBookingNo||(!historyLookup&&!identified.billOfLadingNo)){pending=identityPending;return null;}
        if(identified.billOfLadingNo)seenBill=identified.billOfLadingNo;
        const status=uniqueMaterialField(fields,statusLabels)?.value||all(scope,'.el-tag,.main-status,[class*="status"],span,div')
          .find(element=>{
            const value=clean(element.textContent);
            const historical=historyLookup&&/^(?:BKG )?(?:CONFIRMED|SUBMITTED|APPROVED|SAILED|SHIPPED|CANCELLED|COMPLETED)$|^(?:待补料|已开航|已开船|已出运|已提交|已补料|已确认|已取消|已完成)$/i.test(value);
            return (lockedStatus(value)||/^(?:BKG )?UNLOCKED$|^(?:已)?解锁$/i.test(value)||historical)&&
              !element.closest?.('.el-form-item,table')&&visible(element);
          });
        const visibleStatus=typeof status==='string'?status:clean(read(status));
        const apiStatus=backgroundResult?.materials.status;
        if(apiStatus&&visibleStatus&&lockedStatus(visibleStatus)!==lockedStatus(apiStatus)){
          throw Error('SITC 补料明细的锁定状态与本票不一致。');
        }
        if(loading&&!backgroundResult)return null;
        const verifiedStatus=visibleStatus||(inheritedIdentity?basePanel.status:'')||apiStatus;
        if(!historyLookup){
          if(!verifiedStatus){pending=lockPending;return null;}
          if(!lockedStatus(verifiedStatus))throw Error(lockPending);
        }
        return {scope,fields,...identified,status:verifiedStatus,inheritedIdentity,loading};
      };
      const assemble=({scope,fields,inheritedIdentity,loading,...record})=>{
        const shipment=materialMap(fields,shipmentFields);
        materialPorts(fields,shipment);
        const {containers,equipment,routing,tables}=normalizeMaterialTables(materialTables(scope),historyLookup);
        const vesselParts=/^(.+?)\s+([A-Z0-9]*\d[A-Z0-9-]*)$/i.exec(shipment.vesselVoyage||'');
        const voyageFor=leg=>leg?.voyage?leg.voyage+(/^[A-Z]$/i.test(leg.leg||'')&&!leg.voyage.toUpperCase().endsWith(leg.leg.toUpperCase())?leg.leg:''):'';
        const route=routing.find(leg=>norm(leg.vessel)===norm(vesselParts?.[1])&&norm(voyageFor(leg))===norm(vesselParts?.[2]))||routing[0];
        const vessel=vesselParts?.[1]||route?.vessel||shipment.vesselVoyage;
        const voyage=vesselParts?.[2]||voyageFor(route);
        if(vessel)shipment.vessel=vessel;
        if(voyage)shipment.voyage=voyage;
        if(route?.carrier)shipment.carrier=route.carrier;
        const {sections,parties}=formatMaterialSections(fields,tables,historyLookup);
        const cargo=materialMap(fields,cargoFields);
        const specialCargo=[
          ['危险品',['危险品','Dangerous Goods','DG']],
          ['冷箱信息',['冷箱信息','冻柜','冷藏箱','Reefer']],
          ['特种箱信息',['特种箱信息','特种箱','Special Container','OOG']],
          ['SOC',['SOC','自备箱','Shipper Owned Container']],
          ['挂衣箱',['挂衣箱','Garment on Hanger','GOH']]
        ].filter(([title,aliases])=>tables.some(table=>table.title===title)||
          fields.some(field=>labelIs(field.label,aliases)&&/^(是|yes|true)$/i.test(field.value))).map(([title])=>title);
        // An equipment-like table whose columns did not match is reported instead of silently dropping the containers.
        const unread=tables.find(table=>table.title==='其他表格'&&table.rows?.length&&
          table.headers.some(header=>/箱号|柜号|集装箱|封号|铅封|container|cntr|seal/i.test(header)));
        // Table headers seen on the page, so a missing container list can be diagnosed from the message alone.
        const tablesSeen=tables.slice(0,8).map(table=>table.headers.filter(Boolean).slice(0,6).join('/'));
        const tableLines=title=>[...new Set(tables.filter(table=>table.title===title).flatMap(table=>(table.rows||[]).map(cells=>
          (table.headers||[]).map((header,index)=>String(cells?.[index]??'').trim()?header+'：'+String(cells[index]).trim():'').filter(Boolean).join('，')))
          .filter(Boolean))].slice(0,32);
        const specialDetails=Object.fromEntries(specialCargo.map(title=>[title,tableLines(title)]).filter(([,lines])=>lines.length));
        const reefer=specialDetails['冷箱信息']||[];
        return {...record,bookingNo:record.siteBookingNo,shipment,parties,cargo,containers,equipment,routing,specialCargo,specialDetails,reefer,sections,tablesSeen,
          ...(unread?{unreadEquipment:{headers:unread.headers.slice(0,12),rows:unread.rows.length}}:{}),
          source:{kind:'sitc-materials',verified:true,url,observedAt:new Date().toISOString()}};
      };
      const expires=Date.now()+(background?8000:12000),expanded=new WeakSet();
      let disclosureAt=-Infinity,settledSince=0,lastSnapshot=null;
      let firstVerifiedAt=null,record=null,recordPending=false,basePanel=null;
      if(background){
        // The page can already have exact SITC data while its loading mask waits for unrelated lookups.
        recordPending=true;
        void readApiMaterials(url,ticket,historyLookup,{dictionaryTimeoutMs:1700,onRecord:(parsed,needsTables)=>{
          record=parsed;
          apiNeedsTables=needsTables;
        }})
          .then(result=>{
            if(result&&isEdit){
              result.readOnly=true;
              result.materials.source.readOnly=true;
            }
            backgroundResult=result;
          }).catch(error=>{recordError=error;}).finally(()=>{recordPending=false;});
      }
      do{
        const data=capture();
        if(recordError)throw recordError;
        if(historyLookup&&seenBill&&record?.billOfLadingNo&&compareRef(seenBill)!==compareRef(record.billOfLadingNo)){
          throw Error('SITC 补料接口的订舱号或提单号与本票不一致。');
        }
        if(backgroundResult&&!backgroundResult.readOnly)return {ok:true,...backgroundResult};
        let materials=null;
        if(data){
          if(firstVerifiedAt===null){
            firstVerifiedAt=Date.now();
            if(!background){
              recordPending=true;
              void readSiRecord(url,number,seenBill,historyLookup).then(result=>{
                record=result?siRecordMaterials(result):null;
              }).catch(error=>{recordError=error;}).finally(()=>{recordPending=false;});
            }
          }
          pending='SITC 补料明细缺少核心字段，请确认补料页已完整加载。';
          const disclosures=(data.loading?[]:all(data.scope,'button,[role="button"]')).filter(control=>{
            if(expanded.has(control)||!visible(control)||control.disabled||control.getAttribute?.('aria-expanded')==='true'||
              control.querySelector?.('.el-icon-arrow-up'))return false;
            const label=read(control);
            if(labelIs(label,['Expand/Collapse']))return !!control.querySelector?.('.el-icon-arrow-down')||control.getAttribute?.('aria-expanded')==='false';
            return labelIs(label,['展开其他信息','Expand Other Information','Show More Information']);
          });
          for(const control of disclosures){expanded.add(control);control.click();disclosureAt=Date.now();}
          // The container list can sit in a tab or collapsed panel that renders only after it is opened.
          const equipmentPanels=(data.loading?[]:all(data.scope,'.el-tabs__item,.el-collapse-item__header')).filter(control=>!expanded.has(control)&&
            visible(control)&&!control.classList?.contains('is-active')&&
            labelIs(read(control),['箱信息','集装箱信息','箱明细','Container Information','Container Info','Containers']));
          if(Date.now()-disclosureAt>=270){
            const current=retainMaterialPanel(basePanel,assemble(data));
            const shipment=mergeSiShipment(current.shipment,record);
            const partiesReady=!!(current.parties.shipper?.name&&current.parties.consignee?.name);
            const equipmentReady=recordCoversEquipment(record,current.equipment,current.unreadEquipment?.rows||0);
            const waitForRecord=recordPending&&Date.now()-firstVerifiedAt<siRecordTimeout;
            const openEquipment=equipmentPanels.length&&(historyLookup||!equipmentReady);
            if(openEquipment&&!waitForRecord&&(historyLookup||partiesReady)&&
              (current.cargo.description||Date.now()-firstVerifiedAt>=1500)){
              basePanel=current;
              for(const control of equipmentPanels){expanded.add(control);control.click();disclosureAt=Date.now();}
            }else if(!openEquipment&&(historyLookup||partiesReady&&shipment.vessel&&shipment.pol&&shipment.pod)){
              materials=current;
            }
          }
        }
        if(materials){
          // Cargo details and tables can render after the identity and core fields have already appeared.
          const {source,...documentFields}=materials;
          const snapshot=JSON.stringify(documentFields),now=Date.now();
          pending='SITC 补料明细仍在加载，请稍后重试。';
          if(snapshot!==lastSnapshot){
            lastSnapshot=snapshot;
            settledSince=now;
          }
          // A booking with container rows but no container numbers yet may still be loading its container list.
          const awaitingEquipment=materials.containers.length&&!materials.equipment.length&&now-settledSince<1500&&now<expires-600;
          const historySettling=historyLookup&&now-firstVerifiedAt<1500;
          if(now-settledSince>=450&&!historySettling&&!awaitingEquipment&&(!recordPending||now-firstVerifiedAt>=siRecordTimeout)){
            const paged=data.loading?materials:await collectEquipmentPages(data.scope,materials,record,historyLookup);
            const latest=capture();
            if(!latest){await delay(90);continue;}
            if(recordError)throw recordError;
            const merged=mergeSiRecord(paged,record,historyLookup);
            if(backgroundResult)merged.specialCargo=[...new Set([...merged.specialCargo,...backgroundResult.materials.specialCargo])];
            if(backgroundResult&&!merged.reefer?.length&&backgroundResult.materials.reefer?.length)merged.reefer=backgroundResult.materials.reefer;
            if(backgroundResult)merged.specialDetails={...backgroundResult.materials.specialDetails,...merged.specialDetails};
            const partialBehindMask=latest.loading&&backgroundResult?.partial===true&&
              (apiNeedsTables||!merged.shipment.documentType||!merged.shipment.voyage||!merged.shipment.etd||!merged.parties.notify?.name);
            if(!historyLookup){
              if(partialBehindMask){await delay(90);continue;}
              return {ok:true,materials:merged};
            }
            if(seenBill&&record?.billOfLadingNo&&compareRef(seenBill)!==compareRef(record.billOfLadingNo)){
              throw Error('SITC 补料接口的订舱号或提单号与本票不一致。');
            }
            const {shipment,parties}=merged;
            const found=Object.keys(shipment).length||Object.keys(merged.cargo).length||Object.keys(parties).length||
              merged.equipment.length||merged.containers.length||merged.routing.length||merged.sections.some(section=>
                section.tables.some(table=>table.rows.length)||section.fields.some(field=>field.value&&
                  ![bookingLabels,billLabels,statusLabels].some(aliases=>labelIs(field.label,aliases))));
            if(!found){pending='SITC 已核实本票，但未读到补料业务字段。';await delay(90);continue;}
            const readOnly=isEdit||latest.inheritedIdentity||!bill||!latest.billOfLadingNo||!lockedStatus(latest.status)||
              !paged.parties.shipper?.name||!paged.parties.consignee?.name||!shipment.vessel||!shipment.pol||!shipment.pod||!!merged.unreadEquipment||partialBehindMask;
            const actualBill=latest.billOfLadingNo||record?.billOfLadingNo||'';
            const sections=fillMaterialSection(merged.sections,'基础信息',{bill:record?.billOfLadingNo},{bill:billLabels});
            return {ok:true,readOnly:Boolean(readOnly),...(partialBehindMask?{partial:true}:{}),materials:{...merged,status:latest.status,billOfLadingNo:actualBill,
              sections:fillMaterialSection(sections,'货物信息',record?.cargo,cargoFields),
              source:{...merged.source,...(readOnly?{readOnly:true}:{})}}};
          }
        }else lastSnapshot=null;
        await delay(90);
      }while(Date.now()<expires);
      if(background){
        capture();
        if(recordError)throw recordError;
        if(backgroundResult&&(!backgroundResult.readOnly||historyLookup))return {ok:true,...backgroundResult};
      }
      if(pending===identityPending)return {ok:false,code:'SITC_MATERIALS_IDENTITY_PENDING',error:pending};
      throw Error(pending);
    }catch(error){return {ok:false,error:error.message};}
  }
  // SITC-JIAXIANG e-booking: the same read-only list and detail requests the SITC「我的订舱」page makes,
  // so the booking list and every booking detail can be shown inside SITC-JIAXIANG. Nothing is written.
  const historyPath='/api/ebusiness/webBookingHeadCom/searhBookingHeadWebComHistory';
  const readFailed='未能读取 SITC「我的订舱」。请确认该 e-booking 账号已登录后重试。';
  // The ETD the list shows: SITC's latest one, or the planned one while there is no other.
  const shownEtd=row=>apiText(row.etdLatest)||apiText(row.latestEtdPol||row.etd);
  const historyTotal=data=>{const total=Number.parseInt(data.totalRecord??data.total,10);return total>=0?total:null;};
  // SITC's own date filter leaves out bookings whose listed ETD is inside the range, so every page is read without
  // dates and the range is applied here, to the ETD shown.
  const etdPageSize=100,etdMaxPages=60;
  async function recordsByEtd(query,from,to,timeoutMs=20000){
    const records=[];
    let read=0;
    for(let page=1;page<=etdMaxPages;page++){
      const data=await readSiteApi(historyPath,{method:'POST',body:{...query,currentPage:page,pageSize:etdPageSize},timeoutMs});
      if(!Array.isArray(data?.records))return null;
      const total=historyTotal(data);
      if(total>etdPageSize*etdMaxPages)break;
      read+=data.records.length;
      records.push(...data.records.filter(row=>{
        const etd=row&&typeof row==='object'?shownEtd(row).slice(0,10).replace(/\//g,'-'):'';
        return !from&&!to||/^\d{4}-\d{2}-\d{2}$/.test(etd)&&(!from||etd>=from)&&(!to||etd<=to);
      }));
      if(total!=null?read>=total:data.records.length<etdPageSize)return records;
      if(!data.records.length)throw Error('SITC「我的订舱」分页数据不完整，请稍后重试。');
    }
    throw Error('按开航日期筛选最多读取 '+etdPageSize*etdMaxPages+' 票，请加上订舱号或提单号缩小范围。');
  }
  // SITC's names for the states that this script does not know by their number.
  const statusDictionary=rows=>rows.some(row=>!apiBookingStatus(row.status)&&/^\d+$/.test(apiText(row.status)))
    ?bookingDictionary(['BOOKING_WEB_STATUS_COM']):null;
  function listedBooking(row,dictionary){
    const code=apiText(row.status),id=apiText(row.bookingHeadWebComId);
    return {id:/^\d{1,20}$/.test(id)?id:'',bookingNo:siteNumber(apiText(row.bkNo)),billNo:siteNumber(apiText(row.blNo)),
      status:apiBookingStatus(code)||siDictionaryLabel(dictionary,'BOOKING_WEB_STATUS_COM',code)||code,
      vessel:apiText(row.vesselName),voyage:apiVoyage(apiText(row.voyageNo),apiText(row.voyageLeg)),lane:apiText(row.serviceLineCode||row.lane),
      pol:apiText(row.pol),pod:apiText(row.pod),del:apiText(row.del),etd:shownEtd(row),
      originalEtd:apiText(row.latestEtdPol||row.etd),containers:apiText(row.crnt),remark:apiText(row.remark),createdAt:apiText(row.createTime)};
  }
  async function listBookings(input={}){
    try{
      const pick=(value,max=40)=>String(value??'').trim().slice(0,max).toUpperCase();
      const day=value=>/^\d{4}-\d{2}-\d{2}$/.test(String(value||''))?String(value):'';
      const page=Math.max(1,Math.min(1000,Number.parseInt(input.page,10)||1));
      const pageSize=[10,20,50,100].includes(Number(input.pageSize))?Number(input.pageSize):20;
      const query={pol:pick(input.pol),pod:pick(input.pod),bkNo:pick(input.bookingNo),etd:'',etdTo:'',
        currentPage:page,pageSize,blNo:pick(input.billNo),remark:'',status:'',vesselCode:'',vesselName:pick(input.vessel),vesselNameCn:'',
        voyageNo:pick(input.voyage),voyageLeg:'',createdFrom:day(input.createdFrom),createdTo:day(input.createdTo),preLock:''};
      const from=day(input.etdFrom),to=day(input.etdTo);
      let records,total;
      if(from||to){
        const matched=await recordsByEtd(query,from,to);
        if(!matched)return {ok:false,code:'SITC_READ_FAILED',error:readFailed};
        total=matched.length;
        records=matched.slice((page-1)*pageSize,page*pageSize);
      }else{
        const data=await readSiteApi(historyPath,{method:'POST',body:query,timeoutMs:20000});
        if(!Array.isArray(data?.records))return {ok:false,code:'SITC_READ_FAILED',error:readFailed};
        total=historyTotal(data);
        records=data.records.filter(row=>row&&typeof row==='object').slice(0,pageSize);
      }
      const dictionary=await statusDictionary(records);
      return {ok:true,page,pageSize,total,bookings:records.map(row=>listedBooking(row,dictionary))};
    }catch(error){return {ok:false,error:error.message};}
  }
  const detailPath='/api/ebusiness/webBookingHeadCom/loadBookingHeadWebInitProps/';
  async function readBookingDetail(input={}){
    try{
      const id=String(input.id??'').trim();
      if(!/^\d{1,20}$/.test(id))return {ok:false,error:'订舱记录编号无效，请刷新列表。'};
      const data=await readSiteApi(detailPath+id,{timeoutMs:20000});
      if(!data||typeof data!=='object'||Array.isArray(data))return {ok:false,code:'SITC_READ_FAILED',error:'未能读取该票订舱详情。请确认该 e-booking 账号已登录后重试。'};
      if(data.bookingHeadWebComId!=null&&String(data.bookingHeadWebComId)!==id)return {ok:false,error:'SITC 返回的订舱与所选记录不一致，请刷新列表。'};
      const statusCode=apiText(data.status),documentMethod=apiText(data.deliveryDocumentMethod);
      const list=value=>Array.isArray(value)?value.filter(row=>row&&typeof row==='object'):[];
      const cargoCodes=list(data.webBkPreContainerComs).map(row=>apiText(row.cargoTypeCode)).filter(Boolean);
      const types=[...(documentMethod?['DELIVERY_DOCMENT_METHOD']:[]),
        ...(!apiBookingStatus(statusCode)&&/^\d+$/.test(statusCode)?['BOOKING_WEB_STATUS_COM']:[])];
      const [dictionary,cargoTypes]=await Promise.all([bookingDictionary(types),
        cargoCodes.length?readSiteApi('/api/ebusiness/autocomplete/queryListCodeName?type=CARGO_TYPE&pageSize=1000&currentPage=1',{timeoutMs:8000}):null]);
      const parsed=siRecordMaterials(data,code=>apiText(list(cargoTypes).find(row=>apiText(row.code)===code)?.name));
      const extend=list(data.webBkExtendComs)[0]||{};
      const shipment={...parsed.ports,etd:apiText(data.etd||data.saillingDate),eta:apiText(data.eta),
        paymentTerm:({'0':'PP','1':'CC'})[apiText(data.paidType)]||'',paymentPlace:apiText(data.paidPalce),
        transportTerms:apiText(data.transportationTerms),
        documentType:siDictionaryLabel(dictionary,'DELIVERY_DOCMENT_METHOD',documentMethod)||SITC_DOCUMENT_TYPES[documentMethod]||documentMethod,
        remark:apiText(data.remark),priceRemark:apiText(data.priceRemark),actualShipper:apiText(data.actualShipper),
        bookingContact:apiText(extend.bookingFwdPerson),bookingPhone:apiText(extend.bookingFwdTel),
        commodity:apiText(data.docCommodity),hsCode:apiText(data.hsCode||data.hsCodeCn),netWeight:apiText(data.cargoNetWeight)};
      for(const key of ['por','pol','pod','del'])shipment[key+'Name']||=apiText(extend[key+'Name']);
      const routing=list(data.webBkRoutingComs).map(row=>({sequence:apiText(row.tripNumber),lane:apiText(row.serviceLineCode),
        vessel:apiText(row.vesselName),voyage:apiVoyage(apiText(row.voyageNo),apiText(row.voyageLeg)),from:apiText(row.portFrom),to:apiText(row.portTo),
        etd:apiText(row.etd||row.portFromEtd),eta:apiText(row.eta||row.portToEta),
        polTerminal:apiText(row.polTerminal),podTerminal:apiText(row.podTerminal)}));
      const {specialDetails,specialCargo}=specialFromApi(data);
      return {ok:true,detail:{id,bookingNo:siteNumber(apiText(data.bkNo||data.bookingNo)),billNo:parsed.billOfLadingNo,
        status:apiBookingStatus(statusCode)||siDictionaryLabel(dictionary,'BOOKING_WEB_STATUS_COM',statusCode)||statusCode,
        transshipment:enabled(data.tsFlag),shipment,cargo:parsed.cargo,parties:parsed.parties,containers:parsed.containers,
        equipment:parsed.equipment,routing,specialCargo,
        specialDetails:Object.entries(specialDetails).map(([label,lines])=>({label,lines}))}};
    }catch(error){return {ok:false,error:error.message};}
  }
  // The same cargo may be booked already, for example on SITC's own page. SITC's list does not show the cargo, so the latest bookings
  // between the same ports with the same boxes are opened and compared. Read only.
  const cargoReads=12,cargoTimeout=8000;
  const lettersOf=value=>apiText(value).normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu,'');
  const amountOf=value=>Number(apiText(value).normalize('NFKC').replace(/,/g,''))||0;
  function boxesOf(rows){
    const boxes=new Map();
    for(const {type,quantity} of rows){
      const name=root.ShipmentCore.normalizeContainerType(type);
      boxes.set(name,(boxes.get(name)||0)+amountOf(quantity));
    }
    return [...boxes].map(([type,quantity])=>quantity+'*'+type).sort().join(',');
  }
  // The list shows 5*40HC or 40HC*5.
  const listedBoxes=text=>[...apiText(text).toUpperCase().matchAll(/(\d+)\s*[X×*]\s*(\d\d[A-Z][A-Z0-9])|(\d\d[A-Z][A-Z0-9])\s*[X×*]\s*(\d+)/g)]
    .map(([,before,type,first,after])=>({type:type||first,quantity:before||after}));
  function cargoKey({containers,shipper,consignee,commodity,packages,grossWeight,volume}){
    const name=value=>lettersOf(apiText(value).split('\n')[0]);
    return {boxes:boxesOf(containers),weight:amountOf(grossWeight),shipper:name(shipper),consignee:name(consignee),
      commodity:lettersOf(commodity),packages:amountOf(packages),volume:amountOf(volume)};
  }
  // SITC asks for boxes and weight in every booking. Names, packages and volume can be missing and count where both have them.
  function sameCargo(left,right){
    const both=name=>left[name]&&right[name],equal=name=>left[name]===right[name];
    return equal('boxes')&&equal('weight')&&['shipper','consignee','packages','volume'].every(name=>!both(name)||equal(name))&&
      ['shipper','commodity'].some(name=>both(name)&&equal(name));
  }
  async function findSameCargo({pol,del,createdFrom,...cargo}={}){
    try{
      const wanted=cargoKey(cargo);
      const rows=await recordsByEtd({pol,pod:'',bkNo:'',etd:'',etdTo:'',blNo:'',remark:'',status:'',vesselCode:'',vesselName:'',vesselNameCn:'',
        voyageNo:'',voyageLeg:'',createdFrom,createdTo:'',preLock:''},'','',cargoTimeout);
      if(!rows)return {ok:false,code:'SITC_READ_FAILED',error:readFailed};
      const dictionary=await statusDictionary(rows);
      const similar=rows.map(row=>listedBooking(row,dictionary)).filter(booking=>{
        const boxes=boxesOf(listedBoxes(booking.containers));
        return (booking.del||booking.pod).toUpperCase()===del&&(!boxes||boxes===wanted.boxes)&&booking.status!=='CANCELED';
      }).sort((left,right)=>right.createdAt.localeCompare(left.createdAt));
      const opened=similar.slice(0,cargoReads);
      const details=await Promise.all(opened.map(({id})=>readSiteApi(detailPath+id,{timeoutMs:cargoTimeout})));
      const bookings=opened.flatMap((booking,index)=>{
        if(!details[index])return [];
        const {containers,cargo:goods,parties}=siRecordMaterials(details[index]);
        const booked=cargoKey({...goods,containers,shipper:parties.shipper?.name,consignee:parties.consignee?.name,
          commodity:goods.description,packages:goods.quantity});
        return sameCargo(wanted,booked)?[{...booking,otherCommodity:booked.commodity!==wanted.commodity}]:[];
      });
      if(!bookings.length&&!details.every(Boolean))return {ok:false,code:'SITC_READ_FAILED',error:readFailed};
      return {ok:true,bookings,compared:opened.length,unread:similar.length-opened.length};
    }catch(error){return {ok:false,error:error.message};}
  }
  const api={lookup,captureVisible,verifyLockedForIlog,searchSailingForIlog,readIlogMaterials,isListPage,confirmation,rowData,matches,taskMarkers,siteNumber,url,
    listBookings,readBookingDetail,findSameCargo};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.SitcMyBooking=api;
})(globalThis);
