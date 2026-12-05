"""Renders the walkthrough narration (script.json) in Andy's cloned voice (local VoxCPM2, ~/Workspace/voice-clone),
one clip per line, after the video is recorded and the lines are fitted to it (frames.py).
Writes out/voice/<scene>-<n>.wav and out/voice/clips.json ({id: {len, text}}). Run with the voice-clone venv:

  ~/Workspace/voice-clone/.venv/bin/python voice.py [--voice andy_storytelling] [--only open-1 …] [--redo]
"""
import argparse, json, re, subprocess, sys
from pathlib import Path

VC = Path.home() / 'Workspace/voice-clone'
sys.path.insert(0, str(VC))
import andy_voice as av  # noqa: E402

HERE = Path(__file__).parent
VOICE = HERE / 'out' / 'voice'

# The script is written in English (it doubles as the subtitles). For the voice, Sanskrit words and Indian names are
# written in Devanagari, as in the earlier Sanatan Facts voice-overs (brag-output/vo-v2): the clone says them properly.
SAY = [
    (r'Bhagavad Gita (\d+)\.(\d+)', lambda m: f'भगवद्गीता, chapter {m[1]}, verse {m[2]},'),
    (r'Sanatana Dharma', 'सनातन धर्म'), (r'Sanatan Facts', 'सनातन Facts'), (r'Saraswati Vandana', 'सरस्वती वन्दना'),
    (r'Shri Krishna', 'श्रीकृष्ण'), (r'Digital Nalanda', 'Digital नालंदा'), (r'\bNamaste\b', 'नमस्ते'), (r'\bDhanyavad\b', 'धन्यवाद'),
    (r'\bDevanagari\b', 'देवनागरी'), (r'\bkarma\b', 'कर्म'), (r'\bupavasa\b', 'उपवास'), (r'\bvrata\b', 'व्रत'), (r'\bGita\b', 'गीता'),
    (r'\bAsha\b', 'आशा'), (r'\bMeera\b', 'मीरा'), (r'\bRavi\b', 'रवि'), (r'\bDev\b', 'देव'), (r'\bLata\b', 'लता'),
    (r'favourites', 'favorites'), (r'coloured', 'colored'), (r'labelled', 'labeled'),
]

def spoken(text):
    for pat, rep in SAY:
        text = re.sub(pat, rep, text)
    return text

def lines():
    script = json.loads((HERE / 'script.json').read_text())
    return {f'{scene}-{i}': text for scene, ls in script.items() for i, text in enumerate(ls, 1)}

def dur(f):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(f)]).decode().strip())

if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('--voice', default=av.DEFAULT_VOICE); p.add_argument('--only', nargs='*')
    p.add_argument('--redo', action='store_true'); p.add_argument('--dry-run', action='store_true')
    a = p.parse_args()
    VOICE.mkdir(parents=True, exist_ok=True)
    cf = VOICE / 'clips.json'
    clips = json.loads(cf.read_text()) if cf.exists() else {}
    for k, text in lines().items():
        f = VOICE / f'{k}.wav'
        if a.only and k not in a.only: continue
        if not a.redo and not a.only and f.exists() and clips.get(k, {}).get('text') == text: continue
        if a.dry_run: print(k, spoken(text)); continue
        av.render(spoken(text), str(f), a.voice, 'ultimate', 10, 2.0, mp3=False)
        clips[k] = {'len': dur(f), 'text': text}
        cf.write_text(json.dumps(clips, indent=1, ensure_ascii=False))
        print(f'{k} {clips[k]["len"]:.1f}s', flush=True)
    print('voice done')
