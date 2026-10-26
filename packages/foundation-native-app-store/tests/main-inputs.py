#!/usr/bin/env python3
"""Read-only conservative mobile build-input snapshot. No native/package build."""
import argparse,hashlib,json,os,pathlib,time
ROOT=pathlib.Path(__file__).resolve().parents[3]
def sha(p):
 h=hashlib.sha256()
 with open(p,'rb') as f:
  for b in iter(lambda:f.read(1048576),b''):h.update(b)
 return h.hexdigest()
def snapshot():
 entries={};stats={};excluded={'node_modules','Pods','build','.gradle','.cxx','.hvigor','.git','__pycache__','.release-build','coverage','.cache','harmony'}
 def add(p,key=None):
  key=key or str(p.relative_to(ROOT));st=p.lstat()
  if p.is_symlink():
   row={'path':key,'kind':'symlink','target':os.readlink(p)}
   if p.is_file():row.update(bytes=p.stat().st_size,sha256=sha(p))
   entries[key]=row
  elif p.is_file():entries[key]={'path':key,'kind':'file','bytes':st.st_size,'sha256':sha(p)}
 def walk(base,group,dependency=False):
  before=len(entries)
  if not base.exists():stats[group]={'present':False};return
  for dir,dirs,files in os.walk(base,followlinks=False):
   d=pathlib.Path(dir)
   for name in list(dirs):
    q=d/name;rel=q.relative_to(base).parts
    if q.is_symlink():add(q);dirs.remove(name);continue
    # Node packages often ship compiled JS in 'build'; retain it. Exclude only native outputs/caches.
    skip=(name in {'.git','.cache','.gradle','.cxx','.hvigor','Pods','__pycache__','coverage'} or (name=='build' and any(x in rel[:-1] for x in ['android','ios','ReactAndroid','ReactCommon'])) or (name=='node_modules' and not dependency)) if dependency else name in excluded
    if skip:dirs.remove(name)
   for f in files:add(d/f)
  stats[group]={'present':True,'entries':len(entries)-before}
 for name in ['package.json','package-lock.json','foundation.packages.json','.npmrc','.yarnrc','.yarnrc.yml','yarn.lock','CLAUDE.md']:
  p=ROOT/name
  if p.exists() or p.is_symlink():add(p)
 for dir in ['apps/mobile','packages','modules','tools/delivery','tools/release-boundary']:
  walk(ROOT/dir,dir)
 for dir in ['node_modules','apps/mobile/node_modules']:
  walk(ROOT/dir,dir,True)
 generated={}
 for rel in ['apps/mobile/android/app/build/generated/autolinking','apps/mobile/ios/build/generated/ios','apps/mobile/ios/Pods/Local Podspecs','apps/mobile/ios/Pods/Target Support Files','apps/mobile/ios/Pods/Pods.xcodeproj']:
  base=ROOT/rel
  if not base.exists():generated[rel]={'present':False};continue
  files=[]
  for d,dirs,names in os.walk(base,followlinks=False):
   for name in names:
    q=pathlib.Path(d)/name
    if q.is_file():files.append({'path':str(q.relative_to(ROOT)),'bytes':q.stat().st_size,'sha256':sha(q)})
  generated[rel]={'present':True,'files':sorted(files,key=lambda x:x['path'])}
 for rel in ['apps/mobile/ios/Pods/Manifest.lock','apps/mobile/ios/Podfile.lock']:
  f=ROOT/rel
  generated[rel]={'present':f.exists(),**({'bytes':f.stat().st_size,'sha256':sha(f)} if f.exists() else {})}
 return {'scope':'Conservative authored mobile+all A/I native+SDK src/dist/vendor+all tooling/receipt/runtime/signing/catalog/locks and physical npm inputs. Not exact ABI or immutable OS/whole SDK attestation. Generated dependency/codegen support captured separately, not silently excluded.','capturedAt':time.time(),'exclusions':'Unrelated Harmony implementation and native/cache/build outputs excluded from authored set. Actual generated autolink/codegen/Pod support are separately recorded. Compiled Node build directories retained unless native build output.','groups':stats,'entries':[entries[x] for x in sorted(entries)],'generatedDependencyInputs':generated}
if __name__=='__main__':
 a=argparse.ArgumentParser();a.add_argument('--out',required=True);p=a.parse_args();o=pathlib.Path(p.out);o.parent.mkdir(parents=True,exist_ok=True);s=snapshot();o.write_text(json.dumps(s,indent=2)+'\n');print(json.dumps({'snapshot':str(o),'entries':len(s['entries']),'bytes':sum(e.get('bytes',0) for e in s['entries']),'groups':s['groups']}),flush=True)
