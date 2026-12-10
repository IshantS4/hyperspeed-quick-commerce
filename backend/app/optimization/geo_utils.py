from math import asin, cos, radians, sin

from app.schemas.common import Coordinate

BENGALURU_LATITUDE = 12.9716
BENGALURU_LONGITUDE = 77.5946
EARTH_RADIUS_METERS = 6_371_008.8
METERS_PER_LATITUDE_DEGREE = EARTH_RADIUS_METERS * radians(1)
METERS_PER_LONGITUDE_DEGREE = METERS_PER_LATITUDE_DEGREE * cos(radians(BENGALURU_LATITUDE))


def project(location: Coordinate) -> tuple[float, float]:
    """Local equirectangular projection centered on Bengaluru, with east/north axes."""
    return (
        (location.longitude - BENGALURU_LONGITUDE) * METERS_PER_LONGITUDE_DEGREE,
        (location.latitude - BENGALURU_LATITUDE) * METERS_PER_LATITUDE_DEGREE,
    )


def unproject(x_meters: float, y_meters: float) -> Coordinate:
    return Coordinate(
        latitude=BENGALURU_LATITUDE + y_meters / METERS_PER_LATITUDE_DEGREE,
        longitude=BENGALURU_LONGITUDE + x_meters / METERS_PER_LONGITUDE_DEGREE,
    )


def distance_meters(start: Coordinate, end: Coordinate) -> float:
    """Great-circle distance for geographic comparisons and the simulated route model."""
    lat1, lat2 = radians(start.latitude), radians(end.latitude)
    dlat, dlon = lat2 - lat1, radians(end.longitude - start.longitude)
    half_chord = sin(dlat / 2) ** 2 + cos(lat1) * cos(lat2) * sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_METERS * asin(min(1, half_chord**0.5))
