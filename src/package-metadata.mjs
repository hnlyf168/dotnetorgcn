// NuGet versions may have four numeric components. Build metadata does not order versions.
const parse=version=>{
  const match=/^(\d+(?:\.\d+){0,3})(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version||'');
  if(!match)throw new Error('Invalid NuGet version');
  return {numbers:match[1].split('.').map(Number),labels:match[2]?.split('.')};
};
export function compareVersions(a,b){
  const x=parse(a),y=parse(b);
  for(let i=0;i<4;i++){const diff=(x.numbers[i]||0)-(y.numbers[i]||0);if(diff)return Math.sign(diff);}
  if(!x.labels||!y.labels)return Number(!x.labels)-Number(!y.labels);
  for(let i=0;i<Math.max(x.labels.length,y.labels.length);i++){
    const a=x.labels[i],b=y.labels[i];
    if(a===undefined||b===undefined)return Number(a!==undefined)-Number(b!==undefined);
    if(a.toLowerCase()===b.toLowerCase())continue;
    const na=/^\d+$/.test(a),nb=/^\d+$/.test(b);
    if(na&&nb)return Math.sign(Number(a)-Number(b));
    if(na!==nb)return na?-1:1;
    return a.toLowerCase()<b.toLowerCase()?-1:1;
  }
  return 0;
}
export function mergePackage(previous,candidate){
  if(!candidate.available)return previous?{...previous,stale:true}:candidate;
  parse(candidate.version);
  if(previous?.version&&compareVersions(candidate.version,previous.version)<0)return {...previous,stale:true};
  if(previous?.version===candidate.version){
    const result={...previous,...candidate,stale:false};
    if(candidate.dependenciesAvailable===undefined){
      result.dependencies=previous.dependencies||[];
      result.dependenciesAvailable=previous.dependenciesAvailable||false;
    }
    return result;
  }
  return {...candidate,dependencies:candidate.dependenciesAvailable?candidate.dependencies:[],dependenciesAvailable:Boolean(candidate.dependenciesAvailable)};
}
export function updateInstallCommand(command,packages){
  const match=/^dotnet add package ([a-z0-9_.-]+)(?: --version [a-z0-9_.+-]+)?$/i.exec(command||'');
  if(!match)return command;
  const pkg=packages.find(p=>p.available&&p.id.toLowerCase()===match[1].toLowerCase());
  if(!pkg)return command;
  parse(pkg.version);
  return `dotnet add package ${pkg.id} --version ${pkg.version}`;
}
