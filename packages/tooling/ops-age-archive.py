#!/usr/bin/env python3
"""Standard tar transport only. age owns all encryption/authentication."""
import base64, ctypes, errno, json, os, pathlib, stat, sys, tarfile
ROOTS = {'deployment.json', 'config', 'secrets', 'data', 'snapshot.json'}

def need(ok):
    if not ok: raise ValueError('archive-policy-rejected')

def private_dir(p):
    s=os.lstat(p);need(stat.S_ISDIR(s.st_mode) and s.st_uid==os.getuid() and not s.st_mode&0o077)

def rename_exclusive(source, target):
    lib=ctypes.CDLL(None,use_errno=True);a=os.fsencode(source);b=os.fsencode(target)
    if sys.platform=='darwin':
        f=lib.renamex_np;f.argtypes=[ctypes.c_char_p,ctypes.c_char_p,ctypes.c_uint];f.restype=ctypes.c_int;result=f(a,b,4) # Darwin sys/stdio.h RENAME_EXCL.
    elif sys.platform.startswith('linux'):
        f=lib.renameat2;f.argtypes=[ctypes.c_int,ctypes.c_char_p,ctypes.c_int,ctypes.c_char_p,ctypes.c_uint];f.restype=ctypes.c_int;result=f(-100,a,-100,b,1) # AT_FDCWD, RENAME_NOREPLACE.
    else: raise ValueError('exclusive-rename-unsupported')
    if result: raise OSError(ctypes.get_errno(),'exclusive-rename-failed')

def path_parts(name):
    need(isinstance(name,str) and name and len(name.encode())<=1024 and '\\' not in name and not any(ord(c)<32 or ord(c)==127 for c in name))
    parts=name.rstrip('/').split('/');need(all(p and p not in ['.','..'] for p in parts) and parts[0] in ROOTS)
    if parts[0] in ['deployment.json','snapshot.json']:need(len(parts)==1)
    return parts

class BoundedTarReader:
    def __init__(self,file):self.file=file
    def read(self,n=-1):
        need(0<=n<=1024*1024);return self.file.read(n)
    def seek(self,*args):return self.file.seek(*args)
    def tell(self):return self.file.tell()

def extract(archive,dest,max_bytes,max_file,max_files):
    private_dir(dest);need(not os.listdir(dest));need(os.stat(archive).st_size<=max_bytes)
    # Parse fully first, before a single extracted byte. Never extractall.
    with open(archive,'rb') as raw, tarfile.open(fileobj=BoundedTarReader(raw),mode='r:') as tar:
        entries=[];seen={};total=0
        for m in tar:
            parts=path_parts(m.name);name='/'.join(parts);need(name not in seen and len(entries)<max_files)
            need((m.isfile() or m.isdir()) and not m.issym() and not m.islnk() and not m.sparse)
            need(0<=m.size<=max_file and (not m.isdir() or m.size==0));total+=m.size;need(total<=max_bytes)
            for i in range(1,len(parts)):need(seen.get('/'.join(parts[:i]))=='dir')
            seen[name]='dir' if m.isdir() else 'file';entries.append((m,parts))
        raw.seek(tar.offset)
        while True:
            tail=raw.read(1024*1024)
            if not tail:break
            need(not any(tail))
        need(set(seen)&ROOTS==ROOTS and seen['deployment.json']=='file' and seen['snapshot.json']=='file' and all(seen[n]=='dir' for n in ['config','secrets','data']))
        for m,parts in entries:
            target=os.path.join(dest,*parts)
            if m.isdir():os.mkdir(target,0o700);continue
            fd=os.open(target,os.O_CREAT|os.O_EXCL|os.O_WRONLY|os.O_NOFOLLOW,0o600)
            with os.fdopen(fd,'wb') as out:
                src=tar.extractfile(m);left=m.size
                while left:
                    b=src.read(min(left,1024*1024));need(bool(b));out.write(b);left-=len(b)
                need(not src.read(1));out.flush();os.fsync(out.fileno())
        for _,parts in reversed(entries):
            target=os.path.join(dest,*parts)
            if os.path.isdir(target):
                fd=os.open(target,os.O_RDONLY);os.fsync(fd);os.close(fd)

def pack(source,output,max_bytes,max_file,max_files):
    private_dir(source);files=[];total=0;selected=set()
    with open(os.path.join(source,'snapshot.json'),'rb') as inp:
        body=inp.read(16*1024*1024+1);need(len(body)<=16*1024*1024);manifest=json.loads(body)
    allowed={entry['path'] for entry in manifest['files']};need(len(allowed)==len(manifest['files']));allowed.add('snapshot.json')
    for name in allowed:path_parts(name)
    def walk(rel):
        nonlocal total
        path_parts(rel);s=os.lstat(os.path.join(source,rel));need(not stat.S_ISLNK(s.st_mode));need(stat.S_ISDIR(s.st_mode) or stat.S_ISREG(s.st_mode));need(not s.st_mode&0o077);need(len(files)<max_files)
        if stat.S_ISREG(s.st_mode) and rel not in allowed:return
        if stat.S_ISREG(s.st_mode):selected.add(rel);need(s.st_nlink==1 and s.st_size<=max_file);total+=s.st_size;need(total<=max_bytes)
        files.append(rel)
        if stat.S_ISDIR(s.st_mode):
            for n in sorted(os.listdir(os.path.join(source,rel))):walk(rel+'/'+n)
    for n in ['deployment.json','config','secrets','data','snapshot.json']:walk(n)
    need(selected==allowed)
    fd=os.open(output,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'wb') as out:
        with tarfile.open(fileobj=out,mode='w',format=tarfile.PAX_FORMAT) as tar:
            for rel in files:
                f=os.path.join(source,rel);m=tar.gettarinfo(f,arcname=rel);m.uid=m.gid=0;m.uname=m.gname='';m.mode=0o700 if m.isdir() else 0o600
                if m.isfile():
                    with open(f,'rb') as inp:tar.addfile(m,inp)
                else:tar.addfile(m)
        out.flush();os.fsync(out.fileno())
    need(os.stat(output).st_size<=max_bytes)

def doctor(work):
    need(sys.version_info>=(3,9));private_dir(work);a=os.path.join(work,'probe-source');b=os.path.join(work,'probe-existing');c=os.path.join(work,'probe-published');os.mkdir(a,0o700);os.mkdir(b,0o700)
    try:rename_exclusive(a,b)
    except OSError as ex:need(ex.errno in [errno.EEXIST,errno.ENOTEMPTY])
    else:raise ValueError('exclusive-rename-replaced-existing')
    need(os.path.isdir(a) and os.path.isdir(b));rename_exclusive(a,c);need(not os.path.exists(a) and os.path.isdir(c));os.rmdir(b);os.rmdir(c)

try:
    action=sys.argv[1]
    if action=='doctor':doctor(sys.argv[2])
    elif action=='publish':rename_exclusive(sys.argv[2],sys.argv[3])
    elif action in ['pack','extract']:
        args=[int(x) for x in sys.argv[4:7]];need(len(args)==3 and all(x>0 for x in args));(pack if action=='pack' else extract)(sys.argv[2],sys.argv[3],*args)
    else:raise ValueError('invalid-archive-action')
except BaseException:
    print('ops-archive-operation-failed',file=sys.stderr);sys.exit(1)
