"""Make tests/fixtures/pvlib-sunrise.json: sunrise and sunset, defined as the
moments the sun's centre is 0.8333 degrees below the geometric horizon (34'
refraction plus 16' semi-diameter), found by bisection on pvlib's independent
NumPy port of NREL SPA. Also records pvlib's own sunrise/sunset/transit from
SPA's interpolation method (Appendix A.2), which is less exact far from
Greenwich and at high latitudes.

Run with the same venv as make-spa-fixtures.py.
"""
import json

import numpy as np
import pandas as pd
from pvlib import solarposition, spa

DT = 69.2


def elev0(t_ms, lat, lon):
    out = spa.solar_position_numpy(np.array([t_ms / 1000.0]), lat, lon, 0, 1013.25, 20, DT, 0.5667, 1)
    return float(out[3][0]) + 0.8333


def bisect(lat, lon, a, b):
    fa = elev0(a, lat, lon)
    while b - a > 20:
        m = (a + b) / 2
        if (elev0(m, lat, lon) < 0) == (fa < 0):
            a = m
        else:
            b = m
    return round((a + b) / 2)


places = [
    ("Cairo", 30.0444, 31.2357, "Africa/Cairo"),
    ("Helsinki", 60.1699, 24.9384, "Europe/Helsinki"),
    ("Sydney", -33.8688, 151.2093, "Australia/Sydney"),
    ("Quito", -0.1807, -78.4678, "America/Guayaquil"),
    ("Reykjavik", 64.1466, -21.9426, "Atlantic/Reykjavik"),
]
dates = ["2026-01-15", "2026-03-20", "2026-06-21", "2026-09-22", "2026-12-21"]
out = []
for name, lat, lon, tz in places:
    for d in dates:
        start = int(pd.Timestamp(d + " 00:00", tz=tz).timestamp() * 1000)
        end = start + 30 * 3600 * 1000
        step = 10 * 60 * 1000
        rise = sset = None
        prev_t, prev_v = start, elev0(start, lat, lon)
        t = start + step
        while t <= end:
            v = elev0(t, lat, lon)
            if prev_v < 0 <= v and rise is None and t <= start + 24 * 3600 * 1000:
                rise = bisect(lat, lon, prev_t, t)
            if prev_v >= 0 > v and sset is None and (rise is not None or t <= start + 24 * 3600 * 1000):
                sset = bisect(lat, lon, prev_t, t)
            prev_t, prev_v = t, v
            t += step
        r = solarposition.sun_rise_set_transit_spa(pd.DatetimeIndex([pd.Timestamp(d + " 12:00", tz=tz)]), lat, lon,
                                                     delta_t=DT).iloc[0]
        out.append(dict(place=name, lat=lat, lon=lon, timeZone=tz, date=d, sunrise=rise, sunset=sset,
                        spaSunrise=int(r["sunrise"].timestamp() * 1000), spaSunset=int(r["sunset"].timestamp() * 1000),
                        transit=int(r["transit"].timestamp() * 1000)))
with open("tests/fixtures/pvlib-sunrise.json", "w") as f:
    json.dump(out, f, indent=1)
