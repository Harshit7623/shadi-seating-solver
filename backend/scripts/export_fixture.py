from __future__ import annotations

import json
from pathlib import Path

from backend.domain.seed import generate_seed_fixture


def main() -> None:
    repository_root = Path(__file__).resolve().parents[2]
    output_path = repository_root / "shared" / "fixtures" / "demo_seed.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)
    fixture = generate_seed_fixture()
    output_path.write_text(
        json.dumps(fixture.model_dump(mode="json"), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {output_path}")


if __name__ == "__main__":
    main()
