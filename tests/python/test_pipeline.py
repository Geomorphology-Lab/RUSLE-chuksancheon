import json
import shutil

import numpy as np
import pandas as pd
import pytest

from pipeline.common import config
from pipeline.common.config import MethodNotVerified, require_method
from pipeline.common.grid import Grid, GridMismatch, read_raster, write_raster
from pipeline.export.build_web_data import Exporter, write_empty
from pipeline.rainfall import kma
from pipeline.rainfall.accumulate import rolling_sum, totals
from pipeline.rusle.r_factor import compute_events, r_before, rolling_12_month
from pipeline.rusle.rusle import c_factor, classify_severity, corrected_dnbr, soil_loss
from pipeline.satellite.indices import compute_index, coverage_pct, valid_mask
from pipeline.validation import validate_public_data as vpd
from pipeline.validation.publish import promote

GRID = Grid("EPSG:32652", (20.0, 0.0, 645320.0, 0.0, -20.0, 4071120.0), 3, 2)


def test_ndvi_uses_b8_and_moisture_indices_use_b8a():
    m = config.load("methods", "public")
    b = {"B8": np.array([0.5]), "B8A": np.array([0.4]), "B4": np.array([0.1]), "B11": np.array([0.2]), "B12": np.array([0.1])}
    assert compute_index("ndvi", b, m)[1] == "B8" and compute_index("ndvi", b, m)[0][0] == pytest.approx(0.4 / 0.6)
    assert compute_index("ndmi", b, m)[1] == "B8A" and compute_index("ndmi", b, m)[0][0] == pytest.approx(0.2 / 0.6)
    assert compute_index("nbr", b, m)[1] == "B8A" and compute_index("nbr", b, m)[0][0] == pytest.approx(0.3 / 0.5)
    with pytest.raises(KeyError, match="Do not substitute"):
        compute_index("nbr", {k: v for k, v in b.items() if k != "B8A"}, m)


def test_valid_mask_needs_scl_and_cloud_score():
    ok = valid_mask(np.array([4, 5, 7, 3, 4, 4]), np.array([0.6, 0.9, 0.61, 1, 0.59, np.nan]), [4, 5, 7], 0.6)
    assert ok.tolist() == [True, True, True, False, False, False]
    assert coverage_pct(ok, np.array([1, 1, 0, 0, 1, 1], bool)) == 50


def test_c_factor_formula_and_limits():
    q = config.load("methods")["c_factor"]["parameters"]
    c = c_factor(np.array([0.5, 0.95, 1.2, -0.2, np.nan]))
    assert c[0] == pytest.approx(np.exp(-q["alpha"] * 0.5 / (q["beta"] - 0.5)))
    assert c[1] == c[2] == q["min"] and c[3] == q["max"] and np.isnan(c[4])


def test_dnbr_offset_and_firemon_limits():
    off = config.load("qaqc")["dnbr"]["offset"]
    assert corrected_dnbr(np.array([0.5]), off)[0] == pytest.approx(0.5 - off)
    with pytest.raises(MethodNotVerified, match="offset"):
        corrected_dnbr(np.array([0.5]), None)
    sev = classify_severity(np.array([-0.4, 0.0999, 0.1, 0.27, 0.44, 0.66, np.nan]), config.load("qaqc")["firemon"]["classes"])
    assert sev[:6].tolist() == [1, 1, 2, 3, 4, 5] and np.isnan(sev[6])


def test_soil_loss_keeps_nodata():
    a = soil_loss(1000, np.array([0.03, np.nan, 0.03]), np.array([2.0, 2, 2]), np.array([0.1, 0.1, 0.0]))
    assert a[0] == pytest.approx(6) and np.isnan(a[1]) and a[2] == 0


def test_nothing_runs_without_a_study_configuration(monkeypatch, tmp_path):
    monkeypatch.setenv("STUDY_CONFIG", str(tmp_path / "none.json"))
    for name in ("c_factor", "r_factor", "dnbr_offset_operation", "cumulative_deficit"):
        with pytest.raises(MethodNotVerified):
            require_method(name)
    with pytest.raises(MethodNotVerified, match="alpha"):
        require_method("x", {"x": {"verified": True, "evidence": "y", "parameters": {"alpha": None}}})


def test_private_configuration_is_merged_but_cannot_open_publication(monkeypatch, tmp_path):
    p = tmp_path / "study.json"
    p.write_text(json.dumps({"qaqc": {"dnbr": {"offset": 0.5}}, "publication": {"productionApproved": True}}))
    monkeypatch.setenv("STUDY_CONFIG", str(p))
    assert config.load("qaqc")["dnbr"]["offset"] == 0.5 and config.load("qaqc")["resolutionM"] == 20
    assert config.load("qaqc", "demo")["dnbr"]["offset"] == 0.02 and config.load("qaqc", "public")["dnbr"]["offset"] is None
    assert config.load("publication")["productionApproved"] is False


