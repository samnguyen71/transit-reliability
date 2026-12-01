"""Thinning a path for drawing the whole network at once."""

from __future__ import annotations

import math

M_PER_DEG = 111_320  # metres per degree of latitude


def simplify(points: list[tuple[float, float]], tolerance_m: float,
             digits: int = 5) -> list[tuple[float, float]]:
    """Ramer-Douglas-Peucker: the fewest (lon, lat) points that stay within tolerance_m of
    the path, ends kept, rounded to digits (5 is about 1 m). DRT's shapes have a point
    every few metres; at 10 m, a route keeps about one in ten."""
    if len(points) < 3:
        return [(round(x, digits), round(y, digits)) for x, y in points]
    # Flat-earth metres around the path's middle: fine across a region.
    k = math.cos(math.radians(points[len(points) // 2][1]))
    xy = [(x * M_PER_DEG * k, y * M_PER_DEG) for x, y in points]

    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]  # not recursion: a long shape would hit the limit
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = xy[a], xy[b]
        dx, dy = bx - ax, by - ay
        seg = dx * dx + dy * dy
        far, far_d = -1, tolerance_m
        for i in range(a + 1, b):
            px, py = xy[i]
            if seg == 0:  # a loop back to its start
                d = math.hypot(px - ax, py - ay)
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg))
                d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > far_d:
                far, far_d = i, d
        if far >= 0:
            keep[far] = True
            stack += [(a, far), (far, b)]
    return [(round(x, digits), round(y, digits))
            for (x, y), kept in zip(points, keep, strict=True) if kept]
