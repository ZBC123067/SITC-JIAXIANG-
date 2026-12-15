(function(root){
  'use strict';
  const text=value=>String(value??'').trim();
  const words=value=>text(value).normalize('NFKD').replace(/\p{M}/gu,'').toUpperCase()
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const key=value=>words(value).join('');
  const portCode=/^[A-Z]{2}[A-Z0-9]{3}$/;
  let countries;

  function countryNames(){
    if(countries)return countries;
    countries=new Map();
    if(typeof Intl.DisplayNames==='function'){
      const english=new Intl.DisplayNames('en',{type:'region',fallback:'none'});
      const chinese=new Intl.DisplayNames('zh-CN',{type:'region',fallback:'none'});
      for(const first of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')for(const second of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'){
        const code=first+second,name=english.of(code);
        if(!name||code==='ZZ')continue;
        for(const alias of [code,name,chinese.of(code)]){
          const normalized=key(alias);
          if(normalized&&!countries.has(normalized))countries.set(normalized,code);
        }
      }
    }
    for(const [code,...aliases] of [
      ['CN','China','PRC',"People's Republic of China",'中国','中國'],
      ['MY','Malaysia','马来西亚','馬來西亞'],
      ['TH','Thailand','泰国','泰國'],
      ['VN','Vietnam','Viet Nam','越南'],
      ['GB','UK','United Kingdom','英国','英國'],
      ['US','USA','United States','United States of America','美国','美國'],
      ['KR','South Korea','Republic of Korea','韩国','韓國']
    ])for(const alias of [code,...aliases])countries.set(key(alias),code);
    return countries;
  }

  function qualifiedName(value){
    value=text(value).normalize('NFKC');
    const explicit=value.match(/^(.+?)\s*\(([^()]+)\)$/u)||value.match(/^(.+),\s*([^,]+)$/u);
    if(explicit){
      const country=countryNames().get(key(explicit[2]));
      return country?{port:explicit[1].trim(),country,explicit:true}:null;
    }
    const terms=value.split(/\s+/u);
    for(let split=Math.max(1,terms.length-8);split<terms.length;split++){
      const country=countryNames().get(key(terms.slice(split).join(' ')));
      if(country)return {port:terms.slice(0,split).join(' '),country,explicit:false};
    }
    return null;
  }

  function fuzzyRank(entry,normalized,tokens,portStem){
    if(entry.port.code.startsWith(normalized))return 0;
    if(entry.names.some(name=>name.startsWith(normalized)))return 1;
    if(entry.port.code.includes(normalized)||entry.names.some(name=>name.includes(normalized)))return 2;
    if(tokens.length>1&&entry.names.some(name=>tokens.every(token=>name.includes(token))))return 3;
    if(portStem&&entry.names.some(name=>name===portStem||(name.startsWith(portStem)&&name.endsWith('港'))))return 4;
    return -1;
  }

  function createCatalog(input={}){
    const rows=new Map();
    for(const row of Array.isArray(input?.ports)?input.ports:[]){
      const code=text(row?.code).toUpperCase(),name=text(row?.name),localName=text(row?.localName);
      if(!portCode.test(code))continue;
      const country=text(row?.country).toUpperCase();
      const port=Object.freeze({code,name,localName,country:/^[A-Z]{2}$/.test(country)?country:''});
      rows.set(JSON.stringify(port),port);
    }
    const entries=[...rows.values()].map(port=>({port,names:[key(port.name),key(port.localName)].filter(Boolean)}));
    const compare=(a,b)=>a<b?-1:a>b?1:0;
    entries.sort((a,b)=>compare(a.port.code,b.port.code)||compare(a.port.name,b.port.name)||
      compare(a.port.localName,b.port.localName)||compare(a.port.country,b.port.country));
    const codes=new Map(),names=new Map();
    for(const entry of entries){
      for(const [index,values] of [[codes,[entry.port.code]],[names,new Set(entry.names)]]){
        for(const value of values){
          if(!index.has(value))index.set(value,[]);
          index.get(value).push(entry);
        }
      }
    }
    const exactMatches=value=>codes.get(value)||names.get(value)||[];

    function resolve(value,limit=8){
      const max=limit==='all'?entries.length:Number.isFinite(limit)?Math.min(100,Math.max(0,Math.floor(limit))):8;
      const result=(status,matches=[],port)=>({status,total:matches.length,
        candidates:matches.slice(0,max).map(entry=>entry.port),...(port?{port}:{})});
      const raw=text(value).normalize('NFKC');
      const whole=key(raw);
      if(!whole)return result('none');
      const wholeMatches=exactMatches(whole);
      const qualifier=qualifiedName(raw);
      const qualified=qualifier&&(qualifier.explicit||!wholeMatches.length);
      const search=qualified?qualifier.port:raw;
      const normalized=qualified?key(search):whole;
      const exact=qualified?exactMatches(normalized):wholeMatches;
      let matches=exact;
      if(!matches.length&&normalized.length>=2){
        const searchWords=words(search);
        const portStem=/^\p{Script=Han}{2,}港$/u.test(normalized)?normalized.slice(0,-1):'';
        matches=entries.map(entry=>({entry,rank:fuzzyRank(entry,normalized,searchWords,portStem)}))
          .filter(candidate=>candidate.rank>=0).sort((a,b)=>a.rank-b.rank).map(candidate=>candidate.entry);
      }
      if(qualified&&matches.length){
        matches=matches.filter(({port})=>!port.country||port.country===qualifier.country);
        if(!matches.length)return result('conflict');
      }
      if(!matches.length)return result('none');
      if(matches.length>1)return result('ambiguous',matches);
      const port=matches[0].port;
      if(exact.length&&(!qualified||port.country))return result('exact',matches,port);
      return result('fuzzy',matches);
    }

    const metadata=Object.freeze({source:text(input?.source),updatedOn:text(input?.updatedOn),count:entries.length});
    const all=Object.freeze(entries.map(entry=>entry.port));
    return Object.freeze({metadata,resolve,all});
  }

  const isCommonJS=typeof module==='object'&&typeof module.exports==='object';
  let bundled=root.SitcPortData;
  if(isCommonJS&&!bundled){
    try{const data=require('./sitc-ports-data.js');bundled=data?.ports?data:root.SitcPortData;}
    catch(error){if(error.code!=='MODULE_NOT_FOUND'||!error.message.includes("'./sitc-ports-data.js'"))throw error;}
  }
  const api=Object.freeze({...createCatalog(bundled),createCatalog,qualifiedName});
  if(isCommonJS)module.exports=api;else root.SitcPorts=api;
})(globalThis);
