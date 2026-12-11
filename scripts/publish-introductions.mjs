import {readFile,copyFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const git=args=>execFileSync('git',args,{encoding:'utf8'}).trim();
const report=JSON.parse(await readFile('generated/artifacts/intro-review-summary.json','utf8'));
if(!/^[a-f0-9]{40}$/.test(report.baseSha)||git(['rev-parse','HEAD'])!==report.baseSha)throw new Error('main changed during review; retained the newer source. Retry the introduction workflow.');
const files=['content/projects.json','content/project-details.json','content/projects.en.json','content/live-snapshot.json','content/intro-sync-state.json'];
for(const file of files){JSON.parse(await readFile('generated/'+file,'utf8'));await copyFile('generated/'+file,file);}
git(['add','--',...files]);
if(!git(['diff','--cached','--name-only'])){console.log('No content changes to publish.');process.exit(0);}
git(['config','user.name','github-actions[bot]']);
git(['config','user.email','41898282+github-actions[bot]@users.noreply.github.com']);
git(['commit','-m','Update bilingual project introductions from verified upstream documentation']);
// A normal fast-forward push rejects any update that raced with the comparison above.
git(['push','origin','HEAD:main']);
// GITHUB_TOKEN pushes do not trigger push workflows. Dispatch deployment explicitly.
execFileSync('gh',['workflow','run','deploy.yml','--ref','main'],{stdio:'inherit'});
console.log('Validated introductions committed; Cloudflare deployment dispatched.');
