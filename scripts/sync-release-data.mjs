import {readFile,writeFile,appendFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {applyRepositoryMetadata} from './project-metadata.mjs';
import {createDataService,projectSlug} from '../src/data-service.mjs';
import {mergePackage,updateInstallCommand} from '../src/package-metadata.mjs';

export async function syncReleaseData({root=new URL('../',import.meta.url),fetcher=fetch,githubFetch=fetcher,token=process.env.GITHUB_TOKEN||'',dryRun=false,now=()=>new Date().toISOString()}={}){
  const file=path=>new URL(path,root);
  const read=async path=>JSON.parse(await readFile(file(path),'utf8'));
  const [catalog,snapshot]=await Promise.all([read('content/projects.json'),read('content/live-snapshot.json')]);
  const service=createDataService({projects:catalog.projects,members:{members:[]},snapshot,fetcher,now});
  const headers={Accept:'application/vnd.github+json','User-Agent':'dotnet-org-cn-release-sync',...(token?{Authorization:`Bearer ${token}`}:{})};
  const notes=[],failures=[],stamp=now();
  const github=async path=>{
    const response=await githubFetch(`https://api.github.com${path}`,{headers,signal:AbortSignal.timeout(20000)});
    if(response.status===404)return null;
    if(!response.ok)throw new Error(`GitHub returned ${response.status}`);
    return response.json();
  };
  const sync=async project=>{
    const slug=projectSlug(project);
    const previous=snapshot.projects?.[slug]||service.fallback(project);
    const record={...previous,packages:[]};
    try{
      const repo=await github(Number.isSafeInteger(project.repositoryId)?`/repositories/${project.repositoryId}`:`/repos/${project.owner||catalog.owner}/${project.name}`);
      if(!repo||repo.private||repo.id!==project.repositoryId)throw new Error('Public repository identity unavailable');
      Object.assign(project,applyRepositoryMetadata(project,repo,catalog.owner));
      Object.assign(record,{slug,name:project.title,owner:project.owner,repository:repo.html_url,stars:repo.stargazers_count,forks:repo.forks_count,issues:repo.open_issues_count,pushedAt:repo.pushed_at,license:repo.license?.spdx_id||null,updatedAt:stamp});
      try{
        const release=await github(`/repos/${repo.full_name}/releases/latest`);
        if(release)record.release={tag:release.tag_name,url:release.html_url,publishedAt:release.published_at};
      }catch{failures.push(`${project.name}: release metadata unavailable; retained previous value`);}
    }catch{failures.push(`${project.name}: repository metadata unavailable; retained previous value`);}
    record.packages=await Promise.all((project.nugetPackages||[]).map(async id=>{
      const old=previous.packages?.find(p=>p.id.toLowerCase()===id.toLowerCase());
      try{
        const candidate=await service.packageInfo(id,{prerelease:Boolean(old?.prerelease||old?.version?.includes('-'))});
        const current=mergePackage(old,candidate);
        if(current.stale)failures.push(`${id}: index unavailable or older; retained previous version`);
        if(current.version&&current.version!==old?.version)notes.push(`${id}: ${old?.version||'new'} → ${current.version}`);
        return current;
      }catch{
        failures.push(`${id}: package metadata unavailable; retained previous value`);
        return old?{...old,stale:true}:{id,available:false,stale:true};
      }
    }));
    project.command=updateInstallCommand(project.command,record.packages);
    snapshot.projects??={};snapshot.projects[slug]=record;
  };
  // Bound upstream load while allowing each project's independent packages to resolve together.
  for(let i=0;i<catalog.projects.length;i+=3)await Promise.all(catalog.projects.slice(i,i+3).map(sync));
  catalog.syncedAt=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(stamp));
  snapshot.generatedAt=stamp;
  const report=`## Automatic project data refresh\n\nChecked ${catalog.projects.length} projects. Descriptions stay curated until the scheduled bilingual documentation review.\n\n${notes.length?notes.map(n=>`- ${n}`).join('\n'):'No package version changes.'}${failures.length?'\n\n### Retained cached data\n\n'+failures.map(n=>`- ${n}`).join('\n'):''}\n`;
  if(!dryRun){
    await writeFile(file('content/projects.json'),JSON.stringify(catalog,null,2)+'\n');
    await writeFile(file('content/live-snapshot.json'),JSON.stringify(snapshot,null,2)+'\n');
    if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,report);
  }
  console.log(report);
  return {catalog,snapshot,notes,failures};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await syncReleaseData({dryRun:process.argv.includes('--dry-run')});
