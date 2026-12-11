import {createHash} from 'node:crypto';

export const proseFields=['description','features','note','overview','scenarios','requirements','steps','resources'];
const keys=(value,allowed)=>{
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!allowed.includes(k)))throw new Error('Unexpected introduction fields');
};
const string=(value,max)=>{
  if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u0008]/.test(value))throw new Error('Invalid introduction text');
};
const normalize=value=>value.replace(/\s+/g,' ').trim();
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function fingerprint(sources,packages,prompt){
  return digest({sources:sources.map(({url,text,sha})=>({url,text,sha})),packages:packages.map(({id,version})=>({id,version})),prompt});
}
export function validateIntroduction(result,{sources,packages,isNew=false}){
  keys(result,['changed','reason','zh','en','citations','category']);
  if(typeof result.changed!=='boolean')throw new Error('Missing change decision');
  string(result.reason,600);
  if(!result.changed){if(isNew)throw new Error('New project needs an introduction');return result;}
  const urls=new Set(sources.map(s=>s.url));
  const evidence=JSON.stringify(sources)+'\n'+JSON.stringify(packages);
  const versions=new Set(evidence.match(/\b\d+\.\d+\.\d+(?:\.\d+)?(?:-[a-z0-9.-]+)?/gi)||[]);
  for(const locale of ['zh','en']){
    const value=result[locale];keys(value,proseFields);
    for(const name of ['description','note','overview'])string(value[name],name==='description'?(locale==='zh'?220:360):name==='note'?900:1800);
    if(locale==='zh'&&!/[\u3400-\u9fff]/.test(value.description))throw new Error('Chinese introduction missing');
    for(const name of ['features','scenarios','requirements','steps']){
      const list=value[name];
      if(!Array.isArray(list)||list.length<(name==='features'?3:1)||list.length>(name==='features'?3:6))throw new Error('Invalid introduction list');
      for(const item of list)string(item,600);
    }
    if(!Array.isArray(value.resources)||!value.resources.length||value.resources.length>5)throw new Error('Missing source links');
    for(const link of value.resources){keys(link,['title','url']);string(link.title,140);if(!urls.has(link.url))throw new Error('Unverified resource URL');}
    for(const version of JSON.stringify(value).match(/\b\d+\.\d+\.\d+(?:\.\d+)?(?:-[a-z0-9.-]+)?/gi)||[])if(!versions.has(version))throw new Error('Unsupported version in generated introduction');
  }
  if(!Array.isArray(result.citations)||!result.citations.length||result.citations.length>8)throw new Error('Missing supporting evidence');
  for(const citation of result.citations){
    keys(citation,['url','quote']);string(citation.quote,600);
    const source=sources.find(s=>s.url===citation.url);
    if(!source||normalize(citation.quote).length<12||!normalize(source.text).includes(normalize(citation.quote)))throw new Error('Citation is not in the fetched evidence');
  }
  if(isNew&&!['ai','infra','connect','apps'].includes(result.category))throw new Error('Invalid new project category');
  return result;
}
export function applyIntroduction(project,details,english,result){
  const p={...project},d={...details},en={...english};
  if(!result.changed)return {project:p,details:d,english:en};
  for(const key of ['description','features','note'])p[key]=result.zh[key];
  for(const key of ['overview','scenarios','requirements','steps','resources'])d[key]=result.zh[key];
  for(const key of proseFields)en[key]=result.en[key];
  return {project:p,details:d,english:en};
}
