import {readFile,writeFile,appendFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDataService} from '../src/data-service.mjs';
import {digest,fingerprint,validateIntroduction,applyIntroduction} from './intro-content.mjs';

const root=new URL('../',import.meta.url);
const read=async name=>JSON.parse(await readFile(new URL(name,root),'utf8'));
async function optionalRead(name){try{return await read(name);}catch(e){if(e.code==='ENOENT')return {projects:{}};throw e;}}
const githubHeaders={Accept:'application/vnd.github+json','User-Agent':'dotnet-org-cn-introductions',...(process.env.GITHUB_TOKEN?{Authorization:`Bearer ${process.env.GITHUB_TOKEN}`}:{})};
async function github(path,fetcher=fetch){
  const r=await fetcher('https://api.github.com'+path,{headers:githubHeaders,redirect:'error',signal:AbortSignal.timeout(30000)});
  if(r.status===404)return null;
  if(!r.ok)throw new Error(`GitHub evidence request failed (${r.status})`);
  return r.json();
}
async function document(repo,path,fetcher){
  const data=await github(`/repos/${repo.full_name}/${path}`,fetcher);
  if(!data)return null;
  if(data.encoding!=='base64'||data.size>600000)throw new Error('Unsupported README encoding or size');
  return {url:data.html_url,sha:data.sha,text:Buffer.from(data.content,'base64').toString('utf8').slice(0,30000)};
}
export async function callModel(messages,{fetcher=fetch,env=process.env}={}){
  const provider=env.WEBSITE_AI_PROVIDER||'cloudflare';
  let endpoint,key,model;
  if(provider==='cloudflare'){
    if(!/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID||''))throw new Error('Cloudflare Account ID is missing');
    key=env.CLOUDFLARE_AI_API_TOKEN||env.CLOUDFLARE_API_TOKEN;
    if(!key)throw new Error('Configure CLOUDFLARE_AI_API_TOKEN with Workers AI Read and Edit permissions');
    endpoint=`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`;
    model=env.WEBSITE_AI_MODEL||'@cf/zai-org/glm-4.7-flash';
  }else if(provider==='compatible'){
    key=env.WEBSITE_AI_API_KEY;model=env.WEBSITE_AI_MODEL;
    const base=new URL(env.WEBSITE_AI_BASE_URL||'');
    if(base.protocol!=='https:'||base.username||base.password||!key||!model)throw new Error('Configure an HTTPS model endpoint, model name and WEBSITE_AI_API_KEY');
    endpoint=base.href.replace(/\/$/,'')+'/chat/completions';
  }else throw new Error('Unsupported model provider');
  const r=await fetcher(endpoint,{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({model,messages,stream:false,max_completion_tokens:6000,temperature:0.1,response_format:{type:'json_object'}}),signal:AbortSignal.timeout(240000)});
  if(!r.ok){
    // Do not print upstream bodies: provider errors can contain request text or credentials.
    if(r.status===401||r.status===403)throw new Error(`Model authorization failed (${r.status}); Cloudflare requires Workers AI Read and Edit permissions. Configure CLOUDFLARE_AI_API_TOKEN; the deployment token alone may not have them.`);
    throw new Error(`Model request failed (${r.status}); existing introductions retained`);
  }
  const body=await r.json();
  if(body.choices?.[0]?.finish_reason==='length')throw new Error('Model output was truncated');
  const content=body.choices?.[0]?.message?.content;
  if(typeof content!=='string')throw new Error('Missing model JSON response');
  return {result:JSON.parse(content),model};
}
export async function updateIntroductions({githubFetcher=fetch}={}){
  const [catalog,details,english,snapshot,state,prompt]=await Promise.all([read('content/projects.json'),read('content/project-details.json'),read('content/projects.en.json'),read('content/live-snapshot.json'),optionalRead('content/intro-sync-state.json'),readFile(new URL('.github/intro-updater-prompt.md',root),'utf8')]);
  const seed=process.argv.includes('--seed'),probe=process.argv.includes('--probe');
  if(probe){await callModel([{role:'system',content:'Return only JSON.'},{role:'user',content:'Return {"ok":true}.'}]);console.log('Cloud model authorization and JSON response verified.');return;}
  const filter=process.env.INTRO_PROJECT||'';
  if(filter&&!catalog.projects.some(p=>p.name.toLowerCase()===filter.toLowerCase()))throw new Error('Unknown requested project');
  const max=Math.max(1,Math.min(6,Number(process.env.INTRO_MAX_PROJECTS)||6));
  const force=process.env.INTRO_FORCE==='true';
  const reviews=[],discovered=[];
  const community=await read('content/members.json');
  const upstream=await github(`/orgs/${encodeURIComponent(community.organization)}/repos?per_page=100&sort=updated`,githubFetcher);
  for(const repo of upstream||[])if(!repo.private&&!repo.archived&&!repo.fork&&!repo.name.startsWith('.')&&repo.name!=='community'&&!catalog.projects.some(p=>p.repositoryId===repo.id))discovered.push(repo);
  const projects=[...catalog.projects];
  for(const repo of discovered)projects.push({name:repo.name,title:repo.name,owner:repo.owner.login,repositoryId:repo.id,stars:repo.stargazers_count,fork:false,category:'apps',icon:'code',eyebrow:'社区开源项目',tags:['.NET','Open source'],command:`git clone ${repo.html_url}.git`,nugetPackages:[],_new:true});
  const service=createDataService({projects:[],members:{members:[]}});
  for(const original of projects){
    if(filter&&original.name.toLowerCase()!==filter.toLowerCase())continue;
    const isNew=original._new===true;
    const repo=await github(`/repositories/${original.repositoryId}`,githubFetcher);
    if(!repo||repo.private||repo.id!==original.repositoryId)throw new Error('Public repository identity could not be verified');
    const [main,en,release]=await Promise.all([document(repo,'readme',githubFetcher),document(repo,'contents/README.en.md',githubFetcher),github(`/repos/${repo.full_name}/releases/latest`,githubFetcher)]);
    if(!main)throw new Error(`README unavailable for ${original.name}`);
    const sources=[main,...(en&&en.url!==main.url?[en]:[]),...(release?[{url:release.html_url,text:(release.body||release.name||release.tag_name).slice(0,18000)}]:[])];
    const slug=original.slug||original.name.toLowerCase();
    let packages=snapshot.projects?.[slug]?.packages||[];
    if(isNew){
      const ids=[...main.text.matchAll(/(?:https:\/\/www\.nuget\.org\/packages\/|dotnet add package\s+)([a-z0-9_.-]+)/gi)].map(x=>x[1]);
      original.nugetPackages=[...new Set(ids)].filter(id=>id.toLowerCase().includes(original.name.toLowerCase())).slice(0,5);
      packages=await Promise.all(original.nugetPackages.map(id=>service.packageInfo(id,{prerelease:false})));
      original.nugetPackages=packages.filter(p=>p.available).map(p=>p.id);
      if(packages[0]?.available)original.command=`dotnet add package ${packages[0].id} --version ${packages[0].version}`;
    }
    const hash=fingerprint(sources,packages,prompt),key=String(repo.id);
    if(seed){if(!isNew)state.projects[key]={name:original.name,fingerprint:hash,seededAt:new Date().toISOString()};continue;}
    if(!force&&state.projects[key]?.fingerprint===hash)continue;
    if(reviews.length>=max)break;
    const project={...original};delete project._new;
    const current={project,details:details[project.name]||null,english:english[project.name]||null};
    const generated=await callModel([{role:'system',content:prompt},{role:'user',content:JSON.stringify({isNew,current,packages:packages.map(({id,version,available})=>({id,version,available})),sources})}]);
    const result=validateIntroduction(generated.result,{sources,packages,isNew});
    const merged=applyIntroduction(project,details[project.name],english[project.name]||(isNew?{eyebrow:'Community open source',tags:['.NET','Open source']}:{}),result);
    if(isNew){merged.project.category=result.category;catalog.projects.push(merged.project);snapshot.projects[slug]={slug,name:project.title,owner:project.owner,repository:repo.html_url,stars:repo.stargazers_count,forks:repo.forks_count,issues:repo.open_issues_count,pushedAt:repo.pushed_at,packages,stargazers:{users:[],available:false,hasMore:false,page:1},source:'snapshot',updatedAt:new Date().toISOString()};}
    else catalog.projects[catalog.projects.findIndex(p=>p.repositoryId===repo.id)]=merged.project;
    details[project.name]=merged.details;english[project.name]=merged.english;
    state.projects[key]={name:project.name,fingerprint:hash,reviewedAt:new Date().toISOString(),model:generated.model,changed:result.changed,reason:result.reason,citations:result.citations||[]};
    reviews.push({name:project.name,changed:result.changed,isNew,reason:result.reason});
  }
  const files={'content/intro-sync-state.json':state};
  if(!seed&&reviews.length)Object.assign(files,{'content/projects.json':catalog,'content/project-details.json':details,'content/projects.en.json':english,'content/live-snapshot.json':snapshot});
  // All responses have been validated before any content file is written.
  for(const [name,value] of Object.entries(files))if(seed||reviews.length)await writeFile(new URL(name,root),JSON.stringify(value,null,2)+'\n');
  await mkdir(new URL('artifacts/',root),{recursive:true});
  await writeFile(new URL('artifacts/intro-review-summary.json',root),JSON.stringify({baseSha:process.env.GITHUB_SHA||'',reviews,discovered:discovered.map(r=>r.name),promptHash:digest(prompt)},null,2)+'\n');
  if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,`updated=${reviews.length>0}\n`);
  if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,`## Cloud introduction review\n\nReviewed ${reviews.length} changed projects.\n\n${reviews.map(r=>`- ${r.name}: ${r.changed?'updated':'retained'}${r.isNew?' (new project)':''}`).join('\n')}\n`);
  console.log(JSON.stringify({seeded:seed,reviewed:reviews.length,reviews:reviews.map(({name,changed,isNew})=>({name,changed,isNew}))}));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await updateIntroductions();
