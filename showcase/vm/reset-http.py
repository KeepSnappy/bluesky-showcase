from http.server import BaseHTTPRequestHandler
import socket
import subprocess


class ResetHandler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/reset":
            self.send_error(404)
            return
        if self.headers.get("X-Showcase-Reset") != "1":
            self.send_error(403)
            return
        if self.headers.get("Transfer-Encoding") or self.headers.get("Content-Length", "0") != "0":
            self.send_error(400, "Expected an empty request")
            return
        result = subprocess.run(
            ["/usr/local/sbin/showcase-reset"],
            stdin=subprocess.DEVNULL,
            stdout=2,
            check=False,
        )
        if result.returncode:
            self.send_error(409 if result.returncode == 75 else 503)
            return
        self.send_response(204)
        self.end_headers()

    def address_string(self):
        return "local Unix socket"


with socket.socket(fileno=0) as connection:
    connection.settimeout(10)
    ResetHandler(connection, ("local", 0), None)
