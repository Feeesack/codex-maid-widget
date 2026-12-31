#!/usr/bin/python3
"""Synthetic stdio fixture. Reject every request outside the quota reader."""
import json
import os
from pathlib import Path
import sys
import time

assert sys.argv[1:] == ['app-server', '--listen', 'stdio://', '-c', 'analytics.enabled=false', '-c', 'features.plugins=false']
assert Path(os.environ['CODEX_HOME']) == Path.home() / '模拟 Codex'
responses = {
    'initialize': {},
    'account/read': {'account': {'type': 'chatgpt', 'planType': 'test', 'id': 'synthetic-id'}},
    'account/rateLimits/read': {'rateLimits': {'limitId': 'test', 'primary': {
        'usedPercent': 37, 'windowDurationMins': 300, 'resetsAt': int(time.time()) + 3600}}},
}
for line in sys.stdin:
    request = json.loads(line)
    method = request['method']
    assert method in responses or method == 'initialized'
    if method == 'account/read':
        assert request['params'] == {'refreshToken': False}
    with (Path.home() / 'methods').open('a') as output:
        print(method, file=output)
    if method != 'initialized':
        print(json.dumps({'id': request['id'], 'result': responses[method]}), flush=True)
