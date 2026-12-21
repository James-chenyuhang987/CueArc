"""只渲染课程和考试定义的曲目，不读取用户的项目、偏好或练习缓存。"""
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import wave

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))


def render(data, site, cache):
    os.environ.update(PRACTICE_DIR=str(cache), SCORE_RENDERER="sf2",
                      SOUNDFONT_DIR=str(root / "backend/soundfonts"),
                      SCORE_PREFS_PATH=str(cache / "prefs.json"))
    from backend import practice, repertoire, render as audio
    import soundfile as sf

    stage = site / "stage"
    stage.mkdir(parents=True, exist_ok=True)
    score, parts = practice.build_score(practice.parse_spec(data["concertSpec"]))
    project = data["webPerformance"]
    if {p["library_key"] for p in parts} != {i["id"] for i in project["instruments"]}:
        raise ValueError("演奏台声部不匹配")
    renderer = audio.get_renderer()
    for part in parts:
        samples, rate = sf.read(io.BytesIO(renderer.render_part(part, score)))
        # 写谱引擎在正曲后留有余韵。按乐谱时长收尾，避免回卷至开头。
        samples = samples[:round(project["segment_duration"] * rate)]
        if len(samples) != round(project["segment_duration"] * rate) or not samples.any():
            raise ValueError("演奏台音轨为空或过短")
        samples *= practice._MIX_GAIN[part["kind"]]
        fade = round(rate * .04)
        for i in range(fade):
            samples[-i-1] *= i / fade
        sf.write(stage / (part["library_key"] + ".wav"), samples, rate)

    dest = site / "practice"
    dest.mkdir(parents=True, exist_ok=True)
    for name, source in data["catalog"].items():
        if source["kind"] == "spec":
            meta = practice.render_piece(practice.parse_spec(source["spec"]))
        else:
            meta = repertoire.render_piece(repertoire.ITEMS[source["id"]])
        for ext in (".mid", ".wav"):
            shutil.copyfile(cache / (meta["piece_id"] + ext), dest / (name + ext))
        with wave.open(str(dest / (name + ".wav"))) as audio:
            length = audio.getnframes() / audio.getframerate()
            if abs(length - meta["duration"]) > .01 or meta["renderer"] != "sf2":
                raise RuntimeError(f"检查音源与时长失败 {name}")
        meta["state"] = "ready"
        (dest / (name + ".json")).write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        print(f"{name}  {length:.2f}s", flush=True)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        render(json.load(sys.stdin), Path(sys.argv[1]), Path(tmp))