def test_method_needs_evidence():
    with pytest.raises(MethodNotVerified, match="evidence"):
        require_method("x", {"x": {"verified": True, "evidence": ""}})


def rain(spec, minutes):
    s = pd.Series(0.0, index=pd.date_range("2025-06-01", periods=minutes, freq="min"))
    for start, n, mm in spec:
        s.iloc[start:start + n] = mm
    return s


def test_event_separation_energy_and_i30():
    q = config.load("methods")["r_factor"]["parameters"]
    gap = q["eventGapMinutes"]
    ev = compute_events(rain([(10, 30, 0.5), (39 + gap, 10, 0.1)], 1000))  # exactly the dry gap: a new event
    assert len(ev) == 2 and len(compute_events(rain([(10, 30, 0.5), (38 + gap, 10, 0.1)], 1000))) == 1
    e = q["energyMax"] * (1 - q["energyA"] * np.exp(-q["energyB"] * 30)) * 15
    assert ev.loc[0, "totalMm"] == pytest.approx(15) and ev.loc[0, "i30"] == pytest.approx(30)
    assert ev.loc[0, "erosivity"] == pytest.approx(e * 30) and ev.loc[0, "erosive"] and not ev.loc[1, "erosive"]
    assert ev.loc[0, "end"] == pd.Timestamp("2025-06-01 00:40")


def test_missing_minutes_are_flagged_not_filled():
    s = rain([(10, 30, 0.5)], 1000)
    s.iloc[100] = np.nan
    assert not compute_events(s).loc[0, "complete"]


def test_r_window_excludes_events_that_cross_its_edges():
    ev = pd.DataFrame({"start": pd.to_datetime(["2024-04-07 23:00", "2024-04-08 00:00", "2025-04-07 10:00", "2025-04-07 23:00", "2025-01-01 00:00"]),
                       "end": pd.to_datetime(["2024-04-08 01:00", "2024-04-08 05:00", "2025-04-07 12:00", "2025-04-08 00:00", "2025-01-02 00:00"]),
                       "erosivity": [1, 10, 100, 1000, 10000], "erosive": [True, True, True, True, False]})
    assert r_before(ev, "2025-04-08", 365) == 110
    m = pd.Series(1.0, index=pd.date_range("2024-01-01", periods=13, freq="MS"))
    assert np.isnan(rolling_12_month(m).iloc[10]) and rolling_12_month(m).iloc[12] == 12


def test_raster_grid_mismatch_is_refused(tmp_path):
    a = np.array([[1, 2, 3], [4, np.nan, 0]], float)
    write_raster(tmp_path / "a.tif", a, GRID)
    back, _ = read_raster(tmp_path / "a.tif", GRID)
    np.testing.assert_array_equal(back, a)
    with pytest.raises(GridMismatch):
        read_raster(tmp_path / "a.tif", Grid(GRID.crs, (20.0, 0.0, 645330.0, 0.0, -20.0, 4071120.0), 3, 2))


CFG = config.load("kma")


def test_kma_parser_reads_missing_codes_as_missing():
    text = "# YYMMDDHHMI STN RN_HR1\n202506010100 844 1.5\n202506010200 844 -9.0\n202506010100 100 7\n"
    got = kma.parse(text, CFG)
    assert got[pd.Timestamp("2025-06-01 01:00")] == 1.5 and np.isnan(got[pd.Timestamp("2025-06-01 02:00")]) and len(got) == 2
    with pytest.raises(kma.KmaError):
        kma.parse("202506010100 844 1.5", CFG)


def test_kma_error_hides_the_key():
    class S:
        def get(self, *a, **k):
            import requests
            raise requests.ConnectionError("https://x?authKey=TOPSECRET")
    with pytest.raises(kma.KmaError) as e:
        kma.fetch_hour(pd.Timestamp("2025-06-01"), "TOPSECRET", CFG, S())
    assert "TOPSECRET" not in str(e.value)


def test_missing_hours_do_not_lower_totals_silently():
    s = pd.Series([1.0, np.nan, 2, 3], index=pd.date_range("2025-06-01", periods=4, freq="h"))
    assert np.isnan(rolling_sum(s, 2).iloc[2]) and rolling_sum(s, 2).iloc[3] == 5
    assert totals(s, "D")["completenessPct"].iloc[0] == pytest.approx(100 * 3 / 24)
    kept = kma.merge(s, {pd.Timestamp("2025-06-01 00:00"): float("nan")})
    assert kept.iloc[0] == 1


