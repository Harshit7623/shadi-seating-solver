# Shared Fixtures

Cross-boundary contract artifacts shared between backend verification, tooling, and reference inspection.

## Contents

| File | Description |
| --- | --- |
| [`fixtures/demo_seed.json`](fixtures/demo_seed.json) | Deterministic snapshot of **Winter Shaadi — Sharma & Verma** (`seed: 42`, ~45 KB) |

### Snapshot Summary

- **Hall:** `1200 × 840` layout with 40 round tables (`T01`–`T20` capacity 10, `T21`–`T40` capacity 12; **440 seats total**)
- **Accessibility:** 8 wheelchair-accessible tables (`T02`, `T07`, `T12`, `T17`, `T22`, `T28`, `T34`, `T39`), 2 spaces each (**16 spaces total**)
- **Micro-climate:** 2 patio heaters (`H01`, `H02`) and 1 open lawn entrance (`E01`); table comfort spans **29–100**
- **Roster:** 110 initial families (**390 guests**, 3 wheelchair users) plus pre-configured `late_party` (**Gupta Late Family**, `P111`, 6 guests, 1 wheelchair user, draught-sensitive)
- **Constraints:** 6 initial rules (`C001`–`C006`, 5 hard + 1 soft); `C007` (`min_comfort >= 80` for `P111`) is added dynamically when the late RSVP arrives

## Regenerating the Fixture

Never hand-edit `demo_seed.json`. Regenerate it from [`backend/domain/seed.py`](../backend/domain/seed.py):

```bash
.venv/bin/python -m backend.scripts.export_fixture
```

The contract test `test_exported_fixture_matches_generator` in [`backend/tests/test_seed_contracts.py`](../backend/tests/test_seed_contracts.py) fails if the exported file drifts from the Python generator.
