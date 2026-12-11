import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {compareVersions,mergePackage,updateInstallCommand} from '../src/package-metadata.mjs';
import {syncReleaseData} from '../scripts/sync-release-data.mjs';
import {createDataService} from '../src/data-service.mjs';

test('automatic version ordering handles numeric segments, previews and four-part NuGet versions',()=>{
  assert.ok(compareVersions('0.11.10','0.11.9')>0);
  assert.ok(compareVersions('1.0.0','1.0.0-rc.9')>0);
  assert.ok(compareVersions('1.0.0-preview.10','1.0.0-preview.2')>0);
  assert.ok(compareVersions('1.17.1.800','1.17.1.799')>0);
  assert.equal(compareVersions('1.0.0+build2','1.0'),0);
  assert.throws(()=>compareVersions('1.2; echo anything','1.0'));
});

test('a lagging or missing official index cannot downgrade a published snapshot',()=>{
  const previous={id:'Example',available:true,version:'1.2.0',downloads:20};
  assert.equal(mergePackage(previous,{id:'Example',available:true,version:'1.1.0'}).version,'1.2.0');
  assert.equal(mergePackage(previous,{id:'Example',available:false}).available,true);
  assert.equal(previous.stale,undefined);
});

test('version changes discard stale dependency metadata, while a same-version refresh retains verified dependencies',()=>{
  const previous={id:'Example',version:'1.0.0',dependencies:[{id:'OldDependency'}],dependenciesAvailable:true,stale:true};
  const changed=mergePackage(previous,{id:'Example',available:true,version:'1.1.0'});
  assert.deepEqual(changed.dependencies,[]);assert.equal(changed.dependenciesAvailable,false);
  const verified=mergePackage(previous,{id:'Example',available:true,version:'1.1.0',dependencies:[{id:'NewDependency'}],dependenciesAvailable:true});
  assert.deepEqual(verified.dependencies,[{id:'NewDependency'}]);assert.equal(verified.dependenciesAvailable,true);
  const same=mergePackage(previous,{id:'Example',available:true,version:'1.0.0',downloads:21,dependencies:[]});
  assert.deepEqual(same.dependencies,previous.dependencies);assert.equal(same.dependenciesAvailable,true);assert.equal(same.stale,false);
});

test('install commands follow the named package rather than an unrelated application or extension release',()=>{
  const packages=[{id:'Example.Core',version:'1.2.0',available:true},{id:'Example.Gpu',version:'2.0.0',available:true}];
  assert.equal(updateInstallCommand('dotnet add package Example.Core --version 1.0.0',packages),'dotnet add package Example.Core --version 1.2.0');
  assert.equal(updateInstallCommand('git clone https://github.com/example/project.git',packages),'git clone https://github.com/example/project.git');
});

test('stable synchronization excludes preview packages from the official query',async()=>{
  const service=createDataService({projects:[],members:{members:[]},fetcher:async url=>{
    assert.equal(new URL(url).searchParams.get('prerelease'),'false');
    return Response.json({data:[{id:'Example',version:'1.1.0',totalDownloads:1}]});
  }});
  assert.equal((await service.packageInfo('Example',{prerelease:false})).version,'1.1.0');
});

test('scheduled refresh preserves curated descriptions and failed extensions, and separates application release from NuGet',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'dotnetorgcn-release-test-'));
  try{
    await mkdir(join(dir,'content'));
    const catalog={owner:'org',projects:[{name:'Example',title:'Example',repositoryId:42,owner:'org',stars:2,description:'Curated 1.0 introduction',command:'dotnet add package Example.Core --version 1.0.0',nugetPackages:['Example.Core','Example.Gpu']}]};
    const snapshot={generatedAt:'2026-12-10T00:00:00Z',projects:{example:{stars:2,packages:[{id:'Example.Core',version:'1.0.0',available:true},{id:'Example.Gpu',version:'1.0.0',available:true}]}}};
    await writeFile(join(dir,'content/projects.json'),JSON.stringify(catalog));
    await writeFile(join(dir,'content/live-snapshot.json'),JSON.stringify(snapshot));
    const fetcher=async(url,options)=>{
      const u=new URL(url);
      if(u.host==='api.github.com'){
        assert.equal(options.headers.Authorization,'Bearer test-only-token');
        if(u.pathname.includes('/releases/'))return Response.json({tag_name:'v9.0.0',html_url:'https://github.com/org/Example/releases/tag/v9.0.0',published_at:'2026-12-11T00:00:00Z'});
        return Response.json({id:42,full_name:'org/Example',owner:{login:'org'},stargazers_count:3,fork:false,html_url:'https://github.com/org/Example'});
      }
      assert.equal(options.headers.Authorization,undefined);
      if(u.searchParams.get('q')==='packageid:Example.Gpu')return new Response(null,{status:503});
      return Response.json({data:[{id:'Example.Core',version:'1.2.0',totalDownloads:20}]});
    };
    const result=await syncReleaseData({root:pathToFileURL(dir+sep),token:'test-only-token',fetcher,dryRun:true,now:()=> '2026-12-11T00:00:00Z'});
    assert.equal(result.catalog.projects[0].description,catalog.projects[0].description);
    assert.equal(result.catalog.projects[0].command,'dotnet add package Example.Core --version 1.2.0');
    assert.equal(result.snapshot.projects.example.release.tag,'v9.0.0');
    assert.deepEqual(result.snapshot.projects.example.packages.map(p=>p.version),['1.2.0','1.0.0']);
    assert.equal(result.failures.length,1);
    assert.equal(JSON.parse(await readFile(join(dir,'content/projects.json'),'utf8')).projects[0].stars,2);
  }finally{await rm(dir,{recursive:true,force:true});}
});
