"""Tests für die Übersetzung der Skoda-Fahrten (python -m pytest skoda-sync)."""

from mapping import map_single_trips

OLD_FORMAT = {
    "vehicleType": "FUEL",
    "dailyTrips": [
        {
            "date": "2026-01-06",
            "trips": [
                {
                    "id": "5663485899",
                    "endTime": "18:40",
                    "mileageInKm": 179,
                    "travelTimeInMin": 137,
                }
            ],
        },
        {"date": "2026-01-05", "trips": [{"id": "1", "travelTimeInMin": 10}]},
    ],
}

NEW_FORMAT = {
    "dailyTrips": [
        {
            "date": "2026-06-09",
            "trips": [
                {
                    "id": 42,
                    "startTime": "06:15",
                    "endTime": "06:57",
                    "mileageInKm": 31,
                    "startLocationName": "Home",
                    "waypoints": [
                        {
                            "coordinates": {"latitude": 52.2, "longitude": 13.2},
                            "departureTime": "2026-06-09T04:15:09.438Z",
                        },
                        {"coordinates": {"latitude": 52.3, "longitude": 13.3}},
                        {
                            "coordinates": {"latitude": 52.5, "longitude": 13.4},
                            "formattedAddress": "Alexanderplatz 1, 10178 Berlin",
                            "arrivalTime": "2026-06-09T04:57:00.352Z",
                        },
                    ],
                }
            ],
        }
    ]
}


def test_old_format_derives_start_from_travel_time():
    [trip] = map_single_trips(OLD_FORMAT, "Superb")
    assert trip["externalId"] == "5663485899"
    assert trip["endTime"] == "2026-01-06T18:40:00+01:00"
    assert trip["startTime"] == "2026-01-06T16:23:00+01:00"
    assert trip["distanceKm"] == 179.0
    assert trip["vehicle"] == "Superb"
    assert trip["startLat"] is None


def test_new_format_uses_waypoints():
    [trip] = map_single_trips(NEW_FORMAT, None)
    assert trip["externalId"] == "42"
    assert trip["startTime"].startswith("2026-06-09T04:15:09")
    assert trip["endTime"].startswith("2026-06-09T04:57:00")
    assert (trip["startLat"], trip["startLon"]) == (52.2, 13.2)
    assert (trip["endLat"], trip["endLon"]) == (52.5, 13.4)
    assert trip["startName"] == "Home"
    assert trip["endName"] == "Alexanderplatz 1, 10178 Berlin"


def test_trip_over_midnight_starts_the_day_before():
    raw = {
        "dailyTrips": [
            {"date": "2026-03-01", "trips": [{"id": "x", "startTime": "23:50", "endTime": "00:20"}]}
        ]
    }
    [trip] = map_single_trips(raw, None)
    assert trip["startTime"] == "2026-02-28T23:50:00+01:00"
    assert trip["endTime"] == "2026-03-01T00:20:00+01:00"


def test_summer_time_offset():
    raw = {"dailyTrips": [{"date": "2026-07-01", "trips": [{"id": "s", "endTime": "09:00", "travelTimeInMin": 30}]}]}
    [trip] = map_single_trips(raw, None)
    assert trip["startTime"] == "2026-07-01T08:30:00+02:00"
