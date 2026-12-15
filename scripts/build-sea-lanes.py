"""Build the local map's illustrative shipping lanes. No routing library runs in the browser.

Run from the project root with Python, NumPy, SciPy, Shapely 2, and pyshp:
  python scripts/build-sea-lanes.py ne_10m_land.zip marnet_searoute.geojson

The land archive is Natural Earth's public-domain 1:10m land. An EPSG:4326
WKB extract covering the region is also accepted. This dataset used the
10m land polygons from world-atlas 2.0.2. Maritime network
input is the Marnet GeoJSON bundled with searoute-py 1.6.2 (Eurostat SeaRoute /
Oak Ridge National Laboratory shipping network). Port and call order come from
the site's own public schedule. Coordinates in the output are Leaflet lat/lng.
"""
import argparse
import json
import math
import re
from pathlib import Path

import numpy as np
import shapefile
import shapely
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from shapely.geometry import LineString, box, shape


REGION = (68, -12, 146, 43)


def read_land(archive):
    region = box(*REGION)
    parts = []
    if archive.suffix.lower() == ".wkb":
        parts.append(shapely.from_wkb(archive.read_bytes()).intersection(region))
    else:
        for record in shapefile.Reader(str(archive)).shapes():
            if not region.intersects(box(*record.bbox)):
                continue
            polygon = shape(record.__geo_interface__)
            parts.append(shapely.make_valid(polygon).intersection(region))
    # A route should clear both the source shore and the simplified visible shore.
    display = json.loads(Path("data/map-coastlines.json").read_text(encoding="utf-8"))
    parts.append(shape(display["geometry"]).intersection(region))
    land = shapely.union_all(parts).buffer(0.0005)
    shapely.prepare(land)
    return land


def read_pairs(dataset):
    ports = {key: (item["lng"], item["lat"]) for key, item in dataset["ports"].items()}
    pairs = {(dataset["origin"], key) for key in dataset["schedules"]}
    for schedules in dataset["schedules"].values():
        for sailing in schedules:
            for leg in sailing["legs"]:
                calls = [leg["from"], *(call["port"] for call in leg.get("calls", [])), leg["to"]]
                pairs.update(zip(calls, calls[1:]))
    # Historical B/Ls can call additional ports. Their map uses the same lanes.
    html = Path("index.html").read_text(encoding="utf-8")
    tracking = json.loads(re.search(r"const TRACKING_PORTS = (.*?);", html)[1])
    for key, port in tracking.items():
        ports.setdefault(key, (port["lng"], port["lat"]))
    for encoded in re.findall(r'routePorts:(\[[^\]\n]*\])', html):
        calls = json.loads(encoded)
        pairs.update(zip(calls, calls[1:]))
    return ports, {tuple(sorted((a,b))) for a,b in pairs if a != b}


