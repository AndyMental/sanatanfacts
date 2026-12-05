"""Lays the cloned-voice narration (out/voice) over the recorded walkthrough (out/walkthrough.mp4), at the moments
record.mjs started each line (out/lines.json), with a quiet music bed. Writes the narrated MP4 and WebVTT subtitles.

Scenes already wait for each line, so normally nothing moves. If a line would still run into the next one, the
video holds on that frame for the difference rather than cutting or rushing the voice.

  python3 mix.py [--out /path/final.mp4] [--music file.mp3|none]
"""
import argparse, json, subprocess
from pathlib import Path

OUT = Path(__file__).parent / 'out'
VOICE = OUT / 'voice'
MUSIC = Path.home() / 'Workspace/creatives/sanatan-facts/brag-output/music/extended-loop.mp3'
GAP = 0.3

def run(*a):
    subprocess.run(a, check=True)

def dur(f):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)]).decode().strip())

def vtt_ts(s):
    ms = round(s * 1000); return f'{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d}.{ms % 1000:03d}'

if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('--out', default=str(OUT / 'walkthrough-voiced.mp4')); p.add_argument('--music', default=str(MUSIC))
    a = p.parse_args()
    clips = json.loads((VOICE / 'clips.json').read_text())
    items = json.loads((OUT / 'lines.json').read_text())  # [{id, at}], in order

    # 1. trim silence at both ends of each clip and even out loudness
    for it in items:
        src, dst = VOICE / f'{it["id"]}.wav', VOICE / f'{it["id"]}.trim.wav'
        run('ffmpeg', '-v', 'error', '-y', '-i', str(src), '-af',
            'silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse,loudnorm=I=-16:TP=-1.5:LRA=11',
            '-ar', '48000', '-ac', '1', str(dst))
        it['len'] = dur(dst); it['text'] = clips[it['id']]['text']

    # 2. holds, only where a line would run into the next
    shift, holds = 0.0, []
    for n, it in enumerate(items):
        it['start'] = it['at'] + shift + 0.15
        if n + 1 < len(items):
            over = it['start'] + it['len'] + GAP - (items[n + 1]['at'] + shift)
            if over > 0: holds.append((items[n + 1]['at'], over)); shift += over
    total_v = dur(OUT / 'walkthrough.mp4')
    tail = max(0.0, items[-1]['start'] + items[-1]['len'] + 1.5 - (total_v + shift))
    total = total_v + shift + tail

    # 3. video: cut at the hold points and freeze the last frame of each piece for its hold
    cuts = [0.0] + [t for t, _ in holds] + [total_v]
    pads = [h for _, h in holds] + [tail]
    fc, labels = [], []
    for k in range(len(cuts) - 1):
        pad = f',tpad=stop_mode=clone:stop_duration={pads[k]:.3f}' if pads[k] > 0 else ''
        fc.append(f'[0:v]trim=start={cuts[k]:.3f}:end={cuts[k + 1]:.3f},setpts=PTS-STARTPTS{pad}[v{k}]'); labels.append(f'[v{k}]')
    fc.append(f'{"".join(labels)}concat=n={len(labels)}:v=1:a=0[v]')

    # 4. audio: each line at its start, plus a quiet music bed that fades in and out
    inputs = []
    for j, it in enumerate(items):
        inputs += ['-i', str(VOICE / f'{it["id"]}.trim.wav')]
        ms = round(it['start'] * 1000)
        fc.append(f'[{j + 1}:a]adelay={ms}|{ms},aformat=channel_layouts=stereo[a{j}]')
    mix = ''.join(f'[a{j}]' for j in range(len(items)))
    n_in = len(items)
    if a.music != 'none' and Path(a.music).exists():
        inputs += ['-stream_loop', '-1', '-i', a.music]
        fc.append(f'[{len(items) + 1}:a]atrim=0:{total:.3f},volume=0.07,afade=t=in:d=3,afade=t=out:st={total - 4:.3f}:d=4,aformat=channel_layouts=stereo[m]')
        mix += '[m]'; n_in += 1
    fc.append(f'{mix}amix=inputs={n_in}:normalize=0:dropout_transition=0,atrim=0:{total:.3f}[a]')
    (OUT / 'mix.filter').write_text(';\n'.join(fc))
    run('ffmpeg', '-v', 'error', '-y', '-i', str(OUT / 'walkthrough.mp4'), *inputs, '-/filter_complex', str(OUT / 'mix.filter'),
        '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-r', '30', '-c:a', 'aac', '-b:a', '160k',
        '-movflags', '+faststart', a.out)

    # 5. subtitles (English spelling) matching the final cut
    Path(a.out).with_suffix('.vtt').write_text('WEBVTT\n\n' + '\n'.join(
        f'{vtt_ts(it["start"])} --> {vtt_ts(it["start"] + it["len"])}\n{it["text"]}\n' for it in items))
    print(f'{a.out}  {dur(a.out):.0f}s  ({len(holds)} holds, +{shift + tail:.1f}s)')
