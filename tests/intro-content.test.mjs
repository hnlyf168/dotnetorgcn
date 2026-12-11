import test from 'node:test';
import assert from 'node:assert/strict';
import {fingerprint,validateIntroduction,applyIntroduction} from '../scripts/intro-content.mjs';
import {callModel} from '../scripts/update-introductions.mjs';

const sources=[{url:'https://github.com/org/Example/blob/main/README.md',sha:'a',text:'Example 1.2.0 supports document layout analysis on .NET 10.'}];
const packages=[{id:'Example',version:'1.2.0',downloads:1}];
const prose={description:'文档版面分析项目',features:['Document layout','Managed API','Version 1.2.0'],note:'Requires .NET 10.',overview:'Document layout analysis with a managed API.',scenarios:['Document parsing'],requirements:['.NET 10'],steps:['Install Example 1.2.0'],resources:[{title:'README',url:sources[0].url}]};
const proposal=()=>({changed:true,reason:'Update documented layout support',zh:structuredClone(prose),en:{...structuredClone(prose),description:'Document layout analysis'},citations:[{url:sources[0].url,quote:'supports document layout analysis'}]});
const context={sources,packages};

test('cloud review fingerprints ignore popularity but detect README, package and prompt changes',()=>{
  const initial=fingerprint(sources,packages,'prompt');
  assert.equal(initial,fingerprint(sources,[{...packages[0],downloads:9999}],'prompt'));
  assert.notEqual(initial,fingerprint([{...sources[0],sha:'b'}],packages,'prompt'));
  assert.notEqual(initial,fingerprint(sources,[{...packages[0],version:'1.3.0'}],'prompt'));
  assert.notEqual(initial,fingerprint(sources,packages,'new prompt'));
});

test('cloud-generated content requires exact source evidence, known versions and both locales',()=>{
  assert.equal(validateIntroduction(proposal(),context).changed,true);
  const badQuote=proposal();badQuote.citations[0].quote='Made up evidence which does not exist';
  assert.throws(()=>validateIntroduction(badQuote,context),/Citation/);
  const badVersion=proposal();badVersion.en.steps=['Install Example 99.9.9'];
  assert.throws(()=>validateIntroduction(badVersion,context),/version/);
  const missing=proposal();delete missing.en;
  assert.throws(()=>validateIntroduction(missing,context));
});

test('model output cannot set repository identity, commands, scripts or arbitrary resource destinations',()=>{
  for(const key of ['owner','command','repositoryId','__proto__']){
    const value=proposal();Object.defineProperty(value,key,{value:'injected',enumerable:true});
    assert.throws(()=>validateIntroduction(value,context),/fields/);
  }
  const value=proposal();value.zh.resources[0].url='https://attacker.invalid/capture';
  assert.throws(()=>validateIntroduction(value,context),/resource/);
  const original={name:'Example',owner:'org',repositoryId:42,command:'dotnet add package Example --version 1.2.0',featured:true};
  const merged=applyIntroduction(original,{requirements:['Old requirement']},{title:'Example'},proposal());
  assert.equal(merged.project.command,original.command);assert.equal(merged.project.owner,'org');assert.equal(merged.project.featured,true);
  assert.deepEqual(original,{name:'Example',owner:'org',repositoryId:42,command:'dotnet add package Example --version 1.2.0',featured:true});
});

test('an immaterial documentation edit retains the curated introduction and new projects require a category',()=>{
  const value=validateIntroduction({changed:false,reason:'Only a QR code changed'},context);
  const p={description:'Keep this introduction'};
  assert.equal(applyIntroduction(p,{}, {},value).project.description,p.description);
  assert.throws(()=>validateIntroduction(proposal(),{...context,isNew:true}),/category/);
  assert.equal(validateIntroduction({...proposal(),category:'ai'},{...context,isNew:true}).category,'ai');
});

test('Cloudflare inference uses the account endpoint without redirects or repository credentials',async()=>{
  const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_AI_API_TOKEN:'test-ai-token',GITHUB_TOKEN:'never-send-this'};
  const result=await callModel([{role:'user',content:'Public README only'}],{env,fetcher:async(url,options)=>{
    assert.equal(url,`https://api.cloudflare.com/client/v4/accounts/${'a'.repeat(32)}/ai/v1/chat/completions`);
    assert.equal(options.redirect,'error');assert.equal(options.headers.Authorization,'Bearer test-ai-token');
    assert.ok(!options.body.includes('never-send-this'));
    return Response.json({choices:[{finish_reason:'stop',message:{content:'{"changed":false,"reason":"No material change"}'}}]});
  }});
  assert.equal(result.result.changed,false);
});

test('model authorization failures do not leak provider bodies and truncated outputs cannot publish',async()=>{
  const env={CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32),CLOUDFLARE_AI_API_TOKEN:'private-test-token'};
  await assert.rejects(callModel([],{env,fetcher:async()=>new Response('private-test-token',{status:403})}),e=>e.message.includes('authorization')&&!e.message.includes('private-test-token'));
  await assert.rejects(callModel([],{env,fetcher:async()=>Response.json({choices:[{finish_reason:'length',message:{content:'{"changed":true'}}]})}),/truncated/);
});
