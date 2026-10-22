"""Host-only durable FILE MODEL around actual pure native Open/assess. This is
not the pending production Session/Keychain/KeyStore IO owner. Each reopen reads
actual disk bytes in a new native process. No native semantic oracle in Python.
"""
import base64,hashlib,json,os,subprocess,sys
from pathlib import Path
R=Path(sys.argv[1]);platform=sys.argv[2];prefix=json.loads(Path(sys.argv[3]).read_text());work=Path(sys.argv[4]);work.mkdir(parents=True,exist_ok=False)
fixtures=json.loads((R/'packages/foundation-native-debug/test-tools/c05-s4-p1-commit-vectors.json').read_text())['cases'];receipts=[];calls=0

def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
def digest(b):return hashlib.sha256(b).hexdigest()
def syncdir(path):
 fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY)
 try:os.fsync(fd)
 finally:os.close(fd)
def atomic(path,b):
 tmp=path.with_suffix(path.suffix+'.part');fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
 try:
  n=0
  while n<len(b):
   wrote=os.write(fd,b[n:]);assert wrote>0;n+=wrote
  os.fsync(fd)
 finally:os.close(fd)
 os.replace(tmp,path);syncdir(path.parent)
def inventory(root):return [{'path':p.name,'sha256':digest(p.read_bytes()),'bytes':p.stat().st_size}for p in sorted(root.iterdir())if p.is_file()and p.name in ['journal','active','floors','enrollment']]
def observe(root,c,label):
 global calls
 calls+=1;raw=(root/'journal').read_bytes();j=json.loads((root/'floors').read_text());e=json.loads((root/'enrollment').read_text());o={'activeCipherHash':digest((root/'active').read_bytes()),'floors':j,'enrollment':e};case={**c,'op':'open','frameBase64':base64.b64encode(raw).decode(),'observation':o};inp=work/f'{calls:03}-{label}.input.json';inp.write_text(json.dumps({'cases':[case]},indent=2)+'\n');before=inventory(root);cmd=prefix+[str(inp)];p=subprocess.run(cmd,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=20);out=work/f'{calls:03}-{label}.stdout.json';out.write_bytes(p.stdout);(work/f'{calls:03}-{label}.stderr.log').write_bytes(p.stderr);assert p.returncode==0;actual=json.loads(p.stdout)['observations'][0];after=inventory(root);assert before==after # pure candidate must never mutate the durable model
 receipts.append({'label':label,'argv':cmd,'exitCode':p.returncode,'before':before,'after':after,'actual':actual});return actual
for first in [False,True]:
 for n in range(4):
  name=f'{platform}-'+('enroll'if first else'existing')+f'-prefix-{n}';c=next(x for x in fixtures if x['platform']==platform and x['id'].endswith(name.split(platform+'-')[1]));# ids include numbered prefix
  root=work/f'{"enroll"if first else"existing"}-{n}';root.mkdir() # plan comes only from native authenticated output below
  atomic(root/'journal',base64.b64decode(c['frameBase64']));atomic(root/'active',b'existing-cipher');atomic(root/'floors',canonical(c['observation']['floors']));atomic(root/'enrollment',canonical(c['observation']['enrollment']));a=observe(root,c,f'prefix-{first}-{n}');assert a['ok'];assert all(a[k]==v for k,v in c['expectedDecision'].items());plan=json.loads(base64.b64decode(a['canonicalBase64']))
  # Test adapter applies exactly the new authenticated native candidate's after
  # bindings, never a Python reconstruction of native acceptance rules.
  for remaining in a['remainingFloors']:
   floors=json.loads((root/'floors').read_text());row=next(x for x in plan['floors']if x['name']==remaining);dest=next(x for x in floors if x['name']==remaining);dest['binding']=row['after']
   if platform=='ios'and remaining=='session-protected':dest['transactionId']=plan['transactionId']
   atomic(root/'floors',canonical(floors));step=observe(root,c,'floor-'+remaining);assert step['ok']
  atomic(root/'active',base64.b64decode(plan['candidateSessionCipher']));final=observe(root,c,'candidate-published');assert final['ok']and not final['publishRequired']and final['remainingFloors']==[]
# Real durable hostile observations: fixed corpus values, not reclassified around
# observed implementation. Reopen refuses and leaves every durable byte intact.
for name in ['observation-third-value','observation-nonprefix','active-ahead-floors','missing-stable-enrollment','foreign-enrollment']:
 c=next(x for x in fixtures if x['platform']==platform and x['id'].endswith(name));root=work/name;root.mkdir();atomic(root/'journal',base64.b64decode(c['frameBase64']));atomic(root/'active',base64.b64decode(next(x for x in fixtures if x['platform']==platform and x['op']=='seal')['plan']['candidateSessionCipher'])if name=='active-ahead-floors'else b'existing-cipher');atomic(root/'floors',canonical(c['observation']['floors']));atomic(root/'enrollment',canonical(c['observation']['enrollment']));a=observe(root,c,name);assert not a['ok']and a['error']=='E_INVALID_REQUEST'
result={'accepted':True,'platform':platform,'nativeReopenCalls':calls,'positiveStartingPrefixes':8,'negativeDurableStates':5,'nativeProviderAuthority':False,'productionCheckedIOTested':False,'receipts':receipts};(work/'validation.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({k:v for k,v in result.items()if k!='receipts'}))
