"""Step 2 of 3: study the recorded video before writing the narration.

For every beat in out/lines.json, writes out/frames/<id>.jpg: frames from that beat's stretch of the video (one
every second or so, up to 12, left to right). Also prints each beat's window in seconds and how many words fit
it at Andy's pace (about 2 words a second, less a breath). Write each line of script.json to fit its window.

  python3 frames.py [beat-id …]
"""
import json, subprocess, sys
from pathlib import Path

OUT = Path(__file__).parent / 'out'
WPS = 2.0  # Andy's cloned voice, measured

def dur(f):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)]).decode().strip())

if __name__ == '__main__':
    beats = json.loads((OUT / 'lines.json').read_text())
    total = dur(OUT / 'walkthrough.mp4')
    (OUT / 'frames').mkdir(exist_ok=True)
    only = sys.argv[1:]
    for n, b in enumerate(beats):
        end = beats[n + 1]['at'] if n + 1 < len(beats) else total
        win = end - b['at']
        print(f'{b["id"]:18} {b["at"]:7.1f}s  window {win:5.1f}s  ~{max(0, int((win - 0.6) * WPS))} words')
        if only and b['id'] not in only: continue
        step = max(1.0, win / 12)
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{b["at"]:.2f}', '-t', f'{win:.2f}', '-i', str(OUT / 'walkthrough.mp4'),
                        '-vf', f"fps=1/{step:.2f},scale=426:-1,tile=4x3",
                        '-frames:v', '1', str(OUT / 'frames' / f'{b["id"]}.jpg')], check=True)
