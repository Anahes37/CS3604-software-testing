"""Framework-independent Python entry wrapper; app must honor PORT/HOST/data env."""
import collections
import dis
import hashlib
import json
import os
from pathlib import Path
import runpy
import sys
import threading
import time
import types

root = Path(sys.argv[1]).resolve()
entry = root / sys.argv[2]
control = Path(sys.argv[3]).resolve()
directories = [root / value for value in json.loads(os.environ['WHITEBOX_CUSTOM_SOURCES'])]
hits = collections.Counter()
enabled = os.environ.get('WHITEBOX_CUSTOM_COVERAGE') == '1'

def included(filename):
    return any(filename.startswith(str(directory) + os.sep) for directory in directories) and 'node_modules' not in Path(filename).parts

def trace(frame, event, arg):
    if included(frame.f_code.co_filename):
        if event == 'line':
            hits[(frame.f_code.co_filename, frame.f_lineno)] += 1
        return trace
    return None

def executable(code):
    lines = {line for _, line in dis.findlinestarts(code) if line and line > 0}
    for value in code.co_consts:
        if isinstance(value, types.CodeType):
            lines.update(executable(value))
    return lines

def monitor():
    while True:
        if (control / 'shutdown').exists():
            # Single-service contract: terminate the interpreter and its threads.
            os._exit(0)
        if enabled and (control / 'flush').exists():
            snapshot = hits.copy()
            paths = {path for directory in directories for path in directory.rglob('*.py') if '__pycache__' not in path.parts}
            files = []
            for path in sorted(paths):
                raw = path.read_bytes()
                code = compile(raw, str(path), 'exec')
                files.append({'path':path.relative_to(root).as_posix(), 'sha256':hashlib.sha256(raw).hexdigest(),
                    'lines':[{'line':line,'hits':snapshot[(str(path),line)]} for line in sorted(executable(code))]})
            (control / 'python-coverage.tmp').write_text(json.dumps(files), encoding='utf-8')
            (control / 'python-coverage.tmp').replace(control / 'python-coverage.json')
            (control / 'flush').unlink()
        time.sleep(0.03)

threading.Thread(target=monitor, daemon=True).start()
if enabled:
    sys.settrace(trace)
    threading.settrace(trace)
sys.path.insert(0, str(root))
sys.path.insert(0, str(entry.parent))
sys.argv = [str(entry)]
runpy.run_path(str(entry), run_name='__main__')
