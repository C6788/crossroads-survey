"""Exercise the bridge protocol without SSH, SUMO, a GPU or private client files."""
import base64
from contextlib import chdir
from copy import deepcopy
from email.message import Message
import gzip
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name, HERE / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class Client:
    def call(self, req):
        return self.reply.copy()


class LocalHandler:
    def do_POST(self):
        return 'delegated'

    def reply(self, data, status):
        return status


class BridgeTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(chdir(temp.name))
        root = Path.cwd()
        for name in ('nl_ui.py', 'nl_intent.py'):
            Path(name).touch()
        config = root / 'test.json'
        config.write_text(json.dumps(dict(host='fake-host', project='/test')))
        ui = SimpleNamespace(Remote=Client, Handler=LocalHandler, ThreadingHTTPServer=object,
                             Invalid=type('Invalid', (ValueError,), {}), CONFIG=config,
                             HOST='127.0.0.1:8766', URL='http://127.0.0.1:8766')
        sim = Mock()
        sim.vehicle.getIDList.return_value = []
        controller = Mock(queue=[0]*4, passes=[0]*4, arm_cost=[0]*4, cost=[0], collisions=0, teleports=0)
        traffic = SimpleNamespace(sim=sim, start=Mock(), Controller=lambda: controller)
        for path in ['v5/yield', 'v5/data/test', 'v5/results/test/action']:
            Path(path).mkdir(parents=True)
        Path('v5/yield/design.json').write_text(json.dumps(dict(states=list(range(12)), greens=[45,30,30,40])))
        Path('v5/yield/intersection.net.xml').write_text('<net/>')
        route = Path('v5/data/test/78000000.rou.xml')
        route.write_bytes(b'<routes/>')
        digest = hashlib.sha256(route.read_bytes()).hexdigest()
        Path('v5/results/test/action/78000000.json').write_text(json.dumps(dict(demand_hash=digest, trace=[])))
        with patch.dict(os.environ, TRAFFIC_ROOT=temp.name), patch.object(sys, 'path', sys.path.copy()), \
                patch.dict(sys.modules, nl_ui=ui, traffic=traffic):
            self.bridge = load('nl_crossroads')
            self.tracks = load('nl_tracks')
        metrics = dict(wait=0, arms=[0]*4, passed=0, tail=[0]*4)
        row = dict(spans=[[0,5,'W','g'], [5,8,'W','y'], [8,10,'W','r']],
                   samples=[[t]+[0]*6 for t in (0,5,10)], initial=metrics,
                   metrics=metrics.copy(), with_recovery=metrics.copy())
        self.result = dict(seed=78000000, route_hash=digest, start=0, end=5, finish=10,
                           base=row, plan=deepcopy(row), text='client text must stay local')
        self.client = self.bridge.VisualRemote()
        self.client.reply = dict(ok=True, result=self.result)
        self.run_ssh = self.enterContext(patch.object(subprocess, 'run'))

    def test_pack_inject_and_filter_payload(self):
        self.result['plan']['spans'][0][2] = 'N'
        packed = self.tracks.pack(self.result)
        record = json.loads(gzip.decompress(base64.b64decode(packed)))
        self.assertEqual(len(record['base']['frames']), 11)
        self.assertNotEqual(record['base']['signal_sha256'], record['plan']['signal_sha256'])
        output = b'SUMO log\nV5REPLAY ' + packed.encode() + b'\n'
        self.run_ssh.return_value = subprocess.CompletedProcess([], 0, output)
        self.assertEqual(self.client.call({})['tracks'], packed)
        self.run_ssh.assert_called_once()
        payload = json.loads(self.run_ssh.call_args.kwargs['input'])
        self.assertNotIn('text', payload)
        self.assertEqual(payload['plan']['spans'], self.result['plan']['spans'])
        self.assertNotIn(self.result['text'], ' '.join(self.run_ssh.call_args.args[0]))

    def test_skip_replay(self):
        for req in ({'preview': True}, {'stop': True}):
            self.assertNotIn('tracks', self.client.call(req))
        self.client.reply = dict(ok=False, error='invalid instruction')
        self.assertEqual(self.client.call({}), self.client.reply)
        self.run_ssh.assert_not_called()

    def test_invalid_clock_before_simulation(self):
        for key, value in [('start',121), ('start',120.0), ('start',True), ('end',122), ('finish',133)]:
            with self.subTest(key=key, value=value), self.assertRaisesRegex(ValueError, 'aligned'):
                self.tracks.pack({**self.result, 'start': 120, 'end': 125, 'finish': 130, key: value})
        self.tracks.traffic.start.assert_not_called()

    def test_shared_tracks_and_wrong_samples(self):
        record = json.loads(gzip.decompress(base64.b64decode(self.tracks.pack(self.result))))
        self.assertIsNone(record['plan'])
        self.tracks.traffic.start.assert_called_once()
        for field in ('samples', 'metrics', 'with_recovery', 'initial'):
            bad = deepcopy(self.result)
            if field == 'samples':
                bad['plan'][field][0][1] += 10
            else:
                bad['plan'][field]['wait'] += 10
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'different ' + field):
                self.tracks.pack(bad)

    def test_replay_errors_do_not_leak_stderr(self):
        line = b'V5REPLAY ' + self.tracks.pack(self.result).encode() + b'\n'
        self.result['seed'] += 1
        for code, stdout, reason in [
            (255, b'', 'SSH 连接失败'), (1, b'', '脚本执行失败'),
            (2, b'V5REPLAY_ERROR mismatch\n', '轨迹校验失败'),
            (0, b'', '唯一'), (0, line*2, '唯一'), (0, b'V5REPLAY !\n', '轨迹校验失败'),
            (0, b'V5REPLAY YmFk\n', '轨迹校验失败'), (0, line, '轨迹校验失败'),
        ]:
            self.run_ssh.return_value = subprocess.CompletedProcess([], code, stdout, b'PRIVATE')
            with self.subTest(code=code, reason=reason):
                with self.assertRaisesRegex(self.bridge.ui.Invalid, reason) as caught:
                    self.client.call({})
                self.assertNotIn('PRIVATE', str(caught.exception))
        self.run_ssh.side_effect = subprocess.TimeoutExpired('ssh', 150)
        with self.assertRaisesRegex(self.bridge.ui.Invalid, '超时'):
            self.client.call({})
        self.run_ssh.side_effect = FileNotFoundError()
        with self.assertRaisesRegex(self.bridge.ui.Invalid, '本机 SSH'):
            self.client.call({})

    def test_mismatched_signal_digest(self):
        line = b'V5REPLAY ' + self.tracks.pack(self.result).encode()
        self.run_ssh.return_value = subprocess.CompletedProcess([], 0, line)
        self.result['plan']['spans'][0][2] = 'N'
        with self.assertRaisesRegex(self.bridge.ui.Invalid, '轨迹校验失败'):
            self.client.call({})

    def test_post_boundary(self):
        handler = self.bridge.Handler()
        handler.path = '/command'
        valid = Message()
        for name, value in [('Host', self.bridge.ui.HOST), ('Origin', self.bridge.ui.URL),
                            ('X-Sumo-Local', 'v1'), ('Content-Type', 'application/json;charset=UTF-8')]:
            valid[name] = value
        handler.headers = valid
        self.assertEqual(handler.do_POST(), 'delegated')
        for name in ('Host', 'Origin', 'X-Sumo-Local', 'Content-Type'):
            handler.headers = deepcopy(valid)
            del handler.headers[name]
            self.assertEqual(handler.do_POST(), 403)
            handler.headers[name] = 'wrong'
            self.assertEqual(handler.do_POST(), 403)
            if name != 'Content-Type':
                handler.headers = deepcopy(valid)
                handler.headers[name] = valid[name]
                self.assertEqual(handler.do_POST(), 403)
        handler.headers = valid
        handler.path = '/other'
        self.assertEqual(handler.do_POST(), 403)
