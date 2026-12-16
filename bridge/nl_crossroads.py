"""Local-only Vue interface for the existing natural language timing service."""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import urllib.request
import webbrowser

SITE = Path(__file__).resolve().parents[1]
ROOT = Path(os.environ.get('TRAFFIC_ROOT', SITE.parent)).resolve()
if not all((ROOT / name).is_file() for name in ('nl_ui.py', 'nl_intent.py')):
    sys.exit('请将 TRAFFIC_ROOT 指向第五轮客户端目录。仅查看内置示例可运行 npm run dev:control。')
sys.path.insert(0, str(ROOT))
os.environ['NL_PORT'] = os.environ.get('CROSSROADS_PORT', '8766')
import nl_ui as ui

WEB = SITE / 'dist'
URL = ui.URL + '/#/control'


def get_tracks(result):
    config = json.loads(ui.CONFIG.read_text(encoding='utf-8-sig'))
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
    p = subprocess.run(cmd, input=json.dumps(payload).encode(), capture_output=True,
                       timeout=150, creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if p.returncode == 0:
        for line in p.stdout.splitlines():
            if line.startswith(b'V5REPLAY '):
                return line[9:].decode('ascii')
    raise ValueError('missing replay')


class VisualRemote(ui.Remote):
    def status(self):
        return dict(super().status(), app='crossroads-natural-v1')

    def call(self, req):
        reply = super().call(req)
        if reply.get('ok') and not (req.get('preview') or req.get('stop')):
            try:
                reply['tracks'] = get_tracks(reply['result'])
            except (subprocess.SubprocessError, ValueError, OSError, KeyError) as exc:
                raise ui.Invalid('配时已生成，但逐秒轨迹未通过核对。保留之前的画面，请检查服务器 nl_tracks.py。') from exc
        return reply


class Handler(ui.Handler):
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
