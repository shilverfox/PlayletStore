#!/usr/bin/env python3
from pathlib import Path
import zipfile,json,hashlib
root=Path(__file__).resolve().parents[1]
hap=root/'harmony/entry/build/default/outputs/default/entry-default-unsigned.hap'
report={'artifact':str(hap.relative_to(root)),'sha256':hashlib.sha256(hap.read_bytes()).hexdigest(),'deviceRun':False,'modules':{}}
with zipfile.ZipFile(hap) as z:
 for name in ('base','a','b'):
  member=f'resources/rawfile/modules/{name}.bundle.js'
  actual=z.read(member)
  expected=(root/f'harmony/entry/src/main/resources/rawfile/modules/{name}.bundle.js').read_bytes()
  assert actual==expected, f'packaged {name} differs from verified bundle'
  report['modules'][name]={'bytes':len(actual),'sha256':hashlib.sha256(actual).hexdigest()}
 assert 'resources/rawfile/bundle.harmony.js' in z.namelist(), 'single-bundle baseline removed'
print(json.dumps(report,indent=2))
