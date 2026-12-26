"""Make tests/fixtures/pvlib-spa.json: reference sun positions from pvlib's
independent NumPy port of NREL SPA, for random instants and places.

Run with: python -m venv .venv && .venv/bin/pip install pvlib==0.16.2 &&
.venv/bin/python scripts/make-spa-fixtures.py
"""
import json
import random

import numpy as np
from pvlib import spa

random.seed(20261220)
cases = []
for i in range(400):
    t = random.uniform(-631152000, 2524608000)  # 1950-01-01 .. 2050-01-01 UTC
    lat = random.uniform(-89, 89) if i % 10 == 0 else random.uniform(-66, 66)
    lon = random.uniform(-180, 180)
    elev = random.uniform(0, 3000)
    pressure = random.uniform(700, 1050)
    temp = random.uniform(-20, 45)
    dt = random.uniform(30, 75)
    unixtime = np.array([t])
    out = spa.solar_position_numpy(unixtime, lat, lon, elev, pressure, temp, dt, 0.5667, 1)
    theta, theta0, e, e0, phi, eot = (float(v[0]) for v in out[:6])
    cases.append(dict(timeMs=t * 1000, latitude=lat, longitude=lon, elevation=elev, pressure=pressure,
                      temperature=temp, deltaT=dt, zenith=theta, elevationGeometric=e0, azimuth=phi,
                      equationOfTime=eot))
with open('tests/fixtures/pvlib-spa.json', 'w') as f:
    json.dump({"generator": "pvlib " + __import__('pvlib').__version__ + " spa.solar_position_numpy",
               "cases": cases}, f, indent=0)
