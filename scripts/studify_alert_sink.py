#!/usr/bin/env python3
"""Isolated test receiver for Grafana webhook; never sends or stores raw alert data."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json

MAX_REQUEST_BYTES = 65536


def summary(body):
    payload = json.loads(body)
    if not isinstance(payload, dict) or not isinstance(payload.get("alerts"), list):
        raise ValueError("expected Grafana alerts array")
    counts = {"firing": 0, "resolved": 0}
    for alert in payload["alerts"]:
        if not isinstance(alert, dict) or alert.get("status") not in counts:
            raise ValueError("expected firing or resolved alert")
        counts[alert["status"]] += 1
    return counts


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # Do not log paths, client metadata, tokens or user data.
        pass

    def do_POST(self):
        if self.path != "/notification":
            self.send_error(404)
            return
        try:
            n = int(self.headers.get("Content-Length", ""))
            if not 0 < n <= MAX_REQUEST_BYTES:
                raise ValueError()
            counts = summary(self.rfile.read(n))
        except (ValueError, TypeError):
            self.send_error(400)
            return
        print(json.dumps(counts), flush=True)
        self.send_response(204)
        self.end_headers()


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--bind", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8080)
    args = p.parse_args()
    with ThreadingHTTPServer((args.bind, args.port), Receiver) as server:
        server.serve_forever()
