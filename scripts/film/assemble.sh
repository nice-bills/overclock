#!/usr/bin/env bash
# Put the film together from the recorded shots (docs/media/shots/s01.mp4 … s11.mp4) and your voice.
#
#   scripts/film/assemble.sh voice.m4a        → docs/media/overclock-demo.mp4 (1080p, 2:50, your voice)
#   scripts/film/assemble.sh --silent         → docs/media/overclock-demo-silent.mp4 (captions only, to rehearse against)
#
# The voice can be m4a, mp3, wav (anything ffmpeg reads). It is cleaned lightly (rumble cut, gentle noise reduction,
# a soft compressor so quiet words still carry, loudness set to -16 LUFS for YouTube), and laid from 0:00. There is no
# music, so nothing to duck under the voice. A voice longer than the film is cut at the film's end with a short fade, and the
# script prints a warning. Each shot is cut to its slot in scripts/film/shots.mjs, so the timecodes in
# docs/demo-script.md hold.
set -euo pipefail
cd "$(dirname "$0")/../.."
command -v node >/dev/null || { echo "node is not on PATH (it reads the shot list from scripts/film/shots.mjs)" >&2; exit 2; }
command -v ffmpeg >/dev/null || { echo "ffmpeg is not installed" >&2; exit 2; }
SHOTS=docs/media/shots
OUT=docs/media
TMP=$(mktemp -d "${TMPDIR:-/tmp}/oc-film.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

silent=0
voice=""
case "${1:-}" in
  --silent) silent=1 ;;
  "") echo "usage: $0 <voice file> | --silent" >&2; exit 2 ;;
  *) voice=$1; [ -f "$voice" ] || { echo "no such file: $voice" >&2; exit 2; } ;;
esac

# the cut list from the one shot table
list="$TMP/list.txt"; : > "$list"
total=0
while IFS=$'\t' read -r id start end; do
  f="$SHOTS/$id.mp4"
  [ -f "$f" ] || { echo "missing shot $f: run node scripts/film/record.mjs $id" >&2; exit 1; }
  len=$(awk -v a="$start" -v z="$end" 'BEGIN { print z - a }')
  # cut (or hold the last frame) to exactly the slot, same codec settings for every piece
  ffmpeg -nostdin -y -loglevel error -i "$f" -vf "tpad=stop_mode=clone:stop_duration=$len,fps=30,scale=1920:1080:flags=lanczos,format=yuv420p" \
    -t "$len" -an -c:v libx264 -preset medium -crf 18 "$TMP/$id.mp4"
  echo "file '$TMP/$id.mp4'" >> "$list"
  total=$end
done < <(node scripts/film/shots.mjs --tsv)

ffmpeg -nostdin -y -loglevel error -f concat -safe 0 -i "$list" -c copy "$TMP/picture.mp4"

if [ $silent = 1 ]; then
  ffmpeg -nostdin -y -loglevel error -i "$TMP/picture.mp4" -f lavfi -i "anullsrc=r=48000:cl=stereo" -t "$total" \
    -map 0:v -map 1:a -c:v copy -c:a aac -b:a 128k -movflags +faststart "$OUT/overclock-demo-silent.mp4"
  echo "wrote $OUT/overclock-demo-silent.mp4 ($total s)"
  exit 0
fi

vlen=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$voice")
if awk -v v="$vlen" -v t="$total" 'BEGIN { exit !(v > t + 0.5) }'; then
  echo "warning: the voice is ${vlen%.*} s, the film is $total s: the end is cut. Read a little faster, or trim the pauses." >&2
fi
fade=$(awk -v t="$total" 'BEGIN { print t - 1.2 }')
ffmpeg -nostdin -y -loglevel error -i "$TMP/picture.mp4" -i "$voice" -filter_complex \
  "[1:a]aformat=sample_rates=48000:channel_layouts=mono,highpass=f=80,afftdn=nr=10:nf=-45,acompressor=threshold=-20dB:ratio=3:attack=10:release=200:makeup=2,loudnorm=I=-16:TP=-1.5:LRA=9,aformat=channel_layouts=stereo,apad,atrim=0:$total,afade=t=out:st=$fade:d=1.2[a]" \
  -map 0:v -map "[a]" -t "$total" -c:v copy -c:a aac -b:a 192k -movflags +faststart "$OUT/overclock-demo.mp4"
echo "wrote $OUT/overclock-demo.mp4 ($total s)"
