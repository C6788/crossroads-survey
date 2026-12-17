"""Local-only Vue interface for the existing natural language timing service."""
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import urllib.request
import webbrowser
import zlib

SITE = Path(__file__).resolve().parents[1]
ROOT = Path(os.environ.get('TRAFFIC_ROOT', SITE.parent)).resolve()
if not all((ROOT / name).is_file() for name in ('nl_ui.py', 'nl_intent.py')):
    sys.exit('请将 TRAFFIC_ROOT 指向第五轮客户端目录。仅查看内置示例可运行 npm run dev:control。')
sys.path.insert(0, str(ROOT))
os.environ['NL_PORT'] = os.environ.get('CROSSROADS_PORT', '8766')
import nl_ui as ui

WEB = SITE / 'dist'
URL = ui.URL + '/#/control'


def read_replay(proc, result):
    """Only return the structured record. SSH diagnostics can contain private paths."""
    lines = proc.stdout.splitlines()
    if proc.returncode == 255:
        raise ui.Invalid('轨迹服务 SSH 连接失败，请检查网络与服务器授权。')
    if b'V5REPLAY_ERROR mismatch' in lines:
        raise ui.Invalid('SUMO 轨迹校验失败，车流、信号或统计与配时结果不一致。')
    if proc.returncode:
        raise ui.Invalid('远程轨迹脚本执行失败，请检查 nl_tracks.py 和 SUMO 环境。')
    records = [line[9:] for line in lines if line.startswith(b'V5REPLAY ')]
    if len(records) != 1:
        raise ui.Invalid('远程轨迹脚本未返回唯一的 V5REPLAY 记录。')
    try:
        record = json.loads(gzip.decompress(base64.b64decode(records[0], validate=True)))
        if record['version'] != 1 or any(record[k] != result[k] for k in
                                         ('seed', 'route_hash', 'start', 'end', 'finish')):
            raise ValueError('missing or mismatched replay')
        for key in ('base', 'plan'):
            track = record['base'] if record[key] is None else record[key]
            spans = json.dumps(result[key]['spans'], separators=(',', ':')).encode()
            if track['signal_sha256'] != hashlib.sha256(spans).hexdigest():
                raise ValueError('mismatched signal digest')
        return records[0].decode('ascii')
    except (OSError, EOFError, zlib.error, ValueError, KeyError, TypeError) as exc:
        raise ui.Invalid('轨迹校验失败，请检查数据完整性和远程 nl_tracks.py 版本。') from exc


def get_tracks(result):
    config = json.loads(ui.CONFIG.read_text(encoding='utf-8-sig'))
    if not config['host'] or config['host'].startswith('-'):
        raise ui.Invalid('本机服务器连接配置无效。')
    cmd = ['ssh', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
           '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=15']
    if config.get('identity'):
        cmd.extend(['-o', 'IdentitiesOnly=yes', '-i', config['identity']])
    cmd.extend([config['host'], 'cd ' + shlex.quote(config['project']) +
                ' && . ./env.sh && python -u nl_tracks.py'])
    # No user text or model output becomes a shell command. Only the frozen
    # route reference, clock, metrics and signal history are needed for replay.
    payload = {k: result[k] for k in ('seed', 'start', 'end', 'finish', 'route_hash')}
    for group in ('base', 'plan'):
        payload[group] = {k: result[group][k] for k in
                          ('spans', 'metrics', 'with_recovery', 'initial', 'samples')}
    try:
        p = subprocess.run(cmd, input=json.dumps(payload).encode(), capture_output=True,
                           timeout=150, creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    except subprocess.TimeoutExpired as exc:
        raise ui.Invalid('轨迹生成超时（150 秒），请稍后重试。') from exc
    except OSError as exc:
        raise ui.Invalid('无法启动本机 SSH 客户端，请检查 OpenSSH 安装。') from exc
    return read_replay(p, result)


class VisualRemote(ui.Remote):
    def status(self):
        return dict(super().status(), app='crossroads-natural-v1')

    def call(self, req):
        reply = super().call(req)
        if reply.get('ok') and not (req.get('preview') or req.get('stop')):
            try:
                reply['tracks'] = get_tracks(reply['result'])
            except ui.Invalid:
                raise
            except (ValueError, OSError, KeyError, TypeError) as exc:
                raise ui.Invalid('无法读取连接配置或配时结果字段不完整。') from exc
        return reply


class Handler(ui.Handler):
    def do_POST(self):
        # Keep the local request boundary visible even if the external client changes.
        expected = {'Host': ui.HOST, 'Origin': ui.URL, 'X-Sumo-Local': 'v1'}
        if (self.path != '/command' or self.headers.get_content_type() != 'application/json'
                or any(self.headers.get_all(name) != [value] for name, value in expected.items())):
            return self.reply({}, status=403)
        return super().do_POST()

    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if self.headers.get('Host') != ui.HOST:
            return self.reply({}, status=403)
        if path == '/status':
            return self.reply(ui.remote.status())
        if path == '/favicon.ico':
            return self.reply(b'', 'image/x-icon', 204)
        name = 'index.html' if path in ('/', '/index.html') else path[1:]
        # Serve only Vite assets. public/data contains the original survey
        # datasets and need not be separately served by the local bridge.
        file = WEB / name
        if (name != 'index.html' and not (name.startswith(('assets/', 'media/'))
            and file.suffix in ('.css', '.js', '.png'))) or not file.resolve().is_relative_to(WEB.resolve()) or not file.is_file():
            return self.reply({}, status=404)
        mime = {'.js': 'text/javascript', '.css': 'text/css', '.html':'text/html',
                '.png':'image/png'}[file.suffix]
        data = file.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', mime if mime.startswith('image/') else mime+'; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; script-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass


class Server(ui.ThreadingHTTPServer):
    # Windows lets two HTTP servers bind the same address with SO_REUSEADDR.
    # A second click must open the original session, including its model lock.
    allow_reuse_address = os.name != 'nt'
    allow_reuse_port = False


if __name__ == '__main__':
    ui.remote = VisualRemote()
    if not (WEB / 'index.html').is_file():
        sys.exit('请先构建 crossroads-survey，当前目录缺少 dist/index.html')
    try:
        server = Server(('127.0.0.1', ui.PORT), Handler)
    except OSError:
        local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with local.open(ui.URL + '/status', timeout=3) as response:
            if json.load(response).get('app') != 'crossroads-natural-v1':
                raise
        if '--no-open' not in sys.argv:
            webbrowser.open(URL)
        sys.exit(0)
    if '--no-open' not in sys.argv:
        webbrowser.open(URL)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        ui.remote.stop()
