"""Runner-only line instrumentation. No dependency or application source changes."""
import collections
import dis
import importlib.util
import hashlib
import json
import os
from pathlib import Path
import sys
import threading
import time
import types
import random
import errno

root = Path(sys.argv[1]).resolve()
control = Path(sys.argv[2]).resolve()
hits = collections.Counter()
prefix = str(root / 'backend') + os.sep

def trace(frame, event, arg):
    if frame.f_code.co_filename.startswith(prefix):
        if event == 'line':
            hits[(frame.f_code.co_filename, frame.f_lineno)] += 1
        return trace
    return None

if os.environ.get('WHITEBOX_MANUAL') != '1':
    sys.settrace(trace)
    threading.settrace(trace)
sys.path.insert(0, str(root / 'backend'))
spec = importlib.util.spec_from_file_location('whitebox_server', root / 'backend/server.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
for attempt in range(50):
    try:
        server = module.ThreadingHTTPServer(('127.0.0.1', random.SystemRandom().randrange(20000, 65536)), module.Handler)
        break
    except OSError as error:
        if error.errno != errno.EADDRINUSE:
            raise
else:
    raise RuntimeError('No available local HTTP port after 50 attempts')
thread = threading.Thread(target=server.serve_forever, daemon=True)
thread.start()
(control / 'ready.tmp').write_text(json.dumps({'port':server.server_address[1], 'pid':os.getpid()}), encoding='utf-8')
(control / 'ready.tmp').replace(control / 'ready.json')

def executable(code):
    result = {line for _, line in dis.findlinestarts(code) if line is not None and line > 0}
    for const in code.co_consts:
        if isinstance(const, types.CodeType):
            result.update(executable(const))
    return result

while True:
    if (control / 'flush').exists():
        snapshot = hits.copy()
        files = []
        for path in sorted((root / 'backend').rglob('*.py')):
            raw = path.read_bytes()
            text = raw.decode('utf-8')
            lines = executable(compile(text, str(path), 'exec'))
            files.append({'path':str(path.relative_to(root)).replace(os.sep,'/'), 'sha256':hashlib.sha256(raw).hexdigest(), 'lines':[{'line':line,'hits':snapshot[(str(path),line)]} for line in sorted(lines)]})
        (control / 'python-coverage.tmp').write_text(json.dumps(files), encoding='utf-8')
        (control / 'python-coverage.tmp').replace(control / 'python-coverage.json')
        (control / 'flush').unlink()
    if (control / 'shutdown').exists():
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
        break
    time.sleep(0.03)
