"""CPU-only OPUS-MT inference. Input comes from the native OCR process, never a file."""
import json
import re
import sys
from pathlib import Path

HAN = re.compile(r"[\u3400-\u9fff]")
LATIN = re.compile(r"[A-Za-z]")
# Preserve line boundaries, including labels that are already in the target language.
def target_for(text):
    han = len(HAN.findall(text))
    return "en" if han and han * 3 >= len(LATIN.findall(text)) else "zh"


def pieces(line, encoder):
    """Long OCR paragraphs need splitting without silently truncating the end."""
    while len(encoder.encode(line)) > 180:
        hi = min(500, len(line))
        while len(encoder.encode(line[:hi])) > 160:
            hi = max(1, hi * 3 // 4)
        boundary = list(re.finditer(r"[。！？；]|[.!?;]\s|\s", line[:hi]))
        cut = boundary[-1].end() if boundary and boundary[-1].end() >= hi // 2 else hi
        yield line[:cut].strip()
        line = line[cut:].strip()
    if line:
        yield line


def translate(text, target, root):
    from ctranslate2 import Translator
    from sentencepiece import SentencePieceProcessor
    if target == "auto":
        target = target_for(text)
    source = "zh" if target == "en" else "en"
    folder = root / ("translate-" + source + "_" + target + "-1_9")
    encoder = SentencePieceProcessor(model_file=str(folder / "sentencepiece.model"))
    engine = Translator(str(folder / "model"), device="cpu", compute_type="int8",
                        inter_threads=1, intra_threads=3)
    lines = text.splitlines()
    results = [[] for _ in lines]
    work, indexes = [], []
    for index, line in enumerate(lines):
        line = line.strip()
        if not (HAN if source == "zh" else LATIN).search(line) or re.fullmatch(r"(?:https?://|www\.)\S+", line):
            results[index].append(line)
            continue
        for part in pieces(line, encoder):
            work.append(encoder.encode(part, out_type=str))
            indexes.append(index)
    for pos in range(0, len(work), 8):
        batch = work[pos:pos + 8]
        translations = engine.translate_batch(batch, beam_size=3, max_decoding_length=384)
        for idx, translation in enumerate(translations, pos):
            # OPUS uses the target vocabulary; the input sentencepiece model cannot
            # decode unseen target pieces. Restore its boundary markers directly.
            tokens = translation.hypotheses[0]
            if len(tokens) >= 384:
                raise ValueError("translation too long")
            output = "".join(tokens).replace("▁", " ").strip()
            if target == "zh":
                output = re.sub(r"\s+([，。！？：；、）])", r"\1", output)
                output = re.sub(r"(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])", "", output)
            if not output:
                raise ValueError("empty translation")
            results[indexes[idx]].append(output)
    separator = " " if target == "en" else ""
    return {"ok": True, "target": target, "text": "\n".join(separator.join(row) for row in results)}


if __name__ == "__main__":
    data = sys.stdin.buffer.read(65537)
    if not data or len(data) > 65536 or sys.argv[2] not in ("auto", "en", "zh"):
        sys.exit(2)
    sys.stdout.buffer.write(json.dumps(translate(data.decode("utf-8"), sys.argv[2], Path(sys.argv[1])),
                                       ensure_ascii=False).encode("utf-8"))
