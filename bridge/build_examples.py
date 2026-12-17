"""Combine locally saved V5 decisions with position files from nl_tracks.py --examples."""
import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path


def check(result, tracks):
    replay = json.loads(gzip.decompress(base64.b64decode(tracks, validate=True)))
    assert replay['version'] == 1
    for key in ('seed', 'route_hash', 'start', 'end', 'finish'):
        assert replay[key] == result[key]
    total = 0
    for name in ['base', 'plan']:
        row, trace = result[name], replay[name] or replay['base']
        if not replay[name]:
            for key in ('spans', 'initial', 'samples', 'metrics', 'with_recovery'):
                assert row[key] == result['base'][key]
        assert trace['signal_sha256'] == hashlib.sha256(
            json.dumps(row['spans'], separators=(',', ':')).encode()).hexdigest()
        assert len(trace['frames']) == replay['finish'] - replay['start'] + 1
        assert [[replay['start'] + t, *frame] for t, frame in enumerate(trace['frames']) if t % 5 == 0] == row['samples']
        arms = [0] * 4
        for t, frame in enumerate(trace['frames'][1:]):
            arms = [a + q for a, q in zip(arms, frame[:4])]
            assert frame[4] == trace['frames'][t][4] + sum(frame[:4])
            for key, stop in [('metrics', 'end'), ('with_recovery', 'finish')]:
                if replay['start'] + t + 1 == replay[stop]:
                    m = row[key]
                    assert m['arms'] == arms and frame == [*m['tail'], m['wait'], m['passed']]
        for vid, body, lane, t0, points in trace['trips']:
            assert vid[0] in 'WNES' and vid[1] in '123' and lane >= 0
            assert t0 >= replay['start'] and t0 + len(points) <= replay['finish'] + 1
            assert all(a <= b for a, b in zip(points, points[1:]))
        total += len(trace['frames'])
    return total


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('results', type=Path)
    parser.add_argument('tracks', type=Path)
    args = parser.parse_args()
    rows, count = [], 0
    for i in range(12):
        stem = f'demo_{i:02d}'
        r = json.loads((args.results / (stem+'.json')).read_text(encoding='utf8'))
        packed = (args.tracks / (stem+'.b64')).read_text(encoding='ascii').strip()
        count += check(r, packed)
        rows.append(dict(result=r, tracks=packed))
    target = Path(__file__).resolve().parents[1] / 'src/control/examples.json'
    target.parent.mkdir(exist_ok=True)
    target.write_text(json.dumps(rows, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    print(len(rows), 'paired examples,', count, 'one-second frames verified')
