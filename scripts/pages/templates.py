"""Export the desktop arrangement presets and instrument catalog for GitHub Pages."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from backend.config import DEFAULT_INSTRUMENTS, INSTRUMENT_LIBRARY
from backend.configuration import apply_template, list_templates


def export_presets(site: Path):
    templates = list_templates()
    presets = {}
    for template in templates:
        key = template["id"]
        # The UI scales the sections to the user's duration and assigns fresh IDs.
        preset = apply_template(key, {"total_duration": 100})
        preset["updated_at"] = ""
        for section in preset["sections"]:
            section["id"] = ""
        for instrument in preset["instruments"]:
            instrument["id"] = ""
            if instrument["library_key"] not in INSTRUMENT_LIBRARY:
                raise ValueError(f"Missing instrument in {key}")
        presets[key] = preset

    data = {"templates": templates, "presets": presets,
            "instruments": {"library": INSTRUMENT_LIBRARY, "default_instruments": DEFAULT_INSTRUMENTS}}
    site.mkdir(parents=True, exist_ok=True)
    (site / "templates.json").write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    print(f"Exported {len(templates)} templates and {len(INSTRUMENT_LIBRARY)} instruments")


if __name__ == "__main__":
    export_presets(Path(sys.argv[1]))