def build_graph(ports, network, land):
    west, south, east, north = REGION
    nodes = set()
    lanes = []

    def add_grid(x0, y0, x1, y1, step):
        for ix in range(math.floor(x0/step), math.ceil(x1/step) + 1):
            for iy in range(math.floor(y0/step), math.ceil(y1/step) + 1):
                nodes.add((round(ix*step, 5), round(iy*step, 5)))

    add_grid(west, south, east, north, 0.32)
    for x,y in ports.values():
        add_grid(x-0.65, y-0.65, x+0.65, y+0.65, 0.075)
        add_grid(x-0.15, y-0.15, x+0.15, y+0.15, 0.015)
        nodes.add((x,y))
    # Narrow straits serving the workbook's call sequences. The Kanmon Narrows
    # require a sub-kilometre mesh to connect Moji to Hakata from the west.
    for bounds in [(103.3,1.0,104.8,1.7),(130.7,33.8,131.2,34.1),
                   (132.0,33.7,135.3,34.8),(121.0,30.8,122.8,31.7)]:
        add_grid(*bounds, 0.045)
    add_grid(130.78,33.88,131.06,34.02,0.009)
    add_grid(130.83,33.895,131.01,33.995,0.0025)
    for feature in network["features"]:
        geometry = feature["geometry"]
        lines = geometry["coordinates"] if geometry["type"]=="MultiLineString" else [geometry["coordinates"]]
        for line in lines:
            coords = [tuple(p[:2]) for p in line]
            for a,b in zip(coords, coords[1:]):
                if all(west <= x <= east and south <= y <= north for x,y in [a,b]):
                    nodes.update([a,b])
                    lanes.append((a,b))

    candidate = np.array(sorted(nodes))
    coords = candidate[~shapely.intersects_xy(land, candidate[:,0], candidate[:,1])]
    index = {tuple(p):i for i,p in enumerate(coords)}
    tree = cKDTree(coords)
    neighbors = tree.query(coords, k=17, distance_upper_bound=0.53)[1][:,1:]
    starts = np.repeat(np.arange(len(coords)), neighbors.shape[1])
    ends = neighbors.flatten()
    mask = ends < len(coords)
    mesh_edges = np.unique(np.sort(np.column_stack([starts[mask],ends[mask]]), axis=1), axis=0)
    lane_edges = [(index[a],index[b]) for a,b in lanes if a in index and b in index]
    weights = {}
    for edges, cost in ((mesh_edges,1.0),(np.asarray(lane_edges),0.70)):
        for start in range(0, len(edges), 12000):
            batch = edges[start:start+12000]
            chords = shapely.linestrings(coords[batch])
            for a,b in batch[~shapely.intersects(land,chords)]:
                x,y = coords[a]
                x2,y2 = coords[b]
                length = math.hypot((x2-x)*math.cos(math.radians((y+y2)/2)), y2-y)
                key = tuple(sorted((a,b)))
                weights[key] = min(weights.get(key, math.inf), length*cost)
    edges = np.array(list(weights))
    both = np.concatenate((edges,edges[:,::-1]))
    graph = csr_matrix((np.tile(list(weights.values()),2),both.T), shape=(len(coords),len(coords)))
    _, components = connected_components(graph, directed=False)
    ocean = np.flatnonzero(components == np.bincount(components).argmax())
    ocean_tree = cKDTree(coords[ocean])
    # City/dock points on generalized land attach to the closest connected water
    # node. Drawing a connector across land to the label would misstate the route.
    anchors = {key:int(ocean[ocean_tree.query(value)[1]]) for key,value in ports.items()}
    return graph,coords,anchors


def simplify(points, land):
    if len(points) < 3:
        return points
    chord = LineString([points[0], points[-1]])
    deviations = shapely.distance(chord,shapely.points(points[1:-1]))
    split = int(deviations.argmax()) + 1
    if deviations[split-1] <= 0.06 and not land.intersects(chord):
        return [points[0],points[-1]]
    return simplify(points[:split+1],land)[:-1] + simplify(points[split:],land)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("land_zip", type=Path)
    parser.add_argument("maritime_network", type=Path)
    args = parser.parse_args()
    public = json.loads(Path("data/fallback-public.json").read_text(encoding="utf-8"))
    network = json.loads(args.maritime_network.read_text(encoding="utf-8"))
    ports,pairs = read_pairs(public)
    land = read_land(args.land_zip)
    graph,coords,anchors = build_graph(ports,network,land)
    names = sorted(ports)
    _, predecessors = dijkstra(graph, indices=[anchors[key] for key in names], return_predecessors=True)
    paths = {}
    for a,b in sorted(pairs):
        node = anchors[b]
        route = [node]
        while node != anchors[a]:
            node = predecessors[names.index(a),node]
            if node < 0:
                raise ValueError(f"No water connection for {a} to {b}")
            route.append(node)
        points = simplify([coords[i] for i in reversed(route)],land)
        result = [[round(y,5),round(x,5)] for x,y in points]
        if len(result) < 2:
            raise ValueError(f"Coincident start and finish: {a} to {b}")
        if land.intersects(LineString([(x,y) for y,x in result])):
            raise ValueError(f"Land crossing: {a} to {b}")
        paths[f"{a}-{b}"] = result
    output = {"source":"Illustrative water routes. Natural Earth 1:10m land; Marnet (searoute-py 1.6.2, Eurostat SeaRoute and Oak Ridge National Laboratory).", "paths":paths}
    Path("data/sea-lanes.json").write_text(json.dumps(output,separators=(",",":"))+"\n",encoding="utf-8")
    print(f"Built {len(paths)} coastal paths; all avoid the land geometry.")


if __name__ == "__main__":
    main()
