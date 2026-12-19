"""Isolated loopback preview; standard library only, no API startup changes."""
import argparse
import json
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "src/AssessorAssignment.Api/wwwroot"
EXAMPLES = ROOT / "docs/examples"


class PreviewHandler(BaseHTTPRequestHandler):
    api_url = None

    def send_body(self, status, content_type, body):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if not self.path.startswith('/api/') or not self.api_url:
            self.send_body(503, 'application/json', b'{"message":"Geen API-verbinding."}')
            return
        headers = {key: self.headers[key] for key in ('Accept', 'Content-Type', 'X-Demo-User-Id', 'Idempotency-Key') if self.headers.get(key)}
        request = Request(self.api_url + self.path, data=self.rfile.read(int(self.headers.get('Content-Length', 0))), headers=headers, method='POST')
        try:
            with urlopen(request, timeout=15) as response:
                self.send_body(response.status, response.headers.get('Content-Type', 'application/json'), response.read())
        except HTTPError as error:
            self.send_body(error.code, error.headers.get('Content-Type', 'application/json'), error.read())
        except (URLError, TimeoutError):
            self.send_body(502, 'application/json', b'{"message":"API-uitkomst onbekend; ververs de actuele gegevens."}')

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path.startswith("/api/"):
            if not self.api_url:
                self.send_body(503, "application/json", json.dumps({
                    "message": "De preview heeft geen API-verbinding. Start met --api-url of kies expliciet ?adapter=examples."
                }).encode())
                return
            headers = {"Accept": "application/json"}
            if self.headers.get("X-Demo-User-Id"):
                headers["X-Demo-User-Id"] = self.headers["X-Demo-User-Id"]
            request = Request(self.api_url + self.path, headers=headers)
            try:
                with urlopen(request, timeout=15) as response:
                    self.send_body(response.status, response.headers.get("Content-Type", "application/json"), response.read())
            except HTTPError as error:
                self.send_body(error.code, error.headers.get("Content-Type", "application/json"), error.read())
            except (URLError, TimeoutError):
                self.send_body(502, "application/json", b'{"message":"De geconfigureerde API is niet bereikbaar."}')
            return

        is_example = path.startswith("/examples/")
        root = EXAMPLES if is_example else ASSETS
        relative = path[len("/examples/"):] if is_example else path.lstrip("/") or "index.html"
        target = (root / relative).resolve()
        if not target.is_relative_to(root.resolve()) or not target.is_file():
            self.send_error(404)
            return
        if is_example and target.suffix != ".json":
            self.send_error(404)
            return
        content_type = "text/javascript" if target.suffix == ".js" else mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.send_body(200, content_type, target.read_bytes())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--api-url", help="Optional real API origin, e.g. http://localhost:5000")
    args = parser.parse_args()
    if args.api_url:
        parsed = urlsplit(args.api_url)
        if parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.path not in ("", "/") or parsed.query or parsed.fragment or parsed.username:
            parser.error("--api-url must be an HTTP(S) origin without credentials, path, query or fragment")
        PreviewHandler.api_url = args.api_url.rstrip("/")
    server = ThreadingHTTPServer(("127.0.0.1", args.port), PreviewHandler)
    print(f"Frontend preview: http://127.0.0.1:{server.server_port}/?adapter=examples", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
