#!/usr/bin/env python3
"""Verify embedded bundle/native libs; deliberately does not claim device execution."""
from pathlib import Path
import zipfile, hashlib, json
root=Path(__file__).resolve().parent
h=root/'harmony/entry/build/default/outputs/default/entry-default-unsigned.hap'
with zipfile.ZipFile(h) as z:
 names=z.namelist()
 bundle='resources/rawfile/bundle.harmony.js'
 assert bundle in names, 'embedded RN bundle missing'
 assert b'FoundationHarmony' in z.read(bundle), 'app registration missing'
 for abi in ('arm64-v8a','x86_64'):
  for lib in ('librnoh_app.so','libreactnative.so','libhermesvm.so'):
   assert f'libs/{abi}/{lib}' in names, f'{abi}/{lib} missing'
 print(json.dumps({'artifact':str(h.relative_to(root)),'bytes':h.stat().st_size,'sha256':hashlib.sha256(h.read_bytes()).hexdigest(),'embeddedBundle':True,'abis':['arm64-v8a','x86_64'],'signed':False,'deviceRun':False},indent=2))