@pytest.fixture
def demo(tmp_path):
    shutil.copytree(config.PUBLIC_DATA / "demo", tmp_path / "demo")
    return tmp_path / "demo"


def edit(folder, fn):
    p = folder / "manifest.json"
    m = json.loads(p.read_text(encoding="utf-8"))
    fn(m)
    p.write_text(json.dumps(m), encoding="utf-8")


def test_failed_build_never_replaces_the_published_data(demo, tmp_path):
    bad = tmp_path / "bad"
    shutil.copytree(demo, bad)
    first = next((bad / "layers").rglob("*.grid*"))
    first.unlink()
    before = (demo / "manifest.json").read_bytes()
    assert any("missing" in e for e in promote(bad, demo))
    assert (demo / "manifest.json").read_bytes() == before and not list(tmp_path.glob("*.incoming"))


def test_older_or_empty_build_is_refused(demo, tmp_path):
    empty = tmp_path / "empty"
    write_empty(empty)
    assert promote(empty, demo)


def test_production_needs_approval_and_has_no_demo_values(demo):
    edit(demo, lambda m: m.update(mode="production"))
    e = " ".join(vpd.validate_manifest(demo / "manifest.json"))
    assert "productionApproved is false" in e and "synthetic data in a production build" in e
    assert "'lon' is published but siteCoordinates is hidden" in e and "microbial data is published" in e
    assert "can reveal a hidden site position" in e and "survey records are published" in e
    edit(demo, lambda m: m.update(status="contract"))
    assert "productionApproved is false" in " ".join(vpd.validate_manifest(demo / "manifest.json"))


def test_published_folders_are_valid():
    for mode in ("demo", "production"):
        assert vpd.validate_manifest(config.PUBLIC_DATA / mode / "manifest.json") == []


@pytest.mark.parametrize("policy", ["hidden", "generalized", "exact"])
def test_export_policy_for_sites(tmp_path, policy):
    from pipeline.demo import generate_synthetic
    src = tmp_path / "src"
    generate_synthetic.main(src)
    cat = json.loads((src / "catalog.json").read_text(encoding="utf-8"))
    ex = Exporter(src, tmp_path / "out")
    ex.run()
    ex.demo, ex.pub = False, {**ex.pub, "siteCoordinates": policy}
    dates = sorted(ex.dated["ndvi"])
    s = json.loads((ex.out / ex.sites(dates, {}, json.loads((src / cat["rFactor"]).read_text()))).read_text(encoding="utf-8"))["sites"][0]
    assert "microbial" not in s
    assert ("lon" in s) == (policy == "exact") and ("approximate" in s) == (policy == "generalized") and bool(s["attributes"]) == (policy == "exact")
    if policy == "exact":
        assert s["series"]["rusle_a"]


def test_public_config_holds_no_study_parameters():
    m = config.load("methods", "public")
    assert not any(m[k]["verified"] or m[k].get("parameters") for k in ("c_factor", "r_factor", "dnbr_offset_operation", "cumulative_deficit"))
    q = config.load("qaqc", "public")
    assert q["dnbr"]["offset"] is None and q["dnbr"]["reportedOffset"] is None and q["baseline"]["minimumYears"] is None
    assert config.load("fixed_r", "public")["value"] is None
    pub = config.load("publication")
    assert not (pub["productionApproved"] or pub["methodParameters"] or pub["fixedR"])
    assert json.loads((config.CONFIG_DIR / "demo" / "study.json").read_text())["synthetic"] is True


def test_production_export_calculates_with_but_does_not_print_study_parameters(tmp_path):
    from pipeline.demo import generate_synthetic
    src, out = tmp_path / "src", tmp_path / "out"
    generate_synthetic.main(src)
    cat = json.loads((src / "catalog.json").read_text(encoding="utf-8"))
    (src / "catalog.json").write_text(json.dumps(cat | {"mode": "production"}), encoding="utf-8")
    m = Exporter(src, out).run()
    ids = {x["id"] for x in m["layers"] if x.get("asset")}
    assert {"c_factor", "dnbr_corrected", "burn_severity"} <= ids
    prov = json.loads((out / "metadata/provenance.json").read_text(encoding="utf-8"))
    r = json.loads((out / "timeseries/r_factor.json").read_text(encoding="utf-8"))
    obs = json.loads((out / "timeseries/indices.json").read_text(encoding="utf-8"))["observations"]
    assert prov["methods"]["c_factor"]["parameters"] is None and prov["dnbrOffset"] is None and prov["baselineMinimumYears"] is None
    assert r["fixed"]["value"] is None and r["method"] is None and all(c["period"] is None for c in r["conditions"].values())
    assert all(o.get("aFixed") is None for o in obs) and any(o.get("a") for o in obs)
